// packages/storage/src/callReviewStore.ts
//
// Saved call reviews. The words of a call stay on the computer they were made
// on unless someone chooses to share them: everyone who can open the team's
// shared space can read what's in it. Results are kept apart from the words
// (`callScores`), so a score can be shared without them.
//
// Words are deleted after a set number of days, and results after a year.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { reviewWithAi } from './callAi';
import {
  Action, CallRules, cardProblems, coach, Criterion, dealRisk, dropEchoes, enough, Figures, figuresOf, findActions, findSignals, hideDetails, KEEP_DAYS, KEEP_SCORES_DAYS, Line, Mark, markCall,
  plainSummary, Result, RESULTS, SALES_CARD, Scorecard, scoreOf, Signal, SIGNALS, Span, STARTER_CARDS, words,
} from './callReview';
import { rank, scopeOf } from './progression';
import { saveModule } from './trainingStore';
import type { Invoice } from './invoicing';
import { belongsTo } from './invoicing';

export type Sharing = 'no' | 'score' | 'all';
export interface CallReview {
  id: string;
  shared: Sharing;
  /** Everything was shared at some point. Team sync never changes old files, so the words are still in the space. */
  wasShared?: boolean;
  /** This computer's number for the call log, so it isn't shared. */
  callLogId?: number;
  contactId?: number;
  contactName: string;
  employeeId?: number;
  employeeName: string;
  /** Whose computer it was made on. Only they choose who can see it. */
  madeById?: number;
  at: string;
  source: 'live' | 'recording' | 'transcript';
  recordingUrl?: string;
  lines: Line[];
  /** Everyone the transcript named, so they can be taken out of a best call. */
  names?: string[];
  /** When each side was speaking, measured from the sound. */
  spans?: Span[];
  figures: Figures;
  /** As it was when the call was marked. */
  card: { id: string; name: string; criteria: Criterion[] };
  marks: Mark[];
  signals: Signal[];
  actions: Action[];
  summary: string;
  ai?: { good: string[]; improve: string[]; at: string; partial?: boolean };
  /** A person who's been through the marks. */
  checkedBy?: string;
  checkedAt?: string;
  coachNote?: string;
  /** What the person on the call wants to say about it. */
  theirNote?: string;
  /** Suggested changes to the customer's record that have been answered (callUpdates.ts). */
  decided?: Record<string, 'saved' | 'no'>;
  /** The words go after this day. */
  keepUntil: string;
  createdAt: string;
  updatedAt: string;
}
/** How a call went, without anything that was said. */
export interface CallScore {
  id: string;
  shared: Sharing;
  employeeId?: number;
  employeeName: string;
  contactId?: number;
  at: string;
  cardName: string;
  score: number | null;
  results: { id: string; label: string; result: Result }[];
  share?: number;
  questions?: number;
  interruptions?: number;
  checked: boolean;
  updatedAt: string;
}
export interface CallExample { id: string; title: string; topic: string; why: string; lines: { who: Line['who']; text: string }[]; by: string; createdAt: string; updatedAt: string }

const now = () => new Date().toISOString();
const DAY = 86_400_000;
const ukDay = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const later = (was: string) => { const n = now(); return n > was ? n : new Date(Date.parse(was) + 1).toISOString(); };

// ---- scorecards and rules ----

export async function loadCards(): Promise<Scorecard[]> {
  const saved = (await db.callSetup.toArray()).filter((r): r is Scorecard => r.type === 'card' && Array.isArray((r as Scorecard).criteria));
  return [...STARTER_CARDS.filter((s) => !saved.some((x) => x.id === s.id)), ...saved].sort((a, b) => Number(b.id === SALES_CARD.id) - Number(a.id === SALES_CARD.id) || a.name.localeCompare(b.name));
}
/** Two people can each have made one before they shared a space, so the newest counts. */
export async function loadRules(): Promise<CallRules> {
  const r = (await db.callSetup.toArray()).filter((x): x is CallRules => x.type === 'rules').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const keep = Number(r?.keepDays);
  return { id: r?.id ?? '', type: 'rules', keepDays: Number.isInteger(keep) && keep >= 1 && keep <= 730 ? keep : KEEP_DAYS, competitors: Array.isArray(r?.competitors) ? r.competitors.filter((x) => typeof x === 'string').slice(0, 50) : [], updatedAt: r?.updatedAt ?? '' };
}
export const canSetUp = (me: EmployeeProfile, people: EmployeeProfile[]) => me.department === 'MD' || rank(me.tier) >= 2 || people.length <= 1;

async function self(me: EmployeeProfile) {
  const people = await db.employees.toArray();
  return { me: people.find((p) => p.id === me.id) ?? me, people };
}
export async function saveCard(who: EmployeeProfile, card: Pick<Scorecard, 'name' | 'criteria'> & { id?: string }): Promise<Scorecard> {
  const { me, people } = await self(who);
  if (!canSetUp(me, people)) throw new Error('Managers choose what calls are marked on.');
  const clean: Scorecard = {
    id: card.id || newRecordId(), type: 'card', name: card.name.trim().slice(0, 80), updatedAt: now(), by: me.name,
    criteria: card.criteria.slice(0, 20).map((c) => ({ ...c, id: c.id || newRecordId(), label: c.label.trim().slice(0, 120), tip: c.tip.trim().slice(0, 300), phrases: [...new Set(c.phrases.map((p) => p.trim().slice(0, 80)).filter(Boolean))].slice(0, 60) })),
  };
  const wrong = cardProblems(clean);
  if (wrong.length) throw new Error(wrong[0]);
  await db.callSetup.put(clean);
  return clean;
}
export async function deleteCard(who: EmployeeProfile, id: string): Promise<void> {
  const { me, people } = await self(who);
  if (!canSetUp(me, people)) throw new Error('Managers choose what calls are marked on.');
  await db.callSetup.delete(id);
}
export async function saveRules(who: EmployeeProfile, r: Pick<CallRules, 'keepDays' | 'competitors'>): Promise<void> {
  const { me, people } = await self(who);
  if (!canSetUp(me, people)) throw new Error('Only a manager can change this.');
  if (!Number.isInteger(r.keepDays) || r.keepDays < 1 || r.keepDays > 730) throw new Error('Keep them for between 1 and 730 days.');
  const had = await loadRules();
  await db.callSetup.put({ id: had.id || newRecordId(), type: 'rules', keepDays: r.keepDays, competitors: [...new Set(r.competitors.map((x) => x.replace(/\*/g, '').trim().slice(0, 60)).filter((x) => words(x) > 0))].slice(0, 50), updatedAt: now() });
  // A shorter limit applies to what's already here, but a longer one doesn't bring anything back or keep it longer.
  await db.callReviews.toCollection().modify((x: CallReview) => { const by = ukDay(Date.parse(x.at) + r.keepDays * DAY); if (by < x.keepUntil) { x.keepUntil = by; x.updatedAt = later(x.updatedAt); } });
  await tidyCalls();
}

// ---- who sees what ----

/** Their own, and those of the people they manage. */
export function mayRead(me: EmployeeProfile, people: EmployeeProfile[], r: { employeeId?: number }): boolean {
  return (r.employeeId != null && r.employeeId === me.id) || me.department === 'MD' || scopeOf(me, people).some((p) => p.id === r.employeeId);
}
/** Marks are changed by someone who manages them, or anyone with no one above them. */
export const mayMark = (me: EmployeeProfile, people: EmployeeProfile[], r: { employeeId?: number }) => me.department === 'MD' || people.length <= 1 || (r.employeeId !== me.id && mayRead(me, people, r));

const isLine = (l: any): l is Line => !!l && typeof l.text === 'string' && ['us', 'them', 'unknown'].includes(l.who);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
/** A colleague's copy can hold anything, so only what makes sense is used. */
export function safeReview(r: any): CallReview | null {
  if (!r || typeof r.id !== 'string' || !Array.isArray(r.lines) || !Array.isArray(r.card?.criteria) || Number.isNaN(Date.parse(r.at))) return null;
  const lines = r.lines.filter(isLine).slice(0, 5000).map((l: Line) => ({ who: l.who, text: l.text, at: num(l.at), end: num(l.end) })), inside = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < lines.length;
  const arr = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []), text = (v: unknown) => (typeof v === 'string' ? v : '');
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []), at = (n: unknown) => (inside(n) ? (n as number) : undefined);
  const f = r.figures ?? {}, spans = arr(r.spans).filter((s) => ['us', 'them', 'unknown'].includes(s.who) && num(s.from) !== undefined && num(s.to) !== undefined);
  return {
    ...r, lines, names: strings(r.names), spans: spans.length ? spans : undefined, shared: ['no', 'score', 'all'].includes(r.shared) ? r.shared : 'no', contactName: text(r.contactName), employeeName: text(r.employeeName), summary: text(r.summary), coachNote: text(r.coachNote), theirNote: text(r.theirNote), checkedBy: text(r.checkedBy) || undefined, keepUntil: text(r.keepUntil),
    recordingUrl: /^https:\/\//i.test(text(r.recordingUrl)) ? r.recordingUrl : undefined,
    figures: { ...Object.fromEntries(['share', 'seconds', 'longest', 'interruptions', 'interrupted', 'wordsPerMinute'].map((k) => [k, num(f[k])])), basis: f.basis === 'time' ? 'time' : 'words', questions: num(f.questions) ?? 0 },
    card: { id: text(r.card.id), name: text(r.card.name), criteria: arr(r.card.criteria).filter((c) => typeof c.id === 'string').map((c) => ({ ...c, label: text(c.label), tip: text(c.tip), points: num(c.points) ?? 0, phrases: strings(c.phrases) })) },
    marks: arr(r.marks).filter((m) => Object.hasOwn(RESULTS, m.result)).map((m) => ({ ...m, line: at(m.line), note: text(m.note) || undefined })),
    signals: arr(r.signals).filter((s) => Object.hasOwn(SIGNALS, s.kind) && inside(s.line)).map((s) => ({ kind: s.kind, line: s.line, word: text(s.word) || undefined })),
    actions: arr(r.actions).filter((a) => typeof a.text === 'string').map((a) => ({ ...a, by: a.by === 'them' ? 'them' : 'us', line: at(a.line) })),
    decided: r.decided && typeof r.decided === 'object' && !Array.isArray(r.decided) ? Object.fromEntries(Object.entries(r.decided).filter((x): x is [string, 'saved' | 'no'] => x[1] === 'saved' || x[1] === 'no')) : undefined,
    ai: r.ai && typeof r.ai === 'object' ? { good: strings(r.ai.good), improve: strings(r.ai.improve), at: text(r.ai.at), partial: r.ai.partial === true } : undefined,
  };
}
export async function myReviews(who: EmployeeProfile): Promise<CallReview[]> {
  const { me, people } = await self(who);
  return (await db.callReviews.toArray()).flatMap((r) => { const s = safeReview(r); return s && mayRead(me, people, s) ? [s] : []; }).sort((a, b) => b.at.localeCompare(a.at));
}
export async function myScores(who: EmployeeProfile): Promise<CallScore[]> {
  const { me, people } = await self(who);
  return (await db.callScores.toArray()).filter((s) => typeof s?.at === 'string' && Array.isArray(s.results) && mayRead(me, people, s)).map((s) => ({ ...s, score: num(s.score) ?? null, share: num(s.share), employeeName: String(s.employeeName ?? ''), results: s.results.filter((x) => x && Object.hasOwn(RESULTS, x.result) && typeof x.label === 'string') }));
}

// ---- making one ----

const nextOf = (r: Pick<CallReview, 'marks'>) => r.marks.find((m) => m.id === 'next')?.result;
export const reviewScore = (r: Pick<CallReview, 'lines' | 'marks' | 'card'>) => (enough(r.lines) ? scoreOf(r.marks, r.card) : null);
export const reviewRisk = (r: Pick<CallReview, 'lines' | 'marks' | 'signals'>) => dealRisk(r.signals, enough(r.lines) ? nextOf(r) : undefined);
export const reviewCoaching = (r: CallReview) => coach(r.lines, r.card, r.marks, r.figures, r.signals);

function scoreRow(r: CallReview): CallScore {
  return {
    id: r.id, shared: r.shared, employeeId: r.employeeId, employeeName: r.employeeName, contactId: r.contactId, at: r.at, cardName: r.card.name, score: reviewScore(r),
    results: r.card.criteria.flatMap((k) => { const m = r.marks.find((x) => x.id === k.id); return m ? [{ id: k.id, label: k.label, result: m.result }] : []; }),
    share: r.figures.share, questions: r.figures.questions, interruptions: r.figures.interruptions, checked: !!r.checkedBy, updatedAt: r.updatedAt,
  };
}
/** Everything that follows from a review is saved with it, so nothing's left out of step. */
const put = (r: CallReview) => db.transaction('rw', db.callReviews, db.callScores, db.callLogs, async () => {
  await db.callReviews.put(r);
  // Team sync keeps its own notes on the row, so they're carried over.
  await db.callScores.put({ ...(await db.callScores.get(r.id)), ...scoreRow(r) });
  // On the call log, for lead scores. It's about the deal, and only says which kinds of thing came up.
  if (r.callLogId != null) await db.callLogs.update(r.callLogId, { risks: reviewRisk(r).codes });
});

export interface NewReview { lines: Line[]; names?: string[]; spans?: Span[]; seconds?: number; source: CallReview['source']; at?: string; callLogId?: number; contactId?: number; contactName?: string; employee: Pick<EmployeeProfile, 'id' | 'name'>; madeById?: number; cardId?: string; recordingUrl?: string }
export async function saveReview(n: NewReview): Promise<CallReview> {
  const lines = dropEchoes(n.lines.filter((l) => l.text.trim())).slice(0, 5000);
  if (!lines.length) throw new Error('No words were heard, so there’s nothing to go through.');
  const cards = await loadCards(), rules = await loadRules(), card = cards.find((c) => c.id === n.cardId) ?? cards[0], at = n.at ?? now();
  const signals = findSignals(lines, rules.competitors), marks = markCall(lines, card, signals), figures = figuresOf(lines, n.spans?.length ? n.spans : undefined, n.seconds), actions = findActions(lines);
  const next = enough(lines) ? marks.find((m) => m.id === 'next')?.result : undefined;
  const r: CallReview = {
    id: newRecordId(), shared: 'no', callLogId: n.callLogId, contactId: n.contactId, contactName: n.contactName ?? '', employeeId: n.employee.id, employeeName: n.employee.name, madeById: n.madeById ?? n.employee.id, at, source: n.source, recordingUrl: n.recordingUrl,
    lines, names: n.names?.length ? n.names : undefined, spans: n.spans?.length ? n.spans : undefined, figures, card: { id: card.id, name: card.name, criteria: card.criteria }, marks, signals, actions, summary: plainSummary(figures, signals, actions, next),
    keepUntil: ukDay(Date.now() + rules.keepDays * DAY), createdAt: now(), updatedAt: now(),
  };
  await put(r);
  return r;
}

export { change as changeReview };
async function change(who: EmployeeProfile, id: string, job: (r: CallReview, me: EmployeeProfile, people: EmployeeProfile[]) => CallReview): Promise<CallReview> {
  const { me, people } = await self(who);
  return db.transaction('rw', db.callReviews, db.callScores, db.callLogs, async () => {
    const r = safeReview(await db.callReviews.get(id));
    if (!r || !mayRead(me, people, r)) throw new Error('That call isn’t here any more.');
    const next = { ...job(r, me, people), updatedAt: later(r.updatedAt) };
    await put(next);
    return next;
  });
}

/** Works everything out again from the words, keeping what a person decided. */
function again(r: CallReview, competitors: string[], card = r.card): CallReview {
  const signals = findSignals(r.lines, competitors), found = markCall(r.lines, card, signals), figures = figuresOf(r.lines, r.spans, r.figures.seconds);
  const marks = found.map((m) => { const had = r.marks.find((x) => x.id === m.id); return had?.by === 'person' ? had : m; }), actions = findActions(r.lines);
  return { ...r, card, signals, marks, figures, actions, ai: undefined, checkedBy: undefined, checkedAt: undefined, summary: plainSummary(figures, signals, actions, enough(r.lines) ? marks.find((m) => m.id === 'next')?.result : undefined) };
}
/** Someone was put down as the wrong speaker. With no line, both sides swap. */
export async function setSpeaker(who: EmployeeProfile, id: string, line?: number, to?: Line['who']): Promise<CallReview> {
  const { competitors } = await loadRules();
  const flip = (w: Line['who']): Line['who'] => (w === 'us' ? 'them' : w === 'them' ? 'us' : 'unknown');
  return change(who, id, (r) => again({ ...r, spans: line === undefined ? r.spans?.map((x) => ({ ...x, who: flip(x.who) })) : r.spans, lines: r.lines.map((l, i) => (line === undefined ? { ...l, who: flip(l.who) } : i === line ? { ...l, who: to ?? flip(l.who) } : l)) }, competitors));
}
export async function useCard(who: EmployeeProfile, id: string, cardId: string): Promise<CallReview> {
  const [{ competitors }, cards] = await Promise.all([loadRules(), loadCards()]), card = cards.find((c) => c.id === cardId);
  if (!card) throw new Error('That scorecard isn’t here any more.');
  return change(who, id, (r) => again({ ...r, marks: [] }, competitors, { id: card.id, name: card.name, criteria: card.criteria }));
}
export const setMark = (who: EmployeeProfile, id: string, criterion: string, result: Result) => change(who, id, (r, me, people) => {
  if (!mayMark(me, people, r)) throw new Error('Your manager changes the marks. Say what you think in your comments.');
  return { ...r, marks: r.marks.map((m) => (m.id === criterion ? { ...m, result, by: 'person', note: undefined } : m)) };
});
export const setChecked = (who: EmployeeProfile, id: string, yes: boolean) => change(who, id, (r, me, people) => {
  if (!mayMark(me, people, r)) throw new Error('Someone else has to check your marks.');
  return { ...r, checkedBy: yes ? me.name : undefined, checkedAt: yes ? now() : undefined };
});
export const setNote = (who: EmployeeProfile, id: string, side: 'coach' | 'theirs', text: string) => change(who, id, (r, me, people) => {
  if (side === 'coach' ? !mayMark(me, people, r) : r.employeeId !== me.id) throw new Error('That note is for someone else to write.');
  return { ...r, [side === 'coach' ? 'coachNote' : 'theirNote']: text.trim().slice(0, 5000) };
});
export const dropSignal = (who: EmployeeProfile, id: string, i: number) => change(who, id, (r) => ({ ...r, signals: r.signals.filter((_, n) => n !== i) }));
const LEVEL: Record<Sharing, number> = { no: 0, score: 1, all: 2 };
/**
 * Who else can see it. Sharing less takes the shared copy out of the space and
 * carries on with a new one here, so the owner's own is never deleted with it.
 */
export async function setSharing(who: EmployeeProfile, id: string, shared: Sharing): Promise<CallReview> {
  const { me } = await self(who);
  return db.transaction('rw', db.callReviews, db.callScores, db.callLogs, db.employees, async () => {
    const r = safeReview(await db.callReviews.get(id));
    if (!r) throw new Error('That call isn’t here any more.');
    if (r.madeById !== me.id) throw new Error('Only the person who made this can choose who sees it.');
    if (LEVEL[shared] >= LEVEL[r.shared]) { const next = { ...r, shared, updatedAt: later(r.updatedAt) }; await put(next); return next; }
    const { syncId: _a, syncHash: _b, syncVersion: _c, synced: _d, syncRefs: _e, syncAliases: _f, ...own } = r as CallReview & Record<string, unknown>;
    const next = { ...(own as unknown as CallReview), id: newRecordId(), shared, wasShared: r.wasShared || r.shared === 'all' || undefined, updatedAt: later(r.updatedAt) };
    await db.callReviews.delete(id); await db.callScores.delete(id);
    await put(next);
    return next;
  });
}
export const keepLonger = async (who: EmployeeProfile, id: string) => { const { keepDays } = await loadRules(); return change(who, id, (r) => ({ ...r, keepUntil: ukDay(Date.now() + keepDays * DAY) })); };

/** The words and the result. The recording and the call log aren't touched. */
export async function deleteReview(who: EmployeeProfile, id: string): Promise<void> {
  const { me, people } = await self(who), r = await db.callReviews.get(id);
  if (!r) return;
  if (!mayRead(me, people, r)) throw new Error('That call isn’t here any more.');
  await db.transaction('rw', db.callReviews, db.callScores, async () => { await db.callReviews.delete(id); await db.callScores.delete(id); });
}

/** The browser's own AI, on this computer, when someone asks for it. */
export async function askAiAbout(who: EmployeeProfile, id: string, o?: Parameters<typeof reviewWithAi>[3]): Promise<CallReview> {
  const r = safeReview(await db.callReviews.get(id));
  if (!r) throw new Error('That call isn’t here any more.');
  const a = await reviewWithAi(r.lines, r.card, r.marks, o);
  return change(who, id, (x) => {
    if (x.updatedAt !== r.updatedAt) throw new Error('This call was changed while the AI was reading it. Ask it again.');
    return { ...x, marks: a.marks, summary: a.summary || x.summary, actions: [...x.actions.filter((y) => y.taskId), ...(a.actions.length ? a.actions : x.actions.filter((y) => !y.taskId))], ai: { good: a.good, improve: a.improve, at: now(), partial: a.partial } };
  });
}

/** Puts something they said they'd do on the task board. */
export async function makeTask(who: EmployeeProfile, id: string, i: number, dueDate: string): Promise<void> {
  if (!/^\d{4}-\d\d-\d\d$/.test(dueDate)) throw new Error('Choose the day it’s due.');
  const taskId = newRecordId();
  const r = await change(who, id, (x) => {
    if (!x.actions[i]) throw new Error('That isn’t on the list any more.');
    if (x.actions[i].taskId) throw new Error('That’s already a task.');
    return { ...x, actions: x.actions.map((a, n) => (n === i ? { ...a, taskId } : a)) };
  });
  const a = r.actions[i];
  await db.tasks.put({ id: taskId, projectId: 'sales', title: `${a.by === 'them' ? 'Chase' : 'Do'}: ${a.text}${r.contactName ? ` (${r.contactName})` : ''}`.slice(0, 200), assignee: r.employeeName, status: 'Backlog', startDate: ukDay(), dueDate, priority: 'Medium', progress: 0, dependencies: [], durationDays: 1 });
}

/** Deletes words past their date and results over a year old. Runs when Biscuit opens. */
export async function tidyCalls(today = ukDay()): Promise<number> {
  const old = await db.callReviews.filter((r) => typeof r.keepUntil === 'string' && r.keepUntil < today).primaryKeys();
  await db.callReviews.bulkDelete(old);
  const from = new Date(Date.parse(today) - KEEP_SCORES_DAYS * DAY).toISOString();
  await db.callScores.bulkDelete(await db.callScores.filter((s) => s.at < from).primaryKeys());
  return old.length;
}

// ---- best calls ----

/** A first draft, with the customer's details taken out, for a person to read. */
export async function draftExample(r: CallReview, from: number, to: number): Promise<CallExample['lines']> {
  const c = r.contactId != null ? await db.contacts.get(r.contactId) : undefined, names = [r.contactName, c?.name, c?.company, r.employeeName, ...(r.names ?? []).filter((n) => !/^(?:speaker|customer|caller|agent|adviser|advisor|guest|participant|user|unknown|someone|them|us|me|you)\b/i.test(n))];
  return r.lines.slice(Math.max(0, from), to + 1).slice(0, 60).map((l) => ({ who: l.who, text: hideDetails(l.text, names) }));
}
export async function saveExample(me: EmployeeProfile, e: Pick<CallExample, 'title' | 'topic' | 'why' | 'lines'>): Promise<CallExample> {
  const lines = e.lines.map((l) => ({ who: l.who, text: l.text.trim().slice(0, 2000) })).filter((l) => l.text);
  if (!e.title.trim()) throw new Error('Give it a title.');
  if (!lines.length) throw new Error('Leave some of the conversation in.');
  const row: CallExample = { id: newRecordId(), title: e.title.trim().slice(0, 120), topic: e.topic.trim().slice(0, 60), why: e.why.trim().slice(0, 1000), lines, by: me.name, createdAt: now(), updatedAt: now() };
  await db.callExamples.put(row);
  return row;
}
export const deleteExample = (id: string) => db.callExamples.delete(id);
export const sideName = (w: Line['who']) => (w === 'us' ? 'Us' : w === 'them' ? 'Customer' : 'Someone');

/** Turns some examples into a training module, left as a draft for someone to finish. */
export async function trainingFrom(me: EmployeeProfile, title: string, list: CallExample[]) {
  if (rank(me.tier) < 1 && me.department !== 'MD') throw new Error('Team leaders and above can make training.');
  if (!list.length) throw new Error('Choose at least one example.');
  const body = list.map((e) => `${e.title}\n${e.why ? `${e.why}\n` : ''}\n${e.lines.map((l) => `${sideName(l.who)}: ${l.text}`).join('\n')}`).join('\n\n');
  return saveModule({ title: title.trim() || 'Learning from good calls', summary: 'Real examples from our own calls', body, minutes: Math.max(5, list.length * 3), xp: 20, audience: {}, status: 'draft', createdBy: me.name });
}

// ---- how the team's doing ----

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
export interface PersonCalls { employeeId?: number; name: string; calls: number; scored: number; checked: number; score: number | null; before: number | null; share: number | null; questions: number | null; weakest?: { label: string; missed: number; of: number } }
export interface Skill { label: string; done: number; of: number }
export interface TeamCalls { people: PersonCalls[]; skills: Skill[]; months: { month: string; score: number | null; calls: number }[]; outcomes: { good: Outcome; rest: Outcome } }
export interface Outcome { customers: number; bought: number; replies: number; happy: number | null }
export const GOOD_CALL = 70, BUY_WITHIN = 30, FEWEST = 5;

function skillsOf(rows: CallScore[]): Skill[] {
  const m = new Map<string, Skill>();
  for (const r of rows) for (const x of r.results) { if (x.result === 'na') continue; const k = m.get(x.label) ?? { label: x.label, done: 0, of: 0 }; k.of++; k.done += x.result === 'yes' ? 1 : x.result === 'partly' ? 0.5 : 0; m.set(x.label, k); }
  return [...m.values()].sort((a, b) => a.done / a.of - b.done / b.of || b.of - a.of);
}

/** `days` back from today, against the same length of time before it. */
export function teamCalls(scores: CallScore[], o: { today: string; days: number; contacts: { id?: number; syncId?: string }[]; invoices: Invoice[]; replies: { contactId?: number; at: string; score: number }[] }): TeamCalls {
  const end = Date.parse(o.today) + DAY, from = end - o.days * DAY, prior = from - o.days * DAY, t = (s: CallScore) => Date.parse(s.at);
  const inRange = scores.filter((s) => t(s) >= from && t(s) < end), before = scores.filter((s) => t(s) >= prior && t(s) < from), got = (rows: CallScore[]) => rows.flatMap((r) => (r.score === null ? [] : [r.score]));
  const nums = (xs: (number | undefined)[]) => avg(xs.filter((x): x is number => x !== undefined));
  const keyOf = (s: CallScore) => String(s.employeeId ?? s.employeeName);
  const people = [...new Set(inRange.map(keyOf))].map((k): PersonCalls => {
    const mine = inRange.filter((s) => keyOf(s) === k), scored = mine.filter((s) => s.score !== null), weak = skillsOf(scored).find((x) => x.of >= 3 && x.done / x.of < 0.7);
    return { employeeId: mine[0].employeeId, name: mine[0].employeeName, calls: mine.length, scored: scored.length, checked: mine.filter((s) => s.checked).length, score: avg(got(mine)), before: avg(got(before.filter((s) => keyOf(s) === k))), share: nums(mine.map((s) => s.share)), questions: nums(mine.map((s) => s.questions)), ...(weak ? { weakest: { label: weak.label, missed: Math.round(weak.of - weak.done), of: weak.of } } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(`${o.today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 5 + i); const month = d.toISOString().slice(0, 7), rows = scores.filter((s) => s.at.startsWith(month)); return { month, score: avg(got(rows)), calls: rows.length }; });
  // Each customer once, by their best call. Only calls old enough for them to have had time to buy.
  const best = new Map<number, CallScore>();
  for (const s of scores) if (s.contactId != null && s.score !== null && t(s) < end - BUY_WITHIN * DAY && t(s) >= end - 365 * DAY && (best.get(s.contactId)?.score ?? -1) < s.score) best.set(s.contactId, s);
  const outcome = (good: boolean): Outcome => {
    const rows = [...best.values()].filter((s) => (s.score! >= GOOD_CALL) === good), within = (iso: string | undefined, s: CallScore, days: number) => { const x = Date.parse(iso || ''); return x > t(s) && x <= t(s) + days * DAY; };
    const bought = rows.filter((s) => { const c = o.contacts.find((x) => x.id === s.contactId); return !!c && o.invoices.some((i) => i.status !== 'draft' && i.status !== 'void' && belongsTo(i, c) && within(i.createdAt, s, BUY_WITHIN)); }).length;
    const said = o.replies.flatMap((r) => { const s = rows.find((x) => x.contactId === r.contactId); return s && within(r.at, s, 60) && Number.isFinite(r.score) ? [r.score] : []; });
    return { customers: rows.length, bought, replies: said.length, happy: said.length ? Math.round((said.reduce((a, b) => a + b, 0) / said.length) * 10) / 10 : null };
  };
  return { people, skills: skillsOf(inRange), months, outcomes: { good: outcome(true), rest: outcome(false) } };
}
