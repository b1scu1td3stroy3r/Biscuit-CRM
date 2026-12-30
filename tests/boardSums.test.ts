import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { addsUp, addTo, allWrong, cleanChecks, cleanSums, makes, NeedsMore, sayDays, saySum, Sum, sumsProblem, typed, workOut, wrongWith } from '../packages/storage/src/boardSums';
import { APPS } from '../packages/storage/src/boardApps';
import { newRule, runBoardRules, saveRule, switchRule } from '../packages/storage/src/boardRules';
import { sumFields } from '../packages/storage/src/dashboards';
import { plannedOn } from '../packages/storage/src/estimates';
import { projects } from '../packages/storage/src/portfolio';
import { readAnswers, TeamForm } from '../packages/storage/src/teamForms';
import { saveTeamForm, sendForm } from '../packages/storage/src/teamFormStore';
import { collectWork } from '../packages/storage/src/workload';
import { addItem, loadWorkBoards, makeApp, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { cleanBoard, Field, isLate, MAX_FIELDS, showValue, toRows, totals, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';

const mia = { id: 1, name: 'Mia', department: 'MD', tier: 'Director', status: 'Active' } as unknown as EmployeeProfile;
const sam = { id: 2, name: 'Sam', department: 'Sales', tier: 'Staff', status: 'Active' } as unknown as EmployeeProfile;
const TODAY = '2026-03-10';
const f = (id: string, type: Field['type'], more: Partial<Field> = {}): Field => ({ id, name: id, type, ...more });
const status = f('s', 'status', { options: [{ id: 'todo', label: 'To do', tone: 'grey' }, { id: 'failed', label: 'Failed', tone: 'red' }, { id: 'done', label: 'Done', tone: 'green', done: true }] });
const board = (id: string, fields: Field[], sums: any[] = [], checks: any = {}) => cleanBoard({ id, name: id, scope: 'company', fields, sums, checks, createdAt: '', updatedAt: '', updatedBy: '' })!;
const item = (boardId: string, id: string, values: WorkItem['values'] = {}): WorkItem => ({ id, boardId, name: id, values, createdAt: '', updatedAt: '' });
const run = (boards: [WorkBoard, WorkItem[]][], today = TODAY) => workOut(boards.map(([b, items]) => ({ board: b, items })), today);
const two = (op: string, a: string, b: string, id = 'x') => ({ id, name: id, kind: 'two', op, a, b });
const one = (sum: any, fields: Field[], values: WorkItem['values'], today?: string) => { const [r] = run([[board('b', fields, [sum]), [item('b', 'i', values)]]], today); const c = r.board.fields.find((x) => x.id === sum.id)!; return c.broken ?? r.items[0].values[sum.id]; };

const kept = new Map<string, string>();
(globalThis as any).localStorage ??= { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...mia }, { ...sam }]); });

describe('two columns together', () => {
  const fields = [f('n', 'number'), f('m', 'money'), f('m2', 'money'), f('h', 'hours'), f('p', 'percent'), f('d', 'date')];
  it('adds, takes away, multiplies and divides, to the penny', () => {
    const v = { n: 3, m: 19.99, m2: 0.1, h: 1.5, p: 20 };
    expect([one(two('times', 'n', 'm'), fields, v), one(two('add', 'm', 'm2'), fields, v), one(two('take', 'm2', 'm'), fields, v), one(two('divide', 'm', 'n'), fields, v), one(two('times', 'h', 'm'), fields, v), one(two('times', 'p', 'm'), fields, v)]).toEqual([59.97, 20.09, -19.89, 6.66, 29.99, 4]);
    expect(one(two('times', 'm', 'n'), fields, { m: 1.005, n: 1 })).toBe(1.01);
  });
  it('is blank, not nought, when something’s missing or can’t be divided', () => {
    expect([one(two('add', 'n', 'm'), fields, { n: 1 }), one(two('divide', 'm', 'n'), fields, { m: 5, n: 0 }), one(two('times', 'n', 'm'), fields, { n: 1e9, m: 1e9 })]).toEqual([undefined, undefined, undefined]);
    expect(one(two('take', 'n', 'n'), fields, { n: 2 })).toBe(0);
  });
  it('only makes things that mean something', () => {
    expect([makes('times', 'money', 'money'), makes('add', 'money', 'hours'), makes('add', 'money', 'percent'), makes('divide', 'number', 'money'), makes('times', 'percent', 'percent'), makes('add', 'date' as any, 'number')]).toEqual([null, null, null, null, null, null]);
    expect([makes('divide', 'money', 'money'), makes('divide', 'money', 'hours'), makes('times', 'number', 'hours'), makes('add', 'number', 'money'), makes('times', 'money', 'percent')]).toEqual(['number', 'money', 'hours', 'money', 'money']);
    expect(one(two('times', 'm', 'm2'), fields, { m: 1, m2: 1 })).toMatch(/can’t be put together/);
  });
  it('says so when a column it uses has gone, and never uses another sum', () => {
    expect(one(two('add', 'n', 'gone'), fields, { n: 1 })).toMatch(/has gone/);
    const [r] = run([[board('b', fields, [two('add', 'n', 'n', 'a'), two('add', 'a', 'n', 'b2'), two('add', 'c', 'c', 'c')]), [item('b', 'i', { n: 1 })]]]);
    expect(r.board.fields.slice(-3).map((x) => !!x.broken)).toEqual([false, true, true]);
  });
});

describe('dates', () => {
  const fields = [f('d', 'date')], plus = (n: number, unit: string) => ({ id: 'x', name: 'x', kind: 'plus', a: 'd', n, unit }), days = (way: string) => ({ id: 'x', name: 'x', kind: 'days', a: 'd', way });
  it('months end where the month does', () => {
    expect([addTo('2026-01-31', 1, 'month'), addTo('2028-01-31', 1, 'month'), addTo('2026-03-31', -1, 'month'), addTo('2026-12-15', 12, 'month'), addTo('2026-02-28', 1, 'day'), addTo('2026-01-01', -1, 'day'), addTo('2026-10-25', 1, 'day')]).toEqual(['2026-02-28', '2028-02-29', '2026-02-28', '2027-12-15', '2026-03-01', '2025-12-31', '2026-10-26']);
    expect([one(plus(12, 'month'), fields, { d: '2026-01-05' }), one(plus(1, 'day'), fields, {})]).toEqual(['2027-01-05', undefined]);
  });
  it('counts days to and from, and says them properly', () => {
    expect([one(days('until'), fields, { d: '2026-03-15' }), one(days('since'), fields, { d: '2026-03-15' }), one(days('until'), fields, { d: TODAY }), one(days('until'), fields, {}), one(days('until'), fields, { d: '2026-03-30' }, '2026-03-28')]).toEqual([5, -5, 0, undefined, 2]);
    expect([sayDays(1, 'until'), sayDays(-3, 'until'), sayDays(0, 'since'), sayDays(-2, 'since')]).toEqual(['1 day', '3 days ago', 'Today', 'In 2 days']);
  });
  it('one that’s the deadline makes things late, unless a typed one is', () => {
    const sum = { ...plus(1, 'month'), deadline: true };
    const [r] = run([[board('b', [f('d', 'date'), status], [sum, { ...sum, id: 'y' }]), [item('b', 'i', { d: '2026-01-05' })]]]);
    expect([isLate(r.board, r.items[0], TODAY), r.board.fields.filter((x) => x.deadline).map((x) => x.id)]).toEqual([true, ['x']]);
    const [t] = run([[board('b', [f('d', 'date', { deadline: true })], [sum]), []]]);
    expect(t.board.fields.filter((x) => x.deadline).map((x) => x.id)).toEqual(['d']);
  });
});

describe('from another board', () => {
  const vans = (sums: any[]) => board('vans', [f('budget', 'money')], sums), jobs = board('jobs', [status, f('van', 'item', { boardId: 'vans' }), f('cost', 'money'), f('qty', 'number'), f('on', 'date')], [two('times', 'cost', 'qty', 'line')]);
  const link = (id: string) => ({ id, name: id }), get = (what: string, of?: string, more = {}) => ({ id: 'x', name: 'x', kind: 'linked', board: 'jobs', link: 'van', what, of, ...more });
  const its = [item('jobs', 'j1', { van: link('a'), cost: 10.1, qty: 2, on: '2026-01-02', s: 'done' }), item('jobs', 'j2', { van: link('a'), cost: 20.2, qty: 1, on: '2026-02-02', s: 'todo' }), item('jobs', 'j3', { van: link('b') }), item('jobs', 'j4', { cost: 99 })];
  const got = (sum: any, extra: any[] = []) => { const r = run([[vans([sum, ...extra]), ['a', 'b', 'c'].map((x) => item('vans', x, { budget: 50 }))], [jobs, its]])[0]; return r.board.fields.find((x) => x.id === sum.id)!.broken ?? r.items.map((i) => i.values[sum.id]); };
  it('counts, adds up, and finds the least and most', () => {
    expect(got(get('count'))).toEqual([2, 1, 0]);
    // b has a job with no cost, so what it's cost isn't known. c has none, so it's cost nothing.
    expect(got(get('total', 'cost'))).toEqual([30.3, undefined, 0]);
    expect(got(get('average', 'cost'))).toEqual([15.15, undefined, undefined]);
    expect(got(get('lowest', 'on'))).toEqual(['2026-01-02', undefined, undefined]);
    expect(got(get('highest', 'on'))).toEqual(['2026-02-02', undefined, undefined]);
    expect(got(get('count', undefined, { open: true }))).toEqual([1, 1, 0]);
    expect(got(get('total', 'cost', { open: true }))).toEqual([20.2, undefined, 0]);
  });
  it('can add up something worked out there, and be used by a sum here', () => {
    expect(got(get('total', 'line'))).toEqual([40.4, undefined, 0]);
    const spent = { ...get('total', 'cost'), id: 'spent' };
    expect(got(two('take', 'budget', 'spent'), [spent])).toEqual([19.7, undefined, 50]);
    expect(got({ id: 'x', name: 'x', kind: 'plus', a: 'last', n: 12, unit: 'month' }, [{ ...get('highest', 'on'), id: 'last' }])).toEqual(['2027-02-02', undefined, undefined]);
  });
  it('can’t go round in a circle', () => {
    const a = board('a', [f('l', 'item', { boardId: 'b' }), f('n', 'number')], [{ id: 't1', name: 't1', kind: 'linked', board: 'b', link: 'l', what: 'total', of: 't2' }, two('add', 't1', 'n', 'u')]);
    const b = board('b', [f('l', 'item', { boardId: 'a' }), f('n', 'number')], [{ id: 't2', name: 't2', kind: 'linked', board: 'a', link: 'l', what: 'total', of: 'u' }]);
    const r = run([[a, [item('a', 'x', { n: 1 })]], [b, [item('b', 'y', { n: 1 })]]]);
    expect(r.flatMap((x) => x.board.fields.filter((c) => c.calc).map((c) => !!c.broken))).toEqual([true, true, true]);
  });
  it('two totals can’t each be of the other', () => {
    const side = (id: string, other: string) => board(id, [f('l', 'item', { boardId: other })], [{ id: `t${id}`, name: 't', kind: 'linked', board: other, link: 'l', what: 'total', of: `t${other}` }]);
    expect(run([[side('a', 'b'), [item('a', 'x', { l: link('y') })]], [side('b', 'a'), [item('b', 'y', { l: link('x') })]]]).map((x) => x.board.fields.at(-1)!.broken)).toEqual(['It adds up something that’s added up already.', 'It adds up something that’s added up already.']);
  });
  it('percentages can be averaged, but not added up', () => {
    const p = board('jobs', [f('van', 'item', { boardId: 'vans' }), f('pc', 'percent')]), its2 = [item('jobs', 'j', { van: link('a'), pc: 50 }), item('jobs', 'k', { van: link('a'), pc: 100 })];
    const r = run([[vans([get('total', 'pc'), { ...get('average', 'pc'), id: 'av', name: 'av' }]), [item('vans', 'a')]], [p, its2]])[0];
    expect([r.board.fields.at(-2)!.broken, r.items[0].values.av]).toEqual(['That column can’t be added up that way.', 75]);
  });
  it('an answer that no longer applies doesn’t linger when it’s worked out again', () => {
    const [r] = run([[board('b', [f('n', 'number')], [two('add', 'n', 'n')]), [item('b', 'i', { n: 1 })]]]);
    const { n: _n, ...rest } = r.items[0].values;
    const [again] = workOut([{ board: r.board, items: [{ ...r.items[0], values: rest }] }], TODAY);
    expect([rest.x, again.items[0].values.x, again.board.fields.length]).toEqual([2, undefined, 2]);
  });
  it('says so if the board isn’t shared, or the link’s gone, and gives no answer', () => {
    const only = run([[vans([get('total', 'cost')]), [item('vans', 'a')]]])[0];
    expect([only.board.fields.at(-1)!.broken, only.items[0].values.x]).toEqual(['The board it uses has gone, or isn’t shared with you.', undefined]);
    expect(run([[vans([{ ...get('count'), link: 'cost' }]), []], [jobs, its]])[0].board.fields.at(-1)!.broken).toMatch(/linked any more/);
    expect(got(get('total', 'on'))).toMatch(/added up that way/);
  });
  it('is quick with a lot in it', () => {
    const many = Array.from({ length: 5000 }, (_, i) => item('jobs', `j${i}`, { van: link(`v${i % 2000}`), cost: 1, qty: 2 })), t = performance.now();
    const r = run([[vans([get('total', 'line')]), Array.from({ length: 2000 }, (_, i) => item('vans', `v${i}`))], [jobs, many]]);
    expect([r[0].items[0].values.x, performance.now() - t < 1500]).toEqual([6, true]);
  });
});

describe('what’s been saved', () => {
  it('is put into shape, and a kind from a newer version is kept', () => {
    const fields = [f('n', 'number')];
    expect(cleanSums([null, 5, { id: '__proto__', kind: 'two' }, { ...two('toString', 'n', 'n') }, { ...two('add', 'n', 'n'), junk: 1 }, two('add', 'n', 'n'), { ...two('add', 'n', 'n'), id: 'n' }, { id: 'p', kind: 'plus', a: 'n', n: 1.5, unit: 'day' }, { id: 'q', kind: 'plus', a: 'n', n: 99999, unit: 'day' }, { id: 'l', kind: 'linked', board: 'b', link: 'l', what: 'total' }], fields)).toEqual([two('add', 'n', 'n')]);
    const later = { id: 'z', name: 'Z', kind: 'map', of: 'n' };
    expect(cleanSums([later], fields)).toEqual([later]);
    expect(run([[board('b', fields, [later]), [item('b', 'i', { n: 1 })]]])[0].board.fields.at(-1)!.broken).toMatch(/newer version/);
    expect(cleanSums(Array.from({ length: 99 }, (_, i) => two('add', 'n', 'n', `s${i}`)), fields).length).toBe(MAX_FIELDS);
  });
  it('a rule whose choice has gone stops insisting, and doesn’t insist always', () => {
    const fields = [status, f('n', 'number'), f('t', 'text')];
    expect(cleanChecks({ n: { must: true, when: { field: 's', is: 'gone' } }, t: { must: true, when: { field: 's', is: 'failed' }, once: true, min: 3, later: 'x' }, s: { once: true }, gone: { must: true } }, fields)).toEqual({ t: { later: 'x', must: true, when: { field: 's', is: 'failed' }, once: true } });
    expect(cleanChecks({ n: { min: 'a', max: Infinity } }, fields)).toEqual({});
    expect(cleanChecks('x', fields)).toEqual({});
  });
  it('answers are never saved, and neither is a worked-out column as an ordinary one', async () => {
    const b = await saveWorkBoard(mia, { name: 'Parts', scope: 'company', fields: [f('q', 'number'), f('m', 'money')], sums: [two('times', 'q', 'm') as Sum] });
    const i = await addItem(mia, b.id, 'Bolt', { q: 4, m: 2.5 });
    const [seen] = await loadWorkBoards(mia);
    expect([seen.items[0].values.x, showValue(seen.board.fields[2], 10), totals(seen.board, seen.items).x, toRows(seen.board, seen.items)[1]]).toEqual([10, '£10.00', '£10.00', ['Bolt', 4, 2.5, 10]]);
    // Even if a screen hands back what it was shown.
    await saveWorkBoard(mia, { name: 'Parts 2', scope: 'company', fields: seen.board.fields }, b.id);
    await setItem(mia, i.id, { field: 'q', value: 5 });
    const raw = (await db.workBoards.get(b.id))!;
    expect([raw.fields.map((x) => x.id), raw.sums!.map((x) => x.id), (await db.workItems.get(i.id))!.values]).toEqual([['q', 'm'], ['x'], { q: 5, m: 2.5 }]);
    await expect(setItem(mia, i.id, { field: 'x', value: 1 })).rejects.toThrow(/no longer exists/);
    expect(typed(seen.board).map((x) => x.id)).toEqual(['q', 'm']);
  });
  it('a total from a board somebody can’t open isn’t shown to them', async () => {
    const vans = await saveWorkBoard(mia, { name: 'Vans', scope: 'company', fields: [] });
    const hr = await saveWorkBoard(mia, { name: 'Secret', scope: 'HR', fields: [f('v', 'item', { boardId: vans.id }), f('m', 'money')] });
    await saveWorkBoard(mia, { name: 'Vans', scope: 'company', fields: [], sums: [{ id: 'x', name: 'Spent', kind: 'linked', board: hr.id, link: 'v', what: 'total', of: 'm' }] }, vans.id);
    const van = await addItem(mia, vans.id, 'Van'); await addItem(mia, hr.id, 'Fine', { v: { id: van.id, name: 'Van' }, m: 300 });
    const see = async (me: EmployeeProfile) => (await loadWorkBoards(me)).find((b) => b.board.id === vans.id)!;
    expect([(await see(mia)).items[0].values.x, (await see(sam)).items[0].values.x]).toEqual([300, undefined]);
    // Without its IDs and times: those are random, and now and then have 300 in them.
    const { id: _i, boardId: _b, createdAt: _c, updatedAt: _u, ...kept } = (await db.workItems.get(van.id))!;
    expect(kept).toMatchObject({ name: 'Van' }); expect(JSON.stringify(kept)).not.toContain('300');
  });
  it('won’t save one that isn’t finished, and says which', async () => {
    const save = (sums: any[], fields = [f('q', 'number'), f('m', 'money'), f('m2', 'money'), f('d', 'date')]) => saveWorkBoard(mia, { name: 'B', scope: 'company', fields, sums });
    await expect(save([two('times', 'm', 'm2')])).rejects.toThrow(/^x: Those two/);
    await expect(save([{ ...two('add', 'q', 'q'), name: ' ' }])).rejects.toThrow(/name/);
    await expect(save([{ ...two('add', 'q', 'q'), name: 'Q' }])).rejects.toThrow(/same name/);
    await expect(save([{ id: 'x', name: 'x', kind: 'linked', board: '', link: '', what: 'count' }])).rejects.toThrow(/finished/);
    await expect(save([{ id: 'x', name: 'x', kind: 'plus', a: 'd', n: 0, unit: 'day' }])).rejects.toThrow(/how many/);
    await expect(save([two('add', 'q0', 'q0')], Array.from({ length: MAX_FIELDS }, (_, i) => f(`q${i}`, 'number')))).rejects.toThrow(/up to 30/);
    expect(await db.workBoards.count()).toBe(0);
  });
  it('someone who can’t open the other board can still change this one', () => {
    const b = board('b', [f('budget', 'money')], [{ id: 't', name: 't', kind: 'linked', board: 'hidden', link: 'l', what: 'total', of: 'm' }, two('take', 'budget', 't')]);
    expect(sumsProblem(b, [])).toBeNull();
    expect(saySum(b.sums![0], b, [])).toBe('From a board you can’t open');
  });
});

describe('what columns insist on', () => {
  const fields = [status, f('why', 'text'), f('serial', 'text'), f('score', 'number'), f('ok', 'tick')];
  const checks = { why: { must: true, when: { field: 's', is: 'failed' } }, serial: { once: true }, score: { min: 0, max: 10 } };
  const make = (c: any = checks) => saveWorkBoard(mia, { name: 'Checks', scope: 'company', fields, checks: c });
  const needs = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x) => x); expect(e).toBeInstanceOf(NeedsMore); return e as NeedsMore; };
  it('asks for what’s missing, then saves it all together', async () => {
    const b = await make(), i = await addItem(mia, b.id, 'Lathe');
    const e = await needs(setItem(mia, i.id, { field: 's', value: 'failed' }));
    expect([e.fields, e.message, (await db.workItems.get(i.id))!.values.s]).toEqual([['why'], 'why has to be filled in first.', 'todo']);
    await e.again({ why: 'Guard loose' });
    expect((await db.workItems.get(i.id))!.values).toEqual({ s: 'failed', why: 'Guard loose' });
    await expect(setItem(mia, i.id, { field: 'why', value: '' })).rejects.toThrow('why has to be filled in.');
    await setItem(mia, i.id, { field: 's', value: 'done' }); await setItem(mia, i.id, { field: 'why', value: '' });
  });
  it('asks when something’s added too, and adds it once', async () => {
    const b = await make({ why: { must: true }, ok: { must: true } });
    const e = await needs(addItem(mia, b.id, 'Drill'));
    expect(e.fields).toEqual(['why', 'ok']);
    expect(await db.workItems.count()).toBe(0);
    const again = await needs(e.again({ why: 'New' }) as Promise<unknown>);
    expect(again.fields).toEqual(['ok']);
    await again.again({ ok: true });
    expect((await db.workItems.toArray()).map((x) => [x.name, x.values])).toEqual([['Drill', { s: 'todo', why: 'New', ok: true }]]);
  });
  it('keeps numbers in range and names apart', async () => {
    const b = await make(), a = await addItem(mia, b.id, 'A', { serial: ' ab1 ' }), c = await addItem(mia, b.id, 'C');
    await expect(setItem(mia, a.id, { field: 'score', value: 11 })).rejects.toThrow('score can’t be more than 10.');
    await expect(setItem(mia, a.id, { field: 'score', value: -1 })).rejects.toThrow(/less than 0/);
    await setItem(mia, a.id, { field: 'score', value: 10 });
    await expect(setItem(mia, c.id, { field: 'serial', value: 'AB1' })).rejects.toThrow('serial “AB1” is already on A.');
    await expect(addItem(mia, b.id, 'D', { serial: 'ab1' })).rejects.toThrow(/already on A/);
    await setItem(mia, a.id, { field: 'serial', value: 'AB1' }); // its own
    await expect(make({ score: { min: 5, max: 1 } })).rejects.toThrow(/lowest is more/);
  });
  it('an old item that breaks a new rule is listed, and can still be worked on', async () => {
    const b = await make({}), i = await addItem(mia, b.id, 'Old', { s: 'failed', score: 50, serial: 'x' }), j = await addItem(mia, b.id, 'Twin', { serial: 'X' });
    await saveWorkBoard(mia, { name: 'Checks', scope: 'company', fields, checks }, b.id);
    await setItem(mia, i.id, { field: 'ok', value: true });
    const [seen] = await loadWorkBoards(mia), wrong = allWrong(seen.board, seen.items, showValue);
    expect([wrong.get(i.id), wrong.get(j.id)]).toEqual([['why has to be filled in.', 'score can’t be more than 10.', 'serial is the same as Twin.'], ['serial is the same as Old.']]);
  });
  it('without new rules given, the old ones stay', async () => {
    const b = await make(); await saveWorkBoard(mia, { name: 'Renamed', scope: 'company', fields }, b.id);
    expect((await db.workBoards.get(b.id))!.checks).toEqual(checks);
  });
  it('a form insists on it too, for what it asks', async () => {
    const b = await make({ why: { must: true }, serial: { once: true, must: true }, score: { max: 10 } });
    const form = { id: 'fm', boardId: b.id, name: 'Report', scope: 'company', questions: [{ field: 'why' }, { field: 'score' }], steps: [], createdAt: '', updatedAt: '', updatedBy: '' } as unknown as TeamForm;
    expect(readAnswers(form, b, { score: '11' }).problems).toEqual([{ field: 'why', why: 'This one’s needed.' }, { field: 'score', why: 'This can’t be more than 10.' }]);
    await saveTeamForm(mia, { ...form, questions: [{ field: 'why' }, { field: 'serial' }] });
    await expect(sendForm(sam, { id: 'i0', formId: 'fm', answers: { why: 'x' } })).rejects.toThrow(/needed/);
    await sendForm(sam, { id: 'i1', formId: 'fm', answers: { why: 'x', serial: 'A1' } });
    const twice = sendForm(sam, { id: 'i2', formId: 'fm', answers: { why: 'x', serial: 'a1' } });
    await expect(twice).rejects.toThrow('serial: that’s been used already.');
  });
  it('an automation isn’t stopped: what it adds is listed instead', async () => {
    const b = await make({ why: { must: true } }), from = await saveWorkBoard(mia, { name: 'From', scope: 'company', fields: [status] });
    const r = newRule(from.id, { kind: 'added' }, [{ id: 't', kind: 'add', boardId: b.id, name: '{{name}}' }]);
    await saveRule(r); await switchRule(mia, r.id, true);
    await addItem(mia, from.id, 'Check it'); await runBoardRules(mia);
    const seen = (await loadWorkBoards(mia)).find((x) => x.board.id === b.id)!;
    expect([seen.items.map((x) => x.name), allWrong(seen.board, seen.items, showValue).size]).toEqual([['Check it'], 1]);
  });
  it('only looks at what changed', () => {
    const b = board('b', fields, [], checks), i = item('b', 'i', { s: 'failed', score: 99 });
    expect(wrongWith(b, i, [], showValue, ['ok'])).toEqual([]);
    expect(wrongWith(b, i, [], showValue, ['s']).map((w) => w.field)).toEqual(['why']);
    expect(wrongWith(b, i, [], showValue).map((w) => w.field)).toEqual(['why', 'score']);
  });
});

describe('everywhere else', () => {
  it('an automation can go by a worked-out date, but can’t set one', async () => {
    const b = await saveWorkBoard(mia, { name: 'Vans', scope: 'company', fields: [f('last', 'date'), status], sums: [{ id: 'next', name: 'Next service', kind: 'plus', a: 'last', n: 12, unit: 'month' }] });
    const tell = newRule(b.id, { kind: 'date', field: 'next', days: 7 }, [{ id: 't', kind: 'task', title: '{{name}} on {{Next service}}', dueInDays: 1 }]);
    await saveRule(tell); await switchRule(mia, tell.id, true, new Date('2026-03-01T09:00'));
    await addItem(mia, b.id, 'White van', { last: '2025-03-15' });
    await runBoardRules(mia, new Date('2026-03-05T09:00')); expect(await db.tasks.count()).toBe(0);
    await runBoardRules(mia, new Date('2026-03-08T09:00'));
    expect((await db.tasks.toArray()).map((t) => t.title)).toEqual(['White van on 15/03/2026']);
    const set = newRule(b.id, { kind: 'added' }, [{ id: 't', kind: 'date', field: 'next', days: 7 }]);
    await saveRule(set); await expect(switchRule(mia, set.id, true)).rejects.toThrow(/Choose the date/);
  });
  it('a project’s costs aren’t counted twice', () => {
    const p = board('p', [status, f('due', 'date', { deadline: true }), { ...f('b', 'money'), name: 'Budget' }], [{ id: 'sp', name: 'Spent', kind: 'linked', board: 'm', link: 'l', what: 'total', of: 'tot' }]);
    const m = board('m', [f('l', 'item', { boardId: 'p' }), { ...f('each', 'money'), name: 'Cost each' }, f('q', 'number')], [{ ...two('times', 'each', 'q', 'tot'), name: 'Total cost' }, { ...two('divide', 'each', 'q', 'per'), name: 'Cost per' }]);
    const r = run([[p, [item('p', 'x', { b: 100 })]], [m, [item('m', 'y', { l: { id: 'x', name: 'x' }, each: 10, q: 3 })]]]);
    expect([projects(r, TODAY)[0].spent, r[0].items[0].values.sp]).toEqual([30, 30]);
  });
  it('workload and estimates only use hours somebody typed', () => {
    const b = board('b', [f('who', 'person'), f('n', 'number'), f('d', 'date', { deadline: true })], [{ id: 'h', name: 'h', kind: 'linked', board: 'c', link: 'l', what: 'total', of: 'hh' }]), c = board('c', [f('l', 'item', { boardId: 'b' }), f('hh', 'hours')]);
    const r = run([[b, [item('b', 'x')]], [c, [item('c', 'y', { l: { id: 'x', name: 'x' }, hh: 5 })]]]);
    expect(r[0].items[0].values.h).toBe(5);
    expect([collectWork({ people: [], jobs: [], tasks: [], boards: r, find: () => undefined }), plannedOn(r[0].board, r[0].items[0])]).toEqual([[], undefined]);
  });
  it('charts and totals leave out what doesn’t add up', () => {
    const [r] = run([[board('b', [f('n', 'number'), f('m', 'money'), f('d', 'date')], [two('times', 'n', 'm', 'yes'), two('divide', 'm', 'n', 'no'), { id: 'days', name: 'days', kind: 'days', a: 'd', way: 'until' }, two('add', 'n', 'gone', 'broken')]), [item('b', 'i', { n: 2, m: 10, d: TODAY })]]]);
    expect([sumFields(r.board).map((x) => x.id), Object.keys(totals(r.board, r.items)), r.board.fields.map(addsUp)]).toEqual([['n', 'm', 'yes'], ['n', 'm', 'yes'], [true, true, true, true, false, false, false]]);
    expect(showValue(r.board.fields.find((x) => x.id === 'days')!, 0)).toBe('Today');
  });
});

describe('ready-made apps', () => {
  it('every sum and rule in them works', async () => {
    let sums = 0, checks = 0;
    for (const a of APPS) {
      const { boards } = await makeApp(mia, a, 'company'), seen = (await loadWorkBoards(mia)).filter((b) => boards.some((x) => x.id === b.board.id));
      a.boards.forEach((d, n) => { expect(boards[n].sums?.map((s) => s.name), d.name).toEqual(d.sums?.map((s) => s.name)); expect(Object.keys(boards[n].checks ?? {}).length, d.name).toBe(Object.keys(d.checks ?? {}).length); sums += d.sums?.length ?? 0; checks += Object.keys(d.checks ?? {}).length; });
      expect(seen.flatMap((b) => b.board.fields.filter((x) => x.broken).map((x) => x.name)), a.name).toEqual([]);
      for (const t of [db.workBoards, db.workApps]) await t.clear();
    }
    expect([sums, checks]).toEqual([7, 8]);
  });
  it('leaving out a board leaves out what used it', async () => {
    const { boards } = await makeApp(mia, APPS.find((a) => a.id === 'building')!, 'company', undefined, { without: ['m'] });
    expect(boards.every((b) => !b.sums)).toBe(true);
  });
  it('a site’s budget left follows its materials', async () => {
    const { boards } = await makeApp(mia, APPS.find((a) => a.id === 'building')!, 'company'), [site, mats] = boards, id = (b: WorkBoard, n: string) => b.fields.find((x) => x.name === n)!.id;
    const s = await addItem(mia, site.id, 'Mill Lane', { [id(site, 'Budget')]: 1000 });
    await addItem(mia, mats.id, 'Bricks', { [id(mats, 'Site')]: { id: s.id, name: s.name }, [id(mats, 'Cost')]: 250.5 });
    const b = (await loadWorkBoards(mia)).find((x) => x.board.id === site.id)!;
    expect(b.board.fields.filter((x) => x.calc).map((x) => [x.name, showValue(x, b.items[0].values[x.id])])).toEqual([['Materials so far', '£250.50'], ['Budget left', '£749.50']]);
  });
});
