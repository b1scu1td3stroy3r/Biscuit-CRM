import { describe, expect, it } from 'vitest';
import { fail, ok, Result } from '../packages/storage/src/contract/types';
import { FileBackend, SignedFileStore } from '../packages/storage/src/sync/signedFileStore';
import { makeKeyFile, memorySigner, signPayload, Signer } from '../packages/storage/src/sync/signing';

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
