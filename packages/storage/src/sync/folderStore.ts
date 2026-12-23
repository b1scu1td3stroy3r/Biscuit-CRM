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
// way Drive and SharePoint do, so authorship here is what each device says
// about itself: fine on a trusted office network, which is the point of this
// option. See docs/own-storage.md.

import { fail, ok, Result } from '../contract/types';
import type { BatchRef, ChangeBatch, ChangeLogStore, SpaceInfo } from './types';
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
}
export interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<{ text(): Promise<string>; lastModified: number }>;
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
const safeName = (s: string) => /^[A-Za-z0-9 _.,()'&-]{1,80}$/.test(s) && !s.startsWith('.');

async function subdir(dir: DirHandle, path: string[], create: boolean): Promise<DirHandle> {
  let d = dir;
  for (const p of path) d = await d.getDirectoryHandle(p, { create });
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
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return fail('permission_denied', `Biscuit no longer has permission to use this folder (${what}). Choose it again.`);
  if (isNotFound(e)) return fail('not_found', `${what}: not found.`);
  return fail('provider_outage', `${what} failed: ${e?.message || e}`, { retryAfterMs: 5000 });
}

const BATCH = /^([A-Za-z0-9_-]{1,64})\.(\d{1,9})\.json$/;

/** Team sync through a folder. Spaces are subfolders of Biscuit/Team. */
export class FolderStore implements ChangeLogStore {
  constructor(private readonly root: DirHandle) {}

  private team(create = false) { return subdir(this.root, ['Biscuit', 'Team'], create); }

  async listSpaces(): Promise<Result<SpaceInfo[]>> {
    try {
      const team = await this.team(false);
      const out: SpaceInfo[] = [];
      for await (const e of team.values()) if (e.kind === 'directory') out.push({ id: e.name, name: e.name, access: 'write' });
      return ok(out.sort((a, b) => a.name.localeCompare(b.name)));
    } catch (e) {
      return isNotFound(e) ? ok([]) : denied(e, 'Listing spaces');
    }
  }

  async createSpace(name: string): Promise<Result<SpaceInfo>> {
    const clean = name.trim();
    if (!safeName(clean)) return fail('invalid', 'Use letters, numbers and spaces for the space name.');
    try {
      await (await this.team(true)).getDirectoryHandle(clean, { create: true });
      return ok({ id: clean, name: clean, access: 'write' });
    } catch (e) { return denied(e, 'Creating a space'); }
  }

  async removeSpace(spaceId: string): Promise<Result<void>> {
    try { await (await this.team(false)).removeEntry(spaceId, { recursive: true }); return ok(undefined); }
    catch (e) { return isNotFound(e) ? ok(undefined) : denied(e, 'Removing a space'); }
  }

  private async space(spaceId: string) {
    if (!safeName(spaceId)) throw Object.assign(new Error('Unknown space'), { name: 'NotFoundError' });
    return (await this.team(false)).getDirectoryHandle(spaceId);
  }

  async appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(batch.deviceId) || !Number.isInteger(batch.seq) || batch.seq < 1) return fail('invalid', 'Unsafe device ID or number.');
    const name = `${batch.deviceId}.${batch.seq}.json`;
    try {
      const dir = await this.space(spaceId);
      // Only this device ever writes its own numbers, so checking first is enough.
      if (await exists(dir, name)) return fail('conflict', 'A batch with this number already exists.');
      await writeText(dir, name, JSON.stringify(batch));
      return ok({ deviceId: batch.deviceId, seq: batch.seq, author: `device:${batch.deviceId}` });
    } catch (e) { return denied(e, 'Writing a change file'); }
  }

  async listBatches(spaceId: string): Promise<Result<BatchRef[]>> {
    try {
      const dir = await this.space(spaceId);
      const refs: BatchRef[] = [];
      for await (const e of dir.values()) {
        const m = e.kind === 'file' ? BATCH.exec(e.name) : null;
        if (m && Number(m[2]) >= 1) refs.push({ deviceId: m[1], seq: Number(m[2]), author: `device:${m[1]}` });
      }
      return ok(refs);
    } catch (e) { return denied(e, 'Listing change files'); }
  }

  async readBatch(spaceId: string, ref: BatchRef): Promise<Result<unknown>> {
    try { return ok(JSON.parse(await readText(await this.space(spaceId), `${ref.deviceId}.${ref.seq}.json`))); }
    catch (e) { return e instanceof SyntaxError ? fail('invalid', 'A change file is damaged.') : denied(e, 'Reading a change file'); }
  }
}

// ---------------------------------------------------------------- backups


const BACKUP = /^biscuit_backup_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.json$/;

/** Backups in Biscuit/Backups, each with a .sha256 file beside it. Older ones move to Backups/Bin. */
export function folderBackupTarget(root: DirHandle, label = 'your folder'): BackupTarget {
  const dir = (create = true) => subdir(root, ['Biscuit', 'Backups'], create);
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
      for await (const e of d.values()) {
        const m = e.kind === 'file' ? BACKUP.exec(e.name) : null;
        if (!m) continue;
        let sha256: string | undefined;
        try { sha256 = (await readText(d, `${e.name}.sha256`)).trim(); } catch {}
        files.push({ id: e.name, name: e.name, createdTime: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, sha256 } as DriveBackupFile);
      }
      return files.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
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
