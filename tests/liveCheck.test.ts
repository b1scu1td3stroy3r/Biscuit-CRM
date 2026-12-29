import { describe, it, expect } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { LiveCheckStore, runLiveCheck } from '../packages/storage/src/sync/liveCheck';
import { ok } from '../packages/storage/src/contract/types';
import { GoogleDriveStore } from '../packages/storage/src/sync/googleDriveStore';

function memoryStore(cloud = new MemoryCloud(), user = 'alex@example.com'): LiveCheckStore & { cloud: MemoryCloud } {
  const base = new MemoryLogStore(cloud, user);
  let n = 0;
  return Object.assign(base, {
    cloud,
    async createSpace(name: string) { const id = `s${++n}`; cloud.createSpace(id, name, { [user]: 'write' }); return ok({ id, name, access: 'write' as const }); },
    async removeSpace(id: string) { cloud.spaces.delete(id); return ok(undefined); },
  });
}

describe('live check', () => {
  it('passes on a store that keeps the contract, and cleans up', async () => {
    const s = memoryStore();
    const r = await runLiveCheck(s, { batches: 3 });
    expect(r.steps.map(x => [x.name.split(':')[0], x.ok])).toEqual([
      ['Biscuit CRM has permission to use your storage', true], ['Create a throwaway space', true], ['Write a change file', true],
      ['Refuse to overwrite an existing file', true], ['List and read back', true], ['Speed', true], ['Clean up', true],
    ]);
    expect(r.ok).toBe(true);
    expect(s.cloud.spaces.size).toBe(0);
  });
  it('fails a store that overwrites, and still cleans up', async () => {
    const s = memoryStore();
    const real = s.appendBatch.bind(s);
    s.appendBatch = async (space, b) => { const r = await real(space, b); return r.ok ? r : ok({ deviceId: b.deviceId, seq: b.seq, author: 'x' }); };
    const r = await runLiveCheck(s);
    expect(r.ok).toBe(false);
    expect(r.steps.find(x => !x.ok)!.name).toBe('Refuse to overwrite an existing file');
    expect(r.steps.at(-1)!.name).toBe('Clean up');
    expect(s.cloud.spaces.size).toBe(0);
  });
  it('reports a space it could not remove', async () => {
    const s = memoryStore();
    s.removeSpace = async () => ({ ok: false, error: { kind: 'permission_denied', message: 'No.' } } as any);
    const r = await runLiveCheck(s, { batches: 1 });
    expect(r.ok).toBe(false);
    expect(r.leftover).toMatch(/^Biscuit live check/);
  });
  it('Google adapter moves the space to the bin', async () => {
    const calls: [string, any][] = [];
    const f = (async (url: string, init: any) => { calls.push([url, init]); return new Response('{}', { status: 200 }); }) as any;
    const r = await new GoogleDriveStore(async () => 't', f).removeSpace('abc');
    expect(r.ok).toBe(true);
    expect(calls[0][0]).toContain('/files/abc?supportsAllDrives=true');
    expect(calls[0][1].method).toBe('PATCH');
    expect(JSON.parse(calls[0][1].body)).toEqual({ trashed: true });
  });
});
