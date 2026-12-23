// packages/storage/src/ledger.ts
// Reads the double-entry ledger: financial statements, and matching bank lines
// to money that has already been recorded.

import type { JournalEntry } from './db';
import { toIsoDate } from './dates';
import { ACCOUNTS, accountCode } from './vat';
import { Invoice, invoiceTotals, isOpen } from './invoicing';

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);

export interface Statements {
  revenue: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
  assets: number;
  liabilities: number;
  netAssets: number;
  /** Capital and opening balances, before this ledger's profit. */
  equity: number;
  /** Capital plus profit: always equals netAssets, because every entry has two sides. */
  shareholdersFunds: number;
}

/** Profit and loss and balance sheet from the ledger, in GBP. */
export function ledgerStatements(entries: Partial<JournalEntry>[]): Statements {
  let revenue = 0, cogs = 0, expenses = 0, assets = 0, liabilities = 0, equity = 0;
  const post = (account: string | undefined, debit: number) => {
    const first = accountCode(account)[0];
    if (first === '4') revenue -= debit;
    else if (first === '5') cogs += debit;
    else if (first === '6' || first === '7' || first === '8') expenses += debit;
    else if (first === '0' || first === '1') assets += debit;
    else if (first === '2') liabilities -= debit;
    else equity -= debit;
  };
  for (const e of entries) {
    const amount = pence(e.amount);
    if (!amount || !e.debitAccount || !e.creditAccount) continue;
    post(e.debitAccount, amount);
    post(e.creditAccount, -amount);
  }
  const netProfit = revenue - cogs - expenses;
  const p = (n: number) => n / 100 || 0;
  return {
    revenue: p(revenue),
    cogs: p(cogs),
    grossProfit: p(revenue - cogs),
    expenses: p(expenses),
    netProfit: p(netProfit),
    assets: p(assets),
    liabilities: p(liabilities),
    netAssets: p(assets - liabilities),
    equity: p(equity),
    shareholdersFunds: p(equity + netProfit),
  };
}

export interface BankLine {
  date: string;
  description: string;
  amount: number;
  type: 'DEBIT' | 'CREDIT';
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Money already in the ledger but not yet ticked off against the bank that this
 * line could be: same amount, within two weeks. A foreign-currency receipt can
 * be two entries (the debt and an exchange gain), so entries are grouped.
 */
export function findRecordedBankEntries(line: BankLine, entries: JournalEntry[]): JournalEntry[] | null {
  const lineDate = toIsoDate(line.date);
  const groups = new Map<string, JournalEntry[]>();
  for (const e of entries) {
    if (e.reconciled) continue;
    if ((line.type === 'CREDIT' ? e.debitAccount : e.creditAccount) !== ACCOUNTS.bank) continue;
    const key = `${e.reference}|${e.entryDate}|${e.createdAt}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const hits = [...groups.values()].filter((g) => {
    const date = toIsoDate(g[0].entryDate);
    return g.reduce((a, e) => a + pence(e.amount), 0) === pence(line.amount) && !!date && !!lineDate && daysApart(date, lineDate) <= 14;
  });
  const quoted = hits.find((g) => mentions(line.description, g[0].reference));
  return quoted ?? hits.sort((a, b) => daysApart(toIsoDate(a[0].entryDate), lineDate) - daysApart(toIsoDate(b[0].entryDate), lineDate))[0] ?? null;
}

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Whether a bank description quotes a reference, e.g. "BGC INV 0012" for INV-0012, but not INV-00123. */
function mentions(description: string, reference: string): boolean {
  const ref = squash(reference);
  if (ref.length < 4) return false;
  const text = squash(description);
  for (let i = text.indexOf(ref); i !== -1; i = text.indexOf(ref, i + 1)) {
    if (!/\d/.test(text[i + ref.length] ?? '')) return true;
  }
  return false;
}

/** The open GBP invoice a receipt pays: the one it quotes, or the only one owing exactly that much. */
export function findInvoiceForReceipt(line: BankLine, invoices: Invoice[]): Invoice | null {
  if (line.type !== 'CREDIT') return null;
  const open = invoices.filter((i) => isOpen(i) && i.currency === 'GBP');
  const quoted = open.filter((i) => mentions(line.description, i.number) && pence(line.amount) <= pence(invoiceTotals(i).balance));
  if (quoted.length === 1) return quoted[0];
  const exact = open.filter((i) => pence(invoiceTotals(i).balance) === pence(line.amount));
  return exact.length === 1 ? exact[0] : null;
}
