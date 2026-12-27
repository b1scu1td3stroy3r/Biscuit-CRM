import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { ASSET_ACCOUNTS, chargedAfter, chargesDue, disposeAsset, FixedAsset, lastFullMonth, matchingCosts, runDepreciation, saveAsset } from '../packages/storage/src/fixedAssets';
import { ledgerStatements } from '../packages/storage/src/ledger';
import { ACCOUNTS, computeVatReturn, postingsForBankLine } from '../packages/storage/src/vat';

const van = (p: Partial<FixedAsset> = {}) => ({ name: 'Van', category: 'Vehicles' as const, purchaseDate: '2026-01-15', costBasis: 10000, salvageValue: 1000, usefulLifeYears: 3, method: 'Straight Line' as const, ...p });
const full = (p: Partial<FixedAsset> = {}): FixedAsset => ({ id: 'v', accumulatedDepreciation: 0, currentBookValue: 10000, onBalanceSheet: true, ...van(), ...p });
const total = async (account: string) => Math.round((await db.journalEntries.toArray()).reduce((t, e) => t + (e.debitAccount === account ? e.amount : 0) - (e.creditAccount === account ? e.amount : 0), 0) * 100) / 100;
beforeEach(async () => { await db.fixedAssets.clear(); await db.journalEntries.clear(); });

describe('how much to charge', () => {
  it('straight line: even months, the odd pennies in the end, and never more than its worth allows', () => {
    const a = full({ costBasis: 1000, salvageValue: 0 });
    const due = chargesDue(a, '2030-01');
    expect(due).toHaveLength(36);
    expect(due[0]).toEqual({ month: '2026-01', amount: 27.78 });
    expect(Math.round(due.reduce((t, c) => t + c.amount, 0) * 100) / 100).toBe(1000);
    expect(due.every((c) => Math.abs(c.amount - 27.78) <= 0.011)).toBe(true);
  });
  it('reducing balance: a share of what’s left each year', () => {
    const a = full({ method: 'Reducing Balance', yearlyRatePct: 25, salvageValue: 0 });
    expect([12, 24, 36].map((m) => chargedAfter(a, m) / 100)).toEqual([2500, 4375, 5781.25]);
    expect(chargesDue(a, '2026-12')).toHaveLength(12);
    expect(chargesDue({ ...a, yearlyRatePct: undefined }, '2026-12')).toEqual([]);
  });
  it('an asset from before months were tracked carries on from its last run', () => {
    expect(chargesDue(full({ accumulatedDepreciation: 500, lastDepreciationDate: '2026-02-10' }), '2026-03').map((c) => c.month)).toEqual(['2026-03']);
    expect(lastFullMonth('2027-01-05')).toBe('2026-12');
  });
});

describe('in the ledger', () => {
  it('moves the cost out of this year’s costs without touching the VAT return', async () => {
    await db.journalEntries.bulkAdd(postingsForBankLine({ date: '2026-01-15', description: 'VAN CO', amount: 12000, type: 'DEBIT' }, 'standard', 'B1'));
    const before = computeVatReturn(await db.journalEntries.toArray());
    const [match] = matchingCosts(await db.journalEntries.toArray(), 10000, '2026-01-20');
    await saveAsset(van(), { kind: 'ledger', account: match.debitAccount });
    const s = ledgerStatements(await db.journalEntries.toArray());
    expect([s.netProfit, s.netAssets]).toEqual([0, 0]); // a £10,000 van and £2,000 VAT to come back, for £12,000 from the bank
    expect(await total(ASSET_ACCOUNTS.cost)).toBe(10000);
    expect(computeVatReturn(await db.journalEntries.toArray())).toMatchObject({ box4: before.box4, box7: before.box7, unclassified: 0 });
  });
  it('catches up missed months and never charges one twice', async () => {
    await saveAsset(van(), { kind: 'owner' });
    expect(await runDepreciation('2026-03')).toEqual({ months: 3, total: 750, waiting: 0 });
    expect(await runDepreciation('2026-03')).toMatchObject({ months: 0, total: 0 });
    expect(await runDepreciation('2026-06')).toMatchObject({ months: 3, total: 750 });
    expect(await total(ASSET_ACCOUNTS.charge)).toBe(1500);
    expect((await db.fixedAssets.toArray())[0]).toMatchObject({ accumulatedDepreciation: 1500, currentBookValue: 8500, chargedTo: '2026-06' });
    expect((await db.journalEntries.toArray()).filter((e) => e.debitAccount === ASSET_ACCOUNTS.charge)[1].entryDate).toBe('2026-02-28');
    await runDepreciation('2040-01');
    expect((await db.fixedAssets.toArray())[0].currentBookValue).toBe(1000);
  });
  it('sold: nothing left on the balance sheet, and profit shows only the gain', async () => {
    const a = await saveAsset(van(), { kind: 'owner' });
    await db.journalEntries.bulkAdd(postingsForBankLine({ date: '2027-01-10', description: 'Van sold', amount: 9600, type: 'CREDIT' }, 'standard', 'B2')); // £8,000 and VAT
    const boxes = computeVatReturn(await db.journalEntries.toArray());
    await expect(disposeAsset(a.id, '2025-01-01', 0)).rejects.toThrow();
    expect(await disposeAsset(a.id, '2027-01-10', 8000)).toEqual({ gain: 1000 }); // £3,000 charged over 12 months leaves £7,000
    expect([await total(ASSET_ACCOUNTS.cost), await total(ASSET_ACCOUNTS.depreciation), await total(ACCOUNTS.sales), await total(ASSET_ACCOUNTS.disposal)]).toEqual([0, 0, 0, -1000]);
    const s = ledgerStatements(await db.journalEntries.toArray());
    expect([s.netProfit, s.netAssets === s.shareholdersFunds]).toEqual([-2000, true]);
    expect(computeVatReturn(await db.journalEntries.toArray())).toMatchObject({ box1: boxes.box1, box6: boxes.box6 });
    await expect(disposeAsset(a.id, '2027-01-10', 8000)).rejects.toThrow();
    expect(await runDepreciation('2027-06')).toEqual({ months: 0, total: 0, waiting: 0 });
  });
});
