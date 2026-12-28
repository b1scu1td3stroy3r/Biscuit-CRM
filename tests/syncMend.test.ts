import { describe, expect, it, vi } from 'vitest';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { MEND_AFTER_MS, newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { FileBackend, SignedFileStore } from '../packages/storage/src/sync/signedFileStore';
import { sumUp } from '../packages/storage/src/sync/summary';
import type { RecordChange } from '../packages/storage/src/sync/types';

const S = 'sales';
/** Each has a clock of its own, that only the test moves far. */
function device(cloud: MemoryCloud, user: string, name: string, start = 1e12) {
  const clock = { t: start }, e = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(name, user), () => (clock.t += 1000));
  return Object.assign(e, { user, later: (ms = MEND_AFTER_MS + 1) => { clock.t += ms; }, run: async () => { const r = await e.sync(S); return { ...r, mended: await e.mend(S) }; } });
}
type Device = ReturnType<typeof device>;
const office = () => { const c = new MemoryCloud(); c.createSpace(S, 'Sales', { ann: 'write', bo: 'write', cy: 'write', di: 'write' }); return c; };
const files = (c: MemoryCloud) => c.spaces.get(S)!.files;
const snap = (d: SyncEngine) => JSON.stringify(d.list(undefined, { includeDeleted: true }).sort((x, y) => x.id.localeCompare(y.id)));
const heal = async (...ds: Device[]) => { let n = 0; for (let i = 0; i < 4; i++) for (const d of ds) { n += (await d.run()).mended; d.later(); } for (let i = 0; i < 2; i++) for (const d of ds) n += (await d.run()).mended; return n; };

describe('putting back this device’s own files', () => {
  it('lets someone who was stuck behind a deleted file carry on', async () => {
    const c = office(), a = device(c, 'ann', 'a'), b = device(c, 'bo', 'b');
    for (const id of ['1', '2', '3']) { a.put(S, 'job', id, { v: id }); await a.run(); }
    files(c).delete('a/2');
    await b.run(); a.later(); await b.run();
    expect(b.list().map((r) => r.id)).toEqual(['1']); // the fault: 3 is there, and never read
    await a.run(); a.later(); expect((await a.run()).mended).toBe(1);
    await b.run(); expect(snap(b)).toBe(snap(a)); expect(b.list()).toHaveLength(3);
    a.later(); expect((await a.run()).mended).toBe(0);
  });
  it('waits a while, in case it’s only slow to show, and leaves it if it turns up', async () => {
    const c = office(), a = device(c, 'ann', 'a'); a.put(S, 'job', '1', {}); await a.run(); a.put(S, 'job', '2', {}); await a.run();
    const f = files(c).get('a/2')!; files(c).delete('a/2'); expect((await a.run()).mended).toBe(0); expect((await a.run()).mended).toBe(0);
    files(c).set('a/2', f); a.later(); expect((await a.run()).mended).toBe(0); expect(a.exportState().gone![S]).toEqual({});
  });
  it('does nothing in an empty folder, or for someone who has written nothing', async () => {
    const c = office(), a = device(c, 'ann', 'a'), b = device(c, 'bo', 'b'); a.put(S, 'job', '1', {}); await a.run();
    expect((await b.run()).mended).toBe(0); files(c).clear(); a.later(); await a.run(); a.later(); expect((await a.run()).mended).toBe(0); expect(files(c).size).toBe(0);
  });
  it('says again what was in a file somebody wrote over, once, and doesn’t bring back what’s been replaced', async () => {
    const c = office(), a = device(c, 'ann', 'a'), b = device(c, 'bo', 'b');
    a.put(S, 'job', '0', {}); await a.run(); a.put(S, 'job', '1', { v: 'OLDSECRET' }); a.put(S, 'job', '2', { v: 'kept' }); await a.run(); a.put(S, 'job', '1', { v: 'new' }); await a.run();
    c.plant(S, 'a', 2, 'bo', { rubbish: 1 });
    expect(await heal(a)).toBe(1); a.later(); expect((await a.run()).mended).toBe(0);
    await b.run(); expect(snap(b)).toBe(snap(a)); expect(JSON.stringify([...files(c).values()])).not.toContain('OLDSECRET');
  });
  it('survives a reload between noticing and putting back', async () => {
    const c = office(), a = device(c, 'ann', 'a'); for (const id of ['1', '2']) { a.put(S, 'job', id, {}); await a.run(); }
    files(c).delete('a/1'); await a.run();
    const again = new SyncEngine(new MemoryLogStore(c, 'ann'), a.exportState(), () => 1e12 + 1e9); await again.sync(S); expect(await again.mend(S)).toBe(1); expect(files(c).has('a/1')).toBe(true);
  });
  it('writes nothing while it can’t read the files either side', async () => {
    const c = office(), a = device(c, 'ann', 'a'); for (const id of ['1', '2', '3']) { a.put(S, 'job', id, {}); await a.run(); }
    files(c).delete('a/2'); await a.run(); a.later(); await a.sync(S); c.failReads = 1; expect(await a.mend(S)).toBe(0); expect(files(c).has('a/2')).toBe(false); expect((await a.run()).mended).toBe(1);
  });
  it('leaves everyone identical, whatever is deleted or written over, whoever is behind, and for a newcomer', async () => {
    let put = 0, clashes = 0;
    for (let seed = 1; seed <= 300; seed++) {
      let r = seed; const rand = () => ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31), pick = <T,>(l: T[]) => l[Math.floor(rand() * l.length)];
      const c = office(), devs = [device(c, 'ann', 'a'), device(c, 'bo', 'b', 1e12 + 5e5), device(c, 'cy', 'c', 1e12 - 7e5)], types: Record<string, string> = { 1: 'contact', 2: 'job', 3: 'job', 4: 'contact' };
      const behind = pick(devs), stops = 10 + Math.floor(rand() * 30);
      for (let step = 0; step < 60; step++) {
        const d = pick(devs); if (d === behind && step > stops) continue;
        const id = pick(Object.keys(types)), roll = rand(), clash = d.get(id)?.conflicts.length;
        if (clash && roll < 0.3) d.resolve(id, d.get(id)!.conflicts[0].version);
        else if (roll < 0.5) d.put(S, types[id], id, { v: `${seed}/${step}`, by: d.user });
        else if (roll < 0.57 && d.get(id)) d.remove(S, types[id], id);
        else if (roll < 0.95) await d.run();
        else { d.later(); await d.run(); }
        // Files 2 onwards: who first wrote as a device is settled by its first file.
        if (rand() < 0.15 && files(c).size) { const k = pick([...files(c).keys()]), [dev, seq] = k.split('/'); if (rand() < 0.6) files(c).delete(k); else if (Number(seq) > 1) c.plant(S, dev, Number(seq), 'di', { no: 1 }); }
      }
      for (const d of devs) await d.run();
      for (const k of [...files(c).keys()]) if (rand() < 0.3) files(c).delete(k);
      if (!files(c).size) continue;
      put += await heal(...devs);
      const want = snap(devs[0]); clashes += devs[0].conflicts().length;
      const fresh = device(c, 'di', 'd'); await fresh.sync(S);
      for (const d of [devs[1], devs[2], fresh]) expect(snap(d), `seed ${seed} ${d.user}`).toBe(want);
      // The same from a summary of each one's files, which is what a newcomer to a busy team reads.
      const summed = new MemoryCloud(); summed.createSpace(S, 'Sales', { ann: 'write', bo: 'write', cy: 'write', di: 'write' });
      for (const [u, dev] of [['ann', 'a'], ['bo', 'b'], ['cy', 'c']]) {
        const all: RecordChange[] = []; for (let n = 1; files(c).has(`${dev}/${n}`); n++) { const f = files(c).get(`${dev}/${n}`)!; if (f.author === u) all.push(...(JSON.parse(f.body).changes ?? [])); }
        if (all.length) summed.plant(S, dev, 1, u, { format: 'biscuit-changes', formatVersion: 1, deviceId: dev, seq: 1, createdAt: '', changes: sumUp(dev, all) });
      }
      const late = device(summed, 'di', 'd'); await late.sync(S); expect(snap(late), `summed, seed ${seed}`).toBe(want);
    }
    expect(put).toBeGreaterThan(500); expect(clashes).toBeGreaterThan(20);
  });
});
