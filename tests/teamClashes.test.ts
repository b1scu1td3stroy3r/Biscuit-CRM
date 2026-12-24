import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { moveStock } from '../packages/storage/src/stockStore';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { autoMerge, paymentClash, withAllPayments } from '../packages/storage/src/sync/invoiceMerge';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { prepareStock, recountStock } from '../packages/storage/src/sync/stockCounts';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row, syncableData, TableSpec } from '../packages/storage/src/sync/tableBridge';
import { combinePayments, sameContents, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const pay = (id: string, amount: number, date = '2026-12-23') => ({ id, date, amount, amountGBP: amount, method: 'Bank transfer' });
const inv = (payments: any[] = [], x: object = {}) => ({
  deleted: false,
  data: { id: 'i1', number: 'INV-0001', customerName: 'Acme', lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatCode: 'standard' }], fxRate: 1, currency: 'GBP', status: payments.length ? 'part_paid' : 'sent', payments, reminders: [], updatedAt: '2026-12-23', ...x } as Record<string, unknown>,
});

describe('payments recorded by two people at once', () => {
  it('are both kept, with the right status, whichever version comes first', () => {
    const a = inv([pay('a', 30)]), b = inv([pay('b', 20)]);
    const m: any = autoMerge([a, b]);
    expect(m.payments.map((p: any) => p.id)).toEqual(['a', 'b']);
    expect(m.status).toBe('part_paid');
    expect(autoMerge([b, a])).toEqual(m);
    expect((autoMerge([inv([pay('a', 100)]), b]) as any).status).toBe('paid'); // 120 including VAT
  });
  it('asks when it could be one payment entered twice, or comes to too much', () => {
    expect(paymentClash([inv([pay('a', 50)]), inv([pay('b', 50, '2026-12-21')])])).toBe('ask');
    expect(paymentClash([inv([pay('a', 100)]), inv([pay('b', 90)])])).toBe('too_much');
    expect(autoMerge([inv([pay('a', 50)]), inv([pay('b', 50)])])).toBeNull();
  });
  it('two equal payments one person already recorded are not questioned', () => {
    const both = [pay('x', 10), pay('y', 10)];
    expect(paymentClash([inv([...both, pay('a', 30)]), inv([...both, pay('b', 20)])])).toBe('add');
  });
  it('leaves real disagreements, deletions and voids to a person', () => {
    expect(autoMerge([inv([pay('a', 30)], { dueDate: '2027-01-01' }), inv([pay('b', 20)], { dueDate: '2027-02-01' })])).toBeNull();
    expect(autoMerge([inv([pay('a', 30)]), inv([], { status: 'void' })])).toBeNull();
    expect(autoMerge([inv([pay('a', 30)]), { deleted: true, data: {} }])).toBeNull();
  });
  it('choosing a version still keeps the other one’s payment', () => {
    const a = inv([pay('a', 30)], { dueDate: 'x' }), b = inv([pay('b', 20)], { dueDate: 'y' });
    const m: any = withAllPayments(a, [a, b]);
    expect([m.dueDate, m.payments.length]).toEqual(['x', 2]);
  });
});

function team() {
  const cloud = new MemoryCloud();
  cloud.createSpace('s', 'Sales', { ann: 'write', bob: 'write', cat: 'read' });
  let t = 1_800_000_000_000;
  return (user: string) => new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-1`, user), () => (t += 1000));
}

describe('combining on real devices', () => {
  it('does not ask about a record two people left the same, but does about a real difference', async () => {
    const dev = team();
    const ann = dev('ann'), bob = dev('bob');
    const acme = { name: 'Acme', stage: 'Lead' };
    for (const id of ['same', 'differs']) ann.put('s', 'contact', id, acme);
    for (const d of [ann, bob]) await d.sync('s');
    ann.put('s', 'contact', 'same', { ...acme, updatedAt: '1' });
    bob.put('s', 'contact', 'same', { ...acme, updatedAt: '2' });
    ann.put('s', 'contact', 'differs', { ...acme, phone: '1' });
    bob.put('s', 'contact', 'differs', { ...acme, phone: '2' });
    await ann.push();
    await bob.push();
    const [ra, rb] = [await ann.pull('s'), await bob.pull('s')];
    await combinePayments(ann, 's', { ...ra, pushed: {} });
    await combinePayments(bob, 's', { ...rb, pushed: {} });
    for (const d of [ann, bob, ann, bob]) await d.sync('s');
    for (const d of [ann, bob]) expect(d.conflicts().map((r) => r.id)).toEqual(['differs']);
  });
  it('never treats a deletion as the same', () => {
    expect(sameContents([{ deleted: true, data: {} }, { deleted: false, data: {} }])).toBe(false);
  });
  it('settles for everyone even if both devices combine at the same moment, and a later edit is no conflict', async () => {
    const dev = team();
    const ann = dev('ann'), bob = dev('bob'), cat = dev('cat');
    ann.put('s', 'invoice', 'i1', inv().data);
    for (const d of [ann, bob, cat]) await d.sync('s');
    ann.put('s', 'invoice', 'i1', inv([pay('a', 30)]).data);
    bob.put('s', 'invoice', 'i1', inv([pay('b', 20)]).data);
    await ann.push();
    await bob.push();
    const [ra, rb] = [await ann.pull('s'), await bob.pull('s')];
    const rc = await cat.sync('s');
    await combinePayments(cat, 's', rc);
    expect(cat.conflicts()).toHaveLength(1); // view only: she writes nothing
    await combinePayments(ann, 's', { ...ra, pushed: {} });
    await combinePayments(bob, 's', { ...rb, pushed: {} });
    for (const d of [ann, bob, cat]) {
      await d.sync('s');
      expect(d.conflicts()).toEqual([]);
      expect((d.get('i1')!.data as any).payments).toHaveLength(2);
    }
    const now = ann.get('i1')!.data;
    ann.put('s', 'invoice', 'i1', { ...now, notes: 'thanks' });
    for (const d of [ann, bob, cat]) await d.sync('s');
    for (const d of [ann, bob, cat]) {
      expect(d.conflicts()).toEqual([]);
      expect(d.get('i1')!.data.notes).toBe('thanks');
    }
  });
});

describe('an edit saved while a sync is running', () => {
  class Table implements LocalTable {
    rows = new Map<unknown, Row>();
    async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
    async add(r: Row) { this.rows.set(r.id, { ...r }); }
    async update(k: unknown, c: Row) { this.rows.set(k, { ...this.rows.get(k)!, ...c }); }
    async remove(k: unknown) { this.rows.delete(k); }
  }
  const SPEC: TableSpec = { entityType: 'purchaseOrder', table: 'purchaseOrders', key: 'text' };
  it.each(['change', 'delete'])('shows as a conflict with a colleague’s %s, never overwriting it', async (kind) => {
    const dev = team();
    const ann = { e: dev('ann'), t: new Table(), m: { known: {} } as BridgeMeta }, bob = { e: dev('bob'), t: new Table(), m: { known: {} } as BridgeMeta };
    const run = async (d: typeof ann, during?: () => Promise<void>) => {
      await recordLocalChanges(d.e, d.t, SPEC, 's', d.m);
      await d.e.sync('s');
      await during?.();
      await applyRemoteChanges(d.e, d.t, SPEC, 's', d.m);
    };
    await ann.t.add({ id: 'PO-1', vendor: 'Acme', amount: 1 });
    await run(ann); await run(bob); await run(ann);
    if (kind === 'change') await ann.t.update('PO-1', { amount: 2 }); else await ann.t.remove('PO-1');
    await run(ann);
    await run(bob, () => bob.t.update('PO-1', { amount: 3 })); // Bob saves just as Ann's change arrives
    await run(bob); await run(ann);
    expect(bob.e.conflicts()).toHaveLength(1);
    expect(ann.e.conflicts()).toHaveLength(1);
  });
});

describe('stock moved by two people at once', () => {
  beforeEach(async () => { await db.inventory.clear(); await db.stockMovements.clear(); });
  const remote = (itemSyncId: string, onHandDelta: number, reservedDelta = 0) => db.stockMovements.add({ id: `r${onHandDelta}${reservedDelta}`, sku: 'BOOT', itemSyncId, type: 'dispatch', onHandDelta, reservedDelta, at: 'now' });
  it('adds up everyone’s movements', async () => {
    await moveStock({ sku: 'BOOT', type: 'opening', onHandDelta: 10, reservedDelta: 0 });
    await prepareStock();
    await moveStock({ sku: 'BOOT', type: 'dispatch', onHandDelta: -3, reservedDelta: 0 });
    const item = (await db.inventory.toArray())[0];
    await remote(item.syncId!, -2);
    expect(await recountStock()).toBe(1);
    expect((await db.inventory.toArray())[0]).toMatchObject({ onHand: 5, availableToSell: 5 });
    expect(await recountStock()).toBe(0);
  });
  it('keeps stock from before movement history, and never shares the count itself', async () => {
    await db.inventory.add({ sku: 'BOOT', name: 'Boot', category: '', binLocation: '', onHand: 40, reserved: 4, availableToSell: 36, status: 'Healthy', updatedAt: '' });
    await prepareStock();
    const item = (await db.inventory.toArray())[0];
    expect(item.countStart).toEqual({ onHand: 40, reserved: 4 });
    await remote(item.syncId!, -5, -4);
    await recountStock();
    expect((await db.inventory.toArray())[0]).toMatchObject({ onHand: 35, reserved: 0 });
    const shared = syncableData(SYNCED_TABLES.find((t) => t.table === 'inventory')!, item);
    expect(Object.keys(shared)).not.toContain('onHand');
  });
  it('works out the count for an item that arrived from a colleague without one', async () => {
    await db.inventory.add({ sku: 'BOOT', name: 'Boot', category: '', binLocation: '', syncId: 's1', countStart: { onHand: 0, reserved: 0 } } as any);
    await remote('s1', 7);
    await recountStock();
    expect((await db.inventory.toArray())[0]).toMatchObject({ onHand: 7, reserved: 0, status: 'Healthy' });
  });
  it('records what really happened when more is released than was reserved', async () => {
    await moveStock({ sku: 'BOOT', type: 'opening', onHandDelta: 10, reservedDelta: 2 });
    await moveStock({ sku: 'BOOT', type: 'release', onHandDelta: 0, reservedDelta: -5 });
    expect((await db.stockMovements.toArray()).reduce((a, m) => a + m.reservedDelta, 0)).toBe(0);
  });
});
