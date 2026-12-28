// packages/storage/src/jobStore.ts
//
// Saves jobs and moves them along: booked → started → finished → billed. Stock
// leaves when a job is finished, in the same transaction, and comes back if
// it's reopened. A job counts as billed while its invoice exists.

import { dayHere } from './country';
import { stillToFill } from './ownFields';
import { ownFields } from './ownFieldStore';
import { Contact, db } from './db';
import { newRecordId } from './contract/ids';
import { normaliseSku } from './stock';
import { randomRef } from './refs';
import { Invoice, newDraft } from './invoicing';
import { advanceCustomer } from './customerStage';
import { canTakeOrder } from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { allowedActions, Quote, quoteTotals, toInvoiceLines } from './quoting';
import { bookingProblem, finishProblem, Job, nextVisit, jobBilled, jobLines, JobMaterial, JobPhoto, stockUsed, usedMaterials } from './jobs';
import { receiptKind } from './expenses';
import { recordWork } from './progressionStore';
import { available } from './stock';
import type { Unit } from './recurring';
import { findItem, moveStock } from './stockStore';
import type { VatCode } from './vat';

const now = () => new Date().toISOString();

export type Booking = Pick<Job, 'contactId' | 'customerName' | 'phone' | 'title' | 'address' | 'details' | 'date' | 'startTime' | 'plannedMinutes' | 'employeeId' | 'employeeName' | 'pricing' | 'fixedPrice' | 'rate' | 'costRate' | 'equipmentId' | 'equipmentWork'> & { /** How often to go back. */ repeat?: { every: number; unit: Unit; end?: string } };

/** Keeps a run of visits going if only its end changed; a new pattern starts from this visit. */
function repeatFor(b: Booking, was?: Job): Job['repeat'] {
  if (!b.repeat) return undefined;
  const { every, unit, end } = b.repeat;
  if (was?.repeat && was.repeat.every === every && was.repeat.unit === unit) return { ...was.repeat, end };
  return { id: newRecordId(), start: b.date, n: 0, every, unit, end };
}
const newJob = (b: Booking, id: string = newRecordId()): Job => ({ id, number: randomRef('JOB', 6), status: 'booked', minutes: 0, materials: [], createdAt: now(), updatedAt: now(), ...b, repeat: repeatFor(b) });

export async function bookJob(b: Booking, id?: string): Promise<Job> {
  return db.transaction('rw', db.jobs, async () => {
    const was = id ? await db.jobs.get(id) : undefined;
    if (id && !was) throw new Error('That job no longer exists.');
    if (was && was.status !== 'booked' && was.status !== 'started') throw new Error('This job is closed, so its booking can’t be changed.');
    if (was?.quote ? b.pricing !== 'quote' || b.contactId !== was.contactId : b.pricing === 'quote') throw new Error('The price of a quoted job comes from its quote.');
    const job: Job = was ? { ...was, ...b, repeat: repeatFor(b, was), updatedAt: now() } : newJob(b);
    const problem = bookingProblem(job);
    if (problem) throw new Error(problem);
    await db.jobs.put(job);
    return job;
  });
}

export const quoteLabel = (q: Pick<Quote, 'number' | 'version'>) => `${q.number}${q.version > 1 ? ` v${q.version}` : ''}`;

/** Books an accepted quote as a job, at the price the customer agreed. The quote is then done, so it can't be billed another way as well. */
export async function bookQuote(quoteId: string, b: Booking): Promise<Job> {
  const settings = await loadInvoiceSettings();
  const costs = new Map((await db.inventory.toArray()).map((i) => [normaliseSku(i.sku), i.unitCost]));
  const job = await db.transaction('rw', db.jobs, db.quotes, db.invoices, db.contacts, async () => {
    const q = await db.quotes.get(quoteId);
    if (!q || !allowedActions(q, dayHere()).includes('convert')) throw new Error('Only an accepted quote that hasn’t been used can become a job.');
    if (q.contactId != null && b.contactId !== q.contactId) throw new Error('That quote is for a different customer.');
    const c = b.contactId != null ? await db.contacts.get(b.contactId) : undefined;
    if (q.orderType === 'on_account' && c) {
      const check = canTakeOrder(c as any, await db.invoices.toArray(), settings.credit, dayHere(), quoteTotals(q).total);
      if (!check.ok) throw new Error(`${q.customerName} is on credit hold, so this can’t go on account: ${check.reasons.join('; ')}. Take payment up front, or ask Finance to release the hold.`);
    }
    // The quote's own ID, so two people booking it apart make one job.
    const job: Job = {
      ...newJob({ ...b, pricing: 'quote', fixedPrice: undefined }, `quote-${q.id}`),
      quote: { id: q.id, label: quoteLabel(q), lines: toInvoiceLines(q), depositPct: q.depositPct, deposit: quoteTotals(q).deposit },
      // Stock items on the quote are what the job is likely to use. They're already in the price.
      materials: q.lines.flatMap((l) => (l.bundle ? l.bundle.parts.map((p) => ({ id: newRecordId(), sku: p.sku, description: p.name, quantity: p.quantity * l.quantity, unitPrice: 0, unitCost: costs.get(p.sku) })) : l.sku ? [{ id: newRecordId(), sku: l.sku, description: l.description, quantity: l.quantity, unitPrice: 0, unitCost: l.unitCost }] : [])),
    };
    const problem = bookingProblem(job);
    if (problem) throw new Error(problem);
    if (await db.jobs.get(job.id)) throw new Error('That quote has already been booked.');
    await db.jobs.put(job);
    await db.quotes.put({ ...q, status: 'converted', convertedTo: { kind: 'job', ref: job.number }, updatedAt: now() });
    return job;
  });
  await advanceCustomer(job.contactId, 'bought');
  return job;
}

/** Books the visit after this one, if it repeats and nobody has. Call inside a transaction on jobs. */
async function bookNext(j: Job, after: string): Promise<Job | null> {
  const next = nextVisit(j, after);
  if (!next) return null;
  const id = `visit-${next.repeat.id}-${next.repeat.n}`;
  // Reopening and finishing a visit again, or a colleague having done it, doesn't book two.
  if (await db.jobs.filter((x) => x.repeat?.id === next.repeat.id && x.repeat.n > j.repeat!.n).count()) return null;
  const { contactId, customerName, phone, title, address, details, startTime, plannedMinutes, employeeId, employeeName, pricing, fixedPrice, rate, costRate, equipmentId, equipmentWork } = j;
  const job: Job = { ...newJob({ contactId, customerName, phone, title, address, details, startTime, plannedMinutes, employeeId, employeeName, pricing, fixedPrice, rate, costRate, equipmentId, equipmentWork, date: next.date }, id), repeat: next.repeat };
  await db.jobs.put(job);
  return job;
}

const change = (id: string, from: Job['status'][], sorry: string, patch: (j: Job) => Partial<Job>) => db.transaction('rw', db.jobs, async () => {
  const j = await db.jobs.get(id);
  if (!j) throw new Error('That job no longer exists.');
  if (!from.includes(j.status)) throw new Error(sorry);
  await db.jobs.put({ ...j, ...patch(j), updatedAt: now() });
});
export const startJob = (id: string) => change(id, ['booked'], 'This job has already been started or closed.', () => ({ status: 'started', startedAt: now() }));
/** Cancels a job. If it repeats, the next visit is still booked unless they all stop. */
export async function cancelJob(id: string, stopAll = false): Promise<Job | null> {
  return db.transaction('rw', db.jobs, async () => {
    await change(id, ['booked', 'started'], 'Only a job that isn’t finished can be cancelled.', (j) => ({ status: 'cancelled', repeat: stopAll ? undefined : j.repeat }));
    const j = (await db.jobs.get(id))!;
    return bookNext(j, j.date);
  });
}
export const rebookJob = (id: string) => change(id, ['cancelled'], 'This job isn’t cancelled.', () => ({ status: 'booked', startedAt: undefined }));

export interface Finish { minutes: number; materials: JobMaterial[]; workDone?: string; finishedOn: string; signature?: Job['signature']; by?: string }

export async function finishJob(id: string, f: Finish): Promise<Job & { next?: Job }> {
  if (f.signature && (!f.signature.name.trim() || receiptKind(f.signature.data) !== 'image')) throw new Error('Add the name of the person who signed.');
  const fields = await ownFields('job');
  const done = await db.transaction('rw', db.jobs, db.inventory, db.stockMovements, db.equipmentLog, async () => {
    const j = await db.jobs.get(id);
    if (!j) throw new Error('That job no longer exists.');
    if (j.status !== 'booked' && j.status !== 'started') throw new Error('This job is already closed.');
    const next: Job = { ...j, minutes: f.minutes, materials: usedMaterials(f.materials), workDone: f.workDone?.trim() || undefined, finishedOn: f.finishedOn, finishedBy: f.by, signature: f.signature, status: 'done', updatedAt: now() };
    const problem = finishProblem(next), empty = stillToFill(fields, j.customFields);
    if (problem) throw new Error(problem);
    if (empty.length) throw new Error(`Fill in ${empty.map((x) => x.label).join(', ')} first, under Your own fields.`);
    for (const [sku, qty] of stockUsed(next)) {
      const item = await findItem(sku);
      const free = item ? available(item) : 0;
      if (!item || free < qty) throw new Error(`Stock shows ${free} of ${item?.name ?? sku} free, and this job used ${qty}. Correct the stock count, or untick “From stock”.`);
      await moveStock({ sku, type: 'dispatch', onHandDelta: -qty, reservedDelta: 0, ref: j.number, note: `Used on ${j.title}`, by: f.by });
    }
    await db.jobs.put(next);
    if (next.equipmentId) await db.equipmentLog.put({ id: `job-${next.id}`, equipmentId: next.equipmentId, on: f.finishedOn, kind: next.equipmentWork ?? 'service', note: next.workDone || next.title, by: f.by, jobId: next.id, addedAt: now() });
    const later = await bookNext(next, f.finishedOn);
    return later ? { ...next, next: later } : next;
  });
  await recordWork(done.employeeId, 'task_done', `job-${done.id}`, `${done.number}, ${done.title}`).catch(console.warn);
  return done;
}

/** Opens a finished job again to correct it. Its stock goes back, and it needs signing again. A next visit already booked stays. */
export async function reopenJob(id: string, by?: string): Promise<void> {
  await db.transaction('rw', db.jobs, db.invoices, db.inventory, db.stockMovements, db.equipmentLog, async () => {
    const j = await db.jobs.get(id);
    if (j?.status !== 'done') throw new Error('Only a finished job can be reopened.');
    if (jobBilled(j, await db.invoices.toArray())) throw new Error('This job is on an invoice. Delete the draft or void the invoice first.');
    for (const [sku, qty] of stockUsed(j)) await moveStock({ sku, type: 'return', onHandDelta: qty, reservedDelta: 0, ref: j.number, note: 'Job reopened', by });
    await db.equipmentLog.delete(`job-${j.id}`);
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
      notes: j.quote ? [`From quote ${j.quote.label}.`, j.quote.deposit ? `Deposit agreed: ${j.quote.depositPct}%.` : ''].filter(Boolean).join(' ') : undefined,
    };
    if (!(await db.invoices.get(`job-${j.id}`))) draft.id = `job-${j.id}`; // taken only if an earlier one was voided
    await db.invoices.put(draft);
    await db.jobs.update(j.id, { invoiceId: draft.id, updatedAt: now() });
    return draft;
  });
}
