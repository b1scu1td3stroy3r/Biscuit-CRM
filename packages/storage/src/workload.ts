// packages/storage/src/workload.ts
//
// How full everyone's weeks are: hours booked on jobs, tasks and boards,
// against the hours they work once days off are taken out. Rules only.
//
// Work with a deadline is spread evenly over that person's working days from
// today until it's due. Late work goes on the next day they work. Work with no
// estimate can't be counted in hours, so it's listed, never guessed at.

import type { BoardTask, EmployeeProfile, LeaveRequest } from './db';
import type { Job } from './jobs';
import { isMine, LeaveEmployee } from './leave';
import { dueOn, isDone, Ref, WorkBoard, WorkItem } from './workBoards';

export interface Work { personId?: number; what: string; from: 'Job' | 'Task' | 'Board'; hours?: number; /** Set if it's fixed to one day. */ on?: string; start?: string; due?: string }

/** Where this computer keeps the hours in a working day. */
export const HOURS_KEY = 'biscuit_hours_per_day';

const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const add = (d: string, n: number) => iso(Date.parse(d) + n * DAY);
const round = (n: number) => Math.round(n * 10) / 10;
/** The Monday of a date's week. */
export const monday = (d: string) => add(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));

export interface Source {
  people: EmployeeProfile[];
  jobs: Job[];
  tasks: BoardTask[];
  boards: { board: WorkBoard; items: WorkItem[] }[];
  /** The person on this computer that a board's reference means. */
  find: (r: Ref) => EmployeeProfile | undefined;
}

/** Everything still to do, from wherever it's kept. */
export function collectWork(s: Source): Work[] {
  const out: Work[] = [];
  for (const j of s.jobs) if (j.status === 'booked' || j.status === 'started') out.push({ personId: j.employeeId ?? undefined, what: `${j.title}, ${j.customerName}`, from: 'Job', hours: j.plannedMinutes / 60, on: j.date });
  const byName = new Map(s.people.map((p) => [p.name.trim().toLowerCase(), p.id]));
  for (const t of s.tasks) if (t.status !== 'Done') out.push({ personId: byName.get((t.assignee || '').trim().toLowerCase()), what: t.title, from: 'Task', hours: t.hours, start: t.startDate || undefined, due: t.dueDate || undefined });
  for (const { board, items } of s.boards) {
    const person = board.fields.find((f) => f.type === 'person');
    const hours = board.fields.find((f) => f.type === 'hours' && !f.calc);
    const pct = board.fields.find((f) => f.type === 'percent');
    // A list of vehicles or applicants isn't work to plan. A board is, once it has a column for hours.
    if (!person || !hours) continue;
    for (const i of items) {
      if (isDone(board, i)) continue;
      const ref = i.values[person.id] as Ref | undefined;
      const h = i.values[hours.id] as number | undefined;
      const left = h === undefined ? undefined : h * (1 - ((pct && (i.values[pct.id] as number)) || 0) / 100);
      out.push({ personId: ref && s.find(ref)?.id, what: `${i.name} (${board.name})`, from: 'Board', hours: left, due: dueOn(board, i) });
    }
  }
  return out;
}

export interface Pattern { workDays: number[]; hoursPerDay: number; bankHolidays: Set<string> }

/** Hours someone works on a day: none on days off, bank holidays or approved leave, half on a half day. */
export function hoursOn(p: LeaveEmployee, day: string, leave: LeaveRequest[], w: Pattern): number {
  const days = p.workDays?.length ? p.workDays : w.workDays;
  if (!days.includes(new Date(`${day}T00:00:00Z`).getUTCDay()) || w.bankHolidays.has(day)) return 0;
  let share = 1;
  for (const l of leave) {
    if (l.status !== 'Approved' || day < l.startDate || day > l.endDate || !isMine(l, p)) continue;
    share -= (l.halfStart && day === l.startDate) || (l.halfEnd && day === l.endDate) ? 0.5 : 1;
  }
  return Math.max(0, share) * w.hoursPerDay;
}

export interface Week { start: string; capacity: number; booked: number; work: { what: string; from: Work['from']; hours: number }[]; /** Hours by day, Monday first. */ days: { capacity: number; booked: number }[] }
export interface PersonLoad { person: EmployeeProfile; weeks: Week[]; /** Open work with no estimate or no deadline, so it isn't in the hours. */ unplanned: Work[]; late: number }

export function planWorkload(people: EmployeeProfile[], work: Work[], leave: LeaveRequest[], w: Pattern, today: string, weeks = 6): PersonLoad[] {
  const first = monday(today), end = add(first, weeks * 7 - 1);
  const starts = Array.from({ length: weeks }, (_, n) => add(first, n * 7));
  return people.map((person) => {
    const cap = new Map<string, number>();
    const can = (d: string) => { let h = cap.get(d); if (h === undefined) cap.set(d, h = hoursOn(person as LeaveEmployee, d, leave, w)); return h; };
    const rows: Week[] = starts.map((start) => ({ start, booked: 0, work: [], capacity: 0, days: Array.from({ length: 7 }, () => ({ capacity: 0, booked: 0 })) }));
    // Only what's left of this week: yesterday's hours can't be used.
    rows.forEach((r) => { for (let n = 0; n < 7; n++) { const d = add(r.start, n); if (d >= today) r.capacity += r.days[n].capacity = can(d); } });
    const book = (d: string, x: Work, h: number) => {
      const r = rows[Math.floor((Date.parse(d) - Date.parse(first)) / (7 * DAY))];
      if (!r || h <= 0) return;
      r.booked += h;
      r.days[(Date.parse(d) - Date.parse(r.start)) / DAY].booked += h;
      const same = r.work.find((y) => y.what === x.what && y.from === x.from);
      if (same) same.hours += h; else r.work.push({ what: x.what, from: x.from, hours: h });
    };
    const unplanned: Work[] = [];
    let late = 0;
    // Late work still has to be done, so it can't sit on a weekend or in their leave where nobody would count it.
    let next = today;
    for (let n = 0; n < 60 && !can(next); n++) next = add(next, 1);
    for (const x of work) {
      if (x.personId !== person.id) continue;
      const by = x.on ?? x.due;
      if (by && by < today) late++;
      if (x.hours === undefined || !by) { unplanned.push(x); continue; }
      if (by < today) { book(next, x, x.hours); continue; }
      if (x.on) { book(x.on, x, x.hours); continue; }
      const from = x.start && x.start > today && x.start <= by ? x.start : today;
      const days: string[] = [];
      for (let d = from; d <= by && days.length < 800; d = add(d, 1)) if (can(d) > 0) days.push(d);
      // Due before they next work: it lands on the last day it could be done, and shows as too much.
      if (!days.length) days.push(by);
      for (const d of days) if (d <= end) book(d, x, x.hours / days.length);
    }
    for (const r of rows) { r.capacity = round(r.capacity); r.booked = round(r.booked); r.work = r.work.map((y) => ({ ...y, hours: round(y.hours) })).sort((a, b) => b.hours - a.hours); }
    return { person, weeks: rows, unplanned, late };
  });
}

export type Load = 'away' | 'free' | 'busy' | 'full' | 'over';
export function loadOf(w: Pick<Week, 'capacity' | 'booked'>): Load {
  if (!w.capacity) return w.booked ? 'over' : 'away';
  const p = w.booked / w.capacity;
  return p > 1.001 ? 'over' : p >= 0.85 ? 'full' : p >= 0.5 ? 'busy' : 'free';
}

export interface Fit { free: number; enough: boolean; /** Most free first. */ people: { name: string; free: number }[] }
/**
 * Whether these people have enough free hours for new work by a date, counting
 * the days up to and including it. Someone with too much one week needs hours
 * from another to catch up, so that comes off what they have free.
 */
export function canTakeOn(rows: PersonLoad[], hours: number, by: string): Fit {
  const free = (r: PersonLoad) => Math.max(0, r.weeks.reduce((t, w) => t + w.days.reduce((a, d, n) => (add(w.start, n) <= by ? a + d.capacity - d.booked : a), 0), 0));
  const people = rows.map((r) => ({ name: r.person.name, free: round(free(r)) })).filter((p) => p.free > 0).sort((a, b) => b.free - a.free);
  const total = round(people.reduce((a, p) => a + p.free, 0));
  return { free: total, enough: total >= hours, people };
}
/** How many weeks to plan so a date is covered, up to a year. */
export const weeksTo = (today: string, by: string) => Math.min(53, Math.max(1, Math.floor((Date.parse(by) - Date.parse(monday(today))) / (7 * DAY)) + 1));
