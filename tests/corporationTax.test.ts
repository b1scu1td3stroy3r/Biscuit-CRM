import { describe, expect, it } from 'vitest';
import { corporationTax, estimateCorporationTax, isCompany } from '../packages/storage/src/corporationTax';
import type { JournalEntry } from '../packages/storage/src/db';

const e = (entryDate: string, debitAccount: string, creditAccount: string, amount: number, more = {}) => ({ entryDate, debitAccount, creditAccount, amount, reference: 'R', createdAt: 'x', ...more }) as JournalEntry;

describe('Corporation Tax', () => {
  it('is 19%, 25%, or a sliding scale between, with no jump at either limit', () => {
    expect([0, -5, NaN, 40_000, 50_000, 100_000, 250_000, 300_000].map(corporationTax)).toEqual([0, 0, 0, 7_600, 9_500, 22_750, 62_500, 75_000]);
    expect(corporationTax(50_000.01) - corporationTax(50_000)).toBeLessThan(0.02);
    expect(corporationTax(250_000) - corporationTax(249_999.99)).toBeLessThan(0.02);
  });
  it('is only for companies', () => {
    expect([{}, { companyNumber: ' ' }, { companyNumber: 'OC123456' }, { companyNumber: 'oc 123456', utr: '1' }].map(isCompany)).toEqual([false, false, false, false]);
    expect([{ companyNumber: '01234567' }, { companyNumber: 'SC123456' }, { utr: '1234567890' }].map(isCompany)).toEqual([true, true, true]);
  });
  it('uses profit without VAT, for the business’s own year, and adds back what isn’t allowed', () => {
    const es = [e('2026-04-01', '1100 Trade Debtors', '4000 Sales Revenue', 10_000), e('2026-04-01', '1100 Trade Debtors', '2200 VAT on Sales (Output)', 2_000), e('2026-03-31', '1100 Trade Debtors', '4000 Sales Revenue', 900), e('2027-01-01', '1100 Trade Debtors', '4000 Sales Revenue', 700),
      e('2026-05-01', '7300 Vehicles and Fuel', '1200 Bank Current Account', 1_000), e('2026-05-01', '7000 Depreciation Expense', '0020 Accumulated Depreciation', 300), e('2026-05-01', '7403 Customer Entertaining', '1200 Bank Current Account', 200)];
    expect(estimateCorporationTax(es, 4, '2026-12-27')).toEqual({ from: '2026-04-01', profit: 8_500, addedBack: 500, taxable: 9_000, tax: 1_710 });
    expect(estimateCorporationTax(es, 1, '2026-12-27')).toMatchObject({ from: '2026-01-01', profit: 9_400 });
  });
  it('a loss is no tax', () => expect(estimateCorporationTax([e('2026-05-01', '7300 Vehicles and Fuel', '1200 Bank Current Account', 50)], 4, '2026-12-27')).toMatchObject({ profit: -50, tax: 0 }));
});
