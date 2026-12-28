// A newcomer starting from each colleague's summary of their own changes must end up exactly like someone who read every file.
import { describe, expect, it } from 'vitest';
import { fail } from '../packages/storage/src/contract/types';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { parseSummaryFileName, summaryFileName } from '../packages/storage/src/sync/http';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { FILES_A_TIME, inParts, SUMMARISE_AFTER, summaryDue, sumUp } from '../packages/storage/src/sync/summary';
import type { RecordChange } from '../packages/storage/src/sync/types';

const NOW = 1_800_000_000_000;
let t = NOW;
const device = (cloud: MemoryCloud, user: string, name = `d-${user}`) => new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(name, user), () => (t += 1000));
const team = (...people: string[]) => { const c = new MemoryCloud(); c.createSpace('s', 'S', Object.fromEntries([...people, 'new', 'plain'].map((p) => [p, 'write' as const]))); return c; };
/** What a person can see: every record, deleted or not, who wrote it, and what clashes with it. */
const seen = (e: SyncEngine) => e.list(undefined, { includeDeleted: true }).sort((a, b) => a.id.localeCompare(b.id));
class Counted extends MemoryLogStore {
  files = 0; sums = 0;
  async readBatch(...a: Parameters<MemoryLogStore['readBatch']>) { this.files++; return super.readBatch(...a); }
  async readSummary(...a: Parameters<MemoryLogStore['readSummary']>) { this.sums++; return super.readSummary(...a); }
}
/** Reads every file, as someone on an older version would. */
class Plain extends Counted { listSummaries = undefined as any; }
const join = async (cloud: MemoryCloud, store: Counted = new Counted(cloud, 'new'), id = 'd-new') => { const e = new SyncEngine(store, newSyncState(id, 'new'), () => NOW * 2); const report = await e.sync('s'); return { e, store, report }; };
const everyFile = async (cloud: MemoryCloud) => (await join(cloud, new Plain(cloud, 'plain') as any, 'd-plain')).e;

/** One person writing n files, some of them changing the same records. */
async function busy(cloud: MemoryCloud, user: string, n: number, records = 10) {
  const e = device(cloud, user);
  for (let i = 0; i < n; i++) { e.put('s', 'invoice', `${user}-${i % records}`, { n: i }); await e.push(); }
  return e;
}
const rnd = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe('a newcomer who starts from summaries', () => {
  it('ends up the same as reading every file, over many random histories', async () => {
    let used = 0, clashes = 0, gone = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const r = rnd(seed), pick = (n: number) => Math.floor(r() * n), kind = (id: string) => (Number(id.slice(1)) % 2 ? 'contact' : 'invoice'), people = ['a', 'b', 'c'], cloud = team(...people), all = people.map((p) => device(cloud, p));
      for (let i = 0; i < 560; i++) {
        const e = all[pick(3)], id = `r${pick(12)}`, x = r();
        if (x < 0.72) e.put('s', kind(id), id, { v: i });
        else if (x < 0.8) e.remove('s', kind(id), id);
        else if (x < 0.86) { const c = e.conflicts()[0]; if (c) e.resolve(c.id, c.conflicts[0].version); }
        else if (x < 0.9) { const c = e.get(id); if (c?.conflicts.length) e.put('s', c.entityType, id, { v: i }, { basedOn: c.conflicts[0].version }); }
        // Some sync fully, some only send, so people work from old versions.
        if (r() < 0.75) await e.push();
        if (r() < 0.12) await e.pull('s');
        if (r() < 0.05) await e.summarise('s');
      }
      for (const e of all) { await e.push(); await e.summarise('s'); }
      const { e, store } = await join(cloud), full = await everyFile(cloud);
      expect(seen(e), `seed ${seed}`).toEqual(seen(full));
      used += store.sums; clashes += full.conflicts().length; gone += seen(full).filter((x) => x.deleted).length;
      // And they go on agreeing once everyone carries on.
      for (const x of [e, ...all]) await x.sync('s');
      e.put('s', 'contact', 'r1', { v: 'new' }); await e.sync('s');
      const after = await everyFile(cloud);
      for (const x of all) { await x.sync('s'); expect(seen(x)).toEqual(seen(after)); }
      expect(seen(e)).toEqual(seen(after));
    }
    expect(used).toBeGreaterThan(60); // or this proves nothing
    expect(clashes).toBeGreaterThan(30);
    expect(gone).toBeGreaterThan(10);
  }, 120_000);

  it('reads far fewer files, and knows who wrote each record', async () => {
    const cloud = team('a', 'b');
    for (const p of ['a', 'b']) { const e = await busy(cloud, p, 230); while (await e.summarise('s')); }
    const { e, store } = await join(cloud);
    expect([store.files, store.sums]).toEqual([0, 2]);
    expect(e.list()).toHaveLength(20);
    expect(e.authorOf(e.get('a-3')!)).toBe('a');
    expect(e.exportState().cursors.s).toMatchObject({ 'd-a': 230, 'd-b': 230 });
  });

  it('reads what came after the summary', async () => {
    const cloud = team('a'), a = await busy(cloud, 'a', 120);
    await a.summarise('s');
    for (let i = 0; i < 7; i++) { a.put('s', 'invoice', 'a-1', { late: i }); await a.push(); }
    const { e, store } = await join(cloud);
    expect([store.files, store.sums, e.get('a-1')?.data]).toEqual([7, 1, { late: 6 }]);
  });

  it('someone part way through a colleague’s files carries on with the files', async () => {
    const cloud = team('a'), a = await busy(cloud, 'a', 5), { e, store } = await join(cloud);
    for (let i = 0; i < 150; i++) { a.put('s', 'invoice', 'a-1', { i }); await a.push(); }
    await a.summarise('s'); await e.sync('s');
    expect([store.sums, store.files, seen(e)]).toEqual([0, 155, seen(await everyFile(cloud))]);
  });
});

describe('a summary that can’t be trusted is ignored, and the files are read', () => {
  const setup = async () => { const cloud = team('a', 'thief'), a = await busy(cloud, 'a', 110); await a.summarise('s'); return { cloud, all: cloud.summaries.get('s')!, key: 'd-a/110/1/1' }; };
  const same = async (cloud: MemoryCloud) => { const { e, store } = await join(cloud); expect(seen(e)).toEqual(seen(await everyFile(cloud))); return store; };

  it('is used when it’s sound', async () => { const { cloud, all, key } = await setup(); expect(all.has(key)).toBe(true); expect((await same(cloud)).sums).toBe(1); });
  it('written or changed by another account', async () => {
    const { cloud, all, key } = await setup(), s = JSON.parse(all.get(key)!.body);
    s.changes[0].data = { n: 'forged' };
    all.set(key, { author: 'thief', body: JSON.stringify(s) });
    const store = await same(cloud);
    expect([store.sums, store.files]).toEqual([0, 110]);
  });
  it('claiming files that aren’t there', async () => {
    const { cloud, all, key } = await setup(), s = JSON.parse(all.get(key)!.body);
    all.clear(); all.set('d-a/500/1/1', { author: 'a', body: JSON.stringify({ ...s, upTo: 500 }) });
    expect((await same(cloud)).sums).toBe(0);
  });
  it('with a part missing', async () => {
    const { cloud, all, key } = await setup(), s = JSON.parse(all.get(key)!.body);
    all.clear(); all.set('d-a/110/1/2', { author: 'a', body: JSON.stringify({ ...s, parts: 2 }) });
    expect((await same(cloud)).sums).toBe(0);
  });
  it.each([
    ['another device’s versions', (s: any) => { s.changes[0].version = s.changes[0].version.replace('d-a', 'd-b'); }],
    ['a different name inside', (s: any) => { s.deviceId = 'd-b'; }],
    ['a different range inside', (s: any) => { s.upTo = 109; }],
    ['dangerous keys', (s: any) => { s.changes[0].id = '__proto__'; }],
    ['no changes list', (s: any) => { s.changes = 'x'; }],
    ['the wrong format', (s: any) => { s.format = 'biscuit-changes'; }],
  ])('saying %s', async (_, spoil) => {
    const { cloud, all, key } = await setup(), s = JSON.parse(all.get(key)!.body);
    spoil(s); all.set(key, { author: 'a', body: JSON.stringify(s) });
    const store = await same(cloud);
    expect([store.sums, store.files]).toEqual([1, 110]);
  });
  it('nothing from a bad second part is half applied', async () => {
    const { cloud, all, key } = await setup(), s = JSON.parse(all.get(key)!.body);
    all.clear();
    all.set('d-a/110/1/2', { author: 'a', body: JSON.stringify({ ...s, parts: 2, changes: [{ ...s.changes[0], id: 'only-in-summary', mutationId: 'zz' }] }) });
    all.set('d-a/110/2/2', { author: 'a', body: '{}' });
    const { e } = await join(cloud);
    expect(e.get('only-in-summary')).toBeUndefined();
    expect(seen(e)).toEqual(seen(await everyFile(cloud)));
  });
  it('when two accounts have files under one device’s name', async () => {
    const { cloud } = await setup(), store = new Counted(cloud, 'new'), list = store.listBatches.bind(store);
    store.listBatches = async (s) => { const r = await list(s); return r.ok ? { ok: true, value: [...r.value, { deviceId: 'd-a', seq: 4, author: 'thief' }] } : r; };
    await join(cloud, store);
    expect(store.sums).toBe(0);
  });
  it('that can’t be listed or read', async () => {
    for (const what of ['listSummaries', 'readSummary'] as const) {
      const { cloud } = await setup(), store = new Counted(cloud, 'new');
      store[what] = async () => fail('provider_outage', 'Down.') as any;
      const { e, report } = await join(cloud, store);
      expect([report.errors, store.files, seen(e)]).toEqual([{}, 110, seen(await everyFile(cloud))]);
    }
  });
  it('but being asked to slow down stops the run, rather than asking for every file instead', async () => {
    const { cloud } = await setup(), store = new Counted(cloud, 'new');
    store.readSummary = async () => fail('quota', 'Slow down (429)', { retryAfterMs: 9_000 }) as any;
    const { report } = await join(cloud, store);
    expect([report.errors.s, store.files]).toEqual([expect.objectContaining({ kind: 'quota', retryAfterMs: 9_000 }), 0]);
  });
});

describe('writing one', () => {
  it('only when there are enough new files, and not again until there are more', async () => {
    expect([summaryDue(99, 0), summaryDue(100, 0), summaryDue(199, 100), summaryDue(200, 100), summaryDue(1100, 1000), summaryDue(1250, 1000)]).toEqual([false, true, false, true, false, true]);
    const cloud = team('a'), a = await busy(cloud, 'a', SUMMARISE_AFTER - 1);
    expect(await a.summarise('s')).toBe(false);
    a.put('s', 'invoice', 'x', {}); await a.push();
    expect([await a.summarise('s'), await a.summarise('s'), cloud.summaries.get('s')!.size]).toEqual([true, false, 1]);
  });
  it('a long history is caught up a bit at a time', async () => {
    const cloud = team('a'), a = await busy(cloud, 'a', FILES_A_TIME + 300);
    await a.summarise('s');
    expect(a.exportState().summarised).toEqual({ s: FILES_A_TIME });
    await a.summarise('s');
    expect(a.exportState().summarised).toEqual({ s: FILES_A_TIME + 300 });
    expect(seen((await join(cloud)).e)).toEqual(seen(await everyFile(cloud)));
  });
  it('one stopped half way is finished next time, and a lost one is started again', async () => {
    const cloud = team('a'), a = await busy(cloud, 'a', 130), store = new MemoryLogStore(cloud, 'a'), write = store.writeSummary.bind(store);
    store.writeSummary = async () => fail('provider_outage', 'Down.') as any;
    expect([await a.summarise('s', store), a.exportState().summarised]).toEqual([false, undefined]);
    store.writeSummary = write;
    expect(await a.summarise('s', store)).toBe(true);
    cloud.summaries.clear();
    for (let i = 0; i < 120; i++) { a.put('s', 'invoice', 'a-1', { i }); await a.push(); }
    expect(await a.summarise('s')).toBe(true);
    expect(seen((await join(cloud)).e)).toEqual(seen(await everyFile(cloud)));
  });
  it('someone who can only view never writes one', async () => {
    const cloud = team('a'), a = await busy(cloud, 'a', 120);
    cloud.share('s', 'a', 'read');
    expect([await a.summarise('s'), cloud.summaries.size]).toEqual([false, 0]);
  });
  it('drops words somebody replaced or deleted', () => {
    const v = (n: number, d = 'd') => `${String(NOW + n).padStart(15, '0')}-000000-${d}`, c = (n: number, base: string | null, more = {}): RecordChange => ({ mutationId: `m${n}`, entityType: 'contact', id: 'r', op: 'put', baseVersion: base, version: v(n), data: { note: `words ${n}` }, ...more });
    expect(sumUp('d', [c(1, null), c(2, v(1)), c(3, v(2))]).map((x) => x.data)).toEqual([{ note: 'words 3' }]);
    const deleted = sumUp('d', [c(1, v(0, 'other')), c(2, v(1), { op: 'delete', data: undefined })]);
    expect(JSON.stringify(deleted)).not.toContain('words');
    expect(deleted[0].resolves).toEqual([v(0, 'other')]); // or the colleague's version would come back
    expect(sumUp('d', [c(1, null), c(2, null)])).toHaveLength(2); // two versions of its own that never met
  });
  it('splits a big one, by count and by size, and the names come back as written', () => {
    const c = (i: number, text = ''): RecordChange => ({ mutationId: `m${i}`, entityType: 'x', id: `r${i}`, op: 'put', baseVersion: null, version: 'v', data: { text } });
    expect(inParts('d', 9, Array.from({ length: 2_500 }, (_, i) => c(i))).map((p) => [p.part, p.parts, p.changes.length])).toEqual([[1, 3, 1000], [2, 3, 1000], [3, 3, 500]]);
    expect(inParts('d', 9, [c(1, 'é'.repeat(1_000_000)), c(2, 'é'.repeat(1_000_000))])).toHaveLength(2);
    expect(inParts('d', 9, [])).toHaveLength(1);
    const ref = { deviceId: 'a-b', upTo: 120, part: 2, parts: 3 };
    expect(parseSummaryFileName(summaryFileName(ref))).toEqual(ref);
    for (const bad of ['summary_d_000000000_1_1.json', 'summary_d_000000009_3_2.json', 'summary_d_000000009_0_1.json', 'changes_d_000000009.json', 'summary_../x_000000009_1_1.json']) expect(parseSummaryFileName(bad)).toBeNull();
  });
});
