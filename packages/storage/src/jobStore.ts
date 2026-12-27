// packages/storage/src/jobStore.ts
//
// Saves jobs and moves them along: booked → started → finished → billed. Stock
// leaves when a job is finished, in the same transaction, and comes back if
// it's reopened. A job counts as billed while its invoice exists.

import { Contact, db } from './db';
import { newRecordId } from './contract/ids';
import { randomRef } from './refs';
import { Invoice, newDraft } from './invoicing';
import { bookingProblem, finishProblem, Job, jobBilled, jobLines, JobMaterial, JobPhoto, stockUsed, usedMaterials } from './jobs';
import { receiptKind } from './expenses';
import { recordWork } from './progressionStore';
import { available } from './stock';
import { findItem, moveStock } from './stockStore';
import type { VatCode } from './vat';

const now = () => new Date().toISOString();

export type Booking = Pick<Job, 'contactId' | 'customerName' | 'phone' | 'title' | 'address' | 'details' | 'date' | 'startTime' | 'plannedMinutes' | 'employeeId' | 'employeeName' | 'pricing' | 'fixedPrice' | 'rate' | 'costRate'>;

export async function bookJob(b: Booking, id?: string): Promise<Job> {
  const problem = bookingProblem(b);
  if (problem) throw new Error(problem);
  return db.transaction('rw', db.jobs, async () => {
    const was = id ? await db.jobs.get(id) : undefined;
    if (id && !was) throw new Error('That job no longer exists.');
    if (was && was.status !== 'booked' && was.status !== 'started') throw new Error('This job is closed, so its booking can’t be changed.');
    const job: Job = { ...(was ?? { id: newRecordId(), number: randomRef('JOB', 6), status: 'booked', minutes: 0, materials: [], createdAt: now() }), ...b, updatedAt: now() };
    await db.jobs.put(job);
    return job;
  });
}

const change = (id: string, from: Job['status'][], sorry: string, patch: (j: Job) => Partial<Job>) => db.transaction('rw', db.jobs, async () => {
  const j = await db.jobs.get(id);
  if (!j) throw new Error('That job no longer exists.');
  if (!from.includes(j.status)) throw new Error(sorry);
  await db.jobs.put({ ...j, ...patch(j), updatedAt: now() });
});
export const startJob = (id: string) => change(id, ['booked'], 'This job has already been started or closed.', () => ({ status: 'started', startedAt: now() }));
export const cancelJob = (id: string) => change(id, ['booked', 'started'], 'Only a job that isn’t finished can be cancelled.', () => ({ status: 'cancelled' }));
export const rebookJob = (id: string) => change(id, ['cancelled'], 'This job isn’t cancelled.', () => ({ status: 'booked', startedAt: undefined }));

export interface Finish { minutes: number; materials: JobMaterial[]; workDone?: string; finishedOn: string; signature?: Job['signature']; by?: string }

export async function finishJob(id: string, f: Finish): Promise<Job> {
  if (f.signature && (!f.signature.name.trim() || receiptKind(f.signature.data) !== 'image')) throw new Error('Add the name of the person who signed.');
  const done = await db.transaction('rw', db.jobs, db.inventory, db.stockMovements, async () => {
    const j = await db.jobs.get(id);
    if (!j) throw new Error('That job no longer exists.');
    if (j.status !== 'booked' && j.status !== 'started') throw new Error('This job is already closed.');
    const next: Job = { ...j, minutes: f.minutes, materials: usedMaterials(f.materials), workDone: f.workDone?.trim() || undefined, finishedOn: f.finishedOn, finishedBy: f.by, signature: f.signature, status: 'done', updatedAt: now() };
    const problem = finishProblem(next);
    if (problem) throw new Error(problem);
    for (const [sku, qty] of stockUsed(next)) {
      const item = await findItem(sku);
      const free = item ? available(item) : 0;
      if (!item || free < qty) throw new Error(`Stock shows ${free} of ${item?.name ?? sku} free, and this job used ${qty}. Correct the stock count, or untick “From stock”.`);
      await moveStock({ sku, type: 'dispatch', onHandDelta: -qty, reservedDelta: 0, ref: j.number, note: `Used on ${j.title}`, by: f.by });
    }
    await db.jobs.put(next);
    return next;
  });
  await recordWork(done.employeeId, 'task_done', `job-${done.id}`, `${done.number}, ${done.title}`).catch(console.warn);
  return done;
}

/** Opens a finished job again to correct it. Its stock goes back, and it needs signing again. */
export async function reopenJob(id: string, by?: string): Promise<void> {
  await db.transaction('rw', db.jobs, db.invoices, db.inventory, db.stockMovements, async () => {
    const j = await db.jobs.get(id);
    if (j?.status !== 'done') throw new Error('Only a finished job can be reopened.');
    if (jobBilled(j, await db.invoices.toArray())) throw new Error('This job is on an invoice. Delete the draft or void the invoice first.');
    for (const [sku, qty] of stockUsed(j)) await moveStock({ sku, type: 'return', onHandDelta: qty, reservedDelta: 0, ref: j.number, note: 'Job reopened', by });
    await db.jobs.put({ ...j, status: 'started', signature: undefined, finishedOn: undefined, finishedBy: undefined, updatedAt: now() });
  });
}

export async function addPhoto(jobId: string, when: JobPhoto['when'], data: string): Promise<void> {
  if (receiptKind(data) !== 'image') throw new Error('Choose a photo.');
  await db.jobPhotos.put({ id: newRecordId(), jobId, when, data, addedAt: now() });
}

/** A draft invoice for a finished job. Two people doing this apart get the same invoice, not two. */
export async function draftFromJob(id: string, customer: Contact, o: { termsDays: number; vatCode: VatCode }): Promise<Invoice> {
  return db.transaction('rw', db.jobs, db.invoices, async () => {
    const j = await db.jobs.get(id);
    if (j?.status !== 'done') throw new Error('That job isn’t finished.');
    if (jobBilled(j, await db.invoices.toArray())) throw new Error('That job is already on an invoice.');
    if (j.contactId !== customer.id) throw new Error('That job is for a different customer.');
    const lines = jobLines(j, o.vatCode);
    if (!lines.length) throw new Error('There’s nothing to charge for on that job.');
    const draft: Invoice = {
      ...newDraft({ customerName: customer.company || customer.name, customerEmail: customer.email || '', billingAddress: customer.billingAddress, contactId: customer.id, contactSyncId: (customer as any).syncId, termsDays: o.termsDays, lines }),
      supplyDate: j.finishedOn,
    };
    if (!(await db.invoices.get(`job-${j.id}`))) draft.id = `job-${j.id}`; // taken only if an earlier one was voided
    await db.invoices.put(draft);
    await db.jobs.update(j.id, { invoiceId: draft.id, updatedAt: now() });
    return draft;
  });
}
