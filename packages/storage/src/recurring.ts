// packages/storage/src/recurring.ts
//
// Repeat invoices: subscriptions, retainers, rent and service plans. When one
// is due, Biscuit makes a draft to check and send; nothing goes to a customer
// by itself. Each period has its own invoice ID, so it's billed once even if
// two people press the button on different computers.

import { Contact, db } from './db';
import { newRecordId } from './contract/ids';
import { addDays, Invoice, InvoiceLine, lineNet, newDraft, ukDate } from './invoicing';

export type Unit = 'week' | 'month' | 'year';
export interface RecurringInvoice {
  id: string;
  contactId?: number;
  customerName: string;
  lines: InvoiceLine[];
  every: number;
  unit: Unit;
  /** The first invoice's date. Later ones keep its day of the month, or the last day of a shorter month. */
  start: string;
  /** Nothing is billed for a period beginning after this. */
  end?: string;
  /** Periods dealt with so far. */
  made: number;
  status: 'active' | 'paused' | 'ended';
  termsDays: number;
  /** Who's buying. Consumers have their own rules for subscriptions, so their cards aren't kept (savedCards.ts). */
  buyer?: 'business' | 'consumer';
  card?: import('./savedCards').SavedCard;
  /** The last time their card didn't work, until it does. */
  cardProblem?: { invoiceId: string; at: string; text: string };
  createdAt: string;
  updatedAt: string;
}

/** The date of invoice number n, counting from 0. Worked out from the start each time, so the 31st doesn't drift to the 28th. */
export function occurrence(r: Pick<RecurringInvoice, 'start' | 'every' | 'unit'>, n: number): string {
  if (r.unit === 'week') return addDays(r.start, 7 * r.every * n);
  const [y, m, d] = r.start.split('-').map(Number);
  const month = m - 1 + (r.unit === 'year' ? 12 : 1) * r.every * n;
  const last = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, month, Math.min(d, last))).toISOString().slice(0, 10);
}

/** The next invoice's date, or null if there won't be one. */
export function nextDate(r: RecurringInvoice): string | null {
  if (r.status === 'ended') return null;
  const d = occurrence(r, r.made);
  return r.end && d > r.end ? null : d;
}

const MOST = 60;
/** The dates waiting to be billed. */
export function dueDates(r: RecurringInvoice, today: string): string[] {
  const out: string[] = [];
  if (r.status !== 'active') return out;
  for (let n = r.made; out.length < MOST; n++) {
    const d = occurrence(r, n);
    if (d > today || (r.end && d > r.end)) break;
    out.push(d);
  }
  return out;
}

export const howOften = (r: Pick<RecurringInvoice, 'every' | 'unit'>) => (r.every === 1 ? `every ${r.unit}` : `every ${r.every} ${r.unit}s`);
export const eachTime = (r: Pick<RecurringInvoice, 'lines'>) => Math.round(r.lines.reduce((t, l) => t + lineNet(l), 0) * 100) / 100;
/** What the active ones come to in an average month, before VAT. */
export function monthlyValue(rs: RecurringInvoice[], today: string): number {
  const a = rs.filter((r) => r.status === 'active' && r.start <= today && nextDate(r)).reduce((t, r) => t + (eachTime(r) * (r.unit === 'week' ? 52 / 12 : r.unit === 'month' ? 1 : 1 / 12)) / r.every, 0);
  return Math.round(a * 100) / 100;
}

export function recurringProblem(r: Pick<RecurringInvoice, 'contactId' | 'lines' | 'every' | 'start' | 'end' | 'termsDays'>, today: string, billed = false): string | null {
  if (r.contactId == null) return 'Choose the customer.';
  if (!r.lines.length || r.lines.some((l) => !l.description.trim())) return 'Say what each line is for.';
  if (r.lines.some((l) => !(l.quantity > 0) || !(l.unitPrice > 0))) return 'Each line needs a quantity and a price.';
  if (!Number.isInteger(r.every) || r.every < 1 || r.every > 52) return 'Say how often, from 1 to 52.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.start)) return 'Choose the first invoice’s date.';
  if (!billed && r.start < addDays(today, -366)) return 'The first invoice can’t be more than a year ago.';
  if (r.end && r.end < r.start) return 'The end date is before the start.';
  if (!(r.termsDays >= 0)) return 'Add the days they have to pay.';
  return null;
}

type Details = Pick<RecurringInvoice, 'contactId' | 'customerName' | 'lines' | 'every' | 'unit' | 'start' | 'end' | 'termsDays' | 'buyer'>;

/** Saves a new one, or changes to the lines, terms and end date. Those apply from the next invoice. */
export async function saveRecurring(p: Details, today: string, id?: string): Promise<void> {
  await db.transaction('rw', db.recurringInvoices, async () => {
    const was = id ? await db.recurringInvoices.get(id) : undefined;
    if (id && !was) throw new Error('That repeat invoice no longer exists.');
    const problem = recurringProblem(p, today, !!was?.made);
    if (problem) throw new Error(problem);
    if (was?.made && (p.start !== was.start || p.every !== was.every || p.unit !== was.unit || p.contactId !== was.contactId)) throw new Error('It has already billed, so its customer and dates can’t change. End it and start another.');
    const at = new Date().toISOString();
    await db.recurringInvoices.put({ ...(was ?? { id: newRecordId(), made: 0, status: 'active', createdAt: at }), ...p, end: p.end || undefined, updatedAt: at });
  });
}

export async function setRecurringStatus(id: string, status: RecurringInvoice['status'], today: string): Promise<void> {
  await db.transaction('rw', db.recurringInvoices, async () => {
    const r = await db.recurringInvoices.get(id);
    if (!r) throw new Error('That repeat invoice no longer exists.');
    if (r.status === 'ended') throw new Error('It has ended. Start another instead.');
    let made = r.made;
    // Periods that began while it was paused aren't billed.
    if (r.status === 'paused' && status === 'active') while (occurrence(r, made) < today) made++;
    await db.recurringInvoices.put({ ...r, status, made, updatedAt: new Date().toISOString() });
  });
}

/** Makes a draft for every period that's due, for everyone or just one. */
export async function makeDueInvoices(today: string, only?: string): Promise<{ made: Invoice[]; problems: string[] }> {
  return db.transaction('rw', db.recurringInvoices, db.invoices, db.contacts, async () => {
    const made: Invoice[] = [], problems: string[] = [];
    for (const r of await db.recurringInvoices.toArray()) {
      if (only !== undefined && r.id !== only) continue;
      const dates = dueDates(r, today);
      if (!dates.length) continue;
      const c: Contact | undefined = r.contactId != null ? await db.contacts.get(r.contactId) : undefined;
      if (!c || c.isDeleted) { problems.push(`${r.customerName} isn’t in your customers any more, so nothing was made for them.`); continue; }
      for (const [i, date] of dates.entries()) {
        const id = `rec-${r.id}-${date}`;
        if (await db.invoices.get(id)) continue;
        const to = addDays(occurrence(r, r.made + i + 1), -1);
        // The same on every computer, so two people making it apart don't clash.
        const inv = newDraft({
          customerName: c.company || c.name, customerEmail: c.email || '', billingAddress: c.billingAddress, contactId: c.id, contactSyncId: (c as any).syncId, termsDays: r.termsDays,
          lines: r.lines.map((l) => ({ ...l, description: `${l.description.trim()}, ${ukDate(date)} to ${ukDate(to)}` })),
        }, `${date}T00:00:00.000Z`);
        made.push({ ...inv, id });
        await db.invoices.put({ ...inv, id });
      }
      await db.recurringInvoices.put({ ...r, made: r.made + dates.length, updatedAt: `${today}T00:00:00.000Z` });
    }
    return { made, problems };
  });
}
