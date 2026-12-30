// packages/storage/src/timeTracking.ts
//
// Time spent on customers' work, and turning what's billable into an invoice.
// Time counts as billed while the invoice it's on exists, so deleting a draft
// or voiding an invoice makes it billable again.

import { dayHere } from './country';
import { Contact, db } from './db';
import { newRecordId } from './contract/ids';
import { Invoice, InvoiceLine, newDraft, ukDate } from './invoicing';
import type { VatCode } from './vat';

export interface TimeEntry {
  id: string;
  employeeId?: number;
  employeeName: string;
  contactId?: number;
  customerName?: string;
  date: string;
  minutes: number;
  note: string;
  billable: boolean;
  /** Pounds an hour, before VAT. */
  rate?: number;
  invoiceId?: string;
  /** The task or board item it was spent on, to compare with the estimate (estimates.ts). */
  on?: SpentOn;
  /** On something in a private app: who it's locked for (privateApps.ts). */
  locked?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SpentOn { kind: 'task' | 'item'; id: string }
/** Checked, because an entry can come from a colleague's computer. */
export const onOf = (e: Pick<TimeEntry, 'on'>): SpentOn | undefined => (e.on && typeof e.on === 'object' && (e.on.kind === 'task' || e.on.kind === 'item') && typeof e.on.id === 'string' ? e.on : undefined);

export const TIMER_KEY = 'biscuit_timer';
export interface Timer { startedAt: string; contactId?: number; note: string }

/** "1:30", "1.5", "1h 30m", "90m" or "45 min" as minutes, or null. A plain number is hours. */
export function parseTime(s: string): number | null {
  const t = s.trim().toLowerCase();
  let m = /^(\d{1,2}):([0-5]\d)$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/.exec(t);
  if (t && m && (m[1] || m[2])) return Math.round(Number(m[1] || 0) * 60) + Number(m[2] || 0);
  return /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 60) : null;
}
export const showTime = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
/** Hours as they appear on an invoice, to two places. */
export const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
export const worth = (e: Pick<TimeEntry, 'minutes' | 'rate' | 'billable'>) => (e.billable ? Math.round(hours(e.minutes) * (e.rate || 0) * 100) / 100 : 0);

export function timeProblem(e: Pick<TimeEntry, 'date' | 'minutes' | 'note' | 'billable' | 'rate' | 'contactId'>, today: string): string | null {
  if (!e.date || e.date > today) return 'Choose a day that isn’t in the future.';
  if (!(e.minutes > 0) || e.minutes > 24 * 60) return 'Say how long it took, such as 1:30, up to 24 hours.';
  if (!e.note.trim()) return 'Say what you did.';
  if (e.billable && e.contactId == null) return 'Choose the customer to bill, or untick “Bill the customer”.';
  if (e.billable && !((e.rate ?? 0) > 0)) return 'Add the rate for an hour.';
  return null;
}

export async function saveTime(e: Omit<TimeEntry, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<void> {
  const at = new Date().toISOString();
  const problem = timeProblem(e, dayHere(at));
  if (problem) throw new Error(problem);
  await db.transaction('rw', db.timeEntries, db.invoices, db.tasks, db.workItems, async () => {
    if (e.on?.kind === 'task' && !(await db.tasks.get(e.on.id))) throw new Error('That task no longer exists.');
    let locked: string | undefined;
    if (e.on?.kind === 'item') {
      const i = await db.workItems.get(e.on.id);
      if (!i) throw new Error('That item no longer exists.');
      // Time is shared with the team, and a personal board never is.
      locked = i.locked;
      if (locked && (e.billable || e.contactId != null)) throw new Error('Time in a private app can’t be for a customer or billed, because people outside the app would see it. Take the customer off, and untick “Bill the customer”.');
      if (i.personal) throw new Error('Time can’t be recorded on a Just me board, because the team can see recorded time.');
    }
    const was = e.id ? await db.timeEntries.get(e.id) : undefined;
    if (was && was.locked !== locked) throw new Error('That can’t be moved in or out of a private app. Delete it, and record it again.');
    if (was && isBilled(was, await db.invoices.toArray())) throw new Error('That time is on an invoice, so it can’t be changed.');
    await db.timeEntries.put({ ...was, ...e, ...(locked ? { locked } : {}), id: e.id ?? newRecordId(), invoiceId: undefined, createdAt: was?.createdAt ?? at, updatedAt: at });
  });
}
export async function deleteTime(id: string): Promise<void> {
  await db.transaction('rw', db.timeEntries, db.invoices, async () => {
    const e = await db.timeEntries.get(id);
    if (e && isBilled(e, await db.invoices.toArray())) throw new Error('That time is on an invoice, so it can’t be deleted.');
    await db.timeEntries.delete(id);
  });
}

export const isBilled = (e: TimeEntry, invoices: Pick<Invoice, 'id' | 'status'>[]) => !!e.invoiceId && invoices.some((i) => i.id === e.invoiceId && i.status !== 'void');

/** Time waiting to be billed, by customer. */
export function toBill(entries: TimeEntry[], invoices: Pick<Invoice, 'id' | 'status'>[]): { contactId: number; name: string; minutes: number; amount: number }[] {
  const by = new Map<number, { contactId: number; name: string; minutes: number; amount: number }>();
  for (const e of entries) {
    if (!e.billable || e.contactId == null || isBilled(e, invoices)) continue;
    const r = by.get(e.contactId) ?? { contactId: e.contactId, name: e.customerName || 'Customer', minutes: 0, amount: 0 };
    r.minutes += e.minutes;
    r.amount = Math.round((r.amount + worth(e)) * 100) / 100;
    by.set(e.contactId, r);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A draft invoice for all of a customer's unbilled time, saved with the time marked as on it. */
export async function draftFromTime(customer: Contact, o: { termsDays: number; vatCode: VatCode }): Promise<Invoice> {
  return db.transaction('rw', db.timeEntries, db.invoices, async () => {
    const invoices = await db.invoices.toArray();
    const mine = (await db.timeEntries.where('contactId').equals(customer.id!).toArray()).filter((e) => e.billable && !isBilled(e, invoices)).sort((a, b) => a.date.localeCompare(b.date));
    if (!mine.length) throw new Error('There’s no unbilled time for this customer any more.');
    const lines: InvoiceLine[] = mine.map((e) => ({ description: `${ukDate(e.date)}: ${e.note.trim()} (hours)`, quantity: hours(e.minutes), unitPrice: e.rate || 0, vatCode: o.vatCode }));
    const draft = newDraft({
      customerName: customer.company || customer.name, customerEmail: customer.email || '', billingAddress: customer.billingAddress, contactId: customer.id,
      contactSyncId: (customer as any).syncId, termsDays: o.termsDays, lines,
    } as any);
    await db.invoices.put(draft);
    for (const e of mine) await db.timeEntries.update(e.id, { invoiceId: draft.id, updatedAt: new Date().toISOString() });
    return draft;
  });
}
