// packages/storage/src/management.ts
// Management tools: who's in today, workload, training and compliance at a
// glance, 1:1 notes and goals. Rules here; screens in ManagementTools.tsx.

import { db, BoardTask, EmployeeProfile, LeaveRequest } from './db';
import { newRecordId } from './contract/ids';
import { progressFor, scopeOf } from './progression';
import { stateOf, TrainingAssignment } from './training';
import type { ComplianceRecord } from './peopleOps';

export interface OneToOne {
  id: string;
  employeeId: number;
  managerId: number;
  managerName: string;
  date: string;
  notes: string;
  actions: { text: string; done: boolean; owner: 'manager' | 'employee' }[];
  createdAt: string;
  updatedAt: string;
}

export interface Goal {
  id: string;
  employeeId: number;
  title: string;
  measure?: string;
  /** The team's or company's goal it helps with (orgGoals.ts). */
  under?: string;
  progress: number;
  dueOn?: string;
  status: 'active' | 'done' | 'dropped';
  setBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamRow {
  person: EmployeeProfile;
  level: number;
  levelTitle: string;
  away: LeaveRequest | null;
  openTasks: number;
  overdueTasks: number;
  trainingDue: number;
  trainingOverdue: number;
  complianceSoon: number;
  complianceLapsed: number;
  lastOneToOne?: string;
  activeGoals: number;
}

export function teamOverview(
  me: EmployeeProfile, roster: EmployeeProfile[],
  d: { leave: LeaveRequest[]; tasks: BoardTask[]; training: TrainingAssignment[]; compliance: ComplianceRecord[]; oneToOnes: OneToOne[]; goals: Goal[] },
  today: string,
): TeamRow[] {
  const soon = new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10);
  return scopeOf(me, roster).filter((p) => p.status !== 'Dormant').map((p) => {
    const prog = progressFor(p.tier, p.xp || 0);
    const mineTasks = d.tasks.filter((t) => t.assignee && t.assignee.trim().toLowerCase() === p.name.trim().toLowerCase() && t.status !== 'Done');
    const tr = d.training.filter((a) => a.employeeId === p.id).map((a) => stateOf(a, today));
    const comp = d.compliance.filter((c) => c.employeeId === p.id && c.expiresOn);
    const away = d.leave.find((l) => l.status === 'Approved' && (l.employeeId === p.id || (!l.employeeId && l.employeeName === p.name)) && l.startDate <= today && l.endDate >= today) || null;
    const ones = d.oneToOnes.filter((o) => o.employeeId === p.id).map((o) => o.date).sort();
    return {
      person: p, level: prog.level, levelTitle: prog.title, away,
      openTasks: mineTasks.length, overdueTasks: mineTasks.filter((t) => t.dueDate && t.dueDate < today).length,
      trainingDue: tr.filter((s) => s === 'due').length, trainingOverdue: tr.filter((s) => s === 'overdue' || s === 'expired').length,
      complianceSoon: comp.filter((c) => c.expiresOn! >= today && c.expiresOn! <= soon).length,
      complianceLapsed: comp.filter((c) => c.expiresOn! < today).length,
      lastOneToOne: ones[ones.length - 1],
      activeGoals: d.goals.filter((g) => g.employeeId === p.id && g.status === 'active').length,
    };
  });
}

/** Things that need a manager's attention, most urgent first. */
export function attentionList(rows: TeamRow[], today: string): { who: string; what: string; level: 'high' | 'medium' }[] {
  const out: { who: string; what: string; level: 'high' | 'medium' }[] = [];
  const old = new Date(Date.parse(today) - 42 * 86400000).toISOString().slice(0, 10);
  for (const r of rows) {
    if (r.complianceLapsed) out.push({ who: r.person.name, what: `${r.complianceLapsed} compliance record${r.complianceLapsed > 1 ? 's' : ''} lapsed`, level: 'high' });
    if (r.trainingOverdue) out.push({ who: r.person.name, what: `${r.trainingOverdue} training overdue or expired`, level: 'high' });
    if (r.overdueTasks) out.push({ who: r.person.name, what: `${r.overdueTasks} overdue task${r.overdueTasks > 1 ? 's' : ''}`, level: 'medium' });
    if (r.complianceSoon) out.push({ who: r.person.name, what: `${r.complianceSoon} compliance record${r.complianceSoon > 1 ? 's' : ''} expiring within 30 days`, level: 'medium' });
    if (!r.lastOneToOne || r.lastOneToOne < old) out.push({ who: r.person.name, what: r.lastOneToOne ? `No 1:1 since ${r.lastOneToOne}` : 'No 1:1 recorded yet', level: 'medium' });
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1));
}

const now = () => new Date().toISOString();

function inScope(me: EmployeeProfile, employeeId: number, roster: EmployeeProfile[]) {
  return scopeOf(me, roster).some((p) => p.id === employeeId);
}

export async function saveOneToOne(me: EmployeeProfile, o: Omit<OneToOne, 'id' | 'managerId' | 'managerName' | 'createdAt' | 'updatedAt'> & { id?: string }) {
  const roster = await db.employees.toArray();
  if (!inScope(me, o.employeeId, roster)) throw new Error("That person isn't in your team.");
  if (!o.notes.trim() && !o.actions.length) throw new Error('Add some notes or an action.');
  const prev = o.id ? await db.oneToOnes.get(o.id) : undefined;
  const row: OneToOne = { ...o, id: o.id || newRecordId(), managerId: me.id!, managerName: me.name, notes: o.notes.trim(), actions: o.actions.filter((a) => a.text.trim()), createdAt: prev?.createdAt || now(), updatedAt: now() };
  await db.oneToOnes.put(row);
  return row;
}

export async function saveGoal(me: EmployeeProfile, g: Omit<Goal, 'id' | 'setBy' | 'createdAt' | 'updatedAt'> & { id?: string }) {
  const roster = await db.employees.toArray();
  if (!inScope(me, g.employeeId, roster) && g.employeeId !== me.id) throw new Error("That person isn't in your team.");
  if (!g.title.trim()) throw new Error('Give the goal a title.');
  const prev = g.id ? await db.goals.get(g.id) : undefined;
  const row: Goal = { ...g, id: g.id || newRecordId(), title: g.title.trim(), progress: Math.max(0, Math.min(100, Math.round(g.progress || 0))), setBy: prev?.setBy || me.name, createdAt: prev?.createdAt || now(), updatedAt: now() };
  if (row.progress >= 100 && row.status === 'active') row.status = 'done';
  await db.goals.put(row);
  return row;
}

// ---------------------------------------------------------------------------
// The staff side: people see the goals and 1:1 actions set for them, and can
// update their own progress and tick off actions that are theirs to do.

export interface MyAction { oneToOneId: string; index: number; date: string; managerName: string; text: string; done: boolean; owner: 'manager' | 'employee' }

/** Goals set for this person (active first, then done, newest first). */
export async function myGoals(meId: number): Promise<Goal[]> {
  const rows = await db.goals.where('employeeId').equals(meId).toArray();
  const rank = (s: Goal['status']) => (s === 'active' ? 0 : s === 'done' ? 1 : 2);
  return rows.sort((a, b) => rank(a.status) - rank(b.status) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

/** Every action from this person's 1:1s, open ones first. */
export async function myActions(meId: number): Promise<MyAction[]> {
  const ones = await db.oneToOnes.where('employeeId').equals(meId).toArray();
  const out: MyAction[] = [];
  for (const o of ones) o.actions.forEach((a, index) => out.push({ oneToOneId: o.id, index, date: o.date, managerName: o.managerName, text: a.text, done: a.done, owner: a.owner }));
  return out.sort((a, b) => Number(a.done) - Number(b.done) || b.date.localeCompare(a.date));
}

/** The person updates progress on a goal set for them. Only their own goals. */
export async function updateMyGoal(me: EmployeeProfile, goalId: string, progress: number): Promise<Goal> {
  const g = await db.goals.get(goalId);
  if (!g || g.employeeId !== me.id) throw new Error('That goal isn’t yours.');
  if (g.status === 'dropped') throw new Error('That goal was dropped by your manager.');
  const p = Math.max(0, Math.min(100, Math.round(Number(progress) || 0)));
  const row: Goal = { ...g, progress: p, status: p >= 100 ? 'done' : 'active', updatedAt: now() };
  await db.goals.put(row);
  return row;
}

/** The person ticks an action from their 1:1. Only actions that are theirs to do. */
export async function toggleMyAction(me: EmployeeProfile, oneToOneId: string, index: number): Promise<OneToOne> {
  const o = await db.oneToOnes.get(oneToOneId);
  if (!o || o.employeeId !== me.id) throw new Error('That 1:1 isn’t yours.');
  const a = o.actions[index];
  if (!a) throw new Error('That action no longer exists.');
  if (a.owner !== 'employee') throw new Error('That action is your manager’s to do.');
  const actions = o.actions.map((x, i) => (i === index ? { ...x, done: !x.done } : x));
  const row: OneToOne = { ...o, actions, updatedAt: now() };
  await db.oneToOnes.put(row);
  return row;
}
