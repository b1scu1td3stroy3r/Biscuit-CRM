// packages/storage/src/teamForms.ts
//
// Forms a team fills in: a van check, a purchase request, an accident report.
// Each belongs to a board (workBoards.ts) and every one sent becomes an item on
// it. Some need agreeing first, by several people in turn. Rules only; saving is
// in teamFormStore.ts.

import { isLocked } from './privateApps';
import type { ApprovalRequest } from './approvals';
import type { EmployeeProfile } from './db';
import { approversFor, ApproverRank } from './businessStructure';
import { rank } from './progression';
import type { BoardScope } from './whiteboard';
import { wrongWith } from './boardSums';
import { cleanValue, Field, Ref, showValue, Value, WorkBoard, WorkItem } from './workBoards';

export interface Question {
  /** The board's column the answer goes in. */
  field: string;
  /** How it's asked, if not by the column's name. */
  ask?: string;
  help?: string;
  must?: boolean;
  /** Only asked if an earlier question got this answer: a choice's ID, or yes or no. */
  when?: { field: string; is: string };
}
export type Who = { kind: 'manager' } | { kind: 'rank'; rank: ApproverRank } | { kind: 'person'; person: Ref };
export interface Step { id: string; who: Who; /** Only if this answer is more than so much. */ over?: { field: string; amount: number } }
export interface TeamForm {
  id: string;
  boardId: string;
  name: string;
  about?: string;
  /** Who can fill it in. They don't need to be able to open the board. */
  scope: BoardScope;
  questions: Question[];
  /** What to call each one. Blank names it after the form, the person and the day. */
  title?: string;
  steps: Step[];
  /** The choice to make on the board once it's been decided. */
  outcome?: { field: string; yes: string; no: string };
  /** In a private app: people outside its group can send it, but not read anything (outsideFormStore.ts). False once they've been stopped, so what's already on its way still has somewhere to go. */
  open?: boolean;
  createdById?: number;
  updatedAt: string;
  updatedBy: string;
}

export const MAX_STEPS = 5;
export const RANK_LABEL: Record<ApproverRank, string> = { 1: 'A team leader or above', 2: 'A manager or above', 3: 'A director' };
const COUNTS = ['number', 'money', 'hours'];
export const canCount = (f: Field) => COUNTS.includes(f.type);

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const goodId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !(v in Object.prototype);
const isRef = (v: any): v is Ref => !!v && typeof v === 'object' && typeof v.id === 'string' && !!v.id && typeof v.name === 'string';

export function cleanStep(x: any): Step | null {
  if (!x || typeof x !== 'object' || !goodId(x.id) || !x.who || typeof x.who !== 'object') return null;
  const w = x.who, who: Who | null = w.kind === 'manager' ? { kind: 'manager' } : w.kind === 'rank' && [1, 2, 3].includes(w.rank) ? { kind: 'rank', rank: w.rank } : w.kind === 'person' && isRef(w.person) ? { kind: 'person', person: { id: w.person.id.slice(0, 80), name: w.person.name.slice(0, 200) } } : null;
  // One that can't be read is dropped by the caller as a whole form, never skipped as a step.
  if (!who) return null;
  return { id: x.id, who, ...(x.over && goodId(x.over.field) && Number.isFinite(x.over.amount) ? { over: { field: x.over.field, amount: x.over.amount } } : {}) };
}
/** A form from a colleague's computer. Null if any step can't be read: a missing step would let something through. */
export function cleanTeamForm(x: any): TeamForm | null {
  if (!x || typeof x !== 'object' || !goodId(x.id) || !goodId(x.boardId) || typeof x.scope !== 'string' || x.scope.startsWith('personal:')) return null;
  const raw = Array.isArray(x.steps) ? x.steps : x.steps == null ? [] : null, steps = raw?.map(cleanStep);
  if (!steps || steps.some((s: Step | null) => !s) || steps.length > MAX_STEPS) return null;
  const seen = new Set<string>();
  const questions = (Array.isArray(x.questions) ? x.questions : []).filter((q: any) => q && goodId(q.field) && !seen.has(q.field) && !!seen.add(q.field)).slice(0, 30)
    .map((q: any): Question => ({ field: q.field, ...(text(q.ask, 200) ? { ask: text(q.ask, 200) } : {}), ...(text(q.help, 300) ? { help: text(q.help, 300) } : {}), ...(q.must === true ? { must: true } : {}), ...(q.when && goodId(q.when.field) && goodId(q.when.is) ? { when: { field: q.when.field, is: q.when.is } } : {}) }));
  const o = x.outcome;
  return { id: x.id, boardId: x.boardId, name: text(x.name, 80) || 'Untitled form', about: text(x.about, 300) || undefined, scope: x.scope, questions, title: text(x.title, 100) || undefined, steps,
    ...(o && [o.field, o.yes, o.no].every(goodId) ? { outcome: { field: o.field, yes: o.yes, no: o.no } } : {}), ...(typeof x.open === 'boolean' && isLocked(x.scope) ? { open: x.open } : {}), createdById: x.createdById, updatedAt: text(x.updatedAt, 40), updatedBy: text(x.updatedBy, 200) };
}

/** What somebody outside a private app can be asked. Not a photo, whose key goes on the item, or anything with a list of names from inside. */
const OUTSIDE: Field['type'][] = ['text', 'notes', 'number', 'money', 'hours', 'percent', 'date', 'tick', 'status', 'person', 'link'];
export const canAskOutside = (f: Field) => OUTSIDE.includes(f.type);

const fieldOf = (b: Pick<WorkBoard, 'fields'>, id: string) => b.fields.find((f) => f.id === id);
export const askOf = (q: Question, f: Field) => q.ask || f.name;

/** What has to be put right before it can be used, or null. */
export function formProblem(form: TeamForm, b: Pick<WorkBoard, 'fields' | 'scope'>): string | null {
  if ((isLocked(b.scope) || isLocked(form.scope)) && form.scope !== b.scope) return isLocked(b.scope) ? 'This app is private, so only its group can fill in its forms.' : 'This form is for a private app’s group, and its board isn’t in one.';
  if (b.scope.startsWith('personal:')) return 'This board is only yours. Share it before you make a form for it.';
  if (!form.name.trim() || form.name === 'Untitled form') return 'Give the form a name.';
  const asked = form.questions.filter((q) => fieldOf(b, q.field));
  if (!asked.length && !form.title) return 'Choose something to ask.';
  for (const [n, q] of asked.entries()) {
    if (!q.when) continue;
    const from = asked.findIndex((x) => x.field === q.when!.field), f = fieldOf(b, q.when.field), name = askOf(q, fieldOf(b, q.field)!);
    if (from < 0 || from >= n) return `“${name}” depends on a question that has to come before it.`;
    if (f!.type === 'status' ? !f!.options?.some((o) => o.id === q.when!.is) : f!.type !== 'tick' || !['yes', 'no'].includes(q.when.is)) return `Choose which answer means “${name}” is asked.`;
  }
  if (form.open) {
    const cant = asked.filter((q) => !canAskOutside(fieldOf(b, q.field)!)), needed = cant.find((q) => q.must);
    if (needed) return `“${askOf(needed, fieldOf(b, needed.field)!)}” can’t be asked outside the group, so it can’t be one they must answer.`;
    if (cant.length === asked.length && !form.title) return 'Ask something people outside the group can answer: words, numbers, dates, choices, ticks or a colleague.';
  }
  for (const [n, s] of form.steps.entries()) {
    if (!s.over) continue;
    const f = fieldOf(b, s.over.field);
    if (!f || !canCount(f) || !asked.some((q) => q.field === s.over!.field)) return `Step ${n + 1}: choose a number the form asks for.`;
  }
  if (form.outcome) {
    const f = fieldOf(b, form.outcome.field), has = (id: string) => f?.options?.some((o) => o.id === id);
    if (!form.steps.length) return 'Add who has to agree, or take away the choice to make afterwards.';
    if (!f || f.type !== 'status' || !has(form.outcome.yes) || !has(form.outcome.no) || form.outcome.yes === form.outcome.no) return 'Pick two different choices for agreed and turned down.';
    if (form.questions.some((q) => q.field === f.id)) return `The form can’t ask for ${f.name}, because agreeing sets it.`;
  }
  return null;
}

type Answers = Record<string, unknown>;
const blank = (v: unknown) => v === undefined || v === null || v === false || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
/** The questions to ask, given the answers so far. One whose column has gone isn't asked. */
export function asking(form: Pick<TeamForm, 'questions'>, b: Pick<WorkBoard, 'fields'>, a: Answers): { q: Question; f: Field }[] {
  const out: { q: Question; f: Field }[] = [];
  for (const q of form.questions) {
    const f = fieldOf(b, q.field);
    if (!f) continue;
    if (q.when) {
      const on = out.find((x) => x.f.id === q.when!.field);
      // The question it hangs on wasn't asked, so neither is this. If that column has gone altogether, ask: better too many than one missed.
      if (!on ? !!fieldOf(b, q.when.field) : on.f.type === 'tick' ? (a[on.f.id] === true) !== (q.when.is === 'yes') : a[on.f.id] !== q.when.is) continue;
    }
    out.push({ q, f });
  }
  return out;
}
/** What was answered, ready to save, or what's wrong with it. */
export function readAnswers(form: TeamForm, b: Pick<WorkBoard, 'fields' | 'checks'>, a: Answers): { values: Record<string, Value>; problems: { field: string; why: string }[] } {
  const values: Record<string, Value> = {}, problems: { field: string; why: string }[] = [];
  for (const { q, f } of asking(form, b, a)) {
    const v = blank(a[f.id]) ? undefined : cleanValue(f, a[f.id]), say = (why: string) => problems.push({ field: f.id, why });
    if (f.type === 'status' && f.options?.find((o) => o.id === v)?.manager) say('Only a manager can choose that.');
    else if (v === undefined && !blank(a[f.id])) say(f.type === 'date' ? 'That isn’t a date.' : f.type === 'link' ? 'That isn’t a web address.' : f.type === 'photo' ? 'Add a photo.' : canCount(f) || f.type === 'percent' ? 'Give a number.' : 'Choose one from the list.');
    else if (v === undefined && q.must) say(f.type === 'tick' ? 'This has to be ticked.' : 'This one’s needed.');
    else if (v !== undefined) values[f.id] = v;
  }
  // What the board insists on, for the questions they were asked. Whatever the form doesn't ask is for whoever has the board.
  const asked = asking(form, b, a).map(({ f }) => f.id);
  for (const w of wrongWith(b, { id: '', values }, [], showValue)) if (asked.includes(w.field) && !problems.some((p) => p.field === w.field)) problems.push({ field: w.field, why: w.empty ? 'This one’s needed.' : `This ${w.why}` });
  return { values, problems };
}

// ---------------------------------------------------------------- agreeing

/** Which step this is, leaving out those that don't apply, so £200 that only needs a manager isn't “step 1 of 2”. */
export function stepOf(chain: Step[], n: number, values: Record<string, unknown>): { at: number; of: number } {
  const on = chain.map((s, i) => i === n || stepApplies(s, values));
  return { at: on.slice(0, n + 1).filter(Boolean).length, of: on.filter(Boolean).length };
}

/** Whether a step applies. If the number can't be read, it does. */
export const stepApplies = (s: Step, values: Record<string, unknown>) => { const v = s.over && values[s.over.field]; return !s.over || typeof v !== 'number' || v > s.over.amount; };

/**
 * Who can agree a step. Never the person who sent it, or anyone who's already
 * agreed. `alone` means they're the top of the business with nobody beside them,
 * as for the owner of a small one, so there's nobody to ask. Otherwise an empty list means nobody can.
 */
export function agreersFor(s: Step, sender: EmployeeProfile, people: EmployeeProfile[], done: number[]): { ids: number[]; alone?: boolean } {
  const active = people.filter((p) => p.status !== 'Dormant' && p.id != null && p.id !== sender.id), left = active.filter((p) => !done.includes(p.id!));
  const ids = (l: EmployeeProfile[]) => l.map((p) => p.id!), directors = () => left.filter((p) => rank(p.tier) >= 3 || p.department === 'MD');
  const atLeast = (r: ApproverRank) => {
    const { approvers } = approversFor(r, { ...sender, tier: 'Staff' } as EmployeeProfile, [sender, ...left]);
    const senior = approvers.filter((p) => rank(p.tier) >= r);
    return senior.length ? senior : directors();
  };
  let found: EmployeeProfile[];
  if (s.who.kind === 'person') { const w = s.who.person; const p = left.find((x: any) => x.syncId === w.id || (Array.isArray(x.syncAliases) && x.syncAliases.includes(w.id))); found = p ? [p] : directors(); }
  else if (s.who.kind === 'manager') { const m = left.find((p) => p.id === sender.primaryManagerId); found = m ? [m] : atLeast(1); }
  else found = atLeast(s.who.rank);
  if (found.length) return { ids: ids(found) };
  const top = Math.max(-1, ...active.map((p) => (p.department === 'MD' ? 3 : rank(p.tier))));
  return { ids: [], alone: (rank(sender.tier) >= 3 || sender.department === 'MD') && top < 3 };
}
export const sayWho = (w: Who) => (w.kind === 'manager' ? 'Their manager' : w.kind === 'rank' ? RANK_LABEL[w.rank] : w.person.name);

/** Exactly what was sent, so a change made afterwards shows. Photos by ID, without the keys that open them. */
export const sumOf = (i: Pick<WorkItem, 'name' | 'values'>, fields: string[]) => JSON.stringify([i.name, ...[...fields].sort().map((f) => { const v = i.values?.[f] as any; return [f, v === undefined ? null : isRef(v) ? v.id : Array.isArray(v) ? v.map((p) => p?.id) : v]; })]);
/** The answers in words, for whoever's agreeing. */
export const inWords = (form: TeamForm, b: Pick<WorkBoard, 'fields'>, values: Record<string, Value>) => asking(form, b, values).map(({ q, f }) => ({ q: askOf(q, f).slice(0, 200), a: (showValue(f, values[f.id]) || (f.type === 'tick' ? 'No' : 'Not answered')).slice(0, 1000) }));
export const titleFor = (form: TeamForm, typed: string | undefined, who: string, day: string) => (form.title && typed?.trim() ? typed.trim() : `${form.name}, ${who}, ${day.split('-').reverse().join('/')}`).slice(0, 200);

/** The steps before this one, for the same thing sent. */
export const askedBefore = (r: ApprovalRequest, all: ApprovalRequest[]) => all.filter((x) => x.ref === r.ref && x.locked === r.locked && x.id !== r.id && (x.step ?? 0) < (r.step ?? 0));
const samePerson = (r: ApprovalRequest, me: EmployeeProfile) => (r.decidedById != null ? r.decidedById === me.id : r.decidedBy === me.name);
/** Why this person can't decide it yet, or at all. */
export function inTheWay(r: ApprovalRequest, all: ApprovalRequest[], me: EmployeeProfile): string | null {
  const before = askedBefore(r, all);
  if (before.some((x) => x.status !== 'approved')) return 'An earlier step was turned down or taken back.';
  if (before.some((x) => samePerson(x, me))) return 'You’ve already agreed an earlier step. This one needs someone else.';
  return null;
}
