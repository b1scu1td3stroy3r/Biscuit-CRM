import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row } from '../packages/storage/src/sync/tableBridge';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { cleanBoard, cleanItem, fromTemplate, TEMPLATES } from '../packages/storage/src/workBoards';
import { addItem, deleteItem, deleteWorkBoard, saveWorkBoard } from '../packages/storage/src/workBoardStore';
import { addComment, cleanComment, markSeen, mentioned, removeComment, SEEN_KEY, waitingFor } from '../packages/storage/src/workComments';
import { endField, roadmap, startField } from '../packages/storage/src/roadmap';

const person = (id: number, name: string, p: any = {}): EmployeeProfile => ({ id, name, role: 'IC', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p });
const boss = person(1, 'Mia', { department: 'MD', tier: 'Director' }), sam = person(2, 'Sam'), samS = person(3, 'Sam Smith'), ola = person(4, 'Ola', { department: 'Finance' });
let n = 0;
const nid = () => `f${++n}`;
const fields = () => fromTemplate(TEMPLATES[0], nid);
const get = async (id: number) => (await db.employees.get(id))!;
const all = async () => (await db.workComments.toArray()).map((c) => cleanComment(c)!);

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, sam, samS, ola].map((p) => ({ ...p }))); });

describe('comments', () => {
  it('knows who’s meant', () => {
    const names = (t: string) => mentioned(t, [sam, samS, ola]).map((p) => p.name).sort().join();
    expect([names('@Sam Smith please'), names('@sam, and @Ola.'), names('@Sam Smith and @Sam'), names('@Samuel'), names('hi sam'), names('me@sam.com'), names('@OLA!')]).toEqual(['Sam Smith', 'Ola,Sam', 'Sam,Sam Smith', '', '', '', 'Ola']);
    expect(mentioned('@', [person(9, ' ')])).toEqual([]);
  });
  it('waits for the person until they’ve seen it', async () => {
    const b = await saveWorkBoard(boss, { name: 'B', scope: 'company', fields: fields() }), i = await addItem(boss, b.id, 'Van');
    const c = await addComment(boss, i.id, ' @Sam can you book it? ');
    expect([c.text, c.by.name, c.to!.map((r) => r.name)]).toEqual(['@Sam can you book it?', 'Mia', ['Sam']]);
    const seen = async () => ((await db.settings.get(SEEN_KEY))?.value as string[]) ?? [];
    expect([waitingFor(await get(2), await all(), []).length, waitingFor(await get(3), await all(), []).length, waitingFor(await get(1), await all(), []).length]).toEqual([1, 0, 0]);
    await db.settings.put({ key: SEEN_KEY, value: ['long-gone'], updatedAt: '' });
    await markSeen([c.id], await all());
    expect(await seen()).toEqual([c.id]);
    expect(waitingFor(await get(2), await all(), await seen())).toEqual([]);
  });
  it('only mentions people who can open the board, and only they can comment', async () => {
    const b = await saveWorkBoard(boss, { name: 'Pay', scope: 'Finance', fields: fields() }), i = await addItem(boss, b.id, 'Rises');
    expect((await addComment(boss, i.id, '@Sam @Ola look')).to!.map((r) => r.name)).toEqual(['Ola']);
    await expect(addComment(sam, i.id, 'hello')).rejects.toThrow(/access/);
    await expect(addComment(boss, i.id, '  ')).rejects.toThrow(/something/);
    await expect(addComment(boss, i.id, 'x'.repeat(2001))).rejects.toThrow(/2,000/);
    await expect(addComment(boss, 'gone', 'x')).rejects.toThrow(/no longer/);
  });
  it('can be deleted by whoever wrote it or a manager, and goes with its item or board', async () => {
    const b = await saveWorkBoard(boss, { name: 'B', scope: 'company', fields: fields() }), i = await addItem(boss, b.id, 'Van'), j = await addItem(boss, b.id, 'Car');
    const c = await addComment(sam, i.id, 'Mine');
    await expect(removeComment(ola, c.id)).rejects.toThrow(/wrote it/);
    await removeComment(sam, c.id); await removeComment(sam, c.id);
    await removeComment(boss, (await addComment(sam, i.id, 'Again')).id);
    expect(await db.workComments.count()).toBe(0);
    await addComment(sam, i.id, 'a'); await addComment(sam, j.id, 'b');
    await deleteItem(sam, i.id);
    expect((await all()).map((x) => x.text)).toEqual(['b']);
    await deleteWorkBoard(boss, b.id);
    expect(await db.workComments.count()).toBe(0);
  });
  it('on a personal board stay here until it’s shared', async () => {
    const b = await saveWorkBoard(sam, { name: 'Mine', scope: 'personal:2', fields: fields() }), i = await addItem(sam, b.id, 'X');
    const c = await addComment(sam, i.id, 'Note to self, not @Mia');
    expect([c.personal, c.to]).toEqual([true, undefined]);
    const spec = SYNCED_TABLES.find((s) => s.table === 'workComments')!;
    expect([spec.isPrivate!(c), ENTITY_LABELS[spec.entityType]]).toEqual([true, 'Board comment']);
    await saveWorkBoard(sam, { ...b, scope: 'company' }, b.id);
    expect((await db.workComments.get(c.id))!.personal).toBeUndefined();
  });
  it('odd ones from a colleague’s computer can’t crash a screen', () => {
    const ok = { id: 'c', itemId: 'i', boardId: 'b', text: 'hi', at: '2026-01-01T00:00:00Z' };
    for (const bad of [null, 'x', { ...ok, text: {} }, { ...ok, at: 'later' }, { ...ok, itemId: 4 }]) expect(cleanComment(bad)).toBeNull();
    expect(cleanComment({ ...ok, by: 7, to: [null, { id: 1 }, { id: 'a', name: 'A' }] })).toMatchObject({ by: { name: 'Someone' }, to: [{ id: 'a', name: 'A' }] });
  });
  it('two people commenting while apart both count', async () => {
    const spec = SYNCED_TABLES.find((s) => s.table === 'workComments')!, cloud = new MemoryCloud();
    cloud.createSpace('co', 'Company', { mia: 'write', sam: 'write' });
    const dev = (user: string) => {
      const rows = new Map<string, Row>(), meta: BridgeMeta = { known: {} }, engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user));
      const t: LocalTable = { all: async () => [...rows.values()].map((r) => ({ ...r })), add: async (r) => void rows.set(r.id, r), update: async (k, c) => void rows.set(String(k), { ...rows.get(String(k)), ...c }), remove: async (k) => void rows.delete(String(k)) };
      return { rows, engine, sync: async () => { await recordLocalChanges(engine, t, spec, 'co', meta); await engine.sync('co'); await applyRemoteChanges(engine, t, spec, 'co', meta); } };
    };
    const a = dev('mia'), z = dev('sam');
    a.rows.set('1', { id: '1', itemId: 'i', boardId: 'b', text: 'Mia says' }); z.rows.set('2', { id: '2', itemId: 'i', boardId: 'b', text: 'Sam says' });
    await a.sync(); await z.sync(); await a.sync();
    for (const d of [a, z]) { expect([...d.rows.keys()].sort()).toEqual(['1', '2']); expect(d.engine.conflicts()).toEqual([]); }
  });
});

describe('roadmap', () => {
  const b = cleanBoard({ id: 'b', scope: 'company', name: 'B', fields: [{ id: 's', name: 'Stage', type: 'status', options: [{ id: 'x', label: 'To do', tone: 'blue' }, { id: 'y', label: 'Done', tone: 'green', done: true }] }, { id: 'a', name: 'Starts', type: 'date' }, { id: 'e', name: 'Due', type: 'date', deadline: true }, { id: 'p', name: 'Sprint', type: 'text' }] })!;
  const item = (id: string, values: any) => cleanItem({ id, boardId: 'b', name: id, values, createdAt: id }, b.fields)!;
  const o = { start: 'a', end: 'e' }, today = '2026-06-15';
  const bars = (r: ReturnType<typeof roadmap>) => r.groups.flatMap((g) => g.bars);
  it('finds its own dates', () => {
    expect([startField(b)!.id, endField(b)!.id]).toEqual(['a', 'e']);
    expect(startField({ fields: [{ id: '1', name: 'MOT due', type: 'date', deadline: true }, { id: '2', name: 'Service due', type: 'date' }] })).toBeUndefined();
    for (const id of ['projects', 'construction', 'software']) expect(startField({ fields: fromTemplate(TEMPLATES.find((t) => t.id === id)!, nid) })?.name, id).toBe('Starts');
  });
  it('puts bars and points where they belong', () => {
    const r = roadmap(b, [item('one', { a: '2026-06-01', e: '2026-06-30' }), item('two', { e: '2026-07-01' }), item('three', {}), item('four', { a: '2026-08-10', e: '2026-07-10' })], o, today);
    expect([r.from, r.to, r.months.length, r.undated]).toEqual(['2026-06-01', '2026-09-01', 3, 1]);
    const [x, y, z] = bars(r);
    expect([x.left, x.width]).toEqual([0, (30 / 92) * 100]);
    expect([y.point, y.left]).toEqual([true, (30 / 92) * 100]);
    expect([z.backwards, z.point, z.start]).toEqual([true, true, '2026-07-10']);
    expect(r.today).toBeCloseTo((14 / 92) * 100);
    expect(r.months.reduce((t, m) => t + m.width, 0)).toBeCloseTo(100);
  });
  it('a wild date is left out or cut short, and never squashes the rest', () => {
    const r = roadmap(b, [item('far', { e: '2099-01-01' }), item('old', { e: '2001-01-01' }), item('long', { a: '2010-01-01', e: '2099-01-01' }), item('ok', { e: '2026-06-20' })], o, today);
    expect([r.outside, r.from, r.to]).toEqual([2, '2025-06-01', '2028-06-01']);
    for (const x of bars(r)) { expect(x.left).toBeGreaterThanOrEqual(0); expect(x.left + x.width).toBeLessThanOrEqual(100.001); }
  });
  it('groups by stage in the board’s order, by text ignoring case, and blanks last', () => {
    const list = [item('1', { e: '2026-07-01', s: 'y', p: 'Sprint 2' }), item('2', { e: '2026-06-01', p: 'sprint 1' }), item('3', { e: '2026-08-01', s: 'x', p: 'SPRINT 2' }), item('4', { e: '2026-05-01', s: 'x' })];
    const by = (group: string) => roadmap(b, list, { ...o, group }, today).groups.map((g) => `${g.label}:${g.bars.map((x) => x.item.id).join('')}`);
    expect(by('s')).toEqual(['To do:43', 'Done:1', 'No stage:2']);
    expect(by('p')).toEqual(['sprint 1:2', 'Sprint 2:13', 'No sprint:4']);
    expect(bars(roadmap(b, list, o, today)).map((x) => [x.item.id, x.late, x.done, x.tone])).toEqual([['4', true, false, 'blue'], ['2', true, false, 'grey'], ['1', false, true, 'green'], ['3', false, false, 'blue']]);
  });
  it('nothing with a date is nothing to draw', () => {
    expect(roadmap(b, [], o, today)).toMatchObject({ groups: [], undated: 0, today: null });
    expect(roadmap(b, [item('1', { e: '2026-06-01' })], {}, today).undated).toBe(1);
  });
});
