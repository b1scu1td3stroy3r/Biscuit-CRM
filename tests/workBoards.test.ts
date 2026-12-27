import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { toCsv } from '../packages/storage/src/csv';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, buildRefIndex, LocalTable, recordLocalChanges, resolvePendingRefs, Row } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { arrange, byDate, cleanBoard, cleanItem, cleanValue, Field, fieldsProblem, fromTemplate, isDone, isLate, safeLink, showValue, summarise, TEMPLATES, toRows, totals, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { addItem, canDesign, canOpen, deleteWorkBoard, findRef, loadWorkBoards, refTo, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { canTakeOn, collectWork, hoursOn, loadOf, monday, planWorkload, weeksTo, Work } from '../packages/storage/src/workload';

const person = (id: number, name: string, p: Partial<EmployeeProfile> = {}): EmployeeProfile => ({ id, name, role: 'IC', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p } as EmployeeProfile);
const boss = person(1, 'Mia', { department: 'MD', tier: 'Director' as any });
const sam = person(2, 'Sam', { primaryManagerId: 4 }), ola = person(3, 'Ola', { department: 'Finance' }), lead = person(4, 'Lee', { tier: 'Team Leader' as any });
let n = 0;
const nid = () => `f${++n}`;
const template = (id: string) => fromTemplate(TEMPLATES.find((t) => t.id === id)!, nid);
const field = (b: Pick<WorkBoard, 'fields'>, name: string) => b.fields.find((f) => f.name === name)!;
const items = async (me: EmployeeProfile, id: string) => (await loadWorkBoards(me)).find((b) => b.board.id === id)!.items;

beforeEach(async () => {
  for (const t of db.tables) await t.clear();
  await db.employees.bulkAdd([boss, sam, ola, lead].map((p) => ({ ...p })));
});

describe('designing a board', () => {
  it('every template makes a board that saves', async () => {
    for (const t of TEMPLATES) {
      const b = await saveWorkBoard(boss, { name: t.name, about: t.about, scope: 'company', fields: fromTemplate(t, nid) });
      expect(b.fields.length, t.name).toBe(t.columns.length);
      const item = await addItem(boss, b.id, 'First');
      expect(isDone(b, item), t.name).toBe(false);
    }
  });
  it('says what is wrong', () => {
    const ok: Field = { id: 'a', name: 'A', type: 'text' };
    expect(fieldsProblem(' ', [ok])).toMatch(/name/);
    expect(fieldsProblem('B', [ok, { ...ok, id: 'b', name: 'a ' }])).toMatch(/same name/);
    expect(fieldsProblem('B', [{ ...ok, type: 'status', options: [] }])).toMatch(/choice/);
    expect(fieldsProblem('B', [{ ...ok, type: 'item' }])).toMatch(/which board/);
    expect(fieldsProblem('B', [ok])).toBeNull();
  });
  it('who can open and change it', async () => {
    const people = [boss, sam, ola, lead];
    expect([canOpen('Finance', sam, people), canOpen('Finance', ola, people), canOpen('Finance', boss, people)]).toEqual([false, true, true]);
    expect([canOpen('team:4', sam, people), canOpen('team:4', ola, people)]).toEqual([true, false]);
    expect([canOpen('personal:2', sam, people), canOpen('personal:2', boss, people)]).toEqual([true, false]);
    const b = await saveWorkBoard(sam, { name: 'Ours', scope: 'company', fields: template('blank') });
    expect([canDesign(b, sam), canDesign(b, ola), canDesign(b, lead)]).toEqual([true, false, true]);
    await expect(saveWorkBoard(ola, { ...b, name: 'Mine' }, b.id)).rejects.toThrow(/manager/);
    await expect(deleteWorkBoard(ola, b.id)).rejects.toThrow(/manager/);
    await expect(saveWorkBoard(sam, { name: 'X', scope: 'Finance', fields: [] })).rejects.toThrow(/group/);
    await addItem(ola, b.id, 'Anyone on it can add');
    await deleteWorkBoard(sam, b.id);
    expect([await db.workBoards.count(), await db.workItems.count()]).toEqual([0, 0]);
  });
  it('a personal board can be shared later, but not taken back', async () => {
    const b = await saveWorkBoard(sam, { name: 'Mine', scope: 'personal:2', fields: template('blank') });
    await addItem(sam, b.id, 'Secret');
    expect((await loadWorkBoards(boss)).length).toBe(0);
    expect((await db.workItems.toArray())[0].personal).toBe(true);
    await saveWorkBoard(sam, { ...b, scope: 'company' }, b.id);
    expect((await db.workItems.toArray())[0].personal).toBeUndefined();
    await expect(saveWorkBoard(sam, { ...b, scope: 'personal:2' }, b.id)).rejects.toThrow(/already shared/);
  });
});

describe('items', () => {
  it('starts at the first choice, and changes one column at a time', async () => {
    const b = await saveWorkBoard(boss, { name: 'Projects', scope: 'company', fields: template('projects') });
    const i = await addItem(sam, b.id, ' Shop fit ');
    const status = field(b, 'Status');
    expect([i.name, i.values[status.id]]).toEqual(['Shop fit', status.options![0].id]);
    await Promise.all([setItem(sam, i.id, { field: field(b, 'Budget').id, value: '£12,500.005' }), setItem(ola, i.id, { field: field(b, 'Progress').id, value: '140' })]);
    const [now] = await items(boss, b.id);
    expect([now.values[field(b, 'Budget').id], now.values[field(b, 'Progress').id]]).toEqual([12500.01, 100]);
    await expect(setItem(sam, i.id, { field: field(b, 'Budget').id, value: 'lots' })).rejects.toThrow(/Budget: that isn’t a number/);
    await expect(setItem(sam, i.id, { field: field(b, 'Finish by').id, value: '2026-02-31' })).rejects.toThrow(/date/);
    await expect(setItem(sam, i.id, { name: ' ' })).rejects.toThrow(/name/);
    await setItem(sam, i.id, { field: field(b, 'Budget').id, value: '' });
    expect((await items(boss, b.id))[0].values).not.toHaveProperty(field(b, 'Budget').id);
  });
  it('nobody can change items on a board they can’t open', async () => {
    const b = await saveWorkBoard(boss, { name: 'Pay', scope: 'Finance', fields: template('blank') });
    const i = await addItem(ola, b.id, 'Rises');
    await expect(setItem(sam, i.id, { name: 'x' })).rejects.toThrow(/access/);
    await expect(addItem(sam, b.id, 'x')).rejects.toThrow(/access/);
  });
  it('links to people and customers by an ID every computer shares', async () => {
    const r = await refTo('person', 2);
    expect(r).toEqual({ id: (await db.employees.get(2) as any).syncId, name: 'Sam' });
    expect(await refTo('person', 2)).toEqual(r);
    const people = await db.employees.toArray();
    expect(findRef(people, r)!.id).toBe(2);
    expect(findRef([{ ...sam, syncId: 'z', syncAliases: [r.id] } as any], r)!.id).toBe(2);
    expect(findRef(people, undefined)).toBeUndefined();
  });
});

describe('records from a colleague’s computer', () => {
  it('odd shapes can’t crash a screen', () => {
    const b = cleanBoard({ id: 'b', scope: 'company', name: { a: 1 }, fields: [null, 7, { id: '__proto__', type: 'text' }, { id: 'constructor', type: 'text' }, { id: 'a', type: 'evil' }, { id: 's', name: [], type: 'status', options: 'no' }, { id: 's', type: 'text' }, { id: 'd', type: 'date', deadline: true }, { id: 'e', type: 'date', deadline: true }] })!;
    expect([b.name, b.fields.map((f) => [f.id, f.type, f.deadline])]).toEqual(['Untitled board', [['s', 'status', undefined], ['d', 'date', true], ['e', 'date', undefined]]]);
    expect(cleanBoard({ id: 'b', scope: 7 })).toBeNull();
    const i = cleanItem({ id: 'i', boardId: 'b', name: {}, values: { s: { toString: 1 }, d: 'soon', e: '2026-01-02', x: 1 } }, b.fields)!;
    expect([i.name, i.values]).toEqual(['Untitled', { e: '2026-01-02' }]);
    expect(cleanItem({ id: 'i', values: 'x' }, b.fields)!.values).toEqual({});
    expect(() => [summarise(b, [i], '2026-01-01'), arrange(b, [i], { search: 'x' }), toRows(b, [i])]).not.toThrow();
  });
  it('links can only be web pages', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'https://user:pw@evil.test', 'notalink', 'file:///etc/passwd']) expect(safeLink(bad), bad).toBeNull();
    expect(safeLink('example.com/a')).toBe('https://example.com/a');
    expect(cleanValue({ id: 'l', name: 'L', type: 'link' }, 'javascript:alert(1)')).toBeUndefined();
  });
  it('a formula typed as an item stays text in the spreadsheet', () => {
    const b = cleanBoard({ id: 'b', scope: 'company', name: 'B', fields: [{ id: 'm', name: 'Cost', type: 'money' }] })!;
    expect(toCsv(toRows(b, [cleanItem({ id: 'i', name: '=HYPERLINK("x")', values: { m: -5 } }, b.fields)!]))).toBe('"Name","Cost"\r\n"\'=HYPERLINK(""x"")","-5"');
  });
});

describe('looking at a board', () => {
  const fields: Field[] = [{ id: 's', name: 'Status', type: 'status', options: [{ id: 'todo', label: 'To do', tone: 'grey' }, { id: 'done', label: 'Done', tone: 'green', done: true }] }, { id: 'd', name: 'Due', type: 'date', deadline: true }, { id: 'h', name: 'Hours', type: 'hours' }, { id: 'p', name: 'Progress', type: 'percent' }, { id: 'w', name: 'Who', type: 'person' }];
  const b = cleanBoard({ id: 'b', scope: 'company', name: 'B', fields })!;
  const it_ = (id: string, values: any): WorkItem => cleanItem({ id, boardId: 'b', name: id, values, createdAt: id }, fields)!;
  const all = [it_('a', { s: 'todo', d: '2026-01-05', h: 3, p: 50, w: { id: 'x', name: 'Sam' } }), it_('b', { s: 'done', d: '2026-01-01', h: 1.5, p: 100 }), it_('c', { d: '2026-01-20' }), it_('d', { s: 'todo', d: '2026-01-12' })];
  it('counts, late and totals', () => {
    expect(summarise(b, all, '2026-01-10')).toEqual({ items: 4, done: 1, late: 1, dueSoon: 1 });
    expect([isLate(b, all[1], '2026-01-10'), isLate(b, all[0], '2026-01-05')]).toEqual([false, false]);
    expect(totals(b, all)).toEqual({ h: '4.5 h', p: '38% on average' });
    expect(byDate(b, all, 'd', '2026-01-10').map((g) => [g.when, g.items.map((i) => i.id).join()])).toEqual([['late', 'a'], ['week', 'd'], ['later', 'c'], ['done', 'b']]);
  });
  it('filters, searches and sorts, blanks last either way', () => {
    const ids = (look: any) => arrange(b, all, look).map((i) => i.id).join('');
    expect([ids({}), ids({ open: true }), ids({ personId: 'x' }), ids({ search: 'sam' }), ids({ search: 'to do' })]).toEqual(['abcd', 'acd', 'a', 'a', 'ad']);
    expect([ids({ sort: { field: 'h', down: false } }).slice(0, 2), ids({ sort: { field: 'h', down: true } }).slice(0, 2)]).toEqual(['ba', 'ab']);
    expect(ids({ sort: { field: 'd', down: true } })).toBe('cdab');
    expect(showValue(fields[1], '2026-01-05')).toBe('05/01/2026');
  });
});

// A device: its own tables, with its own numbers for people.
class Table implements LocalTable {
  rows = new Map<string, Row>();
  constructor(private next: number) {}
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(row: Row) { const id = row.id ?? this.next++; this.rows.set(String(id), { ...row, id }); return id; }
  async update(key: unknown, c: Row) { this.rows.set(String(key), { ...this.rows.get(String(key)), ...c }); }
  async remove(key: unknown) { this.rows.delete(String(key)); }
}
const specs = ['employees', 'workBoards', 'workItems'].map((t) => SYNCED_TABLES.find((s) => s.table === t)!);

describe('sharing with the team', () => {
  const device = (cloud: MemoryCloud, user: string, start: number) => {
    const tables = Object.fromEntries(specs.map((s) => [s.table, new Table(start)]));
    const metas = Object.fromEntries(specs.map((s) => [s.table, { known: {} } as BridgeMeta]));
    const engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user));
    const ix = async () => buildRefIndex({ employee: await tables.employees.all() });
    return {
      tables, engine,
      sync: async () => {
        for (const s of specs) await recordLocalChanges(engine, tables[s.table], s, 'co', metas[s.table], await ix());
        await engine.sync('co');
        for (const s of specs) await applyRemoteChanges(engine, tables[s.table], s, 'co', metas[s.table], await ix());
        for (const s of specs) await resolvePendingRefs(tables[s.table], s, await ix());
      },
    };
  };
  it('team boards and people mean the same thing on both computers, and personal boards never leave', async () => {
    const cloud = new MemoryCloud();
    cloud.createSpace('co', 'Company', { mia: 'write', sam: 'write' });
    const a = device(cloud, 'mia', 1), z = device(cloud, 'sam', 50);
    const lee: any = { name: 'Lee', email: 'lee@example.com' };
    const id = await a.tables.employees.add({ ...lee, syncId: 'lee-shared' });
    await a.tables.workBoards.add({ id: 'b1', name: 'Sites', scope: `team:${id}`, createdById: id, fields: [{ id: 'w', name: 'Who', type: 'person' }] });
    await a.tables.workItems.add({ id: 'i1', boardId: 'b1', name: 'Mill Lane', values: { w: { id: 'lee-shared', name: 'Lee' } } });
    await a.tables.workBoards.add({ id: 'b2', name: 'My job hunt', scope: `personal:${id}`, fields: [] });
    await a.tables.workItems.add({ id: 'i2', boardId: 'b2', name: 'Private thing', personal: true, values: {} });
    await a.sync(); await z.sync(); await z.sync();
    const [them] = await z.tables.employees.all(), boards = await z.tables.workBoards.all(), its = await z.tables.workItems.all();
    expect(them.id).toBe(50);
    expect(boards.map((b) => [b.name, b.scope, b.createdById])).toEqual([['Sites', 'team:50', 50]]);
    expect(its.map((i) => i.name)).toEqual(['Mill Lane']);
    expect(findRef([them as any], its[0].values.w)!.name).toBe('Lee');
    expect(JSON.stringify(a.engine.list('workBoard')) + JSON.stringify(a.engine.list('workItem'))).not.toMatch(/job hunt|Private thing/);
  });
});

describe('workload', () => {
  const w = { workDays: [1, 2, 3, 4, 5], hoursPerDay: 8, bankHolidays: new Set(['2026-01-01']) };
  const today = '2026-01-07'; // a Wednesday
  const plan = (work: Work[], leave: any[] = [], p: any = sam, weeks = 3) => planWorkload([p], work, leave, w, today, weeks)[0];
  it('takes out weekends, bank holidays, their own days off and approved leave', () => {
    const off = { employeeId: 2, employeeName: 'Sam', startDate: '2026-01-08', endDate: '2026-01-09', halfEnd: true, status: 'Approved' } as any;
    expect([hoursOn(sam, '2026-01-01', [], w), hoursOn(sam, '2026-01-10', [], w), hoursOn(sam, '2026-01-08', [off], w), hoursOn(sam, '2026-01-09', [off], w), hoursOn(sam, '2026-01-08', [{ ...off, status: 'Pending' }], w)]).toEqual([0, 0, 0, 4, 8]);
    expect(hoursOn({ ...sam, workDays: [1] } as any, today, [], w)).toBe(0);
    expect(plan([], [off]).weeks.map((x) => x.capacity)).toEqual([12, 40, 40]); // Monday and Tuesday have gone
    expect([monday(today), monday('2026-01-11'), monday('2026-01-05')]).toEqual(['2026-01-05', '2026-01-05', '2026-01-05']);
  });
  it('spreads work up to its deadline, keeps jobs on their day, and never invents hours', () => {
    const r = plan([
      { personId: 2, what: 'Spread', from: 'Task', hours: 40, due: '2026-01-13' }, // 5 working days: 3 this week, 2 next
      { personId: 2, what: 'Visit', from: 'Job', hours: 4, on: '2026-01-14' },
      { personId: 2, what: 'Late', from: 'Task', hours: 2, due: '2026-01-02' },
      { personId: 2, what: 'No idea', from: 'Task', due: '2026-01-09' }, { personId: 2, what: 'No date', from: 'Board', hours: 3 },
      { personId: 3, what: 'Someone else', from: 'Task', hours: 100, due: '2026-01-09' },
    ]);
    expect(r.weeks.map((x) => x.booked)).toEqual([26, 20, 0]);
    expect([loadOf(r.weeks[0]), loadOf(r.weeks[1]), loadOf(r.weeks[2])]).toEqual(['over', 'busy', 'free']);
    expect([r.unplanned.map((x) => x.what), r.late]).toEqual([['No idea', 'No date'], 1]);
  });
  it('work due while they’re away shows as too much instead of vanishing', () => {
    const away = { employeeId: 2, employeeName: 'Sam', startDate: '2026-01-05', endDate: '2026-01-16', status: 'Approved' } as any;
    const r = plan([{ personId: 2, what: 'X', from: 'Task', hours: 5, due: '2026-01-13' }], [away]);
    expect([r.weeks[1].booked, loadOf(r.weeks[1]), loadOf(r.weeks[0])]).toEqual([5, 'over', 'away']);
    // It only starts later: nothing before then.
    expect(plan([{ personId: 2, what: 'X', from: 'Task', hours: 8, start: '2026-01-12', due: '2026-01-13' }]).weeks.map((x) => x.booked)).toEqual([0, 8, 0]);
  });
  it('late work waits for the next working day, so a weekend can’t hide it', () => {
    const sunday = '2026-01-11', late: Work = { personId: 2, what: 'Late', from: 'Task', hours: 10, due: '2026-01-05' };
    const rows = planWorkload([sam], [late, { ...late, what: 'Missed visit', from: 'Job', due: undefined, on: '2026-01-06', hours: 2 }], [], w, sunday, 2);
    expect(rows[0].weeks.map((x) => [x.capacity, x.booked])).toEqual([[0, 0], [40, 12]]);
    expect(canTakeOn(rows, 1, '2026-01-16').free).toBe(28);
  });
  it('answers whether there’s room by a date, counting only days up to it', () => {
    const by = '2026-01-13'; // Tuesday of next week
    const rows = planWorkload([sam, ola], [{ personId: 2, what: 'X', from: 'Task', hours: 60, due: '2026-01-09' }], [], w, today, weeksTo(today, by));
    // Sam is 36 over this week, so next week's 16 go on catching up. Ola has 24 and 16.
    expect(canTakeOn(rows, 40, by)).toEqual({ free: 40, enough: true, people: [{ name: 'Ola', free: 40 }] });
    expect(canTakeOn(rows, 41, by).enough).toBe(false);
    expect([weeksTo(today, today), weeksTo(today, '2026-01-12'), weeksTo(today, '2030-01-01')]).toEqual([1, 2, 53]);
  });
  it('collects open jobs, tasks and boards with hours, less what’s been done', () => {
    const fields = template('projects'), b = cleanBoard({ id: 'b', scope: 'company', name: 'Projects', fields })!;
    const item = (name: string, v: Record<string, any>) => cleanItem({ id: name, boardId: 'b', name, values: Object.fromEntries(Object.entries(v).map(([k, x]) => [field(b, k).id, x])) }, fields)!;
    const done = field(b, 'Status').options!.find((o) => o.done)!.id;
    const vans = cleanBoard({ id: 'v', scope: 'company', name: 'Vans', fields: template('vehicles') })!;
    const got = collectWork({
      people: [sam], find: (r) => (r.id === 'S' ? sam : undefined),
      jobs: [{ title: 'Fit', customerName: 'Cafe', plannedMinutes: 90, date: today, status: 'booked', employeeId: 2 }, { status: 'done' }, { status: 'cancelled' }] as any,
      tasks: [{ title: 'Call', assignee: ' sam ', status: 'Backlog', dueDate: today, startDate: '', hours: 1 }, { title: 'Old', status: 'Done', assignee: 'Sam' }] as any,
      boards: [{ board: b, items: [item('P', { Manager: { id: 'S', name: 'Sam' }, 'Hours of work': 20, Progress: 25, 'Finish by': '2026-01-09' }), item('Q', { Status: done, 'Hours of work': 9 }), item('R', { Manager: { id: 'gone', name: 'Al' } })] }, { board: vans, items: [cleanItem({ id: 'van', name: 'Van' }, vans.fields)!] }],
    });
    expect(got.map((x) => [x.what, x.personId, x.hours])).toEqual([['Fit, Cafe', 2, 1.5], ['Call', 2, 1], ['P (Projects)', 2, 15], ['R (Projects)', undefined, undefined]]);
  });
});
