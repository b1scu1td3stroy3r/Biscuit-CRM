// packages/storage/src/workedOut.ts
//
// Fields that work themselves out: a formula over the business's own fields
// (ownFields.ts) and a few of Biscuit's. The formulas are saved with the
// business set-up. The answers never are: they're worked out when they're shown,
// so they can't go stale, can't be typed over, and a formula that uses something
// hidden from someone gives them no answer rather than giving it away.
//
// A formula is read by the small parser below and never run as code. Fields are
// kept by their ID, so renaming one doesn't break anything. Rules only.

import { OWN_ON, OwnField, OwnOn, OwnValue, ownValue } from './ownFields';
import { homeUnit } from './homeCurrency';

export type WorkedType = 'money' | 'number' | 'date' | 'tick' | 'text';
export interface WorkedOut { id: string; on: OwnOn; label: string; type: WorkedType; /** With fields as {their ID}. */ sum: string }
export const WORKED_TYPE: Record<WorkedType, string> = { money: `Money (${homeUnit()})`, number: 'Number', date: 'Date', tick: 'Yes or no', text: 'Words' };
export const MAX_WORKED = 20, MAX_SUM = 500;
/** Never the same as one of the business's own fields, which start with o. */
export const WORKED_ID = /^w[a-z0-9]{10,20}$/;
export const newWorkedId = () => `w${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;

type Kind = 'number' | 'date' | 'tick' | 'text';
type Rec = Record<string, any>;
interface Fact { id: string; label: string; kind: Kind; of: (r: Rec) => unknown }
const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const dayPart = (v: unknown) => { const d = typeof v === 'string' ? v.slice(0, 10) : ''; return realDay(d) ? d : undefined; };
/** What Biscuit already keeps, for formulas to use. */
const FACTS: Record<OwnOn, Fact[]> = {
  customer: [{ id: 'dealValue', label: 'Deal value', kind: 'number', of: (r) => amount(r.dealValue) }, { id: 'added', label: 'Date added', kind: 'date', of: (r) => dayPart(r.createdAt) }],
  job: [{ id: 'jobDate', label: 'Job date', kind: 'date', of: (r) => dayPart(r.date) }, { id: 'jobPrice', label: 'Fixed price', kind: 'number', of: (r) => (r.pricing === 'fixed' ? amount(r.fixedPrice) : undefined) }, { id: 'planned', label: 'Hours planned', kind: 'number', of: (r) => { const m = amount(r.plannedMinutes); return m === undefined ? m : m / 60; } }, { id: 'took', label: 'Hours taken', kind: 'number', of: (r) => { const m = amount(r.minutes); return m === undefined ? m : m / 60; } }],
  // The cost comes off the record for anyone who can't see it (costs.ts), so for them it's empty.
  stock: [{ id: 'price', label: 'Selling price', kind: 'number', of: (r) => amount(r.unitPrice) }, { id: 'cost', label: 'Cost price', kind: 'number', of: (r) => amount(r.unitCost) }, { id: 'onHand', label: 'On hand', kind: 'number', of: (r) => amount(r.onHand) }, { id: 'reserved', label: 'Reserved', kind: 'number', of: (r) => amount(r.reserved) }],
  supplier: [],
};

/** Everything a formula can use: the fields that aren't locked, and the other formulas. */
export interface Book { own: OwnField[]; worked: WorkedOut[] }

const isDay = /^\d{4}-\d{2}-\d{2}$/;
function realDay(v: string): boolean { const t = isDay.test(v) ? Date.parse(v) : NaN; return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v; }
const line = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').slice(0, max);

/** From a backup or a colleague's computer, so it can hold anything. */
export function cleanWorked(raw: unknown): WorkedOut[] {
  const out: WorkedOut[] = [], seen = new Set<string>();
  for (const w of Array.isArray(raw) ? raw : []) {
    if (!w || typeof w !== 'object' || !WORKED_ID.test(String(w.id)) || seen.has(w.id) || typeof w.on !== 'string' || !Object.hasOwn(OWN_ON, w.on) || typeof w.type !== 'string' || !Object.hasOwn(WORKED_TYPE, w.type)) continue;
    if (out.filter((x) => x.on === w.on).length >= MAX_WORKED) continue;
    seen.add(w.id);
    out.push({ id: w.id, on: w.on, label: line(w.label, 80), type: w.type, sum: (typeof w.sum === 'string' ? w.sum : '').slice(0, 2000) });
  }
  return out;
}

// ------------------------------------------------- names on screen, IDs saved

export interface Usable { id: string; label: string; kind: Kind }
const KIND: Record<OwnField['type'], Kind> = { text: 'text', notes: 'text', link: 'text', choice: 'text', number: 'number', money: 'number', date: 'date', tick: 'tick' };
const kindOf = (t: WorkedType): Kind => (t === 'money' ? 'number' : t);
const bare = (s: string) => s.replace(/[[\]{}"“”]/g, '').replace(/\s+/g, ' ').trim();
/** What a formula here can use, by the name it goes by. */
export function usable(on: OwnOn, book: Book, not?: string): Usable[] {
  const mine: Usable[] = [...book.own.filter((f) => f.on === on && !f.off).map((f) => ({ id: f.id, label: bare(f.label), kind: KIND[f.type] })), ...book.worked.filter((w) => w.on === on && w.id !== not).map((w) => ({ id: w.id, label: bare(w.label), kind: kindOf(w.type) }))].filter((x) => x.label);
  const taken = new Set(mine.map((x) => x.label.toLowerCase()));
  return [...mine, ...FACTS[on].map((f) => ({ id: f.id, label: taken.has(f.label.toLowerCase()) ? `Biscuit CRM’s ${f.label.toLowerCase()}` : f.label, kind: f.kind }))];
}
const NAMES = /["“”][^"“”]*["“”]|\[([^[\]]*)\]/g, IDS = /["“”][^"“”]*["“”]|\{([A-Za-z0-9]+)\}/g;
/** What someone typed, with [names] swapped for IDs. A name that isn't one is left as it is. */
export function toSaved(text: string, on: OwnOn, book: Book): string {
  const by = new Map(usable(on, book).map((x) => [x.label.toLowerCase(), x.id]));
  return text.replace(NAMES, (all, name) => { const id = name === undefined ? undefined : by.get(bare(name).toLowerCase()); return id ? `{${id}}` : all; });
}
export function toTyped(sum: string, on: OwnOn, book: Book): string {
  const by = new Map(usable(on, book).map((x) => [x.id, x.label]));
  for (const f of book.own) if (!by.has(f.id)) by.set(f.id, bare(f.label));
  return sum.replace(IDS, (all, id) => (id !== undefined && by.has(id) ? `[${by.get(id)}]` : all));
}

// ------------------------------------------------------------- reading one

type Node =
  | { t: 'value'; kind: Kind; v: OwnValue } | { t: 'nothing' } | { t: 'today' } | { t: 'ref'; id: string }
  | { t: 'minus' | 'not'; a: Node } | { t: 'op'; op: string; a: Node; b: Node } | { t: 'call'; f: string; args: Node[] };

/** Said to whoever wrote the formula. */
class Wrong extends Error {}
const FUNCTIONS: Record<string, [min: number, max: number]> = { if: [3, 3], ifempty: [2, 2], round: [1, 2], roundup: [1, 2], rounddown: [1, 2], min: [2, 10], max: [2, 10], addmonths: [2, 2] };
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|["“”]([^"“”]*)["“”]|\{([A-Za-z0-9]+)\}|([A-Za-z]+)|(<=|>=|<>|!=|[-+*/×÷−()=<>,%&£]))/y;
type Token = { k: 'number' | 'text' | 'ref' | 'word' | 'sign'; v: string };

function tokens(sum: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  const s = sum.trimEnd();
  while (at < s.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(s);
    if (!m) {
      const rest = s.slice(at).trim(), name = /^\[([^\]]*)\]?/.exec(rest);
      if (name) throw new Wrong(name[0].endsWith(']') ? `There’s no field here called ${name[1].trim() || 'that'}. Pick one from the list.` : 'A name is missing its closing ].');
      throw new Wrong(/^["“”]/.test(rest) ? 'Some words are missing their closing quote mark.' : `Biscuit CRM can’t read “${rest.slice(0, 12)}”.`);
    }
    at = TOKEN.lastIndex;
    out.push(m[1] !== undefined ? { k: 'number', v: m[1] } : m[2] !== undefined ? { k: 'text', v: m[2] } : m[3] ? { k: 'ref', v: m[3] } : m[4] ? { k: 'word', v: m[4].toLowerCase() } : { k: 'sign', v: ({ '×': '*', '÷': '/', '−': '-', '!=': '<>' } as Record<string, string>)[m[5]] ?? m[5] });
  }
  return out;
}

function parse(sum: string): Node {
  if (!sum.trim()) throw new Wrong('Write a formula.');
  if (sum.length > 2000) throw new Wrong('That’s too long. Split it into two fields.');
  const list = tokens(sum);
  let i = 0, deep = 0;
  const is = (v: string) => list[i] && list[i].k !== 'text' && list[i].k !== 'ref' && list[i].v === v;
  const take = (...v: string[]) => (v.some(is) ? list[i++].v : null);
  const need = (v: string) => { if (!take(v)) throw new Wrong(v === ')' ? 'A bracket isn’t closed.' : `Put a ${v === ',' ? 'comma' : v} ${list[i] ? `before “${list[i].v}”` : 'at the end'}.`); };
  const any = (): Node => {
    if (++deep > 40) throw new Wrong('That has too many brackets inside each other. Split it into two fields.');
    let a = both();
    while (take('or')) a = { t: 'op', op: 'or', a, b: both() };
    deep--;
    return a;
  };
  const both = (): Node => { let a = not(); while (take('and')) a = { t: 'op', op: 'and', a, b: not() }; return a; };
  const not = (): Node => { let n = 0; while (take('not')) n++; const a = compare(); return n % 2 ? { t: 'not', a } : a; };
  const compare = (): Node => {
    const a = add(), op = take('=', '<>', '<=', '>=', '<', '>');
    if (!op) return a;
    const b = add();
    if (['=', '<>', '<=', '>=', '<', '>'].some(is)) throw new Wrong('Compare two things at a time, and join them with and.');
    return { t: 'op', op, a, b };
  };
  const add = (): Node => { let a = times(), op; while ((op = take('+', '-'))) a = { t: 'op', op, a, b: times() }; return a; };
  const times = (): Node => { let a = one(), op; while ((op = take('*', '/'))) a = { t: 'op', op, a, b: one() }; return a; };
  const one = (): Node => {
    let n = 0;
    while (take('-')) n++;
    let a = thing();
    while (take('%')) a = { t: 'op', op: '/', a, b: { t: 'value', kind: 'number', v: 100 } };
    return n % 2 ? { t: 'minus', a } : a;
  };
  const thing = (): Node => {
    take('£');
    const x = list[i++];
    if (!x) throw new Wrong('Something’s missing at the end.');
    if (x.k === 'number') return { t: 'value', kind: 'number', v: Number(x.v) };
    if (x.k === 'text') return { t: 'value', kind: 'text', v: x.v.trim() };
    if (x.k === 'ref') return { t: 'ref', id: x.v };
    if (x.v === '(') { const a = any(); need(')'); return a; }
    if (x.k === 'word') {
      if (x.v === 'today') return { t: 'today' };
      if (x.v === 'nothing') return { t: 'nothing' };
      if (x.v === 'yes' || x.v === 'no') return { t: 'value', kind: 'tick', v: x.v === 'yes' };
      if (!Object.hasOwn(FUNCTIONS, x.v)) throw new Wrong(`Biscuit CRM doesn’t know “${x.v}”. Put a field’s name in [square brackets], and words in "quote marks".`);
      if (!take('(')) throw new Wrong(`Put brackets after ${x.v}.`);
      const args = [any()], [min, max] = FUNCTIONS[x.v];
      while (take(',')) args.push(any());
      need(')');
      if (args.length < min || args.length > max) throw new Wrong(`${x.v} needs ${min === max ? min : `${min} to ${max}`} things in its brackets, with commas between them.`);
      return { t: 'call', f: x.v, args };
    }
    throw new Wrong(`Something’s missing before “${x.v}”.`);
  };
  const all = any();
  if (list[i]) throw new Wrong(is(')') ? 'There’s a closing bracket too many.' : `Something’s missing before “${list[i].k === 'ref' ? 'the next field' : list[i].v}”, such as + or a comma.`);
  return all;
}

/** Reading is the slow part, and the same few formulas are used on every record. */
const read = new Map<string, Node | Wrong>();
function tree(sum: string): Node {
  let n = read.get(sum);
  if (!n) {
    try { n = parse(sum); } catch (e) { if (!(e instanceof Wrong)) throw e; n = e; }
    if (read.size > 500) read.clear();
    read.set(sum, n);
  }
  if (n instanceof Wrong) throw n;
  return n;
}

// ------------------------------------------------------------- checking one

const KIND_SAYS: Record<Kind, string> = { number: 'a number', date: 'a date', tick: 'yes or no', text: 'words' };
type Found = Kind | 'nothing';
const agree = (a: Found, b: Found, what: string): Found => { if (a === 'nothing') return b; if (b === 'nothing' || a === b) return a; throw new Wrong(`${what} ${KIND_SAYS[a]} and ${KIND_SAYS[b]}. They need to be the same kind.`); };

function check(n: Node, on: OwnOn, book: Book): Found {
  const go = (x: Node) => check(x, on, book);
  const want = (x: Node, k: Kind, what: string) => { const f = go(x); if (f !== k) throw new Wrong(f === 'nothing' ? `${what} can’t use nothing.` : `${what} needs ${KIND_SAYS[k]}, not ${KIND_SAYS[f]}.`); };
  switch (n.t) {
    case 'value': return n.kind;
    case 'nothing': return 'nothing';
    case 'today': return 'date';
    case 'ref': { const u = usable(on, book).find((x) => x.id === n.id); if (!u) throw new Wrong('It uses a field that’s been taken away or locked.'); return u.kind; }
    case 'minus': want(n.a, 'number', 'A minus sign'); return 'number';
    case 'not': want(n.a, 'tick', 'not'); return 'tick';
    case 'op': {
      if (n.op === 'and' || n.op === 'or') { want(n.a, 'tick', n.op); want(n.b, 'tick', n.op); return 'tick'; }
      const a = go(n.a), b = go(n.b);
      if (a === 'nothing' || b === 'nothing') throw new Wrong('To see if something’s empty, use ifempty.');
      if (['=', '<>', '<', '>', '<=', '>='].includes(n.op)) {
        agree(a, b, 'It compares');
        if (n.op !== '=' && n.op !== '<>' && a !== 'number' && a !== 'date') throw new Wrong(`${KIND_SAYS[a][0].toUpperCase()}${KIND_SAYS[a].slice(1)} can only be compared with = or <>.`);
        // Catches a choice that's been renamed since, or spelt differently.
        for (const [x, y] of [[n.a, n.b], [n.b, n.a]]) if (x.t === 'ref' && y.t === 'value') {
          const f = book.own.find((o) => o.id === x.id);
          if (f?.type === 'choice' && !f.options?.some((o) => o.label.trim().toLowerCase() === String(y.v).toLowerCase())) throw new Wrong(`“${y.v}” isn’t one of the choices for ${f.label.trim()}.`);
        }
        return 'tick';
      }
      if (n.op === '-' && a === 'date' && b === 'date') return 'number';
      if ((n.op === '+' || n.op === '-') && a === 'date' && b === 'number') return 'date';
      if (n.op === '+' && a === 'number' && b === 'date') return 'date';
      if (a !== 'number' || b !== 'number') throw new Wrong(`It can’t ${({ '+': 'add', '-': 'take away', '*': 'multiply', '/': 'divide' } as Record<string, string>)[n.op]} ${KIND_SAYS[a !== 'number' ? a : b]}.`);
      return 'number';
    }
    case 'call': {
      const [a, b, c] = n.args;
      if (n.f === 'if') { want(a, 'tick', 'The first part of if'); return agree(go(b), go(c), 'if could give'); }
      if (n.f === 'ifempty') return agree(go(a), go(b), 'ifempty could give');
      if (n.f === 'addmonths') { want(a, 'date', 'The first part of addmonths'); want(b, 'number', 'The second part of addmonths'); return 'date'; }
      for (const x of n.args) want(x, 'number', n.f);
      return 'number';
    }
  }
}
const refs = (n: Node): string[] => (n.t === 'ref' ? [n.id] : n.t === 'op' ? [...refs(n.a), ...refs(n.b)] : n.t === 'minus' || n.t === 'not' ? refs(n.a) : n.t === 'call' ? n.args.flatMap(refs) : []);
/** The formulas it depends on, through other ones too. */
function leansOn(w: WorkedOut, book: Book): Set<string> {
  const seen = new Set<string>(), todo = [w];
  while (todo.length) { let ids: string[] = []; try { ids = refs(tree(todo.pop()!.sum)); } catch { /* said elsewhere */ } for (const id of ids) { const x = book.worked.find((y) => y.id === id); if (x && !seen.has(id)) { seen.add(id); todo.push(x); } } }
  return seen;
}

/** What's wrong with a formula, in words for whoever's writing it. Null if nothing is. */
export function sumProblem(w: WorkedOut, book: Book): string | null {
  try {
    if (toTyped(w.sum, w.on, book).length > MAX_SUM) return `Keep it to ${MAX_SUM} characters, or split it into two fields.`;
    const gives = check(tree(w.sum), w.on, book);
    if (leansOn(w, book).has(w.id)) return 'It goes round in a circle: it uses a field that uses this one.';
    if (gives === 'nothing') return 'It never gives an answer.';
    if (gives !== kindOf(w.type)) return `This gives ${KIND_SAYS[gives]}, so change what it’s shown as.`;
    return null;
  } catch (e) { if (e instanceof Wrong) return e.message; throw e; }
}
export function workedProblem(worked: WorkedOut[], own: OwnField[] = []): string | null {
  for (const w of worked) {
    const at = `Fields that work themselves out, ${OWN_ON[w.on].toLowerCase()}: `, name = w.label.trim().toLowerCase();
    if (!name) return `${at}give each one a name.`;
    if (worked.some((x) => x !== w && x.on === w.on && x.label.trim().toLowerCase() === name) || own.some((f) => f.on === w.on && !f.off && f.label.trim().toLowerCase() === name)) return `${at}two fields are called ${w.label.trim()}.`;
    const wrong = sumProblem(w, { own, worked });
    if (wrong) return `${at}${w.label.trim()}. ${wrong}`;
  }
  return null;
}

// ----------------------------------------------------------- working it out

/** Why there's no answer yet. */
class Empty extends Error {}
const tidy = (n: number, places: number, how: (x: number) => number) => { const p = 10 ** places, x = Math.abs(n) * p; return (Math.sign(n) * how(x)) / p || 0; };
const near = 1e-9;
/** A half goes up, away from nought, so 2.345 is 2.35. */
const round = (n: number, places: number) => tidy(n, places, (x) => Math.round(x + near));
const plusDays = (day: string, n: number) => { const t = Date.parse(day) + Math.trunc(n) * 864e5; if (!(t >= Date.parse('1000-01-01') && t <= Date.parse('9999-12-31'))) throw new Empty('That date is too far away'); return new Date(t).toISOString().slice(0, 10); };
/** The same day of the month, or the last one if there isn't one: 31 January and a month is 28 February. */
function plusMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number), at = y * 12 + m - 1 + Math.trunc(n), year = Math.floor(at / 12), month = at - year * 12;
  if (!(year >= 1000 && year <= 9999)) throw new Empty('That date is too far away');
  return new Date(Date.UTC(year, month, Math.min(d, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()))).toISOString().slice(0, 10);
}

export type Answer = { v: OwnValue } | { why: string };
/** Works out everything on one record, each once however many formulas use it. */
export function worker(on: OwnOn, record: Rec, book: Book, today: string): (id: string) => Answer {
  const done = new Map<string, Answer>(), names = new Map(usable(on, book).map((x) => [x.id, x.label]));
  const value = (id: string): OwnValue => {
    const own = book.own.find((f) => f.id === id && f.on === on && !f.off);
    if (own) {
      const v = ownValue(own, record.customFields);
      if (own.type === 'tick') return v === true;
      if (v === undefined) throw new Empty(`Waiting for ${own.label.trim()}`);
      return own.type === 'choice' ? own.options!.find((o) => o.id === v)!.label.trim() : v;
    }
    const fact = FACTS[on].find((f) => f.id === id);
    if (fact) { const v = fact.of(record); if (v === undefined) throw new Empty(`Waiting for ${names.get(id)}`); return v as OwnValue; }
    const a = answer(id);
    if ('why' in a) throw new Empty(a.why);
    return a.v;
  };
  const run = (n: Node): OwnValue => {
    switch (n.t) {
      case 'value': return n.v;
      case 'nothing': throw new Empty('Nothing to show');
      case 'today': return today;
      case 'ref': return value(n.id);
      case 'minus': return -(run(n.a) as number);
      case 'not': return !run(n.a);
      case 'op': {
        if (n.op === 'and') return !!run(n.a) && !!run(n.b);
        if (n.op === 'or') return !!run(n.a) || !!run(n.b);
        const a = run(n.a) as any, b = run(n.b) as any;
        // Sums such as 0.1 + 0.2 come out a hair away from the right answer.
        const order = typeof a !== typeof b ? NaN : typeof a === 'number' ? (Math.abs(a - b) <= near * Math.max(1, Math.abs(a), Math.abs(b)) ? 0 : a - b) : typeof a === 'string' ? (a.toLowerCase() === b.toLowerCase() ? 0 : a < b ? -1 : 1) : Number(a) - Number(b);
        switch (n.op) {
          case '=': return order === 0; case '<>': return order !== 0; case '<': return order < 0; case '>': return order > 0; case '<=': return order <= 0; case '>=': return order >= 0;
          case '+': return typeof a === 'string' ? plusDays(a, b) : typeof b === 'string' ? plusDays(b, a) : a + b;
          case '-': return typeof a === 'string' ? (typeof b === 'string' ? Math.round((Date.parse(a) - Date.parse(b)) / 864e5) : plusDays(a, -b)) : a - b;
          case '*': return a * b;
          default: if (b === 0) throw new Empty('It would divide by nought'); return a / b;
        }
      }
      case 'call': {
        if (n.f === 'if') return run(run(n.args[0]) ? n.args[1] : n.args[2]);
        if (n.f === 'ifempty') { try { return run(n.args[0]); } catch (e) { if (e instanceof Empty) return run(n.args[1]); throw e; } }
        const [a, b] = n.args.map(run) as any[];
        if (n.f === 'addmonths') return plusMonths(a, b);
        if (n.f === 'min' || n.f === 'max') return Math[n.f](...(n.args.map(run) as number[]));
        const places = Math.max(0, Math.min(6, Math.trunc(b ?? 0)));
        // Up and down mean up and down below nought too.
        if (n.f === 'round') return round(a, places);
        const up = (n.f === 'roundup') === a >= 0;
        return tidy(a, places, up ? (x) => Math.ceil(x - near) : (x) => Math.floor(x + near));
      }
    }
  };
  const answer = (id: string): Answer => {
    const had = done.get(id);
    if (had) return had;
    done.set(id, { why: 'It goes round in a circle' });
    const w = book.worked.find((x) => x.id === id && x.on === on);
    let out: Answer;
    try {
      if (!w) throw new Empty('It uses a field that’s been taken away or locked');
      if (check(tree(w.sum), on, book) !== kindOf(w.type)) throw new Empty('Its formula needs putting right');
      const v = run(tree(w.sum));
      if (typeof v === 'number') { if (!Number.isFinite(v) || Math.abs(v) >= 1e15) throw new Empty('That number is too big'); out = { v: round(v, w.type === 'money' ? 2 : 6) }; }
      else out = { v };
    } catch (e) { if (!(e instanceof Empty) && !(e instanceof Wrong)) throw e; out = { why: e.message.replace(/\.$/, '') }; }
    done.set(id, out);
    return out;
  };
  return answer;
}

/** As fields, so groups, scores and downloads can ask about them like any other. */
export const workedFields = (worked: WorkedOut[] | undefined, on: OwnOn): OwnField[] => (worked ?? []).filter((w) => w.on === on).map((w) => ({ id: w.id, on: w.on, label: w.label, type: w.type }));
/** What's on the record, with what works itself out beside it. */
export function withWorked(on: OwnOn, record: Rec, book: Book, today: string): Record<string, unknown> {
  const mine = book.worked.filter((w) => w.on === on);
  if (!mine.length) return record.customFields ?? {};
  const work = worker(on, record, book, today), out: Record<string, unknown> = { ...(record.customFields ?? {}) };
  for (const w of mine) { const a = work(w.id); if ('v' in a) out[w.id] = a.v; else delete out[w.id]; }
  return out;
}
export const dayOf = (now: number) => new Date(now).toLocaleDateString('sv-SE');
