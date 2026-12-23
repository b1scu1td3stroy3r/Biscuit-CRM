// packages/storage/src/sync/contactBridge.ts
//
// Connects the app's contacts table (IndexedDB) to the sync engine.
//
// Each run:
// 1. Gives any contact without one a stable sync ID (UUIDv7).
// 2. Finds local edits by comparing each contact with a fingerprint of what
//    was last synced (`syncHash`), and records them in the engine. Deleted
//    contacts (soft or hard) become deletions.
// 3. Lets the engine push and pull.
// 4. Applies teammates' changes locally, but never over a local edit that
//    hasn't been recorded yet; that edit is picked up on the next run, and the
//    engine spots the clash.
//
// Conflicts are left in the engine for a person to resolve (SyncConflicts).
// Kept free of Dexie so it can be tested with a fake table.

import type { Contact } from '../db';
import { newRecordId } from '../contract/ids';
import type { SyncEngine, SyncReport } from './engine';
import type { SyncedRecord } from './types';

export const CONTACT_ENTITY = 'contact';

/** Fields that are about this device, not the contact, and never leave it. */
const LOCAL_ONLY = new Set(['id', 'synced', 'syncHash', 'syncId', 'cloudOrigin', 'ownerId', 'secondaryAssigneeIds', 'isDeleted', 'deletedAt']);

export interface LocalContacts {
  all(): Promise<Contact[]>;
  add(c: Contact): Promise<number>;
  update(id: number, changes: Partial<Contact>): Promise<void>;
  remove(id: number): Promise<void>;
}

export interface BridgeMeta {
  /** Sync IDs this device has had locally, so a hard delete can be told apart from "not downloaded yet". */
  known: Record<string, true>;
}

export function syncableData(c: Contact): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) if (!LOCAL_ONLY.has(k) && v !== undefined) out[k] = v;
  return out;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object)
      .sort()
      .filter((k) => (value as any)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable((value as any)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** FNV-1a over a stable JSON form: a cheap fingerprint for change detection, not security. */
export function fingerprint(data: Record<string, unknown>): string {
  const s = stable(data);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${s.length.toString(36)}`;
}

export interface ContactSyncResult {
  report: SyncReport;
  recorded: number;
  applied: { added: number; updated: number; removed: number };
  conflicts: SyncedRecord[];
}

export async function runContactSync(engine: SyncEngine, local: LocalContacts, spaceId: string, meta: BridgeMeta): Promise<ContactSyncResult> {
  let recorded = 0;

  // 1 and 2: local edits into the engine.
  const before = await local.all();
  const present = new Set<string>();
  for (const c of before) {
    if (c.id == null) continue;
    let syncId = c.syncId as string | undefined;
    if (!syncId) {
      syncId = newRecordId();
      await local.update(c.id, { syncId });
      c.syncId = syncId;
    }
    if (c.isDeleted) {
      if (meta.known[syncId] && engine.get(syncId) && !engine.get(syncId)!.deleted) {
        engine.remove(spaceId, CONTACT_ENTITY, syncId);
        recorded++;
      }
      continue;
    }
    present.add(syncId);
    const data = syncableData(c);
    const hash = fingerprint(data);
    if (hash !== c.syncHash) {
      engine.put(spaceId, CONTACT_ENTITY, syncId, data);
      await local.update(c.id, { syncHash: hash });
      recorded++;
    }
    meta.known[syncId] = true;
  }
  for (const syncId of Object.keys(meta.known)) {
    if (present.has(syncId)) continue;
    const r = engine.get(syncId);
    if (r && !r.deleted && r.spaceId === spaceId && !before.some((c) => c.syncId === syncId)) {
      engine.remove(spaceId, CONTACT_ENTITY, syncId);
      recorded++;
    }
    if (!before.some((c) => c.syncId === syncId && !c.isDeleted)) delete meta.known[syncId];
  }

  // 3: push and pull.
  const report = await engine.sync();

  // 4: teammates' changes into the local table.
  const after = await local.all();
  const bySyncId = new Map(after.filter((c) => c.syncId).map((c) => [c.syncId as string, c]));
  const applied = { added: 0, updated: 0, removed: 0 };
  for (const r of engine.list(CONTACT_ENTITY, { includeDeleted: true })) {
    if (r.spaceId !== spaceId) continue;
    const mine = bySyncId.get(r.id);
    if (r.deleted) {
      if (mine?.id != null) {
        await local.remove(mine.id);
        applied.removed++;
      }
      delete meta.known[r.id];
      continue;
    }
    const hash = fingerprint(r.data);
    if (!mine) {
      await local.add({ ...(r.data as unknown as Contact), syncId: r.id, syncHash: hash, synced: true });
      meta.known[r.id] = true;
      applied.added++;
      continue;
    }
    if (mine.syncHash === hash || mine.id == null) continue;
    const unrecordedEdit = fingerprint(syncableData(mine)) !== mine.syncHash;
    if (unrecordedEdit) continue;
    // Replace synced fields; keep this device's own fields.
    const changes: Partial<Contact> = { ...(r.data as Partial<Contact>), syncHash: hash, synced: true };
    for (const k of Object.keys(syncableData(mine))) if (!(k in r.data)) (changes as any)[k] = undefined;
    await local.update(mine.id, changes);
    applied.updated++;
  }

  return { report, recorded, applied, conflicts: engine.conflicts().filter((c) => c.entityType === CONTACT_ENTITY && c.spaceId === spaceId) };
}
