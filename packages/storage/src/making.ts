// packages/storage/src/making.ts
//
// Making things: what goes into them, what's being made, what's short, what it
// costs and when it could be ready. Rules only; saving is in makingStore.ts.
//
// A job to make something keeps its own copy of the recipe, so changing the
// recipe later never changes what was agreed or what something cost.

import { normaliseSku, OrderLine, poLines } from './stock';
import type { StockPart } from './warehouse';

export interface Part {
  sku: string;
  name: string;
  /** How many go into one batch. */
  qty: number;
  /** kg, m, litres. Blank means they're counted, so you can't use half of one. */
  unit?: string;
  /** Extra lost to offcuts and spills, as a percentage. */
  waste?: number;
}
export interface MakeStep {
  id: string;
  text: string;
  /** Where it's done, if that place can only do so much in a day. */
  station?: string;
  /** Minutes to get ready, however many are made. */
  setup?: number;
  /** Minutes for each one. */
  each?: number;
}
export interface Outside { vendor: string; costEach: number; days: number }
export interface Recipe {
  id: string;
  /** The stock item it makes. */
  sku: string;
  name: string;
  /** How many one batch makes. */
  makes: number;
  parts: Part[];
  steps: MakeStep[];
  /** What an hour of work costs you. */
  rate?: number;
  /** Anything else a batch costs: power, packaging. */
  other?: number;
  /** Someone else makes it for you, from the parts you give them. */
  outside?: Outside;
  retired?: boolean;
  updatedAt: string;
}
export interface Used { sku: string; name: string; qty: number; /** Of those, how many were being kept for this. */ held: number; cost?: number; parts?: StockPart[] }
export interface Finish {
  at: string;
  by?: string;
  good: number;
  scrap: number;
  why?: string;
  minutes: number;
  used: Used[];
  /** Batches or serial numbers made, and where they went. */
  parts?: StockPart[];
  /** What the item's cost was before, to put back if this is undone. */
  was?: number;
  /** What the item's cost became. */
  cost?: number;
  undone?: boolean;
}
export interface Make {
  id: string;
  number: string;
  sku: string;
  name: string;
  quantity: number;
  /** The recipe as it was. */
  makes: number;
  parts: (Part & { held: number })[];
  steps: (MakeStep & { doneAt?: string; doneBy?: string })[];
  rate?: number;
  other?: number;
  outside?: Outside;
  status: 'planned' | 'started' | 'done' | 'cancelled';
  due?: string;
  /** The customer's order it was planned for. */
  forOrder?: string;
  note?: string;
  finishes: Finish[];
  startedOn?: string;
  doneAt?: string;
  createdAt: string;
  by?: string;
  updatedAt: string;
}
export interface Station { id: string; name: string; hours: number; /** 1 is Monday, 7 is Sunday. */ days: number[]; retired?: boolean; updatedAt: string }

type Item = { sku: string; name: string; onHand: number; reserved: number; unitCost?: number; preferredVendor?: string; reorderQty?: number };
export const tidy = (n: number) => Math.round(n * 1000) / 1000;
const pence = (n: number) => Math.round(n * 100) / 100;
const num = (n: unknown) => (Number.isFinite(Number(n)) ? Number(n) : 0);
const same = (a: string, b: string) => normaliseSku(a) === normaliseSku(b);
const find = <T extends { sku: string }>(rows: T[], sku: string) => rows.find((r) => same(r.sku, sku));
const free = (i?: Item) => (i ? Math.max(0, tidy(num(i.onHand) - num(i.reserved))) : 0);

// ---------------------------------------------------------------- recipes

/** The recipe in use for an item. Two people can each write one: the latest wins. */
export const recipeFor = (recipes: Recipe[], sku: string): Recipe | undefined =>
  recipes.filter((r) => !r.retired && same(r.sku, sku)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

/** How much of a part it takes to make so many. Counted things round up. */
export function needed(p: Pick<Part, 'qty' | 'unit' | 'waste'>, makes: number, quantity: number): number {
  const raw = (quantity / (makes > 0 ? makes : 1)) * num(p.qty) * (1 + num(p.waste) / 100);
  return p.unit?.trim() ? tidy(raw) : Math.ceil(tidy(raw));
}

/** Whether something would end up being made out of itself. */
export function goesRound(r: Pick<Recipe, 'sku' | 'parts'>, recipes: Recipe[]): string | null {
  const seen = new Set<string>(), todo = r.parts.map((p) => ({ sku: normaliseSku(p.sku), via: p.name }));
  while (todo.length) {
    const { sku, via } = todo.pop()!;
    if (sku === normaliseSku(r.sku)) return via;
    if (seen.has(sku)) continue;
    seen.add(sku);
    for (const p of recipeFor(recipes, sku)?.parts ?? []) todo.push({ sku: normaliseSku(p.sku), via });
  }
  return null;
}

export function recipeProblem(r: Recipe, items: Item[], recipes: Recipe[]): string | null {
  if (!find(items, r.sku)) return 'Choose what it makes. Add it to your stock first if it isn’t there.';
  if (!(r.makes > 0)) return 'Say how many a batch makes.';
  if (!r.parts.length && !r.outside) return 'Add what goes into it.';
  for (const p of r.parts) {
    if (!find(items, p.sku)) return `${p.name || p.sku || 'One of the parts'} isn’t in your stock. Choose it from the list.`;
    if (!(p.qty > 0)) return `Say how much ${p.name} goes in.`;
    if (!p.unit?.trim() && !Number.isInteger(p.qty)) return `${p.name} needs a whole number. If you measure it, put the unit in, such as kg.`;
    if (p.waste != null && !(p.waste >= 0 && p.waste <= 100)) return `Check the waste on ${p.name}. It’s a percentage.`;
  }
  if (new Set(r.parts.map((p) => normaliseSku(p.sku))).size !== r.parts.length) return 'The same part is in it twice. Change how many instead.';
  if (r.steps.some((s) => !s.text.trim())) return 'Say what each step is, or take it out.';
  if ([r.rate, r.other, ...r.steps.flatMap((s) => [s.setup, s.each])].some((n) => n != null && !(n >= 0))) return 'Times and costs can’t be below zero.';
  if (r.outside && (!r.outside.vendor.trim() || !(r.outside.costEach >= 0) || !(r.outside.days >= 0))) return 'Say who makes it, what they charge for each one, and how many days it takes.';
  const via = goesRound(r, recipes.filter((x) => x.id !== r.id && !same(x.sku, r.sku)));
  if (via) return same(r.parts.find((p) => p.name === via)?.sku ?? '', r.sku) ? 'It can’t be made out of itself.' : `${via} is made from ${r.name}, so it can’t go into it.`;
  return null;
}

/** Another recipe already makes this, or null. */
export const alreadyMade = (r: Pick<Recipe, 'id' | 'sku'>, recipes: Recipe[]) => recipes.find((x) => x.id !== r.id && !x.retired && same(x.sku, r.sku)) ?? null;

export const minutesFor = (steps: Pick<MakeStep, 'setup' | 'each'>[], quantity: number) => Math.round(steps.reduce((t, s) => t + num(s.setup) + num(s.each) * quantity, 0));

export interface Cost { parts: number; work: number; other: number; total: number; each: number; /** Parts with no cost on them, so it's more than this. */ missing: string[] }
type Costed = Pick<Recipe, 'makes' | 'parts' | 'steps' | 'rate' | 'other' | 'outside'>;
/** What it should cost to make so many, at what the parts cost now. */
export function expectedCost(r: Costed, quantity: number, items: Item[], recipes: Recipe[], inside: string[] = []): Cost {
  const missing: string[] = [];
  const parts = r.parts.reduce((t, p) => {
    const i = find(items, p.sku), k = normaliseSku(p.sku), qty = needed(p, r.makes, quantity);
    if (num(i?.unitCost) > 0) return t + qty * i!.unitCost!;
    const own = inside.includes(k) ? undefined : recipeFor(recipes, p.sku);
    if (!own) { missing.push(p.name); return t; }
    const c = expectedCost(own, own.makes, items, recipes, [...inside, k]);
    missing.push(...c.missing);
    return t + qty * c.each;
  }, 0);
  const work = r.outside ? 0 : (minutesFor(r.steps, quantity) / 60) * num(r.rate);
  const other = (num(r.other) * quantity) / r.makes + (r.outside ? num(r.outside.costEach) * quantity : 0);
  const total = parts + work + other;
  return { parts: pence(parts), work: pence(work), other: pence(other), total: pence(total), each: quantity > 0 ? pence(total / quantity) : 0, missing: [...new Set(missing)] };
}

/** How many the parts on the shelf would make today, and what runs out first. */
export function couldMake(r: Pick<Recipe, 'makes' | 'parts'>, items: Item[]): { many: number; runsOut?: string } {
  let many = Infinity, runsOut: string | undefined;
  for (const p of r.parts) {
    const have = free(find(items, p.sku));
    let n = Math.floor(tidy((have * r.makes) / (p.qty * (1 + num(p.waste) / 100))));
    // Rounding up for counted things can take the last one over.
    while (n > 0 && needed(p, r.makes, n) > have) n--;
    if (n < many) { many = n; runsOut = p.name; }
  }
  return Number.isFinite(many) ? { many, runsOut } : { many: 0 };
}

// ------------------------------------------------------- what's being made

export const live = (m: Make) => m.finishes.filter((f) => !f.undone);
export const madeSoFar = (m: Make) => live(m).reduce((t, f) => ({ good: tidy(t.good + f.good), scrap: tidy(t.scrap + f.scrap) }), { good: 0, scrap: 0 });
export const usedSoFar = (m: Make, sku: string) => tidy(live(m).flatMap((f) => f.used).filter((u) => same(u.sku, sku)).reduce((t, u) => t + u.qty, 0));
/** How many are still to come. Ones that went wrong are made again, unless someone says that's all. */
export const leftToMake = (m: Make) => Math.max(0, tidy(m.quantity - madeSoFar(m).good));
export const isOpen = (m: Make) => m.status === 'planned' || m.status === 'started';

/** What it would normally take to make so many more, counting what's been used. */
export function usualUse(m: Make, more: number): { sku: string; name: string; unit?: string; qty: number }[] {
  const s = madeSoFar(m), done = s.good + s.scrap;
  return m.parts.filter((p) => p.qty > 0).map((p) => ({ sku: p.sku, name: p.name, unit: p.unit, qty: tidy(needed(p, m.makes, done + more) - needed(p, m.makes, done)) }));
}
/** What each part still has to be found for: needed for the rest, less what's being kept for it. */
export const stillNeeds = (m: Make) => {
  const rest = usualUse(m, leftToMake(m));
  return m.parts.map((p) => { const need = rest.find((x) => same(x.sku, p.sku))?.qty ?? 0; return { ...p, need, short: Math.max(0, tidy(need - p.held)) }; });
};

/** What it has really cost so far: the parts used, the time spent, and the rest. */
export function realCost(m: Make): Cost {
  const fs = live(m), s = madeSoFar(m), n = s.good + s.scrap;
  const missing = [...new Set(fs.flatMap((f) => f.used).filter((u) => u.qty > 0 && !(num(u.cost) > 0)).map((u) => u.name))];
  const parts = fs.flatMap((f) => f.used).reduce((t, u) => t + u.qty * num(u.cost), 0);
  const work = m.outside ? 0 : (fs.reduce((t, f) => t + f.minutes, 0) / 60) * num(m.rate);
  const other = (num(m.other) * n) / m.makes + (m.outside ? num(m.outside.costEach) * n : 0);
  const total = parts + work + other;
  return { parts: pence(parts), work: pence(work), other: pence(other), total: pence(total), each: s.good > 0 ? pence(total / s.good) : 0, missing };
}

// ------------------------------------------------------------ what's short

export interface Short {
  sku: string; name: string; unit?: string;
  /** How many more are needed than there are, or are coming. */
  short: number;
  /** How many to order or make: at least that, and your usual amount if it's more. */
  qty: number;
  coming: number;
  /** Set if you make it. */
  recipe?: Recipe;
  vendor?: string; unitCost?: number;
  /** What needs it. */
  why: string[];
  due?: string;
}
type Orders = { orderNumber?: string; status?: string; items?: OrderLine[] }[];

/**
 * What to order and what to make, for everything being made and every customer
 * waiting. Counts what's on the shelf, on order from suppliers and being made.
 * If you make a part that's short, what goes into it is counted too.
 */
export function shortages(r: { makes: Make[]; recipes: Recipe[]; items: Item[]; pos: any[]; orders: Orders }): Short[] {
  const want = new Map<string, { qty: number; why: Set<string>; due?: string; unit?: string; name?: string }>();
  const ask = (sku: string, qty: number, why: string[], due?: string, unit?: string, name?: string) => {
    if (!(qty > 0)) return;
    const k = normaliseSku(sku), w = want.get(k) ?? { qty: 0, why: new Set<string>() };
    w.qty = tidy(w.qty + qty); why.forEach((x) => w.why.add(x)); w.unit ??= unit; w.name ??= name;
    if (due && (!w.due || due < w.due)) w.due = due;
    want.set(k, w);
  };
  const open = r.makes.filter(isOpen);
  for (const m of open) for (const p of stillNeeds(m)) ask(p.sku, p.short, [m.number], m.due, p.unit, p.name);
  for (const o of r.orders) if (o.status !== 'Dispatched' && o.status !== 'Cancelled') for (const l of Array.isArray(o.items) ? o.items : []) if (l.sku) ask(l.sku, num(l.quantity) - num(l.reservedQty), [o.orderNumber || 'An order'], undefined, undefined, l.name);

  const coming = new Map<string, number>(), add = (sku: string, n: number) => coming.set(normaliseSku(sku), tidy((coming.get(normaliseSku(sku)) ?? 0) + Math.max(0, n)));
  for (const po of r.pos) if (po.status !== 'Cancelled' && po.status !== 'Received') for (const l of poLines(po)) if (l.sku) add(l.sku, l.quantity - l.receivedQty);
  for (const m of open) add(m.sku, leftToMake(m));

  // Things made come before what goes into them, so each part is asked for in full before it's looked at.
  const deep = new Map<string, number>();
  const depth = (k: string, inside: string[] = []): number => {
    if (deep.has(k)) return deep.get(k)!;
    const own = inside.includes(k) ? undefined : recipeFor(r.recipes, k);
    const n = own?.parts.length ? 1 + Math.max(...own.parts.map((p) => depth(normaliseSku(p.sku), [...inside, k]))) : 0;
    if (!inside.length) deep.set(k, n);
    return n;
  };
  const out: Short[] = [], done = new Set<string>();
  for (;;) {
    const k = [...want.keys()].filter((x) => !done.has(x)).sort((a, b) => depth(b) - depth(a) || a.localeCompare(b))[0];
    if (!k) break;
    done.add(k);
    const w = want.get(k)!, i = find(r.items, k), on = coming.get(k) ?? 0, short = tidy(w.qty - free(i) - on);
    if (short <= 0) continue;
    const recipe = recipeFor(r.recipes, k), qty = Math.max(Math.ceil(short), recipe ? 0 : num(i?.reorderQty));
    out.push({ sku: k, name: i?.name ?? w.name ?? k, unit: w.unit, short, qty, coming: on, recipe, vendor: i?.preferredVendor, unitCost: i?.unitCost, why: [...w.why], due: w.due });
    if (recipe) for (const p of recipe.parts) if (!done.has(normaliseSku(p.sku))) ask(p.sku, needed(p, recipe.makes, qty), [...w.why], w.due, p.unit, p.name);
  }
  return out.sort((a, b) => Number(!!b.recipe) - Number(!!a.recipe) || (a.due ?? '9').localeCompare(b.due ?? '9') || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------- when it's ready

const DAY = 864e5;
const plus = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(day).getUTCDay() || 7;
export const minutesOn = (s: Station, day: string, closed: Set<string>) => (!s.retired && s.days.includes(weekday(day)) && !closed.has(day) ? Math.max(0, Math.min(24, num(s.hours))) * 60 : 0);

export interface Timetable {
  /** The day each would be finished. Null means it wouldn't be within two years. */
  ready: Map<string, string | null>;
  /** Minutes booked at each place, by day. */
  booked: Map<string, Map<string, number>>;
}
/** Fits what's being made into the hours each place has, soonest due first, one step after another. Assumes the parts are there. */
export function timetable(makes: Make[], stations: Station[], today: string, closed: Set<string> = new Set()): Timetable {
  const ready: Timetable['ready'] = new Map(), booked: Timetable['booked'] = new Map(stations.map((s) => [s.id, new Map()]));
  const queue = makes.filter(isOpen).sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9') || Number(b.status === 'started') - Number(a.status === 'started') || a.createdAt.localeCompare(b.createdAt));
  for (const m of queue) {
    if (m.outside) { const back = plus(m.startedOn ?? today, num(m.outside.days)); ready.set(m.id, back < today ? today : back); continue; }
    let day = today, stuck = false;
    const left = leftToMake(m);
    for (const s of m.steps) {
      const at = stations.find((x) => x.id === s.station && !x.retired); // one that's been removed no longer holds anything up
      let minutes = s.doneAt ? 0 : num(s.setup) + num(s.each) * left;
      if (!at || !(minutes > 0)) continue;
      const used = booked.get(at.id)!;
      for (let n = 0; minutes > 0; n++, day = plus(day, 1)) {
        if (n > 730) { stuck = true; break; }
        const room = Math.max(0, minutesOn(at, day, closed) - (used.get(day) ?? 0)), take = Math.min(room, minutes);
        if (take > 0) { used.set(day, (used.get(day) ?? 0) + take); minutes = tidy(minutes - take); }
        if (minutes <= 0) break;
      }
      if (stuck) break;
    }
    ready.set(m.id, stuck ? null : day);
  }
  return { ready, booked };
}

/** Whether there's anything to work a date out from: time still to spend at a place with set hours, or someone else's days. */
export const canDate = (m: Make, stations: Station[]) => isOpen(m) && (!!m.outside || m.steps.some((s) => !s.doneAt && num(s.setup) + num(s.each) > 0 && stations.some((x) => x.id === s.station && !x.retired)));

// ---------------------------------------------------------------- recalls

/** What a batch of a part went into, so a recall can follow it to whoever has the finished thing. */
export function wentInto(makes: Make[], sku: string, batch: string): { number: string; sku: string; name: string; good: number; batches: string[] }[] {
  const b = batch.trim().toUpperCase();
  return makes.flatMap((m) => {
    const fs = live(m).filter((f) => f.used.some((u) => same(u.sku, sku) && u.parts?.some((p) => p.batch?.trim().toUpperCase() === b)));
    const good = tidy(fs.reduce((t, f) => t + f.good, 0));
    return fs.length ? [{ number: m.number, sku: m.sku, name: m.name, good, batches: [...new Set(fs.flatMap((f) => f.parts ?? []).flatMap((p) => (p.batch ? [p.batch.trim().toUpperCase()] : [])))] }] : [];
  });
}
