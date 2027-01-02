// packages/storage/src/simpleView.ts
//
// The simple view: one person running a business sees five screens (customers,
// quotes, invoices, money, tasks) instead of every department's. It's the same
// records either way, so switching back and forth loses nothing.

import { taxYearHere } from './country';
import type { BoardTask, Contact, JournalEntry } from './db';
import { agedDebtors, belongsTo, daysOverdue, Invoice, invoiceTotals, isOpen } from './invoicing';
import { ledgerStatements } from './ledger';
import { liveEntries } from './postings';
import { accountCode, ACCOUNTS } from './vat';

const KEY = 'biscuit_view';
type Choice = 'simple' | 'full';

/** What the person chose, if they have. Kept with the workspace's other settings. */
export function loadViewChoice(): Choice | null {
  try { const v = globalThis.localStorage?.getItem(KEY); return v === 'simple' || v === 'full' ? v : null; } catch { return null; }
}
export function saveViewChoice(c: Choice) {
  try { globalThis.localStorage?.setItem(KEY, c); } catch { /* storage blocked: it just isn't remembered */ }
}

/** Only for whoever runs the business. On to begin with if they work alone; once there are colleagues, only if chosen. */
export function startsSimple(p: { role?: string | null; personal?: boolean; staff: number; choice: Choice | null }): boolean {
  if (p.role !== 'MD') return false;
  return p.choice ? p.choice === 'simple' : !!p.personal && p.staff <= 1;
}

/** The two views have different screens for the same things, so a link to one still works in the other. */
export function screenFor(view: string, simple: boolean): string {
  if (simple) return view === 'kanban' || view === 'table' ? 'customers' : view;
  return view === 'customers' ? 'kanban' : view === 'invoices' || view === 'money' ? 'finance' : view;
}

// ---- customers ----

export type CustomerFilter = 'all' | 'leads' | 'customers' | 'owing';
export interface CustomerRow { contact: Contact; name: string; person: string; lead: boolean; owed: number; overdue: boolean }
const LEADS = new Set(['Prospect', 'Lead', 'Callback']);

/** Customers with what they owe, those who owe the most overdue first, then by name. */
export function customerRows(contacts: Contact[], invoices: Invoice[], today: string, search = '', filter: CustomerFilter = 'all'): CustomerRow[] {
  const open = invoices.filter(isOpen), sold = invoices.filter((i) => i.status !== 'draft' && i.status !== 'void');
  const q = search.trim().toLowerCase();
  return contacts
    .filter((c) => !c.isDeleted)
    .map((contact) => {
      const mine = open.filter((i) => belongsTo(i, contact as any));
      return {
        contact, name: contact.company || contact.name, person: contact.company ? contact.name : '',
        // Their stage can lag behind: somebody who's been invoiced has bought something.
        lead: LEADS.has(contact.stage) && !sold.some((i) => belongsTo(i, contact as any)), owed: agedDebtors(mine, today).total, overdue: mine.some((i) => daysOverdue(i, today) > 0),
      };
    })
    .filter((r) => (filter === 'leads' ? r.lead : filter === 'customers' ? !r.lead : filter === 'owing' ? r.owed > 0 : true))
    .filter((r) => !q || [r.name, r.person, r.contact.email, r.contact.phone, r.contact.accountNumber].some((v) => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.overdue ? b.owed - a.owed : 0) || a.name.localeCompare(b.name));
}

// ---- money ----

export interface MoneySummary {
  owed: number;
  overdue: number;
  /** Overdue invoices, the latest first. */
  late: { id: string; number: string; customer: string; amount: number; days: number }[];
  monthIn: number;
  monthOut: number;
  /** Before tax, since the tax year began. */
  profit: number;
  taxYearFrom: string;
}

/** 6 April, the start of the UK tax year a date falls in. For HMRC's own rules. Anything every company sees uses taxYearHere (country.ts). */
export function taxYearStart(today: string): string {
  const year = Number(today.slice(0, 4));
  return today >= `${year}-04-06` ? `${year}-04-06` : `${year - 1}-04-06`;
}

export function moneySummary(invoices: Invoice[], ledger: JournalEntry[], today: string): MoneySummary {
  const aged = agedDebtors(invoices, today);
  const taxYearFrom = taxYearHere(today);
  const entries = liveEntries(ledger).filter((e) => e.entryDate <= today);
  // Opening balances brought over from another system aren't money that moved.
  const month = entries.filter((e) => e.source !== 'opening' && e.reference !== 'OPENING' && e.entryDate.slice(0, 7) === today.slice(0, 7));
  const bank = accountCode(ACCOUNTS.bank);
  const moved = (side: 'debitAccount' | 'creditAccount') => Math.round(month.reduce((a, e) => a + (accountCode(e[side]) === bank ? e.amount : 0), 0) * 100) / 100;
  return {
    owed: aged.total,
    overdue: Math.round((aged.total - aged.current) * 100) / 100,
    late: invoices.filter((i) => isOpen(i) && daysOverdue(i, today) > 0)
      .map((i) => ({ id: i.id, number: i.number, customer: i.customerName, amount: Math.round(invoiceTotals(i).balance * i.fxRate * 100) / 100, days: daysOverdue(i, today) }))
      .sort((a, b) => b.days - a.days),
    monthIn: moved('debitAccount'),
    monthOut: moved('creditAccount'),
    profit: ledgerStatements(entries.filter((e) => e.entryDate >= taxYearFrom)).netProfit,
    taxYearFrom,
  };
}

// ---- tasks ----

export function groupTasks(tasks: BoardTask[], today: string): { late: BoardTask[]; today: BoardTask[]; later: BoardTask[]; done: BoardTask[] } {
  const by = (a: BoardTask, b: BoardTask) => (a.dueDate || '9').localeCompare(b.dueDate || '9') || a.title.localeCompare(b.title);
  const open = tasks.filter((t) => t.status !== 'Done').sort(by);
  return {
    late: open.filter((t) => t.dueDate && t.dueDate < today),
    today: open.filter((t) => t.dueDate === today),
    later: open.filter((t) => !t.dueDate || t.dueDate > today),
    done: tasks.filter((t) => t.status === 'Done').sort((a, b) => by(b, a)),
  };
}
