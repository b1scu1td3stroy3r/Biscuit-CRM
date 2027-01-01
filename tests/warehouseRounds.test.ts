import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { invoiceTotals, newDraft } from '../packages/storage/src/invoicing';
import { currentVatBasis, issueInvoice, payInvoice } from '../packages/storage/src/invoiceStore';
import { raiseCreditNote } from '../packages/storage/src/creditNotes';
import { db } from '../packages/storage/src/db';
import { bookBack, canComeBack, checkBack, notBack, waitingForCredit } from '../packages/storage/src/goodsBack';
import type { StockMovement } from '../packages/storage/src/stock';
import { dispatchOrder, findItem } from '../packages/storage/src/stockStore';
import { heldAt, holdings, loose, movesOf, StockPlace, suggest } from '../packages/storage/src/warehouse';
import { cancelledSince, finishedLines, leadDays, perDay, planRound, runningOut, saveCount, saveRound, setPickShelf, stockMark, topUps, whatToCount, whereToPut } from '../packages/storage/src/warehouseRounds';

const T = '2026-12-30', place = (id: string, name: string, site = 'Main'): StockPlace => ({ id, site, name, barcode: id, updatedAt: 'x' });
const places = [place('a10', 'A10'), place('a2', 'A2'), place('b1', 'B1')];
let n = 0;
const mv = (o: Partial<StockMovement>): StockMovement => ({ id: `m${n++}`, sku: 'MUG', type: 'goods_in', onHandDelta: 0, reservedDelta: 0, at: '2026-12-01T10:00:00Z', ...o });
const inn = (qty: number, at?: string, o: Partial<StockMovement> = {}) => mv({ onHandDelta: qty, ...(at ? { parts: [{ place: at, qty }] } : {}), ...o });
const item = (o: any = {}) => ({ id: 1, sku: 'MUG', name: 'Mug', category: 'x', binLocation: '', onHand: 10, reserved: 0, availableToSell: 10, status: 'Healthy', updatedAt: 'x', ...o });
const line = (id: string, quantity: number, o: any = {}) => ({ id, sku: 'MUG', name: 'Mug', quantity, reservedQty: quantity, status: 'Reserved', ...o });
const order = (id: string, items: any[], o: any = {}) => ({ id, orderNumber: id.toUpperCase(), customer: `C-${id}`, contactId: 1, status: 'Ready for Picking', recordedAt: `2026-12-0${id.slice(-1)}`, items, ...o });
const orders = () => db.table('dispatchOrders');
const own = async () => movesOf((await findItem('MUG'))!, await db.stockMovements.toArray());

beforeEach(async () => { await Promise.all(['inventory', 'stockMovements', 'dispatchOrders', 'goodsBack', 'creditNotes', 'financialTransactions', 'journalEntries', 'invoices', 'contacts', 'stockPlaces'].map((t) => db.table(t).clear())); });

describe('what to count', () => {
  it('puts what can’t be right first, then never counted, then the longest ago', () => {
    const items = [item({ sku: 'OLD', name: 'Old', id: 1 }), item({ sku: 'NEW', name: 'New', id: 2 }), item({ sku: 'BAD', name: 'Bad', id: 3, onHand: 1 }), item({ sku: 'FINE', name: 'Fine', id: 4 }), item({ sku: 'NONE', name: 'None', id: 5, onHand: 0 })];
    const count = (sku: string, at: string, note = 'Stock count') => mv({ sku, type: 'adjust', note, at });
    const got = whatToCount(items, [inn(10, undefined, { sku: 'OLD' }), count('OLD', '2026-10-01T00:00:00Z'), inn(3, 'b1', { sku: 'BAD' }), count('FINE', '2026-10-02T00:00:00Z', 'Counted, and it matched'), mv({ sku: 'FINE', type: 'adjust', note: 'Damaged' })], T);
    expect(got.map((c) => [c.item.sku, c.urgent])).toEqual([['BAD', true], ['NEW', false], ['OLD', false]]);
    expect(got[2].why).toBe('Not counted for 90 days');
  });
});

describe('counting', () => {
  const setup = async () => { await db.inventory.add(item({ reserved: 4 })); await db.stockMovements.bulkAdd([inn(4, 'a2'), inn(5, 'b1'), inn(1)]); return stockMark(await own()); };
  it('puts every place right, up and down at once', async () => {
    const mark = await setup();
    expect(await saveCount({ sku: 'MUG', mark, spots: [{ at: { place: 'a2' }, counted: 6 }, { at: { place: 'b1' }, counted: 2 }, { at: 'loose', counted: 0 }] })).toBe(-2);
    const i = (await findItem('MUG'))!, held = holdings(await own());
    expect([i.onHand, heldAt(held, { place: 'a2' }), heldAt(held, { place: 'b1' }), loose(i.onHand, held)]).toEqual([8, 6, 2, 0]);
    expect(whatToCount([i], await db.stockMovements.toArray(), T)).toEqual([]);
  });
  it('remembers one that matched', async () => {
    const mark = await setup();
    expect(await saveCount({ sku: 'MUG', mark, spots: [{ at: { place: 'a2' }, counted: 4 }, { at: { place: 'b1' }, counted: 5 }, { at: 'loose', counted: 1 }] })).toBe(0);
    expect((await findItem('MUG'))!.onHand).toBe(10); expect(whatToCount([(await findItem('MUG'))!], await db.stockMovements.toArray(), T)).toEqual([]);
  });
  it('won’t save over something that moved, or below what’s reserved, or a blank', async () => {
    const mark = await setup(), before = await db.stockMovements.count();
    await expect(saveCount({ sku: 'MUG', mark, spots: [{ at: { place: 'a2' }, counted: 0 }, { at: { place: 'b1' }, counted: 3 }, { at: 'loose', counted: 0 }] })).rejects.toThrow('4 are reserved');
    await expect(saveCount({ sku: 'MUG', mark, spots: [{ at: 'loose', counted: NaN }] })).rejects.toThrow('even if it’s 0');
    await db.stockMovements.add(inn(1, undefined, { at: '2026-12-29T00:00:00Z' }));
    await expect(saveCount({ sku: 'MUG', mark, spots: [{ at: 'loose', counted: 1 }] })).rejects.toThrow('has moved');
    expect(await db.stockMovements.count()).toBe(before + 1); expect((await findItem('MUG'))!.onHand).toBe(10);
  });
});

describe('a round', () => {
  const moves = () => [inn(3, 'a10'), inn(7, 'a2')];
  it('visits each shelf once, in order, and says who gets what', () => {
    const r = planRound(['o2', 'o1'], [order('o1', [line('x', 2)]), order('o2', [line('y', 4), { ...line('z', 1), sku: undefined, name: 'Card', reservedQty: 0 }])], [item()], moves(), places, T);
    expect(r.stops.map((s) => [s.place, s.qty, s.lines.map((l) => [l.orderNumber, l.qty])])).toEqual([['a2', 3, [['O2', 3]]], ['a10', 3, [['O1', 2], ['O2', 1]]], [undefined, 1, [['O2', 1]]]]);
    expect(r.left).toEqual([]);
  });
  it('leaves out what it can’t be sure of, and says why', () => {
    const r = planRound(['o1'], [order('o1', [line('x', 1), line('w', 1, { status: 'Backordered', reservedQty: 0 }), line('p', 1, { status: 'Picked' })])], [item({ tracks: 'serial' })], moves(), places, T);
    expect([r.stops, r.left.map((l) => l.why)]).toEqual([[], ['choose its serial number on the order', 'waiting for stock']]);
    expect(planRound(['o1'], [order('o1', [line('x', 1)])], [item({ tracks: 'batch' })], [inn(10)], places, T).left[0].why).toMatch('no batch');
    const old = [inn(10, undefined, { parts: [{ place: 'a2', batch: 'B', expires: '2026-12-01', qty: 10 }] })];
    expect(planRound(['o1'], [order('o1', [line('x', 1)])], [item({ tracks: 'batch' })], old, places, T).left[0].why).toMatch('in date');
  });
  it('doesn’t use what’s picked for an order that hasn’t gone', () => {
    const other = order('o3', [line('q', 7, { status: 'Picked', picks: [{ place: 'a2', qty: 7 }] })], { status: 'Picked' });
    expect(planRound(['o1'], [order('o1', [line('x', 3)]), other], [item()], moves(), places, T).stops.map((s) => [s.place, s.qty])).toEqual([['a10', 3]]);
    expect(planRound(['o1'], [order('o1', [line('x', 1)])], [item({ pickPlace: 'a2' })], moves(), places, T).stops[0].place).toBe('a2');
  });
  it('finishes a line only when all of it’s been got, and what’s sent comes off the right shelves', async () => {
    const os = [order('o1', [line('x', 2)]), order('o2', [line('y', 4)])];
    await db.inventory.add(item({ reserved: 6 })); await db.stockMovements.bulkAdd(moves()); await orders().bulkAdd(os);
    const r = planRound(['o1', 'o2'], os, [item()], await db.stockMovements.toArray(), places, T), a10 = r.stops.find((s) => s.place === 'a10')!, a2 = r.stops.find((s) => s.place === 'a2')!;
    expect(finishedLines(r, new Set([a2.key]))).toEqual([]);
    expect(finishedLines(r, new Set([a10.key])).map((l) => l.lineId)).toEqual(['x']);
    expect(await saveRound(finishedLines(r, new Set([a10.key, a2.key])))).toEqual([]);
    expect(await orders().get('o2')).toMatchObject({ status: 'Picked', items: [{ status: 'Picked' }] });
    await dispatchOrder('o1'); await dispatchOrder('o2');
    const held = holdings(await own()); expect([(await findItem('MUG'))!.onHand, heldAt(held, { place: 'a10' }), heldAt(held, { place: 'a2' })]).toEqual([4, 0, 4]);
  });
  it('says so when the order has changed underneath it', async () => {
    await db.inventory.add(item({ reserved: 6 })); await db.stockMovements.bulkAdd(moves());
    await orders().bulkAdd([order('o1', [line('x', 2)], { status: 'Cancelled' }), order('o2', [line('x', 3)]), order('o3', [line('x', 2, { status: 'Picked' })]), order('o4', [line('x', 2)]), order('o5', [line('q', 7, { status: 'Picked', picks: [{ place: 'a2', qty: 7 }] })])]);
    const t = await saveRound(['o1', 'o2', 'o3', 'o4'].map((orderId) => ({ orderId, lineId: 'x', qty: 2, parts: [{ place: 'a2', qty: 2 }] })));
    expect(t).toHaveLength(4); expect(t.join()).toMatch(/cancelled.*now needs 3.*already been picked.*Somebody else/);
    expect((await orders().get('o4')).items[0].status).toBe('Reserved');
  });
});

describe('an order cancelled part way round', () => {
  it('says to put back what’s already been got, and only that', () => {
    const os = [order('o1', [line('x', 2), line('y', 1)]), order('o2', [line('x', 1)])], r = planRound(['o1', 'o2'], os, [item()], [inn(3, 'a10'), inn(7, 'a2')], places, T);
    const now = [order('o1', [line('x', 2, { status: 'Picked' }), line('y', 1)], { status: 'Cancelled' }), order('o2', [line('x', 1, { status: 'Picked' })], { status: 'Picked' })];
    expect(cancelledSince(r, new Set(['o1|x', 'o2|x']), now)).toEqual(['O1 has been cancelled. Put its 2 × Mug back.']);
    expect(cancelledSince(r, new Set(), now)).toEqual([]);
    expect(cancelledSince(r, new Set(['o1|x', 'o2|x']), os)).toEqual([]);
  });
});

describe('shelves', () => {
  it('suggests where the same batch is, then more of it, then an empty one', () => {
    const i = item({ tracks: 'batch' }), ms = [inn(1, undefined, { parts: [{ place: 'a2', batch: 'B1', qty: 1 }] }), inn(9, undefined, { parts: [{ place: 'b1', batch: 'B2', qty: 9 }] })];
    expect(whereToPut(i, [i], ms, places, 'b1 ').map((x) => x.place.id)).toEqual(['a2', 'b1', 'a10']);
    expect(whereToPut(i, [i], ms, places).map((x) => x.place.id)).toEqual(['b1', 'a2', 'a10']);
    expect(whereToPut(i, [i], [], [{ ...places[0], retired: true }])).toEqual([]);
  });
  it('tops up a picking shelf from the oldest, and leaves batches with no name alone', async () => {
    const i = item({ onHand: 14, pickPlace: 'a2', pickMin: 3, pickFill: 8 }), ms = [inn(2, 'a2'), inn(5, 'b1'), inn(7)];
    expect(topUps([i], ms, places, T)).toMatchObject([{ have: 2, short: 0, moves: [{ from: 'loose', qty: 6 }] }]);
    expect(topUps([{ ...i, tracks: 'batch' as const }], ms, places, T)).toMatchObject([{ short: 1, moves: [{ from: { place: 'b1' }, qty: 5 }] }]);
    expect(topUps([i], [inn(3, 'a2'), inn(11)], places, T)).toEqual([]); expect(topUps([i], [inn(2, 'a2'), inn(12)], [], T)).toEqual([]);
    await db.inventory.add(item()); await expect(setPickShelf(1, { place: 'a2', min: 5, fill: 4 })).rejects.toThrow('at least as big');
    await setPickShelf(1, { place: 'a2', min: 5, fill: 9 }); expect(await db.inventory.get(1)).toMatchObject({ pickMin: 5 });
    await setPickShelf(1, null); expect((await db.inventory.get(1))!.pickPlace).toBeUndefined();
  });
  it('picks from the picking shelf only when the dates are the same', () => {
    const held = [{ place: 'a10', qty: 1, batch: 'X', expires: '2027-01-01' }, { place: 'a2', qty: 9, batch: 'Y', expires: '2027-02-01' }];
    expect(suggest(held, 0, 1, T, 'batch', 'a2').parts[0].place).toBe('a10');
  });
});

describe('running out', () => {
  const out = (qty: number, at: string, type: any = 'dispatch') => mv({ type, onHandDelta: -qty, at: `${at}T10:00:00Z` });
  const past = [inn(100, undefined, { at: '2026-01-01T00:00:00Z' }), out(30, '2026-10-10'), out(30, '2026-11-10'), out(40, '2026-12-10'), mv({ type: 'return', onHandDelta: 10, at: '2026-12-12T00:00:00Z' })];
  it('works out a day’s worth, less what came back', () => {
    expect(perDay(past, T)).toBe(1); // 90 in 90 days
    expect(perDay(past.slice(0, 3), T)).toBeNull(); expect(perDay([inn(9, undefined, { at: '2026-12-20T00:00:00Z' }), out(1, '2026-12-21'), out(1, '2026-12-22'), out(1, '2026-12-23')], T)).toBeNull();
    expect(perDay([...past, out(900, '2026-09-01')], T)).toBe(1);
  });
  it('allows for delivery and what’s on its way', () => {
    const po = (days: number, o: any = {}) => ({ id: 'p', poNumber: 'P', vendorName: 'Pots', status: 'Received', createdAt: '2026-11-01', receivedAt: new Date(Date.UTC(2026, 10, 1 + days)).toISOString(), ...o });
    expect(leadDays('Pots', [po(3), po(20), po(5)] as any)).toBe(5); expect(leadDays('Other', [po(3)] as any)).toBeNull();
    expect(runningOut([item()], past, [], T)).toMatchObject([{ days: 10, lead: 14, guessedLead: true, weekly: 7, order: 34 }]);
    const coming = po(0, { status: 'Sent', lines: [{ sku: 'MUG', name: 'Mug', quantity: 20, unitCost: 1, receivedQty: 5 }] });
    expect(runningOut([item()], past, [coming] as any, T)).toEqual([]); // 25 days' worth is enough
    expect(runningOut([item({ onHand: 22 })], past, [], T)).toEqual([]); expect(runningOut([item({ onHand: 21 })], past, [], T)).toHaveLength(1);
  });
});

describe('sent back', () => {
  const sent = async (o: any = {}) => {
    await db.inventory.add(item({ onHand: 5, ...o })); await db.stockMovements.add(inn(5)); await db.contacts.add({ id: 1, name: 'Pat', company: 'Pat Ltd', email: 'pat@example.com' } as any);
    await issueInvoice(newDraft({ customerName: 'Pat Ltd', customerEmail: 'pat@example.com', contactId: 1, lines: [{ description: 'Mugs', quantity: 4, unitPrice: 10, vatCode: 'standard' }] }) as any);
    await orders().add(order('o1', [line('x', 4, { status: 'Dispatched' })], { status: 'Dispatched', lineValues: [{ name: 'Mug', quantity: 4, unitPrice: 10, vatCode: 'S' }] }));
  };
  const back = (qty: number) => bookBack({ orderId: 'o1', lineId: 'x', qty, why: 'Faulty' }), stock = async () => (await findItem('MUG'))!.onHand;
  const credit = async (qty: number) => raiseCreditNote({ contact: (await db.contacts.get(1))!, parts: [{ net: qty * 10, vat: 0, code: 'Z' } as any], reason: 'Returned', by: 'Ann', returned: [{ orderId: 'o1', lineId: 'x', sku: 'MUG', name: 'Mug', qty, restock: true }] });
  it('only goes into stock once it’s been looked at, and only the good ones', async () => {
    await sent(); const g = await back(3); expect(await stock()).toBe(5);
    await expect(back(2)).rejects.toThrow('Only 1'); await expect(checkBack(g.id, { good: 2 })).rejects.toThrow('others'); await expect(checkBack(g.id, { good: NaN })).rejects.toThrow('from 0 to 3');
    await checkBack(g.id, { good: 2, rest: 'scrap', place: 'a2' }); expect(await stock()).toBe(7); expect(heldAt(holdings(await own()), { place: 'a2' })).toBe(2);
    await expect(checkBack(g.id, { good: 1 })).rejects.toThrow('already checked'); await expect(notBack(g.id)).rejects.toThrow('stay on record');
    expect(waitingForCredit(await orders().toArray())).toMatchObject([{ qty: 3 }]);
  });
  it('a credit note afterwards doesn’t put them in stock again', async () => {
    await sent(); const g = await back(2); await checkBack(g.id, { good: 1, rest: 'scrap' }); expect(await stock()).toBe(6);
    await credit(3); // two the warehouse has seen, and one it hasn't
    expect(await stock()).toBe(7);
    const o = await orders().get('o1'); expect(o.items[0]).toMatchObject({ returnedQty: 3, checkedBack: 2, creditedBack: 2 });
    expect(waitingForCredit([o])).toEqual([]); expect(canComeBack(o.items[0], o, [])).toBe(1);
  });
  it('a credit note on its own works as it always did', async () => { await sent(); await credit(2); expect(await stock()).toBe(7); expect((await orders().get('o1')).items[0].creditedBack).toBeUndefined(); await expect(back(3)).rejects.toThrow('Only 2'); });
  it('asks for the batch, and one serial number at a time', async () => {
    await sent({ tracks: 'serial' }); const g = await back(2);
    await expect(checkBack(g.id, { good: 1, rest: 'repair' })).rejects.toThrow('serial number'); await expect(checkBack(g.id, { good: 2, batch: 'S1' })).rejects.toThrow('one at a time');
    expect(await stock()).toBe(5); expect((await orders().get('o1')).items[0].checkedBack).toBeUndefined();
    await notBack(g.id); expect(await db.goodsBack.count()).toBe(0);
  });
});
