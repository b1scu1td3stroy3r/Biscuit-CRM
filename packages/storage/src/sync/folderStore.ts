// packages/storage/src/sync/folderStore.ts
//
// Storage in a folder the person picks: on this computer, or a shared network
// drive (a NAS or a Windows file share mapped as a drive). No Google or
// Microsoft account is needed. Uses the browser's File System Access API, so
// it works in Chrome and Edge, not Firefox or Safari.
//
// Layout inside the chosen folder:
//   Biscuit/Backups/biscuit_backup_<time>.json (+ .sha256)   verified backups
//   Biscuit/Backups/Bin/                                     older backups moved aside
//   Biscuit/Team/<space>/<device>.<seq>.json                 team sync change files
//
// Who can open the folder is decided by the computer or the network share's
// permissions, not by Biscuit. A folder has no record of who wrote a file the
// way Drive and SharePoint do, so every change file is signed by its device's
// own key instead (signedFileStore.ts). See docs/own-storage.md.

import { isOurBackup, readBackupName } from '../backupNames';
import { loadedCompany } from '../workspace';
import { fail, Result } from '../contract/types';
import { CheckedFiles, FileBackend, SignedFileStore } from './signedFileStore';
import type { Signer } from './signing';
import type { BackupTarget, DriveBackupFile } from '../driveBackup';

// Minimal shapes of the File System Access API (not in every TypeScript lib).
export interface DirHandle {
  kind: 'directory';
  name: string;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileHandle>;
  removeEntry(name: string, opts?: { recursive?: boolean }): Promise<void>;
  values(): AsyncIterable<DirHandle | FileHandle>;
  queryPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  isSameEntry?(other: DirHandle): Promise<boolean>;
  resolve?(inside: DirHandle): Promise<string[] | null>;
}
export interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<{ text(): Promise<string>; lastModified: number; size?: number }>;
  createWritable(opts?: { keepExistingData?: boolean }): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}

export function folderAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
}

/** Asks the person to choose a folder. Must be called from a click. */
export async function pickFolder(): Promise<DirHandle> {
  if (!folderAccessSupported()) throw new Error('This browser cannot use a folder on your computer. Use Chrome or Edge.');
  return (window as any).showDirectoryPicker({ id: 'biscuit-storage', mode: 'readwrite' });
}

/** Checks, and if allowed asks for, permission to read and write the folder. Asking needs a click. */
export async function folderPermission(dir: DirHandle, ask: boolean): Promise<boolean> {
  const mode = { mode: 'readwrite' as const };
  if (!dir.queryPermission) return true;
  if ((await dir.queryPermission(mode)) === 'granted') return true;
  return ask && !!dir.requestPermission && (await dir.requestPermission(mode)) === 'granted';
}

const isNotFound = (e: any) => e?.name === 'NotFoundError' || e?.name === 'TypeMismatchError';

/**
 * True when someone chose the "Biscuit" folder that Biscuit made inside the
 * shared folder, rather than the shared folder itself. Both must lead to the
 * same place, or they'd be told there are no spaces and start a separate one.
 */
async function isBiscuitsOwn(dir: DirHandle): Promise<boolean> {
  if (dir.name !== 'Biscuit') return false;
  const has = async (name: string) => { try { await dir.getDirectoryHandle(name); return true; } catch (e) { if (isNotFound(e)) return false; throw e; } };
  // One that already has its own "Biscuit" inside has been used as the shared folder: leave it be.
  return !(await has('Biscuit')) && ((await has('Team')) || (await has('Backups')));
}

/** Opens a path under the chosen folder. Paths start with "Biscuit". */
async function subdir(dir: DirHandle, path: string[], create: boolean): Promise<DirHandle> {
  let d = dir;
  for (const p of path[0] === 'Biscuit' && (await isBiscuitsOwn(dir)) ? path.slice(1) : path) d = await d.getDirectoryHandle(p, { create });
  return d;
}

async function readText(dir: DirHandle, name: string): Promise<string> {
  return (await (await dir.getFileHandle(name)).getFile()).text();
}

async function exists(dir: DirHandle, name: string): Promise<boolean> {
  try { await dir.getFileHandle(name); return true; } catch (e) { if (isNotFound(e)) return false; throw e; }
}

async function writeText(dir: DirHandle, name: string, body: string): Promise<void> {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(body);
  await w.close();
}

function denied(e: any, what: string): Result<never> {
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return fail('permission_denied', `Biscuit CRM no longer has permission to use this folder (${what}). Choose it again.`);
  if (isNotFound(e)) return fail('not_found', `${what}: not found.`);
  return fail('provider_outage', `${what} failed: ${e?.message || e}`, { retryAfterMs: 5000 });
}

/** File operations on a chosen folder, for the signed team-sync store. Paths are relative to the folder. */
export function folderBackend(root: DirHandle): FileBackend {
  const parts = (path: string) => path.split('/').filter(Boolean);
  const parent = async (path: string, create: boolean) => {
    const p = parts(path);
    return { dir: await subdir(root, p.slice(0, -1), create), name: p[p.length - 1] };
  };
  return {
    async list(path) {
      let d: DirHandle;
      try { d = await subdir(root, parts(path), false); } catch (e) { if (isNotFound(e)) return null; throw e; }
      const out: { name: string; folder: boolean; version?: string }[] = [];
      for await (const e of d.values()) {
        if (e.kind === 'directory') out.push({ name: e.name, folder: true });
        else { const f = await e.getFile(); out.push({ name: e.name, folder: false, version: `${f.lastModified}-${f.size}` }); }
      }
      return out;
    },
    async read(path) { const { dir, name } = await parent(path, false); return readText(dir, name); },
    async writeNew(path, body) {
      const { dir, name } = await parent(path, true);
      // Each device only ever writes its own names, so checking first is enough.
      if (await exists(dir, name)) return false;
      await writeText(dir, name, body);
      return true;
    },
    async move(from, to) {
      const a = await parent(from, false), b = await parent(to, true);
      await writeText(b.dir, b.name, await readText(a.dir, a.name));
      await a.dir.removeEntry(a.name);
    },
    async mkdirs(path) { await subdir(root, parts(path), true); },
    async removeFolder(path) {
      const { dir, name } = await parent(path, false);
      try { await dir.removeEntry(name, { recursive: true }); } catch (e) { if (!isNotFound(e)) throw e; }
    },
    async removeFile(path) { const { dir, name } = await parent(path, false); await dir.removeEntry(name); },
    fail: (e, what) => denied(e, what),
  };
}

/** Team sync through a folder: spaces are subfolders of Biscuit/Team, every change file signed by its device. */
export class FolderStore extends SignedFileStore {
  constructor(root: DirHandle, opts: { signer?: Signer; actor?: string; checked?: CheckedFiles } = {}) {
    super(folderBackend(root), opts);
  }
}

// ---------------------------------------------------------------- backups



/** Backups in Biscuit/Backups, each with a .sha256 file beside it. Older ones move to Backups/Bin. */
export function folderBackupTarget(root: DirHandle, label = 'your folder'): BackupTarget {
  const dir = (create = true) => subdir(root, ['Biscuit', 'Backups'], create);
  const company = loadedCompany();
  const names = async (d: DirHandle) => { const out: string[] = []; for await (const e of d.values()) if (e.kind === 'file' && readBackupName(e.name)) out.push(e.name); return out; };
  return {
    provider: 'folder',
    label,
    async upload(fileName, body, sha256) {
      const d = await dir();
      await writeText(d, fileName, body);
      await writeText(d, `${fileName}.sha256`, sha256);
      return { id: fileName };
    },
    async download(id) {
      return readText(await dir(false), id);
    },
    async list() {
      let d: DirHandle;
      try { d = await dir(false); } catch (e) { if (isNotFound(e)) return []; throw e; }
      const files: DriveBackupFile[] = [];
      for (const name of (await names(d)).filter((n) => isOurBackup(n, company))) {
        let sha256: string | undefined;
        try { sha256 = (await readText(d, `${name}.sha256`)).trim(); } catch {}
        files.push({ id: name, name, createdTime: readBackupName(name)!.createdAt, sha256 } as DriveBackupFile);
      }
      return files.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
    },
    async companyFiles() {
      try { return (await names(await dir(false))).filter((n) => !!readBackupName(n)!.company); } catch (e) { if (isNotFound(e)) return []; throw e; }
    },
    async bin(id) {
      const d = await dir(false);
      const bin = await d.getDirectoryHandle('Bin', { create: true });
      for (const name of [id, `${id}.sha256`]) {
        try { await writeText(bin, name, await readText(d, name)); await d.removeEntry(name); } catch (e) { if (!isNotFound(e)) throw e; }
      }
    },
  };
}
