// Two people who each import the same suppliers before they share anything.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ store: null as any }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return shared.store; } } }));

const saved = new Map<string, string>();
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) }); });

const LIST = 'Supplier,Contact,Email,VAT Number\nNorthern Timber,Gary,gary@timber.test,GB1\nApex Fixings,Ann,ann@apex.test,GB2\nCanal Paints,Bo,bo@paints.test,GB3';

function team() {
  const cloud = new MemoryCloud(); cloud.createSpace('co', 'Company', { ann: 'write', bob: 'write', cat: 'write' });
  const kept: Record<string, { ls: [string, string][]; idb: any }> = {};
  const on = async <T,>(u: string, f: (db: any) => Promise<T>): Promise<T> => {
    const k = kept[u] ??= { ls: [['biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: u })], ['biscuit_identity', JSON.stringify({ provider: 'google', email: `${u}@x.test`, name: u, role: 'MD' })]], idb: new IDBFactory() };
    saved.clear(); for (const [a, b] of k.ls) saved.set(a, b);
    vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = k.idb); vi.resetModules();
    const { db } = await import('../packages/storage/src/db'); await db.open(); shared.store = new MemoryLogStore(cloud, u);
    try { return await f(db); } finally { k.ls = [...saved]; db.close(); }
  };
  return {
    on,
    load: (u: string, csv = LIST) => on(u, async () => { const m = await import('../packages/storage/src/importRecords'); return m.importSuppliers(m.parseSuppliersCSV(csv).valid); }),
    sync: (u: string) => on(u, async () => { const t = await import('../packages/storage/src/sync/teamSync'); await t.runTeamSyncNow(); const s = t.teamSyncStatus(); expect(s.error).toBeNull(); return s.conflicts; }),
    suppliers: (u: string) => on(u, async (db) => (await db.table('procurementVendors').toArray()).sort((a: any, b: any) => a.name.localeCompare(b.name))),
  };
}

describe('the same suppliers imported on two computers', () => {
  it('are one each, with one ID, and nobody is asked about them', async () => {
    const t = team();
    await t.load('ann'); await new Promise((r) => setTimeout(r, 5)); await t.load('bob');
    for (const u of ['ann', 'bob', 'ann', 'bob', 'cat']) expect(await t.sync(u)).toEqual([]);
    const ann = await t.suppliers('ann');
    expect(ann.map((v: any) => v.name)).toEqual(['Apex Fixings', 'Canal Paints', 'Northern Timber']);
    for (const u of ['bob', 'cat']) expect((await t.suppliers(u)).map((v: any) => v.id)).toEqual(ann.map((v: any) => v.id));
    // A change to one still reaches everyone.
    await t.on('bob', async (db) => { const [v] = (await db.table('procurementVendors').toArray()).filter((x: any) => x.name === 'Apex Fixings'); await db.table('procurementVendors').update(v.id, { contact: 'Priya' }); });
    for (const u of ['bob', 'ann', 'cat']) expect(await t.sync(u)).toEqual([]);
    for (const u of ['ann', 'cat']) expect((await t.suppliers(u)).map((v: any) => v.contact)).toEqual(['Priya', 'Bo', 'Gary']);
  }, 60_000);

  it('somebody is asked when the two lists disagree', async () => {
    const t = team();
    // Ann puts one right before she shares. Bob's older copy mustn't replace it just because he joins later.
    await t.load('ann'); await t.on('ann', async (db) => { const [v] = (await db.table('procurementVendors').toArray()).filter((x: any) => x.name === 'Northern Timber'); await db.table('procurementVendors').update(v.id, { email: 'accounts@timber.test' }); });
    await t.load('bob');
    await t.sync('ann'); const asked = await t.sync('bob');
    expect(asked.map((c: any) => c.entityType)).toEqual(['vendor']);
    expect(JSON.stringify(asked)).toContain('accounts@timber.test'); expect(JSON.stringify(asked)).toContain('gary@timber.test');
    expect((await t.sync('ann')).map((c: any) => c.entityType)).toEqual(['vendor']);
    for (const u of ['ann', 'bob']) expect(await t.suppliers(u)).toHaveLength(3);
    // Either of them can settle it, for everyone.
    const right = [asked[0], ...asked[0].conflicts].find((v: any) => v.data.email === 'accounts@timber.test');
    await t.on('bob', async () => { const s = await import('../packages/storage/src/sync/teamSync'); await s.resolveConflict(asked[0].id, right.version); });
    for (const u of ['ann', 'bob']) { expect(await t.sync(u)).toEqual([]); expect((await t.suppliers(u)).at(-1).email).toBe('accounts@timber.test'); }
  }, 60_000);

  it('one that was renamed keeps its record when the old name is imported again', async () => {
    const t = team();
    await t.load('ann');
    await t.on('ann', async (db) => { const [v] = (await db.table('procurementVendors').toArray()).filter((x: any) => x.name === 'Apex Fixings'); await db.table('procurementVendors').update(v.id, { name: 'Apex Group' }); });
    expect(await t.load('ann')).toMatchObject({ added: 1 });
    expect((await t.suppliers('ann')).map((v: any) => v.name)).toEqual(['Apex Fixings', 'Apex Group', 'Canal Paints', 'Northern Timber']);
  }, 60_000);
});
