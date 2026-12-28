import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { booksWaiting, putInBooks } from '../packages/storage/src/booksWaiting';
import { payOrderByCard } from '../packages/storage/src/cardOrders';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { localDocs } from '../packages/storage/src/localDocs';
import { loadMonthEnd } from '../packages/storage/src/monthEnd';
import { approveSupplierInvoice, recordSupplierInvoice } from '../packages/storage/src/stockStore';
import { computeVatReturn } from '../packages/storage/src/vat';

const kv = new Map<string, string>(), AT = '2026-11-10T09:00:00.000Z';
beforeEach(async () => {
  kv.clear(); localDocs.setItem('biscuit_crm_hmrc_settings', JSON.stringify({ accountingScheme: 'Standard Accrual' }));
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  await Promise.all(db.tables.map((t) => t.clear()));
  await vatNumber('GB123456789');
});
afterEach(() => { vi.unstubAllGlobals(); });
const vatNumber = async (n: string) => { const s = await loadInvoiceSettings(); await saveInvoiceSettings({ ...s, company: { ...s.company, vatNumber: n } }); };
const books = async () => { const b: Record<string, number> = {}; for (const e of await db.journalEntries.toArray()) { b[e.debitAccount.slice(0, 4)] = (b[e.debitAccount.slice(0, 4)] || 0) + e.amount; b[e.creditAccount.slice(0, 4)] = (b[e.creditAccount.slice(0, 4)] || 0) - e.amount; } return b; };
const bills = () => db.table('financialTransactions').toArray();
const order = (unitCost = 10) => db.table('purchaseOrders').put({ id: 'p1', poNumber: 'PO-1', vendorName: 'Timber Co', amount: 100, status: 'Received', lines: [{ sku: 'A', name: 'Oak', quantity: 10, unitCost, receivedQty: 10 }] } as any);
const invoice = async (vat: number, unitCost = 10) => { await recordSupplierInvoice('p1', { number: 'S-9', date: '2026-11-14', lines: [{ sku: 'A', name: 'Oak', quantity: 10, unitCost }], vat }); return approveSupplierInvoice('p1', 'Ann', 'Agreed', 'invoice'); };
const pay = () => payOrderByCard({ poNumber: 'PO-1', vendorName: 'Timber Co', net: 100, vat: 20 }, AT);

describe('an order paid by card', () => {
  it('is in the books as it’s paid, with its VAT, and waits to be ticked off', async () => {
    await pay();
    expect(await books()).toEqual({ 5000: 100, 2201: 20, 1200: -120 });
    expect((await db.journalEntries.toArray()).every((e) => !e.reconciled)).toBe(true);
    expect(computeVatReturn(await db.journalEntries.toArray())).toMatchObject({ box4: 20, box7: 100, warnings: [] });
    expect((await booksWaiting())!.waiting).toEqual([]);
    const m = (await loadMonthEnd('2026-11-01', '2026-11-30'))!;
    expect([m.creditors.difference, m.findings.filter((f) => !f.ok)]).toEqual([0, []]);
  });
  it('claims no VAT back for a business that isn’t registered', async () => { await vatNumber(''); await pay(); expect(await books()).toEqual({ 5000: 120, 1200: -120 }); });
  it('saves neither half if one can’t be', async () => {
    const spy = vi.spyOn(db.journalEntries, 'bulkAdd').mockRejectedValueOnce(new Error('full')); await expect(pay()).rejects.toThrow('full'); spy.mockRestore();
    expect(await bills()).toEqual([]);
  });
  it('isn’t billed again when the invoice comes', async () => {
    await order(); await pay(); const was = await books();
    expect(await invoice(20)).toContain('nothing left to pay');
    expect(await bills()).toHaveLength(1); expect(await books()).toEqual(was);
    expect(((await db.table('purchaseOrders').get('p1')) as any).supplierInvoice.approvedBy).toBe('Ann');
  });
  it('leaves only the rest to pay if the invoice is for more', async () => {
    await order(); await pay();
    expect(await invoice(24, 12)).toContain('£24.00 is waiting');
    expect((await bills()).filter((b: any) => b.status === 'Pending')).toMatchObject([{ grossAmount: 24, vatAmount: 4, netAmount: 20 }]);
    expect(await books()).toEqual({ 5000: 120, 2201: 24, 1200: -120, 2100: -24 });
  });
  it('says so, and adds nothing, if the invoice is for less or its VAT is different', async () => {
    await order(); await pay(); const was = await books();
    expect(await invoice(0, 12)).toMatch(/£120\.00, with £20\.00 of it VAT[^]*£120\.00, with £0\.00 VAT/);
    expect(await bills()).toHaveLength(1); expect(await books()).toEqual(was);
  });
  it('an order that wasn’t paid by card still goes to Finance', async () => { await order(); expect(await invoice(20)).toBeUndefined(); expect(await bills()).toMatchObject([{ status: 'Pending', grossAmount: 120 }]); });
});

describe('card orders from before this was fixed', () => {
  const old = () => db.table('financialTransactions').put({ id: 'TX-1', type: 'outgoing', category: 'Supplier Payable', reference: 'PO-1 (Corporate Card Upfront)', counterparty: 'Timber Co', grossAmount: 120, vatAmount: 20, netAmount: 100, status: 'Settled', paymentMethod: 'Corporate Card', timestamp: AT });
  it('are offered, and go in once', async () => {
    await old(); const { waiting } = (await booksWaiting())!;
    expect(waiting).toMatchObject([{ kind: 'card', what: 'PO-1, Timber Co: paid by card', date: '2026-11-10', amount: 120 }]);
    expect(await putInBooks([waiting[0].key])).toBe(1); expect(await books()).toEqual({ 5000: 100, 2201: 20, 1200: -120 });
    expect(await putInBooks([waiting[0].key])).toBe(0); expect((await booksWaiting())!.waiting).toEqual([]);
  });
  it('aren’t, if the same amount left the bank around then', async () => {
    await old();
    const from = (day: string, amounts: number[]) => db.journalEntries.bulkAdd(amounts.map((amount, line) => ({ entryDate: day, reference: 'BANK-1', memo: 'CARD', debitAccount: '5000 Cost', creditAccount: '1200 Bank', amount, reconciled: true, createdAt: 'x', posting: day, line, source: `bank:${day}` })) as any);
    await from('2026-12-20', [120]); expect((await booksWaiting())!.waiting).toHaveLength(1);
    await from('2026-11-12', [100, 20]); expect((await booksWaiting())!.waiting).toEqual([]);
  });
});
