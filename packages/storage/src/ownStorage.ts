// packages/storage/src/ownStorage.ts
//
// Storage that doesn't need Google or Microsoft: a folder on this computer or
// a network drive (any copy of Biscuit, Chrome and Edge), or the business's
// own WebDAV server (self-hosted copies). This module remembers the chosen
// folder and hands out ready-to-use stores and backup targets.

import Dexie from 'dexie';
import { db } from './db';
import { otherCompanyDatabases } from './workspace';
import { forgetLastVerified, type BackupTarget } from './driveBackup';
import type { Result } from './contract/types';
import type { BatchRef, ChangeBatch, SpaceInfo } from './sync/types';
import { DirHandle, FolderStore, folderAccessSupported, folderBackupTarget, folderPermission, pickFolder } from './sync/folderStore';
import { loadWebDavConfig, savedServer, WebDavStore, webDavBackupTarget } from './sync/webdavStore';
import type { CheckedFiles, SpaceDevice } from './sync/signedFileStore';

/** Before 24 Dec 2026 backups and team sync shared one folder setting. */
const LEGACY_KEY = 'biscuit_storage_folder';
/**
 * Backups and team sync keep separate folders. A team folder is open to
 * colleagues, and a backup holds records that stay on this device (business
 * set-up, leave, HR), so backups never go into the team folder.
 */
export type FolderUse = 'backup' | 'team';
const KEYS: Record<FolderUse, string> = { backup: 'biscuit_backup_folder', team: 'biscuit_team_folder' };
export { folderAccessSupported };

const read = async (key: string): Promise<DirHandle | null> => {
  try { return ((await db.settings.get(key))?.value as DirHandle) || null; } catch { return null; }
};

/** The old shared setting goes to team sync if team sync was using a folder, otherwise to backups. */
async function migrate(): Promise<void> {
  const legacy = await read(LEGACY_KEY);
  if (!legacy) return;
  let teamOnFolder = false;
  try { teamOnFolder = JSON.parse(globalThis.localStorage?.getItem('biscuit_team_sync') || 'null')?.provider === 'folder'; } catch { /* unreadable settings: treat as not using a folder */ }
  const use: FolderUse = teamOnFolder ? 'team' : 'backup';
  if (!(await read(KEYS[use]))) await db.settings.put({ key: KEYS[use], value: legacy, updatedAt: new Date().toISOString() } as any);
  await db.settings.delete(LEGACY_KEY);
}

/** The folder chosen before for this use, if any. The browser keeps the handle; permission may need asking again. */
export async function savedFolder(use: FolderUse): Promise<DirHandle | null> {
  await migrate().catch(() => {});
  return read(KEYS[use]);
}

/** True when the two handles are the same folder on disk. */
async function same(a: DirHandle | null, b: DirHandle | null): Promise<boolean> {
  if (!a || !b) return false;
  try { return !!(await a.isSameEntry?.(b)); } catch { return false; }
}

/**
 * True when backups made in one folder would land where people who can open
 * the team folder could read them: it's the team folder, or inside it, or the
 * team folder is the "Biscuit" folder that backups would go into.
 */
async function exposes(backup: DirHandle | null, team: DirHandle | null): Promise<boolean> {
  if (!backup || !team) return false;
  if (await same(backup, team)) return true;
  try {
    if (await team.resolve?.(backup)) return true;
    const path = await backup.resolve?.(team);
    return path?.length === 1 && path[0] === 'Biscuit';
  } catch { return false; }
}

/**
 * The same check against this person's other companies: one company's backups
 * mustn't land where another's staff can open them. Their folders are kept in
 * their own databases, so each is opened just to read that, and closed.
 */
async function sharedWithAnotherCompany(use: FolderUse, dir: DirHandle): Promise<string | null> {
  for (const { db: name, name: company } of otherCompanyDatabases()) {
    if (!(await Dexie.exists(name).catch(() => false))) continue;
    const other = new Dexie(name);
    try {
      await other.open();
      const theirs = ((await other.table('settings').get(KEYS[use === 'backup' ? 'team' : 'backup']))?.value as DirHandle) || null;
      if (await (use === 'backup' ? exposes(dir, theirs) : exposes(theirs, dir))) return company;
    } catch { /* never opened yet, or busy updating: it has no folder to clash with */ } finally { other.close(); }
  }
  return null;
}

/** Asks the person to choose a folder for this use and remembers it. Must be called from a click. */
export async function chooseFolder(use: FolderUse): Promise<DirHandle> {
  const before = await savedFolder(use);
  const dir = await pickFolder();
  if (!(await folderPermission(dir, true))) throw new Error('Biscuit CRM needs permission to read and write that folder.');
  const other = await savedFolder(use === 'backup' ? 'team' : 'backup');
  if (await (use === 'backup' ? exposes(dir, other) : exposes(other, dir))) {
    throw new Error(use === 'backup'
      ? `"${dir.name}" is your team sync folder, or shares its files, so colleagues could open your backups there. Backups include records that stay on this device (business set-up, leave, HR), so choose a different folder for backups.`
      : `"${dir.name}" is where your backups are kept. Colleagues would be able to open your backups there, so choose a different folder for team sync.`);
  }
  const company = await sharedWithAnotherCompany(use, dir);
  if (company) {
    throw new Error(use === 'backup'
      ? `"${dir.name}" is ${company}’s team sync folder, or shares its files, so its staff could open this company’s backups there. Choose a different folder.`
      : `"${dir.name}" is where ${company}’s backups are kept. This company’s staff would be able to open them, so choose a different folder for team sync.`);
  }
  await db.settings.put({ key: KEYS[use], value: dir, updatedAt: new Date().toISOString() } as any);
  if (use === 'backup' && before && !(await same(before, dir))) forgetLastVerified('folder');
  return dir;
}

export async function forgetFolder(use: FolderUse) {
  await db.settings.delete(KEYS[use]);
}

/** The saved folder for this use, ready to use. With ask=false it never shows a prompt (for background work). */
export async function usableFolder(use: FolderUse, ask: boolean): Promise<DirHandle | null> {
  const dir = await savedFolder(use);
  if (!dir) return null;
  return (await folderPermission(dir, ask)) ? dir : null;
}

/** The saved folder's name, and whether the browser still lets Biscuit use it. Never prompts. */
export async function folderState(use: FolderUse): Promise<{ name: string | null; allowed: boolean }> {
  const dir = await savedFolder(use);
  return { name: dir?.name ?? null, allowed: !!dir && (await folderPermission(dir, false)) };
}

export const FOLDER_NEEDS_PERMISSION = 'The browser needs your permission to use the team folder again. Open Team sync and press Allow access again. Your changes are safe on this device and will go out after that.';

async function needFolder(): Promise<DirHandle> {
  const dir = await usableFolder('team', false);
  if (!dir) throw new Error(FOLDER_NEEDS_PERMISSION);
  return dir;
}

/** Team sync through the saved folder, resolved on each call so a re-granted permission takes effect. */
/** Kept until the page closes, for each place, so a sync only downloads what's new. */
const checked = new Map<string, CheckedFiles>();
const checkedAt = (place: string): CheckedFiles => { const c = checked.get(place) ?? new Map(); checked.set(place, c); return c; };

export function folderSyncStore(actor?: string) {
  const store = async () => { const dir = await needFolder(); return new FolderStore(dir, { actor, checked: checkedAt(`folder ${dir.name}`) }); };
  const wrap = async <T,>(fn: (s: FolderStore) => Promise<Result<T>>): Promise<Result<T>> => {
    try { return fn(await store()); } catch (e: any) { return { ok: false, error: { kind: 'permission_denied', message: e.message } } as Result<T>; }
  };
  return {
    listSpaces: () => wrap<SpaceInfo[]>(s => s.listSpaces()),
    getSpace: (id: string) => wrap<SpaceInfo>(s => s.getSpace(id)),
    createSpace: (name: string) => wrap<SpaceInfo>(s => s.createSpace(name)),
    removeSpace: (id: string) => wrap<void>(s => s.removeSpace(id)),
    appendBatch: (id: string, b: ChangeBatch) => wrap<BatchRef>(s => s.appendBatch(id, b)),
    listBatches: (id: string, opts?: { old?: boolean }) => wrap<BatchRef[]>(s => s.listBatches(id, opts)),
    readBatch: (id: string, r: BatchRef) => wrap<unknown>(s => s.readBatch(id, r)),
    rewritesAll: true,
    dropBatch: (id: string, r: BatchRef) => wrap<void>(s => s.dropBatch(id, r)),
    putFile: (id: string, file: string, body: string) => wrap<void>(s => s.putFile(id, file, body)),
    getFile: (id: string, file: string) => wrap<string>(s => s.getFile(id, file)),
    dropFile: (id: string, file: string) => wrap<void>(s => s.dropFile(id, file)),
    devices: (id: string) => wrap<SpaceDevice[]>(s => s.devices(id)),
  };
}

export function webDavSyncStore(actor?: string): WebDavStore {
  const cfg = loadWebDavConfig();
  if (!cfg) throw new Error(savedServer() ? 'Enter your server password to carry on syncing. Biscuit CRM doesn’t keep it when the page closes.' : 'Set up your server first (Team sync → Own server).');
  return new WebDavStore(cfg, undefined, { actor, checked: checkedAt(`${cfg.url} ${cfg.username}`) });
}

/** Backup targets that don't need a cloud account, for those that are set up and usable now. */
export async function ownBackupTargets(ask = false): Promise<BackupTarget[]> {
  const out: BackupTarget[] = [];
  const dir = await usableFolder('backup', ask);
  // Never into the team folder, even if both were set to it some other way.
  if (dir && !(await exposes(dir, await savedFolder('team')))) out.push(folderBackupTarget(dir, `the folder "${dir.name}"`));
  const cfg = loadWebDavConfig();
  if (cfg) out.push(webDavBackupTarget(cfg));
  return out;
}
