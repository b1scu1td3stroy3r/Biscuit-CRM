// The notice on every screen that nothing is being shared.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ cloud: null as any, down: false, folder: { name: 'Shared', allowed: true } }));
const store = () => class { constructor() { if (shared.down) throw new Error('Failed to fetch'); return new MemoryLogStore(shared.cloud, 'me') as any; } };
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: store() }));
vi.mock('../packages/storage/src/sync/webdavStore', async (real) => ({ ...(await real() as object), webDavSyncStore: () => new (store())() }));
vi.mock('../packages/storage/src/ownStorage', async (real) => ({ ...(await real() as object), folderState: async () => shared.folder, folderSyncStore: () => new (store())() }));

let team: typeof import('../packages/storage/src/sync/teamSync');
const m = new Map<string, string>();
const using = (provider: string) => m.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider, spaceId: 'co', spaceName: 'Company', actor: 'me' }));
const run = async () => { await team.runTeamSyncNow(); return team.teamSyncStatus(); };

beforeEach(async () => {
  m.clear();
  shared.down = false;
  shared.folder = { name: 'Shared', allowed: true };
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { me: 'write' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
  vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = new IDBFactory() as any);
  vi.resetModules();
  team = await import('../packages/storage/src/sync/teamSync');
  await (await import('../packages/storage/src/db')).db.open();
});

describe('the notice that sharing has stopped', () => {
  it('one failed try over the internet says nothing, two do, and it goes once one works', async () => {
    using('google');
    expect((await run()).stopped).toBeNull();
    shared.down = true;
    expect(await run()).toMatchObject({ error: 'Failed to fetch', stopped: null });
    expect((await run()).stopped).toBe('Failed to fetch');
    shared.down = false;
    expect((await run()).stopped).toBeNull();
    shared.down = true;
    expect((await run()).stopped).toBeNull();
  });
  it('stays while the next try is running', async () => {
    using('webdav');
    shared.down = true;
    await run();
    const during: unknown[] = [];
    const off = team.onTeamSyncStatus((s) => { if (s.running) during.push([s.error, !!s.stopped]); });
    await run();
    off();
    expect(during).toContainEqual([null, true]);
  });
  it('a drive or server that has gone is said the first time', async () => {
    using('webdav');
    shared.down = true;
    expect((await run()).stopped).toBeTruthy();
  });
  it('says the first time when the browser wants permission for the folder again, and goes once it has it', async () => {
    using('folder');
    expect((await run()).stopped).toBeNull();
    shared.folder.allowed = false;
    expect(await run()).toMatchObject({ error: expect.stringContaining('Allow access again'), stopped: expect.stringContaining('Allow access again') });
    shared.folder.allowed = true;
    expect(await run()).toMatchObject({ error: null, stopped: null });
  });
  it('someone who can only read the folder isn’t told it has stopped', async () => {
    using('folder');
    shared.cloud.share('co', 'me', 'read');
    await run();
    expect((await run()).stopped).toBeNull();
  });
  it('someone taken out of the space is told the first time', async () => {
    using('google');
    await run();
    shared.cloud.share('co', 'me', null);
    expect((await run()).stopped).toMatch(/can no longer open “Company”/);
  });
  it('someone who can only view isn’t told it has stopped', async () => {
    using('google');
    shared.cloud.share('co', 'me', 'read');
    await run();
    expect((await run()).stopped).toBeNull();
  });
  it('goes when team sync is switched off', async () => {
    using('webdav');
    shared.down = true;
    await run();
    team.saveTeamSyncSettings(null);
    expect(team.teamSyncStatus().stopped).toBeNull();
  });
});
