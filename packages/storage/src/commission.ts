// packages/storage/src/commission.ts
//
// What salespeople have earned: a share of what customers pay, or are invoiced,
// worked out a month at a time and agreed by a director. It works out a figure
// to give to payroll. It never pays anyone or puts anything in the books.
//
// It's part of somebody's pay, and everyone who can open the team's shared space
// can read what's in it. So `commission` must never be added to SYNCED_TABLES
// (tests/commission.test.ts checks). It stays on the computer it's done on, and
// in that computer's backups.
//
// Each agreed month remembers how much of every invoice it counted. The next one
// counts only the difference. So a payment entered late, a refund or a changed
// split puts itself right the month after, and nothing agreed is ever rewritten.

import type { CreditNote } from './creditNotes';
import { Contact, db, EmployeeProfile } from './db';
import { CREDIT_METHOD, Invoice, invoiceTotals } from './invoicing';
import { rank } from './progression';
import type { Quote } from './quoting';

export interface Plan {
  id: string;
  kind: 'plan';
  employeeId: number;
  /** Per cent of sales before VAT. */
  rate: number;
  /** A better rate for whatever's over this much in a month. */
  over?: number;
  overRate?: number;
  /** A fixed amount for reaching this much in a month. */
  bonusAt?: number;
  bonus?: number;
  /** When it's earned: once the customer has paid, or as soon as they're invoiced. */
  when: 'paid' | 'invoiced';
  /** Whether invoices that repeat by themselves count every time. */
  repeats: boolean;
  /** Nothing from before this day counts. */
  since: string;
  stopped?: boolean;
  updatedAt: string;
}
export interface Share { employeeId: number; pct: number }
export interface Split { id: string; kind: 'split'; invoiceId: string; shares: Share[]; by: string; updatedAt: string }
export interface CountedLine { invoiceId: string; number: string; customer: string; pct: number; /** Their share, before VAT, since it was last counted. Below zero for a refund. */ value: number }
export interface Sums { sales: number; commission: number; bonus: number; /** Left over from a month that came out below zero. */ carriedIn: number; adjust: number; due: number; pay: number; carriedOut: number }
export interface Statement extends Sums {
  id: string;
  kind: 'statement';
  employeeId: number;
  employeeName: string;
  /** Such as 2026-12. */
  month: string;
  lines: CountedLine[];
  plan: Pick<Plan, 'rate' | 'over' | 'overRate' | 'bonusAt' | 'bonus' | 'when' | 'repeats'>;
  adjustWhy?: string;
  agreedBy: string;
  agreedAt: string;
  /** The day it was handed to payroll. */
  givenOn?: string;
}
export type CommissionRow = Plan | Split | Statement;

const p = (n: number) => Math.round((Number(n) || 0) * 100), money = (n: number) => n / 100;
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
export const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const nextMonth = (month: string, by = 1) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);

// ---------------------------------------------------------------- who

type Person = Pick<EmployeeProfile, 'id' | 'name' | 'tier' | 'department' | 'status'>;
export const isDirector = (me: Pick<EmployeeProfile, 'tier' | 'department'> | null | undefined) => !!me && (rank(me.tier) >= 3 || me.department === 'MD');
/** Nobody agrees their own, unless there's no other director to do it. */
export const mayAgree = (me: Person, employeeId: number, staff: Person[]) => isDirector(me) && (me.id !== employeeId || !staff.some((x) => x.id !== me.id && x.status !== 'Dormant' && isDirector(x)));

export interface Books { invoices: Invoice[]; credits: Pick<CreditNote, 'invoiceNumber' | 'refundDue' | 'amount' | 'grossAmount' | 'date' | 'issuedAt' | 'creditNoteNumber' | 'customerName'>[]; contacts: Contact[]; quotes: Pick<Quote, 'convertedTo' | 'createdById'>[]; staff: Person[]; rows: CommissionRow[] }
const plansOf = (rows: CommissionRow[]) => rows.filter((r): r is Plan => r.kind === 'plan');
export const statementsOf = (rows: CommissionRow[], employeeId?: number) => rows.filter((r): r is Statement => r.kind === 'statement' && (employeeId === undefined || r.employeeId === employeeId)).sort((a, b) => b.month.localeCompare(a.month));

/** Who an invoice is credited to, and how that was decided. */
export function sharesOf(inv: Invoice, b: Books): { shares: Share[]; how: 'split' | 'counted' | 'manager' | 'quote' | 'nobody'; note?: string } {
  const split = b.rows.find((r): r is Split => r.kind === 'split' && r.invoiceId === inv.id);
  if (split) return { shares: split.shares, how: 'split' };
  // Once some of it's been counted it stays theirs, or giving a customer to somebody new would take back what the last person earned.
  const had = new Map<number, number>();
  for (const s of statementsOf(b.rows)) for (const l of s.lines) if (l.invoiceId === inv.id && !had.has(s.employeeId)) had.set(s.employeeId, l.pct);
  if (had.size) return { shares: [...had].map(([employeeId, pct]) => ({ employeeId, pct })), how: 'counted' };
  const c = inv.contactId != null ? b.contacts.find((x) => x.id === inv.contactId) : undefined, name = c?.accountManager?.trim().toLowerCase();
  if (name) {
    const same = b.staff.filter((s) => s.name.trim().toLowerCase() === name), one = same.length === 1 ? same[0] : same.find((s) => s.id === c!.ownerId);
    return one?.id != null ? { shares: [{ employeeId: one.id, pct: 100 }], how: 'manager' } : { shares: [], how: 'nobody', note: same.length ? `There’s more than one ${c!.accountManager}` : `${c!.accountManager} isn’t on the staff list` };
  }
  const q = b.quotes.find((x) => x.convertedTo?.kind === 'invoice' && x.convertedTo.ref === inv.id && x.createdById != null);
  return q && b.staff.some((s) => s.id === q.createdById) ? { shares: [{ employeeId: q.createdById!, pct: 100 }], how: 'quote' } : { shares: [], how: 'nobody', note: 'Nobody looks after this customer' };
}

/** How much of an invoice counts by the end of a day, before VAT, in pence of the business's own currency. */
export function countsTo(inv: Invoice, plan: Pick<Plan, 'when' | 'since' | 'repeats'>, credits: Books['credits'], to: string): number {
  if (inv.status === 'draft' || inv.importedFrom || !inv.issueDate || (inv.id.startsWith('rec-') && !plan.repeats)) return 0;
  if (inv.status === 'void' && (inv.voidedAt || inv.updatedAt).slice(0, 10) <= to) return 0;
  const t = invoiceTotals(inv), rate = Number(inv.fxRate) || 1, net = t.gross ? t.net / t.gross : 0;
  let gross = 0;
  if (plan.when === 'invoiced') {
    if (inv.issueDate < plan.since || inv.issueDate > to) return 0;
    gross = t.gross;
    for (const x of inv.payments) if (x.method === CREDIT_METHOD && x.date <= to) gross -= x.amount;
  } else for (const x of inv.payments) if (x.method !== CREDIT_METHOD && x.date >= plan.since && x.date <= to) gross += x.amount;
  let home = Math.round(gross * net * rate * 100);
  for (const n of credits) if (n.invoiceNumber === inv.number && n.refundDue! > 0 && (n.date || n.issuedAt.slice(0, 10)) <= to) home -= Math.round(n.refundDue! * (n.grossAmount ? n.amount / n.grossAmount : 1) * 100);
  return Math.max(0, home);
}

// ---------------------------------------------------------------- a month

export function linesFor(plan: Plan, month: string, b: Books): CountedLine[] {
  const to = monthEnd(month), counted = new Map<string, number>();
  for (const s of statementsOf(b.rows, plan.employeeId)) if (s.month < month) for (const l of s.lines) counted.set(l.invoiceId, (counted.get(l.invoiceId) || 0) + p(l.value));
  return b.invoices.flatMap((inv): CountedLine[] => {
    const had = counted.get(inv.id) || 0, share = sharesOf(inv, b).shares.find((s) => s.employeeId === plan.employeeId);
    if (!share && !had) return [];
    const now = share ? Math.round((countsTo(inv, plan, b.credits, to) * share.pct) / 100) : 0;
    return now === had ? [] : [{ invoiceId: inv.id, number: inv.number, customer: inv.customerName, pct: share?.pct ?? 0, value: money(now - had) }];
  }).sort((a, c) => a.number.localeCompare(c.number, undefined, { numeric: true }));
}
export function sums(plan: Pick<Plan, 'rate' | 'over' | 'overRate' | 'bonusAt' | 'bonus'>, lines: CountedLine[], carriedIn: number, adjust = 0): Sums {
  const sales = lines.reduce((t, l) => t + p(l.value), 0), over = plan.over && plan.overRate != null ? p(plan.over) : Infinity;
  const commission = Math.round((Math.min(sales, over) * plan.rate + Math.max(0, sales - over) * (plan.overRate ?? 0)) / 100);
  const bonus = plan.bonusAt && plan.bonus && sales >= p(plan.bonusAt) ? p(plan.bonus) : 0, due = commission + bonus + p(carriedIn) + p(adjust);
  return { sales: money(sales), commission: money(commission), bonus: money(bonus), carriedIn, adjust, due: money(due), pay: money(Math.max(0, due)), carriedOut: money(Math.min(0, due)) };
}

export interface MonthRow { plan: Plan; person?: Person; agreed?: Statement; lines: CountedLine[]; sums: Sums; /** An earlier month that has to be agreed first. */ first?: string }
export function monthRows(month: string, b: Books): MonthRow[] {
  return plansOf(b.rows).flatMap((plan): MonthRow[] => {
    const mine = statementsOf(b.rows, plan.employeeId), agreed = mine.find((s) => s.month === month), person = b.staff.find((s) => s.id === plan.employeeId);
    if (agreed) return [{ plan, person, agreed, lines: agreed.lines, sums: agreed }];
    if (plan.stopped || month < plan.since.slice(0, 7)) return [];
    const last = mine.find((s) => s.month < month), lines = linesFor(plan, month, b);
    let first: string | undefined;
    for (let m = last ? nextMonth(last.month) : plan.since.slice(0, 7), n = 0; m < month && n < 120; m = nextMonth(m), n++) if (linesFor(plan, m, b).length) { first = m; break; }
    return [{ plan, person, lines, sums: sums(plan, lines, last?.carriedOut ?? 0), first }];
  }).sort((a, c) => (a.person?.name ?? '').localeCompare(c.person?.name ?? ''));
}

export interface Loose { invoice: Invoice; value: number; why: string }
/** Sales this month that nobody's credited with, for somebody to look at. */
export function nobodys(month: string, b: Books): Loose[] {
  const plans = plansOf(b.rows).filter((x) => !x.stopped);
  if (!plans.length) return [];
  const since = plans.reduce((t, x) => (x.since < t ? x.since : t), '9999'), any = { when: plans.some((x) => x.when === 'invoiced') ? 'invoiced' as const : 'paid' as const, since, repeats: plans.some((x) => x.repeats) };
  return b.invoices.flatMap((invoice): Loose[] => {
    const s = sharesOf(invoice, b);
    if (s.shares.length) return [];
    const value = countsTo(invoice, any, b.credits, monthEnd(month)) - countsTo(invoice, any, b.credits, monthEnd(nextMonth(month, -1)));
    return value > 0 ? [{ invoice, value: money(value), why: s.note || '' }] : [];
  });
}
/** Refunds this month that don't say which invoice they're for, so nothing has been taken off for them. */
export const looseRefunds = (month: string, b: Books) => b.credits.filter((n) => n.refundDue! > 0 && (n.date || n.issuedAt).slice(0, 7) === month && !b.invoices.some((i) => i.number === n.invoiceNumber));

// ---------------------------------------------------------------- saving

async function director(me: Person): Promise<Person[]> {
  const staff = await db.employees.toArray(), self = staff.find((x) => x.id === me.id) ?? me;
  if (!isDirector(self)) throw new Error('Commission is for directors.');
  return staff;
}
export async function loadBooks(): Promise<Books> {
  const [invoices, credits, contacts, quotes, staff, rows] = await Promise.all([db.invoices.toArray(), db.table('creditNotes').toArray(), db.contacts.toArray(), db.quotes.toArray(), db.employees.toArray(), db.commission.toArray()]);
  return { invoices, credits, contacts, quotes, staff, rows };
}

export function planProblem(x: Omit<Plan, 'id' | 'kind' | 'updatedAt'>): string | null {
  const pct = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100, some = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0;
  if (!pct(x.rate)) return 'The rate has to be from 0 to 100.';
  if ((x.over != null || x.overRate != null) && !(some(x.over) && pct(x.overRate))) return 'For a better rate, fill in both how much it starts at and the rate.';
  if ((x.bonusAt != null || x.bonus != null) && !(some(x.bonusAt) && some(x.bonus))) return 'For a bonus, fill in both how much they have to reach and what they get.';
  if (!isDay(x.since)) return 'Choose the day it starts.';
  return x.rate || x.overRate || x.bonus ? null : 'Give them a rate or a bonus.';
}
export async function savePlan(me: Person, x: Omit<Plan, 'id' | 'kind' | 'updatedAt'>): Promise<void> {
  const staff = await director(me), problem = planProblem(x);
  if (problem) throw new Error(problem);
  if (!staff.some((s) => s.id === x.employeeId)) throw new Error('Choose who it’s for.');
  if (!mayAgree(staff.find((s) => s.id === me.id) ?? me, x.employeeId, staff)) throw new Error('Another director has to set yours.');
  await db.commission.put({ ...x, id: `plan-${x.employeeId}`, kind: 'plan', updatedAt: new Date().toISOString() });
}
/** Empty puts it back to whoever looks after the customer. */
export async function saveSplit(me: Person, invoiceId: string, shares: Share[]): Promise<void> {
  const staff = await director(me);
  if (!shares.length) { await db.commission.delete(`split-${invoiceId}`); return; }
  if (new Set(shares.map((s) => s.employeeId)).size !== shares.length) throw new Error('Somebody’s there twice.');
  if (shares.some((s) => !staff.some((x) => x.id === s.employeeId))) throw new Error('Choose who each share is for.');
  if (shares.some((s) => !(s.pct > 0 && s.pct <= 100))) throw new Error('Each share has to be more than 0.');
  const total = Math.round(shares.reduce((t, s) => t + s.pct, 0) * 100) / 100;
  if (total !== 100) throw new Error(`The shares come to ${total}%. They need to come to 100%.`);
  await db.commission.put({ id: `split-${invoiceId}`, kind: 'split', invoiceId, shares, by: me.name, updatedAt: new Date().toISOString() });
}

/** Fixes a month. `seen` is the amount on screen, so nobody agrees to a figure that has just changed. */
export async function agreeMonth(me: Person, employeeId: number, month: string, today: string, seen: number, adjust = 0, adjustWhy = ''): Promise<Statement> {
  const staff = await director(me), self = staff.find((s) => s.id === me.id) ?? me;
  if (!mayAgree(self, employeeId, staff)) throw new Error('Another director has to agree yours.');
  if (monthEnd(month) >= today) throw new Error('That month isn’t over yet.');
  if (!Number.isFinite(adjust)) throw new Error('The change has to be a number.');
  if (adjust && !adjustWhy.trim()) throw new Error('Say why you’re changing it.');
  const books = await loadBooks();
  return db.transaction('rw', db.commission, async () => {
    const b = { ...books, rows: await db.commission.toArray() }, r = monthRows(month, b).find((x) => x.plan.employeeId === employeeId);
    if (!r) throw new Error('They don’t have a commission plan for that month.');
    if (r.agreed) throw new Error('That month has already been agreed.');
    if (statementsOf(b.rows, employeeId).some((s) => s.month > month)) throw new Error('A later month has already been agreed, and it counted this one.');
    if (r.first) throw new Error(`Agree ${r.first} first.`);
    if (p(r.sums.due) !== p(seen)) throw new Error('The figures have just changed. Look again, then agree it.');
    const { rate, over, overRate, bonusAt, bonus, when, repeats } = r.plan;
    const s: Statement = { ...sums(r.plan, r.lines, r.sums.carriedIn, adjust), id: `statement-${employeeId}-${month}`, kind: 'statement', employeeId, employeeName: r.person?.name ?? 'Someone who’s left', month, lines: r.lines, plan: { rate, over, overRate, bonusAt, bonus, when, repeats }, adjustWhy: adjust ? adjustWhy.trim() : undefined, agreedBy: self.name, agreedAt: new Date().toISOString() };
    await db.commission.add(s);
    return s;
  });
}
export async function markGiven(me: Person, id: string, on: string): Promise<void> {
  await director(me);
  if (!isDay(on)) throw new Error('Choose the day.');
  await db.commission.update(id, { givenOn: on } as Partial<Statement>);
}
/** Opens a month again. Only the last one, and only before payroll has it. */
export async function undoMonth(me: Person, id: string): Promise<void> {
  await director(me);
  await db.transaction('rw', db.commission, async () => {
    const rows = await db.commission.toArray(), s = statementsOf(rows).find((x) => x.id === id);
    if (!s) throw new Error('That isn’t here any more.');
    if (s.givenOn) throw new Error('Payroll already has this. Anything that needs changing goes in next month’s.');
    if (statementsOf(rows, s.employeeId)[0].id !== id) throw new Error('A later month has been agreed since. Undo that one first.');
    await db.commission.delete(id);
  });
}
