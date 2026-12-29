import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { boardsAbout, findRow, rowsFor, toStore, withLinks } from '../packages/storage/src/boardLinks';
import { keysOf, linkRows, refToRow } from '../packages/storage/src/boardLinkStore';
import { APPS } from '../packages/storage/src/boardApps';
import { boardChart } from '../packages/storage/src/dashboards';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, buildRefIndex, LocalTable, recordLocalChanges, resolvePendingRefs, Row } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { TeamForm } from '../packages/storage/src/teamForms';
import { loadForms, saveTeamForm, sendForm } from '../packages/storage/src/teamFormStore';
import { addItem, loadWorkBoards, makeApp, refTo, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { cleanBoard, cleanItem, Field, MAX_FIELDS, WorkBoard } from '../packages/storage/src/workBoards';

const mia = { id: 1, name: 'Mia', department: 'MD', tier: 'Director', status: 'Active' } as unknown as EmployeeProfile;
const sam = { id: 2, name: 'Sam', department: 'Sales', tier: 'Staff', status: 'Active' } as unknown as EmployeeProfile;
const f = (id: string, type: Field['type'], more: Partial<Field> = {}): Field => ({ id, name: id, type, ...more });
const base = { id: 'b', name: 'B', scope: 'company', createdAt: '', updatedAt: '', updatedBy: '' };
const TODAY = '2026-03-10';
const raw = async (id: string) => (await db.workBoards.get(id))!;

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...mia }, { ...sam }]); });

describe('how they’re saved', () => {
  const fields = [f('j', 'job'), f('a', 'text'), f('s', 'supplier'), f('k', 'stock'), f('z', 'date')];
  it('beside the ordinary columns, and back in the same order', () => {
    const b = { ...base, fields, checks: { j: { must: true }, a: { once: true } } } as WorkBoard, put = toStore(b);
    expect(put.fields.map((x) => x.id)).toEqual(['a', 'z']);
    expect([put.links, put.checks]).toEqual([[{ id: 'j', name: 'j', type: 'job', check: { must: true } }, { id: 's', name: 's', type: 'supplier', after: 'a' }, { id: 'k', name: 'k', type: 'stock', after: 's' }], { a: { once: true } }]);
    expect(cleanBoard(put)).toEqual({ ...cleanBoard(b) });
    expect(cleanBoard(put)!.fields.map((x) => x.id)).toEqual(['j', 'a', 's', 'k', 'z']);
    expect(JSON.stringify(toStore(cleanBoard(put)!))).toBe(JSON.stringify(toStore(cleanBoard(toStore(cleanBoard(put)!))!)));
  });
  it('a worked-out column that’s been handed back isn’t saved as one of either', () => {
    const put = toStore({ ...base, fields: [f('a', 'number'), f('x', 'number', { calc: { id: 'x', name: 'x', kind: 'two', op: 'add', a: 'a', b: 'a' } }), f('j', 'job')] } as WorkBoard);
    expect([put.fields.map((x) => x.id), put.links]).toEqual([['a'], [{ id: 'j', name: 'j', type: 'job', after: 'a' }]]);
  });
  it('an older version that changes the columns doesn’t lose them, or what they insist on', () => {
    // What it does: keeps the board, with only the columns and rules it knows.
    const put = toStore({ ...base, fields, checks: { j: { must: true } } } as WorkBoard);
    const older = { ...put, fields: [f('new', 'number'), put.fields[1]], checks: undefined };
    const b = cleanBoard(older)!;
    expect(b.fields.map((x) => x.id)).toEqual(['j', 'new', 'z', 's', 'k']); // the one they followed has gone, so they're last
    expect(b.checks).toEqual({ j: { must: true } });
  });
  it('what arrives is checked, and a kind from a newer version is kept', async () => {
    const junk = [null, 5, { id: '__proto__', type: 'job' }, { id: 'a', type: 'job' }, { id: 'x', type: 5 }, { id: 'ok', type: 'job', name: { a: 1 }, after: 9 }, { id: 'ok', type: 'stock' }, { id: 'pic', type: 'photo', name: 'Photo', big: true }];
    const r = withLinks([f('a', 'text')], junk, MAX_FIELDS);
    expect([r.fields, r.left]).toEqual([[f('a', 'text'), { id: 'ok', name: 'Untitled', type: 'job' }], [junk.at(-1)]]);
    expect(withLinks([], 'x', 30).fields).toEqual([]);
    expect(withLinks(Array.from({ length: MAX_FIELDS }, (_, i) => f(`c${i}`, 'text')), [{ id: 'j', type: 'job', name: 'J' }], MAX_FIELDS).fields.length).toBe(MAX_FIELDS);
    await db.workBoards.put({ ...base, fields: [], links: [junk.at(-1)] } as any);
    await saveWorkBoard(mia, { name: 'B2', scope: 'company', fields: [f('s', 'supplier')] }, 'b');
    expect((await raw('b')).links).toEqual([{ id: 's', name: 's', type: 'supplier' }, junk.at(-1)]);
  });
  it('through the real saves, and a chart can be split by one', async () => {
    const b = await saveWorkBoard(mia, { name: 'B', scope: 'company', fields, checks: { s: { must: true } } });
    expect([(await raw(b.id)).fields.length, (await raw(b.id)).links!.length, b.fields.length]).toEqual([2, 3, 5]);
    const i = await addItem(mia, b.id, 'Late again', { s: { id: 'v1', name: 'Acme' } });
    await setItem(mia, i.id, { field: 'j', value: { id: 'j1', name: 'JOB-1 Boiler' } });
    await expect(setItem(mia, i.id, { field: 's', value: '' })).rejects.toThrow(/filled in/);
    await saveWorkBoard(mia, { name: 'Renamed', scope: 'company', fields: b.fields }, b.id);
    const [seen] = await loadWorkBoards(mia);
    expect(seen.items[0].values).toEqual({ s: { id: 'v1', name: 'Acme' }, j: { id: 'j1', name: 'JOB-1 Boiler' } });
    expect((boardChart({ boardId: b.id, by: 's' }, [seen])!.shown as any).rows.map((r: any) => [r.label, r.value])).toEqual([['Acme', 1]]);
    expect(cleanItem({ id: 'x', values: { j: 'text', s: { id: 5 } } }, b.fields)!.values).toEqual({});
  });
  it('ready-made apps with one are saved the same way', async () => {
    const { boards } = await makeApp(mia, APPS.find((a) => a.id === 'suppliers')!, 'company'), put = await raw(boards[0].id);
    expect([put.fields.some((x) => x.type === 'supplier'), put.links!.length, cleanBoard(put)!.fields.map((x) => x.name)]).toEqual([false, 1, boards[0].fields.map((x) => x.name)]);
  });
});

describe('what there is to choose from', () => {
  it('names jobs, suppliers and stock so no two look the same', () => {
    const jobs = rowsFor('job', [{ id: 'a', number: 'JOB-2', title: 'Boiler', customerName: 'Cafe', status: 'booked', date: TODAY }, { id: 'b', number: 'JOB-10', title: 'Tap', status: 'done', finishedOn: '2024-01-01' }, { id: 'c', number: 'JOB-3', title: 'Sink', status: 'done', finishedOn: '2026-01-01' }, { id: 'd', number: 'JOB-1', title: 'X', status: 'cancelled' }, null], TODAY);
    expect(jobs.map((r) => [r.label, !!r.old])).toEqual([['JOB-10 Tap', true], ['JOB-3 Sink', false], ['JOB-2 Boiler, Cafe', false], ['JOB-1 X', true]]);
    expect(rowsFor('supplier', [{ id: '1', name: 'Acme' }, { id: '2', name: 'acme' }, { id: '3', name: 'Gone', isDeleted: true }, { id: '4', name: 'Old', status: 'Dormant' }], TODAY).map((r) => [r.label, !!r.old])).toEqual([['Acme', false], ['acme [2]', false], ['Old', true]]);
    // The same one is always [2], whichever way they were read.
    const twins = [{ id: 'q', name: 'Acme' }, { id: 'p', name: 'Acme' }], order = (l: any[]) => rowsFor('supplier', l, TODAY).map((r) => `${r.id} ${r.label}`);
    expect([order(twins), order([...twins].reverse())]).toEqual([['p Acme', 'q Acme [2]'], ['p Acme', 'q Acme [2]']]);
    const [bolt] = rowsFor('stock', [{ id: 7, name: 'Bolt', sku: 'B-1', syncId: 's7', syncAliases: ['old7', 5] }], TODAY);
    expect([bolt.label, bolt.key, findRow([bolt], { id: 'old7' })?.id, findRow([bolt], { id: 'nope' })]).toEqual(['Bolt (B-1)', 's7', 7, undefined]);
  });
  it('only reads the kinds a board uses', async () => {
    await db.table('jobs').add({ id: 'j', number: 'JOB-1', title: 'T', status: 'booked', date: TODAY }); await db.table('procurementVendors').add({ id: 'v', name: 'Acme' });
    const r = await linkRows([{ fields: [f('s', 'supplier')] }]);
    expect([r.job.length, r.supplier.length, r.stock.length]).toEqual([0, 1, 0]);
  });
  it('gives stock an ID every computer shares, once', async () => {
    const id = await db.inventory.add({ sku: 'B-1', name: 'Bolt' } as any), row = rowsFor('stock', await db.inventory.toArray(), TODAY)[0];
    expect(row.key).toBe(`local:${id}`);
    const a = await refToRow('stock', row), b = await refToRow('stock', row);
    expect([a, a.id.startsWith('local:'), (await db.inventory.get(id) as any).syncId]).toEqual([b, false, a.id]);
    await db.inventory.clear(); await expect(refToRow('stock', row)).rejects.toThrow(/no longer/);
    expect(await refToRow('job', { key: 'j1', also: [], id: 'j1', name: 'JOB-1', label: '' })).toEqual({ id: 'j1', name: 'JOB-1' });
  });
});

describe('from the record’s side', () => {
  it('finds what points at it, by any ID it’s had, on boards this person can open', async () => {
    const id = await db.contacts.add({ name: 'Pat', company: 'Cafe', syncAliases: ['was-pat'] } as any);
    const open = await saveWorkBoard(mia, { name: 'Cases', scope: 'company', fields: [f('c', 'customer'), f('c2', 'customer')] }), hr = await saveWorkBoard(mia, { name: 'HR', scope: 'HR', fields: [f('c', 'customer')] });
    await saveWorkBoard(mia, { name: 'No customers', scope: 'company', fields: [f('t', 'text')] });
    const pat = await refTo('customer', id);
    await addItem(mia, open.id, 'One', { c: pat, c2: pat }); await addItem(mia, open.id, 'Old', { c2: { id: 'was-pat', name: 'Pat' } }); await addItem(mia, open.id, 'Other', { c: { id: 'x', name: 'X' } }); await addItem(mia, hr.id, 'Private', { c: pat });
    const k = (await keysOf('customer', id))!;
    expect([k.name, k.keys]).toEqual(['Cafe', [pat.id, 'was-pat']]);
    const see = async (me: EmployeeProfile) => boardsAbout('customer', k.keys, await loadWorkBoards(me)).map((a) => [a.board.name, a.items.map((i) => i.name).sort()]);
    expect([await see(mia), await see(sam)]).toEqual([[['Cases', ['Old', 'One']], ['HR', ['Private']]], [['Cases', ['Old', 'One']]]]);
  });
  it('one that’s never been pointed at finds nothing, not everything', async () => {
    const id = await db.contacts.add({ name: 'New' } as any), stock = await db.inventory.add({ sku: 'x', name: 'X' } as any);
    const b = await saveWorkBoard(mia, { name: 'Cases', scope: 'company', fields: [f('c', 'customer'), f('k', 'stock')] });
    await addItem(mia, b.id, 'Blank');
    expect([(await keysOf('customer', id))!.keys, (await keysOf('stock', stock))!.keys, await keysOf('job', 'gone')]).toEqual([[], [], null]);
    expect(boardsAbout('customer', [], await loadWorkBoards(mia))[0].items).toEqual([]);
  });
});

describe('on a form', () => {
  it('offers the names, and what’s chosen lands on the board', async () => {
    await db.table('procurementVendors').bulkAdd([{ id: 'v', name: 'Acme' }, { id: 'w', name: 'Old', status: 'Dormant' }]);
    const b = await saveWorkBoard(mia, { name: 'Problems', scope: 'company', fields: [f('s', 'supplier')] });
    await saveTeamForm(mia, { id: 'fm', boardId: b.id, name: 'Report', scope: 'company', questions: [{ field: 's', must: true }], steps: [], createdAt: '', updatedAt: '', updatedBy: '' } as unknown as TeamForm);
    expect((await loadForms(sam)).forms[0].lists).toEqual({ s: [{ id: 'v', name: 'Acme' }] });
    await expect(sendForm(sam, { id: 'i1', formId: 'fm', answers: { s: 'Acme' } })).rejects.toThrow(/s:/);
    const i = await sendForm(sam, { id: 'i1', formId: 'fm', answers: { s: { id: 'v', name: 'Acme' } } });
    expect(i.values).toEqual({ s: { id: 'v', name: 'Acme' } });
  });
});

class Table implements LocalTable {
  rows = new Map<string, Row>();
  constructor(private next: number) {}
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(row: Row) { const id = row.id ?? this.next++; this.rows.set(String(id), { ...row, id }); return id; }
  async update(key: unknown, c: Row) { this.rows.set(String(key), { ...this.rows.get(String(key)), ...c }); }
  async remove(key: unknown) { this.rows.delete(String(key)); }
}
it('stock means the same thing on both computers, whatever its number there', async () => {
  const specs = ['inventory', 'workBoards', 'workItems'].map((t) => SYNCED_TABLES.find((s) => s.table === t)!), cloud = new MemoryCloud();
  cloud.createSpace('co', 'Company', { mia: 'write', sam: 'write' });
  const device = (user: string, start: number) => {
    const t = Object.fromEntries(specs.map((s) => [s.table, new Table(start)])), metas = Object.fromEntries(specs.map((s) => [s.table, { known: {} } as BridgeMeta]));
    const engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user)), ix = async () => buildRefIndex({});
    return { t, sync: async () => { for (const s of specs) await recordLocalChanges(engine, t[s.table], s, 'co', metas[s.table], await ix()); await engine.sync('co'); for (const s of specs) await applyRemoteChanges(engine, t[s.table], s, 'co', metas[s.table], await ix()); for (const s of specs) await resolvePendingRefs(t[s.table], s, await ix()); } };
  };
  const one = device('mia', 1), two = device('sam', 50);
  await one.t.inventory.add({ sku: 'B-1', name: 'Bolt', syncId: 'shared-bolt' });
  await one.t.workBoards.add(toStore({ ...base, fields: [f('k', 'stock'), f('a', 'text')] } as WorkBoard) as any);
  await one.t.workItems.add({ id: 'i', boardId: 'b', name: 'Bent', values: { k: { id: 'shared-bolt', name: 'Bolt' } } });
  await one.sync(); await two.sync(); await two.sync();
  const b = cleanBoard((await two.t.workBoards.all())[0])!, i = cleanItem((await two.t.workItems.all())[0], b.fields)!, rows = rowsFor('stock', await two.t.inventory.all(), TODAY);
  expect([b.fields.map((x) => x.id), findRow(rows, i.values.k as any)?.id]).toEqual([['k', 'a'], 50]);
});
