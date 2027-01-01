// When team sync runs: an edit, the connection coming back and coming back to the window, not only every minute.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedWhen } from '../components/TeamSyncChip';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ cloud: null as any, down: false }));
vi.mock('../packages/storage/src/ownStorage', async (real) => ({ ...(await real() as object), folderState: async () => ({ name: 'Shared', allowed: true }), folderSyncStore: () => { if (shared.down) throw new Error('gone'); return new MemoryLogStore(shared.cloud, 'me') as any; } }));

let team: typeof import('../packages/storage/src/sync/teamSync'), db: typeof import('../packages/storage/src/db')['db'];
const m = new Map<string, string>(), win = new EventTarget(), doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
let runs = 0;
const idle = () => vi.waitFor(() => { if (team.teamSyncStatus().running) throw new Error('running'); }, { timeout: 8000 });
const see = (v: string) => { doc.visibilityState = v; doc.dispatchEvent(new Event('visibilitychange')); };

beforeEach(async () => {
  m.clear(); runs = 0; shared.down = false; doc.visibilityState = 'visible';
  shared.cloud = new MemoryCloud(); shared.cloud.createSpace('co', 'Company', { me: 'write' });
  m.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'folder', spaceId: 'co', spaceName: 'Company', actor: 'me' }));
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
  vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = new IDBFactory() as any);
  vi.stubGlobal('window', win); vi.stubGlobal('document', doc);
  vi.resetModules();
  team = await import('../packages/storage/src/sync/teamSync'); ({ db } = await import('../packages/storage/src/db'));
  await db.open();
  let was = false;
  team.onTeamSyncStatus((s) => { if (s.running && !was) runs++; was = s.running; });
  team.startTeamSync();
  await vi.waitFor(() => expect(runs).toBe(1)); await idle();
});
afterEach(() => { team.stopTeamSync(); vi.unstubAllGlobals(); });

describe('syncing when something happens', () => {
  it('sends an edit without waiting for the next minute, once', async () => {
    await db.contacts.add({ name: 'Ann', syncId: 'c1' } as any);
    await db.contacts.update(1, { name: 'Anne' });
    await vi.waitFor(() => expect([runs, team.teamSyncStatus().lastResult?.recorded]).toEqual([2, 1]), { timeout: 14_000, interval: 200 });
    expect(team.teamSyncStatus().lastSent?.count).toBeGreaterThan(0);
  }, 20_000);
  it('its own writes don’t set off another', async () => {
    await team.runTeamSyncNow(); await new Promise((r) => setTimeout(r, 11_500));
    expect(runs).toBeLessThanOrEqual(3);
  }, 20_000);
  it('sends a waiting edit at once when you leave the window', async () => {
    await db.contacts.add({ name: 'Bo', syncId: 'c2' } as any);
    await new Promise((r) => setTimeout(r, 50));
    see('hidden');
    await vi.waitFor(() => expect([runs, team.teamSyncStatus().lastResult?.recorded]).toEqual([2, 1]), { timeout: 2500 });
  });
  it('tries again as soon as the connection’s back', async () => {
    shared.down = true; await team.runTeamSyncNow();
    expect(team.teamSyncStatus().error).toBeTruthy();
    shared.down = false; win.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(team.teamSyncStatus()).toMatchObject({ running: false, error: null }), { timeout: 4000 });
  });
  it('stops listening when it’s switched off', async () => {
    team.stopTeamSync(); const before = runs;
    await db.contacts.add({ name: 'Cy', syncId: 'c3' } as any);
    win.dispatchEvent(new Event('online')); see('hidden'); see('visible');
    await new Promise((r) => setTimeout(r, 4000));
    expect(runs).toBe(before);
  }, 8000);
});

describe('which writes count', () => {
  it('records the team shares, in this company’s database only', () => {
    const n = db.name;
    expect(team.sharedWrite({ [`idb://${n}/contacts/`]: 1 })).toBe(true);
    expect(team.sharedWrite({ [`idb://${n}/syncState/`]: 1 })).toBe(false);
    expect(team.sharedWrite({ 'idb://another/contacts/': 1 })).toBe(false);
  });
});

describe('what the button says', () => {
  const at = '2026-12-31T12:00:00.000Z', now = Date.parse(at);
  it.each([[0, 'Shared just now'], [3, 'Shared 3 min ago'], [90, 'Shared over an hour ago']])('%s minutes on', (mins, words) => expect(sharedWhen({ running: false, lastRunAt: at, error: null }, now + mins * 60_000)).toBe(words));
  it('never says shared when it wasn’t', () => expect(sharedWhen({ running: false, lastRunAt: at, error: 'x' }, now)).toBe('Not shared yet'));
});
