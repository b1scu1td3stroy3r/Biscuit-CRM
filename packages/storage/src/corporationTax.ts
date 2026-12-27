// packages/storage/src/corporationTax.ts
//
// A rough Corporation Tax figure for a limited company, from the profit in its
// own books, so money can be put by. Not a tax return: that needs capital
// allowances, losses and whatever else an accountant would adjust.

import type { JournalEntry } from './db';
import { yearStart } from './budgets';
import { toIsoDate } from './dates';
import { liveEntries } from './postings';
import { accountCode } from './vat';

const LOWER = 50_000, UPPER = 250_000;
/** In the books, but not a cost for tax: depreciation, gains and losses on selling equipment, entertaining customers. */
const NOT_ALLOWED = new Set(['7000', '7010', '7403']);
const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);

/**
 * Tax on a full year's profit, in pounds: 19% up to £50,000, 25% from £250,000,
 * and 25% less marginal relief (3/200 of the gap to £250,000) in between.
 * The same for every year from 1 April 2023 to 31 March 2029, as set so far.
 */
export function corporationTax(profit: number): number {
  if (!(profit > 0)) return 0;
  const tax = profit <= LOWER ? profit * 0.19 : profit >= UPPER ? profit * 0.25 : profit * 0.25 - ((UPPER - profit) * 3) / 200;
  return Math.round(tax * 100) / 100;
}

/** Whether it pays Corporation Tax, from what the business has told Biscuit. Partnerships (LLPs) have a company number but don't. */
export const isCompany = (b: { companyNumber?: string; utr?: string }) => {
  const n = String(b.companyNumber ?? '').replace(/\s/g, '');
  return n ? !/^(OC|SO|NC)/i.test(n) : !!String(b.utr ?? '').trim();
};

export interface CorporationTaxEstimate { from: string; profit: number; addedBack: number; taxable: number; tax: number }
/** On the profit made since the business's year began. */
export function estimateCorporationTax(ledger: JournalEntry[], startMonth: number, today: string): CorporationTaxEstimate {
  const from = yearStart(today, startMonth);
  let profit = 0, added = 0;
  for (const e of liveEntries(ledger)) {
    const date = toIsoDate(e.entryDate);
    if (!date || date < from || date > today) continue;
    for (const [account, sign] of [[e.debitAccount, -1], [e.creditAccount, 1]] as const) {
      const code = accountCode(account);
      if (!/^[4-8]/.test(code)) continue;
      profit += sign * pence(e.amount);
      if (NOT_ALLOWED.has(code)) added -= sign * pence(e.amount);
    }
  }
  const taxable = (profit + added) / 100;
  return { from, profit: profit / 100 || 0, addedBack: added / 100 || 0, taxable: taxable || 0, tax: corporationTax(taxable) };
}
