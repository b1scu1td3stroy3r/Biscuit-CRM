// packages/storage/src/sync/tableBridge.ts
//
// Connects any app table to the sync engine. Generalises the contact bridge:
//
// 1. Gives each row a stable sync ID (UUIDv7) the first time it is seen.
// 2. Finds local edits by comparing each row with a fingerprint of what was
//    last synced (`syncHash`), and records them in the engine. Deleted rows
//    (soft or hard) become deletions.
// 3. (The caller runs engine.sync() once for every table.)
// 4. Applies teammates' changes locally, never over a local edit that hasn't
//    been recorded yet.
//
// Tables keyed by an auto-number (contacts, projects...) never share that
// number: it differs on every device. Tables keyed by a text ID (purchase
// orders, transactions...) share it, and if it clashes with a different local
// record the incoming copy gets a new ID rather than overwriting.
//
// Kept free of Dexie so it can be tested with a fake table.

import { newRecordId } from '../contract/ids';
import type { SyncEngine } from './engine';
import type { SyncedRecord } from './types';

export interface TableSpec {
  /** Engine entity type, e.g. "contact". */
  entityType: string;
  /** IndexedDB table name. */
  table: string;
  /** "auto": numeric primary key, local only. "text": string ID shared with teammates. */
  key: 'auto' | 'text';
  /** Extra fields that belong to this device only. */
  localOnly?: string[];
}

export type Row = Record<string, any>;

export interface LocalTable {
  all(): Promise<Row[]>;
  add(row: Row): Promise<unknown>;
  update(key: unknown, changes: Row): Promise<void>;
  remove(key: unknown): Promise<void>;
}

export interface BridgeMeta {
  /** Sync IDs this device has had locally, so a hard delete can be told apart from "not downloaded yet". */
  known: Record<string, true>;
}

const ALWAYS_LOCAL = ['synced', 'syncHash', 'syncVersion', 'syncId', 'cloudOrigin', 'isDeleted', 'deletedAt'];

export function syncableData(spec: TableSpec, row: Row): Row {
  const skip = new Set([...ALWAYS_LOCAL, ...(spec.localOnly || []), ...(spec.key === 'auto' ? ['id'] : [])]);
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (!skip.has(k) && v !== undefined) out[k] = v;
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
export function fingerprint(data: Row): string {
  const s = stable(data);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${s.length.toString(36)}`;
}

const keyOf = (row: Row) => row.id;

/** Steps 1 and 2: record this table's local edits in the engine. Returns how many. */
export async function recordLocalChanges(engine: SyncEngine, local: LocalTable, spec: TableSpec, spaceId: string, meta: BridgeMeta): Promise<number> {
  let recorded = 0;
  const rows = await local.all();
  const present = new Set<string>();
  for (const row of rows) {
    if (keyOf(row) == null) continue;
    let syncId = row.syncId as string | undefined;
    if (!syncId) {
      syncId = newRecordId();
      await local.update(keyOf(row), { syncId });
      row.syncId = syncId;
    }
    if (row.isDeleted) {
      const r = engine.get(syncId);
      if (meta.known[syncId] && r && !r.deleted) {
        engine.remove(spaceId, spec.entityType, syncId);
        recorded++;
      }
      continue;
    }
    present.add(syncId);
    const data = syncableData(spec, row);
    const hash = fingerprint(data);
    if (hash !== row.syncHash) {
      // An edit made while a sync was running was made without seeing what that sync
      // brought in. Say which version it was based on, so it shows as a conflict
      // instead of silently replacing a colleague's change.
      const now = engine.get(syncId);
      const missed = now && row.syncVersion && row.syncVersion !== now.version && (now.deleted || fingerprint(syncableData(spec, now.data)) !== row.syncHash);
      const saved = engine.put(spaceId, spec.entityType, syncId, data, missed ? { basedOn: row.syncVersion } : {});
      await local.update(keyOf(row), { syncHash: hash, syncVersion: saved.version });
      recorded++;
    }
    meta.known[syncId] = true;
  }
  // Hard deletes: known here before, gone now, still live in the engine.
  for (const r of engine.list(spec.entityType)) {
    if (r.spaceId !== spaceId || present.has(r.id) || !meta.known[r.id]) continue;
    if (rows.some((row) => row.syncId === r.id)) continue; // soft-deleted, handled above
    engine.remove(spaceId, spec.entityType, r.id);
    delete meta.known[r.id];
    recorded++;
  }
  return recorded;
}

export interface Applied {
  added: number;
  updated: number;
  removed: number;
}

/** Step 4: apply teammates' changes to this table. */
export async function applyRemoteChanges(engine: SyncEngine, local: LocalTable, spec: TableSpec, spaceId: string, meta: BridgeMeta): Promise<Applied> {
  const rows = await local.all();
  const bySyncId = new Map(rows.filter((r) => r.syncId).map((r) => [r.syncId as string, r]));
  const usedKeys = new Set(rows.map(keyOf));
  const applied: Applied = { added: 0, updated: 0, removed: 0 };
  for (const r of engine.list(spec.entityType, { includeDeleted: true })) {
    if (r.spaceId !== spaceId) continue;
    const mine = bySyncId.get(r.id);
    if (r.deleted) {
      if (mine && keyOf(mine) != null) {
        if (mine.syncHash && fingerprint(syncableData(spec, mine)) !== mine.syncHash) continue; // unrecorded local edit: next run
        await local.remove(keyOf(mine));
        applied.removed++;
      }
      delete meta.known[r.id];
      continue;
    }
    // Never take a teammate's device-only fields, such as their local customer numbers.
    const data = syncableData(spec, r.data);
    const hash = fingerprint(data);
    if (!mine) {
      const incoming: Row = { ...data, syncId: r.id, syncHash: hash, syncVersion: r.version, synced: true };
      if (spec.key === 'text') {
        // A different local record already uses this ID: give the incoming one its own.
        if (incoming.id == null || usedKeys.has(incoming.id)) incoming.id = newRecordId();
        usedKeys.add(incoming.id);
      } else {
        delete incoming.id;
      }
      await local.add(incoming);
      meta.known[r.id] = true;
      applied.added++;
      continue;
    }
    if (mine.syncHash === hash) {
      if (mine.syncVersion !== r.version) await local.update(keyOf(mine), { syncVersion: r.version });
      continue;
    }
    if (fingerprint(syncableData(spec, mine)) !== mine.syncHash) continue; // unrecorded local edit: next run
    const changes: Row = { ...data, syncHash: hash, syncVersion: r.version, synced: true };
    if (spec.key === 'text') delete changes.id; // the local key stays as it is
    for (const k of Object.keys(syncableData(spec, mine))) if (!(k in data) && !(spec.key === 'text' && k === 'id')) changes[k] = undefined;
    await local.update(keyOf(mine), changes);
    applied.updated++;
  }
  return applied;
}

export function conflictsFor(engine: SyncEngine, spaceId: string, entityTypes?: string[]): SyncedRecord[] {
  return engine.conflicts().filter((c) => c.spaceId === spaceId && (!entityTypes || entityTypes.includes(c.entityType)));
}
