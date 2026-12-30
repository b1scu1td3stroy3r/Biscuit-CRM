import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { saveGoal, updateMyGoal } from '../packages/storage/src/management';
import { endOrgGoal, goalTree, howFar, putUnder, saveOrgGoal, sayHow, timeGone } from '../packages/storage/src/orgGoals';
import { folderOf } from '../packages/storage/src/sync/folders';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const p = (id: number, name: string, o: Partial<EmployeeProfile> = {}): EmployeeProfile => ({ id, name, role: '', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...o });
const dir = p(1, 'Di', { tier: 'Director', department: 'MD' }), man = p(2, 'Mo', { tier: 'Manager' }), ann = p(3, 'Ann', { primaryManagerId: 2 } as any), bob = p(4, 'Bob', { department: 'Operations' }), other = p(5, 'Oz', { tier: 'Manager', department: 'Operations' });
const T = '2026-12-30', g = (o = {}) => ({ title: 'Win customers', unit: 'customers', from: 10, target: 50, ownerId: 1, startOn: '2026-12-01', dueOn: '2027-01-30', ...o });
beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([dir, man, ann, bob, other]); });
const tree = async (me: EmployeeProfile, today = T) => goalTree({ goals: await db.orgGoals.toArray(), checks: await db.goalChecks.toArray(), own: await db.goals.toArray(), people: await db.employees.toArray() }, me, today);

describe('setting one', () => {
  it('is for a director, or a manager for their own department', async () => {
    const top = await saveOrgGoal(dir, g());
    await expect(saveOrgGoal(man, g())).rejects.toThrow(/Only a director/);
    await expect(saveOrgGoal(ann, g({ department: 'Sales' }))).rejects.toThrow(/manager/);
    await expect(saveOrgGoal(other, g({ department: 'Sales' }))).rejects.toThrow(/manager/);
    const t = await saveOrgGoal(man, g({ department: 'Sales', under: top.id }));
    // Nor can they take one over by moving it to their department, or give theirs away.
    await expect(saveOrgGoal(man, g({ department: 'Sales' }), top.id)).rejects.toThrow(/manager/);
    await expect(saveOrgGoal(man, g({ department: 'Operations' }), t.id)).rejects.toThrow(/manager/);
    await expect(endOrgGoal(ann, t.id, 'done')).rejects.toThrow(/Only whoever/);
  });
  it('needs a number to move, dates in order, and goes one level down', async () => {
    const top = await saveOrgGoal(dir, g()), team = await saveOrgGoal(dir, g({ department: 'Sales', under: top.id }));
    for (const [o, m] of [[{ title: ' ' }, /what the goal is/], [{ target: 10 }, /already there/], [{ target: NaN }, /number/], [{ dueOn: '2026-12-01' }, /after it starts/], [{ dueOn: 'x' }, /when it’s due/], [{ under: top.id }, /can’t be under/], [{ department: 'Sales', under: team.id }, /company goal/]] as const) await expect(saveOrgGoal(dir, g(o))).rejects.toThrow(m);
    await expect(saveOrgGoal(dir, g({ department: 'Sales' }), top.id)).rejects.toThrow(/under this one/);
  });
});

describe('how it’s going', () => {
  it('goes from where it started, up or down, and never past the ends', () => {
    expect([howFar({ from: 10, target: 50 }, 30), howFar({ from: 10, target: 50 }, 0), howFar({ from: 10, target: 50 }, 90), howFar({ from: 12, target: 2 }, 7), howFar({ from: 0, target: 1000 }, 999), howFar({ from: 0, target: 1 }, 0.29)]).toEqual([50, 0, 100, 50, 99, 29]);
    expect([timeGone({ startOn: '2026-12-01', dueOn: '2026-12-11' }, '2026-12-06'), timeGone({ startOn: '2026-12-01', dueOn: '2026-12-11' }, '2027-12-06'), timeGone({ startOn: '2026-12-01', dueOn: '2026-12-11' }, '2026-11-06')]).toEqual([50, 100, 0]);
  });
  it('is said by whoever looks after it, and trouble needs a reason', async () => {
    const t = await saveOrgGoal(dir, g({ department: 'Sales', ownerId: 3 }));
    await expect(sayHow(bob, t.id, { value: 20, feeling: 'fine' })).rejects.toThrow(/looks after/);
    await expect(sayHow(ann, t.id, { value: 20, feeling: 'stuck' })).rejects.toThrow(/in the way/);
    await expect(sayHow(ann, t.id, { value: NaN, feeling: 'fine' })).rejects.toThrow(/number/);
    await sayHow(ann, t.id, { value: 30, feeling: 'worried', note: 'No leads' });
    const b = (await tree(dir)).loose[0];
    expect([b.value, b.percent, b.look]).toEqual([30, 50, ['Not sure we’ll get there: No leads']]);
    await endOrgGoal(dir, t.id, 'done', 'Leads came');
    await expect(sayHow(ann, t.id, { value: 40, feeling: 'fine' })).rejects.toThrow(/ended/);
    await expect(endOrgGoal(dir, t.id, 'dropped')).rejects.toThrow(/why/);
  });
  it('is never worked out from the ones under it', async () => {
    const top = await saveOrgGoal(dir, g()), t = await saveOrgGoal(dir, g({ department: 'Sales', under: top.id, ownerId: 2 }));
    await sayHow(man, t.id, { value: 50, feeling: 'fine' });
    const c = (await tree(dir)).company[0];
    expect([c.percent, c.teams[0].percent, c.teams[0].look]).toEqual([0, 100, ['It’s got there. Finish it, or set a new one.']]);
  });
  it('points out what’s gone quiet, late, unowned or on its own', async () => {
    await saveOrgGoal(dir, g({ ownerId: undefined, startOn: '2026-11-01', dueOn: '2026-12-29' }));
    expect((await tree(dir)).company[0].look).toEqual(['It was due, and hasn’t got there.', 'Nobody’s said how it’s going yet.', 'Nobody looks after it.', 'No team or person has a goal that helps with it.']);
    await db.orgGoals.clear(); const x = await saveOrgGoal(dir, g({ dueOn: '2027-06-01', department: 'Sales' }));
    await db.goalChecks.add({ id: 'c', goalId: x.id, value: 11, feeling: 'fine', by: 'Di', at: '2026-12-02T10:00:00Z' });
    expect([(await tree(dir, '2027-01-01')).loose[0].look, (await tree(dir, '2027-01-02')).loose[0].look]).toEqual([[], ['Nobody’s said how it’s going for 31 days.']]);
  });
});

describe('people’s own goals', () => {
  it('go under one by them or their manager, and only those people see them', async () => {
    const top = await saveOrgGoal(dir, g()), own = await saveGoal(man, { employeeId: 3, title: 'Secret thing', progress: 40, status: 'active' });
    await expect(putUnder(bob, own.id, top.id)).rejects.toThrow(/isn’t yours/);
    await putUnder(ann, own.id, top.id);
    const see = async (me: EmployeeProfile) => { const b = (await tree(me)).company[0]; return [b.people.map((x) => x.name), b.others]; };
    expect([await see(ann), await see(man), await see(dir), await see(bob), await see(other)]).toEqual([[['Ann'], 0], [['Ann'], 0], [['Ann'], 0], [[], 1], [[], 1]]);
    expect(JSON.stringify(await tree(bob))).not.toMatch(/Secret|Ann/);
    await updateMyGoal(ann, own.id, 50); await saveGoal(man, { ...(await db.goals.get(own.id))!, progress: 60 });
    expect((await db.goals.get(own.id))!.under).toBe(top.id);
    await endOrgGoal(dir, top.id, 'done');
    await expect(putUnder(ann, own.id, top.id)).rejects.toThrow(/ended/);
    await putUnder(ann, own.id); expect((await db.goals.get(own.id))!.under).toBeUndefined();
  });
  it('a team’s goal doesn’t vanish when the one above it ends', async () => {
    const top = await saveOrgGoal(dir, g()); await saveOrgGoal(dir, g({ department: 'Sales', under: top.id }));
    await endOrgGoal(dir, top.id, 'dropped', 'Changed our minds');
    const t = await tree(dir); expect([t.company.length, t.loose.length, t.ended.length]).toEqual([0, 1, 1]);
  });
});

it('is shared, with the right person on every computer', () => {
  for (const [k, t, r] of [['orgGoal', 'orgGoals', ['ownerId']], ['goalCheck', 'goalChecks', []], ['process', 'processes', ['ownerId']], ['space', 'spaces', []], ['spaceBooking', 'spaceBookings', ['byId']]] as const) { const s = SYNCED_TABLES.find((x) => x.entityType === k)!; expect([s.table, Object.keys(s.refs ?? {}), folderOf(k)]).toEqual([t, r, 'everyone']); }
});
