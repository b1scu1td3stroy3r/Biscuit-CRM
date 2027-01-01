// packages/storage/src/targets.ts
//
// How far along a target is, counted from what's recorded. Pure rules.
//
// A sale counts once, on the day it was agreed: a quote accepted, an order
// raised without one, or an invoice sent for something with neither. Editing a
// customer never counts as a sale. Targets start again each day, week or month.

import { taxWord } from './country';
import type { CallLog, Contact, CustomerTicket, EmployeeProfile, ITTicket, KPIHorizon, KPIMetric, TeamKPI } from './db';
import { workingDays } from './leave';
import { Invoice, invoiceTotals } from './invoicing';
import type { Job } from './jobs';
import type { Quote } from './quoting';
import { quoteTotals } from './quoting';

export interface TargetOrder { orderNumber: string; status: string; contactId?: number; recordedAt?: string; fromQuote?: string; invoiceId?: string; lineValues?: { quantity: number; unitPrice: number }[] }
export interface TargetRecords {
  quotes: Quote[]; orders: TargetOrder[]; invoices: Invoice[]; jobs: Pick<Job, 'number' | 'status' | 'quote' | 'invoiceId'>[]; contacts: Contact[];
  calls: CallLog[]; tickets: CustomerTicket[]; itTickets: ITTicket[]; people: EmployeeProfile[];
}
export interface Sale { on: string; value: number; contactId?: number; who: string }
/** What Biscuit can count by itself. Anything else says so instead of showing nought. */
export const METRICS: Partial<Record<KPIMetric, { label: string; unit: string; money?: boolean }>> = {
  deals_closed: { label: 'Sales won', unit: 'sales' },
  revenue_booked: { get label() { return `Value of sales won, before ${taxWord()}`; }, unit: '', money: true },
  calls_logged: { label: 'Calls logged, in and out', unit: 'calls' },
  outbound_dials: { label: 'Calls made', unit: 'calls' },
  decision_makers_spoken: { label: 'Calls that reached a decision maker', unit: 'calls' },
  tickets_resolved: { label: 'Tickets sorted out', unit: 'tickets' },
};
/** A target for the MD's department is for the whole business. */
export const WHOLE_BUSINESS = 'MD';

const r2 = (n: number) => Math.round(n * 100) / 100;
const same = (a?: string, b?: string) => !!a?.trim() && a.trim().toLowerCase() === b?.trim().toLowerCase();
/** The day something happened where this computer is. Some records hold a time and some only a day. */
export const dayOf = (at?: string): string => {
  if (!at) return '';
  if (at.length <= 10) return at;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('sv-SE');
};

/** Today, this week from Monday, or this calendar month. */
export function period(h: KPIHorizon, today: string): { from: string; to: string } {
  if (h === 'Daily') return { from: today, to: today };
  const d = new Date(`${today}T00:00:00Z`), iso = (x: Date) => x.toISOString().slice(0, 10);
  if (h === 'Monthly') return { from: `${today.slice(0, 7)}-01`, to: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))) };
  const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000);
  return { from: iso(monday), to: iso(new Date(monday.getTime() + 6 * 86_400_000)) };
}

export function salesWon(r: Pick<TargetRecords, 'quotes' | 'orders' | 'invoices' | 'jobs' | 'contacts'>): Sale[] {
  const manager = new Map(r.contacts.map((c) => [c.id, c.accountManager?.trim() || '']));
  const orders = new Map(r.orders.map((o) => [o.orderNumber, o])), jobs = new Map(r.jobs.map((j) => [j.number, j]));
  const out: Sale[] = [], counted = new Set<string>();
  for (const q of r.quotes) {
    if (q.status !== 'accepted' && q.status !== 'converted') continue;
    const to = q.convertedTo, order = to?.kind === 'order' ? orders.get(to.ref) : undefined, job = to?.kind === 'job' ? jobs.get(to.ref) : undefined;
    // Its invoice is the same sale, wherever it was made from.
    for (const id of [to?.kind === 'invoice' ? to.ref : undefined, order?.invoiceId, job?.invoiceId]) if (id) counted.add(id);
    // Imported quotes were "accepted" the moment they were brought in, so nobody knows when they really were.
    const imported = !!q.sentAt && q.sentAt === q.createdAt;
    if (imported || order?.status === 'Cancelled' || job?.status === 'cancelled') continue;
    out.push({ on: dayOf(q.decidedOn || q.updatedAt), value: quoteTotals(q).net, contactId: q.contactId, who: manager.get(q.contactId!) || q.createdBy || '' });
  }
  for (const o of r.orders) {
    if (o.invoiceId) counted.add(o.invoiceId);
    if (o.fromQuote || o.status === 'Cancelled') continue;
    out.push({ on: dayOf(o.recordedAt), value: r2((o.lineValues || []).reduce((a, l) => a + Math.round(l.quantity * l.unitPrice * 100) / 100, 0)), contactId: o.contactId, who: manager.get(o.contactId!) || '' });
  }
  for (const j of r.jobs) if (j.quote && j.invoiceId) counted.add(j.invoiceId);
  for (const i of r.invoices) {
    // A repeat invoice was sold once, when it was set up, not every month.
    if (i.status === 'draft' || i.status === 'void' || i.importedFrom || counted.has(i.id) || i.id.startsWith(REPEAT)) continue;
    out.push({ on: dayOf(i.issueDate || i.createdAt), value: invoiceTotals(i).netGBP, contactId: i.contactId, who: manager.get(i.contactId!) || '' });
  }
  return out.filter((s) => s.on);
}
/** How recurring.ts names the invoices it makes. */
const REPEAT = 'rec-';

type Target = Pick<TeamKPI, 'targetScope' | 'targetEmployeeId' | 'targetEmployeeName' | 'department' | 'horizon' | 'metric' | 'targetValue'>;
/** Whether something a person did counts towards a target. `home` is the department whose work it is. */
function counts(k: Target, who: string | undefined, home: string, people: EmployeeProfile[]): boolean {
  if (k.targetScope === 'Individual') return same(who, people.find((p) => p.id === k.targetEmployeeId)?.name || k.targetEmployeeName);
  if (k.department === WHOLE_BUSINESS) return true;
  const dept = people.find((p) => same(p.name, who))?.department;
  if (k.department !== home) return dept === k.department;
  // The department's own work, plus the owner's and anyone not on the roster.
  return !dept || dept === home || dept === 'MD';
}

/** What's been done between two dates, or null if Biscuit can't count it. */
export function achieved(k: Target, r: TargetRecords, from: string, to: string): number | null {
  const within = (at?: string) => { const d = dayOf(at); return !!d && d >= from && d <= to; };
  const calls = (ok: (c: CallLog) => boolean) => r.calls.filter((c) => within(c.timestamp) && ok(c) && counts(k, c.callerName, 'Sales', r.people)).length;
  switch (k.metric) {
    case 'deals_closed':
    case 'revenue_booked': {
      // Every sale is the sales team's, whoever looks after the customer.
      const won = salesWon(r).filter((s) => within(s.on) && ((k.targetScope === 'Team' && k.department === 'Sales') || counts(k, s.who, 'Sales', r.people)));
      return k.metric === 'deals_closed' ? won.length : r2(won.reduce((a, s) => a + s.value, 0));
    }
    case 'calls_logged': return calls(() => true);
    case 'outbound_dials': return calls((c) => c.direction === 'Outbound');
    case 'decision_makers_spoken': return calls((c) => c.direction === 'Outbound' && c.outcome === 'Spoke with DM');
    case 'tickets_resolved':
      return r.tickets.filter((t) => t.status === 'Resolved' && within(t.resolvedAt) && counts(k, t.assignedTo, 'Customer Services', r.people)).length
        + r.itTickets.filter((t) => ['Resolved', 'Closed'].includes(t.status) && within(t.resolvedAt || t.closedAt) && counts(k, t.assignedTechName, 'IT', r.people)).length;
    default: return null;
  }
}

export interface Pace { /** Working days finished, all of them, and what's left counting today. */ gone: number; all: number; left: number }
export function paceOf(from: string, to: string, today: string, workDays: number[], bankHolidays: Set<string>): Pace {
  const all = workingDays(from, to, { workDays, bankHolidays }), left = workingDays(today, to, { workDays, bankHolidays });
  return { gone: all - left, all, left };
}

export interface Progress { from: string; to: string; done: number | null; target: number; pct: number; state: 'met' | 'behind' | 'on_track' | 'unknown'; /** Needed each working day from today. Null once it's met or the days have run out. */ aDay: number | null }
export function progress(k: Target, r: TargetRecords, today: string, workDays: number[], bankHolidays: Set<string>): Progress {
  const { from, to } = period(k.horizon, today), done = achieved(k, r, from, to), target = Number(k.targetValue) || 0;
  if (done === null || !(target > 0)) return { from, to, done, target, pct: 0, state: 'unknown', aDay: null };
  const p = paceOf(from, to, today, workDays, bankHolidays), met = done >= target;
  // Today isn't over, so only finished days count against them.
  const behind = !met && p.all > 0 && done < (target * p.gone) / p.all;
  return { from, to, done, target, pct: Math.min(met ? 100 : 99, Math.floor((done / target) * 100)), state: met ? 'met' : behind ? 'behind' : 'on_track', aDay: met || !p.left ? null : (target - done) / p.left };
}

/** The target to show someone: their own if they have one, or else the team's or the whole business's. The newest wins. */
export function targetFor(all: TeamKPI[], metric: KPIMetric, me: string, dept: string, horizon: KPIHorizon = 'Monthly'): TeamKPI | undefined {
  const mine = all.filter((k) => k.metric === metric && k.horizon === horizon && k.targetValue > 0).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return mine.find((k) => k.targetScope === 'Individual' && same(k.targetEmployeeName, me)) ?? mine.find((k) => k.targetScope === 'Team' && k.department === dept) ?? mine.find((k) => k.targetScope === 'Team' && k.department === WHOLE_BUSINESS);
}
/** Everything that applies to one person. */
export const targetsOn = (all: TeamKPI[], me: Pick<EmployeeProfile, 'id' | 'name' | 'department'>) =>
  all.filter((k) => (k.targetScope === 'Individual' ? k.targetEmployeeId === me.id || same(k.targetEmployeeName, me.name) : k.department === me.department || k.department === WHOLE_BUSINESS));
