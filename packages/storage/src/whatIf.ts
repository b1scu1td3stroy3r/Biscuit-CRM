// packages/storage/src/whatIf.ts
//
// "What if we put prices up, or took somebody on?" Starts from what an average
// month has really looked like in the books, changes what somebody asks it to,
// and shows the next 12 months both ways. Nothing here touches the books.
//
// It's a sum, not a forecast. It leaves out tax, VAT, what owners take out and
// the wait for customers to pay, and the screen says so.

import { taxWord } from './country';
import { newRecordId } from './contract/ids';
import { db, JournalEntry } from './db';
import { toIsoDate } from './dates';
import { ASSET_ACCOUNTS } from './fixedAssets';
import { accountCode } from './vat';

export const WHAT_IF_KEY = 'biscuit_what_if';
export const AHEAD = 12;
const p = (n: unknown) => Math.round((Number(n) || 0) * 100);
const isMonth = (m: unknown): m is string => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
export const monthAfter = (month: string, by = 1) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);

// ---------------------------------------------------------------- an average month

/** In pence a month. */
export interface Base { months: number; from: string; to: string; sales: number; /** Costs that go up and down with sales: accounts starting with 5. */ direct: number; /** Everything else, whatever's sold. */ fixed: number; /** The part of `fixed` that's wear and tear, which takes nothing out of the bank. */ wear: number }

/** The average of the last few whole months. Null if the books have none. */
export function baseMonth(entries: Partial<JournalEntry>[], today: string, want: number): Base | null {
  const to = monthAfter(today.slice(0, 7), -1), counts = (c: string) => /^[4-8]/.test(c);
  let first = '9999';
  for (const e of entries) { const d = toIsoDate(e.entryDate); if (d && d.slice(0, 7) < first && (counts(accountCode(e.debitAccount)) || counts(accountCode(e.creditAccount)))) first = d.slice(0, 7); }
  if (first > to) return null;
  let months = 1;
  while (months < want && monthAfter(to, -months) >= first) months++;
  const from = monthAfter(to, 1 - months), t = { sales: 0, direct: 0, fixed: 0, wear: 0 };
  const add = (account: string | undefined, n: number) => {
    const c = accountCode(account);
    if (!counts(c)) return;
    if (c[0] === '4') t.sales -= n; else if (c[0] === '5') t.direct += n; else t.fixed += n;
    if (c === accountCode(ASSET_ACCOUNTS.charge)) t.wear += n;
  };
  for (const e of entries) { const m = toIsoDate(e.entryDate)?.slice(0, 7); if (m && m >= from && m <= to) { add(e.debitAccount, p(e.amount)); add(e.creditAccount, -p(e.amount)); } }
  const each = (n: number) => Math.round(n / months);
  return { months, from, to, sales: each(t.sales), direct: each(t.direct), fixed: each(t.fixed), wear: each(t.wear) };
}

// ---------------------------------------------------------------- what's changed

export type ChangeKind = 'sales' | 'price' | 'customer' | 'person' | 'cost' | 'income' | 'once_out' | 'once_in' | 'loan';
export const CHANGE: Record<ChangeKind, { label: string; amount: string; unit: '%' | 'money'; hint?: string }> = {
  price: { label: 'Prices go up or down', amount: 'By how much', unit: '%', hint: 'Use a minus for down. If you think you’d lose some sales, add that as another change.' },
  sales: { label: 'You sell more or less', amount: 'By how much', unit: '%', hint: 'Use a minus for less. Direct costs, such as materials, go up and down with it.' },
  customer: { label: 'You lose a customer', get amount() { return `What they spend a month, before ${taxWord()}`; }, unit: 'money', hint: 'Your direct costs go down by the same share.' },
  person: { label: 'You take somebody on', amount: 'Their pay a year, before tax', unit: 'money' },
  cost: { label: 'A new regular cost, or a saving', amount: 'A month', unit: 'money', hint: 'Use a minus for a saving.' },
  income: { label: 'New regular income', get amount() { return `A month, before ${taxWord()}`; }, unit: 'money' },
  once_out: { label: 'A one-off cost', amount: 'How much', unit: 'money' },
  once_in: { label: 'One-off income', get amount() { return `How much, before ${taxWord()}`; }, unit: 'money' },
  loan: { label: 'You borrow money', amount: 'How much you borrow', unit: 'money', hint: 'The money and the repayments go through the bank. Only the interest counts as a cost.' },
};
export interface Change { id: string; kind: ChangeKind; from: string; amount: number; /** Who, or what for. */ what?: string; /** On top of pay, a year: what an employer pays in tax and pension. */ extra?: number; /** A loan's payment each month, and how many. */ repay?: number; times?: number }
export interface Plan { id: string; name: string; changes: Change[]; updatedAt: string }

export function changeProblem(c: Omit<Change, 'id'>): string | null {
  if (!Object.hasOwn(CHANGE, c.kind)) return 'Choose what changes.';
  if (!isMonth(c.from)) return 'Choose the month it starts.';
  if (!Number.isFinite(c.amount) || c.amount === 0) return 'Say how much.';
  if (CHANGE[c.kind].unit === '%' && (c.amount < -100 || c.amount > 1000)) return 'That has to be between -100% and 1,000%.';
  if (CHANGE[c.kind].unit === 'money' && c.kind !== 'cost' && c.amount < 0) return 'That has to be more than nothing.';
  if (c.kind === 'person' && c.extra != null && !(c.extra >= 0)) return 'The other costs can’t be less than nothing.';
  if (c.kind === 'loan') {
    if (!(Number(c.repay) > 0) || !Number.isInteger(c.times) || c.times! < 1 || c.times! > 600) return 'Say what you’d pay back each month, and for how many months.';
    if (p(c.repay) * c.times! < p(c.amount)) return 'Those payments don’t pay back what you borrowed. Check them against the lender’s offer.';
  }
  return null;
}

// ---------------------------------------------------------------- the next 12 months

export interface MonthOut { month: string; sales: number; costs: number; profit: number; bank: number }
export interface Outcome { months: MonthOut[]; sales: number; costs: number; profit: number; end: number; lowest: { amount: number; month: string }; /** The first month the bank would end below nothing. */ shortIn?: string }

/** Changes that started before the first month are taken as already going. */
export function run(base: Base, bank: number, changes: Omit<Change, 'id'>[], first: string): Outcome {
  let left = p(bank);
  const months: MonthOut[] = [];
  for (let n = 0; n < AHEAD; n++) {
    const month = monthAfter(first, n), on = changes.filter((c) => c.from <= month);
    let sales = base.sales, fixed = base.fixed, extraIn = 0, volume = 1, price = 1, cash = 0, interest = 0;
    for (const c of on) {
      if (c.kind === 'customer') sales -= p(c.amount);
      if (c.kind === 'sales') volume *= 1 + c.amount / 100;
      if (c.kind === 'price') price *= 1 + c.amount / 100;
      if (c.kind === 'person') fixed += Math.round((p(c.amount) + p(c.extra)) / 12);
      if (c.kind === 'cost') fixed += p(c.amount);
      if (c.kind === 'income') extraIn += p(c.amount);
      // Something that happens once happens in its month, or not at all if that's gone.
      if (c.kind === 'once_out' && c.from === month) fixed += p(c.amount);
      if (c.kind === 'once_in' && c.from === month) extraIn += p(c.amount);
      if (c.kind === 'loan') {
        const gone = (Number(month.slice(0, 4)) - Number(c.from.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(c.from.slice(5));
        if (gone === 0) cash += p(c.amount);
        // The first payment's the month after.
        if (gone >= 1 && gone <= c.times!) { cash -= p(c.repay); interest += Math.round((p(c.repay) * c.times! - p(c.amount)) / c.times!); }
      }
    }
    sales = Math.max(0, sales);
    // Direct costs follow how much is sold, not what's charged for it.
    const direct = base.sales > 0 ? base.direct * (sales / base.sales) * volume : base.direct;
    const income = Math.round(sales * volume * price) + extraIn, running = Math.round(direct) + fixed, costs = running + interest;
    left += income - (running - base.wear) + cash;
    months.push({ month, sales: income / 100, costs: costs / 100, profit: (income - costs) / 100, bank: left / 100 });
  }
  const sum = (k: 'sales' | 'costs' | 'profit') => months.reduce((t, m) => t + p(m[k]), 0) / 100, low = months.reduce((a, b) => (b.bank < a.bank ? b : a));
  const short = months.find((m) => m.bank < 0)?.month;
  return { months, sales: sum('sales'), costs: sum('costs'), profit: sum('profit'), end: months[months.length - 1].bank, lowest: { amount: low.bank, month: low.month }, ...(short ? { shortIn: short } : {}) };
}

// ---------------------------------------------------------------- saving

export const plansFrom = (v: unknown): Plan[] => (Array.isArray((v as { plans?: Plan[] } | undefined)?.plans) ? (v as { plans: Plan[] }).plans : []);
async function change(f: (plans: Plan[]) => Plan[]): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const plans = f(plansFrom((await db.settings.get(WHAT_IF_KEY))?.value));
    await db.settings.put({ key: WHAT_IF_KEY, value: { plans }, updatedAt: new Date().toISOString() });
  });
}
export async function addPlan(name: string): Promise<string> {
  if (!name.trim()) throw new Error('Give it a name, such as “Take on an apprentice”.');
  const id = newRecordId();
  await change((all) => [...all, { id, name: name.trim(), changes: [], updatedAt: new Date().toISOString() }]);
  return id;
}
export const deletePlan = (id: string) => change((all) => all.filter((x) => x.id !== id));
const onPlan = (id: string, f: (x: Plan) => Change[]) => change((all) => {
  if (!all.some((x) => x.id === id)) throw new Error('That plan isn’t here any more.');
  return all.map((x) => (x.id === id ? { ...x, changes: f(x), updatedAt: new Date().toISOString() } : x));
});
export async function addChange(id: string, c: Omit<Change, 'id'>): Promise<void> {
  const no = changeProblem(c);
  if (no) throw new Error(no);
  await onPlan(id, (x) => [...x.changes, { ...c, id: newRecordId(), what: c.what?.trim() || undefined }]);
}
export const removeChange = (id: string, changeId: string) => onPlan(id, (x) => x.changes.filter((c) => c.id !== changeId));
