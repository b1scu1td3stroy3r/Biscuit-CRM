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
}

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
  /** All batch files in a space. Cheap enough to call on every sync; providers may use change cursors to speed it up. */
  listBatches(spaceId: string): Promise<Result<BatchRef[]>>;
  /** Read the batch a listed reference points at (author included, since some providers allow duplicate names). Untrusted; the engine validates it. */
  readBatch(spaceId: string, ref: BatchRef): Promise<Result<unknown>>;
}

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
