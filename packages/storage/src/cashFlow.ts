// packages/storage/src/cashFlow.ts
//
// What the bank balance is likely to do over the next 13 weeks, from unpaid
// invoices, bills waiting to be paid and regular payments the person adds.
// It shows its working: every figure lists what it's made of.

import type { JournalEntry } from './db';
import { addDays, belongsTo, Invoice, invoiceTotals, isOpen } from './invoicing';
import { liveEntries } from './postings';
import { accountCode, ACCOUNTS } from './vat';

export const WEEKS = 13;
export const PLAN_KEY = 'biscuit_cash_plan';

export interface PlannedMoney {
  id: string;
  label: string;
  direction: 'in' | 'out';
  amount: number;
  /** The next time it happens. */
  from: string;
  every: 'once' | 'week' | 'month' | 'quarter' | 'year';
}
export interface CashPlan {
  /** The balance the bank shows, if the person has typed it in. */
  balance?: { amount: number; on: string };
  items: PlannedMoney[];
}

export interface CashItem { date: string; label: string; amount: number; direction: 'in' | 'out'; kind: 'invoice' | 'bill' | 'planned'; late?: boolean }
export interface CashWeek { from: string; to: string; in: number; out: number; close: number; items: CashItem[] }
export interface CashFlow { start: number; weeks: CashWeek[]; lowest: { amount: number; week: string }; shortFrom: string | null }

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export function bankBalance(ledger: JournalEntry[], today: string): number {
  const bank = accountCode(ACCOUNTS.bank);
  return liveEntries(ledger).filter((e) => e.entryDate <= today)
    .reduce((t, e) => t + (accountCode(e.debitAccount) === bank ? pence(e.amount) : 0) - (accountCode(e.creditAccount) === bank ? pence(e.amount) : 0), 0) / 100;
}

/** The nth time something happens. Counted from the first date, so the 31st goes back to the 31st after a short month. */
export function occurrence(p: PlannedMoney, n: number): string {
  if (p.every === 'week') return addDays(p.from, 7 * n);
  const add = { once: 0, month: 1, quarter: 3, year: 12 }[p.every] * n;
  const [y, m, d] = p.from.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + add + 1, 0));
  last.setUTCDate(Math.min(d, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

/** How late a customer usually pays, in days, from at least two paid invoices. Never early, and at most 90. */
export function usualDelay(inv: Invoice, all: Invoice[]): number {
  const paid = all.filter((i) => i.id !== inv.id && i.status === 'paid' && i.dueDate && i.payments.length && (i.contactId != null ? belongsTo(i, { id: inv.contactId } as any) : i.customerName === inv.customerName));
  if (paid.length < 2) return 0;
  const late = paid.map((i) => days(i.dueDate!, i.payments.map((p) => p.date.slice(0, 10)).sort().at(-1)!));
  return Math.min(90, Math.max(0, Math.round(late.reduce((a, b) => a + b, 0) / late.length)));
}

export interface WaitingBill { counterparty?: string; reference?: string; grossAmount?: number; type?: string; status?: string; invoiceDate?: string; timestamp?: string; category?: string; /** Tax to hold back when it's paid. The amount is already less this. */ cis?: { deducted?: number } }

/** When a waiting bill is expected to be paid. Suppliers' bills get 30 days. Money owed to staff and refunds go out this week. */
export function billDue(b: WaitingBill, today: string): string {
  return b.category === 'Supplier Payable' ? addDays((b.invoiceDate || b.timestamp || today).slice(0, 10), 30) : today;
}

export function cashFlow(input: { today: string; start: number; invoices: Invoice[]; bills: WaitingBill[]; plan: PlannedMoney[]; /** Card payments Stripe hasn't paid out yet. */ withStripe?: number; /** Wages, PAYE, pensions and CIS tax recorded and not yet paid. */ pay?: { label: string; due?: string; amount: number }[] }): CashFlow {
  const { today } = input;
  const end = addDays(today, WEEKS * 7 - 1);
  const items: CashItem[] = [];
  if (pence(input.withStripe) > 0) items.push({ date: addDays(today, 3), label: 'Card payments Stripe hasn’t paid out yet, before its fee', amount: pence(input.withStripe) / 100, direction: 'in', kind: 'planned' });
  for (const i of input.invoices) {
    if (!isOpen(i)) continue;
    const amount = pence(invoiceTotals(i).balance * i.fxRate);
    if (amount <= 0) continue;
    const due = i.dueDate || addDays(i.issueDate || today, 30);
    const usual = addDays(due, usualDelay(i, input.invoices));
    // Already later than they usually are: allow two weeks to chase it.
    const date = usual < today ? addDays(today, 14) : usual;
    items.push({ date, label: `${i.customerName} · ${i.number}`, amount: amount / 100, direction: 'in', kind: 'invoice', ...(due < today ? { late: true } : {}) });
  }
  for (const b of input.bills) {
    if (b.type !== 'outgoing' || b.status !== 'Pending' || pence(b.grossAmount) <= 0) continue;
    const due = billDue(b, today);
    items.push({ date: due < today ? today : due, label: [b.counterparty, b.reference].filter(Boolean).join(' · '), amount: pence(b.grossAmount) / 100, direction: 'out', kind: 'bill', ...(due < today ? { late: true } : {}) });
  }
  for (const o of input.pay ?? []) {
    const due = o.due ?? today;
    items.push({ date: due < today ? today : due, label: o.label, amount: pence(o.amount) / 100, direction: 'out', kind: 'bill', ...(due < today ? { late: true } : {}) });
  }
  for (const p of input.plan) {
    for (let n = 0; n < 5000; n++) {
      const date = occurrence(p, n);
      if (date > end) break;
      if (date >= today) items.push({ date, label: p.label, amount: pence(p.amount) / 100, direction: p.direction, kind: 'planned' });
      if (p.every === 'once') break;
    }
  }
  let close = pence(input.start);
  const weeks: CashWeek[] = [];
  for (let w = 0; w < WEEKS; w++) {
    const from = addDays(today, w * 7), to = addDays(from, 6);
    const mine = items.filter((i) => i.date >= from && i.date <= to).sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
    const sum = (d: 'in' | 'out') => mine.reduce((t, i) => t + (i.direction === d ? pence(i.amount) : 0), 0);
    close += sum('in') - sum('out');
    weeks.push({ from, to, in: sum('in') / 100, out: sum('out') / 100, close: close / 100, items: mine });
  }
  const low = weeks.reduce((a, b) => (b.close < a.close ? b : a));
  return { start: pence(input.start) / 100, weeks, lowest: { amount: low.close, week: low.from }, shortFrom: weeks.find((w) => w.close < 0)?.from ?? null };
}
