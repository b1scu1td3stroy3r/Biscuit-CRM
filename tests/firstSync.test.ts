// A long first sync: fetching several files at once, carrying on after an interruption, and slowing down when asked.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail } from '../packages/storage/src/contract/types';
import { newSyncState, READ_AT_ONCE, SyncEngine } from '../packages/storage/src/sync/engine';
import { httpError } from '../packages/storage/src/sync/http';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { inParts, sumUp } from '../packages/storage/src/sync/summary';
import type { BatchRef } from '../packages/storage/src/sync/types';

const shared = vi.hoisted(() => ({ store: null as any }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return shared.store; } } }));

const stamp = (n: number, device: string) => `${String(1_800_000_000_000 + n).padStart(15, '0')}-000000-${device}`;
const contact = (n: number, more = {}) => ({ name: `Customer ${n}`, email: `c${n}@example.com`, accountNumber: `A${n}`, ...more });

/** A space where each device has written `each` files, one new customer in every file. */
function busy(devices: number, each: number) {
  const cloud = new MemoryCloud();
  cloud.createSpace('co', 'Company', { me: 'write' });
  let n = 0;
  for (let d = 0; d < devices; d++) for (let seq = 1; seq <= each; seq++) add(cloud, `dev${d}`, seq, `id-${n}`, ++n, null, contact(n));
  return cloud;
}
function add(cloud: MemoryCloud, device: string, seq: number, id: string, n: number, base: string | null, data: any, author = `who-${device}`) {
  const version = stamp(n, device);
  cloud.plant('co', device, seq, author, { format: 'biscuit-changes', formatVersion: 1, deviceId: device, seq, createdAt: '', changes: [{ mutationId: `m-${device}-${seq}`, entityType: 'contact', id, op: 'put', baseVersion: base, version, data }] });
  return version;
}

/** Counts reads, takes a moment over each, and can be made to fail. */
class Watched extends MemoryLogStore {
  reads: string[] = [];
  now = 0;
  most = 0;
  before?: (ref: BatchRef, nth: number) => any;
  async readBatch(space: string, ref: BatchRef) {
    this.reads.push(`${ref.deviceId}/${ref.seq}`);
    const nth = this.reads.length;
    this.most = Math.max(this.most, ++this.now);
    try {
      await new Promise((r) => setTimeout(r, (nth * 7) % 5)); // later ones can finish first
      const instead = this.before?.(ref, nth);
      return instead ?? (await super.readBatch(space, ref));
    } finally { this.now--; }
  }
}
const engineFor = (store: any) => new SyncEngine(store, newSyncState('mine', 'me'), () => 1_900_000_000_000);

describe('fetching several files at once', () => {
  it('fetches a few at a time, each once, and ends up the same as one by one', async () => {
    const cloud = busy(4, 12);
    const store = new Watched(cloud, 'me');
    const fast = engineFor(store);
    await fast.sync('co');
    expect(store.most).toBe(READ_AT_ONCE);
    expect(new Set(store.reads).size).toBe(48);
    expect(store.reads).toHaveLength(48);
    expect(fast.list()).toHaveLength(48);

    // One by one, by hand: the same records and the same positions.
    const slow = engineFor(new MemoryLogStore(cloud, 'me'));
    await slow.sync('co');
    expect(fast.exportState()).toEqual(slow.exportState());
    expect(fast.exportState().cursors.co).toMatchObject({ dev0: 12, dev3: 12 });
  });

  it('a file that fails stops that device there, and nothing after it is applied', async () => {
    const cloud = busy(2, 10);
    const store = new Watched(cloud, 'me');
    store.before = (ref) => (ref.deviceId === 'dev0' && ref.seq === 4 ? fail('provider_outage', 'Down.') : undefined);
    const e = engineFor(store);
    const report = await e.sync('co');
    expect(e.exportState().cursors.co).toMatchObject({ dev0: 3, dev1: 10 });
    expect(report.errors.co.kind).toBe('provider_outage');
    store.before = undefined;
    await e.sync('co');
    expect(e.list()).toHaveLength(20);
  });

  it('never fetches files after a missing number, or from the wrong account', async () => {
    const cloud = busy(1, 3);
    add(cloud, 'dev0', 5, 'late', 90, null, contact(90));
    add(cloud, 'dev1', 1, 'ok', 91, null, contact(91));
    const store = new Watched(cloud, 'me');
    const e = engineFor(store);
    await e.sync('co');
    add(cloud, 'dev1', 2, 'forged', 92, null, contact(92), 'someone-else');
    add(cloud, 'dev1', 3, 'real', 93, null, contact(93));
    store.reads = [];
    const report = await e.sync('co');
    expect(store.reads).toEqual(['dev1/3']);
    expect(report.rejectedBatches).toHaveLength(1);
    expect([e.get('forged'), e.get('late'), !!e.get('real')]).toEqual([undefined, undefined, true]);
  });

  it('a lost connection part way is reported once, with nothing left unhandled', async () => {
    const store = new Watched(busy(1, 20), 'me');
    store.before = (_, nth) => { if (nth >= 5) throw new Error('Failed to fetch'); };
    await expect(engineFor(store).sync('co')).rejects.toThrow('Failed to fetch');
    await new Promise((r) => setTimeout(r, 20));
  });

  it('stops asking as soon as the storage says to slow down', async () => {
    const store = new Watched(busy(10, 30), 'me');
    store.before = (_, nth) => (nth > 20 ? fail('quota', 'Slow down (429)', { retryAfterMs: 120_000 }) : undefined);
    const e = engineFor(store);
    const report = await e.sync('co');
    expect(report.errors.co).toMatchObject({ kind: 'quota', retryAfterMs: 120_000 });
    expect(store.reads.length).toBeLessThanOrEqual(20 + READ_AT_ONCE);
    expect(e.list()).toHaveLength(20); // what arrived is kept
  });
});

describe('SharePoint’s two ways of saying slow down', () => {
  const kind = async (status: number, headers = {}) => (await httpError(new Response('{}', { status, headers }), 'Reading')).error;
  it('a 503 with a wait counts, and one without is still an outage', async () => {
    expect(await kind(503, { 'retry-after': '90' })).toMatchObject({ kind: 'quota', retryAfterMs: 90_000 });
    expect((await kind(503))!.kind).toBe('provider_outage');
    expect(await kind(429, { 'retry-after': '30' })).toMatchObject({ kind: 'quota', retryAfterMs: 30_000 });
  });
});

describe('the app, when a first sync is interrupted', () => {
  let team: typeof import('../packages/storage/src/sync/teamSync');
  let db: any, cloud: MemoryCloud, store: Watched;
  const saved = new Map<string, string>();
  const use = (spaceId = 'co') => saved.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId, spaceName: 'Company', actor: 'me' }));
  const kept = () => db.syncState.where('key').startsWith('got|').count();
  const drop = (from: number) => { store.before = (_, nth) => { if (nth > from) throw new Error('Failed to fetch'); }; };
  const again = () => { store = shared.store = new Watched(cloud, 'me'); };

  beforeEach(async () => {
    saved.clear();
    use();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
    vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = new IDBFactory() as any);
    vi.resetModules();
    team = await import('../packages/storage/src/sync/teamSync');
    ({ db } = await import('../packages/storage/src/db'));
    await db.open();
    cloud = busy(3, 100);
    again();
  });

  it('carries on from the files it already has, then tidies them away', async () => {
    drop(250);
    await team.runTeamSyncNow();
    expect(team.teamSyncStatus().error).toBe('Failed to fetch');
    expect(await kept()).toBeGreaterThanOrEqual(200);
    expect(await db.contacts.count()).toBe(0); // never half a merge

    again();
    await team.runTeamSyncNow();
    expect(store.reads.length).toBeLessThanOrEqual(50 + READ_AT_ONCE); // only what hadn't arrived
    expect(await db.contacts.count()).toBe(300);
    expect(await kept()).toBe(0);
  });

  it('starts from colleagues’ summaries, with every customer in place', async () => {
    const list = await new MemoryLogStore(cloud, 'me').listBatches('co');
    for (const d of ['dev0', 'dev1', 'dev2']) {
      const changes = [];
      for (const f of list.value!.filter((x) => x.deviceId === d)) changes.push(...((await new MemoryLogStore(cloud, 'me').readBatch('co', f)).value as any).changes);
      const all = cloud.summaries.get('co') ?? new Map();
      for (const p of inParts(d, 100, sumUp(d, changes))) all.set(`${d}/100/${p.part}/${p.parts}`, { author: `who-${d}`, body: JSON.stringify(p) });
      cloud.summaries.set('co', all);
    }
    await team.runTeamSyncNow();
    expect([store.reads.length, await db.contacts.count(), team.teamSyncStatus().error]).toEqual([0, 300, null]);
  });

  it('sums up its own changes once there are enough, and remembers that it has', async () => {
    cloud = new MemoryCloud(); cloud.createSpace('co', 'Company', { me: 'write' }); again();
    await db.contacts.add(contact(1));
    for (let i = 0; i < 101; i++) { await db.contacts.where('email').equals('c1@example.com').modify({ phone: String(i) }); await team.runTeamSyncNow(); }
    const files = [...cloud.summaries.get('co')!];
    expect(files).toHaveLength(1);
    expect(files[0][0]).toMatch(/\/100\/1\/1$/);
    const row = await db.syncState.where('key').startsWith('team:').first();
    expect(row.value.engine.summarised).toEqual({ co: 100 });
    expect(team.teamSyncStatus()).toMatchObject({ error: null, stopped: null });
  }, 60_000);

  it('an everyday sync keeps nothing', async () => {
    await team.runTeamSyncNow();
    const put = vi.spyOn(db.syncState, 'bulkPut');
    add(cloud, 'dev0', 101, 'one-more', 999, null, contact(999));
    await team.runTeamSyncNow();
    expect(await db.contacts.count()).toBe(301);
    expect(put).not.toHaveBeenCalled();
  });

  it('a customer deleted after an interruption still clashes with a colleague’s unseen edit', async () => {
    await team.runTeamSyncNow();
    const mine = await db.contacts.where('email').equals('c1@example.com').first();
    // A colleague changes customer 1, among enough other changes for some to be kept.
    add(cloud, 'dev0', 101, 'id-0', 2_000, stamp(1, 'dev0'), contact(1, { phone: '01925 000000' }));
    for (let i = 0; i < 150; i++) add(cloud, 'dev1', 101 + i, `more-${i}`, 3_000 + i, null, contact(3_000 + i));
    again();
    drop(140);
    await team.runTeamSyncNow();
    expect(await kept()).toBeGreaterThan(0);
    await db.contacts.delete(mine.id);
    again();
    await team.runTeamSyncNow();
    expect(team.teamSyncStatus().conflicts.map((c) => c.id)).toContain('id-0');
  });

  it('someone taken out of the space gets nothing from what was kept', async () => {
    drop(250);
    await team.runTeamSyncNow();
    cloud.share('co', 'me', null);
    again();
    await team.runTeamSyncNow();
    expect([store.reads.length, await db.contacts.count()]).toEqual([0, 0]);
  });

  it('a file under the same number from someone else isn’t taken for the one kept', async () => {
    drop(250);
    await team.runTeamSyncNow();
    add(cloud, 'dev0', 1, 'id-0', 1, null, contact(1, { name: 'Different' }), 'another-account');
    again();
    await team.runTeamSyncNow();
    expect(store.reads).toContain('dev0/1');
  });

  it('files kept for a space no longer in use are removed', async () => {
    drop(250);
    await team.runTeamSyncNow();
    cloud.createSpace('new', 'New', { me: 'write' });
    use('new');
    again();
    await team.runTeamSyncNow();
    expect(await kept()).toBe(0);
  });

  it('a full disk doesn’t stop the sync', async () => {
    vi.spyOn(db.syncState, 'bulkPut').mockRejectedValue(new Error('QuotaExceededError'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await team.runTeamSyncNow();
    expect(await db.contacts.count()).toBe(300);
  });

  it('shows how far it has got, and stops showing it at the end', async () => {
    const seen: any[] = [];
    const off = team.onTeamSyncStatus((s) => { if (s.progress) seen.push(s.progress); });
    await team.runTeamSyncNow();
    off();
    expect(seen.at(-1)).toEqual({ done: 275, total: 300 });
    expect(team.teamSyncStatus().progress).toBeNull();
  });

  it('waits as long as the storage asked, uses what arrived, and doesn’t say sharing has stopped', async () => {
    let now = 1_900_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      store.before = (_, nth) => (nth > 150 ? fail('quota', 'Too many (429)', { retryAfterMs: 120_000 }) : undefined);
      await team.runTeamSyncNow();
      expect(team.teamSyncStatus()).toMatchObject({ error: expect.stringMatching(/Google Drive has asked Biscuit CRM to slow down/), stopped: null });
      expect(await db.contacts.count()).toBe(150);
      expect(store.reads.length).toBeLessThanOrEqual(150 + READ_AT_ONCE); // not asked again once told to wait
      again();
      now += 119_000;
      expect(await team.runTeamSyncNow()).toBeNull();
      expect(store.reads).toHaveLength(0);
      now += 2_000;
      store.before = (_, nth) => (nth > 50 ? fail('quota', 'Too many (429)', { retryAfterMs: 1_000 }) : undefined);
      await team.runTeamSyncNow(); // a second time, still getting somewhere
      expect([await db.contacts.count(), team.teamSyncStatus().stopped]).toEqual([200, null]);
      again();
      now += 2_000;
      await team.runTeamSyncNow();
      expect(await db.contacts.count()).toBe(300);
      expect(team.teamSyncStatus().error).toBeNull();
    } finally { vi.restoreAllMocks(); }
  });
});
