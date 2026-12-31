import { describe, expect, it } from 'vitest';
import { fail, ok, Result } from '../packages/storage/src/contract/types';
import { type CheckedFiles, FileBackend, SignedFileStore } from '../packages/storage/src/sync/signedFileStore';
import { newSyncState, SyncEngine, type SyncState } from '../packages/storage/src/sync/engine';
import { makeKeyFile, memorySigner, openSigned, readKeyFile, signPayload, Signer } from '../packages/storage/src/sync/signing';
import { KeptDownloads } from '../packages/storage/src/sync/keptDownloads';
import { oldFilesText } from '../packages/storage/src/sync/teamSync';

// A tiny in-memory file backend: enough to drive SignedFileStore directly.
class MemBackend implements FileBackend {
  files = new Map<string, string>();
  dirs = new Set<string>();
  async list(path: string) {
    const prefix = path.replace(/\/+$/, '') + '/';
    const names = new Map<string, boolean>();
    for (const k of this.files.keys()) if (k.startsWith(prefix)) { const r = k.slice(prefix.length); const seg = r.split('/')[0]; names.set(seg, (names.get(seg) ?? false) || r.includes('/')); }
    for (const d of this.dirs) if (d.startsWith(prefix)) { const seg = d.slice(prefix.length).split('/')[0]; if (seg) names.set(seg, true); }
    if (!names.size && !this.dirs.has(path.replace(/\/+$/, ''))) return null;
    return [...names].map(([name, folder]) => ({ name, folder }));
  }
  async read(path: string) { const v = this.files.get(path); if (v === undefined) throw new Error('not found: ' + path); return v; }
  async writeNew(path: string, body: string) { if (this.files.has(path)) return false; this.files.set(path, body); return true; }
  async move(from: string, to: string) { const v = this.files.get(from); if (v !== undefined) { this.files.set(to, v); this.files.delete(from); } }
  async mkdirs(path: string) { const parts = path.split('/'); for (let i = 1; i <= parts.length; i++) this.dirs.add(parts.slice(0, i).join('/')); }
  async removeFolder(path: string) { for (const k of [...this.files.keys()]) if (k.startsWith(path + '/')) this.files.delete(k); }
  async removeFile(path: string) { this.files.delete(path); }
  fail(e: unknown, what: string): Result<never> { return fail('provider_outage', `${what}: ${String(e)}`); }
}

const WITHIN = Date.parse('2027-01-01T00:00:00Z'); // during the migration window
const AFTER = Date.parse('2027-04-01T00:00:00Z');   // past LEGACY_SPACELESS_UNTIL (2027-03-27)
const dir = (space: string) => `Biscuit/Team/${space}`;
const batch = (seq: number) => ({ format: 'biscuit-changes' as const, formatVersion: 1 as const, deviceId: 'a', seq, createdAt: '2026-12-01T00:00:00Z', changes: [] });

async function publishKey(be: MemBackend, space: string, signer: Signer) {
  await be.mkdirs(`${dir(space)}/keys`);
  await be.writeNew(`${dir(space)}/keys/a.json`, JSON.stringify(await makeKeyFile('a', signer)));
}
const seqs = (r: Result<{ seq: number }[]>) => (r.ok ? r.value.map((x) => x.seq).sort() : `ERR:${r.error.kind}`);

describe('legacy space-less files expire after the migration window', () => {
  it('accepts a space-less legacy file during the window, rejects it after, and never drops a space-named file', async () => {
    const signer = await memorySigner();
    const be = new MemBackend();
    await publishKey(be, 'sales', signer);
    // seq 1: legacy (no space field). seq 2: space-named for 'sales'.
    await be.writeNew(`${dir('sales')}/a.1.json`, await signPayload(JSON.stringify(batch(1)), signer));
    await be.writeNew(`${dir('sales')}/a.2.json`, await signPayload(JSON.stringify({ ...batch(2), space: 'sales' }), signer));

    expect(seqs(await new SignedFileStore(be, { now: WITHIN }).listBatches('sales'))).toEqual([1, 2]);
    expect(seqs(await new SignedFileStore(be, { now: AFTER }).listBatches('sales'))).toEqual([2]);
  });

  it('closes the cross-space replay: a legacy file copied into another space is refused after the window', async () => {
    const signer = await memorySigner();
    const be = new MemBackend();
    // Same genuinely-signed legacy file planted in a space it was never written for.
    await publishKey(be, 'ops', signer);
    const copied = await signPayload(JSON.stringify(batch(1)), signer);
    await be.writeNew(`${dir('ops')}/a.1.json`, copied);

    expect(seqs(await new SignedFileStore(be, { now: WITHIN }).listBatches('ops'))).toEqual([1]); // old behaviour (window still open)
    expect(seqs(await new SignedFileStore(be, { now: AFTER }).listBatches('ops'))).toEqual([]);   // closed after the window
  });
});

// The same, through a whole sync: what somebody actually ends up with.
const TEAM = 'Biscuit/Team';
type Kept = { state: SyncState; signer: Signer };
const person = async (name: string): Promise<Kept> => ({ state: newSyncState(name), signer: await memorySigner() });
/** One run, as in the app: a new store and engine each time, going on from what was saved. */
async function run(be: MemBackend, who: Kept, space: string, now: number, o: { checked?: CheckedFiles; put?: string[]; mend?: boolean } = {}) {
  const e = new SyncEngine(new SignedFileStore(be, { signer: who.signer, actor: who.state.deviceId, now, checked: o.checked }), who.state, () => now);
  for (const id of o.put ?? []) { e.put(space, 'contact', id, { name: id }); await e.push(); }
  const report = await e.sync(space), mended = o.mend === false ? 0 : await e.mend(space);
  who.state = e.exportState();
  return { report, mended, has: e.list('contact').map((r) => r.id).sort() };
}
const payloadOf = async (be: MemBackend, at: string, k: string, dev: string) => JSON.parse((await openSigned(be.files.get(at)!, (await readKeyFile(be.files.get(k)!, dev))!))!);
/** Signs one of a device's files again without its space, as versions before 27 December 2026 did. */
async function makeOld(be: MemBackend, who: Kept, space: string, seq: number) {
  const dev = who.state.deviceId, at = `${TEAM}/${space}/${dev}.${seq}.json`, { space: _, ...rest } = await payloadOf(be, at, `${TEAM}/${space}/keys/${dev}.json`, dev);
  be.files.set(at, await signPayload(JSON.stringify(rest), who.signer));
}
/** Ann has written four files. The first `old` are from before files named their space. */
async function team(old = 2) {
  const be = new MemBackend(), ann = await person('ann');
  await be.mkdirs(`${TEAM}/sales/keys`); await be.mkdirs(`${TEAM}/ops/keys`);
  await run(be, ann, 'sales', WITHIN, { put: ['c1', 'c2', 'c3', 'c4'], mend: false });
  for (let n = 1; n <= old; n++) await makeOld(be, ann, 'sales', n);
  return { be, ann };
}
const ALL = ['c1', 'c2', 'c3', 'c4'];

describe('files from before spaces were named, through a whole sync', () => {
  it.each([2, 4])('are replaced by the computer that wrote them, in one sync, so nobody misses anything afterwards (%i of 4 old)', async (n) => {
    const { be, ann } = await team(n);
    expect((await run(be, ann, 'sales', WITHIN)).mended).toBe(0); // nobody had tampered with anything, so nobody's told so
    const bob = await run(be, await person('bob'), 'sales', AFTER);
    expect(bob.has).toEqual(ALL); expect(bob.report.old).toBeUndefined(); expect(bob.report.errors).toEqual({});
    expect([...be.files.keys()].filter((f) => f.includes('/rejected/'))).toEqual([]);
    const before = be.files.size; await run(be, ann, 'sales', WITHIN + 1e6); expect(be.files.size).toBe(before); // and only once
  });
  it('don’t hold up what came after them, if that computer’s never opened again, and it says whose it is', async () => {
    const { be } = await team();
    expect((await run(be, await person('bob'), 'sales', WITHIN)).report.old).toEqual([{ spaceId: 'sales', deviceId: 'ann', by: 'ann', files: 2, expired: false }]);
    const cy = await run(be, await person('cy'), 'sales', AFTER);
    expect(cy.has).toEqual(['c3', 'c4']); expect(cy.report.old).toEqual([{ spaceId: 'sales', deviceId: 'ann', by: 'ann', files: 2, expired: true }]);
  });
  it.each([2, 4])('still reach someone who went past them, when that computer’s opened late (%i of 4 old)', async (n) => {
    const { be, ann } = await team(n), bob = await person('bob');
    expect((await run(be, bob, 'sales', AFTER)).has).toEqual(ALL.slice(n));
    await run(be, ann, 'sales', AFTER + 1000);
    const late = await run(be, bob, 'sales', AFTER + 2000);
    expect(late.has).toEqual(ALL); expect(late.report.old).toBeUndefined();
  });
  it('aren’t read after the date because they were checked before it', async () => {
    const { be } = await team(), checked: CheckedFiles = new Map(), list = be.list.bind(be);
    be.list = async (p) => (await list(p))?.map((f) => ({ ...f, version: '1' })) ?? null;
    expect((await run(be, await person('bob'), 'sales', WITHIN, { checked })).has).toEqual(ALL);
    const cy = await run(be, await person('cy'), 'sales', AFTER, { checked });
    expect(cy.has).toEqual(['c3', 'c4']); expect(cy.report.errors).toEqual({});
  });
  it('can’t be swapped in from another space: the real one is said again, and the copy is never signed as if it belonged', async () => {
    const { be, ann } = await team();
    await run(be, ann, 'ops', WITHIN, { put: ['o1', 'o2'], mend: false });
    be.files.set(`${TEAM}/ops/ann.1.json`, be.files.get(`${TEAM}/sales/ann.1.json`)!);
    expect((await run(be, await person('bob'), 'ops', WITHIN)).has).toEqual(['c1', 'o2']); // the fault, until Ann's computer notices
    expect((await run(be, ann, 'ops', WITHIN + 1000)).mended).toBe(1);
    expect((await run(be, await person('cy'), 'ops', WITHIN + 2000)).has).toEqual(['o1', 'o2']);
    for (const f of be.files.keys()) if (/\/ops\/ann\.\d+\.json$/.test(f)) expect(JSON.stringify(await payloadOf(be, f, `${TEAM}/ops/keys/ann.json`, 'ann'))).not.toContain('"c1"');
  });
  it.each([0, 4])('are read back by a computer put back from an older copy, before it replaces any (%i of 4 old)', async (n) => {
    const be = new MemBackend(), ann = await person('ann');
    await be.mkdirs(`${TEAM}/sales/keys`);
    await run(be, ann, 'sales', WITHIN, { put: ['c1', 'c2'], mend: false });
    const copy = structuredClone(ann.state);
    await run(be, ann, 'sales', WITHIN, { put: ['c3', 'c4'], mend: false });
    for (let i = 1; i <= n; i++) await makeOld(be, ann, 'sales', i);
    ann.state = copy;
    expect((await run(be, ann, 'sales', WITHIN + 1000)).has).toEqual(ALL); // it has its own work back
    expect((await run(be, await person('bob'), 'sales', WITHIN + 2000)).has).toEqual(ALL);
    expect((await run(be, await person('cy'), 'sales', AFTER)).has).toEqual(ALL);
    expect([...be.files.keys()].filter((f) => f.includes('/rejected/'))).toEqual([]);
  });
  it('are read back even if that computer sends something new first', async () => {
    const be = new MemBackend(), ann = await person('ann');
    await be.mkdirs(`${TEAM}/sales/keys`);
    await run(be, ann, 'sales', WITHIN, { put: ['c1', 'c2'], mend: false });
    const copy = structuredClone(ann.state);
    await run(be, ann, 'sales', WITHIN, { put: ['c3', 'c4'], mend: false });
    for (let i = 1; i <= 4; i++) await makeOld(be, ann, 'sales', i);
    ann.state = copy;
    expect((await run(be, ann, 'sales', WITHIN + 1000, { put: ['c5'] })).has).toEqual([...ALL, 'c5']);
    expect((await run(be, await person('cy'), 'sales', AFTER)).has).toEqual([...ALL, 'c5']);
  });
  it('are left alone if they can’t all be read back, and nothing’s lost when they can', async () => {
    const be = new MemBackend(), ann = await person('ann');
    await be.mkdirs(`${TEAM}/sales/keys`);
    await run(be, ann, 'sales', WITHIN, { put: ['c1', 'c2'], mend: false });
    const copy = structuredClone(ann.state);
    await run(be, ann, 'sales', WITHIN, { put: ['c3', 'c4'], mend: false });
    for (let i = 1; i <= 4; i++) await makeOld(be, ann, 'sales', i);
    ann.state = copy;
    // The connection goes after the third file.
    const store = new SignedFileStore(be, { signer: ann.signer, actor: 'ann', now: WITHIN }), read = store.readBatch.bind(store);
    store.readBatch = async (space, ref) => (ref.seq === 4 ? fail('provider_outage', 'The connection dropped.') : read(space, ref));
    const e = new SyncEngine(store, ann.state, () => WITHIN), before = new Map(be.files);
    expect((await e.sync('sales')).errors.sales).toBeTruthy();
    expect(await e.mend('sales')).toBe(0); expect(be.files).toEqual(before);
    ann.state = structuredClone(ann.state); // closed and opened again
    expect((await run(be, ann, 'sales', WITHIN + 1000)).has).toEqual(ALL);
    expect((await run(be, await person('cy'), 'sales', AFTER)).has).toEqual(ALL);
  });
  it('are deleted, not set aside, with the kept downloads the app puts in between', async () => {
    const { be, ann } = await team(4), none = { count: async () => 0, delete: async () => 0, filter: () => ({ delete: async () => 0 }) };
    const kept = new KeptDownloads(new SignedFileStore(be, { signer: ann.signer, actor: 'ann', now: WITHIN }), { get: async () => undefined, bulkPut: async () => 0, where: () => ({ startsWith: () => none }) }, 'team');
    const e = new SyncEngine(kept, ann.state, () => WITHIN);
    await e.sync('sales'); await e.mend('sales');
    expect([...be.files.keys()].filter((f) => f.includes('/rejected/'))).toEqual([]);
    expect((await run(be, await person('cy'), 'sales', AFTER)).has).toEqual(ALL);
  });
  it('are all replaced when there are more than one sync puts right', async () => {
    const be = new MemBackend(), ann = await person('ann'), ids = Array.from({ length: 120 }, (_, i) => `n${String(i).padStart(3, '0')}`);
    await be.mkdirs(`${TEAM}/sales/keys`);
    await run(be, ann, 'sales', WITHIN, { put: ids, mend: false });
    for (let n = 1; n <= 120; n++) await makeOld(be, ann, 'sales', n);
    for (let i = 0; i < 4; i++) { await run(be, ann, 'sales', WITHIN + i * 1000); expect((await run(be, await person(`p${i}`), 'sales', WITHIN + i * 1000)).has).toEqual(ids); } // nobody's stuck half way
    expect((await run(be, await person('bob'), 'sales', AFTER)).has).toEqual(ids);
  });
  it('aren’t overwritten by a new change', async () => {
    const { be, ann } = await team(), s = new SignedFileStore(be, { signer: ann.signer, now: AFTER }), r = await s.appendBatch('sales', { ...batch(1), deviceId: 'ann' });
    expect(r).toMatchObject({ ok: false, error: { kind: 'conflict' } });
  });
  it('are explained in words', () => {
    expect(oldFilesText([])).toBe('');
    expect(oldFilesText([{ by: 'Ann', expired: false }])).toMatch(/^One colleague’s computer \(Ann\) has files .* before 27 March 2027/);
    expect(oldFilesText([{ by: '', expired: false }, { by: 'Bo', expired: false }])).toMatch(/^2 colleagues’ computers \(Bo\) have files/);
    expect(oldFilesText([{ by: 'Ann', expired: true }])).toMatch(/too old for Biscuit to read/);
  });
});
