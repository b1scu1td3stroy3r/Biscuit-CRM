// packages/storage/src/ticketTargets.ts
//
// How quickly customers' tickets should be answered and sorted out, by
// priority, and who's told when one is running late. Rules only.
//
// The clock runs in the hours the business is open, unless it's set to run all
// the time, and stops while waiting for the customer. Tickets from before
// targets were switched on are never judged by them. Everything is worked out
// from the ticket when it's looked at, so changing a target changes the results.

import { locale } from './country';
import type { CustomerTicket, EmployeeProfile } from './db';
import { rank, scopeOf } from './progression';

export type Priority = CustomerTicket['priority'];
export const PRIORITIES: Priority[] = ['Urgent', 'High', 'Normal'];

export interface TicketTargets {
  /** Hours to the first reply, and until it's sorted out. */
  reply: Record<Priority, number>;
  fix: Record<Priority, number>;
  /** Counts nights, weekends and bank holidays too. */
  always: boolean;
  /** 0 = Sunday. */
  days: number[];
  opens: string;
  closes: string;
  /** Hours late before directors are told as well. */
  directorsAfter: number;
  /** When they were switched on. */
  since: string;
}

/** Somewhere to start, not a standard: each business sets its own. */
export const startingTargets = (since: string): TicketTargets => ({ reply: { Urgent: 1, High: 4, Normal: 8 }, fix: { Urgent: 4, High: 16, Normal: 40 }, always: false, days: [1, 2, 3, 4, 5], opens: '09:00', closes: '17:00', directorsAfter: 8, since });

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const good = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 2000;

/** Undefined if there are none, or if what arrived can't be used. */
export function cleanTargets(raw: any): TicketTargets | undefined {
  if (!raw || typeof raw !== 'object' || !Number.isFinite(Date.parse(raw.since))) return undefined;
  const base = startingTargets(raw.since);
  const hours = (from: any, spare: Record<Priority, number>) => Object.fromEntries(PRIORITIES.map((p) => [p, good(from?.[p]) ? from[p] : spare[p]])) as Record<Priority, number>;
  const days = Array.isArray(raw.days) ? [...new Set<number>(raw.days.filter((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort() : base.days;
  const times = TIME.test(raw.opens) && TIME.test(raw.closes) && raw.opens < raw.closes;
  return { reply: hours(raw.reply, base.reply), fix: hours(raw.fix, base.fix), always: raw.always === true, days: days.length ? days : base.days, opens: times ? raw.opens : base.opens, closes: times ? raw.closes : base.closes, directorsAfter: good(raw.directorsAfter) ? raw.directorsAfter : base.directorsAfter, since: raw.since };
}

export function targetsProblem(t: TicketTargets): string | null {
  if (PRIORITIES.some((p) => !good(t.reply[p]) || !good(t.fix[p]))) return 'Ticket targets need a number of hours, above 0 and up to 2,000.';
  const slow = PRIORITIES.find((p) => t.reply[p] > t.fix[p]);
  if (slow) return `${slow} tickets should be answered before they’re sorted out.`;
  if (!good(t.directorsAfter)) return 'Say how many hours late a ticket is before directors are told.';
  if (!t.always && !t.days.length) return 'Choose the days you’re open for tickets.';
  if (!t.always && !(TIME.test(t.opens) && TIME.test(t.closes) && t.opens < t.closes)) return 'Ticket hours need to open before they close.';
  return null;
}

// ------------------------------------------------------------- working time

const MIN = 60_000;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** The hours open on the local day `n` days after `from`, or null. Built from the calendar, so clocks changing doesn't shift them. */
function openOn(from: Date, n: number, t: TicketTargets, holidays: Set<string>): [number, number] | null {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + n);
  if (!t.days.includes(d.getDay()) || holidays.has(ymd(d))) return null;
  const at = (m: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(m / 60), m % 60).getTime();
  return [at(minutesOf(t.opens)), at(minutesOf(t.closes))];
}

/** Minutes the business was open between two times. */
export function openMinutes(from: number, to: number, t: TicketTargets, holidays: Set<string>): number {
  if (!(to > from)) return 0;
  if (t.always) return (to - from) / MIN;
  const start = new Date(from);
  let sum = 0;
  for (let n = 0; n < 4000; n++) {
    if (new Date(start.getFullYear(), start.getMonth(), start.getDate() + n).getTime() >= to) break;
    const day = openOn(start, n, t, holidays);
    if (day) sum += Math.max(0, Math.min(to, day[1]) - Math.max(from, day[0]));
  }
  return sum / MIN;
}

/** The time that's so many open minutes later. */
export function afterMinutes(from: number, minutes: number, t: TicketTargets, holidays: Set<string>): number {
  if (t.always) return from + minutes * MIN;
  const start = new Date(from);
  let left = minutes * MIN;
  for (let n = 0; n < 4000; n++) {
    const day = openOn(start, n, t, holidays);
    if (!day) continue;
    const begin = Math.max(from, day[0]), room = day[1] - begin;
    if (room <= 0) continue;
    if (left <= room) return begin + left;
    left -= room;
  }
  return Infinity;
}

// -------------------------------------------------------------- one ticket

export type Mark = 'met' | 'missed' | 'late' | 'soon' | 'ok' | 'paused';
export interface Clock { due: number; mark: Mark }
export interface Standing { reply: Clock; fix: Clock; /** Waiting for the customer. */ paused: boolean }

const when = (s: unknown) => (typeof s === 'string' ? Date.parse(s) : NaN);
const waitsOf = (t: CustomerTicket) => (Array.isArray(t.waits) ? t.waits : []).map((w) => ({ from: when(w?.from), to: w?.to ? when(w.to) : Infinity })).filter((w) => !Number.isNaN(w.from) && !Number.isNaN(w.to));
export const isWaiting = (t: CustomerTicket) => t.status !== 'Resolved' && waitsOf(t).some((w) => w.to === Infinity);

/** How a ticket stands against its targets, or null if they don't apply to it. */
export function standing(ticket: CustomerTicket, t: TicketTargets | undefined, holidays: Set<string>, now = Date.now()): Standing | null {
  const opened = when(ticket.openedAt);
  if (!t || Number.isNaN(opened) || opened < Date.parse(t.since) || !PRIORITIES.includes(ticket.priority)) return null;
  const paused = isWaiting(ticket);
  const clock = (start: number, hours: number, ended: number, stops: boolean): Clock => {
    const end = Number.isNaN(ended) ? now : ended;
    // Time spent waiting for the customer is added on, however many times it happened.
    const waited = stops ? waitsOf(ticket).reduce((a, w) => a + openMinutes(Math.max(start, w.from), Math.min(end, w.to), t, holidays), 0) : 0;
    const due = afterMinutes(start, hours * 60 + waited, t, holidays);
    if (!Number.isNaN(ended)) return { due, mark: ended <= due ? 'met' : 'missed' };
    if (now > due) return { due, mark: 'late' };
    if (stops && paused) return { due, mark: 'paused' };
    return { due, mark: openMinutes(now, due, t, holidays) <= hours * 15 ? 'soon' : 'ok' }; // the last quarter
  };
  const done = ticket.status === 'Resolved' ? when(ticket.resolvedAt) : NaN;
  const replied = when(ticket.repliedAt);
  const again = when(ticket.reopenedAt);
  return {
    paused,
    // Sorting it out straight away counts as answering.
    reply: clock(opened, t.reply[ticket.priority], Number.isNaN(replied) ? done : replied, false),
    fix: clock(Number.isNaN(again) ? opened : again, t.fix[ticket.priority], done, true),
  };
}

/** What to do about it next: the reply until there's been one, then the fix. */
export const nextClock = (s: Standing): Clock & { what: 'reply' | 'fix' } => (s.reply.mark === 'met' || s.reply.mark === 'missed' ? { ...s.fix, what: 'fix' } : { ...s.reply, what: 'reply' });

// ------------------------------------------------------------ who's told

export interface Alert { key: string; ticket: CustomerTicket; what: 'reply' | 'fix'; mark: 'late' | 'soon'; due: number; mine: boolean }

const sameName = (a: string | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The tickets this person should hear about, latest first.
 * Running out of time: whoever has it, or Customer Services if nobody does.
 * Late: also whoever manages them. Later still, or with no manager: directors.
 */
export function alertsFor(me: EmployeeProfile, tickets: CustomerTicket[], people: EmployeeProfile[], t: TicketTargets | undefined, holidays: Set<string>, now = Date.now()): Alert[] {
  if (!t) return [];
  const staff = people.filter((p) => p.status !== 'Dormant');
  const top = (p: EmployeeProfile) => rank(p.tier) >= 3 || p.department === 'MD';
  const desk = staff.filter((p) => p.department === 'Customer Services');
  const out: Alert[] = [];
  for (const ticket of tickets) {
    if (ticket.status === 'Resolved') continue;
    const s = standing(ticket, t, holidays, now);
    if (!s) continue;
    const c = nextClock(s);
    if (c.mark !== 'late' && c.mark !== 'soon') continue;
    const has = staff.find((p) => sameName(ticket.assignedTo, p.name));
    const doing = has ? [has] : desk;
    const mine = doing.some((p) => p.id === me.id);
    let told = mine || !doing.length && top(me);
    if (!told && c.mark === 'late') {
      const managers = staff.filter((p) => !top(p) && scopeOf(p, staff).some((x) => doing.some((y) => y.id === x.id)));
      const muchLater = openMinutes(c.due, now, t, holidays) >= t.directorsAfter * 60;
      told = managers.some((p) => p.id === me.id) || (top(me) && (!managers.length || muchLater));
    }
    if (told) out.push({ key: `${ticket.id}:${c.what}:${c.mark}`, ticket, what: c.what, mark: c.mark, due: c.due, mine });
  }
  return out.sort((a, b) => a.due - b.due);
}

// ---------------------------------------------------------------- results

export interface Result { met: number; of: number }
export interface Results { reply: Result; fix: Result; by: Record<Priority, { reply: Result; fix: Result }>; late: number }
export const share = (r: Result) => (r.of ? Math.round((r.met / r.of) * 100) : null);

/** How tickets opened in the last so many days have gone. One that's still going counts only once it's late. */
export function results(tickets: CustomerTicket[], t: TicketTargets | undefined, holidays: Set<string>, days = 30, now = Date.now()): Results {
  const none = (): Result => ({ met: 0, of: 0 });
  const out: Results = { reply: none(), fix: none(), by: Object.fromEntries(PRIORITIES.map((p) => [p, { reply: none(), fix: none() }])) as Results['by'], late: 0 };
  for (const k of tickets) {
    const s = standing(k, t, holidays, now);
    if (!s) continue;
    if (k.status !== 'Resolved' && nextClock(s).mark === 'late') out.late++;
    if (when(k.openedAt) < now - days * 86_400_000) continue;
    for (const w of ['reply', 'fix'] as const) {
      const m = s[w].mark;
      if (m !== 'met' && m !== 'missed' && m !== 'late') continue;
      for (const r of [out[w], out.by[k.priority][w]]) { r.of++; if (m === 'met') r.met++; }
    }
  }
  return out;
}

/** "Today 14:30", "tomorrow 09:15" or "Mon 5 Jan, 10:00". */
export function showDue(due: number, now = Date.now()): string {
  const d = new Date(due), t = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), n = new Date(now);
  const day = (k: number) => ymd(new Date(n.getFullYear(), n.getMonth(), n.getDate() + k));
  return ymd(d) === day(0) ? `today ${t}` : ymd(d) === day(1) ? `tomorrow ${t}` : ymd(d) === day(-1) ? `yesterday ${t}` : `${d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })}, ${t}`;
}
