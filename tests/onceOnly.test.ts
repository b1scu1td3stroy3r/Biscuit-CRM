import { believe } from '../packages/storage/src/sync/whoChanged';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { loadDepartmentExtraTabs, saveDepartmentExtraTabs } from '../lib/departmentConfig';
import { db } from '../packages/storage/src/db';
import { followDepartmentTools } from '../packages/storage/src/sync/departmentToolsSync';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

// Found on 27 Dec 2026 with two people on real accounts: each computer gives a
// record its own random sync ID, so a movement with a fixed ID was still counted twice.

class Rows implements LocalTable {
  rows = new Map<string, Row>();
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(r: Row) { if (this.rows.has(r.id)) throw new Error('ID in use'); this.rows.set(r.id, { ...r }); }
  async update(k: unknown, c: Row) { const m: Row = { ...this.rows.get(String(k)), ...c }; for (const [f, v] of Object.entries(c)) if (v === undefined) delete m[f]; this.rows.set(String(k), m); }
  async remove(k: unknown) { this.rows.delete(String(k)); }
}
const team = (...names: string[]) => {
  const cloud = new MemoryCloud(), clock = { t: 1_700_000_000_000 };
  cloud.createSpace('co', 'Company', Object.fromEntries(names.map((n) => [n, 'write' as const])));
  return names.map((n) => ({ engine: new SyncEngine(new MemoryLogStore(cloud, n), newSyncState(`${n}-pc`, n), () => (clock.t += 1000)), local: new Rows(), meta: { known: {} } as BridgeMeta }));
};
const MOVES = SYNCED_TABLES.find((t) => t.table === 'stockMovements')!;
const run = async (d: ReturnType<typeof team>[number]) => { const n = await recordLocalChanges(d.engine, d.local, MOVES, 'co', d.meta); await d.engine.sync('co'); await applyRemoteChanges(d.engine, d.local, MOVES, 'co', d.meta); return n; };
const used = (by: string, qty = -6) => ({ id: 'make-m1-0-EGGS', sku: 'EGGS', type: 'used', onHandDelta: qty, reservedDelta: qty, by, at: `2026-12-27T19:40:0${by.length}Z` });
const total = (d: ReturnType<typeof team>[number]) => [...d.local.rows.values()].reduce((t, r) => t + r.onHandDelta, 0);

describe('a movement that must only happen once', () => {
  it('recorded on two computers that were offline, it counts once on both, and on a third that gets both together', async () => {
    const [a, b, c] = team('ann', 'bob', 'cat');
    await a.local.add(used('ann')); await b.local.add(used('bobby'));
    for (let i = 0; i < 3; i++) for (const d of [a, b]) await run(d);
    await run(c);
    for (let i = 0; i < 2; i++) for (const d of [a, b, c]) await run(d);
    expect([a, b, c].map((d) => [d.local.rows.size, total(d)])).toEqual([[1, -6], [1, -6], [1, -6]]);
    expect([a, b, c].map((d) => d.engine.conflicts().length)).toEqual([0, 0, 0]); // nobody is asked about it
    expect(await Promise.all([a, b, c].map(run))).toEqual([0, 0, 0]); // and it settles: nothing goes back and forth
  });
  it('ends up the same everywhere even if they typed different amounts', async () => {
    const [a, b, c] = team('ann', 'bob', 'cat');
    await a.local.add(used('ann', -6)); await b.local.add(used('bobby', -5));
    for (let i = 0; i < 5; i++) for (const d of [a, b, c]) await run(d);
    expect([a, b, c].map((d) => d.local.rows.size)).toEqual([1, 1, 1]);
    expect(new Set([a, b, c].map(total)).size).toBe(1);
    expect(await Promise.all([a, b, c].map(run))).toEqual([0, 0, 0]);
  });
  it('two real movements are still two', async () => {
    const [a, b] = team('ann', 'bob');
    await a.local.add({ ...used('ann'), id: 'x1' }); await b.local.add({ ...used('bobby'), id: 'x2' });
    for (let i = 0; i < 3; i++) for (const d of [a, b]) await run(d);
    expect([a, b].map(total)).toEqual([-12, -12]);
  });
});

describe('a department’s extra tools', () => {
  const store = new Map<string, string>(), as = (role: string) => store.set('biscuit_identity', JSON.stringify({ provider: 'local', email: '', name: 'Me', personal: false, role, roleSource: 'chosen' }));
  beforeEach(async () => { await db.settings.clear(); store.clear(); vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) }); });
  afterEach(() => vi.unstubAllGlobals());
  const follow = (e: any) => followDepartmentTools(e, 'co', true, believe(e, 'co', 'departmentTools', undefined));
  it('reach that department’s computers, from the MD or IT only', async () => {
    const [md, staff] = team('md', 'staff');
    as('MD'); await saveDepartmentExtraTabs({ 'Customer Services': ['making'] });
    expect(await follow(md.engine)).toBe(false); await md.engine.sync('co');
    await db.settings.clear(); as('Customer Services'); await staff.engine.sync('co');
    expect(await follow(staff.engine)).toBe(true);
    expect(await loadDepartmentExtraTabs()).toEqual({ 'Customer Services': ['making'] });
    expect(await follow(staff.engine)).toBe(false);
    // Someone else's own change doesn't go to the team, and the team's comes back.
    await db.settings.put({ key: 'department_extra_tabs', value: { Sales: ['making'] }, updatedAt: '2099-01-01T00:00:00Z' } as any);
    expect(await follow(staff.engine)).toBe(true);
    expect(await loadDepartmentExtraTabs()).toEqual({ 'Customer Services': ['making'] });
  });
  it('can’t open anything sensitive, whatever arrives', async () => {
    const [md] = team('md'); as('Sales');
    md.engine.put('co', 'departmentTools', 'department-tools', { at: '2026-12-27', tools: { Sales: ['finance', 'roster', 'management', 'making', 7], HR: 'all' } });
    await follow(md.engine);
    expect(await loadDepartmentExtraTabs()).toEqual({ Sales: ['making'] });
  });
});
