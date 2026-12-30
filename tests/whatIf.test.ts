import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { addChange, addPlan, Base, baseMonth, Change, changeProblem, deletePlan, monthAfter, plansFrom, removeChange, run, WHAT_IF_KEY } from '../packages/storage/src/whatIf';

const e = (entryDate: string, debitAccount: string, creditAccount: string, amount: number): any => ({ entryDate, debitAccount, creditAccount, amount });
const BANK = '1200 Bank Current Account';
const base: Base = { months: 12, from: '2026-01', to: '2026-12', sales: 1_000_000, direct: 400_000, fixed: 300_000, wear: 50_000 };
const go = (changes: Omit<Change, 'id'>[], bank = 1000) => run(base, bank, changes, '2027-01');
const c = (kind: Change['kind'], amount: number, o: Partial<Change> = {}): Omit<Change, 'id'> => ({ kind, amount, from: '2027-01', ...o });

describe('an average month', () => {
  const books = [e('2026-10-05', BANK, '4000 Sales Revenue', 900), e('2026-11-05', BANK, '4000 Sales Revenue', 300), e('2026-11-06', '5000 Cost of Sales', BANK, 100), e('2026-11-07', '7100 Rent and Rates', BANK, 50), e('2026-11-08', '7000 Depreciation Expense', '0020 Accumulated Depreciation', 10), e('2026-12-01', BANK, '4000 Sales Revenue', 9999)];
  it('uses whole months only, and no more than there are', () => {
    expect(baseMonth(books, '2026-12-30', 12)).toEqual({ months: 2, from: '2026-10', to: '2026-11', sales: 60000, direct: 5000, fixed: 3000, wear: 500 });
    expect(baseMonth(books, '2026-12-30', 1)).toMatchObject({ months: 1, sales: 30000 });
  });
  it('is nothing without a whole month, or with only money moved about', () => {
    expect(baseMonth([], '2026-12-30', 12)).toBeNull();
    expect(baseMonth([books[5]], '2026-12-30', 12)).toBeNull();
    expect(baseMonth([e('2026-10-01', BANK, '3000 Capital Introduced', 500)], '2026-12-30', 12)).toBeNull();
  });
  it('counts a refund against sales', () => expect(baseMonth([...books, e('2026-11-20', '4000 Sales Revenue', BANK, 100)], '2026-12-30', 1)!.sales).toBe(20000));
  it('goes over the end of a year', () => expect([monthAfter('2026-12'), monthAfter('2026-01', -1)]).toEqual(['2027-01', '2025-12']));
});

describe('the next 12 months', () => {
  it('carries on as it is, and wear and tear doesn’t come out of the bank', () => {
    const r = go([]);
    expect(r).toMatchObject({ sales: 120000, costs: 84000, profit: 36000, end: 1000 + 12 * 3500 });
    expect(r.months).toHaveLength(12);
    expect(r.months[11].month).toBe('2027-12');
  });
  it('puts a price rise straight on the profit, and extra sales through direct costs too', () => {
    expect(go([c('price', 10)]).months[0]).toMatchObject({ sales: 11000, costs: 7000, profit: 4000 });
    expect(go([c('sales', 10)]).months[0]).toMatchObject({ sales: 11000, costs: 7400, profit: 3600 });
    expect(go([c('price', 10), c('sales', -10)]).months[0]).toMatchObject({ sales: 9900, costs: 6600 });
  });
  it('takes a customer’s share of direct costs away with them, and never sells less than nothing', () => {
    expect(go([c('customer', 2500)]).months[0]).toMatchObject({ sales: 7500, costs: 6000, profit: 1500 });
    expect(go([c('customer', 25000)]).months[0]).toMatchObject({ sales: 0, costs: 3000 });
  });
  it('starts a change in its month', () => {
    const r = go([c('person', 24000, { extra: 3000, from: '2027-03' })]);
    expect(r.months.slice(1, 3).map((m) => m.costs)).toEqual([7000, 9250]);
    expect(go([c('cost', -100, { from: '2026-06' })]).months[0].costs).toBe(6900);
  });
  it('has one-off things once, or not at all if they’ve gone', () => {
    expect(go([c('once_out', 500, { from: '2027-02' })]).profit).toBe(35500);
    expect(go([c('once_in', 500, { from: '2027-02' })]).profit).toBe(36500);
    expect(go([c('once_out', 500, { from: '2026-02' })]).profit).toBe(36000);
  });
  it('puts a loan through the bank, and only its interest through the profit', () => {
    const r = go([c('loan', 6000, { repay: 1100, times: 6 })]), same = go([]);
    expect(r.months[0].bank - same.months[0].bank).toBe(6000);
    expect(r.months[1].bank - same.months[1].bank).toBe(4900);
    expect(r.end - same.end).toBeCloseTo(-600, 2);
    expect(r.profit - same.profit).toBeCloseTo(-600, 2);
  });
  it('says when the bank would run out, and how low it gets', () => {
    const r = go([c('cost', 5000)], 2000);
    expect(r.shortIn).toBe('2027-02');
    expect(r.lowest).toEqual({ amount: -16000, month: '2027-12' });
    expect(go([]).shortIn).toBeUndefined();
  });
  it('works for a business with costs and no sales yet', () => expect(run({ ...base, sales: 0 }, 0, [c('income', 100)], '2027-01').months[0]).toMatchObject({ sales: 100, costs: 7000 }));
});

describe('plans', () => {
  beforeEach(async () => { await db.settings.clear(); });
  const plans = async () => plansFrom((await db.settings.get(WHAT_IF_KEY))?.value);
  it('refuses changes that don’t make sense', () => {
    expect(changeProblem(c('price', 0))).toBeTruthy();
    expect(changeProblem(c('price', NaN))).toBeTruthy();
    expect(changeProblem(c('sales', -101))).toBeTruthy();
    expect(changeProblem(c('person', -5))).toBeTruthy();
    expect(changeProblem(c('cost', -5))).toBeNull();
    expect(changeProblem(c('price', 5, { from: '2027-13' }))).toBeTruthy();
    expect(changeProblem(c('loan', 1000))).toMatch(/pay back/);
    expect(changeProblem(c('loan', 1000, { repay: 100, times: 9 }))).toMatch(/don’t pay back/);
    expect(changeProblem(c('loan', 1000, { repay: 100, times: 10 }))).toBeNull();
    expect(changeProblem(c('toString' as any, 5))).toBeTruthy();
  });
  it('saves, changes and deletes them', async () => {
    await expect(addPlan(' ')).rejects.toThrow(/name/);
    const a = await addPlan('A'), b = await addPlan('B');
    await addChange(a, c('price', 5));
    await addChange(a, c('cost', 5, { what: ' Van ' }));
    await expect(addChange(a, c('price', 0))).rejects.toThrow();
    await expect(addChange('gone', c('price', 5))).rejects.toThrow(/any more/);
    const [first] = await plans();
    expect(first.changes.map((x) => x.what)).toEqual([undefined, 'Van']);
    await removeChange(a, first.changes[0].id);
    await deletePlan(b);
    expect(await plans()).toMatchObject([{ name: 'A', changes: [{ kind: 'cost' }] }]);
    expect(plansFrom('nonsense')).toEqual([]);
  });
});
