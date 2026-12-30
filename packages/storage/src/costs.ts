// packages/storage/src/costs.ts
//
// What things cost the business, for keeping to a group of people (locks.ts).
// Lots of screens need a cost where it is, so for people in the group it stays
// on the record. Before a record is shared the costs come off it, and travel
// beside it as one sealed list. This says where they are, takes them off, and
// puts them back. Rules only; lockStore.ts does the saving.
//
// It has to cover every copy. Hiding what an item costs would mean nothing if
// the purchase order for it still said.

import { COST, loadLocks, Locks, strip } from './locks';

type Rec = Record<string, any>;
/** Fields on a record, on something inside it (`in`), or on each thing in a list, told apart by `id`. */
interface Place { in?: string; list?: string; id?: (x: Rec) => string; fields?: string[]; inside?: Place[]; when?: (r: Rec) => boolean }

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const bySku = (x: Rec) => text(x.sku) || text(x.description) || text(x.name);
const WORK: Place[] = [{ fields: ['rate', 'other'] }, { in: 'outside', fields: ['costEach'] }];

/** By the record's type in team sync, with its table. */
export const COSTS: Record<string, { table: string; places: Place[] }> = {
  stockItem: { table: 'inventory', places: [{ fields: ['unitCost'] }] },
  quote: { table: 'quotes', places: [{ list: 'lines', id: bySku, fields: ['unitCost'] }] },
  job: { table: 'jobs', places: [{ fields: ['costRate'] }, { list: 'materials', id: (m) => text(m.id), fields: ['unitCost'] }] },
  recipe: { table: 'recipes', places: WORK },
  make: { table: 'makes', places: [...WORK, { list: 'finishes', id: (f) => text(f.at), fields: ['was', 'cost'], inside: [{ list: 'used', id: bySku, fields: ['cost'] }] }] },
  purchaseOrder: { table: 'purchaseOrders', places: [{ fields: ['unitPrice', 'amount'] }, { list: 'lines', id: bySku, fields: ['unitCost'] }, { in: 'supplierInvoice', fields: ['vat', 'match'], inside: [{ list: 'lines', id: bySku, fields: ['unitCost'] }] }] },
  vendorQuote: { table: 'vendorQuotes', places: [{ fields: ['unitPrice', 'totalAmount'] }] },
  projectCost: { table: 'projectCosts', places: [{ fields: ['expected', 'rate'] }, { list: 'other', id: (o) => text(o.id), fields: ['amount'] }] },
  // What a purchase order comes to. A quote's value is no secret.
  approval: { table: 'approvals', places: [{ when: (r) => r.kind === 'purchase_order', fields: ['amount'] }] },
};
export const COST_TYPE = Object.fromEntries(Object.entries(COSTS).map(([type, c]) => [c.table, type]));

/** Each cost: where it was (the thing's name, which of that name, and its place in the list), and what it said. */
type Found = [path: string, at: number, value: unknown];
const obj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);

/** Visits every cost. `f` gets what's there and gives back what should be; the record is only copied if something changes. */
function walk(r: Rec, places: Place[], path: string, at: number, f: (path: string, at: number, value: unknown) => unknown): Rec {
  let out = r;
  const set = (k: string, v: unknown) => { if (v === out[k]) return; if (out === r) out = { ...r }; if (v === undefined) delete out[k]; else out[k] = v; };
  for (const p of places) {
    if (p.when && !p.when(r)) continue;
    if (p.list) {
      const list = r[p.list];
      if (!Array.isArray(list)) continue;
      const seen = new Map<string, number>();
      const next = list.map((x, i) => {
        if (!obj(x)) return x;
        const id = p.id!(x), n = seen.get(id) ?? 0;
        seen.set(id, n + 1);
        return walk(x, [{ fields: p.fields }, ...(p.inside ?? [])], `${path}${p.list}/${id}/${n}/`, i, f);
      });
      if (next.some((x, i) => x !== list[i])) set(p.list, next);
    } else if (p.in) {
      if (obj(r[p.in])) set(p.in, walk(r[p.in], [{ fields: p.fields }, ...(p.inside ?? [])], `${path}${p.in}/`, at, f));
    } else for (const k of p.fields ?? []) set(k, f(`${path}${k}`, at, r[k]));
  }
  return out;
}

/** The costs on a record, as text that's the same on every computer. '' if there are none. */
export function costsOn(type: string, r: Rec): string {
  if (!Object.hasOwn(COSTS, type)) return '';
  const out: Found[] = [];
  walk(r, COSTS[type].places, '', 0, (path, at, v) => { if (v !== undefined && v !== null) out.push([path, at, v]); return v; });
  return out.length ? JSON.stringify(out) : '';
}
/** The record without them. The same one back if it had none. */
export const withoutCosts = <T extends Rec>(type: string, r: T): T => (Object.hasOwn(COSTS, type) ? (walk(r, COSTS[type].places, '', 0, () => undefined) as T) : r);

function read(sheet: unknown): Found[] {
  try { const v = JSON.parse(String(sheet || '[]')); return Array.isArray(v) ? v.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && Number.isInteger(x[1]) && (typeof x[2] === 'number' ? Number.isFinite(x[2]) : x[0].endsWith('/match') && obj(x[2]))) : []; } catch { return []; }
}
const ending = (path: string) => { const s = path.split('/'); return `${s[0]}/${s[s.length - 1]}`; };
/**
 * The record with these costs on it instead of its own. Someone who can't see
 * them may have renamed a line, so one with no match gets what was in its place,
 * unless that belongs to another line that's still there.
 */
export function withCosts<T extends Rec>(type: string, r: T, sheet: unknown): T {
  if (!Object.hasOwn(COSTS, type)) return r;
  const all = read(sheet), by = new Map(all.map((x) => [x[0], x[2]])), here = new Set<string>();
  walk(r, COSTS[type].places, '', 0, (path, _at, v) => { here.add(path); return v; });
  return walk(r, COSTS[type].places, '', 0, (path, at) => {
    if (by.has(path)) return by.get(path);
    if (!path.includes('/')) return undefined;
    return all.find((x) => x[1] === at && ending(x[0]) === ending(path) && x[0].split('/').length === path.split('/').length && !here.has(x[0]))?.[2];
  }) as T;
}

// ------------------------------------------------- filling in what others couldn't

const round = (n: number) => Math.round(n * 100) / 100;
/**
 * Someone who can't see costs may write a quote, finish a job or start an
 * order. A computer that can fills in what each thing costs now, where it's blank.
 */
export function fillFromStock<T extends Rec>(type: string, r: T, cost: (sku: string) => number | undefined): T {
  const line = (x: Rec): Rec => {
    if (!obj(x) || x.unitCost != null) return x;
    const parts = obj(x.bundle) && Array.isArray(x.bundle.parts) ? x.bundle.parts : null, each = parts ? parts.map((p: Rec) => { const c = cost(text(p.sku)); return c == null ? NaN : c * Number(p.quantity); }) : [cost(text(x.sku)) ?? NaN];
    const c = each.reduce((a: number, n: number) => a + n, 0);
    return each.length && Number.isFinite(c) ? { ...x, unitCost: round(c) } : x;
  };
  const fill = (k: string) => { const was = Array.isArray(r[k]) ? (r[k] as Rec[]) : [], next = was.map(line); return next.some((x, i) => x !== was[i]) ? next : null; };
  if (type === 'quote') { const lines = ['draft', 'awaiting_approval', 'approved', 'sent', 'accepted'].includes(r.status) && fill('lines'); return lines ? { ...r, lines } : r; }
  if (type === 'job') { const materials = fill('materials'); return materials ? { ...r, materials } : r; }
  if (type === 'purchaseOrder' && r.status === 'Draft' && r.amount == null) {
    const lines = fill('lines') ?? r.lines;
    if (!Array.isArray(lines) || !lines.length || lines.some((l) => !(Number(l?.unitCost) > 0))) return lines === r.lines ? r : { ...r, lines };
    const amount = round(lines.reduce((t, l) => t + Number(l.quantity) * Number(l.unitCost), 0));
    return { ...r, lines, amount, unitPrice: lines.length === 1 ? lines[0].unitCost : amount };
  }
  return r;
}

// ------------------------------------------------- can this person see them

interface Knows { seesCosts: () => Promise<boolean>; costKeeper: () => Promise<{ name: string; id?: number } | null> }
let known: Knows | null = null;
/** costStore.ts knows who's in the group. It says so here, because it needs this file, and so do things it needs. */
export const knowsCosts = (k: Knows) => { known = k; };
const knows = async (): Promise<Knows> => (known ??= await import('./costStore'));

/** Costs are locked, and this computer isn't in the group. */
export async function costsHidden(): Promise<boolean> {
  return (await loadLocks()).has(COST) && !(await (await knows()).seesCosts());
}
/** Who to ask about costs. Null if they aren't locked. */
export const costKeeper = async () => (await knows()).costKeeper();
/** Costs are kept to a group, whether or not this person's in it. */
export const costsLocked = async () => (await loadLocks()).has(COST);

/** Everything that's locked, off a record of this type. */
export function stripAll<T extends Rec>(type: string, data: T, locks: Pick<Locks, 'has' | 'size'>): T {
  const own = strip(data, locks);
  return locks.has(COST) ? withoutCosts(type, own ?? {}) as T : own;
}
