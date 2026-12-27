import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { dueState, logWork, nextService, saveEquipment } from '../packages/storage/src/equipment';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { jobPrice, nextVisit } from '../packages/storage/src/jobs';
import { bookJob, bookQuote, cancelJob, draftFromJob, finishJob, reopenJob } from '../packages/storage/src/jobStore';
import { decideCheck, supplierQuality } from '../packages/storage/src/qualityChecks';
import { convertToInvoice, convertToOrder } from '../packages/storage/src/quoteStore';
import { Quote, quoteTotals } from '../packages/storage/src/quoting';
import { threeWayMatch } from '../packages/storage/src/stock';
import { countStock, receiveGoods, reserveForOrder } from '../packages/storage/src/stockStore';

const cafe = { id: 5, name: 'Cafe', email: 'c@example.com', stage: 'Lead' } as any;
const booking = { contactId: 5, customerName: 'Cafe', title: 'Boiler service', address: '1 Example Road', date: '2026-12-01', startTime: '09:00', plannedMinutes: 60, employeeId: 1, employeeName: 'Jo', pricing: 'fixed' as const, fixedPrice: 80 };
const finish = { minutes: 60, materials: [], finishedOn: '2026-12-01', by: 'Jo' };
const stock = async (sku: string) => { const i = (await db.inventory.where('sku').equals(sku).first())!; return [i.onHand, i.reserved, i.availableToSell]; };

beforeEach(async () => {
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  for (const t of db.tables) await t.clear();
  await db.contacts.add({ ...cafe });
});

describe('quote to job', () => {
  const quote = (p: Partial<Quote> = {}): Quote => ({ id: 'q1', number: 'Q-0001', version: 2, contactId: 5, customerName: 'Cafe', customerEmail: '', validUntil: '2020-01-01', depositPct: 25, orderType: 'upfront' as any, status: 'accepted', createdBy: 'Jo', createdAt: '', updatedAt: '',
    lines: [{ description: 'Fitting', quantity: 1, unitPrice: 200, discountPct: 0, vatCode: 'standard' }, { description: 'Bracket', sku: 'BR', quantity: 250, unitPrice: 0.35, discountPct: 10, vatCode: 'zero', unitCost: 0.1 }], ...p });
  it('bills exactly what was agreed, once, whatever the job took', async () => {
    const q = quote();
    await db.quotes.put(q);
    await db.inventory.add({ sku: 'BR', name: 'Bracket', category: '', binLocation: '', onHand: 300, reserved: 0, availableToSell: 300, status: 'Healthy', updatedAt: '' });
    const j = await bookQuote('q1', booking);
    expect([jobPrice(j), j.materials.map((m) => [m.sku, m.quantity, m.unitPrice]), j.quote!.label]).toEqual([quoteTotals(q).net, [['BR', 250, 0]], 'Q-0001 v2']);
    expect((await db.quotes.get('q1'))!).toMatchObject({ status: 'converted', convertedTo: { kind: 'job', ref: j.number } });
    expect((await db.contacts.get(5))!.stage).toBe('Sales');
    await expect(bookQuote('q1', booking)).rejects.toThrow(/accepted/);
    await expect(convertToInvoice('q1')).rejects.toThrow();
    await expect(convertToOrder('q1', 'Jo')).rejects.toThrow();
    await expect(bookJob({ ...booking, pricing: 'fixed' }, j.id)).rejects.toThrow(/quote/); // can't be repriced
    await finishJob(j.id, { ...finish, minutes: 999, materials: j.materials });
    expect((await stock('BR'))[0]).toBe(50);
    const inv = await draftFromJob(j.id, cafe, { termsDays: 30, vatCode: 'outside_scope' });
    expect([invoiceTotals(inv).net, invoiceTotals(inv).vat, invoiceTotals(inv).gross]).toEqual([quoteTotals(q).net, quoteTotals(q).vat, quoteTotals(q).total]);
    expect(inv.notes).toBe('From quote Q-0001 v2. Deposit agreed: 25%.');
  });
  it('leaves the quote alone if the booking is wrong', async () => {
    await db.quotes.put(quote());
    await expect(bookQuote('q1', { ...booking, address: '' })).rejects.toThrow(/address/);
    await expect(bookQuote('q1', { ...booking, contactId: 6 })).rejects.toThrow(/different/);
    await expect(bookQuote('q1', { ...booking, repeat: { every: 1, unit: 'month' } })).rejects.toThrow(/repeat/);
    expect((await db.quotes.get('q1'))!.status).toBe('accepted');
    expect(await db.jobs.count()).toBe(0);
    await db.quotes.update('q1', { status: 'sent', validUntil: '2999-01-01' });
    await expect(bookQuote('q1', booking)).rejects.toThrow(/accepted/);
  });
});

describe('repeat visits', () => {
  const monthly = { ...booking, date: '2026-01-31', repeat: { every: 1, unit: 'month' as const } };
  it('books the next when one is finished, once, keeping to the first date', async () => {
    const j = await bookJob(monthly);
    const { next } = await finishJob(j.id, { ...finish, finishedOn: '2026-02-02' });
    expect([next!.date, next!.status, next!.fixedPrice, next!.repeat!.n]).toEqual(['2026-02-28', 'booked', 80, 1]);
    await reopenJob(j.id);
    expect((await finishJob(j.id, finish)).next).toBeUndefined();
    const third = await cancelJob(next!.id);
    expect(third!.date).toBe('2026-03-31');
    expect(await cancelJob(third!.id, true)).toBeNull();
    expect(await db.jobs.count()).toBe(3);
  });
  it('skips visits that have passed, and stops at the end', async () => {
    const r = { id: 'r', start: '2026-01-01', n: 0, every: 1, unit: 'week' as const };
    expect(nextVisit({ repeat: r, date: '2026-01-01' }, '2026-01-20')).toMatchObject({ date: '2026-01-22', repeat: { n: 3 } });
    expect(nextVisit({ repeat: r, date: '2026-01-09' }, '2026-01-02')).toMatchObject({ date: '2026-01-15' }); // moved a day past the next one
    expect(nextVisit({ repeat: { ...r, end: '2026-01-07' }, date: '2026-01-01' }, '2026-01-01')).toBeNull();
    expect(nextVisit({ date: '2026-01-01' }, '2026-01-01')).toBeNull();
  });
  it('keeps the run when a visit moves, and starts again when the pattern changes', async () => {
    const j = await bookJob(monthly);
    const moved = await bookJob({ ...monthly, date: '2026-02-03' }, j.id);
    expect([moved.repeat!.id, moved.repeat!.start]).toEqual([j.repeat!.id, '2026-01-31']);
    const changed = await bookJob({ ...monthly, date: '2026-02-03', repeat: { every: 2, unit: 'week' } }, j.id);
    expect([changed.repeat!.id === j.repeat!.id, changed.repeat!.start]).toEqual([false, '2026-02-03']);
    expect((await bookJob({ ...monthly, repeat: undefined }, j.id)).repeat).toBeUndefined();
    await expect(bookJob({ ...monthly, repeat: { every: 0, unit: 'week' } })).rejects.toThrow(/how often/);
  });
});

describe('equipment', () => {
  const boiler = { name: 'Boiler', contactId: 5, customerName: 'Cafe', everyMonths: 12, firstDue: '2026-11-01' };
  it('is due so long after its last service, and a repair doesn’t count', async () => {
    const e = await saveEquipment(boiler);
    const next = async () => nextService(e, await db.equipmentLog.toArray());
    expect([await next(), dueState('2026-11-01', '2026-12-01'), dueState('2026-12-31', '2026-12-01'), dueState('2027-01-01', '2026-12-01'), dueState(null, '2026-12-01')]).toEqual(['2026-11-01', 'overdue', 'soon', 'later', 'none']);
    await logWork({ equipmentId: e.id, on: '2026-11-20', kind: 'repair', note: 'Valve' }, '2026-12-01');
    expect(await next()).toBe('2026-11-01');
    const j = await bookJob({ ...booking, equipmentId: e.id, equipmentWork: 'service' });
    await finishJob(j.id, finish);
    expect(await next()).toBe('2027-12-01');
    await reopenJob(j.id);
    expect(await next()).toBe('2026-11-01');
    expect(nextService({ ...e, retired: true }, [])).toBeNull();
  });
  it('checks what’s typed', async () => {
    await expect(saveEquipment({ ...boiler, name: '' })).rejects.toThrow(/what it is/);
    await expect(saveEquipment({ ...boiler, everyMonths: 1.5 })).rejects.toThrow(/months/);
    await expect(saveEquipment({ ...boiler, firstDue: undefined })).rejects.toThrow(/first service/);
    await expect(logWork({ equipmentId: 'x', on: '2027-01-01', kind: 'service', note: 'x' }, '2026-12-01')).rejects.toThrow(/future/);
  });
});

describe('checking deliveries', () => {
  const lines = [{ sku: 'OAK', name: 'Oak', quantity: 10, unitCost: 5, receivedQty: 0 }];
  const waiting = async () => (await db.qualityChecks.toArray()).find((c) => c.status === 'waiting')!;
  beforeEach(async () => {
    await db.table('purchaseOrders').put({ id: 'p', poNumber: 'PO-1', vendorName: 'Timber Co', status: 'Sent', lines });
    await db.inventory.add({ sku: 'OAK', name: 'Oak', category: '', binLocation: '', onHand: 0, reserved: 0, availableToSell: 0, status: 'Critical', updatedAt: '' });
    // An order waiting for 4.
    const plan = await reserveForOrder('ORD-1', [{ id: 'l', sku: 'OAK', name: 'Oak', quantity: 4 }]);
    await db.table('dispatchOrders').put({ id: 'o', orderNumber: 'ORD-1', status: 'Ready for Picking', recordedAt: '1', items: plan.lines });
  });
  const reservedForOrder = async () => (await db.table('dispatchOrders').get('o') as any).items[0].reservedQty;

  it('holds what arrived, then frees it to the orders waiting', async () => {
    await receiveGoods('p', [{ index: 0, qty: 10, check: true }], {});
    expect([await stock('OAK'), await reservedForOrder()]).toEqual([[10, 10, 0], 0]);
    const c = await waiting();
    expect(await decideCheck(c.id, { failed: 0 })).toBeNull();
    expect([await stock('OAK'), await reservedForOrder()]).toEqual([[10, 4, 6], 4]);
    await expect(decideCheck(c.id, { failed: 0 })).rejects.toThrow(/already/);
  });
  it('sends failures back: off stock, off the order, and not paid for', async () => {
    await receiveGoods('p', [{ index: 0, qty: 10, check: true }], {});
    const c = await waiting();
    await expect(decideCheck(c.id, { failed: 11, reason: 'x', outcome: 'return' })).rejects.toThrow(/0 to 10/);
    await expect(decideCheck(c.id, { failed: 3, outcome: 'return' })).rejects.toThrow(/wrong/);
    await decideCheck(c.id, { failed: 3, reason: 'Warped', outcome: 'return' });
    expect([await stock('OAK'), await reservedForOrder()]).toEqual([[7, 4, 3], 4]);
    const po: any = await db.table('purchaseOrders').get('p');
    expect([po.status, po.lines[0].receivedQty]).toEqual(['Part received', 7]);
    expect(threeWayMatch(po, { number: '1', lines: [{ sku: 'OAK', name: 'Oak', quantity: 10, unitCost: 5 }] }).ok).toBe(false);
    await receiveGoods('p', [{ index: 0, qty: 3 }], {});
    expect(((await db.table('purchaseOrders').get('p')) as any).status).toBe('Received');
    expect(supplierQuality(await db.qualityChecks.toArray())).toEqual([{ vendor: 'Timber Co', checked: 10, failed: 3 }]);
  });
  it('writes off without touching the order, and says so if it’s already approved for payment', async () => {
    await receiveGoods('p', [{ index: 0, qty: 5, check: true }], {});
    await decideCheck((await waiting()).id, { failed: 5, reason: 'Dropped', outcome: 'scrap' });
    expect([await stock('OAK'), ((await db.table('purchaseOrders').get('p')) as any).lines[0].receivedQty]).toEqual([[0, 0, 0], 5]);
    await receiveGoods('p', [{ index: 0, qty: 5, check: true }], {});
    const po: any = await db.table('purchaseOrders').get('p');
    await db.table('purchaseOrders').put({ ...po, supplierInvoice: { number: 'S9', approvedAt: 'x' } });
    expect(await decideCheck((await waiting()).id, { failed: 1, reason: 'Split', outcome: 'return' })).toMatch(/S9.*credit note for 1 × Oak/);
    expect(((await db.table('purchaseOrders').get('p')) as any).lines[0].receivedQty).toBe(10);
  });
  it('a count can’t release held stock', async () => {
    await receiveGoods('p', [{ index: 0, qty: 10, check: true }], {});
    await expect(countStock('OAK', 8, 'Stock count')).rejects.toThrow(/reserved/);
  });
});
