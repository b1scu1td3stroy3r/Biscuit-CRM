// packages/storage/src/sync/types.ts
//
// Team sync over the customer's own cloud storage. See docs/sync-and-access.md.
//
// Each department is a "space": a shared folder (Google Drive) or document
// library (SharePoint) whose sharing settings decide who can read and write.
// Inside a space, every device writes its changes as new, never-overwritten
// files under its own folder. Devices read each other's files and merge.

import type { Result } from '../contract/types';

export interface SpaceInfo {
  /** Stable key, e.g. "sales", "finance". */
  id: string;
  name: string;
  /** What the provider says this user may do. The provider enforces it, not Biscuit. */
  access: 'read' | 'write';
}

export interface RecordChange {
  /** Chosen once when the edit is made; replays are ignored. */
  mutationId: string;
  entityType: string;
  /** Stable record ID (UUIDv7). */
  id: string;
  op: 'put' | 'delete';
  /** The version this edit was made on top of; null for a new record. */
  baseVersion: string | null;
  /** This edit's version: a hybrid logical clock stamp, comparable as a string. */
  version: string;
  data?: Record<string, unknown>;
  /** Conflicting versions this edit resolves (the user picked a winner). */
  resolves?: string[];
}

export interface ChangeBatch {
  format: 'biscuit-changes';
  formatVersion: 1;
  deviceId: string;
  seq: number;
  createdAt: string;
  changes: RecordChange[];
  /** Written again, because what this device wrote before was deleted or altered (engine.ts, mend). */
  mends?: true;
}

export interface BatchRef {
  deviceId: string;
  seq: number;
  /**
   * Who wrote the file, from the provider's own metadata (Drive's
   * lastModifyingUser, Graph's lastModifiedBy). Trusted over anything the
   * file says about itself, so a colleague cannot forge another's edits.
   */
  author: string;
  /**
   * Set on a signed file from before files named their space. The device that wrote
   * it replaces it (engine.ts, mend). `expired`: too old to be read any more, and only
   * listed if asked for. `by`: what its owner called themselves, for telling people whose it is.
   */
  old?: { expired: boolean; by?: string };
}

/** One device's changes up to a file number, without what its own later changes replaced (summary.ts). */
export interface Summary {
  format: 'biscuit-summary';
  formatVersion: 1;
  deviceId: string;
  /** Stands for this device's files from 1 to this number. */
  upTo: number;
  part: number;
  parts: number;
  changes: RecordChange[];
}
/** `author` is who the storage says wrote it, as for a BatchRef. */
export type SummaryRef = Pick<Summary, 'deviceId' | 'upTo' | 'part' | 'parts'> & { author: string };

/** What a provider must offer for sync. Both adapters must pass tests/sync. */
export interface ChangeLogStore {
  /** Spaces this user can open. Spaces they cannot open are simply absent. */
  listSpaces(): Promise<Result<SpaceInfo[]>>;
  /**
   * One space, looked up by ID. Fails with not_found if this user cannot open
   * it. Unlike listSpaces this never waits for the provider's search index,
   * which on Google Drive can take minutes to show a newly shared folder.
   */
  getSpace(spaceId: string): Promise<Result<SpaceInfo>>;
  /** Write a new batch file. Fails with conflict if that device and seq already exist; never overwrites. */
  appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>>;
  /**
   * All batch files in a space. Cheap enough to call on every sync: Google and
   * Microsoft are mostly asked only for what's new (whatsNew.ts). `whole` reads
   * the full list, for when something being missing matters. `old` includes
   * files too old to be read, so nobody waits for them (BatchRef.old).
   */
  listBatches(spaceId: string, opts?: { whole?: boolean; old?: boolean }): Promise<Result<BatchRef[]>>;
  /** Read the batch a listed reference points at (author included, since some providers allow duplicate names). Untrusted; the engine validates it. */
  readBatch(spaceId: string, ref: BatchRef): Promise<Result<unknown>>;
  /**
   * Deletes one of this device's own files, so it can be written again without
   * what now belongs in another folder (engine.ts, cleanFiles). Left out if the storage can't.
   */
  dropBatch?(spaceId: string, ref: BatchRef): Promise<Result<void>>;
  /** If one of a device's files is written again, the ones after it have to be too, or they'd look forged (signedFileStore.ts, tooLate). */
  readonly rewritesAll?: boolean;
  dropSummary?(spaceId: string, ref: SummaryRef): Promise<Result<void>>;
  /** Summaries are optional: without all three, every file is read. */
  listSummaries?(spaceId: string): Promise<Result<SummaryRef[]>>;
  /** Untrusted, like readBatch. */
  readSummary?(spaceId: string, ref: SummaryRef): Promise<Result<unknown>>;
  /** Never overwrites. Fails with conflict if that part exists already. */
  writeSummary?(spaceId: string, summary: Summary): Promise<Result<void>>;
}

/** Who the storage says can open a space. `inherited`: because of the folder or site it's in, not because it was shared with them. */
export interface CanOpen { name: string; kind: 'person' | 'group' | 'link'; inherited: boolean }

/**
 * Files too big for a change file, such as a clip. They're encrypted before they
 * get here, and named by an ID the message holds, so nothing trusts who wrote one.
 */
export interface SpaceFiles {
  /** Writes one, or says so if it's already there. */
  putFile(spaceId: string, id: string, body: string): Promise<Result<void>>;
  getFile(spaceId: string, id: string): Promise<Result<string>>;
  /** Fine if it's already gone. */
  dropFile(spaceId: string, id: string): Promise<Result<void>>;
}
export const FILE_ID = /^[0-9a-f-]{36}$/;

export type RecordStatus = 'local_only' | 'pending' | 'synced' | 'conflict' | 'permission_denied' | 'error';

export interface SyncedRecord {
  id: string;
  spaceId: string;
  entityType: string;
  version: string;
  deleted: boolean;
  data: Record<string, unknown>;
  updatedBy?: string;
  /** Versions that lost to this one and have not been resolved. Kept in full so nothing is lost. */
  conflicts: { version: string; deleted: boolean; data: Record<string, unknown>; updatedBy?: string }[];
}
