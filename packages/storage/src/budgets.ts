// packages/storage/src/budgets.ts
//
// What the business planned to earn and spend each month, against what the
// ledger says it did.

import { here } from './country';
import type { JournalEntry } from './db';
import { toIsoDate } from './dates';
import { accountCode } from './vat';

export const BUDGET_KEY = 'biscuit_budgets';
export interface Budgets {
  /** The month the business's year starts, 1 to 12. */
  startMonth: number;
  /** A monthly amount for each account code. */
  monthly: Record<string, { account: string; amount: number }>;
}
/** Until somebody says otherwise, the year starts in the month the tax year does where they are. */
export const NO_BUDGETS: Budgets = { get startMonth() { return here().taxYear[0]; }, monthly: {} };

export interface BudgetRow {
  code: string;
  account: string;
  income: boolean;
  /** Nothing planned for it. */
  unplanned: boolean;
  month: { planned: number; actual: number };
  year: { planned: number; actual: number };
  /** Spent more, or earned less, than planned this year so far. */
  behind: boolean;
}

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);

export function yearStart(today: string, startMonth: number): string {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  return `${m >= startMonth ? y : y - 1}-${String(startMonth).padStart(2, '0')}-01`;
}

export function budgetRows(entries: Partial<JournalEntry>[], b: Budgets, today: string): BudgetRow[] {
  const from = yearStart(today, b.startMonth), month = today.slice(0, 7);
  const months = (Number(today.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  const by = new Map<string, { account: string; month: number; year: number }>();
  const add = (account: string | undefined, amount: number, date: string) => {
    const code = accountCode(account);
    if (!/^[4-8]/.test(code)) return;
    const r = by.get(code) ?? { account: account!, month: 0, year: 0 };
    const n = code[0] === '4' ? -amount : amount;
    r.year += n;
    if (date.startsWith(month)) r.month += n;
    by.set(code, r);
  };
  for (const e of entries) {
    const date = toIsoDate(e.entryDate);
    if (!date || date < from || date > today) continue;
    add(e.debitAccount, pence(e.amount), date);
    add(e.creditAccount, -pence(e.amount), date);
  }
  return [...new Set([...by.keys(), ...Object.keys(b.monthly)])].sort().map((code) => {
    const plan = b.monthly[code], real = by.get(code);
    const income = code[0] === '4';
    const planned = pence(plan?.amount) * months, actual = real?.year ?? 0;
    return {
      code, account: (plan?.account ?? real!.account).replace(/^\s*\d+\s*/, ''), income, unplanned: !plan,
      month: { planned: pence(plan?.amount) / 100, actual: (real?.month ?? 0) / 100 }, year: { planned: planned / 100, actual: actual / 100 },
      behind: !!plan && (income ? actual < planned : actual > planned),
    };
  });
}
