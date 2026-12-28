// packages/storage/src/hire.ts
//
// Things hired out to customers: what's free, what it costs, and what's late.
// Rules only; saving is in hireStore.ts.
//
// A day is a calendar day, and both the first and the last count. Something
// that's late back is still out, whatever its booking says.

import { locale } from './country';
import { addDays, daysBetween, InvoiceLine } from './invoicing';
import type { VatCode } from './vat';

export interface HireItem {
  id: string;
  name: string;
  /** How many you have. */
  quantity: number;
  /** Before VAT. */
  dayRate: number;
  /** For each 7 days. Empty if there isn't one. */
  weekRate?: number;
  notes?: string;
  retired?: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface HireLine { itemId: string; name: string; quantity: number; /** The rates when it was booked, so a later change doesn't alter it. */ dayRate: number; weekRate?: number }
export type HireStatus = 'booked' | 'out' | 'back' | 'cancelled';
export interface Hire {
  id: string;
  number: string;
  contactId?: number;
  customerName: string;
  lines: HireLine[];
  from: string;
  to: string;
  status: HireStatus;
  backOn?: string;
  /** Held against damage. Only a note: the money is recorded in Finance. */
  deposit?: number;
  depositTaken?: boolean;
  depositReturned?: boolean;
  /** What state it went out or came back in. */
  notes?: string;
  /** Each invoice made, and the last day it covers. */
  bills: { invoiceId: string; to: string }[];
  createdAt: string;
  updatedAt: string;
}
export type HireInput = Pick<Hire, 'contactId' | 'customerName' | 'lines' | 'from' | 'to' | 'deposit' | 'notes'>;

export const HIRE_STATUS: Record<HireStatus, string> = { booked: 'Booked', out: 'Out', back: 'Back', cancelled: 'Cancelled' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const p = (n: number) => Math.round(n * 100) / 100;
export const hireDays = (from: string, to: string) => daysBetween(from, to) + 1;

/** One of an item for so many days: whole weeks at the weekly rate, and never more for part of a week than for all of it. */
export function hirePrice(l: Pick<HireLine, 'dayRate' | 'weekRate'>, days: number): number {
  if (days <= 0) return 0;
  if (!l.weekRate) return p(days * l.dayRate);
  return p(Math.floor(days / 7) * l.weekRate + Math.min((days % 7) * l.dayRate, l.weekRate));
}
/** The last day to charge for. Back early still pays for the booking; back late pays for the extra. */
export const chargedTo = (h: Pick<Hire, 'to' | 'status' | 'backOn'>, today: string) => { const end = h.status === 'back' ? h.backOn || h.to : h.status === 'out' ? today : h.to; return end > h.to ? end : h.to; };
export const daysLate = (h: Pick<Hire, 'to' | 'status'>, today: string) => (h.status === 'out' ? Math.max(0, daysBetween(h.to, today)) : 0);
export const hireTotal = (h: Pick<Hire, 'lines' | 'from'>, to: string) => p(h.lines.reduce((n, l) => n + p(l.quantity * hirePrice(l, hireDays(h.from, to))), 0));

/** When an item isn't on the shelf because of this hire, or null. */
function away(h: Hire, today: string): { from: string; to: string } | null {
  if (h.status === 'booked') return { from: h.from, to: h.to };
  return h.status === 'out' ? { from: h.from, to: h.to < today ? today : h.to } : null;
}
const count = (h: Hire, itemId: string) => h.lines.reduce((n, l) => n + (l.itemId === itemId ? l.quantity : 0), 0);

/** The fewest free on any day, and the first day it's that few. Below 0 if it's been booked twice. */
export function freeBetween(item: Pick<HireItem, 'id' | 'quantity'>, from: string, to: string, hires: Hire[], today: string, except?: string): { free: number; on: string } {
  const out = hires.filter((h) => h.id !== except).flatMap((h) => { const a = away(h, today), n = count(h, item.id); return a && n && a.from <= to && a.to >= from ? [{ ...a, n }] : []; });
  // It can only get busier on a day that something goes out.
  let worst = { free: item.quantity, on: from };
  for (const day of [...new Set([from, ...out.map((o) => o.from).filter((d) => d > from)])].sort()) {
    const free = item.quantity - out.reduce((n, o) => n + (o.from <= day && o.to >= day ? o.n : 0), 0);
    if (free < worst.free) worst = { free, on: day };
  }
  return worst;
}

/** Items promised to more people than you have, such as when two computers took a booking while offline. */
export function overbooked(items: HireItem[], hires: Hire[], today: string): { item: HireItem; on: string; short: number }[] {
  return items.flatMap((item) => { const w = freeBetween(item, today, '9999-12-31', hires, today); return w.free < 0 ? [{ item, on: w.on, short: -w.free }] : []; });
}

export function itemProblem(i: Pick<HireItem, 'name' | 'quantity' | 'dayRate' | 'weekRate'>): string | null {
  if (!i.name.trim()) return 'Say what it is.';
  if (!Number.isInteger(i.quantity) || i.quantity < 1) return 'Say how many you have.';
  if (!(i.dayRate >= 0)) return 'Say what it costs a day.';
  if (i.weekRate != null && !(i.weekRate > 0)) return 'The weekly price should be more than 0, or left empty.';
  return null;
}
const ukDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', timeZone: 'UTC' });

export function hireProblem(h: HireInput, items: HireItem[], hires: Hire[], today: string, except?: string): string | null {
  if (h.contactId == null) return 'Choose the customer.';
  if (!DATE.test(h.from) || !DATE.test(h.to)) return 'Choose the first and last day.';
  if (h.to < h.from) return 'The last day is before the first.';
  if (hireDays(h.from, h.to) > 731) return 'Book up to two years at a time.';
  if (!h.lines.length) return 'Choose what they’re hiring.';
  if (h.lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) return 'Say how many of each.';
  if (h.deposit != null && !(h.deposit >= 0)) return 'Check the deposit.';
  for (const id of new Set(h.lines.map((l) => l.itemId))) {
    const item = items.find((i) => i.id === id), want = h.lines.reduce((n, l) => n + (l.itemId === id ? l.quantity : 0), 0);
    if (!item) return 'One of those isn’t on your list any more.';
    const { free, on } = freeBetween(item, h.from, h.to, hires, today, except);
    if (want > free) return free > 0 ? `Only ${free} of ${item.name} ${free === 1 ? 'is' : 'are'} free on ${ukDay(on)}.` : `${item.name} is all out on ${ukDay(on)}.`;
  }
  return null;
}

/** The last day already invoiced, going by invoices that still stand. */
export const billedTo = (h: Pick<Hire, 'bills'>, invoices: { id: string; status: string }[]): string | null =>
  h.bills.filter((b) => invoices.some((i) => i.id === b.invoiceId && i.status !== 'void')).map((b) => b.to).sort().pop() ?? null;

/** Lines for what hasn't been invoiced yet. Extra days cost what the whole hire comes to, less what was billed. */
export function hireLines(h: Hire, billed: string | null, today: string, vatCode: VatCode): InvoiceLine[] {
  const to = chargedTo(h, today), from = billed ? addDays(billed, 1) : h.from;
  if (h.status === 'cancelled' || to < from) return [];
  const days = hireDays(from, to), when = `${ukDay(from)} to ${ukDay(to)}, ${days} ${days === 1 ? 'day' : 'days'}`;
  return h.lines.map((l) => ({ description: `Hire of ${l.name}, ${when}${billed ? ' (extra)' : ''}`, quantity: l.quantity, unitPrice: p(hirePrice(l, hireDays(h.from, to)) - (billed ? hirePrice(l, hireDays(h.from, billed)) : 0)), vatCode })).filter((l) => !billed || l.unitPrice > 0);
}
