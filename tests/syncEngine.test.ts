import { describe, expect, it } from 'vitest';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

// A fake clock per device, so versions are deterministic and devices can disagree about time.
function device(cloud: MemoryCloud, user: string, name: string, start = 1_800_000_000_000) {
  let t = start;
  return new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(name, user), () => (t += 1000));
}

function office() {
  const cloud = new MemoryCloud();
  cloud.createSpace('sales', 'Sales', { priya: 'write', sam: 'write', mo: 'write' });
  cloud.createSpace('finance', 'Finance', { fay: 'write', mo: 'read' });
  return cloud;
}

const visible = (e: SyncEngine) => e.list().map((r) => [r.id, r.data, r.deleted]).sort();

describe('team sync', () => {
  it('two colleagues working offline both see each other’s records after syncing', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'laptop-priya');
    const sam = device(cloud, 'sam', 'phone-sam');
    const a = newRecordId(), b = newRecordId();
    priya.put('sales', 'contact', a, { name: 'Acme' });
    sam.put('sales', 'contact', b, { name: 'Bolt' });

    await priya.sync();
    await sam.sync();
    await priya.sync();

    expect(visible(priya)).toEqual(visible(sam));
    expect(priya.list()).toHaveLength(2);
    expect(priya.status(a)).toBe('synced');
    expect(sam.get(a)?.updatedBy).toBe('priya');
  });

  it('marks a record pending until the cloud confirms the write', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const id = newRecordId();
    priya.put('sales', 'contact', id, { name: 'Acme' });
    expect(priya.status(id)).toBe('pending');
    await priya.push();
    expect(priya.status(id)).toBe('synced');
  });

  it('an edit on top of the latest version just updates, with no conflict', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const sam = device(cloud, 'sam', 's1');
    const id = newRecordId();
    priya.put('sales', 'contact', id, { name: 'Acme' });
    await priya.sync();
    await sam.sync();
    sam.put('sales', 'contact', id, { name: 'Acme Ltd' });
    await sam.sync();
    await priya.sync();
    expect(priya.get(id)?.data).toEqual({ name: 'Acme Ltd' });
    expect(priya.conflicts()).toEqual([]);
  });

  it('detects concurrent edits, keeps both versions, and shows the same winner everywhere', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const sam = device(cloud, 'sam', 's1');
    const id = newRecordId();
    priya.put('sales', 'contact', id, { name: 'Acme', phone: '1' });
    await priya.sync();
    await sam.sync();

    // Both edit offline from the same version.
    priya.put('sales', 'contact', id, { name: 'Acme', phone: '2' });
    sam.put('sales', 'contact', id, { name: 'Acme', phone: '3' });
    await priya.sync();
    await sam.sync();
    await priya.sync();

    const p = priya.get(id)!, s = sam.get(id)!;
    expect(p.version).toBe(s.version);
    expect(p.data).toEqual(s.data);
    expect(p.conflicts.map((c) => c.data.phone)).toEqual(s.conflicts.map((c) => c.data.phone));
    const phones = [p.data.phone, ...p.conflicts.map((c) => c.data.phone)].sort();
    expect(phones).toEqual(['2', '3']); // nothing lost
    expect(priya.status(id)).toBe('conflict');

    // Priya picks her version; once synced the conflict is gone on both devices.
    const mine = [p, ...p.conflicts].find((v) => v.data.phone === '2')!;
    priya.resolve(id, mine.version);
    await priya.sync();
    await sam.sync();
    expect(sam.get(id)?.data.phone).toBe('2');
    expect(sam.conflicts()).toEqual([]);
    expect(priya.conflicts()).toEqual([]);
  });

  it('converges whatever order three devices sync in', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      let r = seed;
      const rand = () => ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
      const cloud = office();
      const devs = [device(cloud, 'priya', 'a', 1e12), device(cloud, 'sam', 'b', 1e12 + 500), device(cloud, 'mo', 'c', 1e12 - 700)];
      const ids = [newRecordId(), newRecordId()];
      devs[0].put('sales', 'contact', ids[0], { v: 0 });
      devs[0].put('sales', 'contact', ids[1], { v: 0 });
      await devs[0].sync();
      for (const d of devs) await d.sync();

      for (let step = 0; step < 30; step++) {
        const d = devs[Math.floor(rand() * 3)];
        const id = ids[Math.floor(rand() * 2)];
        const roll = rand();
        if (roll < 0.55) d.put('sales', 'contact', id, { v: step });
        else if (roll < 0.65) d.remove('sales', 'contact', id);
        else await d.sync();
      }
      for (let round = 0; round < 3; round++) for (const d of devs) await d.sync();

      const snap = (d: SyncEngine) => JSON.stringify(d.list(undefined, { includeDeleted: true }).sort((x, y) => x.id.localeCompare(y.id)));
      expect(snap(devs[1]), `seed ${seed}`).toBe(snap(devs[0]));
      expect(snap(devs[2]), `seed ${seed}`).toBe(snap(devs[0]));
    }
  });

  it('syncs deletions as tombstones', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const sam = device(cloud, 'sam', 's1');
    const id = newRecordId();
    priya.put('sales', 'contact', id, { name: 'Acme' });
    await priya.sync();
    await sam.sync();
    sam.remove('sales', 'contact', id);
    await sam.sync();
    await priya.sync();
    expect(priya.list()).toEqual([]);
    expect(priya.get(id)?.deleted).toBe(true);
  });

  it('applies a change once even if it is written twice after a crash', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const sam = device(cloud, 'sam', 's1');
    const id = newRecordId();
    priya.put('sales', 'contact', id, { name: 'Acme' });
    const beforeAck = priya.exportState();
    await priya.push(); // written, but pretend the browser crashed before saving state

    const restarted = new SyncEngine(new MemoryLogStore(cloud, 'priya'), beforeAck);
    await restarted.sync(); // writes the same changes again, under the next number
    await sam.sync();
    expect(sam.list()).toHaveLength(1);
    expect(sam.conflicts()).toEqual([]);
    expect(restarted.status(id)).toBe('synced');
  });

  it('does not move past a batch it could not read', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const sam = device(cloud, 'sam', 's1');
    priya.put('sales', 'contact', newRecordId(), { name: 'Acme' });
    await priya.sync();
    cloud.failReads = 1;
    const first = await sam.pull();
    expect(first.errors.sales?.kind).toBe('provider_outage');
    expect(sam.list()).toHaveLength(0);
    await sam.pull();
    expect(sam.list()).toHaveLength(1);
  });

  it('waits for a missing batch instead of skipping it', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const sam = device(cloud, 'sam', 's1');
    const a = newRecordId(), b = newRecordId();
    priya.put('sales', 'contact', a, { n: 1 });
    await priya.push();
    priya.put('sales', 'contact', b, { n: 2 });
    await priya.push();
    // Batch 1 is not visible yet (eventual consistency).
    const hidden = cloud.rawFile('sales', 'p1', 1)!;
    cloud.spaces.get('sales')!.files.delete('p1/1');
    await sam.pull();
    expect(sam.list()).toHaveLength(0);
    cloud.spaces.get('sales')!.files.set('p1/1', hidden);
    await sam.pull();
    expect(sam.list()).toHaveLength(2);
  });

  it('saves and resumes its state as plain JSON', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    priya.put('sales', 'contact', newRecordId(), { name: 'Acme' });
    const saved = JSON.parse(JSON.stringify(priya.exportState()));
    const resumed = new SyncEngine(new MemoryLogStore(cloud, 'priya'), saved);
    await resumed.sync();
    const sam = device(cloud, 'sam', 's1');
    await sam.sync();
    expect(sam.list()).toHaveLength(1);
  });
});

describe('access control enforced by the cloud', () => {
  it('never shows a space the user has not been given', async () => {
    const cloud = office();
    const fay = device(cloud, 'fay', 'f1');
    const priya = device(cloud, 'priya', 'p1');
    fay.put('finance', 'journalEntry', newRecordId(), { amount: 100 });
    await fay.sync();
    const report = await priya.sync();
    expect(report.spaces.map((s) => s.id)).toEqual(['sales']);
    expect(priya.list()).toEqual([]);
  });

  it('refuses writes to a space the user cannot change, and keeps the edit locally', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const mo = device(cloud, 'mo', 'm1'); // read-only in Finance
    const id = newRecordId();
    priya.put('finance', 'journalEntry', id, { amount: 1 });
    const res = await priya.sync();
    expect(res.errors.finance?.kind).toBe('permission_denied');
    expect(priya.status(id)).toBe('permission_denied');

    mo.put('finance', 'journalEntry', newRecordId(), { amount: 2 });
    expect((await mo.sync()).errors.finance?.kind).toBe('permission_denied');
  });

  it('lets a read-only member see the space', async () => {
    const cloud = office();
    const fay = device(cloud, 'fay', 'f1');
    const mo = device(cloud, 'mo', 'm1');
    fay.put('finance', 'journalEntry', newRecordId(), { amount: 100 });
    await fay.sync();
    await mo.sync();
    expect(mo.list('journalEntry')).toHaveLength(1);
  });

  it('stops new data reaching someone whose access is removed', async () => {
    const cloud = office();
    const fay = device(cloud, 'fay', 'f1');
    const mo = device(cloud, 'mo', 'm1');
    fay.put('finance', 'journalEntry', newRecordId(), { amount: 1 });
    await fay.sync();
    await mo.sync();
    cloud.share('finance', 'mo', null);
    fay.put('finance', 'journalEntry', newRecordId(), { amount: 2 });
    await fay.sync();
    await mo.sync();
    expect(mo.list('journalEntry')).toHaveLength(1);
  });

  it('rejects files forged under another person’s device, and still reads the real ones', async () => {
    const cloud = office();
    const priya = device(cloud, 'priya', 'p1');
    const sam = device(cloud, 'sam', 's1');
    const mo = device(cloud, 'mo', 'm1');
    const id = newRecordId();
    priya.put('sales', 'contact', id, { name: 'Acme' });
    await priya.sync();
    await mo.sync();

    // Sam can write to the Sales folder, so he plants a file in Priya's device folder.
    const forged = { format: 'biscuit-changes', formatVersion: 1, deviceId: 'p1', seq: 2, createdAt: '', changes: [
      { mutationId: 'x', entityType: 'contact', id, op: 'put', baseVersion: priya.get(id)!.version, version: '009999999999999-000000-p1', data: { name: 'Hacked' } },
    ] };
    cloud.plant('sales', 'p1', 2, 'sam', forged);
    priya.put('sales', 'contact', id, { name: 'Acme Ltd' });
    await priya.sync(); // number 2 is taken, so Priya's real batch becomes 3

    const report = await mo.sync();
    expect(report.rejectedBatches.map((r) => r.seq)).toEqual([2]);
    expect(mo.get(id)?.data.name).toBe('Acme Ltd');
    expect(mo.get(id)?.updatedBy).toBe('priya');
    void sam;
  });

  it('rejects malformed batches and prototype keys', async () => {
    const cloud = office();
    const mo = device(cloud, 'mo', 'm1');
    cloud.plant('sales', 'evil', 1, 'sam', { format: 'biscuit-changes', formatVersion: 1, deviceId: 'evil', seq: 1, changes: [
      JSON.parse('{"mutationId":"m","entityType":"contact","id":"x","op":"put","baseVersion":null,"version":"000000000000001-000000-evil","data":{"__proto__":{"admin":true}}}'),
    ] });
    cloud.plant('sales', 'junk', 1, 'sam', 'not a batch');
    const report = await mo.sync();
    expect(report.rejectedBatches).toHaveLength(2);
    expect(mo.list()).toEqual([]);
  });

  it('does not let a record be moved into another space through sync', async () => {
    const cloud = office();
    cloud.createSpace('shared', 'Shared', { priya: 'write', fay: 'write' });
    const fay = device(cloud, 'fay', 'f1');
    const priya = device(cloud, 'priya', 'p1');
    const id = newRecordId();
    fay.put('finance', 'journalEntry', id, { amount: 100 });
    await fay.sync();
    // Priya cannot see Finance; she writes a record with the same ID into a space Fay also reads.
    priya.put('shared', 'journalEntry', id, { amount: 1 });
    await priya.sync();
    await fay.sync();
    expect(fay.get(id)?.spaceId).toBe('finance');
    expect(fay.get(id)?.data.amount).toBe(100);
  });
});
