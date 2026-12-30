// packages/storage/src/processes.ts
//
// How work flows: the steps from start to finish, who does each, and what
// happens at a choice. You write the steps and Biscuit draws them, so nobody
// drags boxes about, and it reads the same on a phone or out loud.
//
// It says what's wrong with one (a step that goes nowhere, one nothing leads to)
// and how long it takes, from what's been filled in. Where steps go back, that's
// the time without going round again.

import { newRecordId } from './contract/ids';
import { db, EmployeeProfile } from './db';
import { addDays } from './invoicing';
import { rank } from './progression';

export type StepKind = 'do' | 'choice' | 'end';
export interface Way { to: string; /** The answer that goes this way. */ when?: string }
export interface Step { id: string; kind: StepKind; text: string; /** A person, a department, or a customer. */ who: string; /** How long it takes. */ minutes?: number; /** How long it then sits before the next one. */ waitHours?: number; next: Way[] }
export interface Process {
  id: string;
  name: string;
  about?: string;
  ownerId?: number;
  ownerName?: string;
  /** The first is where it starts. */
  steps: Step[];
  /** Months between somebody checking it's still right. */
  everyMonths?: number;
  checkedOn?: string;
  checkedBy?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}
export const MAX_STEPS = 60, MAX_WAYS = 5;
const now = () => new Date().toISOString();
const clean = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const time = (v: unknown, most: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= most ? v : undefined);

export const mayWrite = (me: Pick<EmployeeProfile, 'id' | 'tier'>, p?: Pick<Process, 'ownerId'>) => rank(me.tier) >= 1 || (p?.ownerId != null && p.ownerId === me.id);

/** Only what belongs: every way goes somewhere that's there, and an end goes nowhere. */
export function cleanSteps(raw: Step[]): Step[] {
  const steps = raw.slice(0, MAX_STEPS), ids = new Set(steps.map((s) => s.id));
  return steps.map((s) => {
    const kind: StepKind = s.kind === 'choice' || s.kind === 'end' ? s.kind : 'do';
    const next = kind === 'end' ? [] : s.next.filter((w) => ids.has(w.to)).slice(0, kind === 'choice' ? MAX_WAYS : 1).map((w): Way => ({ to: w.to, ...(kind === 'choice' && clean(w.when, 40) ? { when: clean(w.when, 40) } : {}) }));
    return { id: s.id, kind, text: clean(s.text, 200), who: clean(s.who, 60), ...(time(s.minutes, 60_000) ? { minutes: s.minutes } : {}), ...(time(s.waitHours, 10_000) ? { waitHours: s.waitHours } : {}), next };
  });
}
export const newStep = (who = ''): Step => ({ id: newRecordId(), kind: 'do', text: '', who, next: [] });
export function newSteps(): Step[] { const end: Step = { ...newStep(), kind: 'end', text: 'Finished' }, first = { ...newStep(), next: [{ to: end.id }] }; return [first, end]; }
/** Puts a step in after another, joined up both sides. After a choice, it goes on the first way. */
export function addAfter(steps: Step[], id: string): { steps: Step[]; added: string } {
  const at = steps.findIndex((s) => s.id === id), was = steps[at];
  if (!was || was.kind === 'end' || steps.length >= MAX_STEPS) return { steps, added: '' };
  const s = { ...newStep(was.who), next: was.next[0] ? [{ to: was.next[0].to }] : [] };
  return { added: s.id, steps: [...steps.slice(0, at), { ...was, next: was.next.length ? was.next.map((w, i) => (i ? w : { ...w, to: s.id })) : [{ to: s.id }] }, s, ...steps.slice(at + 1)] };
}
/** Takes one out, and joins what led to it to what came after. */
export function removeStep(steps: Step[], id: string): Step[] {
  const s = steps.find((x) => x.id === id), on = s?.next.find((w) => w.to !== id)?.to;
  return steps.filter((x) => x.id !== id).map((x) => ({ ...x, next: x.next.flatMap((w) => (w.to !== id ? [w] : on && (on !== x.id || x.kind === 'choice') ? [{ ...w, to: on }] : [])) }));
}

/** Everything reachable from a step, itself included. */
function reach(steps: Step[], from: string): Set<string> {
  const by = new Map(steps.map((s) => [s.id, s])), seen = new Set<string>(), left = [from];
  while (left.length) { const id = left.pop()!; if (seen.has(id) || !by.has(id)) continue; seen.add(id); left.push(...by.get(id)!.next.map((w) => w.to)); }
  return seen;
}
export function processProblems(name: string, steps: Step[]): string[] {
  const out: string[] = [], say = (s: Step) => (s.text ? `“${s.text}”` : `Step ${steps.indexOf(s) + 1}`);
  if (!name.trim()) out.push('Give it a name.');
  if (steps.length < 2) return [...out, 'Add at least two steps.'];
  const got = reach(steps, steps[0].id), ends = steps.filter((s) => s.kind === 'end');
  if (!ends.length) out.push('Nothing finishes it. Make the last step an end.');
  for (const s of steps) {
    if (!s.text) out.push(`${say(s)} doesn’t say what happens.`);
    if (!s.who && s.kind !== 'end') out.push(`${say(s)} doesn’t say who does it.`);
    if (s.kind === 'do' && !s.next.length) out.push(`${say(s)} goes nowhere. Choose what’s next, or make it an end.`);
    if (s.kind === 'choice') {
      if (s.next.length < 2) out.push(`${say(s)} is a choice, so it needs at least two ways to go.`);
      else if (s.next.some((w) => !w.when)) out.push(`${say(s)} needs an answer for each way.`);
      else if (new Set(s.next.map((w) => w.when!.toLowerCase())).size !== s.next.length) out.push(`${say(s)} has the same answer twice.`);
    }
    if (!got.has(s.id)) out.push(`Nothing leads to ${say(s)}.`);
    else if (ends.length && !ends.some((e) => reach(steps, s.id).has(e.id)) && s.next.length) out.push(`${say(s)} never gets to an end.`);
  }
  return out;
}

/** Ways that go back to something that's already happened. */
export function goesBack(steps: Step[]): Set<string> {
  const by = new Map(steps.map((s) => [s.id, s])), state = new Map<string, 1 | 2>(), back = new Set<string>();
  const walk = (id: string) => { state.set(id, 1); by.get(id)!.next.forEach((w, i) => { if (!by.has(w.to)) return; if (state.get(w.to) === 1) back.add(`${id}:${i}`); else if (!state.has(w.to)) walk(w.to); }); state.set(id, 2); };
  for (const s of steps) if (!state.has(s.id)) walk(s.id);
  return back;
}

export interface Facts { /** Minutes, quickest and slowest way through. */ quickest: number; slowest: number; /** Of the slowest way, how much is waiting. */ waiting: number; /** Steps with no time on them. */ blank: number; /** Times it passes from one to another, on the way with most. */ handovers: number; /** Some steps go back, and none of that's counted. */ back: boolean }
type Through = { q: number; s: number; w: number; h: number };
export function processFacts(steps: Step[]): Facts {
  if (!steps.length) return { quickest: 0, slowest: 0, waiting: 0, blank: 0, handovers: 0, back: false };
  const by = new Map(steps.map((s) => [s.id, s])), back = goesBack(steps), done = new Map<string, Through | null>(), got = reach(steps, steps[0].id);
  // Nothing, for a way that only goes back: that isn't getting to the end.
  const walk = (id: string): Through | null => {
    const had = done.get(id);
    if (had !== undefined) return had;
    const x = by.get(id)!, own = x.kind === 'end' ? 0 : x.minutes ?? 0, wait = x.kind === 'end' ? 0 : (x.waitHours ?? 0) * 60;
    const on = x.next.flatMap((w, i) => { const r = back.has(`${id}:${i}`) || !by.has(w.to) ? null : walk(w.to); return r ? [{ ...r, who: by.get(w.to)! }] : []; }), long = [...on].sort((a, b) => b.s - a.s)[0];
    if (!on.length && x.next.length) { done.set(id, null); return null; }
    const r = { q: own + wait + (on.length ? Math.min(...on.map((o) => o.q)) : 0), s: own + wait + (long?.s ?? 0), w: wait + (long?.w ?? 0), h: Math.max(0, ...on.map((o) => o.h + (o.who.kind !== 'end' && o.who.who.toLowerCase() !== x.who.toLowerCase() ? 1 : 0))) };
    done.set(id, r);
    return r;
  };
  const r = walk(steps[0].id) ?? { q: 0, s: 0, w: 0, h: 0 };
  return { quickest: r.q, slowest: r.s, waiting: r.w, blank: steps.filter((s) => got.has(s.id) && s.kind !== 'end' && !s.minutes).length, handovers: r.h, back: [...back].some((k) => got.has(k.slice(0, k.lastIndexOf(':')))) };
}

// ---------------------------------------------------------------- the drawing

export const BOX = { w: 168, h: 76, gapX: 104, gapY: 42, left: 116, top: 14 };
export interface Drawn { w: number; h: number; lanes: { who: string; y: number; h: number }[]; boxes: { step: Step; n: number; x: number; y: number }[]; lines: { from: string; to: string; when?: string; back: boolean; points: [number, number][]; label: [number, number] }[] }
/** A row for each person or team, left to right in the order things happen. */
export function drawProcess(steps: Step[]): Drawn {
  const back = goesBack(steps), by = new Map(steps.map((s) => [s.id, s])), col = new Map(steps.map((s) => [s.id, 0]));
  // The furthest along any way in, so nothing's drawn before what leads to it.
  for (let turn = 0, moved = true; moved && turn <= steps.length; turn++) { moved = false; for (const s of steps) s.next.forEach((w, i) => { if (by.has(w.to) && !back.has(`${s.id}:${i}`) && col.get(w.to)! < col.get(s.id)! + 1) { col.set(w.to, col.get(s.id)! + 1); moved = true; } }); }
  // An end is in the row of whoever did the last thing.
  const whose = (s: Step): string => (s.who || (s.kind === 'end' ? steps.find((x) => x.next.some((w) => w.to === s.id))?.who : '') || ''), key = (s: Step) => whose(s).toLowerCase();
  const lanes: { key: string; who: string; rows: number; y: number }[] = [], place = new Map<string, number>(), taken = new Set<string>();
  const inOrder = steps.map((s, i) => ({ s, i })).sort((a, b) => col.get(a.s.id)! - col.get(b.s.id)! || a.i - b.i).map((x) => x.s);
  for (const s of inOrder) {
    let lane = lanes.find((l) => l.key === key(s));
    if (!lane) lanes.push((lane = { key: key(s), who: whose(s), rows: 0, y: 0 }));
    let row = 0;
    while (taken.has(`${lane.key}|${col.get(s.id)}|${row}`)) row++;
    taken.add(`${lane.key}|${col.get(s.id)}|${row}`); place.set(s.id, row); lane.rows = Math.max(lane.rows, row + 1);
  }
  let y = BOX.top;
  for (const l of lanes) { l.y = y; y += l.rows * (BOX.h + BOX.gapY) + 8; }
  const boxes = inOrder.map((step, i) => ({ step, n: i + 1, x: BOX.left + col.get(step.id)! * (BOX.w + BOX.gapX), y: lanes.find((l) => l.key === key(step))!.y + BOX.gapY / 2 + place.get(step.id)! * (BOX.h + BOX.gapY) })), at = new Map(boxes.map((b) => [b.step.id, b]));
  const lines = boxes.flatMap((b) => b.step.next.flatMap((w, i) => {
    const t = at.get(w.to);
    if (!t) return [];
    const isBack = back.has(`${b.step.id}:${i}`), many = b.step.next.length, sy = b.y + (BOX.h * (i + 1)) / (many + 1), sx = b.x + BOX.w, mid = sx + BOX.gapX - 26 + i * 6 - many * 3, ty = t.y + BOX.h / 2, far = col.get(w.to)! - col.get(b.step.id)! > 1;
    // Between the rows there are never any boxes, so longer lines go along there.
    const under = t.y + BOX.h + 15 + i * 2, over = t.y - 8 - i * 2, cx = t.x + BOX.w / 2 + i * 8;
    const points: [number, number][] = isBack ? [[sx, sy], [mid, sy], [mid, under], [cx, under], [cx, t.y + BOX.h]] : far ? [[sx, sy], [mid, sy], [mid, over], [t.x - 14, over], [t.x - 14, ty], [t.x, ty]] : [[sx, sy], [mid, sy], [mid, ty], [t.x, ty]];
    return [{ from: b.step.id, to: w.to, when: w.when, back: isBack, points, label: [sx + 5, sy - 4] as [number, number] }];
  }));
  return { w: BOX.left + (Math.max(0, ...col.values()) + 1) * (BOX.w + BOX.gapX), h: y, lanes: lanes.map((l) => ({ who: l.who || 'Nobody yet', y: l.y, h: l.rows * (BOX.h + BOX.gapY) })), boxes, lines };
}
/** Splits words over lines that fit a box. */
export function wrapWords(text: string, wide: number, lines: number): string[] {
  const out: string[] = [];
  for (const raw of text.split(' ')) for (let w = raw; w; ) { const last = out.at(-1), bit = w.slice(0, wide); if (last !== undefined && last.length + 1 + bit.length <= wide) out[out.length - 1] = `${last} ${bit}`; else out.push(bit); w = w.slice(wide); }
  if (out.length > lines) { out.length = lines; out[lines - 1] = `${out[lines - 1].slice(0, wide - 1)}…`; }
  return out;
}

// ---------------------------------------------------------------- keeping them

export type ProcessInput = Pick<Process, 'name' | 'about' | 'ownerId' | 'steps' | 'everyMonths'>;
/** One that isn't finished can be saved. `was` is when they opened it: somebody else's changes are never written over. */
export async function saveProcess(me: EmployeeProfile, p: ProcessInput, id?: string, was?: string): Promise<Process> {
  return db.transaction('rw', db.processes, db.employees, async () => {
    const old = id ? await db.processes.get(id) : undefined;
    if (id && !old) throw new Error('Somebody has deleted that since you opened it.');
    if (!mayWrite(me, old)) throw new Error('Only a team leader, or whoever looks after it, can change this.');
    if (old && was !== old.updatedAt) throw new Error(`${old.updatedBy} changed this since you opened it. Copy anything you need, then open it again.`);
    if (!p.name.trim()) throw new Error('Give it a name.');
    if (p.everyMonths !== undefined && !(Number.isInteger(p.everyMonths) && p.everyMonths >= 1 && p.everyMonths <= 60)) throw new Error('Say how many months between checks, from 1 to 60.');
    const owner = p.ownerId != null ? await db.employees.get(p.ownerId) : undefined, at = now();
    const row: Process = { ...(old ?? { id: newRecordId(), createdAt: at }), name: clean(p.name, 120), about: p.about?.trim().slice(0, 1000) || undefined, ownerId: owner?.id, ownerName: owner?.name, steps: cleanSteps(p.steps), everyMonths: p.everyMonths, updatedAt: old && old.updatedAt >= at ? new Date(Date.parse(old.updatedAt) + 1).toISOString() : at, updatedBy: me.name };
    await db.processes.put(row);
    return row;
  });
}
export async function deleteProcess(me: EmployeeProfile, id: string): Promise<void> {
  const p = await db.processes.get(id);
  if (p && !mayWrite(me, p)) throw new Error('Only a team leader, or whoever looks after it, can delete this.');
  await db.processes.delete(id);
}
export async function stillRight(me: EmployeeProfile, id: string, today: string): Promise<void> {
  await db.transaction('rw', db.processes, async () => {
    const p = await db.processes.get(id);
    if (!p) throw new Error('Somebody has deleted that.');
    if (!mayWrite(me, p)) throw new Error('Only a team leader, or whoever looks after it, can say that.');
    await db.processes.put({ ...p, checkedOn: today, checkedBy: me.name, updatedAt: now(), updatedBy: me.name });
  });
}
/** When somebody should next check it's still what happens. */
export function checkDue(p: Pick<Process, 'everyMonths' | 'checkedOn' | 'createdAt'>): string | null {
  if (!p.everyMonths) return null;
  const from = p.checkedOn ?? p.createdAt.slice(0, 10), d = new Date(`${from}T00:00:00Z`), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + p.everyMonths + 1);
  const last = addDays(d.toISOString().slice(0, 10), -1);
  return `${last.slice(0, 8)}${String(Math.min(day, Number(last.slice(8)))).padStart(2, '0')}`;
}
