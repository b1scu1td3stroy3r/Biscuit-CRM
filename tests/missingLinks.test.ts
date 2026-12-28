// A record that isn't on this computer hasn't been deleted. The links to it have
// to survive, on every computer, until somebody really does delete it.
import { describe, expect, it } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, buildRefIndex, letGo, recordLocalChanges, resolvePendingRefs, shareMissing, TableSpec } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const TABLES = ['contacts', 'employees', 'jobs', 'approvals', 'workBoards'] as const;
type T = (typeof TABLES)[number];
const spec = Object.fromEntries(TABLES.map((t) => [t, SYNCED_TABLES.find((s) => s.table === t)!])) as Record<T, TableSpec>;
const fake = (first: number) => {
  const rows: any[] = []; let next = first;
  return {
    rows, all: async () => rows.map((r) => ({ ...r })), add: async (r: any) => { rows.push({ ...r, id: r.id ?? next++ }); }, remove: async (k: any) => { rows.splice(rows.findIndex((r) => r.id === k), 1); },
    update: async (k: any, c: any) => { const r = rows.find((x) => x.id === k); for (const f of Object.keys(c)) if (c[f] === undefined) delete r[f]; else r[f] = c[f]; },
  };
};
/** One computer. `first` is where its own numbers start, so no two agree about what a number means. */
function computer(cloud: MemoryCloud, user: string, first: number) {
  const engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(user, user)), t = Object.fromEntries(TABLES.map((k) => [k, fake(first)])) as Record<T, ReturnType<typeof fake>>, meta = { known: {} as Record<string, true> };
  const ix = () => buildRefIndex({ contact: t.contacts.rows, employee: t.employees.rows });
  return {
    engine, t, meta,
    async sync() {
      let sent = 0;
      for (const k of TABLES) sent += await recordLocalChanges(engine, t[k], spec[k], 's', meta, ix());
      await engine.sync('s');
      for (const k of TABLES) sent += await shareMissing(engine, t[k], spec[k], 's', meta, ix());
      await engine.push();
      for (const k of TABLES) if (!this.closed.has(k)) await applyRemoteChanges(engine, t[k], spec[k], 's', meta, ix());
      for (const k of TABLES) await resolvePendingRefs(t[k], spec[k], ix());
      return sent;
    },
    /** Tables this computer can't have any more. */
    closed: new Set<T>(),
    row: (k: T, id: string) => t[k].rows.find((r) => r.id === id),
    says: (type: string, field: string) => (engine.list(type)[0].data as any)[field],
  };
}
const ref = ($ref: string, prefix?: string) => (prefix ? { $ref, prefix } : { $ref });
async function team() {
  const cloud = new MemoryCloud(); cloud.createSpace('s', 's', { ann: 'write', bob: 'write' });
  const ann = computer(cloud, 'ann', 100), bob = computer(cloud, 'bob', 500);
  await ann.t.contacts.add({ name: 'Acme', syncId: 'c-acme' }); await ann.t.contacts.add({ name: 'Birch', syncId: 'c-birch' });
  for (const n of ['Ann', 'Bob', 'Cat']) await ann.t.employees.add({ name: n, email: `${n}@t.test`, syncId: `e-${n}` });
  await ann.t.jobs.add({ id: 'j1', title: 'Boiler', contactId: 100 }); await ann.t.approvals.add({ id: 'a1', title: 'Quote', approverIds: [100, 101, 102] }); await ann.t.workBoards.add({ id: 'w1', name: 'Fitters', scope: 'team:100' });
  const settle = async () => { for (let i = 0; i < 3; i++) { await ann.sync(); await bob.sync(); } };
  await settle();
  /** What Bob's computer stops having. It's not deleted: Ann still has it. */
  const gone = async (k: T, syncId: string) => { bob.closed.add(k); expect(await letGo(bob.t[k], spec[k], bob.meta, (r) => r.syncId === syncId)).toBe(1); };
  return { cloud, ann, bob, settle, gone };
}

describe('a record that isn’t on this computer', () => {
  it('starts with everyone agreeing', async () => {
    const { ann, bob } = await team();
    for (const c of [ann, bob]) { expect(c.says('job', 'contactId')).toEqual(ref('c-acme')); expect(c.says('approval', 'approverIds')).toEqual(['e-Ann', 'e-Bob', 'e-Cat'].map((x) => ref(x))); expect(c.says('workBoard', 'scope')).toEqual(ref('e-Ann', 'team:')); }
    expect(bob.row('workBoards', 'w1').scope).toBe('team:500');
  });
  it('is still linked to, for everyone, and nothing’s sent because it went', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('contacts', 'c-acme'); await gone('employees', 'e-Ann');
    expect(await bob.sync()).toBe(0); await settle();
    expect(ann.engine.list('contact').map((r) => r.id).sort()).toEqual(['c-acme', 'c-birch']); expect(ann.t.contacts.rows).toHaveLength(2); expect(ann.t.employees.rows).toHaveLength(3);
    for (const c of [ann, bob]) { expect(c.says('job', 'contactId')).toEqual(ref('c-acme')); expect(c.says('approval', 'approverIds')).toEqual(['e-Ann', 'e-Bob', 'e-Cat'].map((x) => ref(x))); expect(c.says('workBoard', 'scope')).toEqual(ref('e-Ann', 'team:')); }
    expect(ann.row('jobs', 'j1').contactId).toBe(100); expect(ann.row('approvals', 'a1').approverIds).toEqual([100, 101, 102]);
    expect(bob.row('jobs', 'j1').contactId).toBeNull(); expect(bob.row('approvals', 'a1').approverIds).toEqual([501, 502]);
  });
  it('keeps its links through edits to the record that points at it', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('contacts', 'c-acme'); await gone('employees', 'e-Ann'); await settle();
    await bob.t.jobs.update('j1', { title: 'Boiler, urgent' }); await bob.t.approvals.update('a1', { title: 'Quote 2' }); await bob.t.workBoards.update('w1', { name: 'All fitters' }); await settle();
    expect(ann.row('jobs', 'j1')).toMatchObject({ title: 'Boiler, urgent', contactId: 100 }); expect(ann.row('approvals', 'a1')).toMatchObject({ title: 'Quote 2', approverIds: [100, 101, 102] }); expect(ann.row('workBoards', 'w1')).toMatchObject({ name: 'All fitters', scope: 'team:100' });
  });
  it('an edit made at the same moment it goes is kept, and so is the link', async () => {
    const { ann, bob, settle, gone } = await team();
    await bob.t.jobs.update('j1', { title: 'Changed' }); await gone('contacts', 'c-acme'); await settle();
    expect(ann.row('jobs', 'j1')).toMatchObject({ title: 'Changed', contactId: 100 });
  });
  it('taking it off yourself, just before it goes, still counts', async () => {
    const { ann, bob, settle, gone } = await team();
    await bob.t.jobs.update('j1', { contactId: null }); await bob.t.approvals.update('a1', { approverIds: [502] }); await gone('contacts', 'c-acme'); await gone('employees', 'e-Ann'); await settle();
    expect(ann.row('jobs', 'j1').contactId).toBeNull(); expect(ann.row('approvals', 'a1').approverIds).toEqual([102]);
  });
  it('someone who’s on the list twice goes without being deleted, and private records stay put', async () => {
    const meta = { known: { a: true, b: true } as Record<string, true> }, t = fake(1); await t.add({ syncId: 'a', syncAliases: ['b'] }); await t.add({ syncId: 'c', wage: true }); await t.add({ note: 'never shared' });
    expect(await letGo(t, { ...spec.employees, isPrivate: (r) => !!r.wage }, meta)).toBe(1); expect(meta.known).toEqual({}); expect(t.rows).toHaveLength(2);
  });
  it('taking someone else off a list leaves the one you can’t see', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('employees', 'e-Ann'); await settle(); await bob.t.approvals.update('a1', { approverIds: [502] }); await settle();
    expect(ann.row('approvals', 'a1').approverIds.sort()).toEqual([100, 102]); expect(bob.row('approvals', 'a1').approverIds).toEqual([502]);
  });
  it('a list changed while someone on it isn’t here stays changed when they’re back', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('employees', 'e-Ann'); await settle(); await bob.t.approvals.update('a1', { approverIds: [502] }); await settle(); bob.closed.clear(); await settle();
    const e = bob.t.employees.rows.find((r) => r.syncId === 'e-Ann').id; expect(bob.row('approvals', 'a1').approverIds.sort()).toEqual([e, 502].sort()); expect(ann.row('approvals', 'a1').approverIds.sort()).toEqual([100, 102]);
  });
  it('choosing another one replaces it, and it doesn’t come back', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('contacts', 'c-acme'); await settle(); await bob.t.jobs.update('j1', { contactId: 501 }); await settle();
    expect(ann.row('jobs', 'j1').contactId).toBe(101); expect(bob.row('jobs', 'j1').syncRefs).toBeUndefined();
    await bob.t.jobs.update('j1', { contactId: null }); await settle(); expect(ann.row('jobs', 'j1').contactId).toBeNull();
  });
  it('comes back to the same links if it returns', async () => {
    const { bob, settle, gone } = await team();
    await gone('contacts', 'c-acme'); await gone('employees', 'e-Ann'); await settle(); bob.closed.clear(); await settle();
    const c = bob.t.contacts.rows.find((r) => r.syncId === 'c-acme').id, e = bob.t.employees.rows.find((r) => r.syncId === 'e-Ann').id;
    expect(bob.row('jobs', 'j1')).toMatchObject({ contactId: c }); expect(bob.row('approvals', 'a1').approverIds).toEqual([e, 501, 502]); expect(bob.row('workBoards', 'w1').scope).toBe(`team:${e}`); expect(await bob.sync()).toBe(0);
  });
  it('a colleague’s change to the link still arrives', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('contacts', 'c-acme'); await settle(); await ann.t.jobs.update('j1', { contactId: 101 }); await settle();
    expect(bob.row('jobs', 'j1').contactId).toBe(501); expect(bob.engine.conflicts()).toEqual([]); expect(ann.engine.conflicts()).toEqual([]);
  });
  it('survives a screen saving an old copy over it', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('contacts', 'c-acme'); await settle();
    const { syncId: _a, syncHash: _b, syncVersion: _c, synced: _d, syncRefs: _e, ...shown } = bob.row('jobs', 'j1'); bob.t.jobs.rows.splice(0, 1, { ...shown, title: 'Old copy' }); await settle();
    expect(ann.row('jobs', 'j1')).toMatchObject({ title: 'Old copy', contactId: 100 });
  });
});

describe('a record that really is deleted', () => {
  it('is tidied out of links and lists, everywhere', async () => {
    const { ann, bob, settle } = await team();
    await ann.t.contacts.remove(100); await ann.t.employees.remove(102); await settle();
    for (const c of [ann, bob]) { expect(c.says('job', 'contactId')).toBeNull(); expect(c.says('approval', 'approverIds').filter(Boolean)).toEqual([ref('e-Ann'), ref('e-Bob')]); expect(c.engine.conflicts()).toEqual([]); }
    expect(bob.t.contacts.rows.map((r) => r.name)).toEqual(['Birch']);
  });
  it('a deleted manager’s board never becomes somebody else’s', async () => {
    const { ann, bob, settle } = await team();
    await ann.t.employees.remove(100); await settle(); await ann.t.workBoards.update('w1', { name: 'Fitters 2' }); await settle();
    for (const c of [ann, bob]) expect(c.says('workBoard', 'scope')).toEqual(ref('e-Ann', 'team:'));
    expect(bob.row('workBoards', 'w1')).toMatchObject({ name: 'Fitters 2' }); expect(bob.row('workBoards', 'w1').scope).not.toBe('team:100');
  });
  it('deleted by a colleague while it isn’t here: the link goes too', async () => {
    const { ann, bob, settle, gone } = await team();
    await gone('contacts', 'c-acme'); await settle(); await ann.t.contacts.remove(100); await settle();
    for (const c of [ann, bob]) expect(c.says('job', 'contactId')).toBeNull();
  });
});

describe('whatever people do', () => {
  it('links are what somebody last chose, unless what they point at was deleted', async () => {
    for (let run = 0; run < 150; run++) {
      let r = run * 7919 + 11; const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
      const cloud = new MemoryCloud(); cloud.createSpace('s', 's', { ann: 'write', bob: 'write', cat: 'write' });
      const all = [computer(cloud, 'ann', 100), computer(cloud, 'bob', 500), computer(cloud, 'cat', 900)], [ann, ...others] = all;
      const settle = async () => { for (let i = 0; i < 3; i++) for (const c of all) await c.sync(); };
      for (let i = 0; i < 4; i++) { await ann.t.contacts.add({ name: `C${i}`, syncId: `c${i}` }); await ann.t.employees.add({ name: `E${i}`, email: `e${i}@t.test`, syncId: `e${i}` }); }
      const dead = new Set<string>(), jobs = new Map<string, string | null>(), lists = new Map<string, string[]>();
      const idOf = (c: (typeof all)[0], k: T, s: string) => c.t[k].rows.find((x) => x.syncId === s)?.id;
      await settle();
      for (let step = 0; step < 25; step++) {
        const c = all[rnd(3)], what = rnd(9), pick = (k: T) => c.t[k].rows[rnd(c.t[k].rows.length || 1)], job = [...jobs.keys()][rnd(jobs.size || 1)], list = [...lists.keys()][rnd(lists.size || 1)];
        if (what === 0 && pick('contacts')) { const id = `j${run}-${step}`, to = pick('contacts'); await c.t.jobs.add({ id, title: 't', contactId: to.id }); jobs.set(id, to.syncId); }
        else if (what === 1) { const id = `a${run}-${step}`, to = c.t.employees.rows.filter(() => rnd(2)); await c.t.approvals.add({ id, title: 't', approverIds: to.map((x) => x.id) }); lists.set(id, to.map((x) => x.syncId)); }
        else if (what === 2 && job) await c.t.jobs.update(job, { title: `t${step}` });
        else if (what === 3 && job && pick('contacts')) { const to = pick('contacts'); await c.t.jobs.update(job, { contactId: to.id }); jobs.set(job, to.syncId); }
        else if (what === 4 && list) {
          const row = c.row('approvals', list), to = c.t.employees.rows.filter(() => rnd(2)), unseen = lists.get(list)!.filter((s) => idOf(c, 'employees', s) == null);
          if (JSON.stringify(row.approverIds) !== JSON.stringify(to.map((x) => x.id))) { await c.t.approvals.update(list, { approverIds: to.map((x) => x.id) }); lists.set(list, [...to.map((x) => x.syncId), ...unseen]); }
        }
        else if (what === 5 && c === ann && rnd(2)) { const k = rnd(2) ? 'contacts' : 'employees', gone = ann.t[k].rows[rnd(ann.t[k].rows.length || 1)]; if (gone) { dead.add(gone.syncId); await ann.t[k].remove(gone.id); } }
        else if (what === 6) { const o = others[rnd(2)], k = rnd(2) ? 'contacts' : 'employees'; o.closed.add(k); await letGo(o.t[k], spec[k], o.meta, () => !!rnd(2)); }
        else if (what === 7) others[rnd(2)].closed.clear();
        await settle();
        for (const e of all) {
          expect(e.engine.conflicts(), `run ${run} step ${step}`).toEqual([]);
          for (const [id, to] of jobs) expect((e.engine.list('job').find((x) => x.data.id === id)!.data as any).contactId, `run ${run} step ${step} ${id}`).toEqual(to && !dead.has(to) ? ref(to) : null);
          for (const [id, to] of lists) expect((e.engine.list('approval').find((x) => x.data.id === id)!.data as any).approverIds.filter(Boolean).map((x: any) => x.$ref).sort(), `run ${run} step ${step} ${id}`).toEqual(to.filter((x) => !dead.has(x)).sort());
        }
        expect(ann.engine.list('contact').length + ann.engine.list('employee').length + dead.size).toBe(8);
        for (const e of all) expect(await e.sync(), `run ${run} step ${step}: still sending`).toBe(0);
      }
    }
  }, 60_000);
});
