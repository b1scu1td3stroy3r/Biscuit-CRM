// packages/storage/src/leave.ts
//
// Holiday and leave: working days (weekends and bank holidays don't count),
// the leave year, entitlement with carry-over, balances, and who approves.
//
// UK basics: full-time workers are entitled to 5.6 weeks (28 days for a
// five-day week, which can include the 8 bank holidays). Part-time workers
// get the same 5.6 weeks pro rata. The business sets its own leave year.

import { dayHere, holidayWord } from './country';
import type { EmployeeProfile, LeaveRequest } from './db';
import { DEFAULT_STRUCTURE, LeaveApproval } from './businessStructure';
import { rank } from './progression';

export interface LeaveSettings {
  /** Leave year starts on this month (1-12) and day. */
  yearStartMonth: number;
  yearStartDay: number;
  /** Days a year for someone working the full week, including bank holidays if bankHolidaysIncluded. */
  fullTimeEntitlement: number;
  /** Bank holidays come out of the entitlement (the usual UK arrangement for 28 days). */
  bankHolidaysIncluded: boolean;
  /** gov.uk region for bank holidays. */
  region: 'england-and-wales' | 'scotland' | 'northern-ireland';
  /** Outside the UK: public holidays this business works, by name, and other days it's closed, as YYYY-MM-DD. */
  holidaysWorked?: string[];
  closedOn?: string[];
  /** Working days for full-time staff: 0 = Sunday … 6 = Saturday. */
  workDays: number[];
  /** Most unused days that can be carried into the next year. */
  carryOverMax: number;
}

export const DEFAULT_LEAVE_SETTINGS: LeaveSettings = {
  yearStartMonth: 1,
  yearStartDay: 1,
  fullTimeEntitlement: 28,
  bankHolidaysIncluded: true,
  region: 'england-and-wales',
  workDays: [1, 2, 3, 4, 5],
  carryOverMax: 5,
};

export const LEAVE_TYPES = ['Annual Leave', 'Sick Leave', 'Compassionate', 'Training', 'Unpaid', 'Parental'] as const;
/** Only these come out of the holiday balance. */
export const BALANCE_TYPES = new Set(['Annual Leave']);

export interface LeaveEmployee extends Partial<EmployeeProfile> {
  id?: number;
  name: string;
  /** Days a year, if different from the business default (already pro rata). */
  holidayEntitlement?: number;
  /** This person's working days, if not the business pattern. */
  workDays?: number[];
  /** Days brought forward from last year (set by HR). */
  carriedOver?: number;
  primaryManagerId?: number;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A real calendar date between 2000 and 2100 as YYYY-MM-DD (date inputs pass odd values while typing). */
export function validDate(s: string | undefined): boolean {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4));
  const d = new Date(`${s}T00:00:00Z`);
  return y >= 2000 && y <= 2100 && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const parse = (s: string) => new Date(`${s}T00:00:00Z`);

/** Working days between two dates inclusive, skipping non-working days and bank holidays. Half days at either end. */
export function workingDays(start: string, end: string, opts: { workDays: number[]; bankHolidays?: Set<string>; halfStart?: boolean; halfEnd?: boolean }): number {
  if (!validDate(start) || !validDate(end) || end < start) return 0;
  const days: string[] = [];
  for (let d = parse(start); iso(d) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (opts.workDays.includes(d.getUTCDay()) && !opts.bankHolidays?.has(iso(d))) days.push(iso(d));
    if (days.length > 400) break;
  }
  let n = days.length;
  if (n && opts.halfStart && days[0] === start) n -= 0.5;
  if (n && opts.halfEnd && days[days.length - 1] === end && !(start === end && opts.halfStart)) n -= 0.5;
  return Math.max(0, n);
}

/** The leave year containing a date. */
export function leaveYear(date: string, s: Pick<LeaveSettings, 'yearStartMonth' | 'yearStartDay'>): { from: string; to: string } {
  if (!validDate(date)) date = dayHere();
  const d = parse(date);
  let y = d.getUTCFullYear();
  const startThisYear = `${y}-${String(s.yearStartMonth).padStart(2, '0')}-${String(s.yearStartDay).padStart(2, '0')}`;
  if (date < startThisYear) y -= 1;
  const from = `${y}-${String(s.yearStartMonth).padStart(2, '0')}-${String(s.yearStartDay).padStart(2, '0')}`;
  const next = parse(from);
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  next.setUTCDate(next.getUTCDate() - 1);
  return { from, to: iso(next) };
}

/** A person's yearly entitlement: their own figure, or the full-time figure pro rata to their working week. */
export function entitlementFor(e: LeaveEmployee, s: LeaveSettings): number {
  if (typeof e.holidayEntitlement === 'number' && e.holidayEntitlement >= 0) return e.holidayEntitlement;
  const mine = e.workDays?.length ? e.workDays.length : s.workDays.length;
  return Math.round((s.fullTimeEntitlement * mine) / Math.max(1, s.workDays.length) * 2) / 2;
}

export function isMine(r: Pick<LeaveRequest, 'employeeId' | 'employeeName'>, e: Pick<LeaveEmployee, 'id' | 'name'>): boolean {
  if (r.employeeId != null && e.id != null) return r.employeeId === e.id;
  return String(r.employeeName || '').trim().toLowerCase() === String(e.name || '').trim().toLowerCase();
}

/** Leave that came from another device through team sync, which never shares what type it is. */
export const typeIsPrivate = (r: Pick<LeaveRequest, 'leaveType'> & { synced?: boolean }) => !r.leaveType && !!r.synced;
/** Whether this leave comes out of the holiday allowance. No, if its type is private: that would be a guess. */
export const fromAllowance = (r: LeaveRequest) => !typeIsPrivate(r) && BALANCE_TYPES.has(r.leaveType || 'Annual Leave');

export interface LeaveBalance {
  year: { from: string; to: string };
  entitlement: number;
  carriedOver: number;
  bankHolidays: number;
  available: number;
  taken: number;
  booked: number;
  pending: number;
  remaining: number;
  /** Days approved or waiting whose type is private, so they're in none of the figures above. */
  typePrivate: number;
}

export function leaveBalance(e: LeaveEmployee, requests: LeaveRequest[], s: LeaveSettings, bankHolidays: Set<string>, today: string): LeaveBalance {
  const year = leaveYear(today, s);
  const pattern = e.workDays?.length ? e.workDays : s.workDays;
  const entitlement = entitlementFor(e, s);
  const bh = s.bankHolidaysIncluded ? [...bankHolidays].filter(d => d >= year.from && d <= year.to && pattern.includes(parse(d).getUTCDay())).length : 0;
  const carriedOver = Math.min(Number(e.carriedOver) || 0, s.carryOverMax);
  const mine = requests.filter(r => isMine(r, e) && r.endDate >= year.from && r.startDate <= year.to);
  const days = (r: LeaveRequest) => {
    // Count only the part that falls inside this leave year.
    const from = r.startDate < year.from ? year.from : r.startDate;
    const to = r.endDate > year.to ? year.to : r.endDate;
    if (from === r.startDate && to === r.endDate && typeof r.days === 'number') return r.days;
    return workingDays(from, to, { workDays: pattern, bankHolidays });
  };
  let taken = 0, booked = 0, pending = 0, typePrivate = 0;
  for (const r of mine) {
    if (typeIsPrivate(r)) { if (r.status === 'Approved' || r.status === 'Pending') typePrivate += days(r); continue; }
    if (!fromAllowance(r)) continue;
    if (r.status === 'Approved') (r.endDate < today ? (taken += days(r)) : (booked += days(r)));
    else if (r.status === 'Pending') pending += days(r);
  }
  const available = entitlement + carriedOver - bh;
  return { year, entitlement, carriedOver, bankHolidays: bh, available, taken, booked, pending, remaining: available - taken - booked, typePrivate };
}

const isTop = (e: LeaveEmployee) => e.tier === 'Director' || e.department === 'MD';

/**
 * Everyone who may approve this person's leave under the business's set-up
 * (Management → Business set-up), the one to ask first at the front: their own
 * manager, managers above that, managers of their department, HR, then
 * directors. Never themselves. HR doesn't approve HR's own leave or a
 * director's, and a director's leave doesn't go to someone below them.
 */
export function leaveDeciders(e: LeaveEmployee, staff: LeaveEmployee[], rule: LeaveApproval = DEFAULT_STRUCTURE.leave): LeaveEmployee[] {
  const others = staff.filter(x => x.id !== e.id && x.status !== 'Dormant');
  const out: LeaveEmployee[] = [];
  if (rule.managers) {
    const seen = new Set<number>();
    let next = e.primaryManagerId;
    while (next != null && next !== e.id && !seen.has(next)) {
      seen.add(next);
      const above = staff.find(x => x.id === next);
      if (above && above.status !== 'Dormant') out.push(above);
      next = above?.primaryManagerId;
    }
    if (!isTop(e)) out.push(...others.filter(x => x.department === e.department && (x.tier === 'Manager' || x.tier === 'Director')));
  }
  if (rule.hr && !isTop(e) && e.department !== 'HR') {
    out.push(...others.filter(x => x.department === 'HR').sort((a, b) => rank(b.tier || 'Staff') - rank(a.tier || 'Staff')));
  }
  out.push(...others.filter(isTop));
  return [...new Set(out)];
}

/** Who to ask first. */
export const approverFor = (e: LeaveEmployee, staff: LeaveEmployee[], rule?: LeaveApproval): LeaveEmployee | null => leaveDeciders(e, staff, rule)[0] ?? null;

/** Nobody above them: the MD or a sole director. Anyone else has to ask, even before their Biscuit knows who the others are. */
export const booksOwnLeave = (e: LeaveEmployee, staff: LeaveEmployee[], rule?: LeaveApproval): boolean => isTop(e) && !approverFor(e, staff, rule);

/** Whether `viewer` may approve or decline this request. */
export function canDecide(viewer: LeaveEmployee, r: LeaveRequest, staff: LeaveEmployee[], rule?: LeaveApproval): boolean {
  if (r.status !== 'Pending') return false;
  const requester = staff.find(x => isMine(r, x));
  return !!requester && requester.id !== viewer.id && leaveDeciders(requester, staff, rule).some(x => x.id === viewer.id);
}

export interface LeaveCheck {
  days: number;
  problems: string[];
  warnings: string[];
}

export function checkRequest(
  e: LeaveEmployee,
  draft: { leaveType: string; startDate: string; endDate: string; halfStart?: boolean; halfEnd?: boolean },
  requests: LeaveRequest[],
  s: LeaveSettings,
  bankHolidays: Set<string>,
  today: string
): LeaveCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  const pattern = e.workDays?.length ? e.workDays : s.workDays;
  if (!validDate(draft.startDate) || !validDate(draft.endDate)) problems.push('Choose the dates.');
  else if (draft.endDate < draft.startDate) problems.push('The end date is before the start date.');
  const days = problems.length ? 0 : workingDays(draft.startDate, draft.endDate, { workDays: pattern, bankHolidays, halfStart: draft.halfStart, halfEnd: draft.halfEnd });
  if (!problems.length && days === 0) problems.push(`Those dates are all non-working days or ${holidayWord()}s.`);
  const clash = requests.find(r => isMine(r, e) && r.status !== 'Declined' && r.status !== ('Rejected' as any) && r.startDate <= draft.endDate && r.endDate >= draft.startDate);
  if (clash) problems.push(`That overlaps your ${clash.leaveType || 'leave'} from ${clash.startDate} to ${clash.endDate}.`);
  if (BALANCE_TYPES.has(draft.leaveType) && days > 0 && validDate(draft.startDate)) {
    if (draft.startDate < today) warnings.push('These dates are in the past.');
    const b = leaveBalance(e, requests, s, bankHolidays, draft.startDate);
    if (days > b.remaining - b.pending) problems.push(`That's ${days} days, but you have ${Math.max(0, b.remaining - b.pending)} left this leave year (after pending requests).`);
  }
  return { days, problems, warnings };
}

/** Turns gov.uk's bank-holidays.json into dates for one region. */
export function parseBankHolidays(json: any, region: LeaveSettings['region']): string[] {
  const events = json?.[region]?.events;
  return Array.isArray(events) ? events.map((e: any) => String(e.date)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
}

// ---------------------------------------------------------------- org chart

export interface OrgNode {
  person: LeaveEmployee;
  reports: OrgNode[];
}

/** Builds the reporting tree from managers. People whose manager is missing, or in a loop, become tops. */
export function orgTree(staff: LeaveEmployee[]): OrgNode[] {
  const active = staff.filter(s => s.status !== 'Dormant');
  const byId = new Map(active.filter(s => s.id != null).map(s => [s.id!, s]));
  const reportsTo = (s: LeaveEmployee): number | null => {
    const m = s.primaryManagerId;
    if (m == null || !byId.has(m) || m === s.id) return null;
    // Walk up to make sure there's no loop.
    const seen = new Set<number>([s.id!]);
    let cur: number | undefined = m;
    while (cur != null) {
      if (seen.has(cur)) return null;
      seen.add(cur);
      cur = byId.get(cur)?.primaryManagerId;
      if (cur != null && !byId.has(cur)) break;
    }
    return m;
  };
  const kids = new Map<number | null, LeaveEmployee[]>();
  for (const s of active) {
    const k = s.id == null ? null : reportsTo(s);
    kids.set(k, [...(kids.get(k) || []), s]);
  }
  const rank: Record<string, number> = { Director: 0, Manager: 1, 'Team Leader': 2, Staff: 3 };
  const sort = (a: LeaveEmployee, b: LeaveEmployee) => (rank[a.tier || 'Staff'] ?? 3) - (rank[b.tier || 'Staff'] ?? 3) || a.name.localeCompare(b.name);
  const build = (p: LeaveEmployee, depth: number): OrgNode => ({ person: p, reports: depth > 30 || p.id == null ? [] : (kids.get(p.id) || []).sort(sort).map(c => build(c, depth + 1)) });
  return (kids.get(null) || []).sort(sort).map(p => build(p, 0));
}
