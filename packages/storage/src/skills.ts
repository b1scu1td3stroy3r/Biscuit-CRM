// packages/storage/src/skills.ts
//
// What each person can do, and until when. Workload uses it to say whether the
// people who are free are the ones who can do the work. Training passed in
// Biscuit counts by itself. HR's compliance records don't, because they're
// private to HR's computer and these are shared with the team.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { rank, scopeOf } from './progression';
import type { TrainingAssignment, TrainingModule } from './training';
import type { PersonLoad } from './workload';
import { canTakeOn } from './workload';

export interface StaffSkill {
  id: string;
  employeeId: number;
  name: string;
  /** The last day it counts. Blank means it doesn't run out. */
  until?: string;
  by?: string;
  updatedAt: string;
}
export interface Held { key: string; name: string; until?: string; from: 'skill' | 'training' }

export const MAX_NAME = 80;
/** Warn this many days before one runs out. */
export const WARN_DAYS = 60;
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ');
/** “Gas safe” and “Gas Safe” are the same skill. */
export const skillKey = (s: string) => tidy(s).toLowerCase();
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

/** One from the database, which may have come from a colleague's computer. */
export function cleanSkill(s: any): StaffSkill | null {
  if (!s || typeof s !== 'object' || typeof s.id !== 'string' || typeof s.employeeId !== 'number' || typeof s.name !== 'string' || !tidy(s.name)) return null;
  // An expiry nobody can read must not turn into "never runs out".
  if (s.until != null && s.until !== '' && !isDay(s.until)) return null;
  return { id: s.id, employeeId: s.employeeId, name: tidy(s.name).slice(0, MAX_NAME), until: s.until || undefined, by: typeof s.by === 'string' ? s.by : undefined, updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : '' };
}

/** Everything one person has, in order. If two computers added the same one, the newest counts. */
export function skillsOf(personId: number | undefined, skills: StaffSkill[], training: TrainingAssignment[] = [], modules: TrainingModule[] = []): Held[] {
  const mine = new Map<string, StaffSkill>();
  for (const s of skills) { const k = skillKey(s.name), had = mine.get(k); if (s.employeeId === personId && (!had || s.updatedAt > had.updatedAt)) mine.set(k, s); }
  const out: Held[] = [...mine].map(([key, s]) => ({ key, name: s.name, until: s.until, from: 'skill' }));
  for (const t of training) {
    // Set again for renewal, it still counts until the old pass runs out.
    if (t.employeeId !== personId || !t.completedOn) continue;
    const title = modules.find((m) => m.id === t.moduleId)?.title;
    if (title?.trim()) out.push({ key: skillKey(title), name: tidy(title), until: t.expiresOn || undefined, from: 'training' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.from.localeCompare(b.from));
}
export const holds = (held: Held[], key: string, on: string) => held.some((h) => h.key === key && (!h.until || h.until >= on));

export interface Need { hours: number; /** Blank is work anyone can do. */ skill?: string }
export interface NeedFit { skill?: string; hours: number; free: number; people: { name: string; free: number }[]; /** Has it, but it runs out before the work's due. */ lapsing: string[] }
export interface SkillFit { enough: boolean; needs: NeedFit[]; /** The kinds of work there's least room for, and by how much. */ short?: { skills: (string | undefined)[]; hours: number; free: number } }
export const MAX_NEEDS = 6;

/**
 * Whether the free hours are in the right hands. Someone with two skills can't
 * spend an hour twice, so every combination of needs is checked against the
 * people who can do any of them: if none is short, there's a way to share it out.
 */
export function canTeamDo(rows: PersonLoad[], needs: Need[], by: string, held: (personId?: number) => Held[]): SkillFit {
  const merged = new Map<string, Need>();
  for (const n of needs) if (n.hours > 0) { const k = n.skill ? skillKey(n.skill) : '', had = merged.get(k); merged.set(k, { skill: n.skill, hours: (had?.hours ?? 0) + n.hours }); }
  const list = [...merged].slice(0, MAX_NEEDS), has = rows.map((r) => held(r.person.id));
  const able = (key: string) => rows.filter((_, i) => !key || holds(has[i], key, by));
  const round = (n: number) => Math.round(n * 10) / 10;
  let short: SkillFit['short'], worst = 0.001;
  for (let set = 1; set < 1 << list.length; set++) {
    const some = list.filter((_, i) => set & (1 << i));
    const who = new Set(some.flatMap(([k]) => able(k)));
    const hours = some.reduce((t, [, n]) => t + n.hours, 0), { free } = canTakeOn(rows.filter((r) => who.has(r)), hours, by);
    if (hours - free > worst || (short && Math.abs(hours - free - worst) < 0.001 && some.length < short.skills.length)) { worst = hours - free; short = { skills: some.map(([, n]) => n.skill), hours: round(hours), free }; }
  }
  return {
    enough: !short, short,
    needs: list.map(([k, n]) => { const f = canTakeOn(able(k), n.hours, by); return { skill: n.skill, hours: round(n.hours), free: f.free, people: f.people, lapsing: k ? rows.filter((_, i) => !holds(has[i], k, by) && has[i].some((h) => h.key === k)).map((r) => r.person.name) : [] }; }),
  };
}

/** Yours, if you lead people, and those of the people you manage. */
export const canSetSkills = (me: EmployeeProfile, personId: number, people: EmployeeProfile[]) => rank(me.tier) >= 1 && (me.id === personId || scopeOf(me, people).some((p) => p.id === personId));
const allowed = async (me: EmployeeProfile, personId: number) => {
  const people = await db.employees.toArray(), now = people.find((p) => p.id === me.id);
  if (!now || !canSetSkills(now, personId, people)) throw new Error('Only their manager can change someone’s skills.');
};

/** Adds one, or changes its date if they have it already. */
export async function saveSkill(me: EmployeeProfile, personId: number, name: string, until?: string): Promise<void> {
  if (!tidy(name)) throw new Error('Write what they can do.');
  if (tidy(name).length > MAX_NAME) throw new Error(`Keep it under ${MAX_NAME} characters.`);
  if (until && !isDay(until)) throw new Error('That isn’t a date.');
  await db.transaction('rw', db.staffSkills, db.employees, async () => {
    await allowed(me, personId);
    const all = (await db.staffSkills.toArray()).filter((s) => typeof s.name === 'string' && skillKey(s.name) === skillKey(name));
    const same = all.filter((s) => s.employeeId === personId), other = all.find((s) => s.employeeId !== personId);
    const id = same[0]?.id ?? newRecordId();
    await db.staffSkills.bulkDelete(same.slice(1).map((s) => s.id));
    await db.staffSkills.put({ id, employeeId: personId, /* Spelt the way the team already does. */ name: tidy(other?.name ?? name), ...(until ? { until } : {}), by: me.name, updatedAt: new Date().toISOString() });
  });
}
export async function removeSkill(me: EmployeeProfile, personId: number, name: string): Promise<void> {
  await db.transaction('rw', db.staffSkills, db.employees, async () => {
    await allowed(me, personId);
    await db.staffSkills.where('employeeId').equals(personId).filter((s) => typeof s.name === 'string' && skillKey(s.name) === skillKey(name)).delete();
  });
}
