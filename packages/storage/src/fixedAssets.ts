// packages/storage/src/fixedAssets.ts
//
// Things the business keeps for years, such as vans and machines: their cost
// goes on the balance sheet and is spread over their life, a month at a time.
//
// Depreciation starts in the month something was bought and stops the month
// before it's sold. Each month's charge is worked out from the total that
// should have been charged by then, so a missed month is caught up, a month
// can't be charged twice, and the last month takes any odd pennies.

import { db, FixedAssetRecord, JournalEntry } from './db';
import { newRecordId } from './contract/ids';
import { validDate } from './leave';
import { liveEntries, posting } from './postings';
import { accountCode, ACCOUNTS } from './vat';

export const ASSET_ACCOUNTS = {
  cost: '0010 Fixed Assets at Cost',
  depreciation: '0020 Accumulated Depreciation',
  charge: '7000 Depreciation Expense',
  disposal: '7010 Profit or Loss on Selling Assets',
  owner: '3000 Capital Introduced',
} as const;

export interface FixedAsset extends FixedAssetRecord {
  /** Reducing balance: how much of what's left goes each year. */
  yearlyRatePct?: number;
  /** The last month charged, as YYYY-MM. */
  chargedTo?: string;
  /** Its cost is on the balance sheet. */
  onBalanceSheet?: boolean;
  soldOn?: string;
  soldFor?: number;
  /** A vehicle that's a car. Vans, lorries and motorbikes aren't, and tax treats them differently. */
  car?: boolean;
}

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const month = (d: string) => d.slice(0, 7);
const monthNo = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
export const monthFrom = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
const lastDay = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** The last whole month before a date. */
export const lastFullMonth = (today: string) => monthFrom(monthNo(month(today)) - 1);

/** Everything that should have been charged after `months` months, in pence. */
export function chargedAfter(a: FixedAsset, months: number): number {
  const cost = pence(a.costBasis);
  const most = Math.max(0, cost - pence(a.salvageValue));
  if (months <= 0) return 0;
  if (a.method === 'Reducing Balance') {
    const r = (a.yearlyRatePct || 0) / 100;
    const left = cost * (1 - r) ** Math.floor(months / 12);
    return Math.min(most, Math.round(cost - left + (left * r * (months % 12)) / 12));
  }
  const life = Math.max(1, Math.round(a.usefulLifeYears * 12));
  return Math.round((most * Math.min(months, life)) / life);
}

/** Why this can't be depreciated yet, or null. */
export function assetProblem(a: FixedAsset): string | null {
  if (!validDate(a.purchaseDate)) return 'It needs the date it was bought.';
  if (!(pence(a.costBasis) > 0)) return 'It needs a cost.';
  if (pence(a.salvageValue) < 0 || pence(a.salvageValue) > pence(a.costBasis)) return 'What it’ll be worth at the end can’t be more than it cost.';
  if (a.method === 'Reducing Balance' && !((a.yearlyRatePct ?? 0) > 0 && a.yearlyRatePct! < 100)) return 'Reducing balance needs a yearly rate, such as 25%.';
  if (a.method === 'Straight Line' && !(a.usefulLifeYears > 0 && a.usefulLifeYears <= 100)) return 'Say how many years it will last.';
  return null;
}

export interface Charge { month: string; amount: number }

/** The months to charge, up to and including `to`. */
export function chargesDue(a: FixedAsset, to: string): Charge[] {
  if (assetProblem(a) || !a.onBalanceSheet || a.soldOn) return [];
  const bought = monthNo(month(a.purchaseDate));
  // Assets from before months were tracked have charged up to their last run, if they'd had one.
  const done = a.chargedTo ? monthNo(a.chargedTo) : a.accumulatedDepreciation > 0 && a.lastDepreciationDate ? monthNo(month(a.lastDepreciationDate)) : bought - 1;
  const out: Charge[] = [];
  let sofar = pence(a.accumulatedDepreciation);
  for (let m = Math.max(done + 1, bought); m <= monthNo(to); m++) {
    const amount = chargedAfter(a, m - bought + 1) - sofar;
    if (amount > 0) { out.push({ month: monthFrom(m), amount: amount / 100 }); sofar += amount; }
  }
  return out;
}

const entry = (date: string, reference: string, memo: string, debitAccount: string, creditAccount: string, amount: number): JournalEntry => ({
  entryDate: date, reference, memo, debitAccount, creditAccount, amount, reconciled: true, createdAt: new Date().toISOString(),
  // Moves between accounts, not purchases: they stay out of the VAT return.
  vatCode: 'outside_scope', vatRate: 0,
});
const refOf = (a: FixedAsset) => `ASSET-${a.id.slice(-6).toUpperCase()}`;

// ---- saving ----

/** Costs already in the ledger that could be this purchase: the same amount, before or after VAT, within 60 days. */
export function matchingCosts(entries: JournalEntry[], cost: number, date: string): JournalEntry[] {
  return liveEntries(entries)
    .filter((e) => /^[5-8]/.test(accountCode(e.debitAccount)) && pence(e.amount) === pence(cost) && Math.abs(Date.parse(e.entryDate) - Date.parse(date)) <= 60 * 86_400_000)
    .sort((x, y) => Math.abs(Date.parse(x.entryDate) - Date.parse(date)) - Math.abs(Date.parse(y.entryDate) - Date.parse(date)));
}

/** Where the cost comes from: a cost already in the ledger, the owner's own, or it's on the balance sheet already. */
export type CostFrom = { kind: 'ledger'; account: string } | { kind: 'owner' } | { kind: 'already' };

export async function saveAsset(input: Omit<FixedAsset, 'id' | 'accumulatedDepreciation' | 'currentBookValue'> & { id?: string; accumulatedDepreciation?: number }, from: CostFrom): Promise<FixedAsset> {
  const before = input.accumulatedDepreciation ?? 0;
  const a: FixedAsset = { ...input, id: input.id ?? newRecordId(), accumulatedDepreciation: before, currentBookValue: (pence(input.costBasis) - pence(before)) / 100, onBalanceSheet: true };
  const problem = assetProblem(a);
  if (problem) throw new Error(problem);
  await db.transaction('rw', db.fixedAssets, db.journalEntries, async () => {
    if ((await db.fixedAssets.get(a.id))?.onBalanceSheet) throw new Error('That’s already on the balance sheet.');
    await db.fixedAssets.put(a);
    if (from.kind === 'already') return;
    const other = from.kind === 'owner' ? ASSET_ACCOUNTS.owner : from.account;
    await db.journalEntries.bulkAdd(posting([entry(a.purchaseDate, refOf(a), `Bought to keep: ${a.name}`, ASSET_ACCOUNTS.cost, other, pence(a.costBasis) / 100)], `asset:${a.id}`));
  });
  return a;
}

/** Charges every month due on every asset. Safe to run as often as you like. */
export async function runDepreciation(to: string): Promise<{ months: number; total: number; waiting: number }> {
  return db.transaction('rw', db.fixedAssets, db.journalEntries, async () => {
    let months = 0, total = 0, waiting = 0;
    for (const a of await db.fixedAssets.toArray()) {
      if (!a.soldOn && (assetProblem(a) || !a.onBalanceSheet)) { waiting++; continue; }
      const due = chargesDue(a, to);
      months += due.length;
      total += (await postCharges(a, due)) ;
    }
    return { months, total: total / 100, waiting };
  });
}

async function postCharges(a: FixedAsset, due: Charge[]): Promise<number> {
  if (!due.length) return 0;
  for (const c of due) await db.journalEntries.bulkAdd(posting([entry(lastDay(c.month), refOf(a), `Depreciation for ${c.month}: ${a.name}`, ASSET_ACCOUNTS.charge, ASSET_ACCOUNTS.depreciation, c.amount)], `dep:${a.id}:${c.month}`));
  const sum = due.reduce((t, c) => t + pence(c.amount), 0);
  a.accumulatedDepreciation = (pence(a.accumulatedDepreciation) + sum) / 100;
  a.currentBookValue = (pence(a.costBasis) - pence(a.accumulatedDepreciation)) / 100;
  a.chargedTo = due[due.length - 1].month;
  a.lastDepreciationDate = lastDay(a.chargedTo);
  await db.fixedAssets.put(a);
  return sum;
}

/**
 * Takes something sold or scrapped off the balance sheet. The money it fetched
 * is recorded in the usual way (an invoice or a bank line), which gets its VAT
 * right; this moves it out of sales, so profit shows what was gained or lost.
 */
export async function disposeAsset(id: string, soldOn: string, soldFor: number): Promise<{ gain: number }> {
  return db.transaction('rw', db.fixedAssets, db.journalEntries, async () => {
    const a = await db.fixedAssets.get(id);
    if (!a || a.soldOn) throw new Error('That’s already gone from the register.');
    if (!a.onBalanceSheet) throw new Error('Put it on the balance sheet first.');
    if (!validDate(soldOn) || soldOn < a.purchaseDate) throw new Error('The date it went must be after it was bought.');
    if (!(soldFor >= 0)) throw new Error('Say what it sold for, or 0 if it was scrapped.');
    const until = lastFullMonth(soldOn);
    if (a.chargedTo && a.chargedTo > until) throw new Error(`Depreciation has already been charged up to ${a.chargedTo}, after that date.`);
    await postCharges(a, chargesDue(a, until));
    const cost = pence(a.costBasis), gone = pence(a.accumulatedDepreciation), left = cost - gone, got = pence(soldFor);
    const lines = [
      entry(soldOn, refOf(a), `Sold or scrapped: ${a.name}`, ASSET_ACCOUNTS.depreciation, ASSET_ACCOUNTS.cost, gone / 100),
      entry(soldOn, refOf(a), `Value left when sold: ${a.name}`, ASSET_ACCOUNTS.disposal, ASSET_ACCOUNTS.cost, left / 100),
      entry(soldOn, refOf(a), `Sale moved out of trading: ${a.name}`, ACCOUNTS.sales, ASSET_ACCOUNTS.disposal, got / 100),
    ].filter((e) => e.amount > 0);
    await db.journalEntries.bulkAdd(posting(lines, `sold:${a.id}`));
    await db.fixedAssets.put({ ...a, soldOn, soldFor: got / 100, currentBookValue: 0 });
    return { gain: (got - left) / 100 };
  });
}
