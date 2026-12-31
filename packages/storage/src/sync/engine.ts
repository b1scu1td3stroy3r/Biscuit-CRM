// packages/storage/src/sync/engine.ts
//
// The provider-neutral sync engine (docs/architecture.md, section 5).
//
// Guarantees, each covered by tests/syncEngine.test.ts:
//   - Local edits are applied at once and kept in an outbox until a provider
//     write succeeds. Nothing is marked synced before that.
//   - Replayed changes (after a crash or retry) are applied once.
//   - Concurrent edits are detected, never silently overwritten: both versions
//     are kept, and every device shows the same winner whatever order changes
//     arrive in, so all devices converge.
//   - Deletions are tombstones and sync like edits.
//   - A device's read position advances only after a batch has been applied.
//   - Files are fetched a few at a time, but always applied in the same order.
//   - Spaces the provider refuses are never read, and writes to them are
//     reported as permission_denied and kept locally.
//   - State is plain JSON, so it can be saved and resumed after a reload.

import { newRecordId } from '../contract/ids';
import type { StorageError } from '../contract/types';
import { FILES_A_TIME, inParts, summaryDue, sumUp, usable } from './summary';
import type { BatchRef, ChangeBatch, ChangeLogStore, RecordChange, RecordStatus, SpaceInfo, SummaryRef, SyncedRecord } from './types';

const MAX_BATCH_CHANGES = 5_000;
/** Written per file. Colleagues refuse a file over the limit above, for good, so stay well under it. */
const CHANGES_PER_FILE = 1_000;
/** Kinds of record whose last few versions are kept, so two people's changes can be put together (customerMerge.ts). */
const KEEPS_SAID = new Set(['businessDetails', 'businessSetup', 'vatNumber', 'taxRates', 'departmentTools']); // whoChanged.ts
const KEEPS_BEFORE = new Set(['contact']);
const VERSIONS_KEPT = 20;
/** Files fetched at the same time. They're still applied one by one, in order. */
export const READ_AT_ONCE = 6;
/** How long one of this device's own files has to be missing before it's put back. Some storage takes a while to show a new one. */
export const MEND_AFTER_MS = 2 * 60_000;
const MOST_MENDED = 50;
const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);

export interface SyncState {
  deviceId: string;
  /** The signed-in account, as the provider names it (used as updatedBy for this device's own edits). */
  actor?: string;
  /** Next batch number this device will write, per space. Numbers are unbroken within a space. */
  nextSeq: Record<string, number>;
  /** The account that first wrote each device's files, per space. Later files from another account are rejected. */
  deviceAuthors: Record<string, Record<string, string>>;
  clock: { ms: number; counter: number };
  records: Record<string, SyncedRecord>;
  /** Local changes not yet written to the provider, per space. */
  outbox: Record<string, RecordChange[]>;
  /** Highest batch applied, per space and device. */
  cursors: Record<string, Record<string, number>>;
  appliedMutations: Record<string, true>;
  /** Per record: versions that a later version was built on, or that were resolved. */
  superseded: Record<string, Record<string, true>>;
  /** For KEEPS_BEFORE: what each recent version was built on, and what it said once something replaced it. This device's own, never sent. */
  before?: Record<string, Record<string, { from: string[]; data?: Record<string, unknown> }>>;
  /** For KEEPS_SAID: the last thing each device said, even once somebody has built on it. This device's own notes, never sent. */
  said?: Record<string, Record<string, { version: string; data: Record<string, unknown> }>>;
  /** Per space: how many of this device's own files its latest summary stands for. */
  summarised?: Record<string, number>;
  /** Per space and device: files passed over because the wrong account had written them. The real one may be put back. */
  passed?: Record<string, Record<string, number[]>>;
  /** Per space: this device's own files that it has no note of writing, as after its browser was put back from an older copy. Read like a colleague's. */
  unread?: Record<string, number[]>;
  /** Per space: this device's own files that aren't there as it wrote them, and when that was first seen. 0: what they said has been sent again. */
  gone?: Record<string, Record<string, number>>;
  /** Per space: files that say something again under a new number, and the versions either side of what they stand for. */
  again?: Record<string, Record<string, [lo: string, hi: string]>>;
  /** Per space, once some kinds belong in another folder: this device's files up to this number may still have some in. 0: they've all been seen to. */
  cleaning?: Record<string, number>;
  /** Last error per space, e.g. permission_denied. */
  spaceErrors: Record<string, StorageError['kind']>;
}

export function newSyncState(deviceId: string = newRecordId(), actor?: string): SyncState {
  return { deviceId, actor, nextSeq: {}, deviceAuthors: {}, clock: { ms: 0, counter: 0 }, records: {}, outbox: {}, cursors: {}, appliedMutations: {}, superseded: {}, spaceErrors: {} };
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** The same data whatever order its keys are in. */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameData(x, b[i]));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return (a ?? null) === (b ?? null);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => sameData((a as any)[k], (b as any)[k]));
}
type Version = { deleted: boolean; data: Record<string, unknown> };
/** Two people arriving at the same result, e.g. both devices combining the same payments, is agreement, not a conflict. */
const agree = (a: Version, b: Version) => a.deleted === b.deleted && (a.deleted || sameData(a.data, b.data));

/** Parse the millisecond and counter parts of a version stamp. */
function parseVersion(v: string): { ms: number; counter: number } | null {
  const m = /^(\d{15})-(\d{6})-/.exec(v);
  return m ? { ms: Number(m[1]), counter: Number(m[2]) } : null;
}

function hasDangerousKeys(v: unknown, depth = 0): boolean {
  if (depth > 32) return true;
  if (Array.isArray(v)) return v.some((x) => hasDangerousKeys(x, depth + 1));
  if (v && typeof v === 'object') {
    return Object.keys(v).some((k) => DANGEROUS.has(k) || hasDangerousKeys((v as any)[k], depth + 1));
  }
  return false;
}

/** Validate a batch read from the provider. Returns null if it must be rejected. */
export function validateBatch(raw: unknown, ref: BatchRef): ChangeBatch | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const b = raw as Partial<ChangeBatch>;
  if (b.format !== 'biscuit-changes' || b.formatVersion !== 1) return null;
  // The file must be where it says it is: a batch cannot claim another device's identity.
  if (b.deviceId !== ref.deviceId || b.seq !== ref.seq) return null;
  return validChanges(b.changes, ref.deviceId) ? (b as ChangeBatch) : null;
}

/** The changes in one part of a summary, held to the same rules as a file. Null if it must not be used. */
function summaryChanges(raw: unknown, ref: SummaryRef): RecordChange[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = raw as any;
  if (s.format !== 'biscuit-summary' || s.formatVersion !== 1 || s.deviceId !== ref.deviceId || s.upTo !== ref.upTo || s.part !== ref.part || s.parts !== ref.parts) return null;
  return validChanges(s.changes, ref.deviceId) ? s.changes : null;
}

function validChanges(changes: unknown, deviceId: string): changes is RecordChange[] {
  if (!Array.isArray(changes) || changes.length > MAX_BATCH_CHANGES) return false;
  if (hasDangerousKeys(changes)) return false;
  for (const c of changes as RecordChange[]) {
    if (!c || typeof c !== 'object') return false;
    if (typeof c.mutationId !== 'string' || typeof c.id !== 'string' || typeof c.entityType !== 'string') return false;
    // These become keys in the engine's own lists, so names of built-in object parts are refused.
    if ([c.mutationId, c.id, c.entityType, c.baseVersion, ...(Array.isArray(c.resolves) ? c.resolves : [])].some((k) => DANGEROUS.has(k as string))) return false;
    if (c.op !== 'put' && c.op !== 'delete') return false;
    if (typeof c.version !== 'string' || !parseVersion(c.version) || !c.version.endsWith(`-${deviceId}`)) return false;
    if (c.baseVersion !== null && typeof c.baseVersion !== 'string') return false;
    if (c.op === 'put' && (!c.data || typeof c.data !== 'object' || Array.isArray(c.data))) return false;
    if (c.resolves !== undefined && (!Array.isArray(c.resolves) || c.resolves.some((r) => typeof r !== 'string'))) return false;
  }
  return true;
}

export interface SyncReport {
  pushed: Record<string, number>;
  pulled: Record<string, number>;
  rejectedBatches: { spaceId: string; deviceId: string; seq: number; reason: string }[];
  errors: Record<string, StorageError>;
  spaces: SpaceInfo[];
  /** Spaces where at least the first file from everyone has been read. */
  begun?: string[];
  /** Colleagues' computers with signed files from before files named their space, which only those computers can replace (BatchRef.old). */
  old?: { spaceId: string; deviceId: string; by: string; files: number; expired: boolean }[];
}

export class SyncEngine {
  private state: SyncState;
  /** Takes out what must never be shared, whoever is writing it: an edit, a merge or a settled clash (lockedDetails.ts). */
  clean?: (entityType: string, data: Record<string, unknown>) => Record<string, unknown>;

  /**
   * Whether a kind of record belongs in a space (folders.ts). If it's set, nothing
   * else can be sent there, whichever part of Biscuit asks.
   */
  holds?: (spaceId: string, entityType: string) => boolean;
  /** Changes to records that aren't this space's stop here, before they're recorded anywhere. */
  private check(spaceId: string, entityType: string): void {
    if (this.holds && !this.holds(spaceId, entityType)) throw new Error(`Biscuit CRM stopped a record going to the wrong shared folder (${entityType}).`);
  }

  /** False only for a kind that's known to belong in another space. One from a newer Biscuit is left where it arrived. */
  belongs(spaceId: string, entityType: string): boolean {
    try { return !this.holds || this.holds(spaceId, entityType); } catch { return true; }
  }

  /** The files last listed in each space, and how many of its own this device had written by then. */
  private readonly seen = new Map<string, { files: BatchRef[]; written: number }>();

  constructor(private readonly store: ChangeLogStore, state: SyncState = newSyncState(), private readonly now: () => number = Date.now) {
    this.state = clone(state);
  }

  /** Plain JSON, for saving to IndexedDB and resuming later. */
  exportState(): SyncState {
    return clone(this.state);
  }

  get deviceId(): string {
    return this.state.deviceId;
  }

  /** Changes noted here that haven't reached the space yet. */
  get waiting(): boolean {
    return Object.values(this.state.outbox).some((o) => o.length > 0);
  }

  /**
   * The account behind the version of a record that's showing, or this device's
   * own if `version` is null, exactly as the storage recorded it. Unlike
   * updatedBy, it's the same on every device, and never a name someone typed.
   * Empty until this device has written something to the space.
   */
  authorOf(r: { spaceId: string; version: string | null }): string {
    const device = r.version === null ? this.state.deviceId : r.version.slice(23);
    const known = this.state.deviceAuthors[r.spaceId] ?? {};
    return Object.hasOwn(known, device) ? known[device] : '';
  }

  /** The last thing each device said about a record of a kind in KEEPS_SAID. */
  said(id: string): { version: string; data: Record<string, unknown> }[] { return clone(Object.values(this.state.said?.[id] ?? {})); }

  /** The first version of a record there's any trace of. It ends with the ID of the device that wrote it. */
  firstVersion(id: string): string | undefined {
    const r = this.state.records[id];
    return r && [r.version, ...r.conflicts.map((c) => c.version), ...Object.keys(this.state.superseded[id] ?? {})].filter((v) => parseVersion(v)).sort()[0];
  }
  /** Who the storage says wrote it. */
  firstAuthor(id: string): string {
    const r = this.state.records[id], first = this.firstVersion(id);
    return r && first ? this.authorOf({ spaceId: r.spaceId, version: first }) : '';
  }

  /** When each device last changed something in a space, by its own clock, and who the storage says it is. */
  lastWrites(spaceId: string): { deviceId: string; at: number; author: string }[] {
    const at = new Map<string, number>();
    const saw = (version: string) => { const v = parseVersion(version), d = version.slice(23); if (v && v.ms > (at.get(d) ?? 0)) at.set(d, v.ms); };
    for (const r of Object.values(this.state.records)) if (r.spaceId === spaceId) for (const v of [r.version, ...r.conflicts.map((c) => c.version), ...Object.keys(this.state.superseded[r.id] ?? {})]) saw(v);
    const authors = this.state.deviceAuthors[spaceId] ?? {};
    return [...at].map(([deviceId, ms]) => ({ deviceId, at: ms, author: Object.hasOwn(authors, deviceId) ? authors[deviceId] : '' }));
  }

  // Hybrid logical clock: never goes backwards, and moves past any version seen.
  private tick(seen?: string): string {
    const c = this.state.clock;
    const wall = this.now();
    const other = seen ? parseVersion(seen) : null;
    const ms = Math.max(wall, c.ms, other?.ms ?? 0);
    let counter = ms === c.ms ? c.counter + 1 : 0;
    if (other && ms === other.ms) counter = Math.max(counter, other.counter + 1);
    this.state.clock = { ms, counter };
    return `${pad(ms, 15)}-${pad(counter, 6)}-${this.state.deviceId}`;
  }

  private observe(version: string) {
    const v = parseVersion(version);
    const c = this.state.clock;
    if (v && (v.ms > c.ms || (v.ms === c.ms && v.counter > c.counter))) this.state.clock = { ...v };
  }

  // ---- reading ----

  get(id: string): SyncedRecord | undefined {
    const r = this.state.records[id];
    return r ? clone(r) : undefined;
  }

  /** Which records there are of each kind. A sync asks for every kind several times, and looking through all of them each time was most of the work. A record never changes kind or goes. */
  private byKind: Map<string, string[]> | null = null;
  private ids(): Map<string, string[]> {
    if (!this.byKind) { this.byKind = new Map(); for (const r of Object.values(this.state.records)) this.note(r.entityType, r.id); }
    return this.byKind;
  }
  private note(kind: string, id: string): void { const l = this.byKind!.get(kind); if (l) l.push(id); else this.byKind!.set(kind, [id]); }

  list(entityType?: string, opts: { includeDeleted?: boolean } = {}): SyncedRecord[] {
    const all = entityType ? (this.ids().get(entityType) ?? []).map((id) => this.state.records[id]) : Object.values(this.state.records);
    return all.filter((r) => opts.includeDeleted || !r.deleted).map(clone);
  }

  conflicts(): SyncedRecord[] {
    return Object.values(this.state.records).filter((r) => r.conflicts.some((c) => !agree(c, r))).map(clone);
  }

  /**
   * The record as it was before its conflicting versions went separate ways.
   * Null if this device doesn't know, which is never a reason to guess.
   */
  before(id: string): Record<string, unknown> | null {
    const r = this.state.records[id], known = this.state.before?.[id];
    if (!r || !known || !r.conflicts.length || [r, ...r.conflicts].some((v) => v.deleted)) return null;
    const older = (version: string) => {
      const seen = new Set<string>(), todo = [version];
      while (todo.length) {
        const v = todo.pop()!;
        for (const f of Object.hasOwn(known, v) ? known[v].from : []) if (!seen.has(f)) { seen.add(f); todo.push(f); }
      }
      return seen;
    };
    const lines = [r, ...r.conflicts].map((v) => older(v.version));
    const shared = [...lines[0]].filter((v) => lines.every((l) => l.has(v))).sort();
    const last = shared.pop();
    // If the versions meet at two places and neither came from the other, there's no single "before".
    if (!last || !Object.hasOwn(known, last) || !shared.every((v) => older(last).has(v))) return null;
    const data = known[last].data;
    return data ? clone(data) : null;
  }

  status(id: string): RecordStatus {
    const r = this.state.records[id];
    if (!r) return 'local_only';
    const pending = (this.state.outbox[r.spaceId] ?? []).some((c) => c.id === id);
    if (pending) {
      const err = this.state.spaceErrors[r.spaceId];
      if (err === 'permission_denied') return 'permission_denied';
      return err ? 'error' : 'pending';
    }
    if (r.conflicts.some((c) => !agree(c, r))) return 'conflict';
    return 'synced';
  }

  // ---- local edits ----

  put(spaceId: string, entityType: string, id: string, data: Record<string, unknown>, opts: { resolves?: string[]; basedOn?: string | null } = {}): SyncedRecord {
    this.check(spaceId, entityType);
    const current = this.state.records[id];
    // Building on a version also settles any others that say exactly the same.
    const settled = [...(opts.resolves ?? []), ...(current && opts.basedOn === undefined ? current.conflicts.filter((c) => agree(c, current)).map((c) => c.version) : [])];
    const change: RecordChange = {
      mutationId: newRecordId(),
      entityType,
      id,
      op: 'put',
      // basedOn: what the person was looking at, if a colleague's change has arrived since. Null if they'd seen nothing.
      baseVersion: opts.basedOn === undefined ? current?.version ?? null : opts.basedOn,
      version: this.tick(),
      data: clone(this.clean ? this.clean(entityType, data) : data),
      ...(settled.length ? { resolves: settled } : {}),
    };
    this.applyChange(spaceId, change, this.state.actor);
    (this.state.outbox[spaceId] ??= []).push(change);
    return this.get(id)!;
  }

  remove(spaceId: string, entityType: string, id: string): void {
    this.check(spaceId, entityType);
    const current = this.state.records[id];
    // As in put: others that say exactly the same go with it, or a copy of what was deleted would clash with the deletion.
    const same = (current?.conflicts ?? []).filter((c) => agree(c, current!)).map((c) => c.version);
    const change: RecordChange = { mutationId: newRecordId(), entityType, id, op: 'delete', baseVersion: current?.version ?? null, version: this.tick(), ...(same.length ? { resolves: same } : {}) };
    this.applyChange(spaceId, change, this.state.actor);
    (this.state.outbox[spaceId] ??= []).push(change);
  }

  /**
   * Deletes a record whose kind belongs in another space, once it's there. The
   * one thing that can be said here about one: a deletion has nothing in it.
   */
  takeOut(id: string): void {
    const r = this.state.records[id];
    if (!r || ![r, ...r.conflicts].some((v) => !v.deleted)) return;
    const change: RecordChange = { mutationId: newRecordId(), entityType: r.entityType, id, op: 'delete', baseVersion: r.version, version: this.tick(), resolves: [r, ...r.conflicts].map((v) => v.version) };
    this.applyChange(r.spaceId, change, this.state.actor);
    (this.state.outbox[r.spaceId] ??= []).push(change);
  }

  /** Changes made here that never reached a space. */
  unsent(spaceId: string): RecordChange[] { return clone(this.state.outbox[spaceId] ?? []); }

  /** Every device that has ever written one of these kinds in a space. */
  writersOf(spaceId: string, kind: (entityType: string) => boolean): string[] {
    const out = new Set<string>();
    for (const r of Object.values(this.state.records)) if (r.spaceId === spaceId && kind(r.entityType)) for (const v of [r.version, ...r.conflicts.map((c) => c.version), ...Object.keys(this.state.superseded[r.id] ?? {})]) if (parseVersion(v)) out.add(v.slice(23));
    return [...out];
  }

  /** Keep one version of a conflicted record and mark the others resolved. */
  resolve(id: string, keepVersion: string): SyncedRecord {
    const r = this.state.records[id];
    if (!r) throw new Error('No such record.');
    const all = [{ version: r.version, deleted: r.deleted, data: r.data }, ...r.conflicts];
    const keep = all.find((v) => v.version === keepVersion);
    if (!keep) throw new Error('That version is not one of the conflicting versions.');
    const resolves = all.map((v) => v.version);
    if (keep.deleted) {
      const change: RecordChange = { mutationId: newRecordId(), entityType: r.entityType, id, op: 'delete', baseVersion: r.version, version: this.tick(), resolves };
      this.applyChange(r.spaceId, change, this.state.actor);
      (this.state.outbox[r.spaceId] ??= []).push(change);
      return this.get(id)!;
    }
    return this.put(r.spaceId, r.entityType, id, keep.data, { resolves });
  }

  // ---- merge ----

  /**
   * Merge one change. Each record keeps its "heads": versions nobody has built
   * on yet. A change supersedes the version it was based on (and any versions
   * it resolves). The highest head is shown; the other heads are conflicts.
   * Because this only adds to sets, devices end up identical whatever order
   * changes arrive in.
   */
  private applyChange(spaceId: string, c: RecordChange, author: string | undefined): void {
    if (this.state.appliedMutations[c.mutationId]) return;
    this.state.appliedMutations[c.mutationId] = true;
    this.observe(c.version);

    const current = this.state.records[c.id];
    // A record cannot move between spaces through sync: that would let a writer
    // in one department change another department's data.
    if (current && current.spaceId !== spaceId) return;

    const superseded = (this.state.superseded[c.id] ??= {});
    if (c.baseVersion) superseded[c.baseVersion] = true;
    for (const v of c.resolves ?? []) superseded[v] = true;

    type Head = SyncedRecord['conflicts'][number];
    const head = (v: Head): Head => ({ version: v.version, deleted: v.deleted, data: v.data, updatedBy: v.updatedBy });
    const incoming: Head = { version: c.version, deleted: c.op === 'delete', data: c.op === 'put' ? clone(c.data ?? {}) : {}, updatedBy: author };

    const heads = (current ? [head(current), ...current.conflicts.map(head)] : []).filter(
      (h) => !superseded[h.version] && h.version !== c.version
    );
    if (!superseded[c.version]) heads.push(incoming);
    if (c.op === 'put' && KEEPS_SAID.has(current?.entityType ?? c.entityType)) {
      const by = ((this.state.said ??= {})[c.id] ??= {}), device = c.version.slice(23);
      if (!Object.hasOwn(by, device) || by[device].version < c.version) by[device] = { version: c.version, data: clone(c.data ?? {}) };
    }
    if (KEEPS_BEFORE.has(current?.entityType ?? c.entityType)) this.remember(c, incoming, current ? [head(current), ...current.conflicts] : [], heads);
    if (!heads.length) return; // everything here has been built on already

    heads.sort((x, y) => y.version.localeCompare(x.version));
    const [winner, ...rest] = heads;
    if (!current && this.byKind) this.note(c.entityType, c.id);
    this.state.records[c.id] = {
      id: c.id,
      spaceId,
      entityType: current?.entityType ?? c.entityType,
      version: winner.version,
      deleted: winner.deleted,
      data: winner.data,
      updatedBy: winner.updatedBy,
      conflicts: rest.sort((x, y) => x.version.localeCompare(y.version)),
    };
  }

  /** Keeps what a version said when something is built on it. Nothing is kept of a deleted record. */
  private remember(c: RecordChange, incoming: SyncedRecord['conflicts'][number], were: SyncedRecord['conflicts'], heads: SyncedRecord['conflicts']): void {
    const all = (this.state.before ??= {});
    if (incoming.deleted || heads.some((h) => h.deleted)) { delete all[c.id]; return; }
    const known = Object.hasOwn(all, c.id) ? all[c.id] : (all[c.id] = {});
    known[c.version] = { from: [...new Set([c.baseVersion, ...(c.resolves ?? [])].filter((v): v is string => !!v))] };
    const showing = new Set(heads.map((h) => h.version));
    for (const v of [...were, incoming]) {
      if (showing.has(v.version) || v.deleted) continue;
      known[v.version] = { from: Object.hasOwn(known, v.version) ? known[v.version].from : [], data: v.data };
    }
    const old = Object.keys(known).filter((v) => !showing.has(v)).sort();
    for (const v of old.slice(0, Math.max(0, old.length - VERSIONS_KEPT))) delete known[v];
  }

  // ---- talking to the provider ----

  async push(): Promise<Pick<SyncReport, 'pushed' | 'errors'>> {
    const pushed: Record<string, number> = {};
    const errors: Record<string, StorageError> = {};
    for (const spaceId of Object.keys(this.state.outbox)) while (this.state.outbox[spaceId].length) {
      const changes = this.state.outbox[spaceId].slice(0, CHANGES_PER_FILE);
      let sent = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        const batch: ChangeBatch = {
          format: 'biscuit-changes',
          formatVersion: 1,
          deviceId: this.state.deviceId,
          seq: this.state.nextSeq[spaceId] ?? 1,
          createdAt: new Date(this.now()).toISOString(),
          changes: clone(changes),
        };
        const res = await this.store.appendBatch(spaceId, batch);
        if (res.ok) {
          // Acknowledged only after the provider confirmed the write.
          this.state.nextSeq[spaceId] = batch.seq + 1;
          (this.state.deviceAuthors[spaceId] ??= {})[this.state.deviceId] = res.value.author;
          (this.state.cursors[spaceId] ??= {})[this.state.deviceId] = batch.seq;
          this.state.outbox[spaceId] = this.state.outbox[spaceId].slice(changes.length);
          delete this.state.spaceErrors[spaceId];
          pushed[spaceId] = (pushed[spaceId] ?? 0) + changes.length;
          sent = true;
          break;
        }
        if (res.error.kind === 'conflict') {
          // That number was used, e.g. by a write that succeeded before a crash. Use the next one, and see what's in it (pull).
          this.state.nextSeq[spaceId] = batch.seq + 1;
          this.toRead(spaceId, batch.seq);
          continue;
        }
        this.state.spaceErrors[spaceId] = res.error.kind;
        errors[spaceId] = res.error;
        break;
      }
      if (!sent) break; // the rest waits, in order, for the next run
    }
    return { pushed, errors };
  }

  /**
   * Fetch colleagues' changes, from every space or just one. Asking for one
   * space that cannot be opened is reported as an error, so losing access is
   * never mistaken for "nothing new".
   */
  async pull(onlySpaceId?: string, onProgress?: (done: number, total: number) => void): Promise<Omit<SyncReport, 'pushed'>> {
    const pulled: Record<string, number> = {};
    const errors: Record<string, StorageError> = {};
    const rejectedBatches: SyncReport['rejectedBatches'] = [], begun: string[] = [];

    let spaces: SpaceInfo[];
    if (onlySpaceId) {
      const one = await this.store.getSpace(onlySpaceId);
      if (!one.ok) {
        this.state.spaceErrors[onlySpaceId] = one.error.kind;
        return { pulled, errors: { [onlySpaceId]: one.error }, rejectedBatches, spaces: [] };
      }
      spaces = [one.value];
    } else {
      const spacesRes = await this.store.listSpaces();
      if (!spacesRes.ok) return { pulled, errors: { '*': spacesRes.error }, rejectedBatches, spaces: [] };
      spaces = spacesRes.value;
    }

    const old: NonNullable<SyncReport['old']> = [];
    for (const space of spaces) {
      const listed = await this.store.listBatches(space.id, { old: true });
      if (!listed.ok) {
        errors[space.id] = listed.error;
        this.state.spaceErrors[space.id] = listed.error.kind;
        continue;
      }
      this.seen.set(space.id, { files: listed.value, written: (this.state.nextSeq[space.id] ?? 1) - 1 });
      for (const f of listed.value) if (f.old && f.deviceId !== this.state.deviceId) {
        const seen = old.find((o) => o.spaceId === space.id && o.deviceId === f.deviceId);
        if (seen) seen.files++;
        else old.push({ spaceId: space.id, deviceId: f.deviceId, by: f.old.by ?? '', files: 1, expired: f.old.expired });
      }
      const cursor = (this.state.cursors[space.id] ??= {});
      const knownAuthors = (this.state.deviceAuthors[space.id] ??= {});
      // Some providers (Google Drive) allow two files with the same name. If a
      // device and number appear twice, prefer the file from that device's known author.
      const byKey = new Map<string, BatchRef>();
      for (const ref of listed.value) {
        const key = `${ref.deviceId}/${ref.seq}`;
        const seen = byKey.get(key);
        if (!seen || (seen.author !== knownAuthors[ref.deviceId] && ref.author === knownAuthors[ref.deviceId])) byKey.set(key, ref);
      }
      const todo = [...byKey.values()]
        .filter((b) => b.deviceId !== this.state.deviceId && b.seq > (cursor[b.deviceId] ?? 0))
        // Everyone's first file before anyone's second, because a space's currency is in its founder's (homeCurrencySync.ts).
        .sort((a, b) => Number(a.seq > 1) - Number(b.seq > 1) || (a.deviceId === b.deviceId ? a.seq - b.seq : a.deviceId.localeCompare(b.deviceId)));

      // Our own batches written before a crash: make sure we never reuse their numbers.
      const next = this.state.nextSeq[space.id] ?? 1;
      for (const own of listed.value.filter((b) => b.deviceId === this.state.deviceId)) {
        if (own.seq >= next) this.toRead(space.id, own.seq);
        if (own.seq >= (this.state.nextSeq[space.id] ?? 1)) this.state.nextSeq[space.id] = own.seq + 1;
        if (own.seq === cursor[this.state.deviceId]) knownAuthors[this.state.deviceId] ??= own.author;
      }

      this.seen.set(space.id, { files: listed.value, written: (this.state.nextSeq[space.id] ?? 1) - 1 });
      // And read what's in them. After a restore from an older copy, only the files have it.
      const unread = this.state.unread?.[space.id] ?? [];
      for (const seq of [...unread]) {
        const ref = byKey.get(`${this.state.deviceId}/${seq}`), author = knownAuthors[this.state.deviceId];
        if (ref && (!author || ref.author === author)) {
          const raw = await this.store.readBatch(space.id, ref);
          if (!raw.ok) { errors[space.id] = raw.error; break; }
          const batch = validateBatch(raw.value, ref);
          if (batch) { for (const change of batch.changes) this.applyChange(space.id, change, ref.author); pulled[space.id] = (pulled[space.id] ?? 0) + batch.changes.length; }
        }
        unread.splice(unread.indexOf(seq), 1);
      }

      const authors = (this.state.deviceAuthors[space.id] ??= {});
      const stopped = new Set<string>();

      // Devices this one has read nothing from yet: start from their summary, if there's one to trust.
      const wait = await this.startFromSummaries(space.id, listed.value, pulled);
      if (wait) {
        errors[space.id] = wait;
        continue;
      }

      // Files passed over before, now that the right account's is there. Merging doesn't mind the order.
      for (const [deviceId, seqs] of Object.entries(this.state.passed?.[space.id] ?? {})) for (const seq of [...seqs]) {
        const ref = byKey.get(`${deviceId}/${seq}`);
        if (!ref || ref.old?.expired || ref.author !== authors[deviceId]) continue;
        const raw = await this.store.readBatch(space.id, ref);
        if (!raw.ok) { errors[space.id] = raw.error; break; }
        const batch = validateBatch(raw.value, ref);
        if (batch) { for (const change of batch.changes) this.applyChange(space.id, change, ref.author); pulled[space.id] = (pulled[space.id] ?? 0) + batch.changes.length; }
        seqs.splice(seqs.indexOf(seq), 1);
      }

      // Fetch the next few while one is being applied. Only files that will be
      // wanted: nothing after a gap, or already known to be from the wrong account.
      const reads = new Map<BatchRef, ReturnType<ChangeLogStore['readBatch']>>();
      const upTo: Record<string, number> = {};
      let ahead = 0;
      const fetchAhead = () => {
        while (ahead < todo.length && reads.size < READ_AT_ONCE) {
          const next = todo[ahead++];
          if (stopped.has(next.deviceId) || next.seq !== (upTo[next.deviceId] ?? cursor[next.deviceId] ?? 0) + 1) continue;
          upTo[next.deviceId] = next.seq;
          if (next.old?.expired || (authors[next.deviceId] && authors[next.deviceId] !== next.author)) continue;
          const read = this.store.readBatch(space.id, next);
          read.catch(() => {}); // thrown when its turn comes, or not needed after all
          reads.set(next, read);
        }
      };

      for (const [i, ref] of todo.entries()) {
        onProgress?.(i, todo.length);
        fetchAhead();
        const fetched = reads.get(ref);
        reads.delete(ref);
        if (stopped.has(ref.deviceId) || ref.seq <= (cursor[ref.deviceId] ?? 0)) continue; // a summary may have covered it
        // Apply each device's batches in unbroken order. A missing number means
        // the file is not visible yet, so wait rather than skip it for ever.
        if (ref.seq !== (cursor[ref.deviceId] ?? 0) + 1) {
          stopped.add(ref.deviceId);
          continue;
        }
        // Too old to be read. Waiting would hold up everything after it, for ever if that computer has gone.
        // Nothing's lost by going past: when its writer puts it right, what it said comes under a new number.
        if (ref.old?.expired) {
          cursor[ref.deviceId] = ref.seq;
          continue;
        }
        if (authors[ref.deviceId] && authors[ref.deviceId] !== ref.author) {
          // Skip it permanently (and report it) so the real device's later files still apply.
          rejectedBatches.push({ spaceId: space.id, deviceId: ref.deviceId, seq: ref.seq, reason: `written by ${ref.author}, but this device belongs to ${authors[ref.deviceId]}` });
          cursor[ref.deviceId] = ref.seq;
          ((((this.state.passed ??= {})[space.id] ??= {})[ref.deviceId] ??= []) as number[]).push(ref.seq);
          continue;
        }
        const raw = await (fetched ?? this.store.readBatch(space.id, ref));
        if (!raw.ok) {
          // Stop this device here and retry next time, so nothing is skipped.
          errors[space.id] = raw.error;
          stopped.add(ref.deviceId);
          // Asked to slow down: asking for other people's files only makes the wait longer.
          if (raw.error.kind === 'quota') break;
          continue;
        }
        const batch = validateBatch(raw.value, ref);
        if (batch) authors[ref.deviceId] ??= ref.author;
        if (!batch) {
          rejectedBatches.push({ spaceId: space.id, deviceId: ref.deviceId, seq: ref.seq, reason: 'invalid or forged batch' });
        } else {
          for (const change of batch.changes) this.applyChange(space.id, change, ref.author);
          pulled[space.id] = (pulled[space.id] ?? 0) + batch.changes.length;
        }
        // Advance only after the batch was applied (or permanently rejected).
        cursor[ref.deviceId] = ref.seq;
      }
      if ([...byKey.values()].every((b) => b.deviceId === this.state.deviceId || !!cursor[b.deviceId])) begun.push(space.id);
    }
    return { pulled, errors, rejectedBatches, spaces, begun, ...(old.length ? { old } : {}) };
  }

  /**
   * Only for devices nothing has been read from: a summary leaves out versions
   * someone part way through a device's files may be holding. Anything wrong with
   * one just means its files are read instead. Returns an error only if the
   * storage asked for a pause.
   */
  private async startFromSummaries(spaceId: string, files: BatchRef[], pulled: Record<string, number>): Promise<StorageError | null> {
    const { store } = this;
    if (!store.listSummaries || !store.readSummary) return null;
    const cursor = this.state.cursors[spaceId], authors = this.state.deviceAuthors[spaceId];
    const count = new Map<string, number>();
    for (const f of files) if (f.deviceId !== this.state.deviceId && !cursor[f.deviceId]) count.set(f.deviceId, (count.get(f.deviceId) ?? 0) + 1);
    const long = [...count].filter(([, n]) => summaryDue(n, 0)).map(([d]) => d).sort();
    if (!long.length) return null;
    const listed = await store.listSummaries(spaceId);
    if (!listed.ok) return listed.error.kind === 'quota' ? listed.error : null;
    for (const deviceId of long) {
      const parts = usable(deviceId, listed.value, files, authors[deviceId]);
      if (!parts) continue;
      const changes: RecordChange[] = [];
      let whole = true;
      for (const ref of parts) {
        const raw = await store.readSummary(spaceId, ref);
        if (!raw.ok && raw.error.kind === 'quota') return raw.error;
        const got = raw.ok ? summaryChanges(raw.value, ref) : null;
        if (!got) { whole = false; break; }
        for (const c of got) changes.push(c);
      }
      if (!whole) continue;
      authors[deviceId] ??= parts[0].author;
      for (const c of changes) this.applyChange(spaceId, c, parts[0].author);
      cursor[deviceId] = parts[0].upTo;
      pulled[spaceId] = (pulled[spaceId] ?? 0) + changes.length;
    }
    return null;
  }

  /**
   * Puts back this device's own files that have been deleted or altered in the
   * shared folder. Anyone who hadn't read one would otherwise wait for it for ever,
   * and get nothing this device wrote after it. Only this device can: the storage
   * says who wrote a file, so nobody would trust it from anyone else.
   *
   * Its files from before files named their space are replaced the same way, and at
   * once, as there's nothing to wait for. What they said comes from this device's own
   * records and never from the file, which could have been copied in from another space.
   *
   * Call after a sync that worked, by someone who can write. Returns how many.
   */
  async mend(spaceId: string): Promise<number> {
    const me = this.state.deviceId, seen = this.seen.get(spaceId), author = this.authorOf({ spaceId, version: null });
    // An empty folder is more likely to be a drive that isn't connected than every file deleted.
    if (!seen?.files.length || !author || this.state.outbox[spaceId]?.length || this.state.unread?.[spaceId]?.length) return 0;
    const was = this.state.gone?.[spaceId] ?? {}, now = this.now();
    const check = (files: BatchRef[]) => {
      const good = new Map<number, BatchRef>(), old = new Map<number, BatchRef>(), taken = new Set<number>(), gone: Record<string, number> = {};
      for (const f of files) if (f.deviceId === me) { if (f.author === author && f.old) old.set(f.seq, f); else if (f.author === author) good.set(f.seq, f); else taken.add(f.seq); }
      for (let n = 1; n <= seen.written; n++) if (!good.has(n)) gone[n] = was[n] === 0 && !taken.has(n) ? now : was[n] ?? now;
      (this.state.gone ??= {})[spaceId] = gone;
      const due = Object.keys(gone).map(Number).filter((n) => gone[n] > 0 && (old.has(n) || now - gone[n] >= MEND_AFTER_MS)).sort((a, b) => a - b);
      // Newest first if any are old: once one names the space, old ones after it look copied in (signedFileStore.ts, tooLate).
      return { good, old, taken, gone, due: old.size ? due.slice(-MOST_MENDED) : due.slice(0, MOST_MENDED) };
    };
    if (!check(seen.files).due.length) return 0;
    // The list may have been put together from what's new, so look properly before writing anything again.
    const whole = await this.store.listBatches(spaceId, { whole: true, old: true });
    if (!whole.ok || !whole.value.length) return 0;
    const { good, old, taken, gone, due } = check(whole.value);
    let mended = 0;
    for (let i = 0; i < due.length;) {
      const run = [due[i++]], again = this.state.again?.[spaceId] ?? {}, stood = again[run[0]];
      while (!stood && due[i] === run.at(-1)! + 1 && !again[due[i]]) run.push(due[i++]);
      // Versions only go up, so the files either side say which were in these.
      const lo = stood ? stood[0] : await this.edge(spaceId, good, run[0], -1, 0), hi = stood ? stood[1] : await this.edge(spaceId, good, run.at(-1)!, 1, seen.written + 1);
      if (lo === null || hi === null) return mended; // couldn't be read: try again next time
      // What they said goes in a new file, never back under the old number: a colleague may be
      // past that already, but nobody's past a new one. Doing it twice changes nothing.
      const changes = this.saidBetween(spaceId, lo, hi);
      for (let at = 0; at < changes.length; at += CHANGES_PER_FILE) if (!(await this.writeNext(spaceId, changes.slice(at, at + CHANGES_PER_FILE), [lo, hi]))) return mended;
      // Then an empty one under each old number, so nobody waits for it.
      for (const n of old.size ? run.reverse() : run) {
        // Deleted if everything in it is known here, and so has just been said again. If not, the store sets it aside.
        const was = old.get(n);
        const known = !!was && await this.knows(spaceId, was);
        if (known && this.store.dropBatch) await this.store.dropBatch(spaceId, was);
        const res = await this.store.appendBatch(spaceId, this.mending(n, []));
        if (!res.ok && res.error.kind !== 'conflict') return mended;
        // Somebody else's file is in the way. Colleagues pass over that one.
        if (!res.ok && taken.has(n)) gone[n] = 0; else delete gone[n];
        if (!known) mended++; // one that only needed its space named isn't worth telling anyone about
      }
    }
    return mended;
  }

  private toRead(spaceId: string, seq: number): void {
    const all = ((this.state.unread ??= {})[spaceId] ??= []);
    if (!all.includes(seq)) all.push(seq);
  }

  /** Whether everything in one of this device's files is in its own records for that space. */
  private async knows(spaceId: string, ref: BatchRef): Promise<boolean> {
    const raw = await this.store.readBatch(spaceId, ref), b = raw.ok ? validateBatch(raw.value, ref) : null;
    return !!b && b.changes.every((c) => {
      const r = this.state.records[c.id];
      return r?.spaceId === spaceId && ([r, ...r.conflicts].some((v) => v.version === c.version) || !!this.state.superseded[c.id]?.[c.version]);
    });
  }

  private mending(seq: number, changes: RecordChange[]): ChangeBatch {
    return { format: 'biscuit-changes', formatVersion: 1, deviceId: this.state.deviceId, seq, createdAt: new Date(this.now()).toISOString(), changes: clone(changes), mends: true };
  }

  /** Writes something again under this device's next free number. */
  private async writeNext(spaceId: string, changes: RecordChange[], stands: [string, string]): Promise<boolean> {
    const was = this.state.nextSeq[spaceId];
    for (let attempt = 0; attempt < 5; attempt++) {
      const seq = this.state.nextSeq[spaceId] ?? 1, res = await this.store.appendBatch(spaceId, this.mending(seq, changes));
      if (!res.ok && res.error.kind !== 'conflict') break;
      this.state.nextSeq[spaceId] = seq + 1;
      if (res.ok) { (this.state.cursors[spaceId] ??= {})[this.state.deviceId] = seq; ((this.state.again ??= {})[spaceId] ??= {})[seq] = stands; return true; }
    }
    if (was !== undefined) this.state.nextSeq[spaceId] = was; // nothing was written, so leave no gap
    return false;
  }

  /** The nearest version this device wrote before or after a file, from one that's still as it was. '' if there isn't one, null if it couldn't be read. */
  private async edge(spaceId: string, good: Map<number, BatchRef>, from: number, step: 1 | -1, end: number): Promise<string | null> {
    for (let n = from + step; n !== end; n += step) {
      const ref = good.get(n);
      if (!ref) continue;
      const raw = await this.store.readBatch(spaceId, ref), b = raw.ok ? validateBatch(raw.value, ref) : null;
      if (!b) return null;
      if (b.mends || !b.changes.length) continue; // what's in one of these isn't in order
      const all = b.changes.map((c) => c.version).sort();
      return step < 0 ? all.at(-1)! : all[0];
    }
    return '';
  }

  /**
   * What this device said between two versions, as far as it still counts. What a
   * version said isn't kept once it's been replaced, so for those there's a note
   * of what's been replaced, which replaces itself too. Everyone ends up with the
   * same records and the same clashes as if they'd read the file.
   */
  private saidBetween(spaceId: string, lo: string, hi: string): RecordChange[] {
    const mine = `-${this.state.deviceId}`, out: RecordChange[] = [], before = (v: string) => !hi || v < hi, here = (v: string) => v.endsWith(mine) && v > lo && before(v);
    for (const r of Object.values(this.state.records)) {
      // What belongs in another folder has been deleted here, and that has to be said again
      // too: someone who's been away would otherwise bring it back.
      if (r.spaceId !== spaceId) continue;
      const replaced = Object.keys(this.state.superseded[r.id] ?? {}).filter(before), heads = [r, ...r.conflicts].filter((h) => here(h.version));
      if (!heads.length && !replaced.some(here)) continue;
      const change = (c: Pick<RecordChange, 'op' | 'version'> & Partial<RecordChange>): RecordChange => ({ mutationId: newRecordId(), entityType: r.entityType, id: r.id, baseVersion: null, ...c });
      // A deletion, so nobody uses it as the starting point for putting two people's changes together.
      if (replaced.length) { const version = this.tick(); out.push(change({ op: 'delete', version, resolves: [...replaced, version] })); }
      for (const h of heads) out.push(change(h.deleted ? { op: 'delete', version: h.version } : { op: 'put', version: h.version, data: h.data }));
    }
    return out;
  }

  /**
   * Sums up this device's own files, when there are enough new ones. Worked out
   * from the files themselves, so it can't say anything they don't. Returns
   * whether it wrote one. Nothing depends on it: if it fails, try another day.
   */
  async summarise(spaceId: string, store: ChangeLogStore = this.store): Promise<boolean> {
    const me = this.state.deviceId, written = (this.state.nextSeq[spaceId] ?? 1) - 1, author = this.authorOf({ spaceId, version: null });
    let from = this.state.summarised?.[spaceId] ?? 0;
    if (!store.listSummaries || !store.readSummary || !store.writeSummary || !author || !summaryDue(written, from)) return false;
    const files = await store.listBatches(spaceId), summaries = await store.listSummaries(spaceId);
    if (!files.ok || !summaries.ok) return false;
    const own = new Map(files.value.filter((f) => f.deviceId === me && f.author === author).map((f) => [f.seq, f]));
    const changes: RecordChange[] = [];
    const last = usable(me, summaries.value.filter((s) => s.upTo === from), files.value, author);
    if (last) {
      for (const ref of last) {
        const raw = await store.readSummary(spaceId, ref), got = raw.ok ? summaryChanges(raw.value, ref) : null;
        if (!got) return false;
        for (const c of got) changes.push(c);
      }
    } else from = 0;
    const upTo = Math.min(written, from + FILES_A_TIME);
    for (let at = from + 1; at <= upTo; at += READ_AT_ONCE) {
      const some = Array.from({ length: Math.min(READ_AT_ONCE, upTo - at + 1) }, (_, i) => own.get(at + i));
      if (some.some((f) => !f)) return false; // one isn't showing yet
      for (const [i, raw] of (await Promise.all(some.map((f) => store.readBatch(spaceId, f!)))).entries()) {
        const batch = raw.ok ? validateBatch(raw.value, some[i]!) : null;
        if (!batch) return false;
        for (const c of batch.changes) changes.push(c);
      }
    }
    const there = new Set(summaries.value.filter((s) => s.deviceId === me && s.upTo === upTo && s.author === author).map((s) => `${s.part}/${s.parts}`));
    for (const part of inParts(me, upTo, sumUp(me, changes.map((c) => this.emptied(spaceId, c))))) {
      if (there.has(`${part.part}/${part.parts}`)) continue; // written before a crash, from the same files
      const res = await store.writeSummary(spaceId, part);
      if (!res.ok && res.error.kind !== 'conflict') return false;
    }
    (this.state.summarised ??= {})[spaceId] = upTo;
    return true;
  }

  /**
   * A change without what it said, if its kind belongs in another space and
   * somebody has replaced it since. It still counts as having happened, so
   * everyone ends up with the same records as if they'd read the whole of it.
   */
  private emptied(spaceId: string, c: RecordChange): RecordChange {
    if (c.op !== 'put' || this.belongs(spaceId, c.entityType) || !this.state.superseded[c.id]?.[c.version]) return c;
    const { data: _, ...rest } = c;
    return { ...rest, op: 'delete', resolves: [...new Set([...(c.resolves ?? []), c.version])] };
  }

  /**
   * Writes this device's own files again, without the words that belong in
   * another space now. Only it can: nobody would trust its files from anyone else.
   *
   * Newest first. A signed folder decides from the oldest file that names the
   * space whether the ones after it can be trusted, so starting from the oldest
   * would make the rest look forged, and there each one is written again. If it stops between deleting a file and
   * writing it, mend puts it back, and by then there's nothing left to say.
   *
   * Returns whether they've all been done. Call again if not.
   */
  async cleanFiles(spaceId: string, store: ChangeLogStore = this.store, most = 25): Promise<{ done: boolean; cleaned: number }> {
    const me = this.state.deviceId, author = this.authorOf({ spaceId, version: null }), all = (this.state.cleaning ??= {});
    if (!store.dropBatch) return { done: false, cleaned: 0 };
    all[spaceId] ??= (this.state.nextSeq[spaceId] ?? 1) - 1; // from now on nothing new can have any in
    if (!all[spaceId]) return { done: true, cleaned: 0 };
    if (!author || this.state.outbox[spaceId]?.length) return { done: false, cleaned: 0 };
    const listed = await store.listBatches(spaceId, { whole: true });
    if (!listed.ok) return { done: false, cleaned: 0 };
    const own = new Map(listed.value.filter((f) => f.deviceId === me && f.author === author).map((f) => [f.seq, f]));
    let cleaned = 0;
    for (let looked = 0; all[spaceId] > 0 && looked < most; looked++) {
      const seq = all[spaceId], ref = own.get(seq);
      if (!ref || (ref.old && !(await this.knows(spaceId, ref)))) return { done: false, cleaned }; // mend is about to put it back. An old one copied in from another space is never signed again
      const raw = await store.readBatch(spaceId, ref), batch = raw.ok ? validateBatch(raw.value, ref) : null;
      if (!batch) return { done: false, cleaned };
      // Somebody with both folders hasn't moved this across yet. Wait for them.
      if (batch.changes.some((c) => c.op === 'put' && !this.belongs(spaceId, c.entityType) && !this.state.superseded[c.id]?.[c.version])) return { done: false, cleaned };
      const changes = batch.changes.map((c) => this.emptied(spaceId, c));
      if (store.rewritesAll || changes.some((c, i) => c !== batch.changes[i])) {
        const gone = await store.dropBatch(spaceId, ref);
        if (!gone.ok) return { done: false, cleaned };
        const back = await store.appendBatch(spaceId, { ...batch, changes });
        if (!back.ok) return { done: false, cleaned };
        cleaned++;
      }
      all[spaceId] = seq - 1;
    }
    if (all[spaceId]) return { done: false, cleaned };
    if (store.listSummaries && store.dropSummary) {
      const sums = await store.listSummaries(spaceId);
      if (!sums.ok) { all[spaceId] = 1; return { done: false, cleaned }; }
      for (const s of sums.value) if (s.deviceId === me && s.author === author && !(await store.dropSummary(spaceId, s)).ok) { all[spaceId] = 1; return { done: false, cleaned }; }
      if (this.state.summarised) delete this.state.summarised[spaceId]; // made again from the clean files
    }
    return { done: true, cleaned };
  }

  /** What belongs elsewhere is coming back to this space, so its files need cleaning again if that ever goes. */
  cleanAgain(spaceId: string): void { if (this.state.cleaning) delete this.state.cleaning[spaceId]; }

  async sync(onlySpaceId?: string, onProgress?: (done: number, total: number) => void): Promise<SyncReport> {
    const p = await this.push();
    const q = await this.pull(onlySpaceId, onProgress);
    return { pushed: p.pushed, pulled: q.pulled, rejectedBatches: q.rejectedBatches, errors: { ...p.errors, ...q.errors }, spaces: q.spaces, begun: q.begun, ...(q.old ? { old: q.old } : {}) };
  }
}
