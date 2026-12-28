// packages/storage/src/sync/memoryStore.ts
//
// An in-memory ChangeLogStore that behaves like a shared cloud folder with
// sharing settings. One MemoryCloud is the "cloud"; each MemoryLogStore is one
// signed-in user's view of it. The cloud, not the client, enforces access, the
// same way Google Drive and SharePoint do.

import { fail, ok, Result } from '../contract/types';
import type { BatchRef, ChangeBatch, ChangeLogStore, SpaceInfo, Summary, SummaryRef } from './types';

interface StoredFile {
  author: string;
  body: string;
}

export class MemoryCloud {
  readonly spaces = new Map<string, { name: string; members: Map<string, 'read' | 'write'>; files: Map<string, StoredFile> }>();
  /** Summaries, by space and then device/upTo/part/parts. */
  readonly summaries = new Map<string, Map<string, StoredFile>>();
  /** Make the next n reads of any file fail (simulates an outage). */
  failReads = 0;

  createSpace(id: string, name: string, members: Record<string, 'read' | 'write'>): void {
    this.spaces.set(id, { name, members: new Map(Object.entries(members)), files: new Map() });
  }
  share(spaceId: string, user: string, access: 'read' | 'write' | null): void {
    const s = this.spaces.get(spaceId)!;
    if (access) s.members.set(user, access);
    else s.members.delete(user);
  }
  /** Direct access, for tests that tamper with files. */
  rawFile(spaceId: string, deviceId: string, seq: number): StoredFile | undefined {
    return this.spaces.get(spaceId)?.files.get(`${deviceId}/${seq}`);
  }
  plant(spaceId: string, deviceId: string, seq: number, author: string, body: unknown): void {
    this.spaces.get(spaceId)!.files.set(`${deviceId}/${seq}`, { author, body: JSON.stringify(body) });
  }
}

export class MemoryLogStore implements ChangeLogStore {
  constructor(private readonly cloud: MemoryCloud, private readonly user: string) {}

  private access(spaceId: string): 'read' | 'write' | null {
    return this.cloud.spaces.get(spaceId)?.members.get(this.user) ?? null;
  }

  async listSpaces(): Promise<Result<SpaceInfo[]>> {
    const out: SpaceInfo[] = [];
    for (const [id, s] of this.cloud.spaces) {
      const access = s.members.get(this.user);
      if (access) out.push({ id, name: s.name, access });
    }
    return ok(out);
  }

  async getSpace(spaceId: string): Promise<Result<SpaceInfo>> {
    const access = this.access(spaceId);
    return access ? ok({ id: spaceId, name: this.cloud.spaces.get(spaceId)!.name, access }) : fail('not_found', 'You do not have access to this space.');
  }

  async appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>> {
    const a = this.access(spaceId);
    if (!a) return fail('permission_denied', 'You do not have access to this space.');
    if (a !== 'write') return fail('permission_denied', 'You can view this space but not change it.');
    const files = this.cloud.spaces.get(spaceId)!.files;
    const key = `${batch.deviceId}/${batch.seq}`;
    if (files.has(key)) return fail('conflict', 'A batch with this number already exists.');
    files.set(key, { author: this.user, body: JSON.stringify(batch) });
    return ok({ deviceId: batch.deviceId, seq: batch.seq, author: this.user });
  }

  async listBatches(spaceId: string): Promise<Result<BatchRef[]>> {
    if (!this.access(spaceId)) return fail('permission_denied', 'You do not have access to this space.');
    const refs: BatchRef[] = [];
    for (const [key, f] of this.cloud.spaces.get(spaceId)!.files) {
      const [deviceId, seq] = key.split('/');
      refs.push({ deviceId, seq: Number(seq), author: f.author });
    }
    return ok(refs);
  }

  async readBatch(spaceId: string, { deviceId, seq }: BatchRef): Promise<Result<unknown>> {
    if (!this.access(spaceId)) return fail('permission_denied', 'You do not have access to this space.');
    if (this.cloud.failReads > 0) {
      this.cloud.failReads--;
      return fail('provider_outage', 'Simulated outage.', { retryAfterMs: 1000 });
    }
    const f = this.cloud.rawFile(spaceId, deviceId, seq);
    if (!f) return fail('not_found', 'No such batch.');
    return ok(JSON.parse(f.body));
  }

  private mine(spaceId: string, f: StoredFile | undefined) { return this.access(spaceId) === 'write' && f?.author === this.user; }
  async dropBatch(spaceId: string, { deviceId, seq }: BatchRef): Promise<Result<void>> {
    const files = this.cloud.spaces.get(spaceId)?.files, key = `${deviceId}/${seq}`;
    if (!this.mine(spaceId, files?.get(key))) return fail('permission_denied', 'Not yours to delete.');
    files!.delete(key);
    return ok(undefined);
  }
  async dropSummary(spaceId: string, s: SummaryRef): Promise<Result<void>> {
    const all = this.cloud.summaries.get(spaceId), key = `${s.deviceId}/${s.upTo}/${s.part}/${s.parts}`;
    if (!this.mine(spaceId, all?.get(key))) return fail('permission_denied', 'Not yours to delete.');
    all!.delete(key);
    return ok(undefined);
  }
  async createSpace(name: string): Promise<Result<SpaceInfo>> {
    const id = `space-${this.cloud.spaces.size}`;
    this.cloud.createSpace(id, name, { [this.user]: 'write' });
    return ok({ id, name, access: 'write' });
  }

  async listSummaries(spaceId: string): Promise<Result<SummaryRef[]>> {
    if (!this.access(spaceId)) return fail('permission_denied', 'You do not have access to this space.');
    return ok([...(this.cloud.summaries.get(spaceId) ?? [])].map(([key, f]) => {
      const [deviceId, upTo, part, parts] = key.split('/');
      return { deviceId, upTo: Number(upTo), part: Number(part), parts: Number(parts), author: f.author };
    }));
  }
  async readSummary(spaceId: string, s: SummaryRef): Promise<Result<unknown>> {
    if (!this.access(spaceId)) return fail('permission_denied', 'You do not have access to this space.');
    const f = this.cloud.summaries.get(spaceId)?.get(`${s.deviceId}/${s.upTo}/${s.part}/${s.parts}`);
    return f ? ok(JSON.parse(f.body)) : fail('not_found', 'No such summary.');
  }
  async writeSummary(spaceId: string, s: Summary): Promise<Result<void>> {
    if (this.access(spaceId) !== 'write') return fail('permission_denied', 'You can view this space but not change it.');
    const all = this.cloud.summaries.get(spaceId) ?? new Map<string, StoredFile>(), key = `${s.deviceId}/${s.upTo}/${s.part}/${s.parts}`;
    if (all.has(key)) return fail('conflict', 'That summary exists already.');
    this.cloud.summaries.set(spaceId, all.set(key, { author: this.user, body: JSON.stringify(s) }));
    return ok(undefined);
  }
}
