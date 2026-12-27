import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { startingVat, stockVat, invoiceTotals } from '../packages/storage/src/invoicing';
import { orderProblem, orderTotals, raiseOrder } from '../packages/storage/src/orderStore';
import { convertToOrder, invoiceOrder } from '../packages/storage/src/quoteStore';
import { giveLoyaltyReward } from '../packages/storage/src/loyaltyStore';
import { loadStructure, saveStructure } from '../packages/storage/src/approvals';
import { newDraft } from '../packages/storage/src/invoicing';

const line = (o = {}) => ({ name: 'Saw', quantity: 2, unitPrice: 20, vatCode: 'standard' as const, ...o });
const goods = (o = {}) => ({ id: 'line-1', sku: 'SAW', name: 'Saw', quantity: 2, ...o });
const order = (o = {}) => ({ contactId: 5, customer: 'Cafe', paymentRoute: 'Invoice Terms', lines: [line()], goods: [goods()], ...o });
const orders = () => db.table('dispatchOrders').toArray();
const saw = async () => (await db.inventory.toArray())[0];
const vatNumber = async (n?: string) => { const s = await loadInvoiceSettings(); await saveInvoiceSettings({ ...s, company: { ...s.company, name: 'Us', vatNumber: n } } as any); };

beforeEach(async () => {
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  for (const t of db.tables) await t.clear();
  await db.contacts.add({ id: 5, name: 'Cafe', email: 'c@x.test', stage: 'Lead', accountNumber: 'A5', shippingAddress: '1 Road' } as any);
  await db.inventory.add({ sku: 'SAW', name: 'Saw', category: 'T', binLocation: '', onHand: 3, reserved: 0, availableToSell: 3, status: 'Healthy', unitPrice: 20, updatedAt: '' } as any);
});

describe('raising an order', () => {
  it('reserves stock and saves the order together', async () => {
    const r = await raiseOrder(order({ goods: [goods({ quantity: 5 })] }), 'Jo');
    expect(r.shortfalls).toEqual([expect.objectContaining({ name: 'Saw', short: 2 })]);
    expect((await saw()).reserved).toBe(3);
    expect(await orders()).toEqual([expect.objectContaining({ id: r.id, orderNumber: r.orderNumber, destination: '1 Road', lineValues: [line()] })]);
  });
  it('leaves no stock reserved if the order can’t be saved', async () => {
    const put = vi.spyOn(db.table('dispatchOrders') as any, 'put').mockRejectedValue(new Error('full'));
    await expect(raiseOrder(order(), 'Jo')).rejects.toThrow('full');
    put.mockRestore();
    expect([(await saw()).reserved, await db.stockMovements.count(), (await orders()).length]).toEqual([0, 0, 0]);
  });
  it('gives each order its own ID, even at the same moment', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    await raiseOrder(order(), 'Jo'); await raiseOrder(order(), 'Sam');
    vi.restoreAllMocks();
    expect((await orders()).length).toBe(2);
  });
  it('checks credit on what they’ll really be charged', async () => {
    await db.contacts.update(5, { creditLimit: 45 } as any);
    await expect(raiseOrder(order(), 'Jo')).rejects.toThrow('credit hold');
    expect((await saw()).reserved).toBe(0);
    await raiseOrder(order({ lines: [line({ vatCode: 'zero' })] }), 'Jo');
    await raiseOrder(order({ paymentRoute: 'Immediate Card' }), 'Jo');
    expect((await orders()).length).toBe(2);
  });
  it('refuses nonsense', () => {
    const bad = (o: any) => orderProblem({ lines: [line(o)], goods: [goods()] });
    expect([bad({ quantity: 0 }), bad({ quantity: NaN }), bad({ unitPrice: -1 }), bad({ unitPrice: NaN }), bad({ name: ' ' }), orderProblem({ lines: [], goods: [] })].every(Boolean)).toBe(true);
    expect(bad({})).toBeNull();
  });
  it('adds VAT rate by rate, as the invoice will', () => {
    const lines = [line({ quantity: 1, unitPrice: 0.33 }), line({ quantity: 1, unitPrice: 0.34 }), line({ quantity: 1, unitPrice: 10, vatCode: 'zero' })];
    expect(orderTotals(lines)).toEqual({ net: 10.67, total: 10.8 });
    expect(invoiceTotals(newDraft({ customerName: 'x', customerEmail: '', lines: lines.map((l) => ({ description: l.name, ...l })) } as any)).gross).toBe(10.8);
  });
});

describe('VAT on what’s sold', () => {
  it('uses the item’s own rate, but only for a business that charges VAT', () => {
    expect(stockVat({ vatCode: 'zero' }, { vatNumber: 'GB1' })).toBe('zero');
    expect(stockVat({}, { vatNumber: 'GB1' })).toBe('standard');
    expect(stockVat({ vatCode: 'standard' }, { vatNumber: '' })).toBe('outside_scope');
    expect(startingVat({ vatNumber: ' ' })).toBe('outside_scope');
  });
  it('doesn’t add VAT to an old order with no rate, for a business that isn’t registered', async () => {
    const old = (id: string) => db.table('dispatchOrders').add({ id, orderNumber: id, customer: 'Cafe', contactId: 5, status: 'Dispatched', paymentRoute: 'Invoice Terms', items: [], lineValues: [{ name: 'Saw', quantity: 1, unitPrice: 20 }] });
    await old('o1'); await vatNumber(undefined);
    expect((await invoiceOrder('o1')).lines[0].vatCode).toBe('outside_scope');
    await old('o2'); await vatNumber('GB123456789');
    expect((await invoiceOrder('o2')).lines[0].vatCode).toBe('standard');
  });
});

it('makes one order from a quote, however many times it’s pressed', async () => {
  await db.quotes.put({ id: 'q', number: 'Q-1', version: 1, contactId: 5, customerName: 'Cafe', customerEmail: '', lines: [{ description: 'Saw', sku: 'SAW', quantity: 1, unitPrice: 20, discountPct: 0, vatCode: 'standard' }], validUntil: '2999-01-01', depositPct: 0, orderType: 'on_account', status: 'accepted', createdBy: 'J', createdAt: '', updatedAt: '' } as any);
  const both = await Promise.allSettled([convertToOrder('q', 'Jo'), convertToOrder('q', 'Jo')]);
  expect(both.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect([(await orders()).length, (await saw()).reserved, (await db.quotes.get('q'))!.convertedTo]).toEqual([1, 1, { kind: 'order', ref: (await orders())[0].orderNumber }]);
});

it('rewards two customers who were given the same account number', async () => {
  await db.contacts.add({ id: 6, name: 'Bar', email: '', stage: 'Lead', accountNumber: 'A5' } as any);
  for (const contactId of [5, 6]) await db.invoices.put({ ...newDraft({ customerName: 'x', customerEmail: '', contactId, lines: [{ description: 'x', quantity: 1, unitPrice: 600, vatCode: 'standard' }] }), id: `i${contactId}`, number: `i${contactId}`, status: 'paid', issueDate: '2026-06-01', payments: [{ id: 'p', date: '2026-06-02', amount: 720, amountGBP: 720, method: 'Bank transfer' }] } as any);
  await saveStructure({ ...(await loadStructure()), loyalty: { spend: 500, off: 10, days: 90, since: '2026-01-01' } });
  const a = await giveLoyaltyReward(5, 'R', '2026-12-27'), b = await giveLoyaltyReward(6, 'R', '2026-12-27');
  expect(a.id).not.toBe(b.id);
});
