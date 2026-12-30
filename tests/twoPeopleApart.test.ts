// Two people working on the same thing before their computers have shared. Each of these
// went wrong on two Microsoft accounts on 30 December 2026: an order went out twice, project
// costs reached people who can't see the books, and a return's stock didn't follow the answer.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { sayReady } from '../packages/storage/src/sync/lockedDetails';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { mergeOrder } from '../packages/storage/src/sync/orderMerge';

vi.setConfig({ testTimeout: 60_000 });
const shared = vi.hoisted(() => ({ cloud: null as any, user: '' }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return new MemoryLogStore(shared.cloud, shared.user) as any; } } }));

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
async function computer(user: string, role: string) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = user; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const { db } = await import('../packages/storage/src/db'), team = await import('../packages/storage/src/sync/teamSync'), stock = await import('../packages/storage/src/stockStore'), back = await import('../packages/storage/src/goodsBack');
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: `${user}@firm.test`, accountId: user, name: user, role }));
  await db.open();
  const orders = db.table('dispatchOrders');
  const c = {
    user, db, team, orders,
    in: <T>(f: () => Promise<T>) => { enter(); return f(); },
    ok: async () => { enter(); const r = await team.runTeamSyncNow(), s = team.teamSyncStatus(); expect([user, s.error]).toEqual([user, null]); return { ...s, sent: r?.recorded ?? 0 }; },
    share: async (on: boolean) => { enter(); await team.shareLedgerWithTeam(on, 'Standard Accrual', user); },
    cups: async () => { enter(); return (await stock.findItem('CUP'))!.onHand; },
    order: async (id = 'o1') => { enter(); return orders.get(id); },
    pick: async (id = 'o1') => { enter(); const o = await orders.get(id); await orders.put({ ...o, status: 'Picked', items: o.items.map((l: any) => ({ ...l, status: 'Picked' })) }); },
    send: async (id = 'o1') => { enter(); return stock.dispatchOrder(id, user); },
    cancel: async (id = 'o1') => { enter(); return stock.cancelOrder(id, user); },
    bookBack: async (qty: number) => { enter(); return back.bookBack({ orderId: 'o1', lineId: 'x', qty, why: 'Faulty' }); },
    check: async (id: string, good: number) => { enter(); return back.checkBack(id, { good, rest: 'scrap', by: user }); },
    project: async (id: string) => { enter(); const at = new Date().toISOString(); await db.projectCosts.put({ id, name: `Loft ${id}`, price: 2000, expected: 1200, rate: 23.45, parts: {}, other: [], createdAt: at, updatedAt: at } as any); },
    projects: async () => { enter(); return (await db.projectCosts.toArray()).map((x) => x.id).sort(); },
  };
  return c;
}
type Computer = Awaited<ReturnType<typeof computer>>;
const held = () => [...shared.cloud.spaces.get('co').files.values(), ...(shared.cloud.summaries.get('co')?.values() ?? [])].map((f: any) => f.body).join('\n');
const everyone = async (...cs: Computer[]) => { for (let i = 0; i < 3; i++) for (const c of cs) await c.ok(); };
const quiet = async (...cs: Computer[]) => { for (let i = 0; i < 2; i++) for (const c of cs) expect([c.user, (await c.ok()).sent]).toEqual([c.user, 0]); };

let jo: Computer, fin: Computer, sam: Computer;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { jo: 'write', fin: 'write', sam: 'write', old: 'write' });
  jo = await computer('jo', 'MD'); fin = await computer('fin', 'Finance'); sam = await computer('sam', 'Customer Services');
  await everyone(jo, fin, sam);
});
afterEach(() => vi.unstubAllGlobals());

describe('an order two people have in hand', () => {
  beforeEach(async () => {
    await jo.in(async () => {
      await jo.db.inventory.add({ sku: 'CUP', name: 'Cup', category: 'General', binLocation: '', onHand: 100, reserved: 5, availableToSell: 95, status: 'Healthy', updatedAt: '' } as any);
      await jo.orders.put({ id: 'o1', orderNumber: 'ORD-1', customer: 'Cafe', status: 'Ready for Picking', recordedAt: '2026-12-30T10:00:00Z', items: [{ id: 'x', sku: 'CUP', name: 'Cup', quantity: 5, reservedQty: 5, status: 'Reserved' }] });
    });
    await everyone(jo, sam);
  });
  it('stays sent when somebody else was still picking it', async () => {
    await jo.pick(); await sam.pick(); await jo.send(); // Sam hasn't heard
    await everyone(jo, sam);
    for (const c of [jo, sam]) { expect((await c.order()).status).toBe('Dispatched'); expect(await c.cups()).toBe(95); expect((await c.ok()).conflicts).toEqual([]); }
    await quiet(jo, sam);
  });
  it('takes the stock once when both of them send it', async () => {
    await jo.pick(); await everyone(jo, sam); await jo.send(); await sam.send();
    await everyone(jo, sam);
    for (const c of [jo, sam]) { expect((await c.order()).status).toBe('Dispatched'); expect(await c.cups()).toBe(95); expect((await c.ok()).conflicts).toEqual([]); }
    await quiet(jo, sam);
  });
  it('can’t be sent again or cancelled if an older version comes back', async () => {
    await jo.pick(); const was = await jo.order(); await jo.send();
    await jo.in(() => jo.orders.put({ ...was, status: 'Picked' }));
    await expect(jo.cancel()).rejects.toThrow('already been sent');
    expect((await jo.send()).status).toBe('Dispatched'); expect(await jo.cups()).toBe(95);
  });
  it('the same goes for one sent before this, when the movement had no name', async () => {
    await jo.pick(); const was = await jo.order(); await jo.send();
    await jo.in(async () => { const m = (await jo.db.stockMovements.toArray()).find((x) => x.type === 'dispatch')!; await jo.db.stockMovements.delete(m.id); await jo.db.stockMovements.add({ ...m, id: 'random', syncId: undefined } as any); await jo.orders.put({ ...was, status: 'Picked' }); });
    await jo.send(); expect(await jo.cups()).toBe(95);
  });
  it('puts the count right once somebody chooses between two answers about a return', async () => {
    await jo.pick(); await jo.send(); const g = await jo.bookBack(3); await everyone(jo, sam);
    await jo.check(g.id, 2); await sam.check(g.id, 3); await everyone(jo, sam);
    expect([await jo.cups(), await sam.cups()]).toEqual([98, 98]); // Sam's 3, until somebody says
    for (const good of [2, 3, 2]) {
      const c = (await jo.ok()).conflicts.find((x) => x.entityType === 'goodsBack');
      if (c) { const v = [c, ...c.conflicts].find((x) => (x.data as any).good === good)!; await jo.in(() => jo.team.resolveConflict(c.id, v.version!)); }
      else await jo.in(async () => { await jo.db.goodsBack.update(g.id, { good }); });
      await everyone(jo, sam);
      expect([good, await jo.cups(), await sam.cups()]).toEqual([good, 95 + good, 95 + good]);
    }
    await everyone(jo, sam); await quiet(jo, sam);
  });
});

describe('merging an order', () => {
  const o = (more: object) => ({ deleted: false, data: { id: 'o', orderNumber: 'N', customer: 'Cafe', status: 'Picked', items: [{ id: 'x', sku: 'CUP', name: 'Cup', quantity: 5, status: 'Picked' }], ...more } as any });
  const sent = (more: object = {}) => o({ status: 'Dispatched', dispatchedAt: '2026-12-30T12:00:00Z', items: [{ id: 'x', sku: 'CUP', name: 'Cup', quantity: 5, status: 'Dispatched' }], ...more });
  it('keeps the one that was sent, whatever order they come in', () => { for (const v of [[o({}), sent()], [sent(), o({})]]) expect(mergeOrder(v)?.status).toBe('Dispatched'); });
  it('leaves a person to decide when it matters', () => {
    expect(mergeOrder([o({}), o({ status: 'Ready for Picking' })])).toBeNull(); // nobody's sent it
    expect(mergeOrder([sent(), o({ status: 'Cancelled' })])).toBeNull();
    expect(mergeOrder([sent(), { deleted: true, data: {} }])).toBeNull();
    expect(mergeOrder([sent(), o({ items: [{ id: 'x', sku: 'CUP', name: 'Cup', quantity: 9, status: 'Picked' }] })])).toBeNull(); // a different amount
    expect(mergeOrder([sent(), o({ customer: 'Hotel' })])).toBeNull();
    expect(mergeOrder([sent({ trackingCode: 'A' }), sent({ trackingCode: 'B' })])).toBeNull();
  });
});

describe('project costs', () => {
  it('go nowhere while the accounts aren’t shared', async () => {
    await jo.project('p1'); await everyone(jo, fin, sam);
    expect([await jo.projects(), await fin.projects(), await sam.projects()]).toEqual([['p1'], [], []]);
    expect(held()).not.toMatch(/projectCost|23\.45|Loft/);
  });
  it('go with the books when they are, and come back when that’s switched off', async () => {
    await jo.project('p1'); await fin.project('p2'); await everyone(jo, fin, sam);
    await jo.share(true); await everyone(jo, fin, sam);
    for (const c of [fin, sam]) if (c.team.teamSyncStatus().ledgerAsk) await c.in(() => c.team.agreeToShareLedger());
    await everyone(jo, fin, sam);
    for (const c of [jo, fin, sam]) expect(await c.projects()).toEqual(['p1', 'p2']);
    await quiet(jo, fin, sam);
    await jo.share(false); await everyone(jo, fin, sam);
    expect([await jo.projects(), await fin.projects()]).toEqual([['p1', 'p2'], ['p1', 'p2']]); // whoever does the accounts keeps theirs
    expect(await sam.projects()).toEqual([]);
    await quiet(jo, fin, sam);
    // And on again: the same two, not four.
    await jo.share(true); await everyone(jo, fin, sam);
    for (const c of [fin, sam]) if (c.team.teamSyncStatus().ledgerAsk) await c.in(() => c.team.agreeToShareLedger());
    await everyone(jo, fin, sam);
    for (const c of [jo, fin, sam]) expect(await c.projects()).toEqual(['p1', 'p2']);
    await quiet(jo, fin, sam);
  });
  it('that an older version sent to everybody go from people who can’t see the books, and nobody loses their own', async () => {
    const store = new MemoryLogStore(shared.cloud, 'old'), old = new SyncEngine(store, newSyncState('old-computer'));
    await old.pull('co'); sayReady(old, 'co');
    old.put('co', 'projectCost', 's-1', { id: 'p9', name: 'Loft p9', rate: 23.45, parts: {}, other: [], createdAt: '', updatedAt: '' }); expect((await old.push()).errors).toEqual({});
    await sam.in(() => sam.db.projectCosts.put({ id: 'p9', name: 'Loft p9', rate: 23.45, parts: {}, other: [], createdAt: '', updatedAt: '', syncId: 's-1', synced: true } as any)); // as it was left there
    await everyone(jo, sam);
    expect(await sam.projects()).toEqual([]);
    await old.pull('co'); expect(old.get('s-1')?.deleted).toBeFalsy(); // the older one would delete it from the computer it was made on
  });
});
