// packages/storage/src/ownStorage.ts
//
// Storage that doesn't need Google or Microsoft: a folder on this computer or
// a network drive (any copy of Biscuit, Chrome and Edge), or the business's
// own WebDAV server (self-hosted copies). This module remembers the chosen
// folder and hands out ready-to-use stores and backup targets.

import { db } from './db';
import { forgetLastVerified, type BackupTarget } from './driveBackup';
import type { Result } from './contract/types';
import type { BatchRef, ChangeBatch, SpaceInfo } from './sync/types';
import { DirHandle, FolderStore, folderAccessSupported, folderBackupTarget, folderPermission, pickFolder } from './sync/folderStore';
import { loadWebDavConfig, WebDavStore, webDavBackupTarget } from './sync/webdavStore';
import type { SpaceDevice } from './sync/signedFileStore';

const FOLDER_KEY = 'biscuit_storage_folder';
export { folderAccessSupported };

/** The folder chosen before, if any. The browser keeps the handle; permission may need asking again. */
export async function savedFolder(): Promise<DirHandle | null> {
  try { return ((await db.settings.get(FOLDER_KEY))?.value as DirHandle) || null; } catch { return null; }
}

/** Asks the person to choose a folder and remembers it. Must be called from a click. */
export async function chooseFolder(): Promise<DirHandle> {
  const before = await savedFolder();
  const dir = await pickFolder();
  if (!(await folderPermission(dir, true))) throw new Error('Biscuit needs permission to read and write that folder.');
  await db.settings.put({ key: FOLDER_KEY, value: dir, updatedAt: new Date().toISOString() } as any);
  if (before && !(await before.isSameEntry?.(dir))) forgetLastVerified('folder');
  return dir;
}

export async function forgetFolder() {
  await db.settings.delete(FOLDER_KEY);
}

/** The saved folder, ready to use. With ask=false it never shows a prompt (for background work). */
export async function usableFolder(ask: boolean): Promise<DirHandle | null> {
  const dir = await savedFolder();
  if (!dir) return null;
  return (await folderPermission(dir, ask)) ? dir : null;
}

async function needFolder(): Promise<DirHandle> {
  const dir = await usableFolder(false);
  if (!dir) throw new Error('Choose your Biscuit folder again (Backups or Team sync): the browser needs your permission after a restart.');
  return dir;
}

/** Team sync through the saved folder, resolved on each call so a re-granted permission takes effect. */
export function folderSyncStore(actor?: string) {
  const store = async () => new FolderStore(await needFolder(), { actor });
  const wrap = async <T,>(fn: (s: FolderStore) => Promise<Result<T>>): Promise<Result<T>> => {
    try { return fn(await store()); } catch (e: any) { return { ok: false, error: { kind: 'permission_denied', message: e.message } } as Result<T>; }
  };
  return {
    listSpaces: () => wrap<SpaceInfo[]>(s => s.listSpaces()),
    getSpace: (id: string) => wrap<SpaceInfo>(s => s.getSpace(id)),
    createSpace: (name: string) => wrap<SpaceInfo>(s => s.createSpace(name)),
    removeSpace: (id: string) => wrap<void>(s => s.removeSpace(id)),
    appendBatch: (id: string, b: ChangeBatch) => wrap<BatchRef>(s => s.appendBatch(id, b)),
    listBatches: (id: string) => wrap<BatchRef[]>(s => s.listBatches(id)),
    readBatch: (id: string, r: BatchRef) => wrap<unknown>(s => s.readBatch(id, r)),
    devices: (id: string) => wrap<SpaceDevice[]>(s => s.devices(id)),
  };
}

export function webDavSyncStore(actor?: string): WebDavStore {
  const cfg = loadWebDavConfig();
  if (!cfg) throw new Error('Set up your server first (Team sync → Own server).');
  return new WebDavStore(cfg, undefined, { actor });
}

/** Backup targets that don't need a cloud account, for those that are set up and usable now. */
export async function ownBackupTargets(ask = false): Promise<BackupTarget[]> {
  const out: BackupTarget[] = [];
  const dir = await usableFolder(ask);
  if (dir) out.push(folderBackupTarget(dir, `the folder "${dir.name}"`));
  const cfg = loadWebDavConfig();
  if (cfg) out.push(webDavBackupTarget(cfg));
  return out;
}
