// packages/storage/src/salesSteps.ts
//
// Sales steps: what a business wants done before a customer moves to a stage of
// the pipeline, and who can agree to skip one. Pure rules; the steps are saved
// with the rest of the business set-up (businessStructure.ts), so team sync
// shares them the same way.

import type { Contact } from './db';
import { fieldsOn, OWN_ID, OwnField } from './ownFields';

export type Stage = Contact['stage'];
export type StepKind = 'tick' | 'contact' | 'value' | 'call' | 'visit' | 'quote' | 'accepted' | 'yes' | 'contract' | 'own';
/** Whoever can agree to skip it: 0 anyone, then as for approvals (1 team leader, 2 manager, 3 director). */
export type SkipRank = 0 | 1 | 2 | 3;

export interface SalesStep { id: string; before: Stage; kind: StepKind; label: string; skip: SkipRank; /** Which of the business's own fields, for 'own' (ownFields.ts). */ field?: string }

/** Stages a step can guard. Nothing stands in the way of win-backs: anyone can stop buying. */
export const STEP_STAGES: Stage[] = ['Lead', 'Callback', 'Sales', 'Logistics', 'Customer Service'];
const ORDER: Partial<Record<Stage, number>> = { Lead: 1, Procurement: 1, Callback: 2, Sales: 3, Logistics: 4, 'Customer Service': 5 };
/** Someone being won back starts again, like a new prospect. */
const place = (s: Stage | undefined) => (s && Object.hasOwn(ORDER, s) ? ORDER[s]! : 0);

/** 'tick' is ticked by a person. Biscuit looks up the rest in its own records. */
export const STEP_KIND: Record<StepKind, { label: string; hint: string }> = {
  tick: { label: 'Someone ticks it', hint: 'For anything Biscuit CRM can’t see, such as a budget agreed. Their name and the time are kept.' },
  contact: { label: 'We have an email or phone number', hint: '' },
  value: { label: 'The deal has a value', hint: '' },
  call: { label: 'A call is logged', hint: '' },
  visit: { label: 'A job or visit is booked', hint: 'Any in the diary that isn’t cancelled.' },
  quote: { label: 'A quote has been sent', hint: '' },
  accepted: { label: 'A quote has been accepted', hint: '' },
  yes: { label: 'They’ve said yes', hint: 'Recorded when a call is logged, or in the lead score.' },
  contract: { label: 'A contract is signed', hint: 'By both sides, in Contracts.' },
  own: { label: 'One of your own fields is filled in', hint: '' },
};
export const SKIP_LABEL: Record<SkipRank, string> = { 0: 'anyone, with a reason', 1: 'a team leader or assistant manager', 2: 'a manager', 3: 'a director' };

const MAX = 40;
export function cleanSteps(raw: unknown): SalesStep[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SalesStep[] = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id || seen.has(s.id)) continue;
    if (!STEP_STAGES.includes(s.before) || !Object.hasOwn(STEP_KIND, s.kind)) continue;
    seen.add(s.id);
    out.push({ id: s.id.slice(0, 80), before: s.before, kind: s.kind, label: typeof s.label === 'string' ? s.label.slice(0, 120) : '', skip: [0, 1, 2, 3].includes(s.skip) ? s.skip : 2, ...(s.kind === 'own' ? { field: OWN_ID.test(String(s.field)) ? s.field : '' } : {}) });
  }
  return out.slice(0, MAX);
}

export const stepLabel = (s: Pick<SalesStep, 'kind' | 'label'>) => s.label.trim() || STEP_KIND[s.kind].label;

export function stepsProblem(steps: SalesStep[], fields?: OwnField[]): string | null {
  if (steps.some((s) => s.kind === 'own' && !fieldsOn(fields, 'customer').some((f) => f.id === s.field))) return 'Sales steps: choose which of your own fields has to be filled in, or remove that step.';
  if (steps.some((s) => s.kind === 'tick' && !s.label.trim())) return 'Sales steps: say what each one to tick is.';
  const names = steps.map((s) => `${s.before}|${stepLabel(s).toLowerCase()}|${s.field ?? ''}`);
  return new Set(names).size < names.length ? 'Sales steps: the same step is there twice for one stage.' : null;
}

/** What Biscuit has on file for one customer. */
export interface Evidence {
  calls: { timestamp?: string }[];
  jobs: { status: string; date: string; createdAt?: string }[];
  quotes: { status: string; sentAt?: string; updatedAt?: string }[];
  contracts: { status: string; side?: string; signedOn?: string }[];
  /** Agreed skips: approvals of kind 'sales_steps'. */
  skips: { status: string; steps?: unknown; decidedAt?: string; decidedBy?: string; note?: string }[];
}
export const NO_EVIDENCE: Evidence = { calls: [], jobs: [], quotes: [], contracts: [], skips: [] };

export interface StepState { step: SalesStep; done: boolean; /** Who ticked it and when. */ by?: string; at?: string; skipped?: { by: string; note?: string } }

const ticks = (c: Partial<Contact>): Record<string, any> => (c.stepsDone && typeof c.stepsDone === 'object' && !Array.isArray(c.stepsDone) ? c.stepsDone : {});

/**
 * How one step stands for a customer. Someone being won back starts again, so
 * only what has happened since then counts (stepsFrom).
 */
export function stepState(step: SalesStep, c: Partial<Contact>, e: Evidence): StepState {
  const from = typeof c.stepsFrom === 'string' ? c.stepsFrom : '';
  // Some records hold a time and some only a day.
  const since = (at: string | undefined) => !from || (typeof at === 'string' && (at.length > 10 ? at >= from : at >= from.slice(0, 10)));
  const skip = e.skips.find((s) => s.status === 'approved' && since(s.decidedAt) && Array.isArray(s.steps) && s.steps.includes(step.id));
  const skipped = skip ? { by: String(skip.decidedBy || 'Someone'), note: skip.note } : undefined;
  if (step.kind === 'tick') {
    const t = Object.hasOwn(ticks(c), step.id) ? ticks(c)[step.id] : null;
    const done = !!t && typeof t === 'object' && typeof t.at === 'string' && since(t.at);
    return done ? { step, done, by: String(t.by || 'Someone'), at: t.at } : { step, done: false, skipped };
  }
  const done = (() => {
    switch (step.kind) {
      case 'contact': return !!(c.email?.trim() || c.phone?.trim());
      case 'value': return Number(c.dealValue) > 0;
      case 'call': return e.calls.some((x) => since(x.timestamp));
      case 'visit': return e.jobs.some((j) => j.status !== 'cancelled' && since(j.createdAt || j.date));
      case 'quote': return e.quotes.some((q) => ['sent', 'accepted', 'converted'].includes(q.status) && since(q.sentAt || q.updatedAt));
      case 'accepted': return e.quotes.some((q) => ['accepted', 'converted'].includes(q.status) && since(q.updatedAt));
      case 'yes': return !!c.saidYesAt && since(c.saidYesAt);
      case 'contract': return e.contracts.some((k) => k.status === 'signed' && k.side === 'customer' && since(k.signedOn));
      // Any value counts, even a choice that has since been removed: someone did fill it in.
      case 'own': { const v = step.field && c.customFields && Object.hasOwn(c.customFields, step.field) ? c.customFields[step.field] : undefined; return v !== undefined && v !== null && v !== '' && v !== false; }
      default: return false;
    }
  })();
  return done ? { step, done } : { step, done: false, skipped };
}

/** The steps for every stage passed on the way, so jumping two stages doesn't miss any. None when going back, or to Winback. */
export function stepsForMove(steps: SalesStep[], from: Stage | undefined, to: Stage): SalesStep[] {
  if (to === 'Winback') return [];
  const a = place(from), b = place(to);
  return steps.filter((s) => place(s.before) > a && place(s.before) <= b);
}

export const outstanding = (states: StepState[]) => states.filter((s) => !s.done && !s.skipped);

/** The next stage along with any steps, and everything needed to get there. */
export function nextGuarded(steps: SalesStep[], from: Stage | undefined): { to: Stage; steps: SalesStep[] } | null {
  const to = STEP_STAGES.find((s) => place(s) > place(from) && steps.some((x) => x.before === s));
  return to ? { to, steps: stepsForMove(steps, from, to) } : null;
}
