// tests/contract/storageContract.ts
//
// The shared contract every StorageAdapter must pass (docs/architecture.md,
// section 8). Run it for an adapter with:
//
//   runStorageContract('google', { makeAdapter, injectFault });
//
// makeAdapter(workspaceId, device) must return adapters that share one backend
// per test, so two "devices" in the same workspace see each other's writes and
// different workspaces do not. injectFault is optional: real providers can
// skip the fault tests, but then those behaviours need live-tenant evidence.

import { beforeEach, describe, expect, it } from 'vitest';
import { newRecordId } from '../../packages/storage/src/contract/ids';
import { CreateMutation, Result, StorageAdapter, StorageErrorKind } from '../../packages/storage/src/contract/types';

export interface ContractHarness {
  /** Called once per test, before makeAdapter. */
  reset(): void | Promise<void>;
  makeAdapter(workspaceId: string, device?: string): StorageAdapter;
  injectFault?(adapter: StorageAdapter, kind: StorageErrorKind, times?: number): void;
}

let n = 0;
const mid = () => `m-${++n}-${Math.random().toString(36).slice(2)}`;
const createOf = (data: Record<string, unknown> = { name: 'Acme' }, entityType = 'contact'): CreateMutation => ({
  op: 'create',
  mutationId: mid(),
  entityType,
  id: newRecordId(),
  schemaVersion: 1,
  data,
  actor: 'priya@acme.test',
});

type AnyResult = { ok: boolean; error?: { kind: string; current?: any; retryAfterMs?: number } };
const kindOf = (r: AnyResult) => (r.ok ? 'ok' : r.error!.kind);
const errOf = (r: AnyResult) => {
  if (r.ok) throw new Error('Expected a failure');
  return r.error!;
};

function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`Expected success, got ${r.error.kind}: ${r.error.message}`);
  return r.value;
}

export function runStorageContract(name: string, h: ContractHarness): void {
  describe(`storage contract: ${name}`, () => {
    let a: StorageAdapter;
    beforeEach(async () => {
      await h.reset();
      a = h.makeAdapter('ws-acme', 'laptop');
    });

    it('reports its capabilities and workspace', async () => {
      const caps = a.capabilities();
      expect(['native', 'emulated']).toContain(caps.conditionalWrites);
      expect(caps.maxRecordBytes).toBeGreaterThan(0);
      expect(unwrap(await a.health()).workspaceId).toBe('ws-acme');
    });

    it('creates and reads a record with full metadata', async () => {
      const m = createOf();
      const created = unwrap(await a.create(m));
      expect(created.meta).toMatchObject({ id: m.id, workspaceId: 'ws-acme', entityType: 'contact', schemaVersion: 1, revision: 1, deleted: false, createdBy: 'priya@acme.test' });
      expect(Date.parse(created.meta.createdAt)).not.toBeNaN();
      expect(unwrap(await a.get('contact', m.id)).data).toEqual({ name: 'Acme' });
    });

    it('rejects an ID that is not a UUIDv7', async () => {
      const r = await a.create({ ...createOf(), id: '5' });
      expect(kindOf(r)).toBe('invalid');
    });

    it('rejects a second create with the same ID as a conflict', async () => {
      const m = createOf();
      unwrap(await a.create(m));
      const r = await a.create({ ...m, mutationId: mid() });
      expect(kindOf(r)).toBe('conflict');
    });

    it('returns not_found for a missing record', async () => {
      const r = await a.get('contact', newRecordId());
      expect(kindOf(r)).toBe('not_found');
    });

    it('updates with the right revision and increments it', async () => {
      const m = createOf();
      unwrap(await a.create(m));
      const u = unwrap(await a.update({ op: 'update', mutationId: mid(), entityType: 'contact', id: m.id, expectedRevision: 1, schemaVersion: 1, data: { name: 'Acme Ltd' } }));
      expect(u.meta.revision).toBe(2);
      expect(u.data).toEqual({ name: 'Acme Ltd' });
    });

    it('detects concurrent edits instead of overwriting, and returns the current version', async () => {
      const laptop = a;
      const phone = h.makeAdapter('ws-acme', 'phone');
      const m = createOf();
      unwrap(await laptop.create(m));
      unwrap(await laptop.update({ op: 'update', mutationId: mid(), entityType: 'contact', id: m.id, expectedRevision: 1, schemaVersion: 1, data: { name: 'From laptop' } }));
      const r = await phone.update({ op: 'update', mutationId: mid(), entityType: 'contact', id: m.id, expectedRevision: 1, schemaVersion: 1, data: { name: 'From phone' } });
      expect(errOf(r).kind).toBe('conflict');
      expect(errOf(r).current?.data).toEqual({ name: 'From laptop' });
      expect(unwrap(await laptop.get('contact', m.id)).data).toEqual({ name: 'From laptop' });
    });

    it('applies a replayed mutation only once', async () => {
      const m = createOf();
      unwrap(await a.create(m));
      const u = { op: 'update' as const, mutationId: mid(), entityType: 'contact', id: m.id, expectedRevision: 1, schemaVersion: 1, data: { name: 'Once' } };
      const first = unwrap(await a.update(u));
      const replay = unwrap(await a.update(u));
      expect(replay.meta.revision).toBe(first.meta.revision);
      expect(unwrap(await a.get('contact', m.id)).meta.revision).toBe(2);
      // Replaying the original create must not fail either.
      expect((await a.create(m)).ok).toBe(true);
    });

    it('deletes with a tombstone that stays readable and syncs', async () => {
      const m = createOf();
      unwrap(await a.create(m));
      const before = unwrap(await a.changes()).cursor;
      const t = unwrap(await a.remove({ op: 'delete', mutationId: mid(), entityType: 'contact', id: m.id, expectedRevision: 1 }));
      expect(t.meta).toMatchObject({ deleted: true, revision: 2 });
      expect(unwrap(await a.get('contact', m.id)).meta.deleted).toBe(true);
      const page = unwrap(await a.changes(before));
      expect(page.records.map((r) => [r.meta.id, r.meta.deleted])).toEqual([[m.id, true]]);
      const again = await a.update({ op: 'update', mutationId: mid(), entityType: 'contact', id: m.id, expectedRevision: 2, schemaVersion: 1, data: {} });
      expect(kindOf(again)).toBe('conflict');
    });

    it('reports each result in a batch and never hides a partial failure', async () => {
      const existing = createOf();
      unwrap(await a.create(existing));
      const good = createOf({ name: 'Good' });
      const res = await a.batch([
        good,
        { op: 'update', mutationId: mid(), entityType: 'contact', id: existing.id, expectedRevision: 99, schemaVersion: 1, data: {} },
        { op: 'delete', mutationId: mid(), entityType: 'contact', id: newRecordId(), expectedRevision: 1 },
      ]);
      expect(res.results).toHaveLength(3);
      expect(res.allSucceeded).toBe(false);
      expect(res.results.map(kindOf)).toEqual(
        a.capabilities().atomicBatch ? ['conflict', 'conflict', 'not_found'] : ['ok', 'conflict', 'not_found']
      );
    });

    it('pages through changes with a cursor and resumes from where it stopped', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const m = createOf({ i });
        ids.push(m.id);
        unwrap(await a.create(m));
      }
      const seen: string[] = [];
      let cursor: string | undefined;
      let hasMore = true;
      while (hasMore) {
        const p = unwrap(await a.changes(cursor, 2));
        seen.push(...p.records.map((r) => r.meta.id));
        cursor = p.cursor;
        hasMore = p.hasMore;
      }
      expect(seen).toEqual(ids);
      const empty = unwrap(await a.changes(cursor));
      expect(empty.records).toEqual([]);
      const late = createOf({ late: true });
      unwrap(await a.create(late));
      expect(unwrap(await a.changes(cursor)).records.map((r) => r.meta.id)).toEqual([late.id]);
    });

    it('lets a second device in the same workspace see changes', async () => {
      const m = createOf();
      unwrap(await a.create(m));
      const phone = h.makeAdapter('ws-acme', 'phone');
      expect(unwrap(await phone.changes()).records.map((r) => r.meta.id)).toContain(m.id);
    });

    it('isolates workspaces from each other', async () => {
      const m = createOf();
      unwrap(await a.create(m));
      const other = h.makeAdapter('ws-rival', 'laptop');
      const r = await other.get('contact', m.id);
      expect(r.ok).toBe(false);
      expect(unwrap(await other.changes()).records).toEqual([]);
      const u = await other.update({ op: 'update', mutationId: mid(), entityType: 'contact', id: m.id, expectedRevision: 1, schemaVersion: 1, data: { stolen: true } });
      expect(u.ok).toBe(false);
      expect(unwrap(await a.get('contact', m.id)).data).toEqual({ name: 'Acme' });
    });

    it('exports and imports into another workspace keeping IDs and tombstones', async () => {
      const keep = createOf({ name: 'Keep' });
      const gone = createOf({ name: 'Gone' });
      unwrap(await a.create(keep));
      unwrap(await a.create(gone));
      unwrap(await a.remove({ op: 'delete', mutationId: mid(), entityType: 'contact', id: gone.id, expectedRevision: 1 }));
      const exp = unwrap(await a.exportAll());
      expect(exp.format).toBe('biscuit-portable');

      const target = h.makeAdapter('ws-new', 'laptop');
      expect(unwrap(await target.importAll(exp)).imported).toBe(2);
      const k = unwrap(await target.get('contact', keep.id));
      expect(k.meta.workspaceId).toBe('ws-new');
      expect(k.data).toEqual({ name: 'Keep' });
      expect(unwrap(await target.get('contact', gone.id)).meta.deleted).toBe(true);
      // Importing twice must not duplicate or half-apply.
      const twice = await target.importAll(exp);
      expect(kindOf(twice)).toBe('conflict');
    });

    it('rejects a malformed import', async () => {
      const r = await a.importAll({ format: 'nope' } as any);
      expect(kindOf(r)).toBe('invalid');
    });

    if (h.injectFault) {
      const inject = h.injectFault;
      it.each(['permission_denied', 'quota', 'retryable', 'provider_outage'] as StorageErrorKind[])(
        'surfaces %s as a typed error, and a retry after it succeeds',
        async (kind) => {
          inject(a, kind, 1);
          const m = createOf();
          const r = await a.create(m);
          expect(errOf(r).kind).toBe(kind);
          if (kind !== 'permission_denied') expect(errOf(r).retryAfterMs).toBeGreaterThan(0);
          expect((await a.create(m)).ok).toBe(true);
        }
      );
    }
  });
}
