import { describe, expect, it } from 'vitest';
import { mergeCustomer } from '../packages/storage/src/sync/customerMerge';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row } from '../packages/storage/src/sync/tableBridge';
import { combinePayments, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const was = { name: 'Pat Tester', phone: '1', email: 'pat@example.test', stage: 'Lead', customFields: { gate: '1111' }, updatedAt: '1' };
const v = (change: Record<string, unknown>, deleted = false) => ({ deleted, data: { ...was, ...change } });

describe('two people changing one customer', () => {
  it('keeps both when they changed different details, whichever comes first', () => {
    const a = v({ phone: '2', updatedAt: '2' }), b = v({ name: 'Pat T', updatedAt: '3' });
    const both = { ...was, phone: '2', name: 'Pat T', updatedAt: '3' };
    expect(mergeCustomer(was, [a, b])).toEqual(both);
    expect(JSON.stringify(mergeCustomer(was, [a, b]))).toBe(JSON.stringify(mergeCustomer(was, [b, a])));
  });
  it('settles the business’s own fields one by one', () => {
    const merged = mergeCustomer(was, [v({ customFields: { gate: '4821' } }), v({ customFields: { gate: '1111', parking: 'Rear' } })]);
    expect(merged?.customFields).toEqual({ gate: '4821', parking: 'Rear' });
  });
  it('keeps a detail someone cleared', () => {
    const { phone: _, ...cleared } = was;
    expect(mergeCustomer(was, [{ deleted: false, data: cleared }, v({ name: 'Pat T' })])).not.toHaveProperty('phone');
  });
  it('asks when they changed the same detail, unless they agree', () => {
    expect(mergeCustomer(was, [v({ phone: '2' }), v({ phone: '3' })])).toBeNull();
    expect(mergeCustomer(was, [v({ customFields: { gate: '2' } }), v({ customFields: { gate: '3' } })])).toBeNull();
    expect(mergeCustomer(was, [v({ phone: '2' }), v({ phone: '2', name: 'Pat T' })])).toMatchObject({ phone: '2', name: 'Pat T' });
  });
  it('asks when the details only make sense together', () => {
    // Consent was given for the old address, so it can't be carried to a new one.
    expect(mergeCustomer(was, [v({ email: 'new@example.test' }), v({ marketingConsent: 'opted_in' })])).toBeNull();
    expect(mergeCustomer(was, [v({ stage: 'Sales' }), v({ stepsFrom: '2026-12-27' })])).toBeNull();
  });
  it('asks when one was deleted, or it isn’t known what it said before', () => {
    expect(mergeCustomer(was, [v({}, true), v({ phone: '2' })])).toBeNull();
    expect(mergeCustomer(null, [v({ phone: '2' }), v({ name: 'Pat T' })])).toBeNull();
  });
});

function team(users = ['ann', 'bob', 'cat']) {
  const cloud = new MemoryCloud();
  cloud.createSpace('s', 'Sales', Object.fromEntries(users.map((u) => [u, 'write' as const])));
  let t = 1_800_000_000_000;
  return users.map((u) => new SyncEngine(new MemoryLogStore(cloud, u), newSyncState(`${u}-1`, u), () => (t += 1000)));
}
const settle = async (all: SyncEngine[]) => {
  for (let i = 0; i < 4; i++) for (const e of all) await combinePayments(e, 's', await e.sync('s'));
};
const edit = (e: SyncEngine, change: Record<string, unknown>) => e.put('s', 'contact', 'pat', { ...e.get('pat')!.data, ...change });

describe('on real devices', () => {
  it('three people offline, three details: everyone ends with all three, and a later edit is no conflict', async () => {
    const all = team(), [ann, bob, cat] = all;
    ann.put('s', 'contact', 'pat', was);
    await settle(all);
    edit(ann, { phone: '2' }); edit(bob, { name: 'Pat T' }); edit(cat, { customFields: { gate: '4821' } });
    edit(cat, { customFields: { gate: '4822' } }); // twice before syncing
    await settle(all);
    for (const e of all) {
      expect(e.conflicts()).toEqual([]);
      expect(e.get('pat')!.data).toMatchObject({ phone: '2', name: 'Pat T', customFields: { gate: '4822' } });
    }
    edit(bob, { phone: '9' });
    await settle(all);
    for (const e of all) { expect(e.conflicts()).toEqual([]); expect(e.get('pat')!.data.phone).toBe('9'); }
  });
  it('still asks about the same detail, with both answers kept', async () => {
    const all = team(['ann', 'bob']), [ann, bob] = all;
    ann.put('s', 'contact', 'pat', was);
    await settle(all);
    edit(ann, { phone: '2', name: 'Pat T' }); edit(bob, { phone: '3' });
    await settle(all);
    for (const e of all) {
      const r = e.conflicts()[0];
      expect([r.data.phone, ...r.conflicts.map((c) => c.data.phone)].sort()).toEqual(['2', '3']);
    }
  });
  it('works for someone who joins later and replays everything', async () => {
    const all = team(), [ann, bob, cat] = all;
    ann.put('s', 'contact', 'pat', was);
    await settle([ann, bob]);
    edit(ann, { phone: '2' }); edit(bob, { name: 'Pat T' });
    await ann.push(); await bob.push();
    await settle([cat]);
    expect(cat.conflicts()).toEqual([]);
    expect(cat.get('pat')!.data).toMatchObject({ phone: '2', name: 'Pat T' });
    await settle(all);
    for (const e of all) expect(e.conflicts()).toEqual([]);
  });
  it('asks if so many changes were made that the starting point has gone', async () => {
    const all = team(['ann', 'bob']), [ann, bob] = all;
    ann.put('s', 'contact', 'pat', was);
    await settle(all);
    for (let i = 0; i < 40; i++) edit(ann, { phone: String(i) });
    edit(bob, { name: 'Pat T' });
    await settle(all);
    for (const e of all) {
      const r = e.conflicts()[0];
      const said = [r, ...r.conflicts].map((x) => x.data);
      expect(said.some((d) => d.phone === '39') && said.some((d) => d.name === 'Pat T')).toBe(true);
    }
  });
  it('keeps nothing of a deleted customer', async () => {
    const [ann] = team(['ann']);
    ann.put('s', 'contact', 'pat', was);
    edit(ann, { phone: '2' });
    ann.remove('s', 'contact', 'pat');
    expect(ann.before('pat')).toBeNull();
    expect(JSON.stringify((ann as any).state.before)).not.toContain('Pat Tester');
  });
  it('random runs: devices agree, and nobody’s last word on a detail is lost', async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 200; run++) {
      const all = team();
      all[0].put('s', 'contact', 'pat', was);
      await settle(all);
      for (let round = 0; round < 3; round++) {
        // Each person has a detail of their own, so nothing should ever need asking.
        const said = all.map((e, i) => { let x = ''; for (let n = rnd(3); n >= 0; n--) { x = `${run}.${round}.${n}`; edit(e, i === 2 ? { customFields: { gate: x } } : { [['phone', 'name'][i]]: x }); } return x; });
        const order = rnd(2) ? all : [...all].reverse();
        if (rnd(2)) for (const e of order) await e.push();
        await settle(order);
        for (const e of all) {
          expect(e.conflicts()).toEqual([]);
          expect(e.get('pat')!.data).toMatchObject({ phone: said[0], name: said[1], customFields: { gate: said[2] } });
        }
      }
    }
  }, 60_000);
});

// The same thing through the customer table itself, where each computer numbers its customers its own way.
class Customers implements LocalTable {
  rows = new Map<number, Row>();
  constructor(private next: number) {}
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(r: Row) { const id = this.next++; this.rows.set(id, { ...r, id }); return id; }
  async update(k: unknown, c: Row) { const m: Row = { ...this.rows.get(k as number), ...c }; for (const [f, x] of Object.entries(c)) if (x === undefined) delete m[f]; this.rows.set(k as number, m); }
  async remove(k: unknown) { this.rows.delete(k as number); }
}

describe('in the customer table', () => {
  it('both people’s changes land on both computers, and then it settles', async () => {
    const table = SYNCED_TABLES.find((t) => t.table === 'contacts')!;
    const devices = team(['ann', 'bob']).map((engine, i) => ({ engine, local: new Customers(1 + i * 100), meta: { known: {} } as BridgeMeta }));
    const run = async (d: (typeof devices)[number]) => {
      const sent = await recordLocalChanges(d.engine, d.local, table, 's', d.meta);
      await combinePayments(d.engine, 's', await d.engine.sync('s'));
      await applyRemoteChanges(d.engine, d.local, table, 's', d.meta);
      return sent;
    };
    const [a, b] = devices;
    await a.local.add({ name: 'Pat Tester', email: 'pat@example.test', phone: '1', accountNumber: 'BIS-1', stage: 'Lead', customFields: {}, updatedAt: '2026-12-27T10:00:00Z' });
    for (let i = 0; i < 3; i++) for (const d of devices) await run(d);
    const [ka, kb] = devices.map((d) => [...d.local.rows.keys()][0]);
    expect([ka, kb]).toEqual([1, 101]);
    await a.local.update(ka, { customFields: { gate: '4821' }, updatedAt: '2026-12-27T11:00:00Z' });
    await b.local.update(kb, { customFields: { parking: 'Round the back' }, phone: '2', updatedAt: '2026-12-27T11:05:00Z' });
    for (let i = 0; i < 3; i++) for (const d of devices) await run(d);
    for (const d of devices) {
      expect(d.engine.conflicts()).toEqual([]);
      expect([...d.local.rows.values()]).toEqual([expect.objectContaining({ name: 'Pat Tester', phone: '2', customFields: { gate: '4821', parking: 'Round the back' } })]);
    }
    expect([await run(a), await run(b)]).toEqual([0, 0]);
  });
});
