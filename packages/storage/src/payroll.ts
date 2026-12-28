// packages/storage/src/payroll.ts
//
// Paydays in the books. The figures come from the software that ran the
// payroll: Biscuit doesn't work out tax or National Insurance, and doesn't
// send anything to HMRC.
//
// Only totals are kept, never names or one person's pay, because the ledger
// can be shared. Everything here is read back from the ledger, so there's no
// second copy to disagree with it.

import { db, JournalEntry } from './db';
import { taxMonth } from './cis';
import { toIsoDate } from './dates';
import { addDays } from './invoicing';
import { validDate } from './leave';
import { contentOf, posting } from './postings';
import { accountCode, ACCOUNTS } from './vat';

export const WAGES_ACCOUNT = '7050 Wages and Salaries';
/** What an employer pays on top of wages. Paydays recorded before 29 December 2026 have it all in 7050. */
export const EMPLOYER_NI_ACCOUNT = '7051 Employer’s National Insurance';
export const EMPLOYER_PENSION_ACCOUNT = '7052 Employer’s Pension Contributions';
export type OwedTo = 'staff' | 'hmrc' | 'pension' | 'other';
export const OWED: Record<OwedTo, { account: string; label: string }> = {
  staff: { account: '2220 Wages Owed to Staff', label: 'Take-home pay' },
  hmrc: { account: '2221 PAYE and National Insurance Owed to HMRC', label: 'PAYE and National Insurance' },
  pension: { account: '2230 Pension Contributions Owed', label: 'Pension contributions' },
  other: { account: '2240 Other Pay Deductions Owed', label: 'Other deductions' },
};
export const OWED_KINDS = Object.keys(OWED) as OwedTo[];
/** Only one of the accounts above is ever used, whatever a shared record says. */
export const owedTo = (account: unknown): OwedTo | undefined => OWED_KINDS.find((k) => accountCode(OWED[k].account) === accountCode(typeof account === 'string' ? account : ''));
const isMoney = (account: string) => /^(12|3)/.test(accountCode(account));
const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const RUN = 'payrun:', PAID = 'payrollpaid:', VOID = 'payrollvoid:';

/** A payday's totals, in pounds, as the payroll software shows them. */
export interface PayRun {
  date: string;
  gross: number;
  /** Taken out of pay. */
  tax: number; ni: number; loan: number; pension: number; other: number;
  /** What staff were paid. */
  net: number;
  /** On top of pay. */
  employerNi: number; employerPension: number;
  /** Employment Allowance, which comes off the employer's National Insurance. */
  allowance: number;
  /** Statutory pay, such as maternity pay, that HMRC lets the business keep back. */
  relief: number;
}
const AMOUNTS = ['gross', 'tax', 'ni', 'loan', 'pension', 'other', 'net', 'employerNi', 'employerPension', 'allowance', 'relief'] as const;

export function runTotals(r: PayRun) {
  const p = Object.fromEntries(AMOUNTS.map((k) => [k, pence(r[k])])) as Record<(typeof AMOUNTS)[number], number>;
  return {
    takeHome: (p.gross - p.tax - p.ni - p.loan - p.pension - p.other) / 100,
    hmrc: (p.tax + p.ni + p.loan + p.employerNi - p.allowance - p.relief) / 100,
    pension: (p.pension + p.employerPension) / 100,
    cost: (p.gross + p.employerNi + p.employerPension - p.allowance - p.relief) / 100,
  };
}
const gbp = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });

/** What's wrong with it, if anything. */
export function runProblem(r: PayRun, today: string): string | null {
  if (!validDate(r.date)) return 'Choose the payday.';
  if (r.date > addDays(today, 31)) return 'That payday is more than a month away.';
  if (AMOUNTS.some((k) => !Number.isFinite(Number(r[k])) || Number(r[k]) < 0)) return 'Amounts can’t be below zero.';
  if (!(pence(r.gross) > 0)) return 'Enter the gross pay.';
  const { takeHome } = runTotals(r);
  if (pence(takeHome) !== pence(r.net)) return `These don’t add up. Gross pay less what was taken out is ${gbp(takeHome)}, but you’ve put ${gbp(Number(r.net) || 0)} take-home.`;
  return null;
}

export function runEntries(r: PayRun, createdAt = new Date().toISOString()): JournalEntry[] {
  const line = (memo: string, to: OwedTo, amount: number, back = false, cost = WAGES_ACCOUNT): JournalEntry => ({ entryDate: r.date, reference: `PAY-${r.date}`, memo, debitAccount: back ? OWED[to].account : cost, creditAccount: back ? cost : OWED[to].account, amount: pence(amount) / 100, reconciled: true, createdAt, vatCode: 'outside_scope', vatRate: 0 }) as JournalEntry;
  return [
    line('Take-home pay', 'staff', r.net),
    line('Tax, National Insurance and student loans taken from pay', 'hmrc', (pence(r.tax) + pence(r.ni) + pence(r.loan)) / 100),
    line('Pension contributions taken from pay', 'pension', r.pension),
    line('Other deductions from pay', 'other', r.other),
    line('Employer’s National Insurance', 'hmrc', r.employerNi, false, EMPLOYER_NI_ACCOUNT),
    line('Employer’s pension contributions', 'pension', r.employerPension, false, EMPLOYER_PENSION_ACCOUNT),
    line('Employment Allowance', 'hmrc', r.allowance, true, EMPLOYER_NI_ACCOUNT),
    line('Statutory pay kept back', 'hmrc', r.relief, true),
  ].filter((e) => e.amount > 0);
}

export async function recordRun(r: PayRun, today: string): Promise<void> {
  const problem = runProblem(r, today);
  if (problem) throw new Error(problem);
  await db.journalEntries.bulkAdd(posting(runEntries(r), RUN + crypto.randomUUID()));
}

// ---- read back from the ledger ----

/** Everything in the ledger that counts, with cancelled postings left out. */
function groups(ledger: JournalEntry[], prefix: string): [string, JournalEntry[]][] {
  const undone = new Set<string>(), voided = new Set<string>(), by = new Map<string, JournalEntry[]>();
  for (const e of ledger) { if (e.undoes) undone.add(e.undoes); else if (e.source?.startsWith(VOID)) voided.add(e.source.slice(VOID.length)); }
  for (const e of ledger) if (!e.undoes && e.source?.startsWith(prefix) && !voided.has(e.source) && !undone.has(e.posting ?? '')) by.set(e.source, [...(by.get(e.source) ?? []), e]);
  return [...by];
}
export interface RunRow { source: string; date: string; staff: number; hmrc: number; pension: number; other: number; cost: number }
export function listRuns(ledger: JournalEntry[]): RunRow[] {
  return groups(ledger, RUN).map(([source, es]) => {
    const to = (k: OwedTo) => es.reduce((t, e) => t + (owedTo(e.creditAccount) === k ? pence(e.amount) : 0) - (owedTo(e.debitAccount) === k ? pence(e.amount) : 0), 0);
    const [staff, hmrc, pension, other] = OWED_KINDS.map(to);
    return { source, date: es[0].entryDate, staff: staff / 100, hmrc: hmrc / 100, pension: pension / 100, other: other / 100, cost: (staff + hmrc + pension + other) / 100 };
  }).sort((a, b) => b.date.localeCompare(a.date));
}
export interface PaidRow { source: string; date: string; to: OwedTo; amount: number; /** Ticked off against the bank, so it can't be taken back here. */ onBank: boolean }
export function listPayments(ledger: JournalEntry[]): PaidRow[] {
  return groups(ledger, PAID).flatMap(([source, [e]]) => { const to = owedTo(e.debitAccount); return to ? [{ source, date: e.entryDate, to, amount: e.amount, onBank: !!e.reconciled }] : []; }).sort((a, b) => b.date.localeCompare(a.date));
}

/** What left the bank for wages, PAYE and pensions, from Payroll or a bank line. */
export function payrollPaid(ledger: JournalEntry[], inPeriod: (date: string) => boolean): number {
  return ledger.reduce((t, e) => t + (!inPeriod(e.entryDate) ? 0 : owedTo(e.debitAccount) && isMoney(e.creditAccount) ? pence(e.amount) : owedTo(e.creditAccount) && isMoney(e.debitAccount) ? -pence(e.amount) : 0), 0) / 100;
}

/** PAYE is due on the 22nd after the tax month, or after the tax quarter, which ends on 5 July, October, January or April. */
export function payeDue(date: string, quarterly: boolean): string {
  const [y, m] = taxMonth(date).split('-').map(Number);
  const n = y * 12 + (m - 1) + (quarterly ? (3 - ((m - 1) % 3)) % 3 : 0);
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}-22`;
}
/** The legal limit for passing on contributions: the 22nd of the next month. A provider can ask sooner. */
export function pensionDue(date: string): string {
  const [y, m] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 22)).toISOString().slice(0, 10);
}

export interface Owed { to: OwedTo; /** Missing when only the person can know, such as a court order. */ due?: string; amount: number }
/** What's still to pay and when. Payments clear the oldest first. */
export function stillOwed(ledger: JournalEntry[], quarterly = false): Owed[] {
  const out: Owed[] = [];
  for (const to of OWED_KINDS) {
    const charged = new Map<string, number>();
    let paid = 0;
    for (const e of ledger) {
      const date = toIsoDate(e.entryDate), side = owedTo(e.creditAccount) === to ? 1 : owedTo(e.debitAccount) === to ? -1 : 0;
      if (!side || !date) continue;
      if (isMoney(side === 1 ? e.debitAccount : e.creditAccount)) { paid -= side * pence(e.amount); continue; }
      const due = to === 'hmrc' ? payeDue(date, quarterly) : to === 'pension' ? pensionDue(date) : to === 'staff' ? date : '';
      charged.set(due, (charged.get(due) ?? 0) + side * pence(e.amount));
    }
    for (const [k, v] of charged) if (v < 0) { paid -= v; charged.delete(k); }
    for (const [due, amount] of [...charged].sort(([a], [b]) => a.localeCompare(b))) {
      const clears = Math.max(0, Math.min(paid, amount));
      paid -= clears;
      if (amount - clears > 0) out.push({ to, ...(due ? { due } : {}), amount: (amount - clears) / 100 });
    }
  }
  return out.sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'));
}
export const owedIn = (owed: Owed[], to: OwedTo) => owed.reduce((t, o) => t + (o.to === to ? pence(o.amount) : 0), 0) / 100;

/** Records that something was paid. A bank line for the same amount then ticks it off. */
export async function recordPaid(to: OwedTo, amount: number, date: string): Promise<void> {
  if (!validDate(date)) throw new Error('Choose the date it was paid.');
  if (!(pence(amount) > 0)) throw new Error('Enter the amount.');
  await db.transaction('rw', db.journalEntries, async () => {
    const left = owedIn(stillOwed(await db.journalEntries.toArray()), to);
    if (pence(amount) > pence(left)) throw new Error(left > 0 ? `Only ${gbp(left)} is owed.` : 'Nothing is owed.');
    await db.journalEntries.bulkAdd(posting([{ entryDate: date, reference: `${to === 'hmrc' ? 'PAYE' : to === 'pension' ? 'PENSION' : 'WAGES'}-${date}`, memo: `Paid: ${OWED[to].label.toLowerCase().replace('paye and national insurance', 'PAYE and National Insurance')}`, debitAccount: OWED[to].account, creditAccount: ACCOUNTS.bank, amount: pence(amount) / 100, reconciled: false, createdAt: new Date().toISOString() } as JournalEntry], PAID + crypto.randomUUID()));
  });
}

/** Takes back a payday or a payment with entries that cancel it. Nothing in the ledger is deleted. */
export async function takeBack(source: string): Promise<void> {
  if (!source.startsWith(RUN) && !source.startsWith(PAID)) throw new Error('That isn’t from Payroll.');
  await db.transaction('rw', db.journalEntries, async () => {
    const found = groups(await db.journalEntries.toArray(), source).find(([s]) => s === source)?.[1];
    if (!found) return;
    if (source.startsWith(PAID) && found.some((e) => e.reconciled)) throw new Error('That’s been matched to your bank statement, so it did happen.');
    const createdAt = new Date().toISOString();
    // Neither side is money the bank will ever show.
    for (const e of found) if (e.id != null) await db.journalEntries.update(e.id, { reconciled: true });
    await db.journalEntries.bulkAdd(posting(found.map((e) => ({ ...contentOf(e), debitAccount: e.creditAccount, creditAccount: e.debitAccount, memo: `Taken back: ${e.memo}`, reconciled: true, createdAt })), VOID + source) as JournalEntry[]);
  });
}

/** Wages that reached the ledger another way in the month around a payday, which could be the same money. */
export function alsoPosted(ledger: JournalEntry[], date: string): number {
  if (!validDate(date)) return 0;
  const from = addDays(date, -7), to = addDays(date, 31), code = accountCode(WAGES_ACCOUNT);
  return ledger.reduce((t, e) => t + (!e.undoes && accountCode(e.debitAccount) === code && isMoney(e.creditAccount) && e.entryDate >= from && e.entryDate <= to ? pence(e.amount) : 0), 0) / 100;
}

export const PAYROLL_KEY = 'biscuit_payroll';
export interface PayrollSettings { /** Pays HMRC every three months, which HMRC allows below £1,500 a month. */ quarterly: boolean }
export const readPayroll = (v: unknown): PayrollSettings => ({ quarterly: (v as PayrollSettings | undefined)?.quarterly === true });
