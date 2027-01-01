// packages/storage/src/expenses.ts
//
// Expense claims: what someone spent for the business from their own pocket,
// and business miles in their own vehicle. Pure rules; saving, approval and
// repayment are in expenseStore.ts.

import { taxWord } from './country';
import type { JournalEntry } from './db';
import { bought, buyCode, ACCOUNTS, rateFor, splitNet, VatCode } from './vat';
import { ownTax } from './taxRates';
import { taxYearStart } from './simpleView';
import { validDate } from './leave';
import { ukTax } from './homeCurrency';

export const EXPENSE_CATEGORY = 'Expense Claim';

/** What was bought, and the ledger account its cost goes to. */
export const EXPENSE_TYPES = [
  { id: 'travel', label: 'Travel: trains, taxis, parking', account: '7400 Travel' },
  { id: 'hotel', label: 'Hotels', account: '7402 Hotels' },
  { id: 'meals', label: 'Meals while travelling', account: '7406 Subsistence' },
  { id: 'entertaining', label: 'Entertaining customers', account: '7403 Customer Entertaining' },
  { id: 'office', label: 'Stationery and small equipment', account: '7504 Office Supplies' },
  { id: 'phone', label: 'Phone, internet and post', account: '7502 Phone, Internet and Post' },
  { id: 'software', label: 'Software and subscriptions', account: '7506 Software and Subscriptions' },
  { id: 'training', label: 'Training and books', account: '7510 Training' },
  { id: 'materials', label: 'Materials and stock for a job', account: ACCOUNTS.purchases },
  { id: 'other', label: 'Something else', account: '7690 Other Expenses' },
] as const;
export type ExpenseType = (typeof EXPENSE_TYPES)[number]['id'];
export const MILEAGE_ACCOUNT = '7401 Mileage';

export const VEHICLES = [
  { id: 'car', label: 'Car or van' },
  { id: 'motorcycle', label: 'Motorcycle' },
  { id: 'bicycle', label: 'Bicycle' },
] as const;
export type Vehicle = (typeof VEHICLES)[number]['id'];

export interface ExpenseLine {
  id: string;
  kind: 'receipt' | 'mileage';
  date: string;
  /** What it was, or the journey. */
  description: string;
  /** What's claimed, VAT included. Worked out for mileage. */
  gross: number;
  type?: ExpenseType;
  /** The VAT shown on the receipt. */
  vat?: number;
  receiptId?: string;
  vehicle?: Vehicle;
  miles?: number;
}

export type ClaimStatus = 'draft' | 'submitted' | 'approved' | 'declined';

export interface ExpenseClaim {
  id: string;
  number: string;
  employeeId?: number;
  employeeName: string;
  title: string;
  lines: ExpenseLine[];
  status: ClaimStatus;
  submittedAt?: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
  updatedAt: string;
}

const pence = (n: number) => Math.round((Number(n) || 0) * 100);

// ---- mileage ----

export const FIRST_MILES = 10_000;

/**
 * HMRC's approved rates, in pence a mile: paying this much is free of tax.
 * Cars and vans have one rate for the first 10,000 business miles in a tax
 * year and another after that.
 *   Up to 5 April 2026:  45p, then 25p
 *   From 6 April 2026:   55p, then 25p
 *   From 6 April 2027:   55p, then 35p
 */
export function mileageRates(vehicle: Vehicle, date: string): { first: number; after: number } {
  if (vehicle === 'motorcycle') return { first: 24, after: 24 };
  if (vehicle === 'bicycle') return { first: 20, after: 20 };
  const year = Number(taxYearStart(date).slice(0, 4));
  return { first: year >= 2026 ? 55 : 45, after: year >= 2027 ? 35 : 25 };
}

/** What some miles are worth, given the miles already claimed that tax year in the same kind of vehicle. */
export function mileageAmount(vehicle: Vehicle, date: string, miles: number, already = 0): number {
  const { first, after } = mileageRates(vehicle, date);
  const atFirst = Math.min(miles, Math.max(0, FIRST_MILES - already));
  return Math.round(atFirst * first + (miles - atFirst) * after) / 100;
}

const milesKey = (l: ExpenseLine) => `${l.vehicle}|${taxYearStart(l.date)}`;

/** The claim with each journey worked out, following on from the miles in `earlier` claims. */
export function priceClaim(claim: ExpenseClaim, earlier: ExpenseClaim[]): ExpenseClaim {
  const miles = new Map<string, number>();
  const add = (l: ExpenseLine) => miles.set(milesKey(l), (miles.get(milesKey(l)) ?? 0) + (Number(l.miles) || 0));
  for (const c of earlier) if (c.id !== claim.id) for (const l of c.lines) if (l.kind === 'mileage') add(l);
  const amounts = new Map<string, number>();
  for (const l of [...claim.lines].filter((x) => x.kind === 'mileage').sort((a, b) => a.date.localeCompare(b.date))) {
    amounts.set(l.id, validDate(l.date) ? mileageAmount(l.vehicle ?? 'car', l.date, Number(l.miles) || 0, miles.get(milesKey(l)) ?? 0) : 0);
    add(l);
  }
  return { ...claim, lines: claim.lines.map((l) => (l.kind === 'mileage' ? { ...l, gross: amounts.get(l.id) ?? 0, vat: 0 } : l)) };
}

/** Claims whose miles come before this one's: the same person's, once approved. */
export function approvedFor(claim: ExpenseClaim, all: ExpenseClaim[]): ExpenseClaim[] {
  return all.filter((c) => c.id !== claim.id && c.status === 'approved' && samePerson(c, claim));
}
export const samePerson = (a: Pick<ExpenseClaim, 'employeeId' | 'employeeName'>, b: Pick<ExpenseClaim, 'employeeId' | 'employeeName'>) =>
  a.employeeId != null && b.employeeId != null ? a.employeeId === b.employeeId : a.employeeName === b.employeeName;

// ---- checks ----

export const claimTotal = (c: Pick<ExpenseClaim, 'lines'>) => c.lines.reduce((t, l) => t + pence(l.gross), 0) / 100;

/** Why a line can't be sent for approval yet, or null. */
export function lineProblem(l: ExpenseLine, today: string): string | null {
  const what = l.description.trim() || (l.kind === 'mileage' ? 'A journey' : 'An expense');
  if (!validDate(l.date)) return `${what} needs a date.`;
  if (l.date > today) return `${what} is dated in the future.`;
  if (!l.description.trim()) return l.kind === 'mileage' ? 'Say where a journey was from and to.' : 'Say what an expense was for.';
  if (l.kind === 'mileage') return Number(l.miles) > 0 && Number(l.miles) <= 2000 ? null : `${what} needs the number of miles, up to 2,000 for one journey.`;
  if (!(pence(l.gross) > 0)) return `${what} needs an amount.`;
  // VAT is at most a sixth of a VAT-inclusive price. A penny or two either way is the shop's rounding.
  if (pence(l.vat ?? 0) < 0 || pence(l.vat ?? 0) > (ukTax() ? pence(l.gross) / 6 + 2 : pence(l.gross) / 2)) return ukTax() ? `The VAT on ${what} is more than 20% VAT would be. Check the receipt.` : `The ${taxWord()} on ${what} is more than half of it. Check the receipt.`;
  return null;
}

export function claimProblems(c: ExpenseClaim, today: string): string[] {
  if (!c.lines.length) return ['Add an expense or a journey first.'];
  return [...new Set(c.lines.map((l) => lineProblem(l, today)).filter((x): x is string => !!x))];
}

/** Lines that look like one already claimed by the same person: same day and amount, or the same journey. */
export function possibleRepeats(claim: ExpenseClaim, all: ExpenseClaim[]): { line: ExpenseLine; claim: ExpenseClaim }[] {
  const key = (l: ExpenseLine) => (l.kind === 'mileage' ? `m|${l.date}|${l.miles}|${l.description.trim().toLowerCase()}` : `r|${l.date}|${pence(l.gross)}`);
  const seen = new Map<string, ExpenseClaim>();
  for (const c of all) {
    if (c.id === claim.id || !samePerson(c, claim) || (c.status !== 'submitted' && c.status !== 'approved')) continue;
    for (const l of c.lines) seen.set(key(l), c);
  }
  return claim.lines.flatMap((line) => { const c = seen.get(key(line)); return c ? [{ line, claim: c }] : []; });
}

// ---- ledger ----

export interface PostedLine { memo: string; account: string; gross: number; vat: number; mileage?: true; noVatBack?: true }

/** What the ledger needs from a claim, kept on the payment so whoever repays it can post it. */
export function postedLines(c: ExpenseClaim): PostedLine[] {
  return c.lines.map((l) => ({
    memo: `${c.employeeName}: ${l.kind === 'mileage' ? `${l.miles} miles, ` : ''}${l.description.trim()}`,
    account: l.kind === 'mileage' ? MILEAGE_ACCOUNT : EXPENSE_TYPES.find((t) => t.id === l.type)?.account ?? '7690 Other Expenses',
    gross: l.gross,
    vat: l.kind === 'mileage' ? 0 : pence(l.vat ?? 0) / 100,
    ...(l.kind === 'mileage' ? { mileage: true as const } : {}),
    // VAT on entertaining customers can't be reclaimed, whatever the receipt says.
    ...(l.type === 'entertaining' ? { noVatBack: true as const } : {}),
  }));
}

/**
 * The costs and any VAT to reclaim, owed to the person who paid. Posted when
 * the claim is repaid, by whoever repays it, so it's in one ledger once.
 */
export function expensePostings(lines: PostedLine[], reference: string, date: string, vatRegistered: boolean, createdAt = new Date().toISOString()): JournalEntry[] {
  return lines.flatMap((l) => {
    // Outside the UK, only what one of the business's own rates lets it claim.
    const own = !ukTax() && !l.noVatBack && !l.mileage ? buyCode((pence(l.gross) - pence(l.vat)) / 100, l.vat) : null;
    const back = own ? pence(bought((pence(l.gross) - pence(l.vat)) / 100, l.vat, own).vat) * (ownTax(own) ? 1 : 0) : ukTax() && vatRegistered && !l.noVatBack && !l.mileage ? pence(l.vat) : 0;
    const net = pence(l.gross) - back;
    const code: VatCode = !ukTax() ? own ?? 'exempt' : !vatRegistered || l.mileage ? 'outside_scope' : l.noVatBack ? 'exempt' : !back ? 'zero' : Math.abs(back / 100 - splitNet(net / 100, 'reduced').vat) < 0.05 ? 'reduced' : 'standard';
    const base = { entryDate: date, reference, memo: l.memo, reconciled: false, createdAt, vatCode: code, vatRate: rateFor(code), grossAmount: l.gross };
    const out: JournalEntry[] = [{ ...base, debitAccount: l.account, creditAccount: ACCOUNTS.creditors, amount: net / 100 }];
    if (back) out.push({ ...base, debitAccount: ACCOUNTS.inputVat, creditAccount: ACCOUNTS.creditors, amount: back / 100 });
    return out;
  });
}

// ---- receipts ----

/** Pictures and PDFs only. A receipt can come from a colleague's computer, so it's checked again before it's shown. */
const RECEIPT = /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,[A-Za-z0-9+/]+={0,2}$/;
export const MAX_RECEIPT_CHARS = 2_000_000;
export function receiptKind(data: unknown): 'image' | 'pdf' | null {
  if (typeof data !== 'string' || data.length > MAX_RECEIPT_CHARS) return null;
  const type = RECEIPT.exec(data)?.[1];
  return !type ? null : type === 'application/pdf' ? 'pdf' : 'image';
}
