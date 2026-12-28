// packages/storage/src/accountantPack.ts
//
// What an accountant asks for at the year end: a trial balance, what's behind
// each figure, and every ledger entry, in files any accounts package can read.

import { ownTax } from './taxRates';
import type { JournalEntry } from './db';
import { toIsoDate } from './dates';
import { taxLabel, accountCode } from './vat';

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
/** Money earned and spent starts from nothing each year; what's owned and owed carries on. */
const yearly = (account: string) => /^[4-8]/.test(accountCode(account));
export const PROFIT_BEFORE = '3200 Profit from Earlier Years';

export interface TrialRow { account: string; debit: number; credit: number }
export interface TrialBalance {
  rows: TrialRow[];
  debit: number;
  credit: number;
  entries: number;
  /** Entries left out: no readable date, or an account missing. */
  problems: number;
}

/** Every account's balance at the end of a period. Earlier years' profit is brought forward as one line. */
export function trialBalance(entries: Partial<JournalEntry>[], from: string, to: string): TrialBalance {
  const by = new Map<string, { account: string; total: number }>();
  const post = (account: string, amount: number, date: string) => {
    const name = yearly(account) && date < from ? PROFIT_BEFORE : account;
    const key = accountCode(name) || name;
    const row = by.get(key) ?? { account: name, total: 0 };
    row.total += amount;
    by.set(key, row);
  };
  let used = 0, problems = 0;
  for (const e of entries) {
    const date = toIsoDate(e.entryDate);
    if (!date || !e.debitAccount || !e.creditAccount) { problems++; continue; }
    if (date > to) continue;
    post(e.debitAccount, pence(e.amount), date);
    post(e.creditAccount, -pence(e.amount), date);
    if (date >= from) used++;
  }
  const rows = [...by.values()].filter((r) => r.total !== 0).sort((a, b) => a.account.localeCompare(b.account))
    .map((r) => ({ account: r.account, debit: Math.max(0, r.total) / 100, credit: Math.max(0, -r.total) / 100 }));
  const sum = (k: 'debit' | 'credit') => rows.reduce((t, r) => t + pence(r[k]), 0) / 100;
  return { rows, debit: sum('debit'), credit: sum('credit'), entries: used, problems };
}

export function trialBalanceCsv(t: TrialBalance, from: string, to: string): unknown[][] {
  return [['Trial balance', `${from} to ${to}`], [], ['Code', 'Account', 'Debit', 'Credit'],
    ...t.rows.map((r) => [accountCode(r.account), r.account.replace(/^\s*\d+\s*/, ''), r.debit ? r.debit.toFixed(2) : '', r.credit ? r.credit.toFixed(2) : '']),
    ['', 'Total', t.debit.toFixed(2), t.credit.toFixed(2)]];
}

/** Every entry in the period, one row a side, oldest first. Cancelled entries stay in, with what cancelled them. */
export function ledgerCsv(entries: Partial<JournalEntry>[], from: string, to: string): unknown[][] {
  const rows = entries.map((e) => ({ e, date: toIsoDate(e.entryDate) }))
    .filter(({ e, date }) => date && date >= from && date <= to && e.debitAccount && e.creditAccount)
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.e.createdAt).localeCompare(String(b.e.createdAt)));
  const side = (e: Partial<JournalEntry>, date: string, account: string, debit: boolean) =>
    [date, e.reference, e.memo, accountCode(account), account.replace(/^\s*\d+\s*/, ''), debit ? pence(e.amount) / 100 : '', debit ? '' : pence(e.amount) / 100, ownTax(e.vatCode) ? taxLabel(e.vatCode) : e.vatCode ?? '', e.vatRate ?? '', e.reconciled ? 'Yes' : 'No'];
  return [['Date', 'Reference', 'Details', 'Code', 'Account', 'Debit', 'Credit', 'VAT treatment', 'VAT rate %', 'Checked against bank'],
    ...rows.flatMap(({ e, date }) => [side(e, date, e.debitAccount!, true), side(e, date, e.creditAccount!, false)])];
}
