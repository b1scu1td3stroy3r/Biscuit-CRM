// packages/storage/src/sync/keptDownloads.ts
//
// Keeps change files as they're downloaded, so a long first sync that's
// interrupted (a closed tab, a lost connection) carries on instead of starting
// again.
//
// It keeps the files, not a half-finished merge. The engine's saved state must
// always match what's in the tables: if it ran ahead, someone deleting a record
// after an interruption would be recorded as having seen a colleague's change
// they never saw, and that change would be lost without a clash.
//
// Everyday syncs are smaller than KEEP_EVERY, so they never write anything here.

import { ok, type Result } from '../contract/types';
import type { BatchRef, ChangeBatch, ChangeLogStore, SpaceInfo } from './types';

/** How many files to download before writing them down together. An interruption costs at most this many, and those on their way. */
export const KEEP_EVERY = 100;
const PREFIX = 'got|';

/** The part of a Dexie table this needs. */
export interface KeptTable {
  get(key: string): Promise<{ value: unknown } | undefined>;
  bulkPut(rows: { key: string; value: unknown; updatedAt: string }[]): Promise<unknown>;
  where(index: 'key'): { startsWith(prefix: string): { count(): Promise<number>; delete(): Promise<number>; filter(f: (row: { key: string }) => boolean): { delete(): Promise<number> } } };
}

export class KeptDownloads implements ChangeLogStore {
  private readonly prefix: string;
  private waiting: { key: string; value: unknown; updatedAt: string }[] = [];
  private any = false;
  private full = false;

  /** `others`: the team's other folder. What's been kept from that is still wanted. */
  constructor(private readonly store: ChangeLogStore, private readonly table: KeptTable, space: string, private readonly others: string[] = []) {
    this.prefix = `${PREFIX}${space}|`;
  }

  /** Call first. Finds what an interrupted run left, and removes anything left from a space no longer in use. */
  async open(): Promise<void> {
    try {
      const all = await this.table.where('key').startsWith(PREFIX).count();
      if (!all) return;
      const mine = await this.table.where('key').startsWith(this.prefix).count();
      this.any = mine > 0;
      const wanted = [this.prefix, ...this.others.map((o) => `${PREFIX}${o}|`)];
      if (all > mine) await this.table.where('key').startsWith(PREFIX).filter((r) => !wanted.some((w) => r.key.startsWith(w))).delete();
    } catch (e) { this.giveUp(e); }
  }

  listSpaces(): Promise<Result<SpaceInfo[]>> { return this.store.listSpaces(); }
  getSpace(spaceId: string): Promise<Result<SpaceInfo>> { return this.store.getSpace(spaceId); }
  appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>> { return this.store.appendBatch(spaceId, batch); }
  listBatches(spaceId: string, opts?: { whole?: boolean; old?: boolean }): Promise<Result<BatchRef[]>> { return this.store.listBatches(spaceId, opts); }

  // Summaries are few and large, so they aren't kept. Left out if the storage doesn't do them.
  get listSummaries() { return this.store.listSummaries?.bind(this.store); }
  get readSummary() { return this.store.readSummary?.bind(this.store); }
  get dropBatch() { return this.store.dropBatch?.bind(this.store); }

  /**
   * Only ever asked for files the storage has just listed, so one that's been
   * taken away or refused isn't used. The author is part of the key: a file from
   * someone else under the same number is a different file.
   */
  async readBatch(spaceId: string, ref: BatchRef): Promise<Result<unknown>> {
    const key = `${this.prefix}${spaceId}|${ref.deviceId}|${ref.seq}|${ref.author}`;
    if (this.any) {
      try {
        const kept = await this.table.get(key);
        if (kept) return ok(kept.value);
      } catch (e) { this.giveUp(e); }
    }
    const read = await this.store.readBatch(spaceId, ref);
    if (read.ok && read.value && !this.full) {
      this.waiting.push({ key, value: read.value, updatedAt: new Date().toISOString() });
      if (this.waiting.length >= KEEP_EVERY) await this.keep();
    }
    return read;
  }

  private async keep(): Promise<void> {
    const rows = this.waiting;
    this.waiting = [];
    try {
      await this.table.bulkPut(rows);
      this.any = true;
    } catch (e) { this.giveUp(e); }
  }

  /** A full disk, say. Syncing matters more than being able to carry on later. */
  private giveUp(e: unknown): void {
    this.full = true;
    this.waiting = [];
    console.warn('Biscuit CRM: downloads couldn’t be kept, so an interrupted sync will start again.', e);
  }

  /** The run failed part way: write down the rest, if there was enough to be worth it. */
  async stopped(): Promise<void> {
    if (this.any && this.waiting.length) await this.keep();
  }

  /** The run was saved, so these aren't needed. */
  async clear(): Promise<void> {
    this.waiting = [];
    if (!this.any) return;
    try {
      await this.table.where('key').startsWith(this.prefix).delete();
      this.any = false;
    } catch (e) { this.giveUp(e); }
  }
}
