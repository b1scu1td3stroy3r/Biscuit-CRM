// The tax year and the words for tax are the company's country's, not always the UK's.
import { afterEach, describe, expect, it } from 'vitest';
import { answer, readPeriod, understand } from '../packages/storage/src/ask';
import { NO_BUDGETS } from '../packages/storage/src/budgets';
import { COST_KINDS } from '../packages/storage/src/costKinds';
import { CountryCode, taxYearEnd, taxYearHere } from '../packages/storage/src/country';
import { showBooksIn } from '../packages/storage/src/homeCurrency';
import { moneySummary } from '../packages/storage/src/simpleView';
import { ACCOUNTS } from '../packages/storage/src/vat';

const T = '2026-12-28';
const sale = (entryDate: string, amount: number) => ({ entryDate, amount, reference: 'INV', memo: '', debitAccount: ACCOUNTS.bank, creditAccount: ACCOUNTS.sales, reconciled: false, createdAt: '' }) as any;
const books = () => ({ today: T, startMonth: NO_BUDGETS.startMonth, invoices: [], bills: [], flow: null, ledger: [sale('2026-02-01', 100), sale('2026-05-01', 20), sale('2026-08-01', 3)] }) as any;
afterEach(() => showBooksIn('GBP', 'GB'));

describe('the tax year', () => {
  it.each<[CountryCode, string, string, string, number, number]>([
    ['GB', 'GBP', '2026-04-06', '2027-04-05', 4, 23],
    ['IE', 'EUR', '2026-01-01', '2026-12-31', 1, 123],
    ['US', 'USD', '2026-01-01', '2026-12-31', 1, 123],
    ['CA', 'CAD', '2026-01-01', '2026-12-31', 1, 123],
    ['AU', 'AUD', '2026-07-01', '2027-06-30', 7, 3],
    ['NZ', 'NZD', '2026-04-01', '2027-03-31', 4, 23],
  ])('in %s starts on its own day, and so do its profit and budgets', (where, currency, from, to, month, profit) => {
    showBooksIn(currency, where);
    expect([taxYearHere(T), taxYearEnd(taxYearHere(T))]).toEqual([from, to]);
    expect([taxYearHere(from), taxYearHere(to)]).toEqual([from, from]);
    expect(NO_BUDGETS.startMonth).toBe(month);
    expect({ ...NO_BUDGETS }.startMonth).toBe(month);
    expect(moneySummary([], books().ledger, T)).toMatchObject({ taxYearFrom: from, profit });
    expect(readPeriod('profit this tax year', T, month)).toMatchObject({ from, to: T });
  });
  it('last tax year is the whole of the one before', () => {
    showBooksIn('AUD', 'AU');
    expect(readPeriod('profit last tax year', T, 7)).toMatchObject({ from: '2025-07-01', to: '2026-06-30' });
    showBooksIn('GBP', 'GB');
    expect(readPeriod('profit last tax year', T, 4)).toMatchObject({ from: '2025-04-06', to: '2026-04-05' });
  });
});

describe('words for tax', () => {
  const ask = (q: string) => answer(understand(q, books())!, books());
  it('never sends a company abroad to HMRC', () => {
    showBooksIn('USD', 'US');
    for (const q of ['what do I owe HMRC', 'how much VAT do I owe']) { const a = ask(q); expect(a.text).toContain('your country’s tax returns'); expect(JSON.stringify(a)).not.toMatch(/HMRC|VAT/); }
    for (const q of ['how much did I sell this year', 'am I making a profit', 'who do I owe', 'what did I spend this year']) expect(JSON.stringify(ask(q))).not.toMatch(/HMRC|VAT|CIS|PAYE/);
    expect(COST_KINDS.map((k) => k.label).join()).not.toMatch(/PAYE|business rates/);
  });
  it('still does in the UK', () => {
    expect(ask('what do I owe HMRC').text).toContain('HMRC');
    expect(COST_KINDS.map((k) => k.label)).toContain('Wages, PAYE and pensions');
  });
});
