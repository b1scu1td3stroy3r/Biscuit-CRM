// Backups and team sync keep separate folders (TEST 11, 24 Dec): a team folder is
// open to colleagues, and a backup holds records that stay on one device.
// Also the Team sync window's starting choices and its sent/received summary.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { chooseFolder, folderState, folderSyncStore, ownBackupTargets, savedFolder, usableFolder } from '../packages/storage/src/ownStorage';
import type { DirHandle } from '../packages/storage/src/sync/folderStore';
import { storageAnswers, initialTeamSyncProvider, syncSummary } from '../packages/storage/src/sync/teamSync';

const ls = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k), clear: () => ls.clear() };

// Handles carry methods, which IndexedDB in tests can't store, so settings live in a map here.
const settings = new Map<string, unknown>();
let nextPick: DirHandle;

const folder = (name: string, entry = name): DirHandle => ({
  kind: 'directory', name,
  getDirectoryHandle: async () => { throw new Error('not used'); },
  getFileHandle: async () => { throw new Error('not used'); },
  removeEntry: async () => {},
  values: async function* () {},
  isSameEntry: async (other: any) => other?.entry === entry,
  entry,
} as any);

beforeEach(() => {
  settings.clear();
  localStorage.clear();
  vi.spyOn(db.settings, 'get').mockImplementation((async (key: string) => (settings.has(key) ? { key, value: settings.get(key) } : undefined)) as any);
  vi.spyOn(db.settings, 'put').mockImplementation((async (row: any) => { settings.set(row.key, row.value); return row.key; }) as any);
  vi.spyOn(db.settings, 'delete').mockImplementation((async (key: string) => { settings.delete(key); }) as any);
  (globalThis as any).window = { showDirectoryPicker: async () => nextPick };
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as any).window;
});

describe('backup and team folders', () => {
  it('keeps them apart', async () => {
    nextPick = folder('Shared team');
    await chooseFolder('team');
    nextPick = folder('My backups');
    await chooseFolder('backup');
    expect((await savedFolder('team'))?.name).toBe('Shared team');
    expect((await savedFolder('backup'))?.name).toBe('My backups');
    expect((await ownBackupTargets()).map((t) => t.label)).toEqual(['the folder "My backups"']);
  });

  it('refuses the team folder for backups, and the other way round', async () => {
    nextPick = folder('Shared team');
    await chooseFolder('team');
    nextPick = folder('Shared team (same folder)', 'Shared team');
    await expect(chooseFolder('backup')).rejects.toThrow(/colleagues could open/);
    expect(await savedFolder('backup')).toBeNull();

    settings.clear();
    nextPick = folder('My backups');
    await chooseFolder('backup');
    nextPick = folder('My backups', 'My backups');
    await expect(chooseFolder('team')).rejects.toThrow(/your backups are kept/);
  });

  it('refuses a backup folder inside the team folder, but not a team folder inside a private one', async () => {
    const at = (path: string) => ({ ...folder(path.split('/').at(-1)!, path), resolve: async (o: any) => (o.entry === path ? [] : o.entry.startsWith(path + '/') ? o.entry.slice(path.length + 1).split('/') : null) }) as any;
    const tryBoth = async (team: string, backup: string) => {
      const out: boolean[] = [];
      for (const first of ['team', 'backup'] as const) {
        settings.clear();
        nextPick = at(first === 'team' ? team : backup); await chooseFolder(first);
        nextPick = at(first === 'team' ? backup : team);
        out.push(await chooseFolder(first === 'team' ? 'backup' : 'team').then(() => true, () => false));
      }
      return out;
    };
    expect(await tryBoth('D/Shared', 'D/Shared/Biscuit')).toEqual([false, false]);
    expect(await tryBoth('D/Shared', 'D/Shared/Mine/Private')).toEqual([false, false]);
    expect(await tryBoth('D/Shared/Biscuit', 'D/Shared')).toEqual([false, false]); // backups would go into Shared/Biscuit
    expect(await tryBoth('D/Mine/Team', 'D/Mine')).toEqual([true, true]);
    expect(await tryBoth('D/Shared', 'D/Private')).toEqual([true, true]);
  });

  it('after a browser restart, still names the folder and asks only when told to', async () => {
    let state = 'granted', asked = 0;
    nextPick = { ...folder('Shared team'), queryPermission: async () => state, requestPermission: async () => { asked++; return (state = 'granted'); } } as any;
    expect(await folderState('team')).toEqual({ name: null, allowed: false });
    await chooseFolder('team');
    state = 'prompt'; // what Chrome reports after it restarts
    expect(await folderState('team')).toEqual({ name: 'Shared team', allowed: false });
    expect((await folderSyncStore().listSpaces() as any).error.message).toContain('Allow access again');
    expect(asked).toBe(0);
    expect((await usableFolder('team', true))?.name).toBe('Shared team');
    expect([asked, await folderState('team')]).toEqual([1, { name: 'Shared team', allowed: true }]);
  });

  it('never backs up into the team folder, however both came to point at it', async () => {
    const shared = folder('Shared');
    settings.set('biscuit_team_folder', shared);
    settings.set('biscuit_backup_folder', folder('Shared again', 'Shared'));
    expect(await ownBackupTargets()).toEqual([]);
  });

  it('moves the old shared setting to team sync when team sync used a folder', async () => {
    localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'folder', spaceId: 'T', spaceName: 'T' }));
    settings.set('biscuit_storage_folder', folder('Old'));
    expect((await savedFolder('team'))?.name).toBe('Old');
    expect(await savedFolder('backup')).toBeNull();
    expect(settings.has('biscuit_storage_folder')).toBe(false);
  });

  it('moves the old shared setting to backups otherwise', async () => {
    settings.set('biscuit_storage_folder', folder('Old'));
    expect((await savedFolder('backup'))?.name).toBe('Old');
    expect(await savedFolder('team')).toBeNull();
  });
});

describe('Team sync window', () => {
  it('opens on the saved storage, then the last one chosen, then the account’s own', () => {
    expect(initialTeamSyncProvider({ provider: 'webdav' }, { provider: 'folder' }, 'google')).toBe('webdav');
    expect(initialTeamSyncProvider(null, { provider: 'folder' }, 'microsoft')).toBe('folder');
    expect(initialTeamSyncProvider(null, {}, 'microsoft')).toBe('microsoft');
    expect(initialTeamSyncProvider(null, {}, 'google')).toBe('google');
  });

  it('opens on a folder for someone without a Google or Microsoft account', () => {
    expect(initialTeamSyncProvider(null, {}, 'local')).toBe('folder');
  });

  it('says when changes really went out and came in, not just the latest run', () => {
    const at = (t: string) => `2026-12-24T${t}Z`;
    expect(syncSummary({ lastRunAt: at('18:20:30'), lastSent: { count: 1, at: at('18:20:14') }, lastReceived: null }))
      .toMatch(/^Last synced \d\d:\d\d:\d\d\. Sent 1 change at \d\d:\d\d:\d\d\.$/);
    expect(syncSummary({ lastRunAt: at('18:20:30'), lastSent: { count: 3, at: at('18:16:28') }, lastReceived: { count: 2, at: at('18:19:00') } }))
      .toMatch(/Sent 3 changes at .+; received 2 changes at .+\.$/);
    expect(syncSummary({ lastRunAt: at('18:20:30'), lastSent: null, lastReceived: null })).toMatch(/Nothing sent or received yet\.$/);
    expect(syncSummary({ lastRunAt: null, lastSent: null, lastReceived: null })).toBe('Waiting for the first sync.');
  });
});

describe('a drive that has gone', () => {
  it('is reported in good time, asked only once while it hangs, and noticed when it is back', async () => {
    let asked = 0, answer!: (r: any) => void;
    const hang = () => { asked++; return new Promise<any>((r) => { answer = r; }); };
    expect(await storageAnswers('folder/A', hang, 20)).toMatch(/isn’t answering.*safe on this device/);
    expect(await storageAnswers('folder/A', hang, 20)).toMatch(/isn’t answering/);
    expect(asked).toBe(1);
    answer({ ok: true, value: {} });
    await new Promise((r) => setTimeout(r));
    expect(await storageAnswers('folder/A', async () => ({ ok: true, value: {} }) as any, 20)).toBeNull();
  });
  it('says which kind of problem it is', async () => {
    const say = (kind: string) => storageAnswers(`folder/${kind}`, async () => ({ ok: false, error: { kind, message: 'x' } }) as any, 20);
    expect(await say('not_found')).toMatch(/can’t find the shared space/);
    expect(await say('provider_outage')).toMatch(/can’t be reached/);
    expect(await say('permission_denied')).toBeNull();
  });
});
