// packages/storage/src/boardSums.ts
//
// Columns on a board that work something out, and what a column insists on.
// Sums are chosen from a list and kept as data: there's no formula to type and
// nothing here is run as code.
//
// Both are saved beside the board's ordinary columns, not among them. A version
// of Biscuit that doesn't know about them drops any column it doesn't recognise
// when somebody changes the board, but leaves the rest of the board alone.
//
// Answers are never saved. They're worked out when boards are loaded, so two
// computers can't disagree, and somebody who can't open a board gets no answer
// from it. A sum can use typed columns and totals from other boards, and a total
// can only use columns that need nothing but their own item. So nothing can go
// round in a circle.

import { locale } from './country';
import { validDate } from './leave';
import type { Field, FieldType, Ref, Value, WorkBoard, WorkItem } from './workBoards';
import { isDone, MAX_FIELDS } from './workBoards';

export type Op = 'add' | 'take' | 'times' | 'divide';
export type What = 'count' | 'total' | 'average' | 'lowest' | 'highest';
export const OP: Record<Op, string> = { add: 'plus', take: 'less', times: 'times', divide: 'divided by' };
export const WHAT: Record<What, string> = { count: 'How many there are', total: 'Total', average: 'Average', lowest: 'Lowest, or earliest', highest: 'Highest, or latest' };

export type Sum = { id: string; name: string; /** A date that's the deadline, if no typed one is. */ deadline?: boolean } & (
  | { kind: 'two'; op: Op; a: string; b: string }
  /** From the items on `board` whose `link` column points at this one. `open` leaves out finished ones. */
  | { kind: 'linked'; board: string; link: string; what: What; of?: string; open?: boolean }
  | { kind: 'plus'; a: string; n: number; unit: 'day' | 'month' }
  | { kind: 'days'; a: string; way: 'until' | 'since' });
export type SumKind = Sum['kind'];

/** What a column insists on, by the column's ID. */
export interface Check {
  must?: boolean;
  /** `must` only counts while another column has this choice. */
  when?: { field: string; is: string };
  min?: number;
  max?: number;
  /** No two items can have the same. */
  once?: boolean;
}
export type Checks = Record<string, Check>;

type Loaded = { board: WorkBoard; items: WorkItem[] };
type Values = WorkItem['values'];
const NUMBERS: FieldType[] = ['number', 'money', 'hours', 'percent'];
export const isNumber = (t: FieldType) => NUMBERS.includes(t);
/** The columns people fill in. */
export const typed = (b: Pick<WorkBoard, 'fields'>) => b.fields.filter((f) => !f.calc);

// ------------------------------------------------- checking what's been saved

const goodId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !(v in Object.prototype);
const has = (o: object, k: unknown) => typeof k === 'string' && Object.hasOwn(o, k);

function cleanSum(x: any): Sum | null {
  if (!x || typeof x !== 'object' || !goodId(x.id) || typeof x.kind !== 'string') return null;
  const at = { id: x.id, name: (typeof x.name === 'string' ? x.name : '').slice(0, 60) || 'Untitled', ...(x.deadline === true ? { deadline: true } : {}) };
  switch (x.kind) {
    case 'two': return has(OP, x.op) && goodId(x.a) && goodId(x.b) ? { ...at, kind: 'two', op: x.op, a: x.a, b: x.b } : null;
    case 'linked': return goodId(x.board) && goodId(x.link) && has(WHAT, x.what) && (x.what === 'count' || goodId(x.of)) ? { ...at, kind: 'linked', board: x.board, link: x.link, what: x.what, ...(x.what === 'count' ? {} : { of: x.of }), ...(x.open === true ? { open: true } : {}) } : null;
    case 'plus': return goodId(x.a) && Number.isInteger(x.n) && Math.abs(x.n) <= 3650 && (x.unit === 'day' || x.unit === 'month') ? { ...at, kind: 'plus', a: x.a, n: x.n, unit: x.unit } : null;
    case 'days': return goodId(x.a) && (x.way === 'until' || x.way === 'since') ? { ...at, kind: 'days', a: x.a, way: x.way } : null;
    // From a newer version. Kept as it is, so changing the board here doesn't lose it.
    default: return { ...x, ...at };
  }
}
export function cleanSums(raw: unknown, fields: Field[]): Sum[] {
  const seen = new Set(fields.map((f) => f.id)), out: Sum[] = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    const s = cleanSum(x);
    if (!s || seen.has(s.id) || out.length >= MAX_FIELDS) continue;
    seen.add(s.id); out.push(s);
  }
  return out;
}

export function cleanChecks(raw: any, fields: Field[]): Checks {
  const out: Checks = {}, src = raw && typeof raw === 'object' ? raw : {};
  for (const f of fields) {
    if (!Object.hasOwn(src, f.id) || !src[f.id] || typeof src[f.id] !== 'object') continue;
    const { must, when, min, max, once, ...later } = src[f.id], c: Check = { ...later };
    const w = when && fields.find((x) => x.id === when.field && x.id !== f.id && x.type === 'status')?.options?.some((o) => o.id === when.is) ? { field: when.field, is: when.is } : undefined;
    // If the choice it waited for has gone, it stops insisting. It doesn't start insisting always.
    if (must === true && (w || when === undefined)) { c.must = true; if (w) c.when = w; }
    if (isNumber(f.type)) { if (Number.isFinite(min)) c.min = min; if (Number.isFinite(max)) c.max = max; }
    if (once === true && f.type === 'text') c.once = true;
    if (Object.keys(c).length) out[f.id] = c;
  }
  return out;
}

// ---------------------------------------------------------------- what they are

/** What two kinds of number make, or null if it wouldn't mean anything. */
export function makes(op: Op, a: FieldType, b: FieldType): FieldType | null {
  if (!isNumber(a) || !isNumber(b)) return null;
  if (op === 'times') {
    if (a === 'percent' || b === 'percent') return a === b ? null : a === 'percent' ? b : a;
    if (a === 'number') return b;
    if (b === 'number') return a;
    return (a === 'money' && b === 'hours') || (a === 'hours' && b === 'money') ? 'money' : null;
  }
  if (a === 'percent' || b === 'percent') return null;
  if (op === 'divide') return a === b ? 'number' : b === 'number' ? a : a === 'money' && b === 'hours' ? 'money' : null;
  return a === b ? a : a === 'number' ? b : b === 'number' ? a : null;
}

type Kind = { type: FieldType } | { broken: string };
const GONE = 'A column it uses has gone.';
/** `alone`: it can only use what's typed on its own item, as something a total adds up. */
function kindOf(s: Sum, b: WorkBoard, boards: Loaded[], alone: boolean): Kind {
  const input = (id: string): Kind => {
    const f = b.fields.find((x) => x.id === id && !x.calc);
    if (f) return { type: f.type };
    const o = b.sums?.find((x) => x.id === id);
    if (!o) return { broken: GONE };
    return o.kind === 'linked' && !alone ? kindOf(o, b, boards, false) : { broken: 'It uses a column that’s worked out itself.' };
  };
  switch (s.kind) {
    case 'two': {
      const x = input(s.a), y = input(s.b);
      if ('broken' in x) return x;
      if ('broken' in y) return y;
      const type = makes(s.op, x.type, y.type);
      return type ? { type } : { broken: 'Those two columns can’t be put together that way.' };
    }
    case 'plus': case 'days': {
      const x = input(s.a);
      return 'broken' in x ? x : x.type !== 'date' ? { broken: 'It needs a date.' } : { type: s.kind === 'plus' ? 'date' : 'number' };
    }
    case 'linked': {
      if (alone) return { broken: 'It adds up something that’s added up already.' };
      const o = boards.find((x) => x.board.id === s.board)?.board;
      if (!o) return { broken: 'The board it uses has gone, or isn’t shared with you.' };
      if (!o.fields.some((f) => f.id === s.link && f.type === 'item' && f.boardId === b.id)) return { broken: 'The two boards aren’t linked any more.' };
      if (s.what === 'count') return { type: 'number' };
      const f = o.fields.find((x) => x.id === s.of && !x.calc), sum = o.sums?.find((x) => x.id === s.of), k: Kind = f ? { type: f.type } : sum ? kindOf(sum, o, boards, true) : { broken: GONE };
      if ('broken' in k) return k;
      const most = s.what === 'lowest' || s.what === 'highest';
      return isNumber(k.type) && !(k.type === 'percent' && s.what === 'total') ? k : k.type === 'date' && most ? k : { broken: 'That column can’t be added up that way.' };
    }
    default: return { broken: 'This was added by a newer version of Biscuit CRM.' };
  }
}

/** The sums as columns, after the typed ones. */
function columns(b: WorkBoard, boards: Loaded[]): Field[] {
  let deadline = b.fields.some((f) => f.deadline && !f.calc);
  return (b.sums ?? []).map((calc): Field => {
    const k = kindOf(calc, b, boards, false);
    if ('broken' in k) return { id: calc.id, name: calc.name, type: 'number', calc, broken: k.broken };
    const due = !!calc.deadline && k.type === 'date' && !deadline;
    deadline ||= due;
    return { id: calc.id, name: calc.name, type: k.type, calc, ...(due ? { deadline: true } : {}) };
  });
}

// ------------------------------------------------------------- working them out

const DAY = 86_400_000;
export function addTo(date: string, n: number, unit: 'day' | 'month'): string | undefined {
  const [y, m, d] = date.split('-').map(Number);
  // A month after 31 January is the last day of February.
  const t = unit === 'day' ? Date.UTC(y, m - 1, d + n) : Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()));
  const out = Number.isFinite(t) && Math.abs(t) < 8e15 ? new Date(t).toISOString().slice(0, 10) : '';
  return validDate(out) ? out : undefined;
}
/** Rounded, or nothing if it isn't a real number, as when it's divided by nought. */
const tidy = (n: number, type: FieldType) => {
  if (!Number.isFinite(n) || Math.abs(n) > 1e12) return undefined;
  const by = type === 'money' || type === 'hours' ? 100 : 1e6;
  return Math.round((n + Number.EPSILON * Math.sign(n)) * by) / by + 0;
};

/**
 * Every board with its sums as columns and their answers on each item. Give it all
 * the boards somebody can open and no others. What comes back is for showing: a
 * save starts from what's stored.
 */
export function workOut<T extends Loaded>(boards: T[], today: string): T[] {
  if (!boards.some((b) => b.board.sums?.length)) return boards;
  const plain = boards.map((b) => (b.board.fields.some((f) => f.calc) ? { ...b, board: { ...b.board, fields: typed(b.board) } } : b));
  const totals = new Map<Sum, Map<string, Value>>();

  /** One pass over the other board for each total, not one for each item. */
  const linked = (s: Extract<Sum, { kind: 'linked' }>): Map<string, Value> => {
    const done = totals.get(s);
    if (done) return done;
    const out = new Map<string, Value>(), from = plain.find((x) => x.board.id === s.board)!, count = new Map<string, number>(), got = new Map<string, Value[]>();
    totals.set(s, out);
    const sum = from.board.sums?.find((x) => x.id === s.of), type = sum && kindOf(sum, from.board, plain, true);
    for (const i of from.items) {
      const to = (i.values[s.link] as Ref | undefined)?.id;
      if (!to || (s.open && isDone(from.board, i))) continue;
      count.set(to, (count.get(to) ?? 0) + 1);
      if (s.what === 'count') continue;
      const v = sum ? (type && 'type' in type ? answer(sum, from.board, i, type.type) : undefined) : i.values[s.of!];
      if (typeof v === 'number' || typeof v === 'string') got.set(to, [...(got.get(to) ?? []), v]);
    }
    if (s.what === 'count') { for (const [id, n] of count) out.set(id, n); return out; }
    for (const [id, all] of got) {
      const ns = all as number[];
      out.set(id, s.what === 'total' ? ns.reduce((a, n) => a + n, 0) : s.what === 'average' ? ns.reduce((a, n) => a + n, 0) / ns.length : all.reduce((a, v) => ((v < a) === (s.what === 'lowest') ? v : a)));
    }
    // Something linked, and none of it filled in: that's not known, which isn't the same as nothing.
    for (const id of count.keys()) if (!out.has(id)) out.set(id, '');
    return out;
  };
  const answer = (s: Sum, b: WorkBoard, i: WorkItem, type: FieldType): Value | undefined => {
    const input = (id: string): Value | undefined => {
      const o = b.sums?.find((x) => x.id === id), k = o && kindOf(o, b, plain, false);
      return o ? (k && 'type' in k ? answer(o, b, i, k.type) : undefined) : i.values[id];
    };
    switch (s.kind) {
      case 'two': {
        let x = input(s.a), y = input(s.b);
        if (typeof x !== 'number' || typeof y !== 'number') return undefined;
        const percent = (id: string) => b.fields.find((f) => f.id === id)?.type === 'percent';
        if (percent(s.a)) x /= 100;
        if (percent(s.b)) y /= 100;
        return tidy(s.op === 'add' ? x + y : s.op === 'take' ? x - y : s.op === 'times' ? x * y : x / y, type);
      }
      case 'plus': { const d = input(s.a); return typeof d === 'string' && d ? addTo(d, s.n, s.unit) : undefined; }
      case 'days': { const d = input(s.a); return typeof d === 'string' && d ? Math.round((Date.parse(d) - Date.parse(today)) / DAY) * (s.way === 'until' ? 1 : -1) + 0 : undefined; }
      case 'linked': {
        const v = linked(s).get(i.id);
        if (v === undefined) return s.what === 'count' || s.what === 'total' ? 0 : undefined;
        return typeof v === 'number' ? tidy(v, type) : v || undefined;
      }
      default: return undefined;
    }
  };
  return plain.map((b) => {
    if (!b.board.sums?.length) return b;
    const cols = columns(b.board, plain), work = cols.filter((c) => !c.broken);
    const items = b.items.map((i) => {
      const values = { ...i.values };
      for (const c of work) { const v = answer(c.calc!, b.board, i, c.type); if (v === undefined) delete values[c.id]; else values[c.id] = v; }
      return { ...i, values };
    });
    return { ...b, board: { ...b.board, fields: [...b.board.fields, ...cols] }, items };
  }) as T[];
}

/** Whether a total of the column means anything: a total of averages doesn't. */
export const addsUp = (f: Field) => !f.calc || (!f.broken && ((f.calc.kind === 'two' && f.calc.op !== 'divide') || (f.calc.kind === 'linked' && (f.calc.what === 'total' || f.calc.what === 'count'))));

/** A number of days as people say it. */
export function sayDays(n: number, way: 'until' | 'since'): string {
  const d = `${Math.abs(n).toLocaleString(locale())} ${Math.abs(n) === 1 ? 'day' : 'days'}`;
  return !n ? 'Today' : n > 0 ? d : way === 'until' ? `${d} ago` : `In ${d}`;
}

/** What a sum does, in words. */
export function saySum(s: Sum, b: Pick<WorkBoard, 'fields' | 'sums'>, boards: Loaded[]): string {
  const name = (id: string, on: Pick<WorkBoard, 'fields' | 'sums'> = b) => on.fields.find((f) => f.id === id)?.name ?? on.sums?.find((x) => x.id === id)?.name ?? 'a column that’s gone';
  switch (s.kind) {
    case 'two': return `${name(s.a)} ${OP[s.op]} ${name(s.b)}`;
    case 'plus': return `${Math.abs(s.n)} ${s.unit}${Math.abs(s.n) === 1 ? '' : 's'} ${s.n < 0 ? 'before' : 'after'} ${name(s.a)}`;
    case 'days': return `Days ${s.way} ${name(s.a)}`;
    case 'linked': {
      const o = boards.find((x) => x.board.id === s.board)?.board;
      return !o ? 'From a board you can’t open' : `${s.what === 'count' ? 'How many' : `${{ total: 'Total', average: 'Average', lowest: 'Lowest', highest: 'Highest' }[s.what]} ${name(s.of!, o)}`} on ${o.name}${s.open ? ', not finished' : ''}`;
    }
    default: return 'Added by a newer version of Biscuit CRM';
  }
}

/** What stops a board's sums being saved. */
export function sumsProblem(b: WorkBoard, boards: Loaded[]): string | null {
  const sums = b.sums ?? [], names = [...typed(b), ...sums].map((x) => x.name.trim().toLowerCase());
  if (sums.some((s) => !s.name.trim())) return 'Give every column a name.';
  if (new Set(names).size < names.length) return 'Two columns have the same name.';
  if (names.length > MAX_FIELDS) return `A board holds up to ${MAX_FIELDS} columns.`;
  // The board as it's about to be, so a link to itself or a column that's just gone is judged properly.
  const all = [...boards.filter((x) => x.board.id !== b.id), { board: b, items: [] }];
  for (const s of sums) {
    const k = kindOf(s, b, all, false);
    // A total from a board this person can't open isn't theirs to put right, nor is anything that uses one.
    const theirs = (id: string) => { const o = sums.find((x) => x.id === id); return o?.kind === 'linked' && 'broken' in kindOf(o, b, all, false); };
    const away = s.kind === 'linked' || (s.kind === 'two' && (theirs(s.a) || theirs(s.b))) || ((s.kind === 'plus' || s.kind === 'days') && theirs(s.a));
    if ('broken' in k && !away && has({ two: 1, plus: 1, days: 1 }, s.kind)) return `${s.name}: ${k.broken}`;
    if (s.kind === 'plus' && !s.n) return `${s.name}: say how many days or months.`;
  }
  return null;
}

// ------------------------------------------------------- what a column insists on

const blank = (f: Field, v: Value | undefined) => v === undefined || v === '' || (f.type === 'tick' && v !== true);
const same = (v: Value | undefined) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const insists = (c: Check | undefined, values: Values) => !!c?.must && (!c.when || values[c.when.field] === c.when.is);
export interface Wrong { field: string; why: string; /** It's only empty, so asking for it would put it right. */ empty?: boolean }

const range = (f: Field, c: Check, v: Value | undefined, show: (f: Field, v: Value) => string): string | null =>
  typeof v !== 'number' ? null : c.min !== undefined && v < c.min ? `can’t be less than ${show(f, c.min)}.` : c.max !== undefined && v > c.max ? `can’t be more than ${show(f, c.max)}.` : null;

/**
 * What's wrong with an item. With `changed`, only what those columns could have
 * put wrong, so an old item that breaks a new rule can still be worked on.
 */
export function wrongWith(b: Pick<WorkBoard, 'fields' | 'checks'>, item: Pick<WorkItem, 'id' | 'values'>, others: WorkItem[], show: (f: Field, v: Value) => string, changed?: string[]): Wrong[] {
  const out: Wrong[] = [];
  for (const f of typed(b)) {
    const c = b.checks && Object.hasOwn(b.checks, f.id) ? b.checks[f.id] : undefined, v = item.values[f.id], mine = !changed || changed.includes(f.id);
    if (!c) continue;
    if ((mine || (c.when && changed!.includes(c.when.field))) && insists(c, item.values) && blank(f, v)) out.push({ field: f.id, why: f.type === 'tick' ? 'has to be ticked.' : 'has to be filled in.', empty: true });
    if (!mine) continue;
    const bad = range(f, c, v, show);
    if (bad) out.push({ field: f.id, why: bad });
    const twin = c.once && same(v) ? others.find((x) => x.id !== item.id && same(x.values[f.id]) === same(v)) : undefined;
    if (twin) out.push({ field: f.id, why: `“${v}” is already on ${twin.name}.` });
  }
  return out;
}

/** Items that break a rule, with why. Goes through them once, however many there are. */
export function allWrong(b: Pick<WorkBoard, 'fields' | 'checks'>, items: WorkItem[], show: (f: Field, v: Value) => string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!b.checks || !Object.keys(b.checks).length) return out;
  const say = (id: string, why: string) => out.set(id, [...(out.get(id) ?? []), why]), name = (id: string) => b.fields.find((f) => f.id === id)!.name;
  for (const i of items) for (const w of wrongWith(b, i, [], show)) say(i.id, `${name(w.field)} ${w.why}`);
  for (const f of typed(b)) if (Object.hasOwn(b.checks, f.id) && b.checks[f.id].once) {
    const seen = new Map<string, WorkItem[]>();
    for (const i of items) { const k = same(i.values[f.id]); if (k) seen.set(k, [...(seen.get(k) ?? []), i]); }
    for (const l of seen.values()) if (l.length > 1) for (const i of l) say(i.id, `${f.name} is the same as ${l.find((x) => x !== i)!.name}.`);
  }
  return out;
}

/** Needs more filling in first. `again` does the same thing with the answers. */
export class NeedsMore extends Error {
  constructor(public board: WorkBoard, public item: string, public fields: string[], public again: (more: Record<string, unknown>) => Promise<unknown>) {
    super(`${fields.map((id) => board.fields.find((f) => f.id === id)?.name).join(' and ')} ${fields.length === 1 ? 'has' : 'have'} to be filled in first.`);
  }
}
