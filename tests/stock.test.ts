import { describe, it, expect, beforeEach } from 'vitest';
import { allocateBackorders, available, canPay, needsReorder, packProblems, planReservation, poLines, poReceiptStatus, receive, stockStatus, suggestedOrderQty, threeWayMatch } from '../packages/storage/src/stock';
import { db } from '../packages/storage/src/db';
import { localDocs } from '../packages/storage/src/localDocs';
import { approveSupplierInvoice, cancelOrder, countStock, dispatchOrder, findItem, migrateLegacyStock, moveStock, receiveGoods, recordSupplierInvoice, reserveForOrder } from '../packages/storage/src/stockStore';

// localStorage for localDocs in Node
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };

describe('rules', () => {
  it('statuses and reorder', () => {
    expect(available({ onHand: 10, reserved: 4 })).toBe(6);
    expect(stockStatus({ sku: 'A', name: 'A', onHand: 5, reserved: 5 })).toBe('Critical');
    expect(stockStatus({ sku: 'A', name: 'A', onHand: 8, reserved: 2, reorderPoint: 6 })).toBe('Low Stock');
    expect(needsReorder({ sku: 'A', name: 'A', onHand: 8, reserved: 2, reorderPoint: 6 })).toBe(true);
    expect(suggestedOrderQty({ sku: 'A', name: 'A', onHand: 8, reserved: 2, reorderPoint: 6 })).toBe(6);
    expect(suggestedOrderQty({ sku: 'A', name: 'A', onHand: 0, reserved: 0, reorderPoint: 6, reorderQty: 50 })).toBe(50);
  });
  it('reserves what is available and back-orders the rest', () => {
    const plan = planReservation([{ id: '1', sku: 'a', name: 'Apple', quantity: 7 }, { id: '2', sku: 'A', name: 'Apple again', quantity: 5 }, { id: '3', name: 'Fitting service', quantity: 1 }], [{ sku: 'A', name: 'Apple', onHand: 10, reserved: 0 }]);
    expect(plan.lines.map(l => [l.reservedQty, l.status])).toEqual([[7, 'Reserved'], [3, 'Backordered'], [0, 'Reserved']]);
    expect(plan.shortfalls).toEqual([{ name: 'Apple again', sku: 'A', short: 2 }]);
    expect(packProblems(plan.lines)[0]).toContain('not picked');
    expect(packProblems(plan.lines)[1]).toContain('back order');
  });
  it('fills oldest back orders first', () => {
    const orders = [
      { id: 'new', recordedAt: '2026-12-10', status: 'Ready for Picking', items: [{ id: 'l', sku: 'A', name: 'A', quantity: 5, reservedQty: 0, status: 'Backordered' as const }] },
      { id: 'old', recordedAt: '2026-12-01', status: 'Ready for Picking', items: [{ id: 'l', sku: 'A', name: 'A', quantity: 3, reservedQty: 1, status: 'Backordered' as const }] },
      { id: 'gone', recordedAt: '2026-11-01', status: 'Cancelled', items: [{ id: 'l', sku: 'A', name: 'A', quantity: 9, reservedQty: 0, status: 'Backordered' as const }] },
    ];
    expect(allocateBackorders(orders, 'a', 4)).toEqual([{ orderId: 'old', lineId: 'l', qty: 2 }, { orderId: 'new', lineId: 'l', qty: 2 }]);
  });
  it('purchase order lines and receipts, reading older orders too', () => {
    expect(poLines({ id: 'x', poNumber: 'P', vendorName: 'V', status: 'Received', item: 'Bolts', quantity: 10, unitPrice: 2 })).toEqual([{ sku: undefined, name: 'Bolts', quantity: 10, unitCost: 2, receivedQty: 10 }]);
    const r = receive([{ name: 'Bolts', quantity: 10, unitCost: 2, receivedQty: 0 }], [{ index: 0, qty: 4 }]);
    expect(poReceiptStatus(r.lines)).toBe('Part received');
    const over = receive(r.lines, [{ index: 0, qty: 8 }]);
    expect(over.warnings[0]).toContain('2 more than ordered');
  });
  it('three-way match catches quantity and price problems', () => {
    const po = { id: 'p', poNumber: 'PO-1', vendorName: 'V', status: 'Part received', lines: [{ sku: 'B', name: 'Bolts', quantity: 10, unitCost: 2, receivedQty: 6 }] };
    expect(threeWayMatch(po, { number: 'S1', lines: [{ sku: 'b', name: 'Bolts', quantity: 6, unitCost: 2.03 }] }).ok).toBe(true);
    const bad = threeWayMatch(po, { number: 'S1', lines: [{ sku: 'B', name: 'Bolts', quantity: 8, unitCost: 2.2 }, { name: 'Nuts', quantity: 1, unitCost: 1 }] });
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(' ')).toMatch(/only 6 arrived/);
    expect(bad.problems.join(' ')).toMatch(/10\.0% above/);
    expect(bad.problems.join(' ')).toMatch(/Nuts: Not on the purchase order/);
    expect(canPay({ number: 'x', date: '', lines: [], vat: 0, match: bad, approvedAt: 'now' })).toBe(false);
    expect(canPay({ number: 'x', date: '', lines: [], vat: 0, match: bad, approvedAt: 'now', overrideNote: 'Agreed by phone' })).toBe(true);
  });
});

describe('engine (IndexedDB)', () => {
  beforeEach(async () => {
    await Promise.all([db.inventory.clear(), db.stockMovements.clear(), db.table('dispatchOrders').clear(), db.table('purchaseOrders').clear(), db.journalEntries.clear(), db.table('financialTransactions').clear()]);
    store.clear();
  });

  it('runs the whole lifecycle with counts and history in step', async () => {
    await moveStock({ sku: 'wid-1', name: 'Widget', type: 'opening', onHandDelta: 5, reservedDelta: 0 });
    // Order 8: 5 reserved, 3 back-ordered
    const plan = await reserveForOrder('ORD-1', [{ id: 'l1', sku: 'WID-1', name: 'Widget', quantity: 8 }]);
    expect(plan.shortfalls[0].short).toBe(3);
    await db.table('dispatchOrders').put({ id: 'o1', orderNumber: 'ORD-1', status: 'Ready for Picking', recordedAt: '2026-12-01', items: plan.lines });
    let w = await findItem('WID-1');
    expect([w!.onHand, w!.reserved, w!.availableToSell]).toEqual([5, 5, 0]);

    // PO for 10 arrives in two deliveries; the back order fills first
    await db.table('purchaseOrders').put({ id: 'p1', poNumber: 'PO-1', vendorName: 'Acme', status: 'Approved', lines: [{ sku: 'WID-1', name: 'Widget', quantity: 10, unitCost: 2, receivedQty: 0 }] });
    expect((await receiveGoods('p1', [{ index: 0, qty: 4 }], { deliveryNote: 'DN1' })).status).toBe('Part received');
    const o = await db.table('dispatchOrders').get('o1');
    expect(o.items[0]).toMatchObject({ reservedQty: 8, status: 'Reserved' });
    w = await findItem('WID-1');
    expect([w!.onHand, w!.reserved, w!.unitCost, w!.preferredVendor]).toEqual([9, 8, 2, 'Acme']);

    // Pick, pack, dispatch
    await db.table('dispatchOrders').put({ ...o, items: o.items.map((i: any) => ({ ...i, status: 'Picked' })), status: 'Packaged' });
    await dispatchOrder('o1');
    w = await findItem('WID-1');
    expect([w!.onHand, w!.reserved]).toEqual([1, 0]);

    // Count finds one missing
    await countStock('WID-1', 0, 'Damaged');
    w = await findItem('WID-1');
    expect(w!.onHand).toBe(0);
    const moves = await db.stockMovements.where('sku').equals('WID-1').sortBy('at');
    expect(moves.map(m => m.type)).toEqual(['opening', 'reserve', 'goods_in', 'reserve', 'dispatch', 'adjust']);
    expect(moves.reduce((a, m) => a + m.onHandDelta, 0)).toBe(0);

    // Supplier invoices for 6 but only 4 arrived: held until approved with a reason
    const m = await recordSupplierInvoice('p1', { number: 'S-77', date: '2026-12-20', lines: [{ sku: 'WID-1', name: 'Widget', quantity: 6, unitCost: 2 }], vat: 2.4 });
    expect(m.ok).toBe(false);
    await expect(approveSupplierInvoice('p1', 'Alex', undefined, 'invoice')).rejects.toThrow('doesn’t match');
    await recordSupplierInvoice('p1', { number: 'S-77', date: '2026-12-20', lines: [{ sku: 'WID-1', name: 'Widget', quantity: 4, unitCost: 2 }], vat: 1.6 });
    await approveSupplierInvoice('p1', 'Alex', undefined, 'invoice');
    const tx = await db.table('financialTransactions').toArray();
    expect(tx[0]).toMatchObject({ category: 'Supplier Payable', grossAmount: 9.6, status: 'Pending' });
    expect((await db.journalEntries.toArray()).reduce((a, e) => a + e.amount, 0)).toBe(9.6);
  });

  it('cancelling releases reservations; dispatch never goes negative', async () => {
    await moveStock({ sku: 'G', name: 'Gadget', type: 'opening', onHandDelta: 3, reservedDelta: 0 });
    const plan = await reserveForOrder('ORD-2', [{ id: 'l', sku: 'G', name: 'Gadget', quantity: 2 }]);
    await db.table('dispatchOrders').put({ id: 'o2', orderNumber: 'ORD-2', status: 'Ready for Picking', items: plan.lines });
    await cancelOrder('o2');
    expect((await findItem('G'))!.reserved).toBe(0);
    await expect(moveStock({ sku: 'G', type: 'dispatch', onHandDelta: -5, reservedDelta: 0 })).rejects.toThrow('Not enough');
    await expect(countStock('G', 1, 'x').then(() => moveStock({ sku: 'G', type: 'reserve', onHandDelta: 0, reservedDelta: 1 })).then(() => countStock('G', 0, 'x'))).rejects.toThrow('reserved');
  });

  it('moves the old stock list across once, without the old demo rows', async () => {
    localDocs.setItem('biscuit_crm_inventory', JSON.stringify([{ id: 'x', sku: 'old-1', item: 'Old thing', onHand: 4, reserved: 1, location: 'Bay 9', reorderLevel: 2 }]));
    expect(await migrateLegacyStock()).toBe(1);
    expect(await findItem('OLD-1')).toMatchObject({ name: 'Old thing', onHand: 4, reserved: 1, binLocation: 'Bay 9', reorderPoint: 2 });
    expect(await migrateLegacyStock()).toBe(0);
  });
});
