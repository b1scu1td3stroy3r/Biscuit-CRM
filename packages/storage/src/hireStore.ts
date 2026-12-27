// packages/storage/src/hireStore.ts
//
// Saves what's for hire and who's hired it. Whether something's free is checked
// in the same transaction that books it, so two tabs can't both take the last one.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { Hire, HireInput, HireItem, billedTo, chargedTo, hireDays, hireLines, hireProblem, itemProblem } from './hire';
import { Invoice, newDraft } from './invoicing';
import { randomRef } from './refs';
import type { VatCode } from './vat';

const now = () => new Date().toISOString();
export const ukToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });

export async function saveHireItem(i: Pick<HireItem, 'name' | 'quantity' | 'dayRate' | 'weekRate' | 'notes' | 'retired'>, id?: string): Promise<HireItem> {
  const problem = itemProblem(i);
  if (problem) throw new Error(problem);
  return db.transaction('rw', db.hireItems, async () => {
    const was = id ? await db.hireItems.get(id) : undefined;
    if (id && !was) throw new Error('That isn’t there any more.');
    const row: HireItem = { id: was?.id ?? newRecordId(), name: i.name.trim(), quantity: i.quantity, dayRate: i.dayRate, weekRate: i.weekRate || undefined, notes: i.notes?.trim() || undefined, retired: i.retired || undefined, createdAt: was?.createdAt ?? now(), updatedAt: now() };
    await db.hireItems.put(row);
    return row;
  });
}

export async function saveHire(input: HireInput, id?: string, today = ukToday()): Promise<Hire> {
  return db.transaction('rw', db.hires, db.hireItems, db.invoices, async () => {
    const [items, hires] = await Promise.all([db.hireItems.toArray(), db.hires.toArray()]), was = hires.find((h) => h.id === id);
    if (id && !was) throw new Error('That hire isn’t there any more.');
    if (was && was.status !== 'booked') throw new Error('Only a booking that hasn’t gone out can be changed.');
    if (was && billedTo(was, await db.invoices.toArray())) throw new Error('It’s been invoiced. Void that invoice first, then change it.');
    const problem = hireProblem(input, items, hires, today, id);
    if (problem) throw new Error(problem);
    const h: Hire = {
      id: was?.id ?? newRecordId(), number: was?.number ?? randomRef('HIRE', 6), contactId: input.contactId, customerName: input.customerName, from: input.from, to: input.to, status: 'booked',
      // Prices come from the list, not the form, and stay as they were for what was already booked.
      lines: input.lines.map((l) => { const i = items.find((x) => x.id === l.itemId)!, old = was?.lines.find((x) => x.itemId === l.itemId); return { itemId: i.id, name: i.name, quantity: l.quantity, dayRate: old?.dayRate ?? i.dayRate, weekRate: old ? old.weekRate : i.weekRate }; }),
      deposit: input.deposit || undefined, depositTaken: was?.depositTaken, notes: input.notes?.trim() || undefined, bills: was?.bills ?? [], createdAt: was?.createdAt ?? now(), updatedAt: now(),
    };
    await db.hires.put(h);
    return h;
  });
}

async function change(id: string, from: Hire['status'], wrong: string, patch: (h: Hire, all: Hire[], items: HireItem[]) => Partial<Hire>): Promise<Hire> {
  return db.transaction('rw', db.hires, db.hireItems, async () => {
    const all = await db.hires.toArray(), h = all.find((x) => x.id === id);
    if (!h) throw new Error('That hire isn’t there any more.');
    if (h.status !== from) throw new Error(wrong);
    const next = { ...h, ...patch(h, all, await db.hireItems.toArray()), updatedAt: now() };
    await db.hires.put(next);
    return next;
  });
}
/** They've collected it. Early starts the hire today, if it's free until then. */
export async function handOver(id: string, o: { depositTaken?: boolean } = {}, today = ukToday()): Promise<Hire> {
  const invoices = await db.invoices.toArray();
  return change(id, 'booked', 'This has already gone out, or was cancelled.', (h, all, items) => {
    const from = today < h.from ? today : h.from;
    if (h.to < today) throw new Error('This booking has already ended. Change its dates first.');
    if (from !== h.from) {
      if (billedTo(h, invoices)) throw new Error('It’s been invoiced from its first day. To start it earlier, void that invoice and change the dates.');
      const problem = hireProblem({ ...h, from }, items, all, today, id);
      if (problem) throw new Error(problem);
    }
    return { status: 'out', from, depositTaken: o.depositTaken ?? h.depositTaken };
  });
}
export const takeBack = (id: string, o: { backOn: string; notes?: string; depositReturned?: boolean }, today = ukToday()) => change(id, 'out', 'This isn’t out.', (h) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.backOn) || o.backOn < h.from || o.backOn > today) throw new Error('Choose the day it came back: after it went out, and not in the future.');
  return { status: 'back', backOn: o.backOn, notes: o.notes?.trim() || h.notes, depositReturned: o.depositReturned };
});
export const cancelHire = (id: string) => change(id, 'booked', 'Only a booking that hasn’t gone out can be cancelled.', () => ({ status: 'cancelled' }));
export const returnDeposit = (id: string) => change(id, 'back', 'It hasn’t come back yet.', () => ({ depositReturned: true }));

/** A draft for whatever hasn't been invoiced, to check and issue. */
export async function invoiceHire(id: string, o: { termsDays: number; vatCode: VatCode }, today = ukToday()): Promise<Invoice> {
  return db.transaction('rw', db.hires, db.invoices, db.contacts, async () => {
    const h = await db.hires.get(id);
    if (!h) throw new Error('That hire isn’t there any more.');
    const c: any = h.contactId != null ? await db.contacts.get(h.contactId) : undefined;
    if (!c || c.isDeleted) throw new Error('That customer isn’t here any more.');
    const billed = billedTo(h, await db.invoices.toArray()), lines = hireLines(h, billed, today, o.vatCode);
    if (!lines.length) throw new Error('There’s nothing left to invoice.');
    const inv = newDraft({ contactId: c.id, contactSyncId: c.syncId, customerName: c.company || c.name, customerEmail: c.email, billingAddress: c.billingAddress, termsDays: o.termsDays, lines });
    inv.notes = `Hire ${h.number}.`;
    // Two people doing this apart get the same invoice, not two. The number is taken only if an earlier one was voided.
    const own = `hire-${h.id}-${billed ? hireDays(h.from, billed) : 0}`;
    if (!(await db.invoices.get(own))) inv.id = own;
    await db.invoices.add(inv);
    await db.hires.update(id, { bills: [...h.bills, { invoiceId: inv.id, to: chargedTo(h, today) }], updatedAt: now() });
    return inv;
  });
}
