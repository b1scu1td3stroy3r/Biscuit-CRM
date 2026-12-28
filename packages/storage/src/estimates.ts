// packages/storage/src/estimates.ts
//
// How long work took against how long it was meant to, and how departments
// compare. Rules only. Jobs carry both figures. Tasks and board items have an
// estimate, and the time people record against them (timeTracking.ts).

import type { BoardTask, CustomerTicket, EmployeeProfile } from './db';
import type { Job } from './jobs';
import type { Quote } from './quoting';
import { results, share, TicketTargets } from './ticketTargets';
import { onOf, TimeEntry } from './timeTracking';
import { isDone, Ref, WorkBoard, WorkItem } from './workBoards';
import type { PersonLoad } from './workload';

const r1 = (n: number) => Math.round(n * 10) / 10;
const before = (today: string, days: number) => new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);

/** Hours recorded against each task and board item, the last day any was, and who recorded the most. */
export function timeOn(entries: TimeEntry[]): Map<string, { hours: number; last: string; by?: number }> {
  const out = new Map<string, { hours: number; last: string; by?: number }>(), each = new Map<string, Map<number, number>>();
  for (const e of entries) {
    const on = onOf(e);
    if (!on || !(e.minutes > 0)) continue;
    const k = `${on.kind}:${on.id}`, had = out.get(k) ?? { hours: 0, last: '' };
    const who = each.get(k) ?? new Map<number, number>();
    if (typeof e.employeeId === 'number') who.set(e.employeeId, (who.get(e.employeeId) ?? 0) + e.minutes);
    each.set(k, who);
    out.set(k, { hours: had.hours + e.minutes / 60, last: e.date > had.last ? e.date : had.last, by: [...who].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] });
  }
  return out;
}
/** The estimate on a board item: its first column of hours, as Workload uses. */
export const plannedOn = (b: Pick<WorkBoard, 'fields'>, i: Pick<WorkItem, 'values'>): number | undefined => { const f = b.fields.find((x) => x.type === 'hours' && !x.calc); return f ? (i.values[f.id] as number | undefined) : undefined; };

export interface Took { id: string; what: string; /** Jobs, Tasks, or the board's name. */ kind: string; personId?: number; planned: number; actual: number }
export interface Source { people: EmployeeProfile[]; jobs: Job[]; tasks: BoardTask[]; boards: { board: WorkBoard; items: WorkItem[] }[]; entries: TimeEntry[]; find: (r: Ref) => EmployeeProfile | undefined }
export interface Compared {
  /** Finished in the time asked about, with an estimate and time recorded. */
  finished: Took[];
  /** Not finished, and already past its estimate. */
  over: Took[];
  /** Finished with time recorded, but nothing to compare it with. */
  noEstimate: { personId?: number }[];
}

export function compare(s: Source, today: string, days = 90): Compared {
  const from = before(today, days), time = timeOn(s.entries), out: Compared = { finished: [], over: [], noEstimate: [] };
  const byName = new Map(s.people.map((p) => [p.name.trim().toLowerCase(), p.id]));
  const put = (t: Omit<Took, 'planned' | 'actual'>, planned: number | undefined, actual: number | undefined, done: boolean, on: string) => {
    if (!actual || (done && (on < from || on > today))) return;
    if (!planned) { if (done) out.noEstimate.push({ personId: t.personId }); return; }
    if (done) out.finished.push({ ...t, planned, actual }); else if (actual > planned) out.over.push({ ...t, planned, actual });
  };
  for (const j of s.jobs) if (j.status === 'done') put({ id: `job:${j.id}`, what: `${j.title}, ${j.customerName}`, kind: 'Jobs', personId: j.employeeId }, j.plannedMinutes / 60, j.minutes / 60, true, j.finishedOn || j.date);
  for (const t of s.tasks) { const got = time.get(`task:${t.id}`); put({ id: `task:${t.id}`, what: t.title, kind: 'Tasks', personId: byName.get((t.assignee || '').trim().toLowerCase()) ?? got?.by }, t.hours, got?.hours, t.status === 'Done', got?.last ?? ''); }
  for (const { board, items } of s.boards) {
    const who = board.fields.find((f) => f.type === 'person');
    for (const i of items) { const got = time.get(`item:${i.id}`), ref = who && (i.values[who.id] as Ref | undefined); put({ id: `item:${i.id}`, what: i.name, kind: board.name, personId: (ref && s.find(ref)?.id) ?? got?.by }, plannedOn(board, i), got?.hours, isDone(board, i), got?.last ?? ''); }
  }
  const worst = (a: Took, b: Took) => b.actual - b.planned - (a.actual - a.planned) || a.what.localeCompare(b.what);
  out.finished.sort(worst); out.over.sort(worst);
  return out;
}

/** Fewer than this and one odd job would decide the answer. */
export const ENOUGH = 5;
export interface Accuracy { kind: string; count: number; planned: number; actual: number; /** Hours it takes for each hour estimated. */ ratio: number | null }
export function accuracy(kind: string, list: Took[]): Accuracy {
  const planned = list.reduce((t, x) => t + x.planned, 0), actual = list.reduce((t, x) => t + x.actual, 0);
  return { kind, count: list.length, planned: r1(planned), actual: r1(actual), ratio: list.length >= ENOUGH && planned > 0 ? Math.round((actual / planned) * 100) / 100 : null };
}
export function byKind(list: Took[]): Accuracy[] {
  const kinds = new Map<string, Took[]>();
  for (const t of list) kinds.set(t.kind, [...(kinds.get(t.kind) ?? []), t]);
  return [...kinds].map(([k, l]) => accuracy(k, l)).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
}
/** What to do with it, in words. Within a tenth is as good as estimates get. */
export function sayRatio(r: number | null, count: number): string {
  if (r === null) return `Needs ${ENOUGH - count} more to say`;
  if (r > 1.1) return `Takes ${Math.round((r - 1) * 100)}% longer than you think`;
  return r < 0.9 ? `Takes ${Math.round((1 - r) * 100)}% less than you think` : 'About right';
}

// ------------------------------------------------------------- departments

export interface DeptRow {
  name: string;
  people: number;
  /** Booked as a share of the hours they have, in the three weeks from Monday. Null if they have none. */
  full: number | null;
  late: number;
  /** Recorded in the last 30 days. */
  hours: number;
  estimates: Accuracy;
  /** Tickets sorted out in time, of those due in the last 30 days. */
  tickets: number | null;
  /** Quotes their people wrote that were accepted in the last 30 days. */
  won: number;
}
export function departments(r: { team: EmployeeProfile[]; loads: PersonLoad[]; entries: TimeEntry[]; finished: Took[]; tickets: CustomerTicket[]; targets?: TicketTargets; holidays: Set<string>; quotes: Quote[] }, today: string, now = Date.now()): DeptRow[] {
  const from = before(today, 30), groups = new Map<string, EmployeeProfile[]>();
  for (const p of r.team) groups.set(p.department || 'No department', [...(groups.get(p.department || 'No department') ?? []), p]);
  return [...groups].map(([name, people]) => {
    const ids = new Set(people.map((p) => p.id)), names = new Set(people.map((p) => p.name.trim().toLowerCase()));
    // Records made before somebody had an ID go by their name.
    const theirs = (id: number | undefined, n: string | undefined) => (id != null ? ids.has(id) : names.has((n ?? '').trim().toLowerCase()));
    const loads = r.loads.filter((l) => ids.has(l.person.id)), weeks = loads.flatMap((l) => l.weeks.slice(1, 4)), cap = weeks.reduce((t, w) => t + w.capacity, 0);
    return {
      name: name === 'MD' ? 'Directors' : name, people: people.length,
      full: cap ? Math.round((weeks.reduce((t, w) => t + w.booked, 0) / cap) * 100) : null,
      late: loads.reduce((t, l) => t + l.late, 0),
      hours: r1(r.entries.filter((e) => e.date >= from && e.date <= today && theirs(e.employeeId, e.employeeName)).reduce((t, e) => t + e.minutes, 0) / 60),
      estimates: accuracy(name, r.finished.filter((t) => t.personId != null && ids.has(t.personId))),
      tickets: share(results(r.tickets.filter((t) => t.assignedTo && names.has(t.assignedTo.trim().toLowerCase())), r.targets, r.holidays, 30, now).fix),
      won: r.quotes.filter((q) => (q.status === 'accepted' || q.status === 'converted') && !!q.decidedOn && q.decidedOn.slice(0, 10) >= from && q.decidedOn.slice(0, 10) <= today && theirs(q.createdById, q.createdBy)).length,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
export const deptRows = (rows: DeptRow[]): unknown[][] => [['Department', 'People', 'How full, next 3 weeks (%)', 'Late work', 'Hours recorded, 30 days', 'Finished work with an estimate, 90 days', 'Hours estimated', 'Hours it took', 'Tickets sorted out in time, 30 days (%)', 'Quotes accepted, 30 days'],
  ...rows.map((r) => [r.name, r.people, r.full ?? '', r.late, r.hours, r.estimates.count, r.estimates.planned, r.estimates.actual, r.tickets ?? '', r.won])];
