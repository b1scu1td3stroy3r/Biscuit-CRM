// packages/storage/src/contract/types.ts
//
// The provider-neutral storage contract (docs/architecture.md, sections 3 and 4).
//
// Business modules will talk to this interface, never to Google or Microsoft
// APIs directly. Each provider gets an adapter that implements it, and every
// adapter must pass the same contract test suite (tests/contract).
//
// Providers differ, and the contract does not hide that: `capabilities()` says
// what an adapter can actually guarantee, for example whether conditional
// writes are enforced by the provider or only emulated.

export type ProviderName = 'google' | 'microsoft' | 'memory';

/** Metadata carried by every synchronised record. Provider IDs and ETags are kept separately, in ProviderRef. */
export interface RecordMeta {
  /** Globally unique, stable ID (UUIDv7). */
  id: string;
  workspaceId: string;
  entityType: string;
  schemaVersion: number;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  updatedBy?: string;
  /** Increments on every accepted write. Used for conflict detection. */
  revision: number;
  /** Deletion tombstone: deleted records are kept so the deletion can sync. */
  deleted: boolean;
  deletedAt?: string;
  /** The old IndexedDB ID, kept during migration for traceability. */
  legacyId?: string | number;
}

export interface StoredRecord<T = Record<string, unknown>> {
  meta: RecordMeta;
  data: T;
}

/** Where a record lives at a provider. Stored apart from domain records. */
export interface ProviderRef {
  recordId: string;
  provider: ProviderName;
  providerId: string;
  etag?: string;
}

export type StorageErrorKind =
  | 'permission_denied'
  | 'conflict'
  | 'not_found'
  | 'retryable'
  | 'quota'
  | 'provider_outage'
  | 'invalid';

export interface StorageError {
  kind: StorageErrorKind;
  message: string;
  /** For retryable, quota and provider_outage: how long to wait, if the provider said. */
  retryAfterMs?: number;
  /** For conflict: the record as it currently stands at the provider. */
  current?: StoredRecord;
}

// Both branches name both fields so callers can read `error` or `value` even
// though this repo does not compile with strictNullChecks (which would
// otherwise be needed to narrow on `ok`).
export type Result<T> = { ok: true; value: T; error?: undefined } | { ok: false; value?: undefined; error: StorageError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = <T = never>(kind: StorageErrorKind, message: string, extra: Partial<StorageError> = {}): Result<T> => ({
  ok: false,
  error: { kind, message, ...extra },
});

export interface Capabilities {
  provider: ProviderName;
  /** native: the provider rejects stale writes itself. emulated: the adapter checks first, so a race window remains. */
  conditionalWrites: 'native' | 'emulated';
  /** Whether a batch is all-or-nothing. When false, BatchResult reports each operation separately. */
  atomicBatch: boolean;
  /** Whether the provider offers a change cursor (Drive changes API, Graph delta). */
  changeCursor: boolean;
  maxRecordBytes: number;
}

/**
 * Every write carries a mutation ID, chosen once by the client when the edit is
 * made. Replaying the same mutation (after a crash or a lost acknowledgement)
 * must succeed without applying it twice.
 */
export interface MutationBase {
  mutationId: string;
  actor?: string;
}

export interface CreateMutation extends MutationBase {
  op: 'create';
  entityType: string;
  id: string;
  schemaVersion: number;
  data: Record<string, unknown>;
}

export interface UpdateMutation extends MutationBase {
  op: 'update';
  entityType: string;
  id: string;
  expectedRevision: number;
  schemaVersion: number;
  data: Record<string, unknown>;
}

export interface DeleteMutation extends MutationBase {
  op: 'delete';
  entityType: string;
  id: string;
  expectedRevision: number;
}

export type Mutation = CreateMutation | UpdateMutation | DeleteMutation;

export interface BatchResult {
  /** One result per mutation, in the same order. */
  results: Result<StoredRecord>[];
  allSucceeded: boolean;
}

export interface ChangePage {
  records: StoredRecord[];
  /** Opaque. Persist it only after the records have been applied locally. */
  cursor: string;
  hasMore: boolean;
}

export interface PortableExport {
  format: 'biscuit-portable';
  formatVersion: 1;
  exportedAt: string;
  sourceWorkspaceId: string;
  /** Includes tombstones, so a deletion is not undone by an import. */
  records: StoredRecord[];
}

export interface StorageAdapter {
  capabilities(): Capabilities;
  /** Check the connection and return the workspace this adapter is bound to. */
  health(): Promise<Result<{ workspaceId: string }>>;
  /** Fails with conflict if the ID already exists. */
  create(m: CreateMutation): Promise<Result<StoredRecord>>;
  /** Returns tombstones too (meta.deleted = true). */
  get(entityType: string, id: string): Promise<Result<StoredRecord>>;
  /** Conditional: fails with conflict, carrying the current record, if expectedRevision is stale. */
  update(m: UpdateMutation): Promise<Result<StoredRecord>>;
  /** Writes a tombstone. Conditional, like update. */
  remove(m: DeleteMutation): Promise<Result<StoredRecord>>;
  /** Applies mutations in order and reports each result; never hides a partial failure. */
  batch(mutations: Mutation[]): Promise<BatchResult>;
  /** Records changed after the cursor (all records when omitted), oldest first. */
  changes(cursor?: string, limit?: number): Promise<Result<ChangePage>>;
  exportAll(): Promise<Result<PortableExport>>;
  /** Imports into this workspace, keeping record IDs. */
  importAll(data: PortableExport): Promise<Result<{ imported: number }>>;
}
