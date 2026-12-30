// packages/storage/src/clock.ts
//
// Clocking in and out, and the hours that come from it. Somebody clocks
// themselves; whoever runs their rota checks the week and can put a mistake
// right. Every change keeps what it said before, who changed it and why.
//
// It records times and nothing else: no location, no pictures, no scores. It
// goes by the clock on the computer it's pressed on. Like the rota, it's shared
// with the team, and these rules aren't a security boundary.

import { newRecordId } from './contract/ids';
import { country, dayHere, zone } from './country';
import { db, EmployeeProfile } from './db';
import { addDay, Shift, shiftHours, startsAt, endsAt, wallTime, weekOf } from './rota';
import { rotaPeople } from './rotaStore';

export interface Fix { at: string; by: string; why: string; was: { in: string; out?: string; breakMinutes: number } | null }
export interface Clocking {
  id: string;
  employeeId: number;
  employeeName: string;
  /** The day it started, on the business's clock. */
  date: string;
  in: string;
  out?: string;
  breakMinutes: number;
  /** When the break they're on now began. */
  breakFrom?: string;
  fixes: Fix[];
  /** Shouldn't have been there. Kept, so nobody's hours disappear without a reason. */
  cancelled?: boolean;
  checkedBy?: string;
  checkedAt?: string;
  updatedAt: string;
}

const MIN = 60_000;
/** Nobody's still at work after this long: they forgot to clock out. */
export const FORGOT = 16;
/** Closer to the rota than this isn't worth a mention. */
export const NEAR = 5;
const iso = (t: number) => new Date(t).toISOString();
/** 24-hour, as on the rota, and what a time box needs. */
export const timeAt = (at: string) => new Date(at).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: zone() });

export const isOpen = (c: Clocking) => !c.out && !c.cancelled;
export const forgot = (c: Clocking, now = Date.now()) => isOpen(c) && now - Date.parse(c.in) > FORGOT * 60 * MIN;
/** Minutes worked, breaks taken off. For one that's still going, up to now. */
export function worked(c: Clocking, now = Date.now()): number {
  const end = c.out ? Date.parse(c.out) : now, on = !c.out && c.breakFrom ? now - Date.parse(c.breakFrom) : 0;
  return Math.max(0, Math.round((end - Date.parse(c.in) - on) / MIN) - c.breakMinutes);
}
const counts = (c: Clocking) => !c.cancelled && !!c.out;

// ---------------------------------------------------------------- who

/** Whose hours somebody can put right and check. */
export const clockPeople = rotaPeople;
/** Nobody checks their own, unless nobody else could. */
export function mayCheck(me: EmployeeProfile, employeeId: number, people: EmployeeProfile[]): boolean {
  if (!rotaPeople(me, people).some((p) => p.id === employeeId)) return false;
  return me.id !== employeeId || !people.some((p) => p.id !== me.id && p.status !== 'Dormant' && rotaPeople(p, people).some((x) => x.id === employeeId));
}

// ---------------------------------------------------------------- clocking

const mine = (id: number) => db.clockings.where('employeeId').equals(id).toArray();
async function open(id: number): Promise<Clocking | undefined> { return (await mine(id)).filter(isOpen).sort((a, b) => b.in.localeCompare(a.in))[0]; }

export async function clockIn(me: Pick<EmployeeProfile, 'id' | 'name'>, now = Date.now()): Promise<Clocking> {
  return db.transaction('rw', db.clockings, async () => {
    const had = await open(me.id!);
    if (had) throw new Error(forgot(had, now) ? 'You didn’t clock out last time. Say when you finished first.' : `You’re already clocked in, since ${timeAt(had.in)}.`);
    const c: Clocking = { id: newRecordId(), employeeId: me.id!, employeeName: me.name, date: dayHere(now), in: iso(now), breakMinutes: 0, fixes: [], updatedAt: iso(now) };
    await db.clockings.add(c);
    return c;
  });
}
async function onOpen(id: number, now: number, f: (c: Clocking) => Partial<Clocking>): Promise<Clocking> {
  return db.transaction('rw', db.clockings, async () => {
    const c = await open(id);
    if (!c) throw new Error('You aren’t clocked in.');
    if (forgot(c, now)) throw new Error('That was too long ago. Say when you finished instead.');
    const next = { ...c, ...f(c), updatedAt: iso(now) };
    await db.clockings.put(next);
    return next;
  });
}
const breakSoFar = (c: Clocking, now: number) => c.breakMinutes + (c.breakFrom ? Math.max(0, Math.round((now - Date.parse(c.breakFrom)) / MIN)) : 0);
export const startBreak = (id: number, now = Date.now()) => onOpen(id, now, (c) => { if (c.breakFrom) throw new Error('You’re already on a break.'); return { breakFrom: iso(now) }; });
export const endBreak = (id: number, now = Date.now()) => onOpen(id, now, (c) => { if (!c.breakFrom) throw new Error('You aren’t on a break.'); return { breakMinutes: breakSoFar(c, now), breakFrom: undefined }; });
/** Clocking out on a break ends the break too. */
export const clockOut = (id: number, now = Date.now()) => onOpen(id, now, (c) => ({ out: iso(now), breakMinutes: breakSoFar(c, now), breakFrom: undefined }));

// ---------------------------------------------------------------- putting it right

export interface Times { date: string; start: string; end: string; breakMinutes: number }
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function read(t: Times, now: number): { in: string; out: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date) || Number.isNaN(Date.parse(t.date))) throw new Error('Choose the day.');
  if (!TIME.test(t.start) || !TIME.test(t.end) || t.start === t.end) throw new Error('Say when it started and finished.');
  if (!Number.isInteger(t.breakMinutes) || t.breakMinutes < 0) throw new Error('Say how many minutes the break was, or 0.');
  // Finishing before you start means the next day, as on the rota.
  const from = wallTime(t.date, t.start), to = wallTime(t.end < t.start ? addDay(t.date, 1) : t.date, t.end);
  if (to > now) throw new Error('That hasn’t happened yet.');
  if (to - from > 24 * 60 * MIN || to - from <= t.breakMinutes * MIN) throw new Error('The break is longer than the time worked.');
  return { in: iso(from), out: iso(to) };
}
async function allowed(me: EmployeeProfile, employeeId: number): Promise<'own' | 'manager'> {
  const people = await db.employees.toArray(), who = people.find((x) => x.id === me.id) ?? me;
  if (mayCheck(who, employeeId, people)) return 'manager';
  if (me.id === employeeId) return 'own';
  throw new Error('That person isn’t in your team.');
}
/** Adds hours that were never clocked, or changes ones that are wrong. Once they've been checked, only a manager can. */
export async function fixTimes(me: EmployeeProfile, employeeId: number, t: Times, why: string, id?: string, now = Date.now()): Promise<Clocking> {
  if (!why.trim()) throw new Error('Say why, such as “Forgot to clock out”.');
  const as = await allowed(me, employeeId), at = read(t, now);
  return db.transaction('rw', db.clockings, db.employees, async () => {
    const all = await mine(employeeId), was = id ? all.find((c) => c.id === id) : undefined;
    if (id && !was) throw new Error('That isn’t here any more.');
    if (was?.checkedAt && as === 'own') throw new Error(`${was.checkedBy} has checked this. Ask them to change it.`);
    const clash = all.find((c) => c.id !== id && !c.cancelled && Date.parse(c.in) < Date.parse(at.out) && (c.out ? Date.parse(c.out) : now) > Date.parse(at.in));
    if (clash) throw new Error(`There’s already time from ${timeAt(clash.in)}${clash.out ? ` to ${timeAt(clash.out)}` : ''} then.`);
    const fix: Fix = { at: iso(now), by: me.name, why: why.trim().slice(0, 200), was: was ? { in: was.in, ...(was.out ? { out: was.out } : {}), breakMinutes: was.breakMinutes } : null };
    const c: Clocking = { id: was?.id ?? newRecordId(), employeeId, employeeName: was?.employeeName ?? (await db.employees.get(employeeId))?.name ?? me.name, date: t.date, ...at, breakMinutes: t.breakMinutes, fixes: [...(was?.fixes ?? []), fix], updatedAt: iso(now) };
    await db.clockings.put(c);
    return c;
  });
}
/** Takes one out of the hours. It stays, crossed out, with the reason. */
export async function cancelClocking(me: EmployeeProfile, id: string, why: string, now = Date.now()): Promise<void> {
  if (!why.trim()) throw new Error('Say why.');
  const c = await db.clockings.get(id);
  if (!c) throw new Error('That isn’t here any more.');
  if ((await allowed(me, c.employeeId)) === 'own' && c.checkedAt) throw new Error(`${c.checkedBy} has checked this. Ask them to change it.`);
  await db.clockings.put({ ...c, cancelled: true, checkedBy: undefined, checkedAt: undefined, fixes: [...c.fixes, { at: iso(now), by: me.name, why: why.trim().slice(0, 200), was: { in: c.in, ...(c.out ? { out: c.out } : {}), breakMinutes: c.breakMinutes } }], updatedAt: iso(now) });
}
/** Agrees somebody's week. Ones that are still open are left. */
export async function checkWeek(me: EmployeeProfile, employeeId: number, day: string, now = Date.now()): Promise<number> {
  if ((await allowed(me, employeeId)) !== 'manager') throw new Error('Somebody else has to check your hours.');
  return db.transaction('rw', db.clockings, async () => {
    const todo = (await mine(employeeId)).filter((c) => weekOf(day).includes(c.date) && counts(c) && !c.checkedAt);
    for (const c of todo) await db.clockings.update(c.id, { checkedBy: me.name, checkedAt: iso(now), updatedAt: iso(now) });
    return todo.length;
  });
}

// ---------------------------------------------------------------- the week

export interface DayRow { date: string; shifts: Shift[]; clockings: Clocking[]; minutes: number; /** In words, and never a judgement. */ notes: string[] }
const mins = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;
/** One day against the rota. Only shifts that have been published, and only once they should have started. */
export function dayRow(date: string, shifts: Shift[], clockings: Clocking[], now = Date.now(), /** Nobody's on a rota that isn't used. */ usesRota = true): DayRow {
  const plan = shifts.filter((s) => s.date === date && s.publishedAt).sort((a, b) => startsAt(a) - startsAt(b)), here = clockings.filter((c) => c.date === date).sort((a, b) => a.in.localeCompare(b.in)), on = here.filter((c) => !c.cancelled);
  const minutes = on.filter(counts).reduce((t, c) => t + worked(c, now), 0), notes: string[] = [];
  if (plan.length && !on.length && endsAt(plan[plan.length - 1]) < now) notes.push('On the rota, with nothing clocked.');
  if (usesRota && !plan.length && on.length) notes.push('Not on the rota.');
  if (plan.length && on.length) {
    const start = Math.round((Date.parse(on[0].in) - startsAt(plan[0])) / MIN), last = on[on.length - 1];
    if (Math.abs(start) > NEAR) notes.push(`Started ${mins(Math.abs(start))} ${start > 0 ? 'after' : 'before'} the rota says.`);
    if (last.out) { const end = Math.round((Date.parse(last.out) - endsAt(plan[plan.length - 1])) / MIN); if (Math.abs(end) > NEAR) notes.push(`Finished ${mins(Math.abs(end))} ${end > 0 ? 'after' : 'before'} the rota says.`); }
  }
  if (country() === 'GB') for (const c of on.filter(counts)) if (worked(c) + c.breakMinutes > 360 && c.breakMinutes < 20) notes.push('More than 6 hours with less than 20 minutes’ break.');
  if (on.some((c) => forgot(c, now))) notes.push('Not clocked out.');
  return { date, shifts: plan, clockings: here, minutes, notes };
}
export interface WeekRow { person: { id: number; name: string }; days: DayRow[]; minutes: number; /** What the rota had them down for. */ planned: number; toCheck: number; open: number; notes: number; over48: boolean }
export function weekRows(people: { id?: number; name: string }[], shifts: Shift[], clockings: Clocking[], day: string, now = Date.now()): WeekRow[] {
  const usesRota = shifts.some((s) => s.publishedAt && weekOf(day).includes(s.date));
  return people.filter((p) => p.id != null).map((p) => {
    const days = weekOf(day).map((d) => dayRow(d, shifts.filter((s) => s.employeeId === p.id), clockings.filter((c) => c.employeeId === p.id), now, usesRota)), all = days.flatMap((d) => d.clockings), minutes = days.reduce((t, d) => t + d.minutes, 0);
    return { person: { id: p.id!, name: p.name }, days, minutes, planned: Math.round(days.flatMap((d) => d.shifts).reduce((t, s) => t + shiftHours(s) * 60, 0)), toCheck: all.filter((c) => counts(c) && !c.checkedAt).length, open: all.filter(isOpen).length, notes: days.reduce((t, d) => t + d.notes.length, 0), over48: country() === 'GB' && minutes > 48 * 60 };
  });
}
/** For payroll: a line for each time somebody worked. */
export const hoursRows = (rows: WeekRow[]): unknown[][] => [
  ['Person', 'Day', 'Started', 'Finished', 'Break, minutes', 'Hours', 'Checked by', 'Changed'],
  ...rows.flatMap((r) => r.days.flatMap((d) => d.clockings.filter(counts).map((c) => [r.person.name, c.date, timeAt(c.in), timeAt(c.out!), c.breakMinutes, Math.round((worked(c) / 60) * 100) / 100, c.checkedBy ?? 'Not checked', c.fixes.map((f) => `${f.by}: ${f.why}`).join('; ')]))),
];
