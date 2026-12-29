// packages/storage/src/contract/memoryAdapter.ts
//
// An in-memory StorageAdapter. It is the reference implementation of the
// contract: the shared contract tests run against it today, and the Google and
// Microsoft adapters must later behave the same way.
//
// Several adapters can share one MemoryBackend to simulate several devices, or
// several workspaces, talking to the same cloud. Faults can be injected to test
// how callers handle permission, quota and outage errors.

import { isRecordId } from './ids';
import {
  BatchResult,
  Capabilities,
  ChangePage,
  CreateMutation,
  DeleteMutation,
  fail,
  Mutation,
  ok,
  PortableExport,
  Result,
  StorageAdapter,
  StorageErrorKind,
  StoredRecord,
  UpdateMutation,
} from './types';

interface Entry {
  record: StoredRecord;
  seq: number;
}

export class MemoryBackend {
  /** workspaceId -> "entityType/id" -> entry */
  readonly workspaces = new Map<string, Map<string, Entry>>();
  /** workspaceId -> mutationId -> the result first returned */
  readonly applied = new Map<string, Map<string, Result<StoredRecord>>>();
  private seq = 0;

  nextSeq(): number {
    return ++this.seq;
  }
  space(workspaceId: string): Map<string, Entry> {
    let s = this.workspaces.get(workspaceId);
    if (!s) this.workspaces.set(workspaceId, (s = new Map()));
    return s;
  }
  mutations(workspaceId: string): Map<string, Result<StoredRecord>> {
    let m = this.applied.get(workspaceId);
    if (!m) this.applied.set(workspaceId, (m = new Map()));
    return m;
  }
}

const MAX_RECORD_BYTES = 1024 * 1024;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const key = (entityType: string, id: string) => `${entityType}/${id}`;

export class MemoryAdapter implements StorageAdapter {
  private faults: { kind: StorageErrorKind; remaining: number }[] = [];
  private readonly clock: () => string;

  constructor(
    private readonly workspaceId: string,
    private readonly backend: MemoryBackend = new MemoryBackend(),
    opts: { clock?: () => string } = {}
  ) {
    this.clock = opts.clock ?? (() => new Date().toISOString());
  }

  /** Make the next `times` calls fail with the given error kind. */
  injectFault(kind: StorageErrorKind, times = 1): void {
    this.faults.push({ kind, remaining: times });
  }

  private takeFault<T>(): Result<T> | null {
    const f = this.faults[0];
    if (!f) return null;
    if (--f.remaining <= 0) this.faults.shift();
    const retryAfterMs = f.kind === 'retryable' || f.kind === 'quota' || f.kind === 'provider_outage' ? 1000 : undefined;
    return fail(f.kind, `Injected ${f.kind} fault`, { retryAfterMs });
  }

  capabilities(): Capabilities {
    return { provider: 'memory', conditionalWrites: 'native', atomicBatch: false, changeCursor: true, maxRecordBytes: MAX_RECORD_BYTES };
  }

  async health(): Promise<Result<{ workspaceId: string }>> {
    return this.takeFault() ?? ok({ workspaceId: this.workspaceId });
  }

  /** Apply a write once per mutation ID; a replay returns the original result. */
  private once(mutationId: string, apply: () => Result<StoredRecord>): Result<StoredRecord> {
    if (!mutationId) return fail('invalid', 'A mutation ID is required.');
    const seen = this.backend.mutations(this.workspaceId);
    const previous = seen.get(mutationId);
    if (previous) return clone(previous);
    const fault = this.takeFault<StoredRecord>();
    if (fault) return fault; // a failed attempt is not recorded, so it can be retried
    const result = apply();
    if (result.ok) seen.set(mutationId, clone(result));
    return result;
  }

  private tooLarge(data: unknown): boolean {
    return new TextEncoder().encode(JSON.stringify(data)).length > MAX_RECORD_BYTES;
  }

  private put(record: StoredRecord): StoredRecord {
    const stored = clone(record);
    this.backend.space(this.workspaceId).set(key(record.meta.entityType, record.meta.id), { record: stored, seq: this.backend.nextSeq() });
    return clone(stored);
  }

  private find(entityType: string, id: string): StoredRecord | undefined {
    const e = this.backend.space(this.workspaceId).get(key(entityType, id));
    return e ? clone(e.record) : undefined;
  }

  async create(m: CreateMutation): Promise<Result<StoredRecord>> {
    return this.once(m.mutationId, () => {
      if (!isRecordId(m.id)) return fail('invalid', 'Record IDs must be UUIDv7.');
      if (this.tooLarge(m.data)) return fail('quota', 'Record is larger than the provider allows.');
      const existing = this.find(m.entityType, m.id);
      if (existing) return fail('conflict', 'A record with this ID already exists.', { current: existing });
      const now = this.clock();
      return ok(
        this.put({
          meta: {
            id: m.id,
            workspaceId: this.workspaceId,
            entityType: m.entityType,
            schemaVersion: m.schemaVersion,
            createdAt: now,
            updatedAt: now,
            createdBy: m.actor,
            updatedBy: m.actor,
            revision: 1,
            deleted: false,
          },
          data: clone(m.data),
        })
      );
    });
  }

  async get(entityType: string, id: string): Promise<Result<StoredRecord>> {
    const fault = this.takeFault<StoredRecord>();
    if (fault) return fault;
    const r = this.find(entityType, id);
    return r ? ok(r) : fail('not_found', 'No record with this ID in this workspace.');
  }

  private conditional(entityType: string, id: string, expectedRevision: number): Result<StoredRecord> {
    const current = this.find(entityType, id);
    if (!current) return fail('not_found', 'No record with this ID in this workspace.');
    if (current.meta.revision !== expectedRevision) {
      return fail('conflict', `Expected revision ${expectedRevision}, found ${current.meta.revision}.`, { current });
    }
    if (current.meta.deleted) return fail('conflict', 'The record has been deleted.', { current });
    return ok(current);
  }

  async update(m: UpdateMutation): Promise<Result<StoredRecord>> {
    return this.once(m.mutationId, () => {
      if (this.tooLarge(m.data)) return fail('quota', 'Record is larger than the provider allows.');
      const check = this.conditional(m.entityType, m.id, m.expectedRevision);
      if (!check.ok) return check;
      const current = check.value;
      return ok(
        this.put({
          meta: { ...current.meta, schemaVersion: m.schemaVersion, updatedAt: this.clock(), updatedBy: m.actor, revision: current.meta.revision + 1 },
          data: clone(m.data),
        })
      );
    });
  }

  async remove(m: DeleteMutation): Promise<Result<StoredRecord>> {
    return this.once(m.mutationId, () => {
      const check = this.conditional(m.entityType, m.id, m.expectedRevision);
      if (!check.ok) return check;
      const current = check.value;
      const now = this.clock();
      return ok(
        this.put({
          meta: { ...current.meta, updatedAt: now, updatedBy: m.actor, revision: current.meta.revision + 1, deleted: true, deletedAt: now },
          data: {},
        })
      );
    });
  }

  async batch(mutations: Mutation[]): Promise<BatchResult> {
    const results: Result<StoredRecord>[] = [];
    for (const m of mutations) {
      if (m.op === 'create') results.push(await this.create(m));
      else if (m.op === 'update') results.push(await this.update(m));
      else results.push(await this.remove(m));
    }
    return { results, allSucceeded: results.every((r) => r.ok) };
  }

  async changes(cursor?: string, limit = 500): Promise<Result<ChangePage>> {
    const fault = this.takeFault<ChangePage>();
    if (fault) return fault;
    const after = cursor === undefined ? 0 : Number(cursor);
    if (!Number.isInteger(after) || after < 0) return fail('invalid', 'Unrecognised change cursor.');
    const newer = [...this.backend.space(this.workspaceId).values()].filter((e) => e.seq > after).sort((a, b) => a.seq - b.seq);
    const page = newer.slice(0, Math.max(1, limit));
    const last = page.length ? page[page.length - 1].seq : after;
    return ok({ records: page.map((e) => clone(e.record)), cursor: String(last), hasMore: newer.length > page.length });
  }

  async exportAll(): Promise<Result<PortableExport>> {
    const fault = this.takeFault<PortableExport>();
    if (fault) return fault;
    const records = [...this.backend.space(this.workspaceId).values()].sort((a, b) => a.seq - b.seq).map((e) => clone(e.record));
    return ok({ format: 'biscuit-portable', formatVersion: 1, exportedAt: this.clock(), sourceWorkspaceId: this.workspaceId, records });
  }

  async importAll(data: PortableExport): Promise<Result<{ imported: number }>> {
    const fault = this.takeFault<{ imported: number }>();
    if (fault) return fault;
    if (data?.format !== 'biscuit-portable' || data.formatVersion !== 1 || !Array.isArray(data.records)) {
      return fail('invalid', 'This is not a Biscuit CRM portable export.');
    }
    for (const r of data.records) {
      if (!isRecordId(r?.meta?.id) || typeof r.meta.entityType !== 'string') return fail('invalid', 'The export contains a malformed record.');
      if (this.find(r.meta.entityType, r.meta.id)) return fail('conflict', `Record ${r.meta.id} already exists in this workspace.`);
    }
    for (const r of data.records) this.put({ meta: { ...r.meta, workspaceId: this.workspaceId }, data: r.data });
    return ok({ imported: data.records.length });
  }
}
