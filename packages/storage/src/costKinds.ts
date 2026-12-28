// packages/storage/src/costKinds.ts
//
// What a cost was for, and the ledger account it goes to. Shared by supplier
// bills and bank lines, so profit and loss and budgets can be split by kind.

import { ukTax } from './homeCurrency';
import type { JournalEntry } from './db';
import { EXPENSE_TYPES } from './expenses';
import { accountCode, ACCOUNTS } from './vat';

export const COST_KINDS: { account: string; label: string }[] = [
  { account: ACCOUNTS.purchases, label: 'Materials, stock and direct costs' },
  { account: '5100 Subcontractors', label: 'Subcontractors' },
  { account: '7050 Wages and Salaries', get label() { return ukTax() ? 'Wages, PAYE and pensions' : 'Wages, payroll tax and pensions'; } },
  { account: '7100 Rent and Rates', get label() { return ukTax() ? 'Rent and business rates' : 'Rent and property tax'; } },
  { account: '7200 Power, Heat and Water', label: 'Power, heat and water' },
  { account: '7300 Vehicles and Fuel', label: 'Vehicles and fuel' },
  { account: '7600 Legal, Accountancy and Professional', label: 'Accountant, legal and professional' },
  { account: '7650 Advertising and Marketing', label: 'Advertising and marketing' },
  { account: '7800 Repairs and Maintenance', label: 'Repairs and maintenance' },
  { account: '7850 Insurance', label: 'Insurance' },
  { account: '7901 Bank and Card Charges', label: 'Bank and card charges' },
  ...EXPENSE_TYPES.filter((t) => t.account !== ACCOUNTS.purchases).map((t) => ({ account: t.account as string, label: t.label as string })),
];
export const SUBCONTRACTORS = '5100 Subcontractors';

/** Only a cost account from the list is ever used, whatever a shared record says. */
export const costAccount = (account: unknown): string | undefined => COST_KINDS.find((k) => k.account === account)?.account;

/** Moves the cost side of some entries to the account chosen. VAT and what's owed are left alone. */
export function onAccount<T extends Partial<JournalEntry>>(entries: T[], account: unknown): T[] {
  const to = costAccount(account);
  return !to ? entries : entries.map((e) => (e.debitAccount === ACCOUNTS.purchases || e.debitAccount === ACCOUNTS.nonVatCosts ? { ...e, debitAccount: to } : e));
}

/** The kind last used for this supplier's bills. */
export function lastKind(supplier: string, bills: { counterparty?: string; costAccount?: string; timestamp?: string }[]): string | undefined {
  const name = supplier.trim().toLowerCase();
  if (!name) return undefined;
  return costAccount(bills.filter((b) => b.costAccount && b.counterparty?.trim().toLowerCase() === name).sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))[0]?.costAccount);
}
export const kindLabel = (account: string) => COST_KINDS.find((k) => accountCode(k.account) === accountCode(account))?.label;
