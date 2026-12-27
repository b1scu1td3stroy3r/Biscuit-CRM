import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { accuracy, byKind, compare, departments, deptRows, ENOUGH, sayRatio, timeOn, Took } from '../packages/storage/src/estimates';
import { onOf, saveTime } from '../packages/storage/src/timeTracking';
import { startingTargets } from '../packages/storage/src/ticketTargets';
import { cleanBoard, cleanItem } from '../packages/storage/src/workBoards';
import { addItem, saveWorkBoard } from '../packages/storage/src/workBoardStore';
import { planWorkload } from '../packages/storage/src/workload';

const today = '2026-05-20', now = Date.parse('2026-05-20T10:00:00Z');
const person = (id: number, name: string, p: any = {}): EmployeeProfile => ({ id, name, role: 'IC', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p });
const mia = person(1, 'Mia', { department: 'MD', tier: 'Director' }), sam = person(2, 'Sam'), ola = person(3, 'Ola', { department: 'Finance' });
const time = (kind: any, id: any, minutes: number, date = today, p: any = {}): any => ({ id: `${id}${minutes}${date}`, employeeId: 2, employeeName: 'Sam', date, minutes, note: 'x', billable: false, on: { kind, id }, createdAt: date, updatedAt: date, ...p });
const job = (p: any): any => ({ id: p.title, status: 'done', customerName: 'Cafe', date: today, finishedOn: today, plannedMinutes: 120, minutes: 180, employeeId: 2, ...p });
const board = cleanBoard({ id: 'b', scope: 'company', name: 'Features', fields: [{ id: 's', name: 'Status', type: 'status', options: [{ id: 'o', label: 'Open' }, { id: 'd', label: 'Done', done: true }] }, { id: 'w', name: 'Who', type: 'person' }, { id: 'h', name: 'Hours', type: 'hours' }] })!;
const item = (id: string, values: any) => cleanItem({ id, boardId: 'b', name: id, values }, board.fields)!;
const source = (p: any = {}) => ({ people: [mia, sam, ola], jobs: [], tasks: [], boards: [], entries: [], find: () => sam, ...p });

describe('estimated against actual', () => {
  it('adds up time by what it was spent on, and ignores odd ones', () => {
    const got = timeOn([time('item', 'a', 90, '2026-05-01'), time('item', 'a', 30, '2026-05-03'), time('task', 'a', 60), time('other', 'a', 60), time('item', 5, 60), { ...time('item', 'a', 1), on: 'x' }, time('item', 'a', -60)]);
    expect([...got]).toEqual([['item:a', { hours: 2, last: '2026-05-03', by: 2 }], ['task:a', { hours: 1, last: today, by: 2 }]]);
    expect(onOf({ on: null as any })).toBeUndefined();
  });
  it('compares finished jobs, tasks and items, and flags what’s over early', () => {
    const s = source({
      jobs: [job({ title: 'Boiler' }), job({ title: 'Old', finishedOn: '2026-01-01' }), job({ title: 'Booked', status: 'booked' }), job({ title: 'Untimed', minutes: 0 }), job({ title: 'Guessless', plannedMinutes: 0 })],
      tasks: [{ id: 't1', title: 'Report', assignee: ' sam ', status: 'Done', hours: 2 }, { id: 't2', title: 'Going', assignee: 'Ola', status: 'In Progress', hours: 1 }, { id: 't3', title: 'No guess', assignee: 'Sam', status: 'Done' }],
      boards: [{ board, items: [item('Login', { s: 'd', h: 4, w: { id: 'S', name: 'Sam' } }), item('Search', { s: 'o', h: 4 }), item('Ages ago', { s: 'd', h: 1 })] }],
      entries: [time('task', 't1', 60), time('task', 't2', 90), time('task', 't3', 60), time('item', 'Login', 300), time('item', 'Search', 180), time('item', 'Ages ago', 600, '2025-12-01')],
    });
    const c = compare(s as any, today);
    expect(c.finished.map((t) => [t.what, t.kind, t.personId, t.planned, t.actual])).toEqual([['Boiler, Cafe', 'Jobs', 2, 2, 3], ['Login', 'Features', 2, 4, 5], ['Report', 'Tasks', 2, 2, 1]]);
    expect([c.over.map((t) => t.what), c.noEstimate.length]).toEqual([['Going'], 2]);
  });
  it('goes by who recorded the most time when nobody’s down for it', () => {
    const at = (values: any, find: any) => compare(source({ find, boards: [{ board, items: [item('X', { s: 'd', h: 1, ...values })] }], entries: [time('item', 'X', 30), time('item', 'X', 40, today, { employeeId: 3 }), time('item', 'X', 90, today, { employeeId: undefined })] }) as any, today).finished[0].personId;
    expect([at({}, () => undefined), at({ w: { id: 'S', name: 'Sam' } }, () => sam), at({ w: { id: 'gone', name: 'Gone' } }, () => undefined)]).toEqual([3, 2, 3]);
  });
  it('waits for enough before it judges, and weighs big work more than small', () => {
    const t = (n: number, planned: number, actual: number): Took[] => Array.from({ length: n }, (_, i) => ({ id: `${i}`, what: 'x', kind: 'Jobs', planned, actual }));
    expect([accuracy('a', t(ENOUGH - 1, 1, 9)).ratio, accuracy('a', t(ENOUGH, 2, 3)).ratio, accuracy('a', [...t(ENOUGH, 1, 2), ...t(1, 95, 95)]).ratio]).toEqual([null, 1.5, 1.05]);
    expect([sayRatio(null, 4), sayRatio(1.5, 9), sayRatio(1.1, 9), sayRatio(0.75, 9)]).toEqual(['Needs 1 more to say', 'Takes 50% longer than you think', 'About right', 'Takes 25% less than you think']);
    expect(byKind([]).length).toBe(0);
  });
});

describe('departments', () => {
  it('counts each one’s own people and nobody else’s', () => {
    const team = [mia, sam, ola], targets = startingTargets('2026-01-01');
    const loads = planWorkload(team, [{ personId: 2, what: 'x', from: 'Task', hours: 60, start: '2026-05-25', due: '2026-06-12' }, { personId: 3, what: 'y', from: 'Task', hours: 1, due: '2026-05-01' }], [], { workDays: [1, 2, 3, 4, 5], hoursPerDay: 8, bankHolidays: new Set() }, today, 4);
    const quote = (p: any): any => ({ status: 'accepted', decidedOn: '2026-05-10', createdBy: 'Sam', createdById: 2, ...p });
    const ticket = (p: any): any => ({ id: p.assignedTo, status: 'Resolved', priority: 'Normal', assignedTo: 'Ola', openedAt: '2026-05-18T09:00:00Z', repliedAt: '2026-05-18T09:30:00Z', resolvedAt: '2026-05-18T10:00:00Z', history: [], ...p });
    const rows = departments({ team, loads, finished: [{ id: 'a', what: 'a', kind: 'Jobs', personId: 2, planned: 2, actual: 3 }, { id: 'b', what: 'b', kind: 'Jobs', planned: 2, actual: 3 }], tickets: [ticket({}), ticket({ assignedTo: 'Gone' })], targets, holidays: new Set(), entries: [time('item', 'a', 90), time('item', 'a', 60, '2026-03-01'), time('item', 'a', 60, today, { employeeId: undefined, employeeName: 'ola' }), time('item', 'a', 60, today, { employeeId: 9, employeeName: 'Sam' })],
      quotes: [quote({}), quote({ status: 'converted' }), quote({ status: 'declined' }), quote({ decidedOn: '2026-01-01' }), quote({ createdById: 9 })] }, today, now);
    expect(rows.map((r) => [r.name, r.people, r.full, r.late, r.hours, r.estimates.count, r.tickets, r.won])).toEqual([['Directors', 1, 0, 0, 0, 0, null, 0], ['Finance', 1, 0, 1, 1, 0, 100, 0], ['Sales', 1, 50, 0, 1.5, 1, null, 2]]);
    expect(deptRows(rows)[0]).toHaveLength(deptRows(rows)[1].length);
    expect(departments({ team: [], loads: [], entries: [], finished: [], tickets: [], holidays: new Set(), quotes: [] }, today, now)).toEqual([]);
  });
});

describe('recording time on something', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...mia }, { ...sam }]); });
  const base = { employeeId: 2, employeeName: 'Sam', date: '2026-01-05', minutes: 60, note: 'x', billable: false };
  it('needs it to exist, and never on a board that’s just theirs', async () => {
    const shared = await saveWorkBoard(sam, { name: 'B', scope: 'company', fields: board.fields }), mine = await saveWorkBoard(sam, { name: 'M', scope: 'personal:2', fields: board.fields });
    const i = await addItem(sam, shared.id, 'Van'), p = await addItem(sam, mine.id, 'Secret');
    await saveTime({ ...base, on: { kind: 'item', id: i.id } });
    await expect(saveTime({ ...base, on: { kind: 'item', id: p.id } })).rejects.toThrow(/Just me/);
    await expect(saveTime({ ...base, on: { kind: 'item', id: 'gone' } })).rejects.toThrow(/no longer/);
    await expect(saveTime({ ...base, on: { kind: 'task', id: 'gone' } })).rejects.toThrow(/no longer/);
    expect((await db.timeEntries.toArray()).map((e) => e.on)).toEqual([{ kind: 'item', id: i.id }]);
  });
});
