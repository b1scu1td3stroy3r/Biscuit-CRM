import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { APPS } from '../packages/storage/src/boardApps';
import { appOf, boardsIn, cleanApp, MAX_APP_BOARDS, MAX_APPS, MAX_FRONT, showFigure, showTile, startFront, WorkApp } from '../packages/storage/src/ownApps';
import { canChangeApp, hiddenApps, hideApp, loadApps, menuApps, removeApp, saveApp, saveFront, taken } from '../packages/storage/src/ownAppStore';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, buildRefIndex, LocalTable, recordLocalChanges, resolvePendingRefs, Row } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { addComment } from '../packages/storage/src/workComments';
import { addItem, deleteWorkBoard, loadWorkBoards, makeApp, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { WorkBoard } from '../packages/storage/src/workBoards';

const mia = { id: 1, name: 'Mia', department: 'MD', tier: 'Director', status: 'Active' } as unknown as EmployeeProfile;
const sam = { id: 2, name: 'Sam', department: 'Sales', tier: 'Staff', status: 'Active' } as unknown as EmployeeProfile;
const lee = { id: 3, name: 'Lee', department: 'HR', tier: 'Team Leader', status: 'Active' } as unknown as EmployeeProfile;
const board = (me: EmployeeProfile, name: string, scope = 'company') => saveWorkBoard(me, { name, scope, fields: [{ id: 's', name: 'Status', type: 'status', options: [{ id: 'a', label: 'To do', tone: 'grey' }, { id: 'z', label: 'Done', tone: 'green', done: true }] }, { id: 'd', name: 'Due', type: 'date', deadline: true }, { id: 'm', name: 'Cost', type: 'money' }] });
const design = (name: string, boards: any[], scope = 'company', more = {}) => ({ name, icon: 'boxes' as const, scope, boards, ...more });
const raw = async (id: string) => (await db.workApps.get(id))!;

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...mia }, { ...sam }, { ...lee }]); });

describe('making an app', () => {
  it('holds boards there already and new ones, in order, with a front page to start from', async () => {
    const b = await board(mia, 'Jobs');
    const a = await saveApp(mia, design(' Workshop ', [{ name: 'Tools', template: 'blank' }, { id: b.id }]));
    const [seen] = await loadApps(mia), boards = await loadWorkBoards(mia);
    expect([seen.name, seen.boards.map((id) => boards.find((x) => x.board.id === id)!.board.name)]).toEqual(['Workshop', ['Tools', 'Jobs']]);
    expect(boards.map((x) => x.board.app)).toEqual(['Workshop', 'Workshop']); // older versions list them by this
    expect(a.front.length).toBeGreaterThan(2);
    for (const t of a.front) expect(showTile(t, boards, '2026-01-01')).not.toBeNull();
  });
  it('for other people takes someone who manages people; for yourself, anyone', async () => {
    await expect(saveApp(sam, design('X', []))).rejects.toThrow(/manages people/);
    await expect(saveApp(sam, design('X', [], 'personal:1'))).rejects.toThrow(/group/);
    await expect(makeApp(sam, APPS[0], 'company')).rejects.toThrow(/manages people/);
    expect([await db.workApps.count(), await db.workBoards.count()]).toEqual([0, 0]);
    await saveApp(sam, design('Mine', [], 'personal:2'));
    await makeApp(sam, APPS[0], 'personal:2');
    await saveApp(lee, design('HR', [], 'HR'));
    await expect(saveApp(lee, design('Sales', [], 'Sales'))).rejects.toThrow(/group/);
    expect((await loadApps(sam)).map((a) => a.name)).toEqual(['Mine', APPS[0].name]);
  });
  it('needs a name, a board name, and no more than it can hold', async () => {
    await expect(saveApp(mia, design('  ', []))).rejects.toThrow(/name/);
    await expect(saveApp(mia, design('X', [{ name: ' ', template: 'blank' }]))).rejects.toThrow(/name/);
    await expect(saveApp(mia, design('X', [{ name: 'A', template: 'nope' }]))).rejects.toThrow();
    await expect(saveApp(mia, design('X', Array.from({ length: MAX_APP_BOARDS + 1 }, (_, i) => ({ name: `b${i}`, template: 'blank' }))))).rejects.toThrow(/up to 10/);
    expect(await db.workBoards.count()).toBe(0); // all or nothing
    for (let i = 0; i < MAX_APPS; i++) await db.workApps.add({ id: `a${i}`, name: 'x', scope: 'company', boards: [], front: [], icon: 'boxes', createdAt: '', updatedAt: '', updatedBy: '' });
    await expect(saveApp(mia, design('X', []))).rejects.toThrow(/up to 30/);
    await expect(makeApp(mia, APPS[0], 'company')).rejects.toThrow(/up to 30/);
  });
  it('a board is in one app for the team at a time, and can be in your own as well', async () => {
    const b = await board(mia, 'Jobs');
    const a = await saveApp(mia, design('One', [{ id: b.id }]));
    await expect(saveApp(mia, design('Two', [{ id: b.id }]))).rejects.toThrow(/already in One/);
    await saveApp(sam, design('Mine', [{ id: b.id }], 'personal:2'));
    expect((await loadApps(sam)).map((x) => [x.name, x.boards.length])).toEqual([['Mine', 1], ['One', 1]]);
    expect((await db.workBoards.get(b.id))!.app).toBe('One'); // Sam's own app didn't touch the team's board
    await saveApp(mia, design('One', []), a.id);
    await saveApp(mia, design('Two', [{ id: b.id }]));
  });
  it('an app they can’t see isn’t named', async () => {
    const b = await board(mia, 'Shared');
    await saveApp(mia, design('Secret plans', [{ id: b.id }], 'HR'));
    await db.employees.update(2, { tier: 'Manager' }); const boss = (await db.employees.get(2))!;
    expect(await loadApps(boss)).toEqual([]);
    expect(await taken()).toEqual([b.id]);
    await expect(saveApp(boss, design('Two', [{ id: b.id }]))).rejects.toThrow('Shared is already in another app.');
  });
});

describe('who sees what', () => {
  it('someone sees an app if it’s for them and they can open a board in it, and only those boards', async () => {
    const open = await board(mia, 'Open'), hr = await board(mia, 'HR only', 'HR');
    await saveApp(mia, design('Both', [{ id: open.id }, { id: hr.id }]));
    const h2 = await board(mia, 'HR two', 'HR');
    await saveApp(mia, design('Hidden', [{ id: h2.id }]));
    expect((await loadApps(sam)).map((a) => [a.name, a.boards])).toEqual([['Both', [open.id]]]);
    expect((await loadApps(lee)).map((a) => a.boards.length)).toEqual([2, 1]);
  });
  it('changing an app keeps boards the person changing it can’t open, and ones that haven’t arrived', async () => {
    const open = await board(mia, 'Open'), hr = await board(mia, 'HR only', 'HR');
    const a = await saveApp(mia, design('Both', [{ id: open.id }, { id: hr.id }]));
    await db.workApps.update(a.id, { boards: [open.id, hr.id, 'not-here-yet'] });
    await db.employees.update(2, { tier: 'Manager' }); const boss = (await db.employees.get(2))!;
    await saveApp(boss, design('Renamed', []), a.id);
    expect((await raw(a.id)).boards).toEqual([hr.id, 'not-here-yet']);
    expect([(await db.workBoards.get(open.id))!.app, (await db.workBoards.get(hr.id))!.app]).toEqual([undefined, 'Both']);
    await expect(saveApp(boss, design('X', [{ id: hr.id }]))).rejects.toThrow(/isn’t shared with you/);
  });
  it('only someone who manages people changes, rearranges or removes a shared one, and nobody touches yours', async () => {
    const b = await board(mia, 'Jobs'), a = await saveApp(mia, design('One', [{ id: b.id }])), own = await saveApp(sam, design('Mine', [], 'personal:2'));
    await expect(saveApp(sam, design('Hacked', []), a.id)).rejects.toThrow(/manages people/);
    await expect(saveFront(sam, a.id, [])).rejects.toThrow(/manages people/);
    await expect(removeApp(sam, a.id)).rejects.toThrow(/manages people/);
    for (const f of [() => saveApp(mia, design('Hacked', []), own.id), () => saveFront(mia, own.id, []), () => removeApp(mia, own.id)]) await expect(f()).rejects.toThrow(/manages people/);
    // Lee manages people, but not in a group he isn't in.
    const s = await saveApp(mia, design('Sales', [], 'Sales'));
    await expect(removeApp(lee, s.id)).rejects.toThrow(/manages people/);
    await expect(saveApp(lee, design('HR now', [], 'HR'), s.id)).rejects.toThrow(/manages people/);
    expect([canChangeApp(own, mia), canChangeApp(own, sam), canChangeApp(a, lee), canChangeApp(a, sam)]).toEqual([false, true, true, false]);
    expect(await db.workApps.count()).toBe(3);
  });
  it('hiding one takes it out of your menu and nothing else', async () => {
    const a = await saveApp(mia, design('One', []));
    await hideApp(a.id, true); await hideApp(a.id, true);
    expect([await hiddenApps(), (await menuApps(mia)).length, (await loadApps(mia)).length]).toEqual([[a.id], 0, 1]);
    await hideApp(a.id, false);
    expect((await menuApps(mia)).length).toBe(1);
  });
});

describe('removing and sharing', () => {
  it('removing an app leaves its boards and what’s on them', async () => {
    const { app } = await makeApp(mia, APPS[0], 'company'), id = app.boards[0];
    await addItem(mia, id, 'White van');
    await removeApp(mia, app.id);
    expect([await db.workApps.count(), await db.workBoards.count(), await db.workItems.count()]).toEqual([0, 3, 1]);
    expect((await db.workBoards.toArray()).every((b) => !('app' in b))).toBe(true);
  });
  it('deleting a board takes it out of its app', async () => {
    const b = await board(mia, 'Jobs'), a = await saveApp(mia, design('One', [{ id: b.id }, { name: 'Two', template: 'blank' }]));
    await deleteWorkBoard(mia, b.id);
    expect((await raw(a.id)).boards).toEqual([a.boards[1]]);
  });
  it('your own boards only go to other people once you’ve said so, with everything on them', async () => {
    const b = await board(mia, 'Private', 'personal:1'), i = await addItem(mia, b.id, 'Thing');
    await addComment(mia, i.id, 'Hello');
    expect([(await db.workItems.get(i.id))!.personal, (await db.workComments.toArray())[0].personal]).toEqual([true, true]);
    await expect(saveApp(mia, design('One', [{ id: b.id }]))).rejects.toThrow(/only you can see/);
    expect((await db.workBoards.get(b.id))!.scope).toBe('personal:1');
    await saveApp(mia, design('One', [{ id: b.id }], 'company', { share: true }));
    expect([(await db.workBoards.get(b.id))!.scope, (await db.workItems.get(i.id))!.personal, (await db.workComments.toArray())[0].personal]).toEqual(['company', undefined, undefined]);
  });
  it('your own app can be shared, but a shared one can’t be taken back', async () => {
    const a = await saveApp(mia, design('One', [], 'personal:1'));
    await saveApp(mia, design('One', [], 'company'), a.id);
    await expect(saveApp(mia, design('One', [], 'personal:1'), a.id)).rejects.toThrow(/just yours/);
  });
});

describe('ready-made apps', () => {
  it('can be renamed, and made without some of their boards', async () => {
    const { app, boards } = await makeApp(mia, APPS.find((a) => a.id === 'vehicles')!, 'company', undefined, { name: 'Our vans', icon: 'star', names: { v: 'Vans' }, without: ['r'] });
    expect([app.name, app.icon, boards.map((b) => b.name)]).toEqual(['Our vans', 'star', ['Vans', 'Vehicle checks']]);
    expect(app.front.every((t) => showTile(t, boards.map((board) => ({ board, items: [] })), '2026-01-01'))).toBe(true);
    // Leaving out the vans takes the link to them off the others.
    const two = await makeApp(mia, APPS.find((a) => a.id === 'vehicles')!, 'company', undefined, { without: ['v'] });
    expect(two.boards.flatMap((b) => b.fields.filter((f) => f.type === 'item'))).toEqual([]);
    await expect(makeApp(mia, APPS[0], 'company', undefined, { without: ['v', 'r', 'c'] })).rejects.toThrow(/at least one/);
  });
  it('there’s one for everything in the comparison', () => { for (const id of ['equipment', 'lettings', 'vehicles', 'quality', 'compliance', 'suppliers', 'welcome', 'assets']) expect(APPS.some((a) => a.id === id), id).toBe(true); });
});

describe('the front page', () => {
  it('counts and adds up what it says', async () => {
    const b = await board(mia, 'Jobs');
    for (const [name, s, d, m] of [['A', 'a', '2026-01-01', 10.1], ['B', 'a', '2026-03-01', 20.2], ['C', 'z', '2026-01-01', 5]] as const) { const i = await addItem(mia, b.id, name, { s }); await setItem(mia, i.id, { field: 'd', value: d }); await setItem(mia, i.id, { field: 'm', value: m }); }
    const all = await loadWorkBoards(mia), f = (what: any, sum?: string) => { const x = showFigure({ boardId: b.id, what, sum }, all, '2026-02-01')!; const s = x.shown as any; return [x.title, s.text, s.note, s.warn]; };
    expect(f('all')).toEqual(['Jobs: everything', '3', undefined, false]);
    expect(f('open')).toEqual(['Jobs: not finished', '2', '2 of 3 items', false]);
    expect(f('late')).toEqual(['Jobs: late', '1', '1 of 3 items', true]);
    expect(f('done', 'm')).toEqual(['Jobs: cost, finished', '£5.00', '1 of 3 items', false]);
    expect(f('open', 'm')[1]).toBe('£30.30');
    expect(showFigure({ boardId: b.id, what: 'all', sum: 'gone' }, all, '')).toBeNull();
    expect(showFigure({ boardId: 'gone', what: 'all' }, all, '')).toBeNull();
    expect(showFigure({ boardId: b.id, what: 'late' }, [{ board: { ...b, fields: [] }, items: [] }], '')).toBeNull();
  });
  it('starts by counting the work, not the list of things it’s on', async () => {
    const { app, boards } = await makeApp(mia, APPS.find((a) => a.id === 'equipment')!, 'company');
    expect(app.front.slice(0, 2).map((t) => [boards.findIndex((b) => b.id === t.figure!.boardId), t.figure!.what])).toEqual([[1, 'open'], [0, 'late']]);
  });
  it('holds six, and starts empty with nothing to show', () => {
    let n = 0;
    expect(startFront([], () => `${++n}`)).toEqual([]);
    expect(startFront(Array.from({ length: 9 }, (_, i) => ({ id: `b${i}`, fields: [{ id: 's', name: 'S', type: 'status', options: [] }] }) as unknown as WorkBoard), () => `${++n}`)).toHaveLength(MAX_FRONT);
  });
});

describe('what arrives from elsewhere', () => {
  it('is put into shape, or refused', () => {
    for (const x of [null, 1, {}, { id: '__proto__', scope: 'company' }, { id: 'a b', scope: 'company' }, { id: 'a' }]) expect(cleanApp(x)).toBeNull();
    const a = cleanApp({ id: 'a', scope: 'company', name: { x: 1 }, icon: 'constructor', boards: ['b', 'b', '__proto__', 5, ...Array.from({ length: 20 }, (_, i) => `x${i}`)], front: [{ id: 't', figure: { boardId: 'b', what: 'toString' } }, { id: 't', chart: { boardId: 'b', by: 's', junk: 1 } }, null, { id: 'c', chart: { boardId: 'b', by: 's', junk: 1 } }] })!;
    expect([a.name, a.icon, a.boards.length, a.boards.slice(0, 2)]).toEqual(['Untitled app', 'boxes', MAX_APP_BOARDS, ['b', 'x0']]);
    expect(a.front).toEqual([{ id: 't' }, { id: 'c', chart: { boardId: 'b', by: 's' } }]);
    expect(cleanApp({ id: 'a', scope: 'company', boards: 'b', front: {} })).toMatchObject({ boards: [], front: [] });
  });
  it('something a newer version added is kept when the page or the app is changed here', async () => {
    const a = await saveApp(mia, design('One', []));
    await db.workApps.update(a.id, { front: [{ id: 't', map: { of: 'b' } }], later: 'x' } as any);
    const [seen] = await loadApps(mia);
    await saveFront(mia, a.id, [...seen.front, { id: 'f', figure: { boardId: 'b', what: 'all' } }]);
    await saveApp(mia, design('Two', []), a.id);
    expect(await raw(a.id)).toMatchObject({ name: 'Two', later: 'x', front: [{ id: 't', map: { of: 'b' } }, { id: 'f' }] });
  });
  it('two people putting a board in different apps: the older app has it on both', () => {
    const app = (id: string, createdAt: string, scope = 'company') => ({ id, createdAt, scope, boards: ['b'] }) as WorkApp;
    const x = app('x', '2026-01-02'), y = app('y', '2026-01-01'), mine = app('m', '2020-01-01', 'personal:1');
    for (const all of [[x, y, mine], [mine, y, x]]) expect([appOf('b', all, false)!.id, boardsIn(x, all), boardsIn(y, all), boardsIn(mine, all)]).toEqual(['y', [], ['b'], ['b']]);
    expect(appOf('b', [app('q', '1'), app('p', '1')], false)!.id).toBe('p');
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

describe('through team sync', () => {
  it('apps reach colleagues with the right people, and your own stay put', async () => {
    const specs = ['employees', 'workBoards', 'workApps'].map((t) => SYNCED_TABLES.find((s) => s.table === t)!), cloud = new MemoryCloud();
    cloud.createSpace('co', 'Company', { mia: 'write', sam: 'write' });
    const device = (user: string, start: number) => {
      const t = Object.fromEntries(specs.map((s) => [s.table, new Table(start)])), metas = Object.fromEntries(specs.map((s) => [s.table, { known: {} } as BridgeMeta]));
      const engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user)), ix = async () => buildRefIndex({ employee: await t.employees.all() });
      return { t, engine, sync: async () => {
        for (const s of specs) await recordLocalChanges(engine, t[s.table], s, 'co', metas[s.table], await ix());
        await engine.sync('co');
        for (const s of specs) await applyRemoteChanges(engine, t[s.table], s, 'co', metas[s.table], await ix());
        for (const s of specs) await resolvePendingRefs(t[s.table], s, await ix());
      } };
    };
    const one = device('mia', 1), two = device('sam', 50);
    const id = await one.t.employees.add({ name: 'Mia', email: 'mia@example.com', syncId: 'mia-shared' });
    const app = (name: string, scope: string) => ({ id: name, name, icon: 'boxes', scope, boards: ['b1'], front: [], createdById: id, createdAt: '1', updatedAt: '1', updatedBy: 'Mia' });
    await one.t.workBoards.add({ id: 'b1', name: 'Jobs', scope: `team:${id}`, fields: [] });
    await one.t.workApps.add(app('shared', `team:${id}`)); await one.t.workApps.add(app('job-hunt', `personal:${id}`));
    await one.sync(); await two.sync(); await two.sync();
    const there = await two.t.workApps.all();
    expect(there.map((a) => [a.id, a.scope, a.createdById, a.boards])).toEqual([['shared', 'team:50', 50, ['b1']]]);
    expect(JSON.stringify(one.engine.list('workApp'))).not.toContain('job-hunt');
    // And back again.
    await two.t.workApps.update('shared', { name: 'Renamed', updatedAt: '2' });
    await two.sync(); await one.sync();
    expect((await one.t.workApps.all()).map((a) => [a.name, a.scope])).toEqual([['Renamed', 'team:1'], ['job-hunt', 'personal:1']]);
  });
});
