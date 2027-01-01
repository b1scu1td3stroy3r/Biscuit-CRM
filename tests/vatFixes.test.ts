import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { supplierPaymentPostings } from '../packages/storage/src/bankMatchStore';
import { CREDIT_METHOD, creditVatCode, Invoice, newDraft } from '../packages/storage/src/invoicing';
import { creditInvoices, issueInvoice, leaveCashAccounting, payInvoice, voidInvoice } from '../packages/storage/src/invoiceStore';
import { ledgerStatements } from '../packages/storage/src/ledger';
import { localDocs } from '../packages/storage/src/localDocs';
import { computeVatReturn, postingsForBankLine, postingsForPurchaseInvoice, postingsForSalesInvoice, PURCHASE_VAT_CODES, VatCode, vatQuarters } from '../packages/storage/src/vat';

const store = new Map<string, string>();
const scheme = (s: 'Cash Accounting' | 'Standard Accrual') => store.set('biscuit_crm_hmrc_settings', JSON.stringify({ accountingScheme: s }));
const bills = () => db.table('financialTransactions');
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.spyOn(localDocs, 'getItem').mockImplementation((k: string) => store.get(k) ?? null);
  await Promise.all([db.invoices.clear(), db.journalEntries.clear(), bills().clear()]);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const draft = (lines: [number, VatCode][], x: Partial<Invoice> = {}): Invoice => ({ ...newDraft({ customerName: 'Acme Ltd', customerEmail: 'ap@acme.test', contactId: 1, lines: lines.map(([unitPrice, vatCode]) => ({ description: 'Work', quantity: 1, unitPrice, vatCode })) }), ...x });
const vat = async () => computeVatReturn(await db.journalEntries.toArray());
const debtors = async () => (await db.journalEntries.toArray()).reduce((a, e) => a + (e.debitAccount.startsWith('1100') ? e.amount : 0) - (e.creditAccount.startsWith('1100') ? e.amount : 0), 0);
const cash = (amount: number, date = '2027-01-10') => ({ date, amount, amountGBP: amount, method: 'Bank transfer' });

describe('services supplied outside the UK', () => {
  it('count in box 6 with no VAT, while wages and grants still do not', () => {
    const at = { date: '2026-10-15', reference: 'r', memo: 'm' };
    const r = computeVatReturn([...postingsForSalesInvoice({ ...at, net: 2000, code: 'overseas' }), ...postingsForSalesInvoice({ ...at, net: 500, code: 'outside_scope' }), ...postingsForBankLine({ date: '2026-10-15', description: 'wages', amount: 1850, type: 'DEBIT' }, 'outside_scope', 'b')]);
    expect([r.box1, r.box6, r.box7]).toEqual([0, 2000, 0]);
  });
  it('are not offered for costs, which would need the reverse charge', () => {
    expect(PURCHASE_VAT_CODES.map((c) => c.code)).not.toContain('overseas');
  });
});

describe('leaving the cash accounting scheme', () => {
  it('counts the VAT on what is unpaid, once, and later payments add none', async () => {
    scheme('Cash Accounting');
    const part = await issueInvoice(draft([[1000, 'standard']]), { today: '2026-10-15' });
    const none = await issueInvoice(draft([[200, 'reduced'], [50, 'zero']]), { today: '2026-10-16' });
    await payInvoice(part.id, cash(500, '2026-11-02'));
    expect((await vat()).box1).toBe(83.33);

    expect(await leaveCashAccounting('2027-01-01', true)).toMatchObject({ invoices: 2, salesVat: 126.67 });
    expect((await vat()).box1).toBe(83.33); // a preview changes nothing

    await leaveCashAccounting('2027-01-01');
    await leaveCashAccounting('2027-01-01');
    scheme('Standard Accrual');
    expect([(await vat()).box1, (await vat()).box6]).toEqual([210, 1250]);
    await payInvoice(part.id, cash(700));
    await payInvoice(none.id, cash(260));
    expect((await vat()).box1).toBe(210);
    expect(Math.round((await debtors()) * 100)).toBe(0);
  });

  it('leaves out what was credited, and invoices already counted when issued', async () => {
    scheme('Standard Accrual');
    await issueInvoice(draft([[100, 'standard']]), { today: '2026-10-01' });
    scheme('Cash Accounting');
    const inv = await issueInvoice(draft([[1000, 'standard']], { contactId: 2 }), { today: '2026-10-15' });
    await creditInvoices({ id: 2 } as any, 240, 'CRN-1');
    expect((await db.invoices.get(inv.id))!.payments[0].method).toBe(CREDIT_METHOD);
    expect(await leaveCashAccounting('2027-01-01')).toMatchObject({ invoices: 1, salesVat: 160 });
  });

  it('uses the rate fixed on a foreign invoice, and can still be voided', async () => {
    scheme('Cash Accounting');
    const inv = await issueInvoice(draft([[1000, 'standard']], { currency: 'EUR', fxRate: 0.85 }), { today: '2026-10-15' });
    await leaveCashAccounting('2027-01-01');
    expect((await vat()).box1).toBe(170);
    await voidInvoice(inv.id, '2027-01-02');
    expect((await vat()).box1).toBe(0);
  });

  it('claims the VAT on unpaid supplier bills once, and not on ones already counted', async () => {
    const bill = (id: string, x: object) => ({ id, type: 'outgoing', category: 'Supplier Payable', status: 'Pending', counterparty: 'Paper Co', reference: `${id} [PO: Direct]`, ...x });
    await db.journalEntries.bulkAdd(postingsForPurchaseInvoice({ date: '2026-10-01', reference: 'INV 77', memo: 'Supplier invoice from Paper Co', net: 100, code: 'standard' }) as any);
    await bills().bulkAdd([bill('INV 77', { netAmount: 100, vatAmount: 20, grossAmount: 120 }), bill('SUP-2', { netAmount: 400, vatAmount: 80, grossAmount: 480 }), bill('SUP-3', { netAmount: 50, vatAmount: 10, grossAmount: 60, status: 'Settled' })]);
    expect(await leaveCashAccounting('2027-01-01')).toMatchObject({ bills: 1, purchaseVat: 80 });
    expect(await leaveCashAccounting('2027-01-01')).toMatchObject({ bills: 0, purchaseVat: 0 });
    expect((await vat()).box4).toBe(100);
    const s = ledgerStatements(await db.journalEntries.toArray());
    expect(s.shareholdersFunds).toBe(s.netAssets);
  });
});

describe('supplier bills and credit notes', () => {
  it('keep the VAT treatment chosen for the bill', async () => {
    const paid = await supplierPaymentPostings({ reference: 'R-1 [PO: Direct]', invoiceNumber: 'R-1', counterparty: 'Council', netAmount: 300, vatAmount: 0, grossAmount: 300, vatCode: 'outside_scope' }, '2026-12-01', 'cash', false);
    const r = computeVatReturn(paid);
    expect([r.box4, r.box7]).toEqual([0, 0]);
    const exempt = computeVatReturn(postingsForPurchaseInvoice({ date: '2026-12-01', reference: 'x', memo: 'm', net: 300, vat: 0, code: 'exempt' }));
    expect([exempt.box4, exempt.box7]).toEqual([0, 300]);
  });
  it("take the credit note's rate from the customer's invoices, and leave it to the person if they differ", async () => {
    scheme('Standard Accrual');
    const zero = await issueInvoice(draft([[100, 'zero']]), { today: '2026-10-01' });
    expect(creditVatCode({ id: 1 }, [zero])).toBe('zero');
    const std = await issueInvoice(draft([[100, 'standard']]), { today: '2026-10-02' });
    expect(creditVatCode({ id: 1 }, [zero, std])).toBeUndefined();
    expect(creditVatCode({ id: 9 }, [zero, std])).toBeUndefined();
  });
});

describe('the quarters to choose from', () => {
  const at = (...days: string[]) => days.map((entryDate) => ({ entryDate }));
  const ids = (days: string[], today: string) => vatQuarters(at(...days), today).map((q) => q.id);

  it('still has last year’s once it’s January', () => {
    const [now, last] = vatQuarters([], '2027-01-01');
    expect(now).toEqual({ id: '2027-Q1', label: 'January to March 2027', from: '2027-01-01', to: '2027-03-31' });
    expect(last).toEqual({ id: '2026-Q4', label: 'October to December 2026', from: '2026-10-01', to: '2026-12-31' });
    const bill = [{ entryDate: '2026-12-31', debitAccount: '5000 Cost of Sales / Expense', creditAccount: '2100 Trade Creditors', amount: 400, vatCode: 'standard' as VatCode }, { entryDate: '2026-12-31', debitAccount: '2201 VAT on Purchases (Input)', creditAccount: '2100 Trade Creditors', amount: 80, vatCode: 'standard' as VatCode }];
    expect(computeVatReturn(bill, last)).toMatchObject({ box4: 80, box7: 400 });
    expect(computeVatReturn(bill, now)).toMatchObject({ box4: 0, box7: 0 });
  });

  it('starts at the quarter we’re in, and changes on the first of the month', () => {
    expect(ids([], '2026-12-31')).toEqual(['2026-Q4', '2026-Q3', '2026-Q2', '2026-Q1', '2025-Q4']);
    expect(ids([], '2026-03-31')[0]).toBe('2026-Q1');
    expect(ids([], '2026-04-01')[0]).toBe('2026-Q2');
  });

  it('goes back to the oldest entry, whatever way its date is written, but no more than ten years', () => {
    expect(ids(['2026-11-02', '14/02/2025'], '2026-12-31').at(-1)).toBe('2025-Q1');
    expect(ids(['0202-01-01', '', 'soon'], '2026-12-31')).toHaveLength(40);
    expect(ids(['2027-06-01'], '2026-12-31')[0]).toBe('2026-Q4');
  });
});
