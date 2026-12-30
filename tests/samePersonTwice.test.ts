// The same person was added on two computers before either shared anything, so they have two
// sync IDs. Found on two Microsoft accounts on 30 December 2026: each computer kept
// re-sending every record that named them, for ever, and a deletion could clash with it.
import { describe, expect, it } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, buildRefIndex, recordLocalChanges, resolvePendingRefs, shareMissing, TableSpec } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const TABLES = ['employees', 'jobs', 'approvals', 'workBoards'] as const;
type T = (typeof TABLES)[number];
const spec = Object.fromEntries(TABLES.map((t) => [t, SYNCED_TABLES.find((s) => s.table === t)!])) as Record<T, TableSpec>;
const fake = (first: number) => {
  const rows: any[] = []; let next = first;
  return {
    rows, all: async () => rows.map((r) => ({ ...r })), add: async (r: any) => { const id = r.id ?? next++; rows.push({ ...r, id }); return id; }, remove: async (k: any) => { rows.splice(rows.findIndex((r) => r.id === k), 1); },
    update: async (k: any, c: any) => { const r = rows.find((x) => x.id === k); for (const f of Object.keys(c)) if (c[f] === undefined) delete r[f]; else r[f] = c[f]; },
  };
};
function computer(cloud: MemoryCloud, user: string, first: number) {
  const engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(user, user)), t = Object.fromEntries(TABLES.map((k) => [k, fake(first)])) as Record<T, ReturnType<typeof fake>>, meta = { known: {} };
  const ix = () => buildRefIndex({ employee: t.employees.rows });
  return {
    engine, t,
    async sync() {
      let sent = 0;
      for (const k of TABLES) sent += await recordLocalChanges(engine, t[k], spec[k], 's', meta, ix());
      await engine.sync('s');
      for (const k of TABLES) sent += await shareMissing(engine, t[k], spec[k], 's', meta, ix());
      await engine.push();
      for (const k of TABLES) await applyRemoteChanges(engine, t[k], spec[k], 's', meta, ix());
      for (const k of TABLES) await resolvePendingRefs(t[k], spec[k], ix());
      return sent;
    },
  };
}

/** The MD is on both computers already. `order` is which of the two IDs comes first in the alphabet. */
async function team(order: 'ann first' | 'bob first') {
  const cloud = new MemoryCloud(); cloud.createSpace('s', 's', { ann: 'write', bob: 'write', cat: 'write' });
  const ann = computer(cloud, 'ann', 100), bob = computer(cloud, 'bob', 500), [a, b] = order === 'ann first' ? ['e-1', 'e-2'] : ['e-2', 'e-1'];
  await ann.t.employees.add({ name: 'Mo', email: 'mo@t.test', syncId: a });
  await bob.t.employees.add({ name: 'Mo', email: 'mo@t.test', syncId: b });
  await ann.t.approvals.add({ id: 'a1', title: 'From Ann', approverIds: [100] }); await ann.t.workBoards.add({ id: 'w1', name: 'Ann’s', scope: 'team:100' });
  await bob.t.approvals.add({ id: 'a2', title: 'From Bob', approverIds: [500] }); await bob.t.workBoards.add({ id: 'w2', name: 'Bob’s', scope: 'team:500' });
  for (let i = 0; i < 4; i++) { await ann.sync(); await bob.sync(); }
  return { cloud, ann, bob };
}

describe.each(['ann first', 'bob first'] as const)('somebody added on two computers before sharing (%s)', (order) => {
  it('settles: nothing is sent when nobody has changed anything', async () => {
    const { ann, bob } = await team(order);
    for (let i = 0; i < 3; i++) { expect(await ann.sync()).toBe(0); expect(await bob.sync()).toBe(0); }
    for (const [c, mo] of [[ann, 100], [bob, 500]] as const) {
      expect(c.t.employees.rows).toHaveLength(1);
      expect(c.t.approvals.rows.map((r) => r.approverIds)).toEqual([[mo], [mo]]);
      expect(c.t.workBoards.rows.map((r) => r.scope)).toEqual([`team:${mo}`, `team:${mo}`]);
      expect(c.engine.conflicts()).toEqual([]);
    }
  });
  it('deletes a record that names them without a clash', async () => {
    const { ann, bob } = await team(order);
    await bob.t.approvals.remove('a1');
    for (let i = 0; i < 2; i++) { await ann.sync(); await bob.sync(); }
    for (const c of [ann, bob]) { expect(c.engine.conflicts()).toEqual([]); expect(c.t.approvals.rows.map((r) => r.id)).toEqual(['a2']); }
  });
  it('gives somebody who joins later one of them, with the links right', async () => {
    const { cloud, ann, bob } = await team(order);
    const cat = computer(cloud, 'cat', 900);
    await cat.sync(); await cat.sync();
    expect(cat.t.employees.rows).toHaveLength(1);
    expect(cat.t.approvals.rows.map((r) => r.approverIds)).toEqual([[900], [900]]);
    for (const c of [cat, ann, bob, cat]) expect(await c.sync()).toBe(0);
  });
});
