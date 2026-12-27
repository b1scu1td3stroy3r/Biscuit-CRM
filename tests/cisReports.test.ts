import { beforeEach, describe, expect, it } from 'vitest';
import { db, JournalEntry } from '../packages/storage/src/db';
import { supplierPaymentPostings } from '../packages/storage/src/bankMatchStore';
import { CIS_ACCOUNTS, CIS_METHOD, cisOn, loadCis, monthDates, monthRows, paidToHmrc, recordHmrcPayment, saveSubcontractor, statementHtml, sufferedIn, taxMonth } from '../packages/storage/src/cis';
import { costAccount, lastKind, onAccount } from '../packages/storage/src/costKinds';
import { balanceReport, columnsFor, profitReport } from '../packages/storage/src/reports';
import { billPostings } from '../packages/storage/src/supplierBills';
import { postingsForPayment } from '../packages/storage/src/invoicing';
import { ACCOUNTS, computeVatReturn } from '../packages/storage/src/vat';

const e = (entryDate: string, debitAccount: string, creditAccount: string, amount: number) => ({ entryDate, debitAccount, creditAccount, amount }) as JournalEntry;
const net = (es: Partial<JournalEntry>[], account: string) => Math.round(es.reduce((t, x) => t + (x.debitAccount === account ? x.amount! : 0) - (x.creditAccount === account ? x.amount! : 0), 0) * 100) / 100;
const cis = cisOn(1000, 1200, 200, 20);
const bill = { id: 'b7', invoiceNumber: 'S1', counterparty: 'Ace Bricks', netAmount: 1000, vatAmount: 200, grossAmount: 1040, vatCode: 'standard' as const, costAccount: '5100 Subcontractors', cis };

beforeEach(async () => { await db.journalEntries.clear(); await db.settings.clear(); await db.table('financialTransactions').clear(); });

describe('CIS deductions', () => {
  it('takes the rate off labour only, never VAT or materials', () => {
    expect(cis).toEqual({ rate: 20, materials: 200, deducted: 160, billed: 1200 });
    expect(cisOn(1000, 1200, 0, 30).deducted).toBe(300);
    expect(cisOn(1000, 1200, 0, 0).deducted).toBe(0);
    expect(() => cisOn(100, 120, 101, 20)).toThrow();
    expect(() => cisOn(100, 120, -1, 20)).toThrow();
  });
  it.each(['invoice', 'cash'] as const)('clears the supplier and owes HMRC the rest (%s VAT)', async (basis) => {
    const all = [...(basis === 'invoice' ? billPostings(bill, '2026-12-01') : []), ...await supplierPaymentPostings(bill as any, '2026-12-10', basis, true)];
    expect(net(all, ACCOUNTS.creditors)).toBe(0);
    expect(net(all, ACCOUNTS.bank)).toBe(-1040);
    expect(net(all, CIS_ACCOUNTS.owed)).toBe(-160);
    expect(net(all, '5100 Subcontractors')).toBe(1000);
    expect(net(all, ACCOUNTS.inputVat)).toBe(200);
  });
  it('shows a reverse charge in both VAT boxes and costs nothing', () => {
    const es = billPostings({ ...bill, vatAmount: 0, grossAmount: 840, reverseCharge: true }, '2026-12-01');
    expect(net(es, ACCOUNTS.creditors)).toBe(-1000);
    const v = computeVatReturn(es as any) as any;
    expect([v.box1, v.box4, v.box5, v.box6, v.box7]).toEqual([200, 200, 0, 0, 1000]);
  });
  it('puts tax a customer kept on its own account, not the bank', () => {
    const inv: any = { id: 1, number: 'INV-1', customerName: 'Big Build', currency: 'GBP', fxRate: 1, lines: [{ description: 'x', quantity: 1, unitPrice: 1000, vatCode: 'zero' }], payments: [], status: 'sent' };
    const p: any = { id: 'p', date: '2026-12-02', amount: 200, amountGBP: 200, method: CIS_METHOD };
    const es = postingsForPayment(inv, p, 'invoice');
    expect(net(es, CIS_ACCOUNTS.suffered)).toBe(200);
    expect(net(es, ACCOUNTS.bank)).toBe(0);
    expect(sufferedIn(es as any, '2026-04-06', '2027-04-05')).toBe(200);
  });
});

describe('tax months', () => {
  it('runs from the 6th to the 5th, across a new year', () => {
    expect(['2026-12-05', '2026-12-06', '2027-01-05', '2027-01-06'].map(taxMonth)).toEqual(['2026-12', '2027-01', '2027-01', '2027-02']);
    expect(monthDates('2027-01')).toEqual({ from: '2026-12-06', to: '2027-01-05', returnBy: '2027-01-19', payBy: '2027-01-22' });
  });
  it('adds up each subcontractor and records one payment to HMRC', async () => {
    await saveSubcontractor({ name: 'Ace Bricks', rate: 20, utr: '12345 67890' });
    await expect(saveSubcontractor({ name: 'X', rate: 20, utr: '12' })).rejects.toThrow('10 digits');
    const { id: _id, ...row } = bill;
    await db.table('financialTransactions').bulkAdd([{ ...row, status: 'Settled', settledAt: '2026-12-10' }, { ...row, counterparty: 'ace  bricks', status: 'Settled', settledAt: '2027-01-05' }, { ...row, status: 'Supplier Payable' }, { ...row, status: 'Settled', settledAt: '2027-01-06' }].map((r, i) => ({ ...r, id: `t${i}` })));
    const rows = monthRows(await db.table('financialTransactions').toArray(), '2027-01', await loadCis());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Ace Bricks', utr: '1234567890', paid: 2000, materials: 400, deducted: 320 });
    expect(await recordHmrcPayment('2027-01', '2027-01-20')).toBe(320);
    await expect(recordHmrcPayment('2027-01', '2027-01-20')).rejects.toThrow('already');
    expect(paidToHmrc(await db.journalEntries.toArray(), '2027-01')?.amount).toBe(320);
  });
  it('escapes names in a statement', () => {
    expect(statementHtml({ name: '<img onerror=x>', rate: 20, paid: 1, materials: 0, deducted: 0.2, bills: [] }, '2027-01', {}, '"><b>')).not.toMatch(/<img|"><b>/);
    expect(statementHtml({ name: 'A', rate: 20, paid: 1, materials: 0, deducted: 0.2, bills: [] }, '</title><script>', {}, '')).not.toContain('<script>');
  });
});

describe('kinds of cost', () => {
  it('moves only the cost, and only to a listed account', () => {
    const [x] = onAccount([e('2026-01-01', ACCOUNTS.purchases, ACCOUNTS.bank, 5)], '7850 Insurance');
    expect(x.debitAccount).toBe('7850 Insurance');
    expect(costAccount('1200 Bank Current Account')).toBeUndefined();
    expect(onAccount([e('2026-01-01', ACCOUNTS.inputVat, ACCOUNTS.bank, 5)], '7850 Insurance')[0].debitAccount).toBe(ACCOUNTS.inputVat);
    expect(lastKind(' ACME ', [{ counterparty: 'Acme', costAccount: '7850 Insurance', timestamp: '1' }, { counterparty: 'Acme', costAccount: '7100 Rent and Rates', timestamp: '2' }])).toBe('7100 Rent and Rates');
  });
});

describe('reports', () => {
  const l = [e('2025-06-01', ACCOUNTS.bank, '4000 Sales', 100), e('2026-05-01', ACCOUNTS.bank, '4000 Sales', 500), e('2026-05-02', ACCOUNTS.purchases, ACCOUNTS.bank, 120.1), e('2026-07-01', '7850 Insurance', ACCOUNTS.creditors, 30.2), e('2026-05-03', ACCOUNTS.bank, '3000 Capital', 50)];
  const row = (rows: any[], label: string) => rows.find((r) => r.label === label)?.values;
  it('compares the same dates, and totals to the penny', () => {
    const c = columnsFor('compare', '2026-04-01', '2026-12-27');
    expect(c.map((x) => [x.from, x.to])).toEqual([['2026-04-01', '2026-12-27'], ['2025-04-01', '2025-12-27']]);
    const r = profitReport(l, c);
    expect(row(r, 'Gross profit')).toEqual([379.9, 100]);
    expect(row(r, 'Net profit, before tax')).toEqual([349.7, 100]);
  });
  it('gives every day to exactly one period', () => {
    for (const layout of ['months', 'quarters'] as const) {
      const c = columnsFor(layout, '2026-04-01', '2027-03-31');
      expect(c).toHaveLength(layout === 'months' ? 12 : 4);
      expect(c[0].from).toBe('2026-04-01'); expect(c.at(-1)!.to).toBe('2027-03-31');
      c.slice(1).forEach((x, i) => expect(new Date(x.from).getTime() - new Date(c[i].to).getTime()).toBe(86400000));
    }
    expect(columnsFor('months', '2026-04-01', '2026-06-10')).toHaveLength(3);
    expect(columnsFor('compare', '2027-09-01', '2028-02-29')[1].to).toBe('2027-02-28');
  });
  it('balances', () => {
    const r = balanceReport(l, columnsFor('years', '2026-04-01', '2026-12-27'), '2026-12-27');
    expect(row(r, 'Net assets')).toEqual([0, 100, 499.7]);
    expect(row(r, 'Total, which matches net assets')).toEqual([0, 100, 499.7]);
  });
});
