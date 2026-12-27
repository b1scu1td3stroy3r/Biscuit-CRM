import { describe, expect, it } from 'vitest';
import { bankBalance, cashFlow, occurrence, PlannedMoney, usualDelay } from '../packages/storage/src/cashFlow';
import { ledgerCsv, PROFIT_BEFORE, trialBalance, trialBalanceCsv } from '../packages/storage/src/accountantPack';
import { issue, newDraft, recordPayment } from '../packages/storage/src/invoicing';
import { ACCOUNTS } from '../packages/storage/src/vat';

const TODAY = '2026-12-27';
const invoice = (id: number, net: number, issued: string, terms = 30) => issue(newDraft({ customerName: `C${id}`, customerEmail: 'c@example.com', contactId: id, termsDays: terms, lines: [{ description: 'Work', quantity: 1, unitPrice: net, vatCode: 'standard' }] }), [], issued);
const paid = (inv: any, date: string) => { const r: any = recordPayment(inv, { date, amount: inv.lines[0].unitPrice * 1.2, method: 'Bank transfer' } as any); return r.invoice ?? r; };
const plan = (p: Partial<PlannedMoney>): PlannedMoney => ({ id: 'p', label: 'Rent', direction: 'out', amount: 100, from: '2027-01-01', every: 'month', ...p });
const entry = (entryDate: string, debitAccount: string, creditAccount: string, amount: number, p: object = {}) => ({ entryDate, debitAccount, creditAccount, amount, reference: 'R', memo: 'm', reconciled: false, createdAt: entryDate, ...p }) as any;

describe('cash flow', () => {
  it('puts invoices, bills and regular payments in the right weeks, and carries the balance', () => {
    const f = cashFlow({
      today: TODAY, start: 500,
      invoices: [invoice(1, 1000, '2026-12-05')], // due 4 January
      bills: [
        { type: 'outgoing', status: 'Pending', category: 'Supplier Payable', counterparty: 'Mill', grossAmount: 300, invoiceDate: '2026-12-10' }, // due 9 January
        { type: 'outgoing', status: 'Pending', category: 'Expense Claim', counterparty: 'Jo', grossAmount: 50, timestamp: '2026-12-20T10:00:00Z' },
        { type: 'outgoing', status: 'Settled', category: 'Supplier Payable', grossAmount: 999 },
      ],
      plan: [plan({ from: '2026-10-01', amount: 700 })],
    });
    expect(f.weeks).toHaveLength(13);
    expect(f.weeks.slice(0, 3).map((w) => [w.from, w.in, w.out, w.close])).toEqual([['2026-12-27', 0, 750, -250], ['2027-01-03', 1200, 300, 650], ['2027-01-10', 0, 0, 650]]);
    expect([f.lowest.amount, f.shortFrom]).toEqual([-750, '2026-12-27']);
    expect(f.weeks.flatMap((w) => w.items).filter((i) => i.label === 'Rent')).toHaveLength(3);
  });
  it('allows for customers who usually pay late, and time to chase what’s already overdue', () => {
    const old = [paid(invoice(1, 100, '2026-08-01'), '2026-09-10'), paid(invoice(1, 100, '2026-09-01'), '2026-10-21')]; // 10 and 20 days late
    const next = { ...invoice(1, 100, '2026-12-10'), id: 'next' }; // due 9 January, so about the 24th
    expect(usualDelay(next, [...old, next])).toBe(15);
    expect(usualDelay(next, [old[0], next])).toBe(0);
    const overdue = { ...invoice(2, 100, '2026-10-01'), id: 'late' };
    const items = cashFlow({ today: TODAY, start: 0, invoices: [...old, next, overdue], bills: [], plan: [] }).weeks.flatMap((w) => w.items);
    expect(items.map((i) => [i.date, !!i.late])).toEqual([['2027-01-10', true], ['2027-01-24', false]]);
  });
  it('a payment on the 31st comes back to the 31st after a short month', () => {
    expect([0, 1, 2].map((n) => occurrence(plan({ from: '2027-01-31' }), n))).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(occurrence(plan({ from: '2027-01-04', every: 'week' }), 2)).toBe('2027-01-18');
    expect(occurrence(plan({ from: '2026-11-30', every: 'quarter' }), 1)).toBe('2027-02-28');
  });
  it('starts from the bank account in the ledger', () => {
    expect(bankBalance([entry('2026-12-01', ACCOUNTS.bank, ACCOUNTS.sales, 100.1), entry('2026-12-02', ACCOUNTS.purchases, ACCOUNTS.bank, 30), entry('2027-01-02', ACCOUNTS.bank, ACCOUNTS.sales, 5)], TODAY)).toBe(70.1);
  });
});

describe('accountant’s pack', () => {
  const ledger = [
    entry('2025-12-01', ACCOUNTS.bank, ACCOUNTS.sales, 1000), entry('2025-12-05', ACCOUNTS.purchases, ACCOUNTS.bank, 400),
    entry('2026-05-01', ACCOUNTS.debtors, ACCOUNTS.sales, 250.5), entry('2026-06-01', '7400 Travel', ACCOUNTS.bank, 20), entry('2027-05-01', ACCOUNTS.bank, ACCOUNTS.sales, 9),
    { entryDate: '2026-05-01', amount: 5, debitAccount: ACCOUNTS.bank } as any,
  ];
  it('balances, with earlier years’ profit brought forward in one line', () => {
    const t = trialBalance(ledger, '2026-04-06', '2027-04-05');
    expect([t.debit, t.credit, t.entries, t.problems]).toEqual([850.5, 850.5, 2, 1]);
    expect(t.rows.find((r) => r.account === PROFIT_BEFORE)!.credit).toBe(600);
    expect(t.rows.find((r) => r.account === ACCOUNTS.sales)!.credit).toBe(250.5);
    expect(trialBalanceCsv(t, 'a', 'b').at(-1)).toEqual(['', 'Total', '850.50', '850.50']);
  });
  it('lists both sides of every entry in the period', () => {
    const rows = ledgerCsv(ledger, '2026-04-06', '2027-04-05');
    expect(rows).toHaveLength(5);
    expect(rows[1].slice(0, 7)).toEqual(['2026-05-01', 'R', 'm', '1100', 'Trade Debtors', 250.5, '']);
  });
});
