// packages/storage/src/quickActions.ts
//
// Quick actions: text people use again and again, put in by typing / and a
// shortcut. The rules only: nothing here reads the database or the page, so the
// browser extension uses the same file.
//
// A blank is {{first name}}. It can also be a sum, {{quantity * price}}, have
// something to fall back on, {{first name | there}}, or choose what's said:
//   {{if deal value > 1000}} … {{else}} … {{end}}
//   {{stop if discount > 20: Ask a manager first}}
// It's read by the small parser below and never run as code, because a
// colleague's computer can send one through team sync.

import { locale } from './country';
import { home, homeUnit } from './homeCurrency';

export interface Money { money: number; currency: string }
export interface Day { day: string }
export interface Row { row: Record<string, Value>; first: Value }
export type Value = undefined | string | number | boolean | Money | Day | Row;
export type Values = Record<string, Value>;

export type QuestionType = 'text' | 'long' | 'number' | 'money' | 'date' | 'yesno' | 'choice' | 'list';
export const QUESTION_TYPES: [QuestionType, string][] = [['text', 'A few words'], ['long', 'A longer answer'], ['number', 'A number'], ['money', `An amount (${homeUnit()})`], ['date', 'A date'], ['yesno', 'Yes or no'], ['choice', 'One of these'], ['list', 'A row from a list']];
export interface Question {
  id: string;
  label: string;
  type: QuestionType;
  options?: string[];
  listId?: string;
  /** What it starts as. */
  start?: string;
  /** It can be left empty. */
  optional?: boolean;
  min?: number;
  max?: number;
}
export type Then = { id: string; kind: 'note'; text: string } | { id: string; kind: 'task'; text: string; days: number };
export interface Box { id: string; box: string; text: string }
export interface QuickAction {
  id: string;
  name: string;
  shortcut: string;
  folder: string;
  /** 'mine' stays on this computer. */
  scope: 'team' | 'mine';
  /** Who put it forward, until a manager agrees it. */
  suggestedBy?: string;
  subject?: string;
  text: string;
  questions: Question[];
  /** Other boxes on the same form to fill in, by their label. */
  boxes: Box[];
  then: Then[];
  /** Deleted, for one that came with Biscuit. */
  removed?: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface QuickList { id: string; name: string; columns: string[]; rows: { id: string; cells: string[] }[]; updatedAt: string }

export const MAX_TEXT = 10_000, MAX_QUESTIONS = 20, MAX_BOXES = 30, MAX_THEN = 5, MAX_COLUMNS = 12, MAX_ROWS = 1000;
const SHORTCUT = /^[a-z0-9][a-z0-9-]{0,29}$/;

/** "First name", "firstName" and "first_name" are all the same blank. */
export const nameKey = (s: string) => s.trim().replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'n$1');
const PLAIN = /^[a-z]+( [a-z0-9]+)*$/;
/** The blank for something, ready to go in a template. Words such as "and" mean something in one, so those names are joined up. */
export function blank(label: string): string {
  const s = label.trim().toLowerCase();
  return `{{${PLAIN.test(s) && !s.split(' ').some((w) => WORDS.has(w) || ['if', 'else', 'end', 'stop'].includes(w)) ? s : nameKey(label)}}}`;
}
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);

// ---------------------------------------------------------------- what's known

export type Kind = 'text' | 'number' | 'money' | 'date';
/** What Biscuit fills in by itself. */
export const FACTS: { group: string; needsCustomer: boolean; names: [string, Kind][] }[] = [
  { group: 'Customer', needsCustomer: true, names: [['first name', 'text'], ['full name', 'text'], ['company', 'text'], ['customer', 'text'], ['email', 'text'], ['phone', 'text'], ['address', 'text'], ['account number', 'text'], ['stage', 'text'], ['deal value', 'money'], ['account manager', 'text']] },
  { group: 'Their latest quote', needsCustomer: true, names: [['quote number', 'text'], ['quote total', 'money'], ['quote valid until', 'date'], ['quote sent', 'date']] },
  { group: 'Their oldest unpaid invoice', needsCustomer: true, names: [['invoice number', 'text'], ['invoice total', 'money'], ['invoice owed', 'money'], ['invoice due', 'date'], ['days overdue', 'number']] },
  { group: 'You', needsCustomer: false, names: [['my name', 'text'], ['my first name', 'text'], ['my business', 'text'], ['today', 'date']] },
];
export const FACT_KINDS: Record<string, Kind> = Object.fromEntries(FACTS.flatMap((g) => g.names.map(([n, k]) => [nameKey(n), k])));
const CUSTOMER_FACTS = new Set(FACTS.filter((g) => g.needsCustomer).flatMap((g) => g.names.map(([n]) => nameKey(n))));
export const factLabel = (key: string) => key.replace(/_/g, ' ');

// ---------------------------------------------------------------- expressions

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'name'; v: string } | { t: 'op'; v: string };
type Expr =
  | { k: 'lit'; v: Value } | { k: 'name'; v: string } | { k: 'get'; of: Expr; prop: string }
  | { k: 'call'; fn: string; args: Expr[] } | { k: 'un'; op: '-' | 'not'; a: Expr } | { k: 'bin'; op: string; a: Expr; b: Expr };

export class QuickError extends Error {}
const bad = (m: string): never => { throw new QuickError(m); };
const WORDS = new Set(['and', 'or', 'not', 'contains', 'yes', 'no']);

function tokens(src: string): Token[] {
  if (src.length > 500) bad('That’s too long to go inside one {{ }}.');
  const out: Token[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)(?![a-z_])|["“”]([^"“”]*)["“”]|([a-z_][a-z0-9_]*)|(<=|>=|!=|[-+*/()<>=,.%£]))/iy;
  let at = 0, joined = false;
  while (src.slice(at).trim()) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m) return bad(`I can’t read “${src.slice(at).trim().slice(0, 20)}” in {{${src.trim().slice(0, 60)}}}.`);
    at = re.lastIndex;
    if (m[1] !== undefined) {
      // "address line 2" is one name.
      const last = out.at(-1);
      if (joined && last?.t === 'name' && !m[1].includes('.')) { last.v += `_${m[1]}`; continue; }
      out.push({ t: 'num', v: Number(m[1]) }); joined = false;
    } else if (m[2] !== undefined) { out.push({ t: 'str', v: m[2] }); joined = false; }
    else if (m[3] !== undefined) {
      const w = nameKey(m[3]), last = out.at(-1);
      if (WORDS.has(w)) { out.push({ t: 'op', v: w }); joined = false; }
      else if (joined && last?.t === 'name') last.v += `_${w}`;
      else { out.push({ t: 'name', v: w }); joined = true; }
    } else if (m[4] !== '£') { out.push({ t: 'op', v: m[4] }); joined = false; }
  }
  return out;
}

const FUNCTIONS: Record<string, [number, number]> = { money: [1, 1], round: [1, 2], min: [1, 10], max: [1, 10], upper: [1, 1], lower: [1, 1], days: [2, 2] };

function parseExpr(src: string): Expr {
  const ts = tokens(src);
  let i = 0, depth = 0;
  const op = (...v: string[]) => { const t = ts[i]; if (t?.t === 'op' && v.includes(t.v)) { i++; return t.v; } return null; };
  const need = (v: string) => { if (!op(v)) bad(`There’s a “${v}” missing in {{${src.trim()}}}.`); };
  const left = (next: () => Expr, ...ops: string[]) => () => { let a = next(); for (let o = op(...ops); o; o = op(...ops)) a = { k: 'bin', op: o, a, b: next() }; return a; };
  const primary = (): Expr => {
    if (++depth > 60) bad('That has too many brackets.');
    const t = ts[i++];
    if (!t) return bad(src.trim() ? `Something is missing at the end of {{${src.trim()}}}.` : 'There’s an empty {{ }}. Put the name of something in it.');
    let e: Expr;
    if (t.t === 'num' || t.t === 'str') e = { k: 'lit', v: t.v };
    else if (t.t === 'op' && (t.v === 'yes' || t.v === 'no')) e = { k: 'lit', v: t.v === 'yes' };
    else if (t.t === 'op' && t.v === '(') { e = or(); need(')'); }
    else if (t.t === 'op' && t.v === '-') e = { k: 'un', op: '-', a: primary() };
    else if (t.t === 'name' && ts[i]?.t === 'op' && ts[i].v === '(') {
      i++;
      const args: Expr[] = [];
      if (!op(')')) { do args.push(or()); while (op(',')); need(')'); }
      const range = own(FUNCTIONS, t.v);
      if (!range) return bad(`There’s no “${t.v}(…)”. You can use ${Object.keys(FUNCTIONS).join(', ')}.`);
      if (args.length < range[0] || args.length > range[1]) bad(`${t.v}(…) needs ${range[0] === range[1] ? range[0] : `${range[0]} to ${range[1]}`} thing${range[1] === 1 ? '' : 's'} in the brackets.`);
      e = { k: 'call', fn: t.v, args };
    } else if (t.t === 'name') e = { k: 'name', v: t.v };
    else return bad(`“${t.v}” is in an odd place in {{${src.trim()}}}.`);
    while (op('.')) { const p = ts[i++]; if (p?.t !== 'name') return bad(`There’s a column name missing after the dot in {{${src.trim()}}}.`); e = { k: 'get', of: e, prop: p.v }; }
    depth--;
    return e;
  };
  const percent = (): Expr => { const e = primary(); return op('%') ? { k: 'bin', op: '/', a: e, b: { k: 'lit', v: 100 } } : e; };
  const times = left(percent, '*', '/'), plus = left(times, '+', '-');
  const compare = (): Expr => { const a = plus(), o = op('<=', '>=', '!=', '<', '>', '=', 'contains'); return o ? { k: 'bin', op: o, a, b: plus() } : a; };
  const not = (): Expr => (op('not') ? { k: 'un', op: 'not', a: not() } : compare());
  const and = left(not, 'and');
  function or(): Expr { return left(and, 'or')(); }
  const e = or();
  if (i < ts.length) bad(`“${ts[i].v}” is in an odd place in {{${src.trim()}}}.`);
  return e;
}

const isMoney = (v: Value): v is Money => typeof v === 'object' && 'money' in v;
const isDay = (v: Value): v is Day => typeof v === 'object' && 'day' in v;
const isRow = (v: Value): v is Row => typeof v === 'object' && 'row' in v;
const plain = (v: Value): Value => (isRow(v) ? v.first : v);
const empty = (v: Value) => v === undefined || v === '';
/** "£1,200.50" or "1200.5" as a number, or null. */
export function readNumber(s: string): number | null {
  const t = s.trim().replace(/^£\s*/, '').replace(/,(?=\d{3}(\D|$))/g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}
const num = (v: Value): number | null => (typeof v === 'number' ? v : isMoney(v) ? v.money : typeof v === 'string' ? readNumber(v) : null);
const cents = (n: number) => Math.round((n + (n < 0 ? -1e-9 : 1e-9)) * 100) / 100;
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const moveDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + Math.round(n) * 86_400_000).toISOString().slice(0, 10);
const truthy = (v: Value) => { const p = plain(v); return !empty(p) && p !== false && p !== 0 && !(isMoney(p) && p.money === 0); };

/** How a value is written. */
export function show(v: Value): string {
  const p = plain(v);
  if (p === undefined) return '';
  if (typeof p === 'string') return p;
  if (typeof p === 'boolean') return p ? 'Yes' : 'No';
  if (typeof p === 'number') return p.toLocaleString(locale(), { maximumFractionDigits: 2 });
  if (isDay(p)) return new Date(`${p.day}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (!isMoney(p)) return '';
  try { return cents(p.money).toLocaleString(locale(), { style: 'currency', currency: p.currency }); } catch { return `${p.currency} ${cents(p.money).toFixed(2)}`; }
}

type Look = (name: string) => Value;
function work(e: Expr, look: Look): Value {
  switch (e.k) {
    case 'lit': return e.v;
    case 'name': return look(e.v);
    case 'get': { const of = work(e.of, look); return of === undefined ? undefined : isRow(of) ? own(of.row, e.prop) : bad(`Only a row from a list has columns, so “.${factLabel(e.prop)}” doesn’t work there.`); }
    case 'un': { const a = work(e.a, look); if (e.op === 'not') return !truthy(a); const p = plain(a); if (empty(p)) return undefined; const n = num(p); return n === null ? bad(`“${show(p)}” isn’t a number.`) : isMoney(p) ? { ...p, money: -n } : -n; }
    case 'call': return call(e.fn, e.args.map((a) => plain(work(a, look))));
    case 'bin': {
      if (e.op === 'and') return truthy(work(e.a, look)) && truthy(work(e.b, look));
      if (e.op === 'or') return truthy(work(e.a, look)) || truthy(work(e.b, look));
      return sum(e.op, plain(work(e.a, look)), plain(work(e.b, look)));
    }
  }
}
function call(fn: string, a: Value[]): Value {
  if (a.some(empty)) return undefined;
  if (fn === 'upper' || fn === 'lower') return fn === 'upper' ? show(a[0]).toUpperCase() : show(a[0]).toLowerCase();
  if (fn === 'days') return isDay(a[0]) && isDay(a[1]) ? Math.round((Date.parse(a[1].day) - Date.parse(a[0].day)) / 86_400_000) : bad('days(…) needs two dates.');
  const ns = a.map((v) => num(v) ?? bad(`“${show(v)}” isn’t a number.`));
  if (fn === 'money') return isMoney(a[0]) ? a[0] : { money: ns[0], currency: home() };
  if (fn === 'round') { const p = 10 ** Math.max(0, Math.min(6, Math.round(ns[1] ?? 0))), n = Math.round((ns[0] + (ns[0] < 0 ? -1e-9 : 1e-9)) * p) / p; return isMoney(a[0]) ? { ...a[0], money: n } : n; }
  const best = fn === 'min' ? Math.min(...ns) : Math.max(...ns);
  return a[ns.indexOf(best)];
}
function sum(op: string, a: Value, b: Value): Value {
  if (['=', '!=', '<', '>', '<=', '>=', 'contains'].includes(op)) {
    if (op === 'contains') return !empty(a) && !empty(b) && show(a).toLowerCase().includes(show(b).toLowerCase());
    // Something that isn't known is neither more nor less than anything.
    if (empty(a) || empty(b)) return op === '=' ? empty(a) && empty(b) : op === '!=' ? empty(a) !== empty(b) : false;
    const [x, y] = isDay(a) && isDay(b) ? [a.day, b.day] : num(a) !== null && num(b) !== null ? [num(a)!, num(b)!] : [show(a).trim().toLowerCase(), show(b).trim().toLowerCase()];
    return op === '=' ? x === y : op === '!=' ? x !== y : op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
  }
  if (empty(a) || empty(b)) return undefined;
  if (isDay(a) && typeof b === 'number' && (op === '+' || op === '-')) return { day: moveDay(a.day, op === '+' ? b : -b) };
  const x = num(a), y = num(b);
  if (op === '+' && (x === null || y === null) && (typeof a === 'string' || typeof b === 'string')) return show(a) + show(b);
  if (x === null || y === null) return bad(`“${show(x === null ? a : b)}” isn’t a number, so it can’t go in a sum.`);
  if (op === '/' && y === 0) return bad('That sum divides by nothing.');
  if (isMoney(a) && isMoney(b) && a.currency !== b.currency) return bad(`${a.currency} and ${b.currency} can’t go in one sum.`);
  const n = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x / y;
  // Money over money is a share, not an amount.
  const cash = isMoney(a) && isMoney(b) ? (op === '/' ? null : a) : isMoney(a) ? a : isMoney(b) && op !== '/' ? b : null;
  return cash ? { money: n, currency: cash.currency } : n;
}

// ---------------------------------------------------------------- templates

type Node = { k: 'text'; v: string } | { k: 'show'; e: Expr; or?: string; src: string } | { k: 'if'; ways: { e: Expr | null; body: Node[] }[] } | { k: 'stop'; e: Expr; say: string };

/** Reads a template, or throws a QuickError that says what to put right. */
export function parse(text: string): Node[] {
  if (text.length > MAX_TEXT) bad(`That’s longer than ${MAX_TEXT.toLocaleString(locale())} characters.`);
  const parts = text.split(/(\{\{[^{}]*\}\})/);
  const isTag = (i: number) => i % 2 === 1;
  const block = (s: string) => /^\{\{\s*(if\b|else\b|end\b|stop\s+if\b)/i.test(s);
  // A line with only {{if …}} on it leaves no gap behind.
  const alone = parts.map((p, i) => isTag(i) && block(p) && (/\n[ \t]*$/.test(parts[i - 1]) || (i === 1 && !parts[0].trim())) && (/^[ \t]*\n/.test(parts[i + 1]) || (i === parts.length - 2 && !parts[i + 1].trim())));
  alone.forEach((yes, i) => { if (yes) { parts[i - 1] = parts[i - 1].replace(/[ \t]*$/, ''); parts[i + 1] = parts[i + 1].replace(/^[ \t]*\n?/, ''); } });
  const root: Node[] = [], open: { node: Extract<Node, { k: 'if' }>; body: Node[] }[] = [];
  const body = () => open.at(-1)?.body ?? root;
  parts.forEach((p, i) => {
    if (!isTag(i)) {
      if (/\{\{|\}\}/.test(p)) bad('A {{ or }} doesn’t have a partner.');
      if (p) body().push({ k: 'text', v: p });
      return;
    }
    const src = p.slice(2, -2).trim(), m = /^(if|else\s+if|else|end|stop\s+if)\b\s*([\s\S]*)$/i.exec(src), word = m?.[1].toLowerCase().replace(/\s+/, ' ');
    if (word === 'if') {
      if (open.length >= 10) bad('There are too many {{if}}s inside each other.');
      const node: Extract<Node, { k: 'if' }> = { k: 'if', ways: [] }, b: Node[] = [];
      node.ways.push({ e: parseExpr(m![2]), body: b });
      body().push(node); open.push({ node, body: b });
    } else if (word === 'else if' || word === 'else') {
      const o = open.at(-1);
      if (!o) return bad(`There’s an {{${word}}} with no {{if}} before it.`);
      if (o.node.ways.at(-1)!.e === null) bad('Nothing can come after {{else}} but {{end}}.');
      if (word === 'else' && m![2]) bad('{{else}} doesn’t take a condition. Use {{else if …}}.');
      o.body = []; o.node.ways.push({ e: word === 'else' ? null : parseExpr(m![2]), body: o.body });
    } else if (word === 'end') { if (!open.pop()) bad('There’s an {{end}} with no {{if}} before it.'); }
    else if (word === 'stop if') {
      const c = m![2].lastIndexOf(':');
      if (c < 0 || !m![2].slice(c + 1).trim()) bad('Say why after a colon: {{stop if discount > 20: Ask a manager first}}.');
      body().push({ k: 'stop', e: parseExpr(m![2].slice(0, c)), say: m![2].slice(c + 1).trim() });
    } else {
      const bar = src.indexOf('|');
      body().push({ k: 'show', e: parseExpr(bar < 0 ? src : src.slice(0, bar)), ...(bar < 0 ? {} : { or: src.slice(bar + 1).trim() }), src });
    }
  });
  if (open.length) bad('There’s an {{if}} with no {{end}}.');
  return root;
}

/** Every name a template uses, whichever way it goes. Columns are "zone.price". */
export function namesIn(text: string): Set<string> {
  const out = new Set<string>();
  const expr = (e: Expr): void => { if (e.k === 'name') out.add(e.v); else if (e.k === 'get') { expr(e.of); if (e.of.k === 'name') out.add(`${e.of.v}.${e.prop}`); } else if (e.k === 'call') e.args.forEach(expr); else if (e.k === 'un') expr(e.a); else if (e.k === 'bin') { expr(e.a); expr(e.b); } };
  const walk = (ns: Node[]): void => ns.forEach((n) => { if (n.k === 'show' || n.k === 'stop') expr(n.e); else if (n.k === 'if') n.ways.forEach((w) => { if (w.e) expr(w.e); walk(w.body); }); });
  walk(parse(text));
  return out;
}

export interface Filled { text: string; /** Blanks with nothing to go in them. */ missing: string[]; /** Reasons it can't be used. */ stops: string[] }
/** Fills a template in. A blank nobody knows shows as [first name], never as a guess. */
export function fill(text: string, values: Values): Filled {
  const missing = new Set<string>(), stops: string[] = [];
  const walk = (ns: Node[]): string => ns.map((n) => {
    if (n.k === 'text') return n.v;
    if (n.k === 'if') return walk(n.ways.find((w) => !w.e || truthy(work(w.e, (k) => own(values, k))))?.body ?? []);
    if (n.k === 'stop') { if (truthy(work(n.e, (k) => own(values, k)))) stops.push(n.say); return ''; }
    const gone: string[] = [];
    const v = work(n.e, (k) => { const x = own(values, k); if (empty(plain(x))) gone.push(k); return x; });
    if (!empty(plain(v))) return show(v);
    if (n.or !== undefined) return n.or;
    gone.forEach((g) => missing.add(g));
    return `[${gone.length ? gone.map(factLabel).join(', ') : n.src}]`;
  }).join('');
  return { text: walk(parse(text)), missing: [...missing], stops };
}

// ---------------------------------------------------------------- questions and lists

export const STOCK_LIST = 'stock';
/** What a list's cell is: an amount if it's written with a £, a number if it's all digits, otherwise words. */
function cell(s: string): Value {
  const t = String(s ?? '').trim(), n = readNumber(t);
  if (n === null || /^0\d/.test(t)) return t || undefined; // 01632… is a phone number
  return t.startsWith('£') || t.startsWith(homeUnit()) ? { money: n, currency: home() } : n;
}
export const rowValue = (l: QuickList, r: QuickList['rows'][number]): Row => ({ row: Object.fromEntries(l.columns.map((c, i) => [nameKey(c), cell(r.cells[i])])), first: String(r.cells[0] ?? '') });

/** An answer as typed, turned into something a template can use. Throws if it won't do. */
export function answer(q: Question, raw: string, lists: QuickList[]): Value {
  const s = raw.trim();
  if (q.type === 'yesno') return s === 'yes';
  if (!s) return q.optional ? undefined : bad(`${q.label}: this needs an answer.`);
  if (q.type === 'number' || q.type === 'money') {
    const n = readNumber(s) ?? bad(`${q.label}: that isn’t a number.`);
    if (q.min !== undefined && n < q.min) bad(`${q.label}: it can’t be less than ${q.min.toLocaleString(locale())}.`);
    if (q.max !== undefined && n > q.max) bad(`${q.label}: it can’t be more than ${q.max.toLocaleString(locale())}.`);
    return q.type === 'money' ? { money: n, currency: home() } : n;
  }
  if (q.type === 'date') return isDate(s) ? { day: s } : bad(`${q.label}: that isn’t a date.`);
  if (q.type === 'choice') return q.options?.includes(s) ? s : bad(`${q.label}: choose one of the answers.`);
  if (q.type === 'list') { const l = lists.find((x) => x.id === q.listId), r = l?.rows.find((x) => x.id === s); return l && r ? rowValue(l, r) : bad(`${q.label}: choose a row from the list.`); }
  return s;
}
/** Something Biscuit didn't know, typed in by hand. */
export function typedFact(key: string, raw: string): Value {
  const s = raw.trim(), kind = own(FACT_KINDS, key), n = readNumber(s);
  if (!s) return undefined;
  return kind === 'date' && isDate(s) ? { day: s } : kind === 'money' && n !== null ? { money: n, currency: home() } : kind === 'number' && n !== null ? n : s;
}
export const startAnswers = (a: QuickAction): Record<string, string> => Object.fromEntries(a.questions.map((q) => [q.id, q.start ?? (q.type === 'yesno' ? 'no' : '')]));

export interface Ready {
  text: string; subject: string; boxes: Box[]; then: Then[];
  missing: string[]; stops: string[];
  /** What's wrong with each answer, by question. */
  wrong: Record<string, string>;
  /** Something wrong with the action itself, such as a sum that can't be done. */
  error?: string;
}
/** Everything the action would do, worked out before any of it happens. */
export function prepare(a: QuickAction, facts: Values, answers: Record<string, string>, typed: Record<string, string>, lists: QuickList[]): Ready {
  const values: Values = { ...facts }, wrong: Record<string, string> = {};
  for (const [k, v] of Object.entries(typed)) if (empty(plain(own(facts, k)))) values[k] = typedFact(k, v);
  for (const q of a.questions) try { values[nameKey(q.label)] = answer(q, answers[q.id] ?? '', lists); } catch (e) { wrong[q.id] = (e as Error).message.slice(q.label.length + 2); }
  const asked = new Set(a.questions.map((q) => nameKey(q.label))), missing = new Set<string>(), stops = new Set<string>();
  let error: string | undefined;
  const one = (t: string) => { try { const f = fill(t, values); f.missing.forEach((m) => !asked.has(m) && missing.add(m)); f.stops.forEach((s) => stops.add(s)); return f.text; } catch (e) { error ??= (e as Error).message; return ''; } };
  return { text: one(a.text), subject: one(a.subject ?? '').replace(/\s+/g, ' ').trim(), boxes: a.boxes.map((b) => ({ ...b, text: one(b.text) })), then: a.then.map((t) => ({ ...t, text: one(t.text) })), missing: [...missing], stops: [...stops], wrong, ...(error ? { error } : {}) };
}

const allText = (a: Pick<QuickAction, 'text' | 'subject' | 'boxes' | 'then'>) => [a.text, a.subject ?? '', ...a.boxes.map((b) => b.text), ...a.then.map((t) => t.text)];
export function usedNames(a: Pick<QuickAction, 'text' | 'subject' | 'boxes' | 'then'>): Set<string> { return new Set(allText(a).flatMap((t) => { try { return [...namesIn(t)]; } catch { return []; } })); }
/** Whether it needs to know which customer it's for. */
export const needsCustomer = (a: QuickAction) => a.then.length > 0 || [...usedNames(a)].some((n) => CUSTOMER_FACTS.has(n) && !a.questions.some((q) => nameKey(q.label) === n));
/** Names it uses that nothing will fill in. */
export function unknownNames(a: QuickAction): string[] {
  const asked = new Set(a.questions.map((q) => nameKey(q.label)));
  return [...usedNames(a)].filter((n) => !n.includes('.') && !Object.hasOwn(FACT_KINDS, n) && !asked.has(n));
}

/** Why an action can't be saved, or null. `others` are the ones it would sit beside. */
export function actionProblem(a: QuickAction, lists: QuickList[], others: QuickAction[] = []): string | null {
  if (!a.name.trim()) return 'Give it a name.';
  if (!SHORTCUT.test(a.shortcut)) return 'The shortcut can have letters, numbers and dashes, and no spaces.';
  const clash = others.find((o) => o.id !== a.id && !o.removed && o.scope === a.scope && o.shortcut === a.shortcut);
  if (clash) return `/${a.shortcut} is already used by ${clash.name}.`;
  if (!a.text.trim() && !a.boxes.length) return 'Write what it should put in.';
  const seen = new Set<string>();
  for (const q of a.questions) {
    const k = nameKey(q.label);
    if (!k) return 'Every question needs a name.';
    if (WORDS.has(k) || ['if', 'else', 'end', 'stop'].includes(k) || Object.hasOwn(FUNCTIONS, k)) return `“${q.label}” can’t be the name of a question.`;
    if (Object.hasOwn(FACT_KINDS, k)) return `Biscuit CRM already fills in “${factLabel(k)}”, so call the question something else.`;
    if (seen.has(k)) return `Two questions are called ${q.label}.`;
    seen.add(k);
    if (q.type === 'choice' && !(q.options ?? []).length) return `Add some answers for ${q.label}.`;
    if (q.type === 'list' && !lists.some((l) => l.id === q.listId)) return `Choose a list for ${q.label}.`;
    if (q.min !== undefined && q.max !== undefined && q.min > q.max) return `${q.label}: the least is more than the most.`;
  }
  if (a.boxes.some((b) => !b.box.trim())) return 'Say which box each piece of text goes in.';
  if (a.then.some((t) => !t.text.trim())) return 'Say what the note or task should say.';
  for (const t of allText(a)) try { parse(t); } catch (e) { return (e as Error).message; }
  const [unknown] = unknownNames(a);
  if (unknown) return `Nothing fills in {{${factLabel(unknown)}}}. Add it as a question, or check the spelling.`;
  for (const n of usedNames(a)) {
    const [root, col] = n.split('.');
    if (!col) continue;
    const q = a.questions.find((x) => nameKey(x.label) === root), l = q?.type === 'list' && lists.find((x) => x.id === q.listId);
    if (!l) return `{{${factLabel(root)}.${factLabel(col)}}} needs a question called ${factLabel(root)} that picks from a list.`;
    if (!l.columns.some((c) => nameKey(c) === col)) return `${l.name} has no column called ${factLabel(col)}. It has ${l.columns.join(', ')}.`;
  }
  return null;
}

export function listProblem(l: QuickList, others: QuickList[] = []): string | null {
  if (!l.name.trim()) return 'Give the list a name.';
  if (others.some((o) => o.id !== l.id && o.name.trim().toLowerCase() === l.name.trim().toLowerCase())) return `There’s already a list called ${l.name.trim()}.`;
  const keys = l.columns.map(nameKey);
  if (!keys.length || keys.some((k) => !k)) return 'Every column needs a name.';
  if (new Set(keys).size !== keys.length) return 'Two columns have the same name.';
  if (l.columns.length > MAX_COLUMNS) return `A list can have up to ${MAX_COLUMNS} columns.`;
  if (l.rows.length > MAX_ROWS) return `A list can have up to ${MAX_ROWS.toLocaleString(locale())} rows.`;
  return null;
}

// ---------------------------------------------------------------- records from other computers

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const arr = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === 'object') : []);
const when = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '1970-01-01T00:00:00.000Z');
const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
/** An action from a colleague's computer, checked before anything uses it. */
export function cleanAction(x: any): QuickAction | null {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || typeof x.text !== 'string') return null;
  const shortcut = str(x.shortcut, 30).toLowerCase();
  if (!SHORTCUT.test(shortcut)) return null;
  const questions = arr(x.questions, MAX_QUESTIONS).flatMap((q): Question[] => (typeof q.id === 'string' && nameKey(str(q.label, 80)) && QUESTION_TYPES.some(([t]) => t === q.type)
    ? [{ id: q.id, label: str(q.label, 80), type: q.type, options: (Array.isArray(q.options) ? q.options : []).filter((o: unknown) => typeof o === 'string' && o).slice(0, 50).map((o: string) => o.slice(0, 200)), listId: str(q.listId, 80) || undefined, start: str(q.start, 2000) || undefined, optional: q.optional === true || undefined, min: amount(q.min), max: amount(q.max) }] : []));
  return {
    id: x.id, name: str(x.name, 120) || `/${shortcut}`, shortcut, folder: str(x.folder, 60), scope: x.scope === 'mine' ? 'mine' : 'team',
    suggestedBy: str(x.suggestedBy, 120) || undefined, subject: str(x.subject, 300) || undefined, text: x.text.slice(0, MAX_TEXT), questions,
    boxes: arr(x.boxes, MAX_BOXES).filter((b) => str(b.box, 120).trim()).map((b) => ({ id: str(b.id, 80), box: str(b.box, 120), text: str(b.text, 2000) })),
    then: arr(x.then, MAX_THEN).flatMap((t): Then[] => (t.kind === 'note' ? [{ id: str(t.id, 80), kind: 'note', text: str(t.text, 2000) }] : t.kind === 'task' ? [{ id: str(t.id, 80), kind: 'task', text: str(t.text, 300), days: Math.max(0, Math.min(365, Math.round(amount(t.days) ?? 1))) }] : [])),
    removed: x.removed === true || undefined, createdAt: when(x.createdAt), updatedAt: when(x.updatedAt),
  };
}
export function cleanList(x: any): QuickList | null {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || !Array.isArray(x.columns)) return null;
  const columns = x.columns.slice(0, MAX_COLUMNS).map((c: unknown) => str(c, 60));
  return { id: x.id, name: str(x.name, 120) || 'List', columns, rows: arr(x.rows, MAX_ROWS).filter((r) => typeof r.id === 'string' && Array.isArray(r.cells)).map((r) => ({ id: r.id, cells: columns.map((_: string, i: number) => str(r.cells[i], 2000)) })), updatedAt: when(x.updatedAt) };
}

// ---------------------------------------------------------------- finding one

/** What someone is typing after a /, if the / starts a word. A date or a web address doesn't count. */
export function shortcutBefore(text: string, caret: number): { from: number; word: string } | null {
  const m = /(?:^|\s)\/([a-z0-9][a-z0-9-]{0,29})?$/i.exec(text.slice(0, caret));
  return m ? { from: caret - (m[1]?.length ?? 0) - 1, word: (m[1] ?? '').toLowerCase() } : null;
}
/** Ones that can be used now, best match first. Your own beats the team's with the same shortcut. */
export function findActions(all: QuickAction[], word: string, max = 8): QuickAction[] {
  const w = word.toLowerCase(), use = all.filter((a) => !a.removed && !a.suggestedBy);
  const mine = new Set(use.filter((a) => a.scope === 'mine').map((a) => a.shortcut));
  const rank = (a: QuickAction) => (a.shortcut === w ? 0 : a.shortcut.startsWith(w) ? 1 : a.name.toLowerCase().split(/\s+/).some((x) => x.startsWith(w)) ? 2 : 9);
  return use.filter((a) => a.scope === 'mine' || !mine.has(a.shortcut)).filter((a) => rank(a) < 9).sort((a, b) => rank(a) - rank(b) || a.shortcut.localeCompare(b.shortcut)).slice(0, max);
}

// ---------------------------------------------------------------- ones that come with Biscuit

const starter = (shortcut: string, name: string, folder: string, subject: string, text: string, more: Partial<QuickAction> = {}): QuickAction => ({ id: `starter-${shortcut}`, name, shortcut, folder, scope: 'team', subject: subject || undefined, text, questions: [], boxes: [], then: [], createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z', ...more });
const bye = '\n\nKind regards,\n{{my name}}\n{{my business | }}';
export const STARTERS: QuickAction[] = [
  starter('followup', 'Follow up a quote', 'Sales', 'Your quote {{quote number}}', `Hello {{first name | there}},\n\nI’m following up on quote {{quote number}} for {{quote total}}.{{if quote valid until >= today}} It’s open until {{quote valid until}}.{{end}} Do you have any questions, or would you like to go ahead?${bye}`,
    { then: [{ id: 'n', kind: 'note', text: 'Followed up quote {{quote number}}.' }, { id: 't', kind: 'task', text: 'Call {{customer}} about quote {{quote number}}', days: 3 }] }),
  starter('thanks', 'Thank you for your order', 'Sales', 'Thank you for your order', `Hello {{first name | there}},\n\nThank you for your order. We’ll be in touch with a date as soon as we have one. If anything changes before then, just reply to this email.${bye}`),
  starter('intro', 'Introduce the business', 'Sales', 'Hello from {{my business}}', `Hello {{first name | there}},\n\nI’m {{my name}} from {{my business}}. {{reason for writing}}\n\nWould {{a good day}} suit you for a quick call?${bye}`,
    { questions: [{ id: 'q1', label: 'Reason for writing', type: 'long' }, { id: 'q2', label: 'A good day', type: 'text', start: 'later this week' }] }),
  starter('chase', 'Ask about an unpaid invoice', 'Money', 'Invoice {{invoice number}}', `Hello {{first name | there}},\n\n{{if days overdue > 0}}Invoice {{invoice number}} was due on {{invoice due}}, and {{invoice owed}} is still to pay.{{else}}Invoice {{invoice number}} for {{invoice owed}} is due on {{invoice due}}.{{end}}\n\nIf you’ve already paid, thank you, and please ignore this. If there’s a problem with it, let me know and we’ll sort it out.${bye}`,
    { then: [{ id: 'n', kind: 'note', text: 'Asked about invoice {{invoice number}}, {{invoice owed}} to pay.' }] }),
  starter('call', 'Note of a call', 'Notes', '', 'Spoke to {{who you spoke to}}. {{what was said}}{{if next step}}\nNext: {{next step}}{{end}}',
    { questions: [{ id: 'q1', label: 'Who you spoke to', type: 'text' }, { id: 'q2', label: 'What was said', type: 'long' }, { id: 'q3', label: 'Next step', type: 'text', optional: true }] }),
  starter('visit', 'Note of a visit', 'Notes', '', 'Visited on {{day of the visit}}. {{what you found}}{{if photos taken}}\nPhotos taken.{{end}}{{if quote needed}}\nThey’d like a quote.{{end}}',
    { questions: [{ id: 'q1', label: 'Day of the visit', type: 'date' }, { id: 'q2', label: 'What you found', type: 'long' }, { id: 'q3', label: 'Photos taken', type: 'yesno' }, { id: 'q4', label: 'Quote needed', type: 'yesno' }] }),
  starter('sorry', 'Apologise for a delay', 'Customer service', 'An update on your order', `Hello {{first name | there}},\n\nI’m sorry, your order is running late. {{what happened}}\n\nWe now expect it on {{new date}}.{{if goodwill}} To say sorry, we’d like to take {{goodwill}} off.{{end}} If that date doesn’t work for you, please let me know.${bye}`,
    { questions: [{ id: 'q1', label: 'What happened', type: 'long' }, { id: 'q2', label: 'New date', type: 'date' }, { id: 'q3', label: 'Goodwill', type: 'money', optional: true }] }),
];
/** The ones people have, with the ones that came with Biscuit until they're changed or deleted. */
export function withStarters(rows: unknown[]): QuickAction[] {
  const mine = rows.flatMap((r) => cleanAction(r) ?? []), ids = new Set(mine.map((a) => a.id));
  return [...mine, ...STARTERS.filter((s) => !ids.has(s.id))].filter((a) => !a.removed);
}
