import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { lastDue, BoardRule, cleanRules, fill, matching, newRule, PER_DAY, removeRule, RULE_DAY, ruleProblem, RULES_KEY, runBoardRules, saveRule, sayThen, sayWhen, settleRule, starters, SURGE, switchRule, Then, When } from '../packages/storage/src/boardRules';
import { restoreSnapshot } from '../packages/storage/src/driveBackup';
import { portfolioRows, portfolioTotals, projects } from '../packages/storage/src/portfolio';
import { cleanBoard, cleanItem, Field, fromColumns, fromTemplate, TEMPLATES, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { addItem, deleteWorkBoard, refTo, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';

const person = (id: number, name: string, p: any = {}): EmployeeProfile => ({ id, name, role: 'IC', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p });
const boss = person(1, 'Mia', { department: 'MD', tier: 'Director' }), sam = person(2, 'Sam'), ola = person(3, 'Ola', { department: 'Finance' });
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
let n = 0;
const nid = () => `r${++n}`;
const now = new Date('2026-12-28T10:00:00');
const f = (b: { fields: Field[] }, name: string) => b.fields.find((x) => x.name === name)!;
const opt = (b: { fields: Field[] }, name: string, label: string) => f(b, name).options!.find((o) => o.label === label)!.id;
const rule = async (id: string) => cleanRules((await db.settings.get(RULES_KEY))?.value).find((r) => r.id === id)!;
const on = async (b: WorkBoard, when: When, then: Then[], at = now): Promise<BoardRule> => { const r = newRule(b.id, when, then); await saveRule(r); await switchRule(boss, r.id, true, at); return r; };
const make = (template = 'vehicles', scope: any = 'company') => saveWorkBoard(boss, { name: template, scope, fields: fromTemplate(TEMPLATES.find((t) => t.id === template)!, nid) });
const value = async (id: string, field: Field) => (await db.workItems.get(id))!.values[field.id];

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, sam, ola].map((p) => ({ ...p }))); });

describe('board automations', () => {
  it('adds a task when a choice changes, once, and again if it changes back and forth', async () => {
    const b = await make(), old = await addItem(boss, b.id, 'Old van'), van = await addItem(boss, b.id, 'Transit', { [f(b, 'Driver').id]: await refTo('person', 2), [f(b, 'Registration').id]: 'AB12 CDE' });
    const s = f(b, 'Status').id, off = opt(b, 'Status', 'Off the road'), road = opt(b, 'Status', 'On the road');
    await setItem(boss, old.id, { field: s, value: off });
    const r = await on(b, { kind: 'becomes', field: s, option: off }, [{ id: 'a', kind: 'task', title: 'Fix {{name}} ({{Registration}})', who: { person: f(b, 'Driver').id }, dueInDays: 2 }]);
    expect(await runBoardRules(boss, now)).toBe(0);
    await setItem(boss, van.id, { field: s, value: off });
    expect([await runBoardRules(boss, now), await runBoardRules(boss, now)]).toEqual([1, 0]);
    expect((await db.tasks.toArray()).map((t) => [t.title, t.assignee, t.dueDate, t.status])).toEqual([['Fix Transit (AB12 CDE)', 'Sam', '2026-12-30', 'Backlog']]);
    expect((await rule(r.id)).log[0].text).toBe('Transit: added a task for Sam');
    await setItem(boss, van.id, { field: s, value: road }); await runBoardRules(boss, now);
    await setItem(boss, van.id, { field: s, value: off }); await runBoardRules(boss, now);
    expect(await db.tasks.count()).toBe(2);
  });
  it('reminds before a date, again if the date moves, and not about finished things', async () => {
    const b = await make(), mot = f(b, 'MOT due').id, who = { person: f(b, 'Driver').id }, driver = { [f(b, 'Driver').id]: await refTo('person', 2) };
    const soon = await addItem(boss, b.id, 'Soon', { ...driver, [mot]: '2026-12-29' }), past = await addItem(boss, b.id, 'Past', { ...driver, [mot]: '2026-12-01' });
    await addItem(boss, b.id, 'Later', { ...driver, [mot]: '2027-02-01' }); await addItem(boss, b.id, 'Sold', { ...driver, [mot]: '2026-12-29', [f(b, 'Status').id]: opt(b, 'Status', 'Sold') });
    await on(b, { kind: 'date', field: mot, days: 3 }, [{ id: 'a', kind: 'tell', who, text: '{{name}} is due on {{MOT due}}.' }]);
    // One already inside its three days still gets its reminder. One that's gone doesn't.
    expect(await runBoardRules(boss, now)).toBe(1);
    const c = await db.workComments.toArray();
    expect([c.length, c[0].itemId, c[0].to!.map((x) => x.name), c[0].text]).toEqual([1, soon.id, ['Sam'], 'Soon is due on 29/12/2026.']);
    await setItem(boss, past.id, { field: mot, value: '2026-12-30' });
    expect(await runBoardRules(boss, now)).toBe(1);
    expect(await runBoardRules(boss, new Date('2027-01-29T10:00:00'))).toBe(1);
  });
  it('adds to another board, linked to the same thing', async () => {
    const vans = await make(), cols = (more: any[]) => fromColumns([['Status', 'status', ['New:grey', 'Failed:red', 'Done:!green']], ['Van', 'item', '>v'], ...more], nid, () => vans.id);
    const checks = await saveWorkBoard(boss, { name: 'Checks', scope: 'company', fields: cols([]) }), repairs = await saveWorkBoard(boss, { name: 'Repairs', scope: 'company', fields: cols([['Cost', 'money']]) });
    const van = await addItem(boss, vans.id, 'Transit'), check = await addItem(boss, checks.id, 'Brakes', { [f(checks, 'Van').id]: { id: van.id, name: 'Transit' } });
    await on(checks, { kind: 'becomes', field: f(checks, 'Status').id, option: opt(checks, 'Status', 'Failed') }, [{ id: 'a', kind: 'add', boardId: repairs.id, name: 'Repair: {{name}}' }]);
    await setItem(boss, check.id, { field: f(checks, 'Status').id, value: opt(checks, 'Status', 'Failed') });
    await runBoardRules(boss, now);
    const made = (await db.workItems.where('boardId').equals(repairs.id).toArray())[0];
    expect([made.name, (made.values[f(repairs, 'Van').id] as any).id, made.auto, cleanItem(made, repairs.fields)!.auto]).toEqual(['Repair: Brakes', van.id, true, true]);
  });
  it('sets a date and a choice', async () => {
    const b = await make('software'), i = await addItem(boss, b.id, 'Login'), s = f(b, 'Status').id;
    await on(b, { kind: 'becomes', field: s, option: opt(b, 'Status', 'In progress') }, [{ id: 'a', kind: 'date', field: f(b, 'Starts').id, days: 0 }, { id: 'b', kind: 'choose', field: f(b, 'Type').id, option: opt(b, 'Type', 'Chore') }]);
    await setItem(boss, i.id, { field: s, value: opt(b, 'Status', 'In progress') });
    await runBoardRules(boss, now);
    expect([await value(i.id, f(b, 'Starts')), await value(i.id, f(b, 'Type'))]).toEqual(['2026-12-28', opt(b, 'Type', 'Chore')]);
  });
  it('asks before a flood, and stops two that set each other off', async () => {
    const b = await make('bugs');
    const r = await on(b, { kind: 'added' }, [{ id: 'a', kind: 'task', title: '{{name}}', dueInDays: 0 }]);
    for (let i = 0; i <= SURGE; i++) await addItem(boss, b.id, `Bug ${i}`);
    expect(await runBoardRules(boss, now)).toBe(0);
    expect((await rule(r.id)).held).toHaveLength(SURGE + 1);
    await settleRule(boss, r.id, true, now);
    expect([await db.tasks.count(), (await rule(r.id)).held.length, await runBoardRules(boss, now)]).toEqual([SURGE + 1, 0, 0]);
    await removeRule(r.id);
    const s = f(b, 'Status').id, x = opt(b, 'Status', 'New'), y = opt(b, 'Status', 'Fixing'), i = await addItem(boss, b.id, 'Loop');
    const one = await on(b, { kind: 'becomes', field: s, option: y }, [{ id: 'a', kind: 'choose', field: s, option: x }]);
    await on(b, { kind: 'becomes', field: s, option: x }, [{ id: 'a', kind: 'choose', field: s, option: y }]);
    await setItem(boss, i.id, { field: s, value: y });
    for (let k = 0; k < 20; k++) await runBoardRules(boss, now);
    const log = (await rule(one.id)).log;
    expect(log.filter((l) => !l.bad).length).toBeLessThanOrEqual(PER_DAY);
  });
  it('doesn’t let two boards fill each other up', async () => {
    const a = await make('bugs'), b = await make('software');
    await on(a, { kind: 'added' }, [{ id: 'x', kind: 'add', boardId: b.id, name: '{{name}}' }]); await on(b, { kind: 'added' }, [{ id: 'x', kind: 'add', boardId: a.id, name: '{{name}}' }]);
    await addItem(boss, a.id, 'One');
    for (let k = 0; k < 5; k++) await runBoardRules(boss, now);
    expect(await db.workItems.count()).toBe(2);
    // The same through a choice every new item starts with: it stops at the day's limit.
    const s = f(a, 'Status').id, first = f(a, 'Status').options![0].id;
    const r = await on(a, { kind: 'becomes', field: s, option: first }, [{ id: 'x', kind: 'add', boardId: a.id, name: 'More' }]);
    await addItem(boss, a.id, 'Two');
    for (let k = 0; k < RULE_DAY + 20; k++) await runBoardRules(boss, now);
    expect((await rule(r.id)).enabled).toBe(false);
    expect(await db.workItems.count()).toBeLessThan(RULE_DAY + 10);
  });
  it('switches off, with the reason, when the board changes under it', async () => {
    const b = await make(), r = await on(b, { kind: 'becomes', field: f(b, 'Status').id, option: opt(b, 'Status', 'Off the road') }, [{ id: 'a', kind: 'tell', who: { person: f(b, 'Driver').id }, text: 'x' }]);
    await db.workBoards.update(b.id, { fields: b.fields.filter((x) => x.name !== 'Driver') });
    await runBoardRules(boss, now);
    expect([(await rule(r.id)).enabled, (await rule(r.id)).log[0].bad]).toEqual([false, true]);
    const c = await make('bugs'), q = await on(c, { kind: 'added' }, [{ id: 'a', kind: 'task', title: 'x', dueInDays: 0 }]);
    await deleteWorkBoard(boss, c.id); await runBoardRules(boss, now);
    expect((await rule(q.id)).log[0].text).toMatch(/gone/);
  });
  it('does all of it or none of it', async () => {
    const b = await make('bugs'), to = await make('software'), r = await on(b, { kind: 'added' }, [{ id: 'a', kind: 'task', title: 'x', dueInDays: 0 }, { id: 'b', kind: 'add', boardId: to.id, name: '{{name}}' }]);
    await addItem(boss, b.id, 'One');
    const hook = () => { throw new Error('disk full'); };
    db.workItems.hook('creating').subscribe(hook);
    try { await runBoardRules(boss, now); } finally { db.workItems.hook('creating').unsubscribe(hook); }
    expect([await db.tasks.count(), (await rule(r.id)).enabled, (await rule(r.id)).log[0].text]).toEqual([0, false, 'Switched off: disk full']);
  });
  it('doesn’t tell people who can’t open the board, or make up who it’s for', async () => {
    const b = await make('vehicles', 'Finance'), r = await on(b, { kind: 'added' }, [{ id: 'a', kind: 'tell', who: { staff: await refTo('person', 2) }, text: 'Hi' }, { id: 'b', kind: 'task', who: { person: f(b, 'Driver').id }, title: 'x', dueInDays: 0 }]);
    await addItem(boss, b.id, 'Van'); await runBoardRules(boss, now);
    expect(await db.workComments.count()).toBe(0);
    expect((await db.tasks.toArray())[0].projectId).toBe('operations');
    expect((await rule(r.id)).log[0].text).toMatch(/couldn’t tell Sam.*task for Mia, as nobody/);
  });
  it('only runs where it was switched on', async () => {
    const b = await make('bugs'), r = await on(b, { kind: 'added' }, [{ id: 'a', kind: 'task', title: 'x', dueInDays: 0 }]);
    await db.settings.put({ key: RULES_KEY, value: [{ ...(await rule(r.id)), deviceId: 'other' }], updatedAt: '' });
    await addItem(boss, b.id, 'One');
    expect([await runBoardRules(boss, now), await db.tasks.count()]).toEqual([0, 0]);
  });
  it('knows when something was last due', () => {
    const wk = (on: number, t: string) => lastDue({ kind: 'every', unit: 'week', on, name: '' }, t), mo = (on: number, t: string) => lastDue({ kind: 'every', unit: 'month', on, name: '' }, t);
    // 28 December 2026 is a Monday.
    expect([wk(1, '2026-12-28'), wk(2, '2026-12-28'), wk(0, '2026-12-28')]).toEqual(['2026-12-28', '2026-12-22', '2026-12-27']);
    expect([mo(1, '2027-01-01'), mo(15, '2027-01-14'), mo(31, '2027-02-28'), mo(31, '2027-02-27'), mo(30, '2028-02-29'), mo(31, '2027-03-30')]).toEqual(['2027-01-01', '2026-12-15', '2027-02-28', '2027-01-31', '2028-02-29', '2027-02-28']);
  });
  it('adds repeating work on its day, once, and catches up once', async () => {
    const b = await make(), when: When = { kind: 'every', unit: 'week', on: 1, name: 'Van check, {{date}}', dueIn: 2 };
    const r = await on(b, when, [{ id: 'a', kind: 'task', title: 'Do {{name}}', dueInDays: 1 }]);
    const names = async () => (await db.workItems.toArray()).map((i) => [i.name, i.values[f(b, 'MOT due').id], i.auto]).sort();
    // Switched on on a Monday: the first is next Monday's.
    expect([await runBoardRules(boss, now), await runBoardRules(boss, new Date('2027-01-03T10:00:00'))]).toEqual([0, 0]);
    expect([await runBoardRules(boss, new Date('2027-01-05T10:00:00')), await runBoardRules(boss, new Date('2027-01-05T11:00:00'))]).toEqual([1, 0]);
    expect(await names()).toEqual([['Van check, 4 January 2027', '2027-01-06', true]]);
    expect((await db.tasks.toArray()).map((t) => t.title)).toEqual(['Do Van check, 4 January 2027']);
    // Closed for a month: one, for the latest Monday.
    expect([await runBoardRules(boss, new Date('2027-02-09T10:00:00')), await runBoardRules(boss, new Date('2027-02-09T10:01:00'))]).toEqual([1, 0]);
    expect((await names()).map((x) => x[0])).toEqual(['Van check, 4 January 2027', 'Van check, 8 February 2027']);
    // A clock put back doesn't add it again.
    expect(await runBoardRules(boss, new Date('2027-01-20T10:00:00'))).toBe(0);
    expect((await rule(r.id)).log).toHaveLength(2);
    const p = (w: any, then: Then[] = []) => ruleProblem({ when: w, then }, b, [{ board: b, items: [] }]);
    expect([p({ ...when, name: 'x' }), p({ ...when, name: ' ' }), p({ ...when, name: '{{Driver}}' }), p({ ...when, on: 7 }), p({ ...when, unit: 'month', on: 0 }), p({ ...when, dueIn: -1 }), p(when, [{ id: 'a', kind: 'add', boardId: b.id, name: 'x' }])]).toEqual([null, expect.stringMatching(/what to add/), expect.stringMatching(/Driver/), expect.stringMatching(/day/), expect.stringMatching(/day/), expect.stringMatching(/365/), expect.stringMatching(/never stop/)]);
    expect(sayWhen(when, b)).toBe('Every Monday, add “Van check, {{date}}”, due 2 days later');
  });
  it('is off after a backup is restored', async () => {
    const b = await make('bugs'), r = await on(b, { kind: 'added' }, [{ id: 'a', kind: 'task', title: 'x', dueInDays: 0 }]);
    const settings = await db.settings.toArray();
    await restoreSnapshot({ format: '', formatVersion: 1, createdAt: '', tables: { settings }, local: {} } as any);
    expect((await rule(r.id)).enabled).toBe(false);
  });
  it('says what’s missing, and what it does in words', () => {
    const b = cleanBoard({ id: 'b', name: 'V', scope: 'company', fields: fromTemplate(TEMPLATES.find((t) => t.id === 'vehicles')!, nid) })!, boards = [{ board: b, items: [] as WorkItem[] }], due = f(b, 'MOT due').id;
    const p = (when: When, then: any[]) => ruleProblem({ when, then }, b, boards);
    expect([p({ kind: 'added' }, []), p({ kind: 'added' }, [{ id: 'a', kind: 'add', boardId: 'b', name: 'x' }]), p({ kind: 'added' }, [{ id: 'a', kind: 'task', title: '{{Nope}}', dueInDays: 1 }]), p({ kind: 'date', field: due, days: 3 }, [{ id: 'a', kind: 'date', field: due, days: 2 }]), p({ kind: 'date', field: due, days: 1.5 }, []), p({ kind: 'date', field: due, days: 3 }, [{ id: 'a', kind: 'date', field: due, days: 365 }])]).toEqual([expect.stringMatching(/something/), expect.stringMatching(/never stop/), expect.stringMatching(/Nope/), expect.stringMatching(/again/), expect.stringMatching(/whole/), null]);
    for (const s of starters(b)) { expect(ruleProblem(s, b, boards)).toBeNull(); expect(sayThen(s.then[0], b, boards)).not.toMatch(/gone/); }
    expect([sayWhen({ kind: 'date', field: due, days: 1 }, b), sayWhen({ kind: 'date', field: due, days: -2 }, b)]).toEqual(['1 day before MOT due', '2 days after MOT due']);
    expect(fill('{{ name }} {{registration}}!', b, { id: 'i', boardId: 'b', name: 'Van', values: { [f(b, 'Registration').id]: 'AB1' } } as any)).toBe('Van AB1!');
    expect(cleanRules([null, 3, { id: 'x' }, 'a'])).toEqual([]);
    expect(matching({ kind: 'date', field: due, days: 0 }, b, [{ id: 'i', boardId: 'b', name: 'V', values: {} } as any], '2026-12-28')).toEqual([]);
  });
});

describe('all projects', () => {
  const b = cleanBoard({ id: 'p', name: 'Projects', scope: 'company', fields: fromTemplate(TEMPLATES[1], nid) })!;
  const costs = cleanBoard({ id: 'c', name: 'Materials', scope: 'company', fields: fromColumns([['Site', 'item', '>p'], ['Also for', 'item', '>p'], ['Cost', 'money']], nid, () => 'p') })!;
  const item = (name: string, v: Record<string, any>): WorkItem => cleanItem({ id: name, boardId: 'p', name, values: Object.fromEntries(Object.entries(v).map(([k, x]) => [f(b, k).id, k === 'Status' ? opt(b, 'Status', x) : x])) }, b.fields)!;
  const cost = (id: string, to: string, n: number, twice = false): WorkItem => cleanItem({ id, boardId: 'c', name: id, values: { [f(costs, 'Site').id]: { id: to, name: to }, ...(twice ? { [f(costs, 'Also for').id]: { id: to, name: to } } : {}), [f(costs, 'Cost').id]: n } }, costs.fields)!;
  const items = [
    item('Fine', { Status: 'On track', Starts: '2026-12-01', 'Finish by': '2027-02-01', Progress: 40, Budget: 1000 }),
    item('Late', { Status: 'On track', 'Finish by': '2026-12-27', Progress: 90 }),
    item('Over', { Status: 'On track', 'Finish by': '2027-02-01', Budget: 500 }),
    item('Behind', { Status: 'On track', Starts: '2026-12-01', 'Finish by': '2026-12-31', Progress: 10 }),
    item('Undated', { Status: 'Planned' }),
    item('Finished', { Status: 'Finished', 'Finish by': '2026-01-01', Budget: 100 }),
  ];
  const list = projects([{ board: b, items }, { board: costs, items: [cost('a', 'Over', 400), cost('b', 'Over', 200.5, true), cost('c', 'Fine', 100)] }], '2026-12-28');
  const at = (name: string) => list.find((p) => p.item.name === name)!;
  it('puts the ones that need somebody first, and says why', () => {
    expect(list.map((p) => [p.item.name, p.health])).toEqual([['Late', 'attention'], ['Over', 'attention'], ['Behind', 'watch'], ['Undated', 'watch'], ['Fine', 'ok'], ['Finished', 'done']]);
    expect([at('Late').why, at('Over').why, at('Behind').why, at('Undated').why]).toEqual([['1 day late'], ['£101 over budget'], ['10% done with 90% of the time gone'], ['no deadline set']]);
  });
  it('adds up linked costs once, against the same projects’ budgets', () => {
    expect([at('Over').spent, at('Fine').spent, at('Late').spent]).toEqual([600.5, 100, 0]);
    expect(portfolioTotals(list)).toEqual({ count: { attention: 2, watch: 2, ok: 1, done: 1 }, budget: 1600, spent: 700.5, budgeted: 3 });
    expect(portfolioRows(list, (r) => r.name)[2].slice(0, 4)).toEqual(['Over', 'Projects', 'Needs attention', '£101 over budget']);
  });
  it('leaves out boards that aren’t projects, and says nothing’s known when it isn’t', () => {
    const vans = cleanBoard({ id: 'v', name: 'V', scope: 'company', fields: fromTemplate(TEMPLATES.find((t) => t.id === 'vehicles')!, nid) })!;
    expect(projects([{ board: vans, items: [{ id: 'x', boardId: 'v', name: 'x', values: {} } as any] }], '2026-12-28')).toEqual([]);
    expect(projects([{ board: b, items: [items[0]] }], '2026-12-28')[0].spent).toBeUndefined();
  });
});
