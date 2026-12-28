// packages/storage/src/rota.ts
//
// Who's working when. Rules only: how long a shift is, and what to look at
// before asking someone to work it. Saving is in rotaStore.ts.
//
// The limits are the ones for workers over 18 on GOV.UK (checked 27 December
// 2026): a 20-minute break in a day of more than 6 hours, 11 hours between
// working days, 24 hours clear in a week or 48 in a fortnight, and 48 hours a
// week on average. They're warnings, because some jobs and people have
// different rules, and Biscuit doesn't know anyone's age.

import { locale } from './country';
import type { LeaveRequest } from './db';
import { isMine, LeaveEmployee } from './leave';
import { monday } from './workload';

export interface Shift {
  id: string;
  /** Nobody yet if it's empty. */
  employeeId?: number;
  employeeName?: string;
  date: string;
  /** 24-hour. An end at or before the start is on the next day. */
  start: string;
  end: string;
  breakMinutes: number;
  what?: string;
  /** Until it's published, only the computer it was written on has it. */
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
}
export type ShiftInput = Pick<Shift, 'employeeId' | 'date' | 'start' | 'end' | 'breakMinutes' | 'what'>;

const HOUR = 3_600_000, DAY = 24 * HOUR;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
export const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const weekOf = (d: string) => Array.from({ length: 7 }, (_, n) => addDay(monday(d), n));

const wall = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
/** The moment a UK clock shows this. A night shift is an hour longer or shorter when the clocks change. */
export function ukTime(date: string, time: string): number {
  const want = Date.parse(`${date}T${time}:00Z`);
  const shows = (t: number) => { const p = Object.fromEntries(wall.formatToParts(t).map((x) => [x.type, x.value])); return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`); };
  const first = want - (shows(want) - want);
  return first - (shows(first) - want);
}
export const startsAt = (s: Pick<Shift, 'date' | 'start'>) => ukTime(s.date, s.start);
export const endsAt = (s: Pick<Shift, 'date' | 'start' | 'end'>) => ukTime(s.end <= s.start ? addDay(s.date, 1) : s.date, s.end);
/** Hours worked, without the break. */
export const shiftHours = (s: Pick<Shift, 'date' | 'start' | 'end' | 'breakMinutes'>) => Math.round((endsAt(s) - startsAt(s) - s.breakMinutes * 60_000) / 36_000) / 100;
export const showHours = (h: number) => `${Math.round(h * 100) / 100} h`;

export function shiftProblem(s: ShiftInput): string | null {
  if (!DATE.test(s.date) || Number.isNaN(Date.parse(s.date))) return 'Choose the day.';
  if (!TIME.test(s.start) || !TIME.test(s.end)) return 'Choose when it starts and ends.';
  if (s.start === s.end) return 'It starts and ends at the same time.';
  if (!Number.isInteger(s.breakMinutes) || s.breakMinutes < 0) return 'Say how many minutes the break is, or 0.';
  if (shiftHours(s) <= 0) return 'The break is longer than the shift.';
  return null;
}

const same = (a: Pick<Shift, 'employeeId'>, b: Pick<Shift, 'employeeId'>) => a.employeeId != null && a.employeeId === b.employeeId;
const overlap = (a: Shift, b: Shift) => startsAt(a) < endsAt(b) && startsAt(b) < endsAt(a);
/** A shift they already have at the same time. Nobody can be in two places. */
export const clashWith = (s: Shift, all: Shift[]) => all.find((o) => o.id !== s.id && same(o, s) && overlap(o, s));

const name = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const span = (s: Shift) => `${s.start} to ${s.end}`;

/** What to look at before asking someone to work this. Empty if there's nothing. */
export function shiftWarnings(s: Shift, all: Shift[], person: LeaveEmployee | undefined, leave: LeaveRequest[]): string[] {
  if (s.employeeId == null || shiftProblem(s)) return [];
  const out: string[] = [], who = person?.name || s.employeeName || 'They';
  const mine = [...all.filter((o) => o.id !== s.id && same(o, s) && !shiftProblem(o)), s].sort((a, b) => startsAt(a) - startsAt(b));
  if (person) {
    const last = s.end <= s.start && s.end > '00:00' ? addDay(s.date, 1) : s.date; // a night shift runs into the next day
    const off = leave.filter((l) => l.status !== 'Declined' && isMine(l, person) && l.startDate <= last && l.endDate >= s.date);
    const booked = off.find((l) => l.status === 'Approved'), asked = off.find((l) => l.status === 'Pending');
    if (booked) out.push((booked.halfStart && booked.startDate === s.date) || (booked.halfEnd && booked.endDate === s.date) ? `${who} has half a day off then.` : `${who} is on leave then.`);
    else if (asked) out.push(`${who} has asked for that time off, and it hasn’t been decided.`);
    if (person.workDays?.length && !person.workDays.includes(new Date(`${s.date}T00:00:00Z`).getUTCDay())) out.push(`${who} doesn’t usually work on a ${name(s.date).split(',')[0].split(' ')[0]}.`);
  }
  const hours = shiftHours(s);
  if (hours + s.breakMinutes / 60 > 6 && s.breakMinutes < 20) out.push('A day of more than 6 hours needs a break of at least 20 minutes.');
  // Two shifts that start on one day are a split shift. The 11 hours are between one day's last and the next day's first.
  const before = mine.filter((o) => o.date < s.date).pop(), after = mine.find((o) => o.date > s.date);
  const short = (a: Shift, b: Shift) => { const gap = (startsAt(b) - endsAt(a)) / HOUR; return gap >= 0 && gap < 11 ? Math.round(gap * 10) / 10 : null; };
  const g1 = before && short(before, mine.find((o) => o.date === s.date)!), g2 = after && short(mine.filter((o) => o.date === s.date).pop()!, after);
  if (g1 != null) out.push(`Only ${g1} hours after finishing on ${name(before!.date)}. It should be 11.`);
  if (g2 != null) out.push(`Only ${g2} hours before starting on ${name(after!.date)}. It should be 11.`);
  const week = weekOf(s.date), inWeek = mine.filter((o) => week.includes(o.date)), total = inWeek.reduce((n, o) => n + shiftHours(o), 0);
  if (total > 48) out.push(`${showHours(total)} that week. The limit is 48 on average, unless they’ve agreed to more in writing.`);
  if (!hasDayOff(mine, week[0])) out.push('No 24 hours clear that week. That’s only all right if they get 48 clear over the fortnight.');
  return out;
}

/** Whether there's a gap of 24 hours somewhere in the week. */
export function hasDayOff(mine: Shift[], start: string): boolean {
  const from = ukTime(start, '00:00'), to = ukTime(addDay(start, 7), '00:00');
  let free = from;
  for (const s of [...mine].sort((a, b) => startsAt(a) - startsAt(b))) {
    if (endsAt(s) <= from || startsAt(s) >= to) continue;
    if (startsAt(s) - free >= DAY) return true;
    free = Math.max(free, endsAt(s));
  }
  return to - free >= DAY;
}

/** What copying a week would add. Leaves out anyone who's off, has left, or already has something then. */
export function planCopy(from: string, to: string, shifts: Shift[], people: LeaveEmployee[], leave: LeaveRequest[], may: (s: Shift) => boolean = () => true): { add: ShiftInput[]; skipped: string[] } {
  const days = weekOf(from), move = Math.round((Date.parse(monday(to)) - Date.parse(monday(from))) / DAY), add: ShiftInput[] = [], skipped: string[] = [];
  const target: Shift[] = shifts.filter((s) => weekOf(to).includes(s.date));
  // Counted, because two open shifts can be alike and both be wanted. Copying again adds nothing.
  const alike = (s: Shift) => [s.employeeId ?? '', s.date, s.start, s.end, s.what || ''].join('|'), there = new Map<string, number>();
  for (const s of target) there.set(alike(s), (there.get(alike(s)) ?? 0) + 1);
  for (const s of shifts.filter((x) => days.includes(x.date) && may(x)).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))) {
    const next: Shift = { ...s, id: `copy-${s.id}`, date: addDay(s.date, move), publishedAt: undefined };
    const p = people.find((x) => x.id === s.employeeId), who = s.employeeId == null ? 'The open shift' : p?.name || s.employeeName || 'Someone';
    const already = there.get(alike(next)) ?? 0;
    if (already) { there.set(alike(next), already - 1); continue; }
    const why = s.employeeId != null && (!p || p.status === 'Dormant') ? 'has left' : p && leave.some((l) => l.status === 'Approved' && isMine(l, p) && l.startDate <= next.date && l.endDate >= next.date) ? 'is off' : clashWith(next, target) ? 'is already working then' : '';
    if (why) { skipped.push(`${who} on ${name(next.date)} (${why})`); continue; }
    target.push(next);
    add.push({ employeeId: next.employeeId, date: next.date, start: next.start, end: next.end, breakMinutes: next.breakMinutes, what: next.what });
  }
  return { add, skipped };
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** A week to print and put on the wall. Only what's been published. */
export function rotaHtml(week: string[], people: { id?: number; name: string }[], shifts: Shift[], business: string): string {
  const out = shifts.filter((s) => s.publishedAt);
  const cell = (id: number | undefined, d: string) => out.filter((s) => s.employeeId === id && s.date === d).sort((a, b) => a.start.localeCompare(b.start)).map((s) => `<div>${esc(span(s))}${s.what ? `<br><small>${esc(s.what)}</small>` : ''}</div>`).join('');
  const rows = [...people.filter((p) => out.some((s) => s.employeeId === p.id && week.includes(s.date))), ...(out.some((s) => s.employeeId == null && week.includes(s.date)) ? [{ id: undefined, name: 'Nobody yet' }] : [])];
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Rota</title><style>@page{size:landscape}body{font-family:system-ui;padding:24px;color:#111}table{width:100%;border-collapse:collapse}td,th{border:1px solid #bbb;padding:6px;text-align:left;vertical-align:top;font-size:13px}</style></head><body><h1>${esc(business || 'Rota')}: week of ${esc(name(week[0]))}</h1><table><tr><th>Name</th>${week.map((d) => `<th>${esc(name(d))}</th>`).join('')}</tr>${rows.map((p) => `<tr><th>${esc(p.name)}</th>${week.map((d) => `<td>${cell(p.id, d)}</td>`).join('')}</tr>`).join('')}</table></body></html>`;
}
