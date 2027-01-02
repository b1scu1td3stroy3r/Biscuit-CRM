import { beforeEach, describe, expect, it } from 'vitest';
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library';
import { db } from '../packages/storage/src/db';
import { decideCheck } from '../packages/storage/src/qualityChecks';
import { countStock, dispatchOrder, findItem, moveStock, receiveGoods, reserveForOrder } from '../packages/storage/src/stockStore';
import { recountStock, prepareStock } from '../packages/storage/src/sync/stockCounts';
import { barcodeSvg, code128, expiring, findScan, gtin14, holdings, lessPicks, loose, movesOf, partsOf, readScan, suggest, trace } from '../packages/storage/src/warehouse';
import { countAt, moveTo, retirePlace, savePlace, setBarcode } from '../packages/storage/src/warehouseStore';

const item = async (sku: string, p: any = {}, n = 0) => { await moveStock({ sku, name: sku, type: 'opening', onHandDelta: n, reservedDelta: 0 }); const i = (await findItem(sku))!; await db.inventory.update(i.id!, p); return (await findItem(sku))!; };
const state = async (sku: string) => { const i = (await findItem(sku))!, held = holdings(movesOf(i, await db.stockMovements.toArray())); return { on: i.onHand, reserved: i.reserved, loose: loose(i.onHand, held), held: Object.fromEntries(held.map((h) => [[h.place, h.batch].filter(Boolean).join('/'), h.qty])) }; };
const po = (lines: any[]) => db.table('purchaseOrders').put({ id: 'po', poNumber: 'PO-1', vendorName: 'Mill', status: 'Sent', lines: lines.map((l) => ({ quantity: 10, unitCost: 1, receivedQty: 0, name: l.sku, ...l })) });
const order = async (sku: string, quantity: number, picks?: any) => { const { lines } = await reserveForOrder('SO-1', [{ id: 'l', sku, name: sku, quantity }]); await db.table('dispatchOrders').put({ id: 'o', orderNumber: 'SO-1', customer: 'Cafe', status: 'Packaged', items: lines.map((l) => ({ ...l, picks })) }); };
let A = '', B = '';
beforeEach(async () => {
  for (const t of db.tables) await t.clear();
  A = (await savePlace({ site: 'Main', name: 'A1' })).id; B = (await savePlace({ site: 'Van', name: 'B1' })).id;
});

describe('where things are', () => {
  it('puts away, moves and counts one shelf, without losing the total', async () => {
    await item('SAW', {}, 10);
    await moveTo({ sku: 'SAW', from: 'loose', to: A, qty: 6 });
    await moveTo({ sku: 'SAW', from: { place: A }, to: B, qty: 2 });
    expect(await state('SAW')).toMatchObject({ on: 10, loose: 4, held: { [A]: 4, [B]: 2 } });
    await expect(moveTo({ sku: 'SAW', from: { place: B }, to: A, qty: 3 })).rejects.toThrow(/only 2/);
    await expect(moveTo({ sku: 'SAW', from: 'loose', to: A, qty: 5 })).rejects.toThrow(/only 4/);
    await expect(moveTo({ sku: 'SAW', from: { place: A }, to: A, qty: 1 })).rejects.toThrow(/already/);
    expect(await countAt({ sku: 'SAW', at: { place: A }, counted: 3, reason: 'Damaged' })).toBe(-1);
    expect(await state('SAW')).toMatchObject({ on: 9, loose: 4, held: { [A]: 3, [B]: 2 } });
  });
  it('counts what isn’t on a shelf, from none or from some', async () => {
    await item('SAW');
    expect(await countAt({ sku: 'SAW', at: {}, counted: 9, reason: 'Stock count' })).toBe(9);
    await moveTo({ sku: 'SAW', from: 'loose', to: A, qty: 4 });
    expect(await countAt({ sku: 'SAW', at: {}, counted: 5, reason: 'Stock count' })).toBe(0);
    expect(await countAt({ sku: 'SAW', at: {}, counted: 2, reason: 'Damaged' })).toBe(-3);
    expect(await state('SAW')).toMatchObject({ on: 6, loose: 2, held: { [A]: 4 } });
    // Straight onto an empty shelf.
    await item('AXE');
    await countAt({ sku: 'AXE', at: { place: B }, counted: 3, reason: 'Stock count' });
    expect(await state('AXE')).toMatchObject({ on: 3, loose: 0, held: { [B]: 3 } });
  });
  it('a shelf count can’t leave orders short', async () => {
    await item('SAW', {}, 5); await moveTo({ sku: 'SAW', from: 'loose', to: A, qty: 5 }); await order('SAW', 4);
    await expect(countAt({ sku: 'SAW', at: { place: A }, counted: 3, reason: 'x' })).rejects.toThrow(/reserved/);
  });
  it('stock used elsewhere in Biscuit comes from what isn’t put away, then the shelves', async () => {
    await item('SAW', {}, 5); await moveTo({ sku: 'SAW', from: 'loose', to: A, qty: 3 });
    await moveStock({ sku: 'SAW', type: 'dispatch', onHandDelta: -4, reservedDelta: 0, ref: 'JOB-1' });
    expect(await state('SAW')).toMatchObject({ on: 1, loose: 0, held: { [A]: 1 } });
    await countStock('SAW', 3, 'Found');
    expect(await state('SAW')).toMatchObject({ on: 3, loose: 2 });
  });
  it('survives a new SKU once it’s shared, and a recount from everyone’s movements', async () => {
    const i = await item('SAW', {}, 5); await moveTo({ sku: 'SAW', from: 'loose', to: A, qty: 3 });
    await prepareStock(); await db.inventory.update(i.id!, { sku: 'SAW-2' });
    expect(await state('SAW-2')).toMatchObject({ on: 5, loose: 2, held: { [A]: 3 } });
    // Two people take the last three apart: both sales count, and the shelf says it needs looking at.
    const sync = (await findItem('SAW-2'))!.syncId;
    for (const id of ['x', 'y']) await db.stockMovements.put({ id, sku: 'SAW-2', itemSyncId: sync, type: 'dispatch', onHandDelta: -2, reservedDelta: 0, parts: [{ place: A, qty: -2 }], at: '2026-12-01' });
    await recountStock();
    expect(await state('SAW-2')).toMatchObject({ on: 1, loose: 2, held: { [A]: -1 } });
  });
  it('shelves have their own names and labels, and only empty ones go', async () => {
    await expect(savePlace({ site: 'main', name: 'a1' })).rejects.toThrow(/already/);
    await expect(savePlace({ site: 'Main', name: 'A2', barcode: (await db.stockPlaces.get(A))!.barcode })).rejects.toThrow(/label/);
    await item('SAW', {}, 1); await moveTo({ sku: 'SAW', from: 'loose', to: A, qty: 1 });
    await expect(retirePlace(A)).rejects.toThrow(/SAW/);
    await retirePlace(B);
    await expect(moveTo({ sku: 'SAW', from: { place: A }, to: B, qty: 1 })).rejects.toThrow(/going/);
  });
});

describe('batches and serial numbers', () => {
  it('follow a delivery to whoever got it', async () => {
    await item('FLOUR', { tracks: 'batch' }); await po([{ sku: 'FLOUR' }]);
    await expect(receiveGoods('po', [{ index: 0, qty: 5 }], {})).rejects.toThrow(/batch number/);
    expect((await state('FLOUR')).on).toBe(0);
    await receiveGoods('po', [{ index: 0, qty: 5, parts: [{ place: A, batch: ' l1 ', expires: '2027-01-31', qty: 5 }] }], {});
    await order('FLOUR', 2, [{ place: A, batch: 'L1', qty: 2 }]);
    await dispatchOrder('o'); await dispatchOrder('o');
    expect(await state('FLOUR')).toMatchObject({ on: 3, reserved: 0, loose: 0, held: { [`${A}/L1`]: 3 } });
    await moveTo({ sku: 'FLOUR', from: { place: A, batch: 'L1' }, to: B, qty: 1 });
    const own = await db.stockMovements.toArray();
    expect(trace(own, 'l1').map((s) => [s.what, s.qty, s.ref])).toEqual([['in', 5, 'PO-1'], ['out', -2, 'SO-1']]);
    const items = await db.inventory.toArray();
    expect(expiring(items, own, '2027-01-01', '2027-02-01')).toMatchObject([{ batch: 'L1', qty: 3, expired: false }]);
    expect(expiring(items, own, '2027-02-01', '2027-02-01')[0].expired).toBe(true);
    expect(expiring(items, own, '2026-12-01', '2026-12-31')).toEqual([]);
  });
  it('are never guessed when nobody says', async () => {
    await item('FLOUR', { tracks: 'batch' }); await po([{ sku: 'FLOUR' }]);
    await receiveGoods('po', [{ index: 0, qty: 5, parts: [{ batch: 'L1', qty: 5 }] }], {});
    await moveStock({ sku: 'FLOUR', type: 'dispatch', onHandDelta: -2, reservedDelta: 0, ref: 'JOB-1' });
    expect(await state('FLOUR')).toMatchObject({ on: 3, loose: -2, held: { L1: 5 } });
    expect(trace(await db.stockMovements.toArray(), 'L1')).toHaveLength(1);
  });
  it('one serial number is one item', async () => {
    await item('BOILER', { tracks: 'serial' }); await po([{ sku: 'BOILER' }]);
    const sn = (...n: string[]) => n.map((batch) => ({ batch, place: A, qty: 1 }));
    await expect(receiveGoods('po', [{ index: 0, qty: 2, parts: sn('S1', 's1') }], {})).rejects.toThrow(/twice/);
    await expect(receiveGoods('po', [{ index: 0, qty: 2, parts: sn('S1') }], {})).rejects.toThrow(/2 serial/);
    await expect(receiveGoods('po', [{ index: 0, qty: 2, parts: [{ batch: 'S1', qty: 2 }] }], {})).rejects.toThrow(/one item/);
    await receiveGoods('po', [{ index: 0, qty: 2, parts: sn('S1', 'S2') }], {});
    await expect(receiveGoods('po', [{ index: 0, qty: 1, parts: sn('S2') }], {})).rejects.toThrow(/already in stock/);
    await moveTo({ sku: 'BOILER', from: { place: A, batch: 'S1' }, to: B, qty: 1 });
    expect((await state('BOILER')).held).toEqual({ [`${B}/S1`]: 1, [`${A}/S2`]: 1 });
    await moveStock({ sku: 'BOILER', type: 'dispatch', onHandDelta: -1, reservedDelta: 0, parts: [{ place: B, batch: 'S1', qty: -1 }] });
    await receiveGoods('po', [{ index: 0, qty: 1, parts: sn('S1') }], {}); // it went out, so it can come back
  });
  it('a bad line leaves the whole delivery out', async () => {
    await item('A'); await item('B', { tracks: 'batch' }); await po([{ sku: 'A' }, { sku: 'B' }]);
    await expect(receiveGoods('po', [{ index: 0, qty: 5 }, { index: 1, qty: 5 }], {})).rejects.toThrow();
    expect([(await state('A')).on, (await db.table('purchaseOrders').get('po')).status, await db.stockMovements.where('sku').equals('A').count()]).toEqual([0, 'Sent', 1]);
  });
  it('what fails its check comes off the shelf it’s on', async () => {
    await item('B', { tracks: 'batch' }); await po([{ sku: 'B' }]);
    await receiveGoods('po', [{ index: 0, qty: 5, check: true, parts: [{ place: A, batch: 'L1', qty: 5 }] }], {});
    await decideCheck((await db.qualityChecks.toArray())[0].id, { failed: 2, reason: 'Wet', outcome: 'scrap' });
    expect(await state('B')).toMatchObject({ on: 3, reserved: 0, loose: 0, held: { [`${A}/L1`]: 3 } });
  });
  it('picks too many or the wrong way round are refused', async () => {
    await item('A', {}, 5);
    await expect(moveStock({ sku: 'A', type: 'dispatch', onHandDelta: -2, reservedDelta: 0, parts: [{ place: A, qty: -3 }] })).rejects.toThrow(/come to 3/);
    await expect(moveStock({ sku: 'A', type: 'dispatch', onHandDelta: -2, reservedDelta: 0, parts: [{ place: A, qty: 2 }] })).rejects.toThrow();
  });
});

describe('what to pick', () => {
  const held = [{ place: 'a', batch: 'NEW', expires: '2027-06-01', qty: 5 }, { place: 'b', batch: 'OLD', expires: '2027-01-10', qty: 3 }, { place: 'c', batch: 'GONE', expires: '2026-12-01', qty: 9 }];
  it('takes the soonest to expire, and never what already has', () => {
    const s = suggest(held, 1, 7, '2026-12-27', 'batch');
    expect([s.parts.map((p) => [p.batch, p.qty]), s.fromLoose, s.short]).toEqual([[['OLD', 3], ['NEW', 4]], 0, 0]);
    expect(suggest(held, 1, 10, '2026-12-27', 'batch')).toMatchObject({ fromLoose: 1, short: 1 });
    expect(suggest([{ place: 'a', qty: 5 }], 2, 3, '2026-12-27')).toMatchObject({ fromLoose: 2, parts: [{ qty: 1 }] });
  });
  it('leaves what’s been picked for other orders', () => expect(lessPicks(held, [{ place: 'b', batch: 'OLD', qty: 3 }, { place: 'a', batch: 'NEW', qty: 1 }]).map((h) => h.qty)).toEqual([4, 9]));
});

describe('scanning', () => {
  it('product barcodes match at any length, if their check digit is right', async () => {
    expect([gtin14('5000112637922'), gtin14('036000291452'), gtin14('5000112637923'), gtin14('12')]).toEqual(['05000112637922', '00036000291452', undefined, undefined]);
    const i = await item('COLA'), j = await item('TEA'); await setBarcode(i.id!, '036000291452');
    await expect(setBarcode(j.id!, '0036000291452')).rejects.toThrow(/COLA/);
    const items = await db.inventory.toArray(), places = await db.stockPlaces.toArray();
    expect([findScan(readScan('0036000291452'), items, places).item?.sku, findScan(readScan('tea'), items, places).item?.sku, findScan(readScan(places[0].barcode.toLowerCase()), items, places).place?.id, findScan(readScan('nope'), items, places)]).toEqual(['COLA', 'TEA', places[0].id, { item: undefined }]);
  });
  it('reads the product, batch and date off a supplier’s box', () => {
    const g = '05000112637922';
    expect(readScan(`]C101${g}17270131` + '10AB12')).toMatchObject({ gtin: g, batch: 'AB12', expires: '2027-01-31' });
    expect(readScan(`01${g}10AB12\x1d17270200`)).toMatchObject({ batch: 'AB12', expires: '2027-02-28' });
    expect(readScan(`01${g}10AB12\x1d17270200`).unsure).toBeUndefined();
    expect(readScan(`(01)${g}(17)270131(10)ab-12(21)S9`)).toMatchObject({ gtin: g, batch: 'AB-12', serial: 'S9', expires: '2027-01-31' });
    expect(readScan(`01${g}10AB1217270131`).unsure).toBe(true); // separator lost
    expect(readScan(`01${g}17271331`).expires).toBeUndefined();
    for (const s of ['0112', '01' + g.replace(/2$/, '3') + '10X', 'hello', '10AB', `01${g}17`]) expect(readScan(s).batch, s).toBeUndefined();
  });
  it('our own labels can be read back by another library', () => {
    for (const text of ['BIN-AB23CD', 'SKU 12/a~', '5000112637922']) {
      const w = code128(text)!, scale = 3, bits: number[] = [];
      expect(w.reduce((a, b) => a + b, 0)).toBe(11 * (text.length + 2) + 13);
      w.forEach((n, i) => { for (let k = 0; k < n * scale; k++) bits.push(i % 2 ? 255 : 0); });
      const quiet = Array(30).fill(255), row = [...quiet, ...bits, ...quiet], h = 60, px = new Uint8ClampedArray(row.length * h);
      for (let y = 0; y < h; y++) px.set(row, y * row.length);
      const r = new MultiFormatReader(); r.setHints(new Map<DecodeHintType, any>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]]]));
      expect(r.decodeWithState(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(px, row.length, h)))).getText()).toBe(text);
    }
    expect([code128('é'), code128(''), barcodeSvg('é')]).toEqual([null, null, '']);
  });
  it('odd movements from a colleague’s computer can’t break the sums', () => {
    expect(partsOf({ parts: 'x' as any })).toEqual([]);
    expect(partsOf({ parts: [null, { qty: 'x' }, { qty: 1, place: {}, batch: 4, expires: 'soon' }] as any })).toEqual([{ qty: 1, place: undefined, batch: undefined, expires: undefined }]);
  });
});
