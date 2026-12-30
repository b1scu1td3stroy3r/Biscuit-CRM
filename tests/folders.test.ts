// Every kind of record names its shared folder, and none can go to the wrong one.
import { isGuarded } from '../packages/storage/src/sync/whoChanged';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { ALL_FOLDERS, Folder, FOLDER_OF, folderOf } from '../packages/storage/src/sync/folders';
import { LEDGER_TABLES } from '../packages/storage/src/sync/ledgerSync';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, recordLocalChanges, shareMissing, TableSpec, withdrawPrivate } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const src = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? src(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
const files = src('packages/storage/src').map((f) => [f, readFileSync(f, 'utf8')] as const);

describe('the list', () => {
  it('has every table that’s shared', () => {
    expect([...SYNCED_TABLES, ...LEDGER_TABLES].map((t) => t.entityType).filter((k) => !FOLDER_OF.has(k)), 'Add these to sync/folders.ts, and think about who should receive them').toEqual([]);
  });
  it('has everything else that’s sent, wherever it’s written', () => {
    // engine.put(space, KIND, …), where KIND is a constant with the name in it.
    const named = new Map(files.flatMap(([, t]) => [...t.matchAll(/\b([A-Z][A-Z_]+) = '([a-zA-Z]+)'/g)].map((m) => [m[1], m[2]] as const)));
    const kinds = files.flatMap(([f, t]) => [...t.matchAll(/engine\.put\([^,]+, ('?[\w.[\]]+'?),/g)].map((m) => [f, m[1]] as const));
    expect(kinds.length).toBeGreaterThan(15);
    const missing = kinds.filter(([, k]) => /^[A-Z_]+$/.test(k) || k.startsWith("'")).map(([f, k]) => [f, k.startsWith("'") ? k.slice(1, -1) : named.get(k) ?? k]).filter(([, k]) => !FOLDER_OF.has(k));
    expect(missing).toEqual([]);
    for (const k of ['chatGrant', 'lockGrant']) { expect(named.size && [...named.values()]).toContain(k); expect(FOLDER_OF.has(k)).toBe(true); } // SORTS[sort].type
    // The rest take the kind from a record or a table that's already on it, or (`kind`) from the three in whoChanged.ts.
    for (const k of ['businessDetails', 'businessSetup', 'vatNumber']) expect([isGuarded(k), FOLDER_OF.has(k)]).toEqual([true, true]);
    expect([...new Set(kinds.map(([, k]) => k).filter((k) => !/^[A-Z_]+$/.test(k) && !k.startsWith("'")))].sort()).toEqual(['SORTS[sort].type', 'kind', 'r.entityType', 'spec.entityType', 'type']);
  });
  it('keeps the books and bank details in Money', () => {
    expect([...FOLDER_OF].filter(([, f]) => f === 'money').map(([k]) => k).sort()).toEqual(['bankLine', 'bankRule', 'bankVote', 'booksOnly', 'giftAidClaim', 'journalEntry', 'ledgerSharing', 'projectCost', 'transaction']);
  });
  it('stops at a kind it doesn’t know, rather than guess', () => { expect(() => folderOf('somethingNew')).toThrow(/folders\.ts/); expect(() => folderOf('constructor')).toThrow(); });
  it('is what every engine the app makes goes by', () => {
    const t = readFileSync('packages/storage/src/sync/teamSync.ts', 'utf8');
    expect(t.match(/new SyncEngine\(/g)).toHaveLength(1);
    expect(files.filter(([f, x]) => /new SyncEngine\(/.test(x) && !/teamSync\.ts$/.test(f)).map(([f]) => f)).toEqual([]);
  });
});

describe('two folders', () => {
  const table = (rows: any[]) => ({ rows, all: async () => rows, add: async (r: any) => { rows.push(r); }, update: async (k: any, c: any) => { Object.assign(rows.find((r) => r.id === k), c); }, remove: async (k: any) => { rows.splice(rows.findIndex((r) => r.id === k), 1); } });
  const BILLS: TableSpec = { entityType: 'transaction', table: 'financialTransactions', key: 'text', isPrivate: (t) => t.category === 'Payroll' }, ORDERS: TableSpec = { entityType: 'purchaseOrder', table: 'purchaseOrders', key: 'text' };
  const setup = () => {
    const cloud = new MemoryCloud(), all = { fin: 'write', sal: 'write' } as const;
    cloud.createSpace('every', 'Everyone', { ...all }); cloud.createSpace('money', 'Money', { fin: 'write' });
    const engine = (user: string, id: string, space: string, folders: readonly Folder[]) => { const e = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(id, user)); e.holds = (s, k) => s === space && folders.includes(folderOf(k)); return e; };
    const words = (space: string) => [...cloud.spaces.get(space)!.files.values()].map((f) => f.body).join('');
    return { cloud, engine, words };
  };

  it('sends each table only to its own, however it’s asked', async () => {
    const { engine, words } = setup(), every = engine('fin', 'a', 'every', ['everyone']), money = engine('fin', 'b', 'money', ['money']);
    const bills = table([{ id: 'b1', note: 'SECRET' }]), orders = table([{ id: 'p1', note: 'ORDER' }]);
    for (let round = 0; round < 3; round++) {
      for (const [e, space] of [[every, 'every'], [money, 'money'], [every, 'money'], [money, 'every']] as const) for (const [spec, t] of [[BILLS, bills], [ORDERS, orders]] as const) {
        const meta = { known: {} };
        await withdrawPrivate(e, t, spec, space, meta, true); await recordLocalChanges(e, t, spec, space, meta); await shareMissing(e, t, spec, space, meta);
      }
      await every.push(); await money.push();
      bills.rows[0].note += '!'; orders.rows[0].note += '!';
    }
    expect(words('every')).toContain('ORDER'); expect(words('every')).not.toContain('SECRET');
    expect(words('money')).toContain('SECRET'); expect(words('money')).not.toContain('ORDER');
  });
  it('refuses one sent directly', () => {
    const { engine } = setup(), every = engine('fin', 'a', 'every', ['everyone']);
    expect(() => every.put('every', 'transaction', 'x', {})).toThrow(/wrong shared folder/);
    expect(() => every.remove('every', 'bankVote', 'x')).toThrow(/wrong shared folder/);
    expect(() => every.put('money', 'contact', 'x', {})).toThrow(/wrong shared folder/);
    expect(every.exportState()).toMatchObject({ outbox: {}, records: {} });
  });
  it('takes nothing from the wrong one, such as a bill sent by an old version', async () => {
    const { cloud, engine } = setup(), old = new SyncEngine(new MemoryLogStore(cloud, 'sal'), newSyncState('old', 'sal'));
    old.put('every', 'transaction', 'b9', { id: 'b9', note: 'from an old version' }); await old.push();
    const e = engine('fin', 'a', 'every', ['everyone']), bills = table([]); await e.sync('every');
    expect(await applyRemoteChanges(e, bills, BILLS, 'every', { known: {} })).toEqual({ added: 0, updated: 0, removed: 0 }); expect(bills.rows).toEqual([]);
  });
  it('leaves wages alone when it’s the other folder’s turn', async () => {
    const { engine } = setup(), row = { id: 'w1', category: 'Payroll', syncId: 's1', synced: true }, bills = table([{ ...row }]);
    expect(await withdrawPrivate(engine('fin', 'a', 'every', ['everyone']), bills, BILLS, 'every', { known: { s1: true } }, false)).toBe(0); expect(bills.rows).toEqual([row]);
  });
  it('one folder still holds everything', async () => {
    const { engine, words } = setup(), e = engine('fin', 'a', 'every', ALL_FOLDERS), meta = { known: {} };
    await recordLocalChanges(e, table([{ id: 'b1', note: 'BILL' }]), BILLS, 'every', meta); await recordLocalChanges(e, table([{ id: 'p1', note: 'ORDER' }]), ORDERS, 'every', meta); await e.push();
    expect(words('every')).toMatch(/BILL[^]*ORDER/);
  });
});
