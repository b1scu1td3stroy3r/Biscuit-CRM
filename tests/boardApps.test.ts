import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { APPS, planApp, pointingAt, suggestApps } from '../packages/storage/src/boardApps';
import { boardChart, cleanDashboards, DASH_KEY, MAX_DASHBOARDS, MAX_TILES } from '../packages/storage/src/dashboards';
import { cleanBoard, fieldsProblem } from '../packages/storage/src/workBoards';
import { addItem, loadWorkBoards, makeApp, setItem } from '../packages/storage/src/workBoardStore';

const me = { id: 1, name: 'Mia', role: 'MD', department: 'MD', tier: 'Director', status: 'Active' } as unknown as EmployeeProfile;
const sam = { id: 2, name: 'Sam', role: 'IC', department: 'Sales', tier: 'Staff', status: 'Active' } as unknown as EmployeeProfile;
const app = (id: string) => APPS.find((a) => a.id === id)!;
let n = 0;
const plan = (id: string, taken: string[] = []) => planApp(app(id), { scope: 'company', taken, newId: () => `n${++n}`, at: '2026-01-01', by: 'Mia', byId: 1 });
const dashboards = async () => cleanDashboards((await db.settings.get(DASH_KEY))?.value);

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...me }, { ...sam }]); });

describe('every app', () => {
  for (const a of APPS) it(`${a.name} is made of boards that work, linked to each other, with charts that draw`, () => {
    const { boards, charts } = plan(a.id);
    const ids = new Set(boards.map((b) => b.id));
    expect(ids.size).toBe(a.boards.length);
    for (const b of boards) {
      expect(fieldsProblem(b.name, b.fields), b.name).toBeNull();
      expect(cleanBoard(b), b.name).toEqual(b); // nothing is lost when it's read back
      for (const f of b.fields) if (f.type === 'item') { expect(ids.has(f.boardId!), `${b.name}: ${f.name}`).toBe(true); expect(f.boardId).not.toBe(b.id); }
      expect(b.fields.filter((f) => f.deadline).length, b.name).toBeLessThanOrEqual(1);
      // What a new item starts as is never finished.
      expect(b.fields.find((f) => f.type === 'status')?.options![0].done, b.name).toBeUndefined();
    }
    expect(boards.slice(1).every((b) => b.fields.some((f) => f.type === 'item'))).toBe(true);
    expect(charts.length).toBeLessThanOrEqual(MAX_TILES);
    for (const c of charts) expect(boardChart(c, boards.map((board) => ({ board, items: [] })))).not.toBeNull();
  });
  it('has names nobody else uses', () => {
    expect(new Set(APPS.map((a) => a.id)).size).toBe(APPS.length);
    const names = APPS.flatMap((a) => a.boards.map((b) => b.name));
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('finding one from a description', () => {
  it('picks the closest', () => {
    const first = (t: string) => suggestApps(t)[0]?.id;
    expect(first('Build me a vehicle maintenance management system for my delivery business.')).toBe('vehicles');
    expect(first('keep on top of MOTs and servicing for our vans')).toBe('vehicles');
    expect(first('I let out four flats and need to track tenants and repairs')).toBe('lettings');
    expect(first('who has borrowed our tools')).toBe('loans');
    expect(first('interviews for new staff, candidates and CVs')).toBe('hiring');
    expect(first('bugs and sprints')).toBe('software');
    expect(first('accidents and risk assessments')).toBe('safety');
    expect(first('weddings we are catering')).toBe('events');
    expect(first('snags on site')).toBe('building');
  });
  it('says nothing rather than guess', () => {
    for (const t of ['', '   ', 'zebras', 'cartography', 'a+b(c)*', 'the']) expect(suggestApps(t), t).toEqual([]);
  });
});

describe('making one', () => {
  it('makes the boards and a dashboard, and keeps the dashboard they started with', async () => {
    const r = await makeApp(me, app('vehicles'), 'company', { money: true });
    expect((await loadWorkBoards(me)).map((b) => [b.board.name, b.board.app])).toEqual([['Vehicle checks', 'Vehicle maintenance'], ['Vehicle repairs and services', 'Vehicle maintenance'], ['Vehicles', 'Vehicle maintenance']]);
    const d = await dashboards();
    expect(d.map((x) => [x.name, x.tiles.length])).toEqual([['Overview', 8], ['Vehicle maintenance', 4]]);
    expect(d[1].id).toBe(r.dashboardId);
  });
  it('a second one gets its own names', async () => {
    await makeApp(me, app('loans'), 'company');
    await makeApp(me, app('loans'), 'company');
    expect([...new Set((await db.workBoards.toArray()).map((b) => b.app))].sort()).toEqual(['Lending and hiring out', 'Lending and hiring out 2']);
    expect(new Set((await db.workBoards.toArray()).map((b) => b.name)).size).toBe(4);
    expect(await dashboards()).toEqual([]);
  });
  it('makes nothing for a group they aren’t in, and copes with too many dashboards', async () => {
    await expect(makeApp(sam, app('hiring'), 'HR')).rejects.toThrow(/group/);
    expect(await db.workBoards.count()).toBe(0);
    await db.settings.put({ key: DASH_KEY, value: Array.from({ length: MAX_DASHBOARDS }, (_, i) => ({ id: `d${i}`, name: 'x', tiles: [] })), updatedAt: '' });
    const r = await makeApp(me, app('hiring'), 'company', { money: true });
    expect([r.boards.length, r.dashboardId, (await dashboards()).length]).toEqual([2, undefined, MAX_DASHBOARDS]);
  });
});

describe('links between boards', () => {
  it('show from the other end, with what they add up to', async () => {
    const { boards } = await makeApp(me, app('vehicles'), 'company');
    const [v, r] = boards, on = r.fields.find((f) => f.type === 'item')!, cost = r.fields.find((f) => f.name === 'Cost')!;
    const van = await addItem(me, v.id, 'White van'), car = await addItem(me, v.id, 'Car');
    for (const [name, to, amount] of [['Tyres', van, 240], ['Clutch', van, 610.5], ['Wipers', car, 20]] as const) { const i = await addItem(me, r.id, name, { [on.id]: { id: to.id, name: to.name } }); await setItem(me, i.id, { field: cost.id, value: amount }); }
    const links = pointingAt(await loadWorkBoards(me), v.id, van.id);
    expect(links.map((l) => [l.board.name, l.items.map((i) => i.name).sort().join(), l.totals])).toEqual([['Vehicle checks', '', []], ['Vehicle repairs and services', 'Clutch,Tyres', [{ name: 'Cost', text: '£850.50' }]]]);
    expect(pointingAt(await loadWorkBoards(me), r.id, 'x')).toEqual([]);
    // A chart by vehicle uses the name it has now.
    await setItem(me, van.id, { name: 'Big van' });
    const chart = boardChart({ boardId: r.id, by: on.id, sum: cost.id }, await loadWorkBoards(me))!.shown as any;
    expect(chart.rows.map((x: any) => [x.label, x.text])).toEqual([['Big van', '£850.50'], ['Car', '£20.00']]);
  });
});
