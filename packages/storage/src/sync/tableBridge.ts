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
  /**
   * If set, only these fields are ever shared or accepted, and everything else
   * stays on the device that recorded it. Safer than `localOnly` for confidential
   * records, because a field added later stays private until it's listed here.
   */
  only?: string[];
  /** Extra fields that belong to this device only. */
  localOnly?: string[];
  /**
   * Fields that point at records in a table keyed by an auto-number. Those
   * numbers differ on every device, so they're shared as the target's sync ID
   * and turned back into this device's own number when they arrive.
   * `prefix` is for text that embeds the number, such as a board scope "team:3".
   */
  refs?: Record<string, RefField>;
  /**
   * A field that identifies the same real thing on two devices (a staff
   * member's email, or the ID of a stock movement that must only happen once).
   * If a teammate's record matches one already here, it's treated as the same
   * record instead of a second copy.
   */
  matchBy?: string;
  /**
   * For when matchBy is blank: whether a row here and a teammate's record are the
   * same thing anyway, and whose details to keep. Only used if one row fits.
   */
  matchAlso?: (mine: Row, theirs: Row) => 'ours' | 'theirs' | null;
  /**
   * Two computers can each make the same one, with the same ID, before they share
   * anything. The first time they meet, neither is an edit of the other: if they
   * differ, somebody is asked, rather than whoever shares last winning.
   */
  madeApart?: boolean;
  /** Made by Biscuit rather than a person, so it gives way to one that wasn't. */
  automatic?: (row: Row) => boolean;
  /** Records that must never leave the device, such as someone's wages. */
  isPrivate?: (row: Row) => boolean;
  /** Takes locked details out of a row before it's shared, and out of one that arrives (lockedDetails.ts). */
  strip?: (data: Row) => Row;
  /** Puts back what this computer may see on a record that has just arrived without it (costs.ts). `mine` is the record as it was here. */
  fill?: (row: Row, syncId: string, mine?: Row) => Row;
  /** Puts what was agreed on a record that's just arrived, whatever it says, where only some people can change it (kept.ts). */
  keep?: (row: Row, syncId: string, mine?: Row) => Row;
}

export interface RefField {
  entityType: string;
  many?: boolean;
  prefix?: string;
}

/** Looks up sync IDs and local numbers for records of another table. */
export interface RefIndex {
  toSync(entityType: string, localId: unknown): string | undefined;
  toLocal(entityType: string, syncId: string): unknown;
}

/** In shared data a reference is `{ $ref: syncId }` (plus `prefix` for text like "team:"). */
interface SharedRef { $ref: string; prefix?: string }
const isShared = (v: unknown): v is SharedRef => !!v && typeof v === 'object' && typeof (v as any).$ref === 'string';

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

const ALWAYS_LOCAL = ['sharedId', 'synced', 'syncHash', 'syncVersion', 'syncId', 'cloudOrigin', 'isDeleted', 'deletedAt', 'syncRefs', 'syncAliases', 'costN', 'costH', 'kept'];

export function syncableData(spec: TableSpec, row: Row): Row {
  const skip = new Set([...ALWAYS_LOCAL, ...(spec.localOnly || []), ...(spec.key === 'auto' ? ['id'] : [])]);
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (!skip.has(k) && v !== undefined && (!spec.only || spec.only.includes(k))) out[k] = v;
  // Stored under another ID here because that one was taken. It's still sent as it came, or two devices would swap IDs for ever.
  if (spec.key === 'text' && typeof row.sharedId === 'string' && 'id' in out) out.id = row.sharedId;
  return spec.strip ? spec.strip(out) : out;
}

/**
 * What this row looks like to teammates: its shared fields, with references
 * turned into sync IDs. A reference whose target isn't on this device is kept in
 * `syncRefs`, so it's passed on unchanged instead of lost (keepLinks).
 */
export function outgoingData(spec: TableSpec, row: Row, ix?: RefIndex): Row {
  const data = syncableData(spec, row);
  if (!spec.refs || !ix) return data;
  const pending = (row.syncRefs || {}) as Record<string, unknown>;
  for (const [field, ref] of Object.entries(spec.refs)) {
    const v = data[field];
    const waiting = pending[field], list = ref.many && Array.isArray(waiting) ? (waiting as unknown[]) : null;
    const one = (x: unknown): unknown => {
      if (x == null || x === '') return x;
      if (ref.prefix) {
        if (typeof x !== 'string' || !x.startsWith(ref.prefix)) return x; // e.g. "company" or "department:Sales"
        const raw = x.slice(ref.prefix.length);
        const id = ix.toSync(ref.entityType, /^\d+$/.test(raw) ? Number(raw) : raw);
        // Never this device's own number: on another it would be somebody else's team.
        return id ? { $ref: id, prefix: ref.prefix } : isShared(waiting) ? waiting : x;
      }
      const id = ix.toSync(ref.entityType, x);
      if (id) return { $ref: id };
      return !ref.many && isShared(waiting) ? waiting : null;
    };
    if (v == null) {
      if (pending[field] != null) data[field] = pending[field];
      continue;
    }
    if (!ref.many || !Array.isArray(v)) { data[field] = one(v); continue; }
    // Someone who's been deleted leaves the list, not a gap in it: a gap on one device and none on another would be a clash.
    const mine = v.map(one).filter((x) => x != null);
    if (!list) { data[field] = mine; continue; }
    // Some of the list isn't here. If nobody's changed the rest, it's still the list it was; if they have, those they can't see stay on it.
    const here = (x: unknown) => (isShared(x) ? ix.toLocal(ref.entityType, x.$ref) ?? null : x);
    const shown = list.map(here).filter((x) => x != null);
    data[field] = shown.length === v.length && shown.every((x, i) => x === v[i]) ? list : [...mine, ...list.filter((x) => isShared(x) && here(x) == null)];
  }
  return data;
}

/** The other way: shared data turned into this device's row, plus any references still waiting for their target. */
export function incomingData(spec: TableSpec, data: Row, ix?: RefIndex): { row: Row; pending: Record<string, unknown> | undefined } {
  if (!spec.refs || !ix) return { row: { ...data }, pending: undefined };
  const row: Row = { ...data };
  const pending: Record<string, unknown> = {};
  for (const [field, ref] of Object.entries(spec.refs)) {
    const v = data[field];
    if (v == null) continue;
    const one = (x: unknown): { local: unknown; waiting?: SharedRef } => {
      if (!isShared(x)) return { local: x };
      const local = ix.toLocal(ref.entityType, x.$ref);
      if (local == null) return { local: ref.prefix ? undefined : null, waiting: x };
      return { local: ref.prefix ? `${ref.prefix}${local}` : local };
    };
    if (ref.many && Array.isArray(v)) {
      const parts = v.map(one);
      row[field] = parts.filter((p) => p.local != null).map((p) => p.local);
      if (parts.some((p) => p.waiting)) pending[field] = v;
    } else {
      const p = one(v);
      if (p.waiting) {
        pending[field] = p.waiting;
        if (ref.prefix) delete row[field]; else row[field] = null;
      } else row[field] = p.local;
    }
  }
  return { row, pending: Object.keys(pending).length ? pending : undefined };
}

/**
 * Keeps the links on a row whose other end isn't on this device, before it's
 * compared with what was last shared. Not being here isn't being deleted: only
 * the engine knows that, because a deletion is something somebody said. So a
 * link goes if the record it points at was deleted, and never otherwise.
 *
 * Returns what to change on the row, or null.
 */
function keepLinks(engine: SyncEngine, spec: TableSpec, row: Row, ix: RefIndex | undefined, last: Row | undefined): Row | null {
  if (!spec.refs || !ix) return null;
  const was = (row.syncRefs || {}) as Record<string, unknown>, held: Record<string, unknown> = {}, changes: Row = {};
  const deleted = (x: SharedRef) => !!engine.get(x.$ref)?.deleted;
  for (const [field, ref] of Object.entries(spec.refs)) {
    const v = row[field], before = was[field] ?? last?.[field];
    const away = (x: unknown): x is SharedRef => isShared(x) && ix.toLocal(ref.entityType, x.$ref) == null;
    if (ref.many) {
      const list = Array.isArray(before) ? before.filter((x) => !(away(x) && deleted(x))) : [];
      if (!list.some(away)) continue;
      if (Array.isArray(v) && was[field] == null) {
        const mine = v.filter((x) => ix.toSync(ref.entityType, x));
        if (mine.length === v.length) continue; // everyone chosen is here
        changes[field] = mine;
      }
      held[field] = list;
    } else if (away(before)) {
      const number = ref.prefix ? (typeof v === 'string' && v.startsWith(ref.prefix) ? v.slice(ref.prefix.length) : null) : v;
      const chosen = ref.prefix ? v != null && (number == null || !!ix.toSync(ref.entityType, number)) : v != null && !!ix.toSync(ref.entityType, v);
      if (chosen) continue; // somebody's picked another one
      // Cleared here, and nothing was being kept: that's a person's choice.
      if (v == null && was[field] == null) continue;
      // A team's board keeps the manager it was for even if they've been deleted, or it would be nobody's to find.
      if (deleted(before) && !ref.prefix) { if (v != null) changes[field] = null; continue; }
      held[field] = before;
      if (v != null && !ref.prefix) changes[field] = null;
    }
  }
  const refs = Object.keys(held).length ? held : undefined;
  if (stable(refs) !== stable(row.syncRefs)) changes.syncRefs = refs;
  return Object.keys(changes).length ? changes : null;
}

/**
 * Takes records off this device without deleting them for anyone, as when
 * somebody can no longer open the folder they're in. Links to them are kept.
 */
export async function letGo(local: LocalTable, spec: TableSpec, meta: BridgeMeta, which: (row: Row) => boolean = () => true): Promise<number> {
  let gone = 0;
  for (const row of await local.all()) {
    if (!row.syncId || keyOf(row) == null || spec.isPrivate?.(row) || !which(row)) continue;
    // First, or a sync that ran in between would take it for a deletion.
    for (const id of [row.syncId, ...(Array.isArray(row.syncAliases) ? row.syncAliases : [])]) delete meta.known[id];
    await local.remove(keyOf(row));
    gone++;
  }
  return gone;
}

export function stable(value: unknown): string {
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

export const keyOf = (row: Row) => row.id;

/** This table's records belong in a different shared folder, so none are sent to this one or taken from it. */
const elsewhere = (engine: SyncEngine, spaceId: string, spec: TableSpec) => !!engine.holds && !engine.holds(spaceId, spec.entityType);

/**
 * Fields every screen treats as text. A colleague's file can hold anything, and
 * an object in one of these would crash each screen that shows it, on every
 * device, after every reload. The tidied value is shared back like any edit.
 */
const TEXT_FIELDS = ['name', 'company', 'email', 'phone', 'title', 'subject', 'stage', 'status', 'customerName', 'customerEmail', 'employeeName', 'companyName', 'contactName', 'accountNumber', 'department'];
export function tidyText(row: Row): Row {
  for (const f of TEXT_FIELDS) {
    const v = row[f];
    if (v == null || typeof v === 'string') continue;
    row[f] = typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
  }
  return row;
}

/**
 * Takes back private records that an earlier version shared. They're removed
 * from the space, so colleagues' copies go and nobody new receives them. This
 * device keeps its own as unshared records. A copy received from a colleague is
 * dropped unless `keepReceived`. Run before anything else is recorded.
 */
export async function withdrawPrivate(engine: SyncEngine, local: LocalTable, spec: TableSpec, spaceId: string, meta: BridgeMeta, keepReceived: boolean): Promise<number> {
  if (elsewhere(engine, spaceId, spec)) return 0;
  if (!spec.isPrivate) return 0;
  let taken = 0;
  for (const row of await local.all()) {
    if (!row.syncId || keyOf(row) == null || !spec.isPrivate(row)) continue;
    if (row.synced && !keepReceived) await local.remove(keyOf(row));
    else await local.update(keyOf(row), { syncId: undefined, syncHash: undefined, syncVersion: undefined, synced: undefined, syncRefs: undefined });
    delete meta.known[row.syncId];
  }
  for (const r of engine.list(spec.entityType)) {
    if (r.spaceId !== spaceId || ![r, ...r.conflicts].some((v) => !v.deleted && spec.isPrivate!(v.data))) continue;
    engine.remove(spaceId, spec.entityType, r.id);
    delete meta.known[r.id];
    taken++;
  }
  return taken;
}

/** Steps 1 and 2: record this table's local edits in the engine. Returns how many. */
export async function recordLocalChanges(engine: SyncEngine, local: LocalTable, spec: TableSpec, spaceId: string, meta: BridgeMeta, ix?: RefIndex): Promise<number> {
  if (elsewhere(engine, spaceId, spec)) return 0;
  let recorded = 0;
  const rows = await local.all();
  const present = new Set<string>();
  // A screen that saves the copy it was showing can wipe the sync ID, if it was
  // opened before the record was first shared. It's still the same record. Taken
  // for a new one, colleagues would get it under another ID, and whatever pointed
  // at it on their side (someone's place on a course, say) would point at nothing.
  const lost = new Map<string, SyncedRecord>();
  if (spec.key === 'text' && rows.some((r) => !r.syncId)) {
    const held = new Set(rows.map((r) => r.syncId));
    for (const r of engine.list(spec.entityType)) if (r.spaceId === spaceId && !r.deleted && meta.known[r.id] && !held.has(r.id) && typeof r.data.id === 'string') lost.set(r.data.id, r);
  }
  for (const row of rows) {
    if (keyOf(row) == null || spec.isPrivate?.(row)) continue;
    // A teammate's record for the same person lives on in their copy: never treat it as deleted here.
    if (Array.isArray(row.syncAliases) && !row.isDeleted) for (const alias of row.syncAliases) present.add(alias);
    let syncId = row.syncId as string | undefined;
    const was = syncId ? undefined : lost.get(String(row.id));
    if (was) {
      // The links to what isn't here went with it.
      const back: Row = { syncId: was.id, syncHash: fingerprint(syncableData(spec, was.data)), syncVersion: was.version, syncRefs: incomingData(spec, was.data, ix).pending };
      await local.update(keyOf(row), back);
      Object.assign(row, back);
      syncId = was.id;
      lost.delete(String(row.id));
    } else if (!syncId) {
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
    const known = engine.get(syncId), kept = keepLinks(engine, spec, row, ix, known && !known.deleted ? known.data : undefined);
    if (kept) { await local.update(keyOf(row), kept); Object.assign(row, kept); }
    const data = outgoingData(spec, row, ix);
    // If a list was changed, what's kept is the list as it is now. The old one would come back with whoever's missing from it.
    for (const [field, ref] of Object.entries(spec.refs ?? {})) if (ref.many && row.syncRefs?.[field] && stable(row.syncRefs[field]) !== stable(data[field])) {
      row.syncRefs = { ...row.syncRefs, [field]: data[field] };
      await local.update(keyOf(row), { syncRefs: row.syncRefs });
    }
    const hash = fingerprint(data);
    // Marked as noted by this computer, but Biscuit closed before the note was kept. Note it again.
    const held = hash === row.syncHash && row.syncVersion?.endsWith(`-${engine.deviceId}`) ? engine.get(syncId) : null;
    const forgotten = !!held && !held.deleted && held.version < row.syncVersion! && fingerprint(syncableData(spec, held.data)) !== hash;
    if (hash !== row.syncHash || forgotten) {
      // An edit made while a sync was running was made without seeing what that sync
      // brought in. Say which version it was based on, so it shows as a conflict
      // instead of silently replacing a colleague's change.
      const now = engine.get(syncId);
      const missed = !forgotten && now && row.syncVersion && row.syncVersion !== now.version && (now.deleted || fingerprint(syncableData(spec, now.data)) !== row.syncHash);
      const apart = spec.madeApart && now && !now.deleted && !row.syncVersion;
      const saved = engine.put(spaceId, spec.entityType, syncId, data, apart ? { basedOn: null } : missed ? { basedOn: row.syncVersion } : {});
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

/**
 * Shares records this space has never seen. Each row remembers what was last
 * shared, but not where, so after moving to a different space nothing would
 * look changed and nothing would be sent. Call it after a successful sync, when
 * the engine knows everything the space already holds (deletions included).
 */
export async function shareMissing(engine: SyncEngine, local: LocalTable, spec: TableSpec, spaceId: string, meta: BridgeMeta, ix?: RefIndex): Promise<number> {
  if (elsewhere(engine, spaceId, spec)) return 0;
  let shared = 0;
  for (const row of await local.all()) {
    if (keyOf(row) == null || !row.syncId || row.isDeleted || spec.isPrivate?.(row) || engine.get(row.syncId)) continue;
    const data = outgoingData(spec, row, ix);
    const hash = fingerprint(data);
    if (hash !== row.syncHash) continue; // edited meanwhile: the next run records it as usual
    const saved = engine.put(spaceId, spec.entityType, row.syncId, data);
    await local.update(keyOf(row), { syncVersion: saved.version });
    meta.known[row.syncId] = true;
    shared++;
  }
  return shared;
}

export interface Applied {
  added: number;
  updated: number;
  removed: number;
}

/**
 * Whose details to keep for one person with two records. Not every edit is dated,
 * so then it's the record that was changed last: if each side took the other's
 * whenever they differed, the two would swap back and forth for ever.
 */
function theirsIsNewer(mine: Row, theirs: Row, theirVersion: string, spec: TableSpec): boolean {
  const a = mine.updatedAt || '', b = theirs.updatedAt || '';
  if (a !== b) return b > a;
  const auto = !!spec.automatic?.(mine);
  if (auto !== !!spec.automatic?.(theirs)) return auto;
  return theirVersion > (mine.syncVersion || '');
}

/** Step 4: apply teammates' changes to this table. */
export async function applyRemoteChanges(engine: SyncEngine, local: LocalTable, spec: TableSpec, spaceId: string, meta: BridgeMeta, ix?: RefIndex): Promise<Applied> {
  if (elsewhere(engine, spaceId, spec)) return { added: 0, updated: 0, removed: 0 };
  const rows = await local.all();
  const bySyncId = new Map(rows.filter((r) => r.syncId).map((r) => [r.syncId as string, r]));
  const usedKeys = new Set(rows.map(keyOf));
  const matchOf = (row: Row) => (spec.matchBy && typeof row[spec.matchBy] === 'string' ? row[spec.matchBy].trim().toLowerCase() : '') || null;
  const byMatch = new Map<string, Row>();
  if (spec.matchBy) for (const row of rows) { const m = matchOf(row); if (m && !row.isDeleted && !byMatch.has(m)) byMatch.set(m, row); }
  const applied: Applied = { added: 0, updated: 0, removed: 0 };
  for (const r of engine.list(spec.entityType, { includeDeleted: true })) {
    if (r.spaceId !== spaceId) continue;
    const mine = bySyncId.get(r.id);
    if (r.deleted) {
      if (mine && keyOf(mine) != null) {
        if (mine.syncHash && fingerprint(outgoingData(spec, mine, ix)) !== mine.syncHash) continue; // unrecorded local edit: next run
        await local.remove(keyOf(mine));
        applied.removed++;
      }
      delete meta.known[r.id];
      continue;
    }
    if (spec.isPrivate?.(r.data)) continue; // from a colleague still on an older version
    // Never take a teammate's device-only fields, such as their local customer numbers.
    const data = syncableData(spec, r.data);
    const hash = fingerprint(data);
    const { row: localData, pending } = incomingData(spec, data, ix);
    tidyText(localData);
    // The same person added on two devices: keep one row here, and let the other record feed into it.
    let twin = !mine && spec.matchBy ? byMatch.get(matchOf(data) || '') : undefined;
    let keep: 'ours' | 'theirs' | null = null;
    if (!mine && !twin && spec.matchAlso) {
      twin = rows.find((x) => !x.isDeleted && Array.isArray(x.syncAliases) && x.syncAliases.includes(r.id));
      const like = twin ? [twin] : rows.filter((x) => !x.isDeleted && keyOf(x) != null && spec.matchAlso!(x, data));
      if (like.length === 1) { twin = like[0]; keep = spec.matchAlso(twin, data); }
      // Two of them would fit this row, so don't guess which it is.
      if (keep === 'theirs' && engine.list(spec.entityType).filter((x) => x.spaceId === spaceId && spec.matchAlso!(twin!, x.data) === 'theirs').length > 1) { twin = undefined; keep = null; }
    }
    if (twin && twin.syncId !== r.id && keyOf(twin) != null) {
      const aliases: string[] = Array.isArray(twin.syncAliases) ? twin.syncAliases : [];
      const changes: Row = aliases.includes(r.id) ? {} : { syncAliases: [...aliases, r.id] };
      const unrecorded = twin.syncHash && fingerprint(outgoingData(spec, twin, ix)) !== twin.syncHash;
      // Take the teammate's newer details (their own profile, say) unless there's an unshared edit here.
      if (keep !== 'ours' && !unrecorded && fingerprint(outgoingData(spec, { ...twin, ...localData }, ix)) !== fingerprint(outgoingData(spec, twin, ix)) && (keep === 'theirs' || theirsIsNewer(twin, data, r.version, spec))) {
        const { id: _drop, ...rest } = localData;
        Object.assign(changes, rest, { syncRefs: pending });
      }
      if (Object.keys(changes).length) { await local.update(keyOf(twin), changes); Object.assign(twin, changes); applied.updated++; }
      meta.known[r.id] = true;
      continue;
    }
    if (!mine) {
      const arrived = spec.keep?.(localData, r.id) ?? localData;
      const incoming: Row = { ...(spec.fill?.(arrived, r.id) ?? arrived), syncId: r.id, syncHash: hash, syncVersion: r.version, synced: true, ...(pending ? { syncRefs: pending } : {}) };
      if (spec.key === 'text') {
        // A different local record already uses this ID: give the incoming one its own.
        if (incoming.id == null || usedKeys.has(incoming.id)) { if (incoming.id != null) incoming.sharedId = incoming.id; incoming.id = newRecordId(); }
        usedKeys.add(incoming.id);
      } else {
        delete incoming.id;
      }
      const key = await local.add(incoming);
      if (incoming.id == null && key != null) incoming.id = key;
      // Two people's copies of one thing can arrive together, so the second has to find the first.
      const m = keyOf(incoming) != null ? matchOf(incoming) : null;
      if (m && !byMatch.has(m)) byMatch.set(m, incoming);
      meta.known[r.id] = true;
      applied.added++;
      continue;
    }
    if (mine.syncHash === hash) {
      if (mine.syncVersion !== r.version) await local.update(keyOf(mine), { syncVersion: r.version });
      continue;
    }
    if (fingerprint(outgoingData(spec, mine, ix)) !== mine.syncHash) continue; // unrecorded local edit: next run
    const says = spec.keep?.(localData, r.id, mine) ?? localData;
    const changes: Row = { ...(spec.fill?.(says, r.id, mine) ?? says), syncHash: hash, syncVersion: r.version, synced: true, syncRefs: pending };
    if (spec.key === 'text') { if (typeof data.id === 'string') changes.sharedId = data.id === mine.id ? undefined : data.id; delete changes.id; } // the local key stays as it is
    for (const k of Object.keys(syncableData(spec, mine))) if (!(k in says) && !(spec.key === 'text' && k === 'id')) changes[k] = undefined;
    await local.update(keyOf(mine), changes);
    applied.updated++;
  }
  return applied;
}

export function conflictsFor(engine: SyncEngine, spaceId: string, entityTypes?: string[]): SyncedRecord[] {
  return engine.conflicts().filter((c) => c.spaceId === spaceId && engine.belongs(spaceId, c.entityType) && (!entityTypes || entityTypes.includes(c.entityType)));
}

/**
 * Fills in references whose target arrived later in the same run (a manager
 * listed after their report, say). The shared form doesn't change, so nothing
 * is sent back.
 */
export async function resolvePendingRefs(local: LocalTable, spec: TableSpec, ix: RefIndex): Promise<number> {
  if (!spec.refs) return 0;
  let fixed = 0;
  for (const row of await local.all()) {
    if (!row.syncRefs || keyOf(row) == null) continue;
    const shared: Row = {};
    for (const f of Object.keys(row.syncRefs)) shared[f] = row.syncRefs[f];
    const { row: back, pending } = incomingData({ ...spec, refs: Object.fromEntries(Object.entries(spec.refs).filter(([f]) => f in shared)) }, shared, ix);
    const changes: Row = {};
    for (const f of Object.keys(shared)) if (!pending || !(f in pending)) changes[f] = back[f];
    if (!Object.keys(changes).length) continue;
    changes.syncRefs = pending;
    await local.update(keyOf(row), changes);
    fixed++;
  }
  return fixed;
}

/** A RefIndex built from rows already in memory: entityType → rows with `id` and `syncId`. */
export function buildRefIndex(rowsByType: Record<string, Row[]>): RefIndex {
  const toSync = new Map<string, Map<string, string>>();
  const toLocal = new Map<string, Map<string, unknown>>();
  for (const [type, rows] of Object.entries(rowsByType)) {
    const a = new Map<string, string>();
    const b = new Map<string, unknown>();
    for (const r of rows) {
      if (!r.syncId || r.id == null || r.isDeleted) continue;
      const aliases: string[] = Array.isArray(r.syncAliases) ? r.syncAliases : [];
      // Somebody added on two computers has two IDs. Every computer has to use the same one in
      // links to them, or each would correct the other's for ever, so it's the first in order.
      a.set(String(r.id), aliases.reduce((x, y) => (y < x ? y : x), r.syncId as string));
      b.set(r.syncId, r.id);
      // A teammate's record for the same person points here too.
      for (const alias of aliases) if (!b.has(alias)) b.set(alias, r.id);
    }
    toSync.set(type, a);
    toLocal.set(type, b);
  }
  return {
    toSync: (type, id) => (id == null ? undefined : toSync.get(type)?.get(String(id))),
    toLocal: (type, syncId) => toLocal.get(type)?.get(syncId),
  };
}
