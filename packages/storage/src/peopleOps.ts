// packages/storage/src/peopleOps.ts
//
// Starters, leavers and compliance: checklists built from templates (each
// step has an owner and a due date counted from the start or leaving date),
// and records that expire (right-to-work follow-ups, training, DBS,
// licences) with reminders before they lapse. Pure functions.
//
// UK basics the default templates follow (checked December 2026):
// - Right to work must be checked before someone starts, and copies kept
//   for the job plus two years. Time-limited permission needs a follow-up
//   check before it ends.
// - A written statement of employment particulars is due on or before day one.
// - New starters go through payroll (starter checklist or P45) and are
//   assessed for workplace pension auto-enrolment.
// - Leavers get a final payslip with any untaken holiday paid, and a P45.
// Biscuit records that these were done; it doesn't give legal advice.

import { inUK } from './country';
import type { LeaveRequest } from './db';
import { addDays, daysBetween, ukDate } from './invoicing';
import { leaveBalance, LeaveEmployee, LeaveSettings } from './leave';

export type PeopleOwner = 'HR' | 'Manager' | 'IT' | 'Finance' | 'Employee';
export type ChecklistKind = 'onboarding' | 'offboarding';

export interface TemplateStep {
  key: string;
  label: string;
  owner: PeopleOwner;
  /** Days from the start (onboarding) or leaving (offboarding) date. Negative = before. */
  offsetDays: number;
  required: boolean;
  help?: string;
}

export interface ChecklistItem extends TemplateStep {
  dueDate: string;
  doneAt?: string;
  doneBy?: string;
  note?: string;
}

export interface PeopleChecklist {
  id: string;
  kind: ChecklistKind;
  employeeId: number;
  employeeName: string;
  /** Start date (onboarding) or last working day (offboarding). */
  date: string;
  items: ChecklistItem[];
  status: 'open' | 'complete' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export const ONBOARDING_TEMPLATE: TemplateStep[] = [
  { key: 'rtw', label: 'Right to work checked and copy kept', owner: 'HR', offsetDays: -1, required: true, help: 'Before they start. Note the date and method; set a follow-up in Compliance if their permission is time-limited.' },
  { key: 'contract', label: 'Written statement of terms (contract) sent and signed', owner: 'HR', offsetDays: 0, required: true, get help() { return inUK() ? 'Due on or before day one.' : 'Check when your own law says it’s due.'; } },
  { key: 'payroll', get label() { return inUK() ? 'Payroll set up (starter checklist or P45, bank details, tax code)' : 'Payroll set up (bank details and tax forms)'; }, owner: 'Finance', offsetDays: 0, required: true },
  { key: 'pension', get label() { return inUK() ? 'Pension auto-enrolment assessed' : 'Pension or retirement plan set up, if you have to'; }, owner: 'Finance', offsetDays: 0, required: true },
  { key: 'accounts', label: 'Work account created (Google Workspace or Microsoft 365) and shared Biscuit CRM space opened to them', owner: 'IT', offsetDays: -2, required: true },
  { key: 'equipment', label: 'Laptop, phone and other equipment issued', owner: 'IT', offsetDays: -1, required: false },
  { key: 'manager', label: 'Manager and department set in the org chart', owner: 'HR', offsetDays: 0, required: true },
  { key: 'induction', label: 'Induction: health and safety, data protection, key policies', owner: 'Manager', offsetDays: 5, required: true },
  { key: 'emergency', label: 'Emergency contact collected', owner: 'Employee', offsetDays: 5, required: false },
  { key: 'training', label: 'Role training booked (add expiries in Compliance)', owner: 'Manager', offsetDays: 14, required: false },
  { key: 'probation', label: 'Probation review', owner: 'Manager', offsetDays: 90, required: false },
];

export const OFFBOARDING_TEMPLATE: TemplateStep[] = [
  { key: 'resign', label: 'Resignation or notice confirmed in writing', owner: 'HR', offsetDays: -28, required: true },
  { key: 'handover', label: 'Customers, deals and tasks reassigned', owner: 'Manager', offsetDays: -5, required: true, help: 'Their records are flagged for handover in the roster.' },
  { key: 'holiday', label: 'Untaken holiday worked out for final pay', owner: 'HR', offsetDays: -5, required: true },
  { key: 'equipment', label: 'Equipment returned', owner: 'IT', offsetDays: 0, required: true },
  { key: 'access', label: 'Work account suspended and removed from the shared Biscuit CRM space', owner: 'IT', offsetDays: 0, required: true, help: 'Biscuit CRM cannot do this for you: suspend the account in Google Admin or Microsoft 365 admin, and remove them from the shared folder or SharePoint site.' },
  { key: 'finalpay', get label() { return inUK() ? 'Final pay run (including holiday owed) and P45 issued' : 'Final pay run (including holiday owed) and leaving paperwork'; }, owner: 'Finance', offsetDays: 7, required: true },
  { key: 'exit', label: 'Exit conversation', owner: 'Manager', offsetDays: -2, required: false },
  { key: 'records', label: 'Records kept for retention period, personal files tidied', owner: 'HR', offsetDays: 30, required: false, get help() { return inUK() ? 'Right-to-work copies: keep for two years after employment ends.' : 'How long to keep them is up to your own country’s rules.'; } },
];

export function buildChecklist(
  kind: ChecklistKind,
  employee: { id: number; name: string },
  date: string,
  id: string,
  template: TemplateStep[] = kind === 'onboarding' ? ONBOARDING_TEMPLATE : OFFBOARDING_TEMPLATE,
  now = new Date().toISOString()
): PeopleChecklist {
  return {
    id, kind, employeeId: employee.id, employeeName: employee.name, date,
    items: template.map(t => ({ ...t, dueDate: addDays(date, t.offsetDays) })),
    status: 'open', createdAt: now, updatedAt: now,
  };
}

export function progress(c: PeopleChecklist): { done: number; total: number; requiredLeft: number } {
  return {
    done: c.items.filter(i => i.doneAt).length,
    total: c.items.length,
    requiredLeft: c.items.filter(i => i.required && !i.doneAt).length,
  };
}

export function toggleItem(c: PeopleChecklist, key: string, by: string, now = new Date().toISOString()): PeopleChecklist {
  if (c.status !== 'open') throw new Error('This checklist is closed.');
  return { ...c, updatedAt: now, items: c.items.map(i => i.key !== key ? i : i.doneAt ? { ...i, doneAt: undefined, doneBy: undefined } : { ...i, doneAt: now, doneBy: by }) };
}

export function completeChecklist(c: PeopleChecklist, now = new Date().toISOString()): PeopleChecklist {
  const { requiredLeft } = progress(c);
  if (requiredLeft) throw new Error(`${requiredLeft} required step${requiredLeft === 1 ? '' : 's'} still to do.`);
  return { ...c, status: 'complete', completedAt: now, updatedAt: now };
}

export type DueState = 'overdue' | 'due_soon' | 'later' | 'done';

export function itemState(i: ChecklistItem, today: string, soonDays = 7): DueState {
  if (i.doneAt) return 'done';
  const d = daysBetween(today, i.dueDate);
  return d < 0 ? 'overdue' : d <= soonDays ? 'due_soon' : 'later';
}

// ---------------------------------------------------------------- compliance

export type ComplianceKind = 'right_to_work' | 'training' | 'dbs' | 'driving_licence' | 'certificate' | 'other';

export const COMPLIANCE_KINDS: { kind: ComplianceKind; label: string; warnDays: number }[] = [
  { kind: 'right_to_work', label: 'Right to work follow-up', warnDays: 60 },
  { kind: 'training', label: 'Training', warnDays: 30 },
  { kind: 'dbs', get label() { return inUK() ? 'DBS check' : 'Criminal record check'; }, warnDays: 30 },
  { kind: 'driving_licence', label: 'Driving licence check', warnDays: 30 },
  { kind: 'certificate', label: 'Certificate or qualification', warnDays: 30 },
  { kind: 'other', label: 'Other', warnDays: 30 },
];

export interface ComplianceRecord {
  id: string;
  employeeId: number;
  employeeName: string;
  kind: ComplianceKind;
  title: string;
  /** When it was done or checked. */
  completedOn?: string;
  /** When it lapses or must be checked again. Blank = never. */
  expiresOn?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export type ComplianceState = 'expired' | 'expiring' | 'ok' | 'no_expiry';

export function complianceState(r: Pick<ComplianceRecord, 'kind' | 'expiresOn'>, today: string): { state: ComplianceState; days?: number } {
  if (!r.expiresOn) return { state: 'no_expiry' };
  const days = daysBetween(today, r.expiresOn);
  const warn = COMPLIANCE_KINDS.find(k => k.kind === r.kind)?.warnDays ?? 30;
  return { state: days < 0 ? 'expired' : days <= warn ? 'expiring' : 'ok', days };
}

/** A record renewed: same kind and title, new dates. Keeps the old one as history by returning a fresh record. */
export function renew(r: ComplianceRecord, completedOn: string, expiresOn: string | undefined, id: string, now = new Date().toISOString()): ComplianceRecord {
  return { ...r, id, completedOn, expiresOn, createdAt: now, updatedAt: now };
}

/** Only the newest record per person, kind and title counts: older ones are history. */
export function currentRecords(all: ComplianceRecord[]): ComplianceRecord[] {
  const latest = new Map<string, ComplianceRecord>();
  for (const r of all) {
    const k = `${r.employeeId}|${r.kind}|${r.title.trim().toLowerCase()}`;
    const prev = latest.get(k);
    if (!prev || (r.completedOn || r.createdAt) > (prev.completedOn || prev.createdAt)) latest.set(k, r);
  }
  return [...latest.values()];
}

export interface Reminder {
  severity: 'overdue' | 'soon';
  text: string;
  date: string;
  employeeId: number;
  source: 'checklist' | 'compliance';
  owner?: PeopleOwner;
}

/** Everything that needs attention, most urgent first. */
export function reminders(checklists: PeopleChecklist[], records: ComplianceRecord[], today: string, activeIds?: Set<number>): Reminder[] {
  const out: Reminder[] = [];
  for (const c of checklists) {
    if (c.status !== 'open') continue;
    for (const i of c.items) {
      const s = itemState(i, today);
      if (s === 'overdue' || s === 'due_soon') out.push({ severity: s === 'overdue' ? 'overdue' : 'soon', text: `${c.employeeName}: ${i.label}`, date: i.dueDate, employeeId: c.employeeId, source: 'checklist', owner: i.owner });
    }
  }
  for (const r of currentRecords(records)) {
    if (activeIds && !activeIds.has(r.employeeId)) continue; // leavers don't need renewals
    const { state } = complianceState(r, today);
    if (state === 'expired' || state === 'expiring') out.push({ severity: state === 'expired' ? 'overdue' : 'soon', text: `${r.employeeName}: ${r.title} ${state === 'expired' ? 'expired' : 'expires'} ${ukDate(r.expiresOn)}`, date: r.expiresOn!, employeeId: r.employeeId, source: 'compliance' });
  }
  return out.sort((a, b) => (a.severity === b.severity ? a.date.localeCompare(b.date) : a.severity === 'overdue' ? -1 : 1));
}

/**
 * Holiday to pay on leaving: days accrued pro rata over the part of the leave
 * year they worked (from their start date if they joined during it), minus days taken.
 */
export function holidayOwedOnLeaving(entitlementDays: number, leaveYearStart: string, leavingDate: string, takenDays: number, startedOn?: string): number {
  const yearDays = daysBetween(leaveYearStart, addDays(leaveYearStart, 365));
  const from = startedOn && startedOn > leaveYearStart ? startedOn : leaveYearStart;
  const worked = Math.min(yearDays, Math.max(0, daysBetween(from, leavingDate) + 1));
  const accrued = (entitlementDays * worked) / yearDays;
  return Math.round((accrued - takenDays) * 10) / 10; // negative = taken more than accrued
}

/** Days off up to a leaver's last day that `leaverHoliday` can't count here, because their type is private. */
export function leaverPrivateDays(e: LeaveEmployee, leave: LeaveRequest[], s: LeaveSettings, bankHolidays: Set<string>, lastDay: string): number {
  const upTo = leave.filter((r) => r.status === 'Approved' && r.startDate <= lastDay).map((r) => (r.endDate > lastDay ? { ...r, endDate: lastDay, days: undefined } : r)) as LeaveRequest[];
  return leaveBalance(e, upTo, s, bankHolidays, lastDay).typePrivate;
}

/** Holiday to pay a leaver, from the leave records. Everything approved up to their last day counts as taken; leave booked after it won't happen. */
export function leaverHoliday(e: LeaveEmployee, leave: LeaveRequest[], s: LeaveSettings, bankHolidays: Set<string>, lastDay: string, startedOn?: string): number {
  const upToLastDay = leave
    .filter((r) => r.startDate <= lastDay)
    .map((r) => (r.endDate > lastDay ? { ...r, endDate: lastDay, days: undefined } : r)) as LeaveRequest[];
  // The leave year is the one their last day falls in, even when that's the year's final day.
  const b = leaveBalance(e, upToLastDay, s, bankHolidays, lastDay);
  return holidayOwedOnLeaving(b.available, b.year.from, lastDay, b.taken + b.booked, startedOn);
}
