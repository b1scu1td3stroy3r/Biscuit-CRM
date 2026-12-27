import { describe, expect, it } from 'vitest';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { asSignedIn, samePersonByName } from '../packages/storage/src/selfProfile';
import { newRecordId } from '../packages/storage/src/contract/ids';
import {
  applyRemoteChanges, BridgeMeta, buildRefIndex, incomingData, LocalTable, outgoingData, recordLocalChanges, resolvePendingRefs, Row, TableSpec,
} from '../packages/storage/src/sync/tableBridge';

// Two devices whose local numbers deliberately differ: Tom's copy of every
// table starts counting at 100, so "employee 1" on Priya's laptop is never
// "employee 1" on Tom's.

class Table implements LocalTable {
  rows = new Map<string, Row>();
  constructor(private auto: boolean, private next = 1) {}
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(row: Row) {
    const id = this.auto ? this.next++ : row.id;
    this.rows.set(String(id), { ...row, id });
    return id;
  }
  async update(key: unknown, changes: Row) {
    const r = this.rows.get(String(key));
    if (!r) return;
    const m: Row = { ...r, ...changes };
    for (const [k, v] of Object.entries(changes)) if (v === undefined) delete m[k];
    this.rows.set(String(key), m);
  }
  async remove(key: unknown) { this.rows.delete(String(key)); }
  byName(name: string) { return [...this.rows.values()].find((r) => r.name === name || r.title === name); }
}

const CONTACT: TableSpec = { entityType: 'contact', table: 'contacts', key: 'auto' };
const EMPLOYEE: TableSpec = { entityType: 'employee', table: 'employees', key: 'auto', matchBy: 'email', matchAlso: samePersonByName, automatic: asSignedIn, refs: { primaryManagerId: { entityType: 'employee' }, matrixManagerIds: { entityType: 'employee', many: true } } };
const QUOTE: TableSpec = { entityType: 'quote', table: 'quotes', key: 'text', refs: { contactId: { entityType: 'contact' }, createdById: { entityType: 'employee' } } };
const APPROVAL: TableSpec = { entityType: 'approval', table: 'approvals', key: 'text', refs: { requestedById: { entityType: 'employee' }, approverIds: { entityType: 'employee', many: true } } };
const ONE: TableSpec = { entityType: 'oneToOne', table: 'oneToOnes', key: 'text', refs: { employeeId: { entityType: 'employee' }, managerId: { entityType: 'employee' } } };
const BOARD: TableSpec = { entityType: 'board', table: 'boards', key: 'text', refs: { scope: { entityType: 'employee', prefix: 'team:' } } };
const SPECS = [CONTACT, EMPLOYEE, QUOTE, APPROVAL, ONE, BOARD];

function setup() {
  const cloud = new MemoryCloud();
  cloud.createSpace('co', 'Company', { priya: 'write', tom: 'write' });
  const clock = { t: 1_700_000_000_000 };
  const dev = (user: string, start: number) => ({
    engine: new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user), () => (clock.t += 1000)),
    tables: { contacts: new Table(true, start), employees: new Table(true, start), quotes: new Table(false), approvals: new Table(false), oneToOnes: new Table(false), boards: new Table(false) } as Record<string, Table>,
    meta: { known: {} } as BridgeMeta,
  });
  return { priya: dev('priya', 1), tom: dev('tom', 100) };
}

type Dev = ReturnType<typeof setup>['priya'];

async function index(d: Dev) {
  return buildRefIndex({ contact: await d.tables.contacts.all(), employee: await d.tables.employees.all() });
}

/** What team sync does: sync IDs first, record, sync, apply (refreshing the index), then fill in late references. */
async function cycle(d: Dev) {
  for (const t of [d.tables.contacts, d.tables.employees]) for (const r of await t.all()) if (!r.syncId) await t.update(r.id, { syncId: newRecordId() });
  let ix = await index(d);
  for (const s of SPECS) await recordLocalChanges(d.engine, d.tables[s.table], s, 'co', d.meta, ix);
  await d.engine.sync('co');
  for (const s of SPECS) {
    await applyRemoteChanges(d.engine, d.tables[s.table], s, 'co', d.meta, ix);
    if (s.key === 'auto') ix = await index(d);
  }
  for (const s of SPECS) await resolvePendingRefs(d.tables[s.table], s, ix);
}

describe('stable references through team sync', () => {
  it('a quote, its approval, a 1:1 and a team board keep pointing at the right people on another device', async () => {
    const { priya, tom } = setup();
    const P = priya.tables;
    await P.contacts.add({ name: 'Harlow Bakery', stage: 'Lead' });
    // The report (Sam) is added before her manager (Tia), so on the other device Sam arrives first.
    const sam = await P.employees.add({ name: 'Sam', tier: 'Staff' });
    const tia = await P.employees.add({ name: 'Tia', tier: 'Team Leader' });
    const mo = await P.employees.add({ name: 'Mo', tier: 'Manager' });
    await P.employees.update(sam, { primaryManagerId: tia, matrixManagerIds: [mo] });
    await P.quotes.add({ id: 'q1', title: 'Q-0001', contactId: 1, createdById: sam });
    await P.approvals.add({ id: 'a1', ref: 'q1', requestedById: sam, approverIds: [tia, mo], status: 'pending' });
    await P.oneToOnes.add({ id: 'o1', employeeId: sam, managerId: tia, notes: 'Good month' });
    await P.boards.add({ id: 'b1', name: 'Tia’s team', scope: `team:${tia}` });
    await P.boards.add({ id: 'b2', name: 'Everyone', scope: 'company' });

    await cycle(priya);
    await cycle(tom);

    const T = tom.tables;
    const tSam = T.employees.byName('Sam')!, tTia = T.employees.byName('Tia')!, tMo = T.employees.byName('Mo')!;
    expect(tSam.id).toBeGreaterThanOrEqual(100); // Tom's own numbers, not Priya's
    expect(tSam.primaryManagerId).toBe(tTia.id);
    expect(tSam.matrixManagerIds).toEqual([tMo.id]);
    expect(tSam.syncRefs).toBeUndefined(); // the late manager was filled in
    expect(T.quotes.byName('Q-0001')).toMatchObject({ contactId: T.contacts.byName('Harlow Bakery')!.id, createdById: tSam.id });
    expect(T.approvals.rows.get('a1')).toMatchObject({ requestedById: tSam.id, approverIds: [tTia.id, tMo.id] });
    expect(T.oneToOnes.rows.get('o1')).toMatchObject({ employeeId: tSam.id, managerId: tTia.id });
    expect(T.boards.rows.get('b1')!.scope).toBe(`team:${tTia.id}`);
    expect(T.boards.rows.get('b2')!.scope).toBe('company');
    // Filling in Sam's manager changed nothing that's shared, so another run sends nothing.
    const versions = () => tom.engine.list('employee').map((r) => r.version).join();
    const before = versions();
    await cycle(tom);
    expect(versions()).toBe(before);
  });

  it('a change made on the other device comes back pointing at the right person, and nothing is re-sent for no reason', async () => {
    const { priya, tom } = setup();
    const sam = await priya.tables.employees.add({ name: 'Sam' });
    const tia = await priya.tables.employees.add({ name: 'Tia' });
    await priya.tables.approvals.add({ id: 'a1', requestedById: sam, approverIds: [tia], status: 'pending' });
    await cycle(priya);
    await cycle(tom);
    // Tom approves on his laptop.
    await tom.tables.approvals.update('a1', { status: 'approved', decidedBy: 'Tia' });
    await cycle(tom);
    await cycle(priya);
    expect(priya.tables.approvals.rows.get('a1')).toMatchObject({ status: 'approved', requestedById: sam, approverIds: [tia] });
    // A quiet run sends nothing.
    const before = priya.engine.list('approval')[0].version;
    await cycle(priya);
    expect(priya.engine.list('approval')[0].version).toBe(before);
  });

  it('the same person added on both laptops ends up once on each, and nobody’s profile is deleted', async () => {
    const { priya, tom } = setup();
    // Each laptop made a profile for whoever signed in, and Priya also put Tom on her roster.
    await priya.tables.employees.add({ name: 'Priya', email: 'priya@co.example.test', updatedAt: '2026-12-01' });
    const tomOnPriyas = await priya.tables.employees.add({ name: 'Tom', email: 'Tom@co.example.test', updatedAt: '2026-12-01' });
    const tomSelf = await tom.tables.employees.add({ name: 'Tom W', email: 'tom@co.example.test', phoneExtension: '204', updatedAt: '2026-12-20' });
    await priya.tables.oneToOnes.add({ id: 'o1', employeeId: tomOnPriyas, managerId: 1, notes: 'Welcome' });
    for (let i = 0; i < 3; i++) { await cycle(priya); await cycle(tom); }
    const toms = (d: Dev) => [...d.tables.employees.rows.values()].filter((r) => /tom/i.test(r.email));
    expect(toms(priya)).toHaveLength(1);
    expect(toms(tom)).toHaveLength(1);
    expect(toms(tom)[0].id).toBe(tomSelf); // Tom keeps his own row
    // Tom's newer details reached Priya's copy.
    expect(toms(priya)[0]).toMatchObject({ name: 'Tom W', phoneExtension: '204' });
    // Priya's 1:1 with Tom lands on Tom's own row on his laptop.
    expect(tom.tables.oneToOnes.rows.get('o1')!.employeeId).toBe(tomSelf);
    // Neither of the two shared records for Tom was deleted.
    expect(priya.engine.list('employee', { includeDeleted: true }).filter((r) => r.deleted)).toHaveLength(0);
    // Settled: more runs send nothing new.
    const v = () => [...priya.engine.list('employee'), ...tom.engine.list('employee')].map((r) => r.version).sort().join();
    const settled = v();
    await cycle(priya); await cycle(tom); await cycle(priya);
    expect(v()).toBe(settled);
  });

  it('two undated entries for one person settle on the last change, manager included', async () => {
    const { priya, tom } = setup();
    const boss = await priya.tables.employees.add({ name: 'Priya', email: 'priya@co.example.test', role: 'Managing Director', department: 'MD' });
    const sam = { name: 'Sam', email: 'sam@co.example.test', department: 'Sales' };
    const onPriyas = await priya.tables.employees.add({ ...sam, role: 'Account Executive', tier: 'Staff', primaryManagerId: boss });
    const self = await tom.tables.employees.add({ ...sam, role: 'Sales team', tier: 'Staff' });
    const both = () => [priya.tables.employees.rows.get(String(onPriyas))!, tom.tables.employees.rows.get(String(self))!];
    for (let i = 0; i < 6; i++) {
      await cycle(tom); await cycle(priya);
      if (i > 1) for (const r of both()) expect(r).toMatchObject({ role: 'Account Executive', primaryManagerId: expect.any(Number) });
    }
    await tom.tables.employees.update(self, { phone: '01632 960123' });
    for (let i = 0; i < 4; i++) { await cycle(tom); await cycle(priya); }
    for (const r of both()) expect(r).toMatchObject({ phone: '01632 960123', role: 'Account Executive' });
  });

  describe('someone who signs in with only a name', () => {
    const director = { name: 'Rajan Mistry', role: 'Finance Director', department: 'Finance', tier: 'Director' };
    const signedIn = { name: 'rajan mistry ', role: 'Finance team', department: 'Finance', tier: 'Staff', email: '' };
    const all = (d: Dev, name = /rajan/i) => [...d.tables.employees.rows.values()].filter((r) => name.test(r.name));
    it.each([['with emails', 'rajan@co.example.test'], ['without emails', '']])('takes over the entry their business made, on a roster %s', async (_, email) => {
      const { priya, tom } = setup();
      const boss = await priya.tables.employees.add({ name: 'Priya', email: 'priya@co.example.test', role: 'Managing Director', department: 'MD', tier: 'Director' });
      const theirs = await priya.tables.employees.add({ ...director, email, primaryManagerId: boss });
      const self = await tom.tables.employees.add(signedIn);
      await priya.tables.approvals.add({ id: 'claim', status: 'pending', requestedById: boss, approverIds: [theirs] });
      for (let i = 0; i < 4; i++) { await cycle(tom); await cycle(priya); }
      expect(all(tom)).toHaveLength(1);
      expect(all(priya)).toHaveLength(1);
      // He's still the director on both, and the claim is his to decide.
      expect(all(tom)[0]).toMatchObject({ id: self, ...director });
      expect(all(priya)[0]).toMatchObject({ id: theirs, ...director });
      expect(tom.tables.approvals.rows.get('claim')!.approverIds).toEqual([self]);
      expect(priya.engine.list('employee', { includeDeleted: true }).filter((r) => r.deleted)).toHaveLength(0);
      const v = () => [...priya.engine.list('employee'), ...tom.engine.list('employee')].map((r) => r.version).sort().join();
      const settled = v();
      await cycle(priya); await cycle(tom); await cycle(priya);
      expect(v()).toBe(settled);
    });
    it('isn’t guessed at when two people have that name', async () => {
      const { priya, tom } = setup();
      await priya.tables.employees.add({ ...director, email: 'rajan@co.example.test' });
      await priya.tables.employees.add({ ...director, role: 'Fitter', department: 'Operations', tier: 'Staff', email: 'rajan2@co.example.test' });
      await cycle(priya); await tom.tables.employees.add(signedIn);
      for (let i = 0; i < 3; i++) { await cycle(tom); await cycle(priya); }
      expect(all(priya).filter((r) => r.email)).toHaveLength(2);
      expect(all(priya).find((r) => r.tier === 'Director')).toMatchObject(director);
    });
    it('is never a match for two people who both have emails', () => {
      expect(samePersonByName({ ...director, email: 'a@x.test' } as any, { ...director, email: 'b@x.test' } as any)).toBeNull();
      expect(samePersonByName({ ...signedIn } as any, { ...director, name: 'Rajan Mistri' } as any)).toBeNull();
    });
  });

  it('shares references as sync IDs, never as a device’s own numbers', () => {
    const ix = buildRefIndex({ employee: [{ id: 7, syncId: 'E-SAM' }, { id: 9, syncId: 'E-TIA' }] });
    const out = outgoingData(BOARD, { id: 'b', scope: 'team:9', name: 'x' }, ix);
    expect(out.scope).toEqual({ $ref: 'E-TIA', prefix: 'team:' });
    const one = outgoingData(ONE, { id: 'o', employeeId: 7, managerId: 9 }, ix);
    expect(JSON.stringify(one)).not.toMatch(/"employeeId":7|"managerId":9/);
    // An unknown target on arrival is held, not dropped, and passed on unchanged.
    const back = incomingData(ONE, { id: 'o', employeeId: { $ref: 'E-NEW' }, managerId: { $ref: 'E-TIA' } }, ix);
    expect(back.row).toMatchObject({ employeeId: null, managerId: 9 });
    expect(back.pending).toEqual({ employeeId: { $ref: 'E-NEW' } });
    expect(outgoingData(ONE, { ...back.row, syncRefs: back.pending }, ix)).toMatchObject({ employeeId: { $ref: 'E-NEW' }, managerId: { $ref: 'E-TIA' } });
  });
});
