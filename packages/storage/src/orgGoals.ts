// packages/storage/src/orgGoals.ts
//
// Goals for the whole company, and for each team, with people's own goals
// (management.ts) under the ones they help with.
//
// Each goal has its own number. One is never worked out by averaging what's
// under it: three small things done doesn't mean the big one was. How it's going
// is kept in a table of its own, so two people adding to it don't clash.
//
// Somebody's own goal is between them and their managers. Anybody else sees how
// many there are, and nothing about them.

import { newRecordId } from './contract/ids';
import { db, EmployeeProfile } from './db';
import { addDays, daysBetween } from './invoicing';
import type { Goal } from './management';
import { rank, scopeOf } from './progression';

export type Feeling = 'fine' | 'worried' | 'stuck';
export const FEELINGS: Record<Feeling, string> = { fine: 'Going fine', worried: 'Not sure we’ll get there', stuck: 'Stuck' };
export interface OrgGoal {
  id: string;
  /** Whose it is. The whole company's, if it's empty. */
  department?: string;
  title: string;
  why?: string;
  /** What's being counted, such as "new customers" or "%". */
  unit: string;
  from: number;
  target: number;
  ownerId?: number;
  ownerName?: string;
  startOn: string;
  dueOn: string;
  /** The company goal a team's one helps with. */
  under?: string;
  status: 'active' | 'done' | 'dropped';
  /** What was said when it ended. */
  ended?: string;
  setBy: string;
  createdAt: string;
  updatedAt: string;
}
export interface GoalCheck { id: string; goalId: string; value: number; feeling: Feeling; note?: string; by: string; at: string }
export type GoalInput = Pick<OrgGoal, 'department' | 'title' | 'why' | 'unit' | 'from' | 'target' | 'ownerId' | 'startOn' | 'dueOn' | 'under'>;

const now = () => new Date().toISOString(), DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d: unknown): d is string => typeof d === 'string' && DAY.test(d) && !Number.isNaN(Date.parse(d));
/** How long before somebody should say how it's going. */
export const QUIET_DAYS = 30;

/** Directors for the company. A manager for their own department as well. */
export const maySet = (me: Pick<EmployeeProfile, 'tier' | 'department'>, department?: string) => rank(me.tier) >= 3 || (!!department && rank(me.tier) === 2 && me.department === department);
export const maySay = (me: Pick<EmployeeProfile, 'id' | 'tier' | 'department'>, g: OrgGoal) => maySet(me, g.department) || (g.ownerId != null && g.ownerId === me.id);

export function goalProblem(g: GoalInput, all: OrgGoal[], id?: string): string | null {
  if (!g.title.trim()) return 'Say what the goal is.';
  if (![g.from, g.target].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e12)) return 'Say what the number is now, and what it should get to.';
  if (g.from === g.target) return 'It’s already there. Choose a different number to get to.';
  if (!isDay(g.startOn) || !isDay(g.dueOn)) return 'Choose when it starts and when it’s due.';
  if (g.dueOn <= g.startOn) return 'It has to be due after it starts.';
  if (g.under) {
    const up = all.find((x) => x.id === g.under);
    if (!g.department) return 'A company goal can’t be under another one.';
    if (!up || up.department) return 'Choose a company goal for it to help with.';
  }
  if (id && g.department && all.some((x) => x.under === id)) return 'Other goals are under this one, so it has to stay the company’s.';
  return null;
}
export async function saveOrgGoal(me: EmployeeProfile, g: GoalInput, id?: string): Promise<OrgGoal> {
  return db.transaction('rw', db.orgGoals, db.employees, async () => {
    const all = await db.orgGoals.toArray(), was = id ? all.find((x) => x.id === id) : undefined, department = g.department?.trim() || undefined;
    if (id && !was) throw new Error('That goal isn’t here any more.');
    if (!maySet(me, department) || (was && !maySet(me, was.department))) throw new Error(department ? 'Only a director, or that department’s manager, can set its goals.' : 'Only a director can set the company’s goals.');
    const no = goalProblem({ ...g, department }, all, id);
    if (no) throw new Error(no);
    const owner = g.ownerId != null ? await db.employees.get(g.ownerId) : undefined;
    const row: OrgGoal = { ...(was ?? { id: newRecordId(), status: 'active' as const, setBy: me.name, createdAt: now() }), department, title: g.title.trim().slice(0, 200), why: g.why?.trim().slice(0, 1000) || undefined, unit: g.unit.trim().slice(0, 40), from: g.from, target: g.target, ownerId: owner?.id, ownerName: owner?.name, startOn: g.startOn, dueOn: g.dueOn, under: g.under || undefined, updatedAt: now() };
    await db.orgGoals.put(row);
    return row;
  });
}
/** Finishes one, gives one up, or starts it again. What was said about it stays. */
export async function endOrgGoal(me: EmployeeProfile, id: string, status: OrgGoal['status'], why = ''): Promise<void> {
  await db.transaction('rw', db.orgGoals, async () => {
    const g = await db.orgGoals.get(id);
    if (!g) throw new Error('That goal isn’t here any more.');
    if (!maySet(me, g.department)) throw new Error('Only whoever can set this goal can end it.');
    if (status === 'dropped' && !why.trim()) throw new Error('Say why, so nobody wonders later.');
    await db.orgGoals.put({ ...g, status, ended: status === 'active' ? undefined : why.trim().slice(0, 500) || undefined, updatedAt: now() });
  });
}
export async function sayHow(me: EmployeeProfile, goalId: string, c: Pick<GoalCheck, 'value' | 'feeling' | 'note'>): Promise<void> {
  await db.transaction('rw', db.orgGoals, db.goalChecks, async () => {
    const g = await db.orgGoals.get(goalId);
    if (!g || g.status !== 'active') throw new Error('That goal has ended.');
    if (!maySay(me, g)) throw new Error('Only whoever looks after this goal can say how it’s going.');
    if (!Number.isFinite(c.value) || Math.abs(c.value) > 1e12) throw new Error('Say what the number is now.');
    if (c.feeling !== 'fine' && !c.note?.trim()) throw new Error('Say what’s in the way.');
    await db.goalChecks.add({ id: newRecordId(), goalId, value: c.value, feeling: c.feeling, note: c.note?.trim().slice(0, 500) || undefined, by: me.name, at: now() });
  });
}
/** Puts somebody's own goal under one it helps with. Theirs, or their manager's to do. */
export async function putUnder(me: EmployeeProfile, goalId: string, under?: string): Promise<void> {
  await db.transaction('rw', db.goals, db.orgGoals, db.employees, async () => {
    const g = await db.goals.get(goalId);
    if (!g || (g.employeeId !== me.id && !scopeOf(me, await db.employees.toArray()).some((p) => p.id === g.employeeId))) throw new Error('That goal isn’t yours to change.');
    if (under && (await db.orgGoals.get(under))?.status !== 'active') throw new Error('That goal has ended.');
    await db.goals.put({ ...g, under: under || undefined, updatedAt: now() });
  });
}

// ---------------------------------------------------------------- how it's going

export const checksOf = (id: string, checks: GoalCheck[]) => checks.filter((c) => c.goalId === id).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
/** How far from where it started to where it should get to, from 0 to 100. Works for a number that has to come down. */
export const howFar = (g: Pick<OrgGoal, 'from' | 'target'>, value: number) => Math.max(0, Math.min(100, Math.floor(((value - g.from) / (g.target - g.from)) * 100 + 1e-9)));
export const timeGone = (g: Pick<OrgGoal, 'startOn' | 'dueOn'>, today: string) => Math.max(0, Math.min(100, Math.round((daysBetween(g.startOn, today) / daysBetween(g.startOn, g.dueOn)) * 100)));

export interface Branch {
  goal: OrgGoal;
  value: number;
  percent: number;
  /** Per cent of the time gone. */
  time: number;
  last?: GoalCheck;
  checks: GoalCheck[];
  teams: Branch[];
  /** People's own goals that whoever's looking may see. */
  people: { goal: Goal; name: string }[];
  /** How many more there are. */
  others: number;
  look: string[];
}
/** Everything, from the company down. Goals under one that's gone are on their own. */
export function goalTree(d: { goals: OrgGoal[]; checks: GoalCheck[]; own: Goal[]; people: EmployeeProfile[] }, me: EmployeeProfile, today: string): { company: Branch[]; loose: Branch[]; ended: Branch[] } {
  const mine = new Set([me.id, ...scopeOf(me, d.people).map((p) => p.id)]), order = (a: OrgGoal, b: OrgGoal) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title);
  const branch = (goal: OrgGoal): Branch => {
    const checks = checksOf(goal.id, d.checks), last = checks[0], value = last?.value ?? goal.from, percent = howFar(goal, value), look: string[] = [];
    const teams = goal.department ? [] : d.goals.filter((g) => g.under === goal.id && g.department && g.status === 'active').sort(order).map(branch);
    const under = d.own.filter((g) => g.under === goal.id && g.status !== 'dropped' && d.people.some((p) => p.id === g.employeeId)), seen = under.filter((g) => mine.has(g.employeeId));
    if (goal.status === 'active') {
      if (percent >= 100) look.push('It’s got there. Finish it, or set a new one.');
      else if (goal.dueOn < today) look.push('It was due, and hasn’t got there.');
      if (last && last.feeling !== 'fine') look.push(`${FEELINGS[last.feeling]}: ${last.note}`);
      if (goal.startOn <= today && addDays((last?.at.slice(0, 10) ?? goal.startOn), QUIET_DAYS) < today) look.push(last ? `Nobody’s said how it’s going for ${daysBetween(last.at.slice(0, 10), today)} days.` : 'Nobody’s said how it’s going yet.');
      if (goal.ownerId == null) look.push('Nobody looks after it.');
      if (!goal.department && !teams.length && !under.length) look.push('No team or person has a goal that helps with it.');
    }
    return { goal, value, percent, time: timeGone(goal, today), last, checks, teams, people: seen.map((g) => ({ goal: g, name: d.people.find((p) => p.id === g.employeeId)?.name ?? '' })).sort((a, b) => a.name.localeCompare(b.name)), others: under.length - seen.length, look };
  };
  const on = d.goals.filter((g) => g.status === 'active').sort(order), top = new Set(on.filter((g) => !g.department).map((g) => g.id));
  return { company: on.filter((g) => !g.department).map(branch), loose: on.filter((g) => g.department && !(g.under && top.has(g.under))).map(branch), ended: d.goals.filter((g) => g.status !== 'active').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(branch) };
}
