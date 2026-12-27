import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { canDate, couldMake, expectedCost, goesRound, leftToMake, Make, needed, realCost, Recipe, recipeProblem, shortages, Station, timetable, usualUse, wentInto } from '../packages/storage/src/making';
import { cancelMake, Done, draftOrders, holdParts, nextMakeNumber, planMake, recordMade, retireRecipe, saveRecipe, saveStation, stopMake, tickStep, undoMade } from '../packages/storage/src/makingStore';
import { nextPONumber } from '../packages/storage/src/purchaseNumbers';
import { countStock, findItem, moveStock, reserveForOrder } from '../packages/storage/src/stockStore';
import { prepareStock, recountStock } from '../packages/storage/src/sync/stockCounts';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { holdings, movesOf, trace } from '../packages/storage/src/warehouse';

const item = async (sku: string, n = 0, p: any = {}) => { await moveStock({ sku, name: sku, type: 'opening', onHandDelta: n, reservedDelta: 0 }); await db.inventory.update((await findItem(sku))!.id!, p); };
const at = async (sku: string) => { const i = (await findItem(sku))!; return [i.onHand, i.reserved]; };
const R = (p: Partial<Recipe>): Recipe => ({ id: p.sku ?? 'r', sku: 'LAMP', name: p.sku ?? 'LAMP', makes: 1, parts: [], steps: [], updatedAt: '2026-01-01', ...p });
const P = (sku: string, qty: number, p: any = {}) => ({ sku, name: sku, qty, ...p });
const I = (sku: string, onHand: number, p: any = {}) => ({ sku, name: sku, onHand, reserved: 0, ...p });
const M = (p: Partial<Make>): Make => ({ id: p.number ?? 'm', number: 'MO-1', sku: 'LAMP', name: 'LAMP', quantity: 10, makes: 1, parts: [], steps: [], status: 'planned', finishes: [], createdAt: '2026-01-01', updatedAt: '', ...p });
const made = (p: Partial<Done> = {}): Done => ({ after: 0, good: 5, scrap: 0, minutes: 0, used: [{ sku: 'BASE', qty: 5 }, { sku: 'WIRE', qty: 7.5 }], ...p });
/** A lamp is a base and 1.5 m of wire. */
const lamp = async (quantity = 5, p: Partial<Recipe> = {}, plan: any = {}) => { const r = await saveRecipe(R({ parts: [P('BASE', 1), P('WIRE', 1.5, { unit: 'm' })], rate: 12, ...p })); return planMake({ recipeId: r.id, quantity, ...plan }); };
beforeEach(async () => { for (const t of db.tables) await t.clear(); await item('LAMP'); await item('BASE', 10, { unitCost: 4 }); await item('WIRE', 20, { unitCost: 2 }); });

describe('recipes', () => {
  it('rounds up what’s counted, not what’s measured, and adds waste', () => {
    expect(needed(P('S', 4), 12, 5)).toBe(2);
    expect(needed(P('S', 4), 12, 12)).toBe(4);
    expect(needed(P('F', 1, { unit: 'kg', waste: 5 }), 10, 25)).toBe(2.625);
    expect(needed(P('S', 1, { waste: 10 }), 1, 20)).toBe(22);
    expect(needed(P('S', 3), 3, 7)).toBe(7);
  });
  it('refuses one that can’t work', () => {
    const items = [I('LAMP', 0), I('BASE', 1), I('WIRE', 1), I('ARM', 1)], no = (p: Partial<Recipe>, all: Recipe[] = []) => recipeProblem(R(p), items, all);
    expect(no({ parts: [P('BASE', 1)] })).toBeNull();
    expect(no({ sku: 'NOPE', parts: [P('BASE', 1)] })).toMatch(/Choose what it makes/);
    expect(no({ makes: 0, parts: [P('BASE', 1)] })).toMatch(/batch/);
    expect(no({ makes: NaN, parts: [P('BASE', 1)] })).toMatch(/batch/);
    expect(no({})).toMatch(/what goes into it/);
    expect(no({ outside: { vendor: 'Smith', costEach: 2, days: 3 } })).toBeNull();
    expect(no({ outside: { vendor: ' ', costEach: 2, days: 3 } })).toMatch(/who makes it/);
    expect(no({ parts: [P('GONE', 1)] })).toMatch(/isn’t in your stock/);
    expect(no({ parts: [P('BASE', 0)] })).toMatch(/how much/);
    expect(no({ parts: [P('BASE', 1.5)] })).toMatch(/whole number/);
    expect(no({ parts: [P('WIRE', 1.5, { unit: 'm' })] })).toBeNull();
    expect(no({ parts: [P('BASE', 1, { waste: 101 })] })).toMatch(/waste/);
    expect(no({ parts: [P('BASE', 1), P('base', 2)] })).toMatch(/twice/);
    expect(no({ parts: [P('LAMP', 1)] })).toMatch(/out of itself/);
    expect(no({ parts: [P('BASE', 1)], rate: -1 })).toMatch(/below zero/);
    expect(no({ parts: [P('BASE', 1)], steps: [{ id: 's', text: 'Glue', each: -1 }] })).toMatch(/below zero/);
    // The base is made from an arm, which is made from a lamp.
    const all = [R({ sku: 'BASE', parts: [P('ARM', 1)] }), R({ sku: 'ARM', parts: [P('LAMP', 1)] })];
    expect(no({ parts: [P('BASE', 1)] }, all)).toMatch(/BASE is made from LAMP/);
    expect(no({ parts: [P('BASE', 1)] }, all.map((r) => ({ ...r, retired: true })))).toBeNull();
    // A loop somewhere else, from two computers, doesn't hang.
    expect(goesRound(R({ parts: [P('BASE', 1)] }), [R({ sku: 'BASE', parts: [P('ARM', 1)] }), R({ sku: 'ARM', parts: [P('BASE', 1)] })])).toBeNull();
  });
  it('keeps one recipe in use for each thing', async () => {
    await saveRecipe(R({ parts: [P('BASE', 1)] }));
    await expect(saveRecipe(R({ id: 'two', parts: [P('BASE', 2)] }))).rejects.toThrow(/already a recipe/);
    const id = (await db.recipes.toArray())[0].id;
    await retireRecipe(id);
    await saveRecipe(R({ id: 'two', parts: [P('BASE', 2)] }));
    await expect(retireRecipe(id, false)).rejects.toThrow(/already another/);
    await expect(planMake({ recipeId: id, quantity: 1 })).rejects.toThrow(/isn’t in use/);
  });
  it('costs parts, work and the rest, and says when something has no cost', () => {
    const r = R({ makes: 10, parts: [P('BASE', 10), P('ARM', 10)], steps: [{ id: 's', text: 'Fit', setup: 30, each: 3 }], rate: 20, other: 5 });
    const items = [I('BASE', 0, { unitCost: 4 }), I('ARM', 0), I('ROD', 0, { unitCost: 1.5 })];
    expect(expectedCost(r, 10, items, [])).toEqual({ parts: 40, work: 20, other: 5, total: 65, each: 6.5, missing: ['ARM'] });
    // The arm is made here from two rods.
    expect(expectedCost(r, 10, items, [R({ sku: 'ARM', parts: [P('ROD', 2)] })])).toMatchObject({ parts: 70, each: 9.5, missing: [] });
    expect(expectedCost(r, 1, items, [])).toMatchObject({ parts: 4, work: 11, other: 0.5 });
    // Someone else makes it: their price, not our time.
    expect(expectedCost({ ...r, parts: [P('BASE', 10)], outside: { vendor: 'S', costEach: 3, days: 1 } }, 10, items, [])).toMatchObject({ work: 0, other: 35, total: 75 });
    const round = [R({ sku: 'ARM', parts: [P('ROD2', 1)] }), R({ sku: 'ROD2', parts: [P('ARM', 1)] })];
    expect(expectedCost(r, 1, items, round).missing).toEqual(['ARM']);
  });
  it('says how many the shelf would make', () => {
    const r = R({ makes: 12, parts: [P('BASE', 4), P('WIRE', 6, { unit: 'm' })] });
    expect(couldMake(r, [I('BASE', 5), I('WIRE', 100)])).toEqual({ many: 15, runsOut: 'BASE' });
    expect(couldMake(r, [I('BASE', 5, { reserved: 4 }), I('WIRE', 1)])).toEqual({ many: 2, runsOut: 'WIRE' });
    expect(couldMake(R({ parts: [P('BASE', 1, { waste: 10 })] }), [I('BASE', 10)]).many).toBe(9);
    expect(couldMake(r, []).many).toBe(0);
    expect(couldMake(R({ makes: 2, parts: [P('BASE', 1)] }), [I('BASE', 2.5)]).many).toBe(4); // the fifth needs a third whole one
  });
});

describe('making some', () => {
  it('keeps parts, uses them, and puts the finished ones into stock with what they cost', async () => {
    const m = await lamp();
    expect(await at('BASE')).toEqual([10, 0]);
    await expect(recordMade(m.id, made())).rejects.toThrow(/Start it/);
    await holdParts(m.id);
    expect([await at('BASE'), await at('WIRE')]).toEqual([[10, 5], [20, 7.5]]);
    await holdParts(m.id); // again changes nothing
    expect(await at('WIRE')).toEqual([20, 7.5]);
    const done = await recordMade(m.id, made({ minutes: 50 }));
    expect(done.status).toBe('done');
    expect([await at('BASE'), await at('WIRE'), await at('LAMP')]).toEqual([[5, 0], [12.5, 0], [5, 0]]);
    // 5 × £4 + 7.5 × £2 + 50 minutes at £12
    expect(realCost(done)).toMatchObject({ parts: 35, work: 10, each: 9, missing: [] });
    expect((await findItem('LAMP'))!.unitCost).toBe(9);
    await expect(recordMade(m.id, made({ after: 1 }))).rejects.toThrow(/already been finished/);
  });
  it('can’t be recorded twice, at once or from an old screen', async () => {
    const m = await lamp(10); await holdParts(m.id);
    const both = await Promise.allSettled([recordMade(m.id, made()), recordMade(m.id, made())]);
    expect(both.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect([await at('BASE'), await at('LAMP')]).toEqual([[5, 5], [5, 0]]);
  });
  it('two people starting things at once can’t both have the last parts', async () => {
    const a = await lamp(8), b = await planMake({ recipeId: (await db.recipes.toArray())[0].id, quantity: 8 });
    const [x, y] = await Promise.all([holdParts(a.id), holdParts(b.id)]);
    expect(x.parts[0].held + y.parts[0].held).toBe(10);
    expect(await at('BASE')).toEqual([10, 10]);
    expect(a.number).not.toBe(b.number);
  });
  it('all or nothing: one short part leaves everything as it was', async () => {
    const m = await lamp(); await holdParts(m.id);
    await expect(recordMade(m.id, made({ used: [{ sku: 'BASE', qty: 5 }, { sku: 'WIRE', qty: 21 }] }))).rejects.toThrow(/only 20 of WIRE/);
    expect([await at('BASE'), await at('WIRE'), await at('LAMP')]).toEqual([[10, 5], [20, 7.5], [0, 0]]);
    expect((await db.makes.get(m.id))!.finishes).toEqual([]);
  });
  it('won’t use parts being kept for someone else', async () => {
    await reserveForOrder('SO-1', [{ id: 'l', sku: 'BASE', name: 'BASE', quantity: 7 }]);
    const m = await lamp(5), h = await holdParts(m.id);
    expect(h.parts[0].held).toBe(3);
    await expect(recordMade(m.id, made())).rejects.toThrow(/only 3 of BASE/);
  });
  it('a few at a time, with some going wrong, makes the bad ones again', async () => {
    const m = await lamp(5); await holdParts(m.id);
    await expect(recordMade(m.id, made({ good: 2, scrap: 1 }))).rejects.toThrow(/what went wrong/);
    const x = await recordMade(m.id, made({ good: 2, scrap: 1, why: 'Cracked', used: [{ sku: 'BASE', qty: 3 }, { sku: 'WIRE', qty: 4.5 }] }));
    expect([x.status, leftToMake(x), x.parts.map((p) => p.held)]).toEqual(['started', 3, [2, 3]]);
    expect(usualUse(x, 3).map((u) => u.qty)).toEqual([3, 4.5]);
    expect(realCost(x)).toMatchObject({ total: 21, each: 10.5 }); // the cracked one is paid for by the good two
    await holdParts(m.id);
    const y = await recordMade(m.id, made({ after: 1, good: 3, used: [{ sku: 'BASE', qty: 3 }, { sku: 'WIRE', qty: 4.5 }] }));
    expect([y.status, await at('BASE'), await at('WIRE'), await at('LAMP')]).toEqual(['done', [4, 0], [11, 0], [5, 0]]);
  });
  it('rounding is over the whole lot, not each time', () => {
    const m = M({ makes: 12, parts: [{ ...P('BASE', 4), held: 0 }], finishes: [{ at: '', good: 1, scrap: 0, minutes: 0, used: [] }] });
    expect(usualUse(m, 1)[0].qty).toBe(0); // one box covers three
    expect(usualUse(m, 3)[0].qty).toBe(1);
  });
  it('refuses nonsense', async () => {
    const m = await lamp(); await holdParts(m.id);
    for (const [p, why] of [[{ good: 0 }, /how many were made/], [{ good: NaN }, /how many/], [{ good: -1, scrap: 5, why: 'x' }, /how many/], [{ minutes: NaN }, /time/], [{ used: [] }, /what was used/], [{ used: [{ sku: 'BASE', qty: -1 }] }, /how much/],
      [{ used: [{ sku: 'BASE', qty: 1 }, { sku: 'base', qty: 1 }] }, /twice/], [{ used: [{ sku: 'LAMP', qty: 1 }] }, /out of itself/], [{ used: [{ sku: 'NOPE', qty: 1 }] }, /isn’t in your stock/]] as const) await expect(recordMade(m.id, made(p as any))).rejects.toThrow(why);
    await expect(planMake({ recipeId: 'x', quantity: 1 })).rejects.toThrow(/isn’t in use/);
    await expect(planMake({ recipeId: (await db.recipes.toArray())[0].id, quantity: 0 })).rejects.toThrow(/how many/);
    expect(await at('LAMP')).toEqual([0, 0]);
  });
  it('something else used comes off too, and a part with no cost leaves the item’s cost alone', async () => {
    await item('GLUE', 3); await db.inventory.update((await findItem('LAMP'))!.id!, { unitCost: 8 });
    const m = await lamp(); await holdParts(m.id);
    const x = await recordMade(m.id, made({ used: [...made().used, { sku: 'GLUE', qty: 0.5 }] }));
    expect(await at('GLUE')).toEqual([2.5, 0]);
    expect(realCost(x).missing).toEqual(['GLUE']);
    expect((await findItem('LAMP'))!.unitCost).toBe(8);
  });
  it('finished ones go to customers waiting', async () => {
    const { lines } = await reserveForOrder('SO-1', [{ id: 'l', sku: 'LAMP', name: 'LAMP', quantity: 4 }]);
    await db.table('dispatchOrders').put({ id: 'o', orderNumber: 'SO-1', status: 'Pending', items: lines, recordedAt: '1' });
    const m = await lamp(5, {}, { forOrder: 'SO-1' }); await holdParts(m.id); await recordMade(m.id, made());
    expect((await db.table('dispatchOrders').get('o')).items[0]).toMatchObject({ reservedQty: 4, status: 'Reserved' });
    expect(await at('LAMP')).toEqual([5, 4]);
    await expect(undoMade(m.id)).rejects.toThrow(/Only 1 are free/);
    expect(await at('BASE')).toEqual([5, 0]);
  });
  it('undoing puts everything back, and it can be recorded again', async () => {
    await db.inventory.update((await findItem('LAMP'))!.id!, { unitCost: 8 });
    const m = await lamp(); await holdParts(m.id); await recordMade(m.id, made());
    expect((await findItem('LAMP'))!.unitCost).toBe(7);
    const u = await undoMade(m.id);
    expect([u.status, u.parts.map((p) => p.held), leftToMake(u), (await findItem('LAMP'))!.unitCost]).toEqual(['started', [5, 7.5], 5, 8]);
    expect([await at('BASE'), await at('WIRE'), await at('LAMP')]).toEqual([[10, 5], [20, 7.5], [0, 0]]);
    await expect(undoMade(m.id)).rejects.toThrow(/nothing to undo/);
    await recordMade(m.id, made({ after: 1 }));
    expect([await at('BASE'), await at('LAMP')]).toEqual([[5, 0], [5, 0]]);
  });
  it('cancelling or stopping gives the parts back, to whoever’s waiting', async () => {
    const m = await lamp(10); await holdParts(m.id);
    const { lines } = await reserveForOrder('SO-1', [{ id: 'l', sku: 'BASE', name: 'BASE', quantity: 2 }]);
    await db.table('dispatchOrders').put({ id: 'o', orderNumber: 'SO-1', status: 'Pending', items: lines, recordedAt: '1' });
    await expect(stopMake(m.id)).rejects.toThrow(/Cancel it/);
    await recordMade(m.id, made());
    await expect(cancelMake(m.id)).rejects.toThrow(/all of them/);
    await stopMake(m.id);
    expect([await at('BASE'), await at('WIRE')]).toEqual([[5, 2], [12.5, 0]]);
    const n = await planMake({ recipeId: (await db.recipes.toArray())[0].id, quantity: 1 }); await holdParts(n.id); await cancelMake(n.id);
    expect(await at('BASE')).toEqual([5, 2]);
    await expect(cancelMake(n.id)).rejects.toThrow(/already/); await expect(holdParts(n.id)).rejects.toThrow(/already/);
  });
  it('using less than planned leaves nothing kept once it’s finished', async () => {
    const m = await lamp(); await holdParts(m.id);
    const x = await recordMade(m.id, made({ used: [{ sku: 'BASE', qty: 5 }, { sku: 'WIRE', qty: 6 }] }));
    expect([x.status, x.parts.map((p) => p.held), await at('WIRE')]).toEqual(['done', [0, 0], [14, 0]]);
  });
  it('a changed recipe doesn’t change what’s already planned', async () => {
    const m = await lamp(5); const r = (await db.recipes.toArray())[0];
    await saveRecipe({ ...r, parts: [P('BASE', 3)] });
    expect((await holdParts(m.id)).parts.map((p) => p.held)).toEqual([5, 7.5]);
  });
  it('ticks steps with who and when', async () => {
    const m = await lamp(5, { steps: [{ id: 's', text: 'Wire it' }] });
    await expect(tickStep(m.id, 's', true, 'Bob')).rejects.toThrow(/Start/);
    await holdParts(m.id); await tickStep(m.id, 's', true, 'Bob');
    expect((await db.makes.get(m.id))!.steps[0]).toMatchObject({ doneBy: 'Bob' });
    await tickStep(m.id, 's', false, 'Bob');
    expect((await db.makes.get(m.id))!.steps[0].doneAt).toBeUndefined();
  });
  it('measured stock adds up without stray decimals, and can be counted', async () => {
    await item('OIL', 0.3); await moveStock({ sku: 'OIL', type: 'dispatch', onHandDelta: -0.1, reservedDelta: 0 }); expect(await at('OIL')).toEqual([0.2, 0]);
    await countStock('OIL', 2.75, 'Count'); expect(await at('OIL')).toEqual([2.75, 0]);
  });
});

describe('batches', () => {
  it('follows a part’s batch into what was made, and refuses one that’s expired', async () => {
    await item('MILK', 0, { tracks: 'batch' }); await db.inventory.update((await findItem('LAMP'))!.id!, { tracks: 'batch' });
    await moveStock({ sku: 'MILK', type: 'goods_in', onHandDelta: 6, reservedDelta: 0, parts: [{ batch: 'OLD', expires: '2020-01-01', qty: 2 }, { batch: 'NEW', expires: '2099-01-01', qty: 4 }] });
    const m = await lamp(3, { parts: [P('MILK', 1)] }); await holdParts(m.id);
    const go = (batch: string, parts?: any, qty = 3) => recordMade(m.id, made({ good: 3, used: [{ sku: 'MILK', qty: 3, parts: [{ batch, qty }] }], parts }));
    const mine = [{ batch: 'L1', qty: 3 }];
    await expect(go('NEW')).rejects.toThrow(/batch a number/);
    await expect(go('NEW', [{ batch: ' ', qty: 3 }])).rejects.toThrow(/batch a number/);
    await expect(go('old', mine, 2)).rejects.toThrow(/expired/);
    await expect(go('NEW', mine, 4)).rejects.toThrow(/come to 4, not 3/);
    await go('NEW', mine);
    const moves = await db.stockMovements.toArray(), milk = (await findItem('MILK'))!, l = (await findItem('LAMP'))!;
    expect(holdings(movesOf(milk, moves)).map((h) => [h.batch, h.qty])).toEqual([['OLD', 2], ['NEW', 1]]);
    expect(trace(movesOf(milk, moves), 'NEW').map((s) => [s.what, s.qty])).toEqual([['in', 4], ['out', -3]]);
    expect(trace(movesOf(l, moves), 'L1')[0]).toMatchObject({ what: 'in', qty: 3, ref: m.number });
    expect(wentInto(await db.makes.toArray(), 'milk', 'new')).toEqual([{ number: m.number, sku: 'LAMP', name: 'LAMP', good: 3, batches: ['L1'] }]);
    expect(wentInto(await db.makes.toArray(), 'milk', 'OLD')).toEqual([]);
    await undoMade(m.id);
    expect(wentInto(await db.makes.toArray(), 'milk', 'NEW')).toEqual([]);
    expect(holdings(movesOf(l, await db.stockMovements.toArray()))).toEqual([]);
  });
  it('one serial number for each', async () => {
    await db.inventory.update((await findItem('LAMP'))!.id!, { tracks: 'serial' });
    const m = await lamp(2); await holdParts(m.id);
    const go = (s: string[]) => recordMade(m.id, made({ good: 2, used: [{ sku: 'BASE', qty: 2 }], parts: s.map((batch) => ({ batch, qty: 1 })) }));
    await expect(go(['A'])).rejects.toThrow(/2 serial numbers/); await expect(go(['A', 'a'])).rejects.toThrow(/twice/); await go(['A', 'B']);
    await expect(planMake({ recipeId: (await db.recipes.toArray())[0].id, quantity: 1.5 })).rejects.toThrow(/whole numbers/);
  });
});

describe('two computers', () => {
  it('shares recipes and what’s being made', () => { expect(['recipes', 'makes', 'stations'].every((t) => SYNCED_TABLES.some((s) => s.table === t))).toBe(true); });
  it('the same lot recorded on both only counts once', async () => {
    const m = await lamp(); await holdParts(m.id); await prepareStock();
    const before = await db.stockMovements.toArray(), make = await db.makes.get(m.id);
    await recordMade(m.id, made()); const theirs = await db.stockMovements.toArray();
    // The other computer, which hasn't heard yet, records it too.
    await db.stockMovements.clear(); await db.stockMovements.bulkAdd(before); await db.makes.put(make!); await recountStock();
    expect(await at('LAMP')).toEqual([0, 0]);
    await recordMade(m.id, made());
    await db.stockMovements.bulkPut(theirs); await recountStock();
    expect([await at('LAMP'), await at('BASE'), await at('WIRE')]).toEqual([[5, 0], [5, 0], [12.5, 0]]);
  });
});

describe('what’s short', () => {
  const S = (p: any) => shortages({ makes: [], recipes: [], items: [], pos: [], orders: [], ...p }).map((s) => [s.sku, s.short, s.qty, !!s.recipe]);
  const parts = [{ ...P('BASE', 1), held: 0 }];
  it('takes off what’s free, on order and being made', () => {
    const makes = [M({ parts, due: '2027-02-01' }), M({ number: 'MO-2', quantity: 5, parts, due: '2027-01-05' })];
    expect(S({ makes, items: [I('BASE', 6, { reserved: 2 })] })).toEqual([['BASE', 11, 11, false]]);
    const po = (status: string, receivedQty = 0) => ({ status, lines: [{ sku: 'base', name: 'B', quantity: 8, unitCost: 1, receivedQty }] });
    expect(S({ makes, items: [I('BASE', 4)], pos: [po('Draft')] })).toEqual([['BASE', 3, 3, false]]);
    expect(S({ makes, items: [I('BASE', 4)], pos: [po('Part received', 6), po('Cancelled'), po('Received', 0)] })).toEqual([['BASE', 9, 9, false]]);
    const [s] = shortages({ makes, items: [I('BASE', 4, { reorderQty: 50, preferredVendor: 'Mill' })], recipes: [], pos: [], orders: [] });
    expect(s).toMatchObject({ qty: 50, vendor: 'Mill', due: '2027-01-05', why: ['MO-1', 'MO-2'] });
    expect(S({ makes: [M({ parts, status: 'done' }), M({ parts, status: 'cancelled' })] })).toEqual([]);
    // What's already kept for it isn't asked for again.
    expect(S({ makes: [M({ status: 'started', parts: [{ ...parts[0], held: 10 }] })], items: [I('BASE', 10, { reserved: 10 })] })).toEqual([]);
  });
  it('a customer waiting for something you make asks for its parts, all the way down', () => {
    const recipes = [R({ sku: 'LAMP', parts: [P('BASE', 1), P('SCREW', 2)] }), R({ sku: 'BASE', parts: [P('SCREW', 4), P('ROD', 0.5, { unit: 'm' })] })];
    const orders = [{ orderNumber: 'SO-1', status: 'Pending', items: [{ id: 'l', sku: 'LAMP', name: 'Lamp', quantity: 12, reservedQty: 2, status: 'Backordered' as const }] }];
    // 10 lamps short. 3 bases in stock, so make 7: 20 + 28 screws, less 8 here.
    expect(S({ recipes, orders, items: [I('BASE', 3), I('SCREW', 8), I('LAMP', 0)] })).toEqual([['BASE', 7, 7, true], ['LAMP', 10, 10, true], ['ROD', 3.5, 4, false], ['SCREW', 40, 40, false]]);
    expect(S({ recipes, orders: [{ ...orders[0], status: 'Dispatched' }] })).toEqual([]);
    // Planning them moves the lamps to "being made" and leaves the rest the same.
    expect(S({ recipes, orders, makes: [M({ quantity: 10, parts: recipes[0].parts.map((p) => ({ ...p, held: 0 })) })], items: [I('BASE', 3), I('SCREW', 8), I('LAMP', 0)] })).toEqual([['BASE', 7, 7, true], ['ROD', 3.5, 4, false], ['SCREW', 40, 40, false]]);
  });
  it('adds up a part needed directly and inside something else before asking', () => {
    const recipes = [R({ sku: 'LAMP', parts: [P('BASE', 1)] }), R({ sku: 'BASE', parts: [P('ROD', 1)] })];
    const orders = [{ orderNumber: 'SO-1', status: 'Pending', items: [{ id: 'l', sku: 'LAMP', name: 'Lamp', quantity: 3, reservedQty: 0, status: 'Backordered' as const }] }];
    expect(S({ recipes, orders, makes: [M({ sku: 'SHADE', quantity: 2, parts })] })).toEqual([['BASE', 5, 5, true], ['LAMP', 3, 3, true], ['ROD', 5, 5, false]]);
  });
  it('a loop from two computers doesn’t hang', () => {
    const recipes = [R({ sku: 'A', parts: [P('B', 1)] }), R({ sku: 'B', parts: [P('A', 1)] })];
    expect(S({ recipes, makes: [M({ parts: [{ ...P('A', 1), held: 0 }] })] }).length).toBe(2);
  });
  it('drafts one order for each supplier', async () => {
    const n = await draftOrders([{ sku: 'A', name: 'A', qty: 2, vendor: 'Mill', unitCost: 1.5 }, { sku: 'B', name: 'B', qty: 1, vendor: 'Mill', unitCost: 2 }, { sku: 'C', name: 'C', qty: 4 }], nextPONumber);
    const pos = await db.table('purchaseOrders').toArray();
    expect(new Set(n).size).toBe(2);
    expect(pos.map((p: any) => [p.vendorName, p.amount, p.lines.length, p.status]).sort()).toEqual([['', 0, 1, 'Draft'], ['Mill', 5, 2, 'Draft']]);
  });
});

describe('timetable', () => {
  const bench: Station = { id: 'b', name: 'Bench', hours: 2, days: [1, 2, 3, 4, 5], updatedAt: '' }, step = (each: number, p: any = {}) => ({ id: 's', text: 'x', station: 'b', each, ...p });
  const fri = '2027-01-08', ready = (makes: Make[], st = [bench], closed = new Set<string>()) => [...timetable(makes, st, fri, closed).ready.values()];
  it('fits work into the hours there are, skipping days it’s closed', () => {
    expect(ready([M({ steps: [step(12)] })])).toEqual([fri]); // exactly two hours
    expect(ready([M({ steps: [step(13)] })])).toEqual(['2027-01-11']); // over the weekend
    expect(ready([M({ steps: [step(13)] })], [bench], new Set(['2027-01-11']))).toEqual(['2027-01-12']);
    expect(ready([M({ steps: [step(12, { setup: 1 })] })])).toEqual(['2027-01-11']);
    expect(ready([M({ steps: [step(12), { ...step(12), doneAt: 'x' }] })])).toEqual([fri]);
    expect(ready([M({ steps: [step(999, { station: undefined })] })])).toEqual([fri]);
    expect(ready([M({ steps: [step(99999)] })])).toEqual([null]);
    expect(ready([M({ steps: [step(1)] })], [{ ...bench, retired: true }])).toEqual([fri]);
  });
  it('soonest due goes first and two things can’t have the same hour', () => {
    const t = timetable([M({ number: 'late', due: '2027-03-01', steps: [step(12)] }), M({ number: 'soon', due: '2027-01-09', steps: [step(12)] })], [bench], fri);
    expect(Object.fromEntries(t.ready)).toEqual({ soon: fri, late: '2027-01-11' });
    expect([...t.booked.get('b')!.values()]).toEqual([120, 120]);
  });
  it('steps follow each other, only for what’s left, and outside work counts days', () => {
    const saw = { ...bench, id: 'c', name: 'Saw' };
    expect(ready([M({ steps: [step(13), step(1, { station: 'c' })] })], [bench, saw])).toEqual(['2027-01-11']);
    expect(ready([M({ steps: [step(24)], finishes: [{ at: '', good: 5, scrap: 0, minutes: 0, used: [] }] })])).toEqual([fri]);
    expect(ready([M({ outside: { vendor: 'S', costEach: 1, days: 10 }, startedOn: '2027-01-04' }), M({ number: 'x', outside: { vendor: 'S', costEach: 1, days: 1 }, startedOn: '2027-01-04' })])).toEqual(['2027-01-14', fri]);
  });
  it('gives no date when there’s nothing to work one out from', () => {
    const can = (p: any, st = [bench]) => canDate(M(p), st);
    expect([can({ steps: [step(5)] }), can({ outside: { vendor: 'S', costEach: 1, days: 1 } })]).toEqual([true, true]);
    expect([can({}), can({ steps: [step(5, { station: undefined })] }), can({ steps: [step(0)] }), can({ steps: [step(5, { doneAt: 'x' })] }), can({ steps: [step(5)] }, [{ ...bench, retired: true }]), can({ status: 'done', steps: [step(5)] })]).toEqual(Array(6).fill(false));
  });
  it('checks a place’s hours', async () => {
    await expect(saveStation({ name: 'B', hours: 25, days: [1] })).rejects.toThrow(/24/); await expect(saveStation({ name: 'B', hours: 5, days: [] })).rejects.toThrow(/days/); await expect(saveStation({ name: ' ', hours: 5, days: [1] })).rejects.toThrow(/name/);
  });
});
it('numbers run on from the last one this year', () => { expect(nextMakeNumber([{ number: 'MO-2027-0009' }, { number: 'MO-2026-0044' }], 2027)).toBe('MO-2027-0010'); });
