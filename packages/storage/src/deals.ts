// packages/storage/src/deals.ts
//
// The business's own pipelines, and the deals in them. The main board shows
// where each customer is, so a customer can only be in one place on it. A deal
// is one piece of work with a customer, so the same customer can have a renewal
// in one pipeline and something new in another. Rules only; saving is in
// dealStore.ts.

import type { Contract } from './contracts';
import { keyDates } from './contracts';
import { LOST_WHY, LostWhy, tidyName } from './competitors';
import { addDays } from './invoicing';
import { validDate } from './leave';
import type { DealStage, Pipeline } from './pipelines';

export interface Deal {
  id: string;
  pipelineId: string;
  stageId: string;
  contactId?: number;
  title: string;
  /** Before VAT. */
  value: number;
  /** Whoever's looking after it. */
  owner: string;
  /** When it should be settled. */
  expected?: string;
  /** What happens next. */
  next?: string;
  state: 'open' | 'won' | 'lost';
  closedOn?: string;
  lostWhy?: LostWhy;
  lostTo?: string;
  /** The contract it's about renewing, and the end of the term it's for. */
  contract?: { id: string; endsOn: string };
  /** When it got to this stage. */
  stageAt: string;
  history: { at: string; by: string; what: string }[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export const MAX_VALUE = 1_000_000_000;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

export type DealInput = Pick<Deal, 'pipelineId' | 'stageId' | 'contactId' | 'title' | 'value' | 'owner'> & Partial<Pick<Deal, 'expected' | 'next' | 'contract'>>;
export function dealProblem(d: DealInput, pipelines: Pipeline[]): string | null {
  if (d.contactId == null) return 'Choose a customer.';
  if (!d.title.trim()) return 'Say what it’s for.';
  if (!Number.isFinite(d.value) || d.value < 0 || d.value > MAX_VALUE) return 'Check what it’s worth.';
  if (!pipelines.find((p) => p.id === d.pipelineId)?.stages.some((s) => s.id === d.stageId)) return 'Choose a stage. The one it was in may have been removed.';
  return d.expected && !validDate(d.expected) ? 'Check the date.' : null;
}

/** Records come through team sync, so nothing in one is taken on trust. */
export function cleanDeal(r: any): Deal | null {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.pipelineId !== 'string' || typeof r.stageId !== 'string') return null;
  const k = r.contract, state = r.state === 'won' || r.state === 'lost' ? r.state : 'open';
  return {
    id: r.id, pipelineId: r.pipelineId, stageId: r.stageId, contactId: typeof r.contactId === 'number' ? r.contactId : undefined, title: text(r.title, 120), value: typeof r.value === 'number' && r.value >= 0 && r.value <= MAX_VALUE ? r.value : 0, owner: text(r.owner, 120),
    expected: validDate(r.expected) ? r.expected : undefined, next: text(r.next, 500) || undefined, state, closedOn: state !== 'open' && validDate(r.closedOn) ? r.closedOn : undefined,
    lostWhy: state === 'lost' && typeof r.lostWhy === 'string' && Object.hasOwn(LOST_WHY, r.lostWhy) ? r.lostWhy : undefined, lostTo: state === 'lost' ? tidyName(r.lostTo) || undefined : undefined,
    contract: k && typeof k.id === 'string' && validDate(k.endsOn) ? { id: k.id, endsOn: k.endsOn } : undefined,
    stageAt: text(r.stageAt, 40), history: (Array.isArray(r.history) ? r.history : []).filter((h: any) => h && typeof h.what === 'string').map((h: any) => ({ at: text(h.at, 40), by: text(h.by, 120), what: text(h.what, 300) })), createdAt: text(r.createdAt, 40), createdBy: text(r.createdBy, 120), updatedAt: text(r.updatedAt, 40),
  };
}

const pence = (n: number) => Math.round(n * 100);
export interface Column { /** Null for deals whose stage has been removed. */ stage: DealStage | null; deals: Deal[]; total: number }
export interface BoardView {
  columns: Column[];
  count: number;
  /** Everything open. */
  total: number;
  /** Each deal's value times the chance for its stage. */
  likely: number;
  /** Open, and past the day it should have been settled. */
  late: number;
  won: number; wonValue: number; lost: number;
}
/** One pipeline as it stands. Won and lost are the last year's. */
export function boardOf(p: Pipeline, deals: Deal[], today: string): BoardView {
  const mine = deals.filter((d) => d.pipelineId === p.id), open = mine.filter((d) => d.state === 'open'), since = addDays(today, -365), closed = mine.filter((d) => d.state !== 'open' && (d.closedOn ?? '') > since);
  // Soonest first, and any with no date last.
  const sort = (a: Deal, b: Deal) => (a.expected ?? '9').localeCompare(b.expected ?? '9') || b.value - a.value || a.id.localeCompare(b.id);
  const sum = (ds: Deal[]) => ds.reduce((t, d) => t + pence(d.value), 0) / 100;
  const col = (stage: DealStage | null, ds: Deal[]): Column => ({ stage, deals: ds.sort(sort), total: sum(ds) });
  const lost = open.filter((d) => !p.stages.some((s) => s.id === d.stageId));
  const columns = [...(lost.length ? [col(null, lost)] : []), ...p.stages.map((s) => col(s, open.filter((d) => d.stageId === s.id)))];
  const won = closed.filter((d) => d.state === 'won');
  return { columns, count: open.length, total: sum(open), likely: Math.round(columns.reduce((t, c) => t + pence(c.total) * ((c.stage?.chance ?? 0) / 100), 0)) / 100, late: open.filter((d) => d.expected && d.expected < today).length, won: won.length, wonValue: sum(won), lost: closed.length - won.length };
}
export const daysSince = (at: string, today: string) => { const t = Date.parse(at); return Number.isFinite(t) ? Math.max(0, Math.round((Date.parse(today) - Date.parse(new Date(t).toISOString().slice(0, 10))) / 86_400_000)) : 0; };

/**
 * Who can see a deal: whoever can see the customer, and whoever's looking after
 * it. `contacts` is only the customers this person can see.
 */
export function canSee(d: Deal, contacts: ReadonlySet<number>, me: string, all: boolean): boolean {
  return all || (d.contactId != null && contacts.has(d.contactId)) || (!!me.trim() && d.owner.trim().toLowerCase() === me.trim().toLowerCase());
}

/** What renewing is worth: everything it would bring in over the next term, or over a year if it doesn't say how long that is. */
export function renewalWorth(c: Pick<Contract, 'value' | 'per' | 'renewMonths'>): number {
  const months = c.renewMonths ?? 12, value = c.value ?? 0;
  return Math.round((c.per === 'month' ? value * months : c.per === 'year' ? (value * months) / 12 : value) * 100) / 100;
}

export const RENEW_DAYS = 90;
export interface Upcoming { contract: Contract; endsOn: string; noticeBy?: string }
/** Customers' contracts whose term ends soon, with no deal for that term yet. Not ones where notice has been given. */
export function comingUp(contracts: Contract[], deals: Deal[], today: string): Upcoming[] {
  const until = addDays(today, RENEW_DAYS), has = new Set(deals.flatMap((d) => (d.contract ? [`${d.contract.id} ${d.contract.endsOn}`] : [])));
  return contracts.filter((c) => c.side === 'customer' && c.contactId != null && c.status === 'signed' && !c.ending).flatMap((contract) => {
    const k = keyDates(contract, today);
    return k.state !== 'ended' && k.endsOn && k.endsOn >= today && k.endsOn <= until && !has.has(`${contract.id} ${k.endsOn}`) ? [{ contract, endsOn: k.endsOn, noticeBy: k.noticeBy }] : [];
  }).sort((a, b) => a.endsOn.localeCompare(b.endsOn));
}
