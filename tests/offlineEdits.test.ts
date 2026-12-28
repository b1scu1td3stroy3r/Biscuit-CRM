// What's changed with no internet, or as a sync is cut off, still reaches everyone.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ cloud: null as any, down: false, user: 'me' }));
// SharePoint and Google Drive throw when there's no internet, rather than answering.
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() {
  return new Proxy(new MemoryLogStore(shared.cloud, shared.user), { get: (s: any, k) => (typeof s[k] !== 'function' ? s[k] : async (...a: unknown[]) => { if (shared.down) throw new TypeError('Failed to fetch'); return s[k](...a); }) }) as any;
} } }));

interface Computer { team: typeof import('../packages/storage/src/sync/teamSync'); db: typeof import('../packages/storage/src/db')['db'] }
const m = new Map<string, string>();
/** Somebody's own computer, with a database to itself. */
async function computer(user: string): Promise<Computer & { run: () => Promise<any>; phone: () => Promise<string | undefined>; set: (phone: string) => Promise<void> }> {
  vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = new IDBFactory() as any);
  vi.resetModules();
  const team = await import('../packages/storage/src/sync/teamSync'), { db } = await import('../packages/storage/src/db');
  await db.open();
  const first = async () => (await db.contacts.toArray())[0];
  return {
    team, db,
    run: async () => { shared.user = user; await team.runTeamSyncNow(); return team.teamSyncStatus(); },
    phone: async () => (await first())?.phone,
    set: async (phone) => { await db.contacts.update((await first()).id!, { phone, updatedAt: new Date().toISOString() }); },
  };
}

beforeEach(() => {
  m.clear(); shared.down = false; shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { a: 'write', b: 'write' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
  m.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: 'x' }));
});
const pair = async () => {
  const a = await computer('a');
  await a.db.contacts.add({ name: 'Ben Hedge', email: 'ben@example.com', phone: '1', stage: 'Lead', createdAt: '', updatedAt: '' } as any);
  await a.run();
  const b = await computer('b');
  await b.run();
  expect(await b.phone()).toBe('1');
  return { a, b };
};

describe('a change made with no internet', () => {
  it('is still there when it comes back, and reaches everyone', async () => {
    const { a, b } = await pair();
    await b.set('2'); shared.down = true;
    expect((await b.run()).error).toMatch(/no internet/i);
    await b.run();
    shared.down = false;
    await b.run(); await a.run();
    expect([await b.phone(), await a.phone()]).toEqual(['2', '2']);
  });
  it('is asked about if somebody else changed the same thing, not replaced', async () => {
    const { a, b } = await pair();
    await b.set('2'); shared.down = true; await b.run(); shared.down = false;
    await a.set('3'); await a.run();
    const s = await b.run();
    expect(s.conflicts).toHaveLength(1);
    expect([s.conflicts[0].data.phone, ...s.conflicts[0].conflicts.map((c: any) => c.data.phone)].sort()).toEqual(['2', '3']);
  });
  it('is sent once, however many times it was tried', async () => {
    const { b } = await pair();
    await b.set('2'); shared.down = true; for (let i = 0; i < 4; i++) await b.run(); shared.down = false;
    expect((await b.run()).lastResult.pushed).toBe(1);
    expect((await b.run()).lastResult.pushed).toBe(0);
  });
});

describe('Biscuit closed just as it noted a change', () => {
  it('notes it again, because its record says so but its notes don’t', async () => {
    const { a, b } = await pair();
    const before = await b.db.syncState.toArray();
    await b.set('2'); shared.down = true; await b.run(); shared.down = false;
    await b.db.syncState.bulkPut(before); // the notes as they were, with the record already marked
    await b.run(); await a.run();
    expect([await b.phone(), await a.phone()]).toEqual(['2', '2']);
  });
  it('doesn’t take a colleague’s change for its own', async () => {
    const { a, b } = await pair();
    const before = await b.db.syncState.toArray();
    await a.set('3'); await a.run(); await b.run();
    expect(await b.phone()).toBe('3');
    await b.db.syncState.bulkPut(before);
    const s = await b.run();
    expect(await b.phone()).toBe('3'); expect(s.lastResult.pushed).toBe(0); expect(s.conflicts).toEqual([]);
  });
});
