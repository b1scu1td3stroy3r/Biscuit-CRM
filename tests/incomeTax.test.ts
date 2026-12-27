import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, JournalEntry } from '../packages/storage/src/db';
import { supplierPaymentPostings } from '../packages/storage/src/bankMatchStore';
import { CIS_METHOD, cisOn } from '../packages/storage/src/cis';
import { canMove, changedSince, HEADINGS, INCOME_TAX_KEY, invoicedRecords, NO_SETTINGS, paidRecords, quarterlyUpdate, quartersOf, readSettings, saveIncomeTax, taxYearOf, updateSheets } from '../packages/storage/src/incomeTax';
import { invoiceTotals, postingsForIssue, postingsForPayment } from '../packages/storage/src/invoicing';
import { posting, SOURCE, undoPosting } from '../packages/storage/src/postings';
import { billPostings } from '../packages/storage/src/supplierBills';
import { postingsForBankLine, postingsForCreditNote, VatBasis } from '../packages/storage/src/vat';

const Q = quartersOf(2026, 'standard');
const cash = NO_SETTINGS, trad = { ...NO_SETTINGS, basis: 'traditional' as const };
const e = (entryDate: string, debitAccount: string, creditAccount: string, amount: number, more = {}) => ({ entryDate, debitAccount, creditAccount, amount, reference: 'R', createdAt: `${entryDate}${amount}`, ...more }) as JournalEntry;
const paid = (es: any[], q = 3, s = cash, invoices: any[] = []) => quarterlyUpdate(paidRecords(es, invoices), Q[q], s);
const some = (u: { figures: Record<string, number> }) => Object.fromEntries(Object.entries(u.figures).filter(([, v]) => v));

const invoice = (over = {}): any => ({ id: 'i1', number: 'INV-1', customerName: 'Mrs Hall', currency: 'GBP', fxRate: 1, issueDate: '2026-06-20', status: 'issued', lines: [{ description: 'Work', quantity: 1, unitPrice: 1000, vatCode: 'standard' }], payments: [], ...over });
const pay = (inv: any, id: string, date: string, amount: number, more = {}) => { const p = { id, date, amount, amountGBP: amount, method: 'Bank transfer', ...more }; inv.payments = [...inv.payments, p]; return p as any; };
const invoiced = (inv: any, basis: VatBasis) => (basis === 'invoice' ? posting(postingsForIssue(inv), SOURCE.issue(inv.id)) : []) as any[];
const received = (inv: any, p: any, basis: VatBasis) => posting(postingsForPayment(inv, p, basis), SOURCE.payment(inv.id, p.id)) as any[];

beforeEach(async () => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); await db.journalEntries.clear(); await db.settings.clear(); });

describe('quarters', () => {
  it('each run from the start of the tax year, with HMRC’s deadlines', () => {
    expect(Q.map((q) => [q.from, q.to, q.due])).toEqual([['2026-04-06', '2026-07-05', '2026-08-07'], ['2026-04-06', '2026-10-05', '2026-11-07'], ['2026-04-06', '2027-01-05', '2027-02-07'], ['2026-04-06', '2027-04-05', '2027-05-07']]);
    expect(quartersOf(2026, 'calendar').map((q) => [q.from, q.to])).toEqual([['2026-04-01', '2026-06-30'], ['2026-04-01', '2026-09-30'], ['2026-04-01', '2026-12-31'], ['2026-04-01', '2027-03-31']]);
  });
  it('knows which tax year a day is in', () => {
    expect([taxYearOf('2027-04-05'), taxYearOf('2027-04-06'), taxYearOf('2027-04-05', 'calendar'), taxYearOf('2027-01-01')]).toEqual([2026, 2027, 2027, 2026]);
  });
});

describe('counting money when it’s paid', () => {
  it.each(['invoice', 'cash'] as const)('gives the same answer whichever way VAT is done (%s)', (basis) => {
    const inv = invoice(), es = invoiced(inv, basis);
    expect(some(paid(es))).toEqual({});
    es.push(...received(inv, pay(inv, 'a', '2026-07-01', 400), basis), ...received(inv, pay(inv, 'b', '2026-08-01', 800), basis));
    expect(some(paid(es, 0))).toEqual({ turnover: 333.33 });
    expect(some(paid(es, 1))).toEqual({ turnover: 1000 });
  });
  it('counts tax a customer held back as money received', () => {
    const inv = invoice({ lines: [{ description: 'x', quantity: 1, unitPrice: 1000, vatCode: 'zero' }] }), es = invoiced(inv, 'invoice');
    es.push(...received(inv, pay(inv, 'a', '2026-07-01', 800), 'invoice'), ...received(inv, pay(inv, 'b', '2026-07-01', 200, { method: CIS_METHOD }), 'invoice'));
    expect(some(paid(es))).toEqual({ turnover: 1000 });
  });
  it.each(['invoice', 'cash'] as const)('counts a subcontractor in full, with the tax held back (%s VAT)', async (basis) => {
    const bill: any = { id: 'b7', invoiceNumber: 'S1', counterparty: 'Ace Bricks', netAmount: 1000, vatAmount: 200, grossAmount: 1040, vatCode: 'standard', costAccount: '5100 Subcontractors', cis: cisOn(1000, 1200, 200, 20) };
    const es = [...(basis === 'invoice' ? billPostings(bill, '2026-05-01') : []), ...await supplierPaymentPostings(bill, '2026-07-10', basis, true)];
    expect(some(paid(es, 0))).toEqual({});
    expect(some(paid(es, 1))).toEqual({ subcontractors: 1000 });
  });
  it('keeps two suppliers with the same invoice number apart', async () => {
    const bill = (id: string, counterparty: string, netAmount: number, costAccount: string): any => ({ id, invoiceNumber: '001', counterparty, netAmount, vatAmount: 0, grossAmount: netAmount, vatCode: 'zero', costAccount });
    const a = bill('a', 'Van Hire', 300, '7300 Vehicles and Fuel'), b = bill('b', 'Phone Co', 50, '7502 Phone, Internet and Post');
    const es = [...billPostings(a, '2026-05-01'), ...billPostings(b, '2026-05-01'), ...await supplierPaymentPostings(b, '2026-05-10', 'invoice', true)];
    expect(some(paid(es))).toEqual({ office: 50 });
  });
  it('finds the bill for a stock order, which is filed under the order', async () => {
    const [cost] = posting([e('2026-05-01', '5000 Cost of Sales / Expense', '2100 Trade Creditors', 90, { reference: 'W9', memo: 'Supplier invoice from Woods for PO-1' })], 'bill:po-1');
    const es = [cost, ...await supplierPaymentPostings({ id: 'zz', reference: 'W9 [PO: PO-1]', counterparty: 'Woods', netAmount: 90, vatAmount: 0, grossAmount: 90, vatCode: 'zero' } as any, '2026-06-01', 'invoice', true)];
    expect(some(paid(es))).toEqual({ goods: 90 });
  });
  it('counts expense claims under each kind when they’re repaid', async () => {
    const claim: any = { id: 'c', category: 'Expense Claim', reference: 'EXP-1', counterparty: 'Terry', grossAmount: 105, expenseLines: [{ account: '7401 Mileage', gross: 55, memo: 'To site', mileage: true }, { account: '7403 Customer Entertaining', gross: 50, memo: 'Lunch' }] };
    expect(some(paid(await supplierPaymentPostings(claim, '2026-06-01', 'invoice', true)))).toEqual({ travel: 55, entertainment: 50 });
  });
  it('takes a refund off, but not a credit that was never paid back', () => {
    const inv = invoice(), es = invoiced(inv, 'invoice');
    es.push(...received(inv, pay(inv, 'a', '2026-06-25', 1200), 'invoice'));
    const credit = postingsForCreditNote({ date: '2026-07-01', reference: 'CN-1', memo: 'Credit note', net: 100, code: 'standard' });
    expect(some(paid([...es, ...credit]))).toEqual({ turnover: 1000 });
    expect(some(paid([...es, ...credit, e('2026-07-20', '1100 Trade Debtors', '1200 Bank Current Account', 120, { reference: 'CN-1' })]))).toEqual({ turnover: 900 });
  });
  it('uses the invoice itself when it came from other software', () => {
    const inv = invoice(), es = received(inv, pay(inv, 'a', '2026-07-01', 1200), 'invoice');
    expect(paid(es).checks.join()).toContain('INV-1 (£1,200.00)');
    const u = paid(es, 3, cash, [inv]);
    expect(some(u)).toEqual({ turnover: 1000 });
    expect(u.checks).toEqual([]);
  });
  it('says so when it can’t tell what a payment was for, and never guesses', () => {
    const u = paid([e('2026-06-01', '2100 Trade Creditors', '1200 Bank Current Account', 75, { reference: 'X9', memo: 'Paid Someone' })]);
    expect(some(u)).toEqual({});
    expect(u.checks[0]).toContain('X9 (£75.00)');
  });
  it('counts bank lines, the owner’s own money and exchange losses, but not prepayments or depreciation', () => {
    const es = [...postingsForBankLine({ date: '2026-06-01', description: 'Fuel', amount: 120, type: 'DEBIT' }, 'standard', 'B1').map((x) => ({ ...x, debitAccount: x.debitAccount.startsWith('5') ? '7300 Vehicles and Fuel' : x.debitAccount })),
      e('2026-06-02', '7800 Repairs and Maintenance', '3000 Capital Introduced', 40), e('2026-06-03', '7850 Insurance', '1103 Prepayments', 60), e('2026-06-30', '7000 Depreciation Expense', '0020 Accumulated Depreciation', 25), e('2026-06-04', '7900 Exchange Rate Gains and Losses', '1200 Bank Current Account', 3)];
    expect(some(paid(es))).toEqual({ travel: 100, repairs: 40, charges: 3 });
  });
  it('takes equipment out of costs and mentions it', () => {
    const es = [e('2026-06-01', '5000 Cost of Sales / Expense', '1200 Bank Current Account', 900), e('2026-06-01', '0010 Fixed Assets at Cost', '5000 Cost of Sales / Expense', 900)];
    expect(some(paid(es))).toEqual({});
    expect(paid(es).checks.join()).toContain('£900.00 of equipment');
  });
  it('ignores a posting that was cancelled', () => {
    const inv = invoice(), es = [...invoiced(inv, 'invoice')], p = received(inv, pay(inv, 'a', '2026-07-01', 1200), 'invoice');
    expect(some(paid([...es, ...p, ...undoPosting(p, 0) as any]))).toEqual({});
  });
  it('never loses a penny over many part payments', () => {
    const inv = invoice({ lines: [{ description: 'a', quantity: 1, unitPrice: 33.33, vatCode: 'standard' }, { description: 'b', quantity: 3, unitPrice: 7.77, vatCode: 'reduced' }] });
    const t = invoiceTotals(inv), es = invoiced(inv, 'invoice'), gross = Math.round(t.gross * 100);
    for (let left = gross, i = 0; left > 0; i++) { const now = Math.min(left, 701); left -= now; es.push(...received(inv, pay(inv, `p${i}`, `2026-07-${String(1 + i).padStart(2, '0')}`, now / 100), 'invoice')); }
    expect(paid(es).figures.turnover).toBe(Math.round(t.net * 100) / 100);
  });
});

describe('counting money when it’s invoiced', () => {
  it('has the sale on the day of the invoice', () => {
    const inv = invoice(), u = quarterlyUpdate(invoicedRecords(invoiced(inv, 'invoice')), Q[0], trad);
    expect(some(u)).toEqual({ turnover: 1000 });
  });
  it('leaves out what belongs in the tax return', () => {
    expect(some(quarterlyUpdate(invoicedRecords([e('2026-06-30', '7000 Depreciation Expense', '0020 Accumulated Depreciation', 25), e('2026-06-30', '8100 Bad Debts', '1100 Trade Debtors', 25)]), Q[0], trad))).toEqual({});
  });
});

describe('the update', () => {
  const es = [e('2026-06-01', '1200 Bank Current Account', '4000 Sales Revenue', 95_000), e('2026-06-01', '7300 Vehicles and Fuel', '1200 Bank Current Account', 200, { memo: '=HYPERLINK("x")' }), e('2026-04-05', '1200 Bank Current Account', '4000 Sales Revenue', 7)];
  it('moves an account to another heading, but never from income to costs', () => {
    expect(some(paid(es, 0, { ...cash, moved: { 7300: 'goods' } }))).toEqual({ turnover: 95_000, goods: 200 });
    const out = paid(es, 0, { ...cash, moved: { 7300: 'none' } });
    expect(some(out)).toEqual({ turnover: 95_000 });
    expect(out.checks.join()).toContain('left out Vehicles and Fuel (£200.00)');
    expect([canMove('7300', 'turnover'), canMove('4000', 'goods'), canMove('7000', 'other'), canMove('7300', 'nonsense'), canMove('__proto__', 'none')]).toEqual([false, false, false, false, false]);
  });
  it('totals are always the sum of the records in the file', () => {
    const u = paid(es, 0), [totals, records] = updateSheets(u, cash, 'Hall & Son');
    for (const h of HEADINGS) expect(totals.rows.find((r) => r[0] === h.label)![1]).toBe(records.rows.slice(1).filter((r) => r[2] === h.label).reduce((t, r) => t + (r[3] as number), 0));
    expect(totals.rows).toContainEqual(['Total expenses', 200]);
  });
  it('one total for costs, and a warning at £90,000', () => {
    const s = { ...cash, simple: true }, u = paid(es, 0, s);
    expect(updateSheets(u, s, '')[0].rows.slice(0, 5)).toEqual([['Category', 'Amount'], ['Turnover', 95_000], ['Other business income', 0], ['Total expenses', 200], []]);
    expect(u.checks.join()).toContain('£90,000');
  });
  it('shows what changed after it was sent', () => {
    const sent = { year: 2026, quarter: 1, on: '2026-07-10', simple: false, figures: paid(es, 0).figures };
    expect(changedSince(sent, paid(es, 0))).toEqual([]);
    expect(changedSince(sent, paid([...es, e('2026-06-09', '7300 Vehicles and Fuel', '1200 Bank Current Account', 10)], 0))).toEqual([{ label: 'Car, van and travel expenses', was: 200, is: 210 }]);
  });
  it('saves settings and drops anything that isn’t one', async () => {
    await saveIncomeTax((s) => ({ ...s, simple: true, moved: { 7300: 'goods', 4000: 'goods' as any } }));
    expect(readSettings((await db.settings.get(INCOME_TAX_KEY))?.value)).toMatchObject({ simple: true, basis: 'cash', moved: { 7300: 'goods' } });
    expect(readSettings({ moved: 3, sent: 'x', basis: 'y' })).toEqual(NO_SETTINGS);
  });
});
