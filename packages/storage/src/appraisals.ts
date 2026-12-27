// packages/storage/src/appraisals.ts
//
// Appraisals: how someone's done since the last one, and what's next. They stay
// on the manager's computer and in its backups. Everyone who can open the team's
// shared space can read what's in it, so `appraisals` must never be added to
// SYNCED_TABLES (tests/appraisals.test.ts checks). To pass them to a new manager,
// there's a locked file.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { validDate } from './leave';
import { openFile, sealFile } from './lockedFile';
import { Goal, saveGoal } from './management';
import { rank, scopeOf } from './progression';

export const RESULTS = { met: 'Met', partly: 'Partly met', missed: 'Not met', changed: 'No longer needed' } as const;
export type Result = keyof typeof RESULTS;
export const OVERALL = { above: 'Better than expected', met: 'As expected', below: 'Needs to improve' } as const;
export type Overall = keyof typeof OVERALL;

export interface Past { text: string; result?: Result; note?: string }
export interface Next { text: string; measure?: string; by?: string; /** The goal it was added to their list as. */ goalId?: string }
export interface Words { wentWell: string; improve: string; support: string; summary: string; theirs: string }
export interface Appraisal extends Words {
  id: string;
  employeeId: number;
  /** As they were at the time. */
  employeeName: string;
  jobTitle?: string;
  /** Missing on one handed over by someone else. */
  managerId?: number;
  managerName: string;
  /** What it covers. */
  from: string;
  to: string;
  metOn?: string;
  nextDue?: string;
  past: Past[];
  next: Next[];
  overall?: Overall;
  /** Finished ones can't be changed, only added to. */
  status: 'draft' | 'done';
  doneAt?: string;
  added: { at: string; by: string; text: string }[];
  createdAt: string;
  updatedAt: string;
}
export type Draft = Words & Pick<Appraisal, 'from' | 'to' | 'metOn' | 'nextDue' | 'past' | 'next' | 'overall'>;

const now = () => new Date().toISOString();
export const ukToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
/** The same day some months on, or the last day of that month if it's shorter. */
export function monthsOn(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

// ---- who sees what ----

/** Whose appraisals someone writes. Never their own. */
export function appraisalPeople(me: EmployeeProfile, people: EmployeeProfile[]): EmployeeProfile[] {
  const mine = me.department === 'MD' ? people : rank(me.tier) >= 1 ? scopeOf(me, people) : [];
  return mine.filter((p) => p.id != null && p.id !== me.id);
}
const mayRead = (me: EmployeeProfile, mine: Set<number>, a: Appraisal) => a.employeeId !== me.id && (mine.has(a.employeeId) || (a.managerId != null && a.managerId === me.id));

async function who(me: EmployeeProfile) {
  const people = await db.employees.toArray(), self = people.find((p) => p.id === me.id) ?? me, mine = appraisalPeople(self, people);
  return { self, mine, ids: new Set(mine.map((p) => p.id!)) };
}
async function writable(me: EmployeeProfile, id: string) {
  const { self, ids } = await who(me), a = await db.appraisals.get(id);
  if (!a || !mayRead(self, ids, a)) throw new Error('That appraisal isn’t here any more.');
  return { self, a };
}

export interface Row { employeeId: number; name: string; inTeam: boolean; all: Appraisal[]; draft?: Appraisal; last?: Appraisal; due?: string }
/** Everyone whose appraisals this person can see: whoever's most overdue first, then those who've never had one. */
export async function appraisalRows(me: EmployeeProfile): Promise<Row[]> {
  const { self, mine, ids } = await who(me), all = (await db.appraisals.toArray()).filter((a) => mayRead(self, ids, a));
  const row = (employeeId: number, name: string, inTeam: boolean): Row => {
    const theirs = all.filter((a) => a.employeeId === employeeId).sort((a, b) => b.to.localeCompare(a.to) || b.createdAt.localeCompare(a.createdAt)), done = theirs.filter((a) => a.status === 'done');
    return { employeeId, name, inTeam, all: theirs, draft: theirs.find((a) => a.status === 'draft'), last: done[0], due: inTeam ? done[0]?.nextDue : undefined };
  };
  const here = mine.filter((p) => p.status !== 'Dormant'), team = new Set(here.map((p) => p.id!));
  const others = [...new Map(all.filter((a) => !team.has(a.employeeId)).map((a) => [a.employeeId, a.employeeName])).entries()];
  const order = (r: Row) => (r.due ? r.due : r.last ? '9999-12-31' : '9999-01-01');
  return [...here.map((p) => row(p.id!, p.name, true)).sort((a, b) => order(a).localeCompare(order(b)) || a.name.localeCompare(b.name)), ...others.map(([id, name]) => row(id, name, false))];
}

// ---- writing one ----

const text = (v: unknown, max = 5000) => (typeof v === 'string' ? v : '').slice(0, max);
const day = (v: unknown) => (typeof v === 'string' && validDate(v) ? v : undefined);
const WORDS = ['wentWell', 'improve', 'support', 'summary', 'theirs'] as const;
const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === 'string' && Object.hasOwn(o, k);

/** Only the fields an appraisal has, and only if they make sense. */
function clean(d: any): Omit<Draft, 'from' | 'to'> {
  const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, 30) : []);
  return {
    ...(Object.fromEntries(WORDS.map((k) => [k, text(d[k])])) as unknown as Words),
    metOn: day(d.metOn), nextDue: day(d.nextDue), overall: has(OVERALL, d.overall) ? d.overall : undefined,
    past: list(d.past).map((p) => ({ text: text(p.text, 500), result: has(RESULTS, p.result) ? p.result : undefined, note: text(p.note, 1000) || undefined })),
    next: list(d.next).map((p) => ({ text: text(p.text, 500), measure: text(p.measure, 500) || undefined, by: day(p.by), goalId: text(p.goalId, 60) || undefined })),
  };
}

/** Starts one, or opens the one already started. What was agreed last time becomes what to look back on. */
export async function startAppraisal(me: EmployeeProfile, employeeId: number, today = ukToday()): Promise<Appraisal> {
  const { self, mine } = await who(me), person = mine.find((p) => p.id === employeeId && p.status !== 'Dormant');
  if (!person) throw new Error('That person isn’t in your team.');
  return db.transaction('rw', db.appraisals, db.goals, async () => {
    const all = await db.appraisals.where('employeeId').equals(employeeId).toArray(), open = all.find((a) => a.status === 'draft');
    if (open) return open;
    const last = all.sort((a, b) => b.to.localeCompare(a.to))[0];
    const goals = await db.goals.where('employeeId').equals(employeeId).filter((g) => g.status !== 'dropped').toArray();
    const words = (g: Pick<Goal, 'title' | 'measure'>) => g.title + (g.measure ? ` (${g.measure})` : '');
    const from = last ? (last.to < today ? last.to : today) : monthsOn(today, -12);
    const past: Past[] = (last?.next.length ? last.next.map((n) => n.text + (n.measure ? ` (${n.measure})` : '')) : goals.filter((g) => g.status === 'active' || g.updatedAt.slice(0, 10) >= from).map(words)).map((t) => ({ text: t.slice(0, 500) }));
    const a: Appraisal = {
      id: newRecordId(), employeeId, employeeName: person.name, jobTitle: person.role || undefined, managerId: self.id, managerName: self.name,
      from, to: today, past, next: [], wentWell: '', improve: '', support: '', summary: '', theirs: '', nextDue: monthsOn(today, 12), status: 'draft', added: [], createdAt: now(), updatedAt: now(),
    };
    await db.appraisals.add(a);
    return a;
  });
}

const stamp = (was: string) => { const n = now(); return n > was ? n : new Date(Date.parse(was) + 1).toISOString(); };

/** `seen` is when the screen's copy was last saved, so one tab can't undo another. */
export async function saveDraft(me: EmployeeProfile, id: string, d: Draft, seen: string): Promise<Appraisal> {
  await writable(me, id);
  if (!validDate(d.from) || !validDate(d.to)) throw new Error('Choose the dates it covers.');
  if (d.to < d.from) throw new Error('It can’t end before it starts.');
  return db.transaction('rw', db.appraisals, async () => {
    const a = await db.appraisals.get(id);
    if (!a) throw new Error('That appraisal isn’t here any more.');
    if (a.status !== 'draft') throw new Error('It’s finished, so it can’t be changed. You can add a note to it.');
    if (a.updatedAt !== seen) throw new Error('It’s been changed in another tab. Close this one and open the appraisal again.');
    const row: Appraisal = { ...a, ...clean(d), from: d.from, to: d.to, updatedAt: stamp(a.updatedAt) };
    await db.appraisals.put(row);
    return row;
  });
}

/** What's still missing before it can be finished. */
export function missing(a: Draft): string | null {
  if (!a.metOn) return 'Add the day you talked it through.';
  if (!a.wentWell.trim() && !a.summary.trim()) return 'Say what went well, or write a summary.';
  if (a.past.some((p) => p.text.trim() && !p.result)) return 'Say how each goal from last time went.';
  return null;
}

export async function finishAppraisal(me: EmployeeProfile, id: string, seen: string): Promise<Appraisal> {
  await writable(me, id);
  return db.transaction('rw', db.appraisals, async () => {
    const a = await db.appraisals.get(id);
    if (a?.status !== 'draft') throw new Error('It’s already finished.');
    if (a.updatedAt !== seen) throw new Error('It’s been changed in another tab. Close this one and open the appraisal again.');
    const problem = missing(a);
    if (problem) throw new Error(problem);
    const at = stamp(a.updatedAt), row: Appraisal = { ...a, past: a.past.filter((p) => p.text.trim()), next: a.next.filter((n) => n.text.trim()), status: 'done', doneAt: at, updatedAt: at };
    await db.appraisals.put(row);
    return row;
  });
}

/** Something to add once it's finished, such as what they said when they'd read it. */
export async function addNote(me: EmployeeProfile, id: string, note: string): Promise<void> {
  const { self } = await writable(me, id), t = note.trim();
  if (!t) throw new Error('Write the note first.');
  await db.appraisals.where('id').equals(id).modify((a: Appraisal) => {
    if (a.status !== 'done') throw new Error('Finish it first.');
    a.added = [...a.added, { at: now(), by: self.name, text: t.slice(0, 5000) }];
    a.updatedAt = stamp(a.updatedAt);
  });
}

/** Puts one agreed goal on their goals list, which they and the team's shared space can see. */
export function shareGoal(me: EmployeeProfile, id: string, index: number): Promise<void> {
  return db.transaction('rw', db.appraisals, db.goals, db.employees, async () => {
    const { a } = await writable(me, id), n = a.next[index];
    if (a.status !== 'done' || !n) throw new Error('Finish it first.');
    if (n.goalId) return;
    const g = await saveGoal(me, { employeeId: a.employeeId, title: n.text, measure: n.measure, dueOn: n.by, progress: 0, status: 'active' });
    await db.appraisals.put({ ...a, next: a.next.map((x, i) => (i === index ? { ...x, goalId: g.id } : x)), updatedAt: stamp(a.updatedAt) });
  });
}

export async function deleteAppraisal(me: EmployeeProfile, id: string): Promise<void> {
  await writable(me, id);
  await db.appraisals.delete(id);
}

// ---- handing them to a new manager ----

const FILE = { format: 'biscuit-appraisals', version: 1, kind: 'one-person' };
export const MAX_HANDOVER = 10 * 1024 * 1024;

/** One person's finished appraisals, in a file that needs `code` to open. */
export async function handOver(me: EmployeeProfile, employeeId: number, code: string): Promise<string> {
  const r = (await appraisalRows(me)).find((x) => x.employeeId === employeeId), done = r?.all.filter((a) => a.status === 'done') ?? [];
  if (!done.length) throw new Error('There aren’t any finished ones to hand over.');
  const person = await db.employees.get(employeeId);
  return sealFile(FILE, { name: person?.name ?? r!.name, email: person?.email, appraisals: done.map(({ employeeId: _e, managerId: _m, ...a }) => ({ ...a, next: a.next.map(({ goalId: _g, ...n }) => n) })) }, code);
}

export interface Handed { name: string; email?: string; appraisals: Omit<Appraisal, 'employeeId'>[] }
export async function readHandover(file: string, code: string): Promise<Handed> {
  const f = await openFile(FILE, file, code, { notOurs: 'That isn’t a file of appraisals from Biscuit.', wrongKind: 'That isn’t a file of appraisals from Biscuit.' });
  const seen = new Set<string>();
  const appraisals = (Array.isArray(f?.appraisals) ? f.appraisals : []).slice(0, 200).flatMap((a: any): Handed['appraisals'] => {
    const from = day(a?.from), to = day(a?.to);
    if (!from || !to || to < from || typeof a.id !== 'string' || !/^[\w-]{8,60}$/.test(a.id) || seen.has(a.id)) return [];
    seen.add(a.id);
    const at = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : now());
    const c = clean(a);
    return [{ ...c, next: c.next.map(({ goalId: _g, ...n }) => n), id: a.id, from, to, employeeName: text(a.employeeName, 200) || 'Unnamed', jobTitle: text(a.jobTitle, 200) || undefined, managerName: text(a.managerName, 200) || 'Someone',
      status: 'done', doneAt: at(a.doneAt), createdAt: at(a.createdAt), updatedAt: at(a.updatedAt), added: (Array.isArray(a.added) ? a.added : []).filter((n: any) => n && typeof n === 'object').slice(0, 100).map((n: any) => ({ at: at(n.at), by: text(n.by, 200) || 'Someone', text: text(n.text) })) }];
  });
  if (!appraisals.length) throw new Error('There aren’t any appraisals in that file.');
  return { name: text(f.name, 200) || 'Unnamed', email: text(f.email, 200) || undefined, appraisals };
}

/** Who on this roster a file is about, if it's plain. */
export function matchPerson(h: Pick<Handed, 'name' | 'email'>, people: EmployeeProfile[]): EmployeeProfile | undefined {
  const same = (a?: string, b?: string) => !!a?.trim() && a.trim().toLowerCase() === b?.trim().toLowerCase();
  const by = (f: (p: EmployeeProfile) => boolean) => { const m = people.filter(f); return m.length === 1 ? m[0] : undefined; };
  return by((p) => same(h.email, p.email)) ?? by((p) => same(h.name, p.name));
}

/** Adds the ones that aren't here already. Returns how many that was. */
export async function takeHandover(me: EmployeeProfile, h: Handed, employeeId: number): Promise<number> {
  const { ids } = await who(me);
  if (!ids.has(employeeId)) throw new Error('That person isn’t in your team. Ask for them to be moved to you in Org Roster first.');
  return db.transaction('rw', db.appraisals, async () => {
    const have = new Set((await db.appraisals.bulkGet(h.appraisals.map((a) => a.id))).flatMap((a) => (a ? [a.id] : [])));
    const add = h.appraisals.filter((a) => !have.has(a.id)).map((a) => ({ ...a, employeeId }));
    await db.appraisals.bulkAdd(add);
    return add.length;
  });
}
