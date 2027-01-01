// packages/storage/src/kept.ts
//
// Details everyone sees but only some people can change, such as selling prices
// (docs/field-permissions.md). This isn't a lock: anyone can change their own
// copy. It decides what everybody else's Biscuit CRM believes.
//
// Everyone can write to a shared record, and one record holds a lot of details,
// so a change that isn't allowed can't be refused without losing the rest of it.
// The agreed value has a record of its own instead, which only counts if one of
// the group's computers wrote it. Rules here; keptStore.ts follows them.

import { cleanBook, cleanRule, Detail, fieldOf, followRules, Lock, LockBook, LockRule, ownDetail } from './locks';
import { OWN_ID, OwnOn } from './ownFields';

type Row = Record<string, any>;
export type KeptValue = string | number | boolean | null;
interface Place { type: string; table: string; label: string; get: (r: Row) => unknown; set: (r: Row, v: KeptValue) => Row }
const plain = (type: string, table: string, field: string, label: string): Place => ({ type, table, label, get: (r) => r[field], set: (r, v) => ({ ...r, [field]: v ?? undefined }) });
/** Besides the business's own fields. */
export const BUILT_IN: Record<Detail, Place> = {
  price: plain('stockItem', 'inventory', 'unitPrice', 'Selling price (stock)'),
  till: plain('stockItem', 'inventory', 'tillPrice', 'Shop price at the till (stock)'),
  credit: { ...plain('contact', 'contacts', 'creditLimit', 'Credit limit (customers)'), get: (r) => Number(r.creditLimit) || undefined }, // 0 and empty both mean no limit
  terms: plain('contact', 'contacts', 'creditTerms', 'Credit terms (customers)'),
};
const TYPE: Record<OwnOn, [string, string]> = { customer: ['contact', 'contacts'], job: ['job', 'jobs'], stock: ['stockItem', 'inventory'], supplier: ['vendor', 'procurementVendors'] };
export const isKeepable = (d: unknown): d is Detail => typeof d === 'string' && (Object.hasOwn(BUILT_IN, d) || (d.startsWith('own:') && OWN_ID.test(d.slice(4))));
export function placeOf(d: Detail, fields: { id: string; on: OwnOn; label: string }[]): Place | null {
  if (Object.hasOwn(BUILT_IN, d)) return BUILT_IN[d];
  const f = fields.find((x) => x.id === fieldOf(d));
  if (!f) return null;
  const [type, table] = TYPE[f.on];
  return { type, table, label: f.label, get: (r) => r.customFields?.[f.id], set: (r, v) => { const { [f.id]: _, ...rest } = (r.customFields ?? {}) as Row; return { ...r, customFields: v === null ? rest : { ...rest, [f.id]: v } }; } };
}
/** Empty is empty, however it's written. */
export const plainValue = (v: unknown): KeptValue => (v === undefined || v === null || v === '' || v === false ? null : typeof v === 'number' || typeof v === 'boolean' ? v : String(v));
export const okValue = (v: unknown): v is KeptValue => v === null || v === true || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 5000);

// ------------------------------------------------------------------- whose

export const KEEP_BOOK = 'biscuit_keeps';
/** `who`: the computers whose changes count. Written by whoever made the group, so it can be read by everybody. */
export interface KeepRule extends LockRule { who: string[] }
export interface Keep extends Lock { who: string[] }
export function cleanKeepRule(d: any, owner: string, v: string): KeepRule | null {
  const r = cleanRule(d, owner, v, isKeepable);
  return r && { ...r, who: [...new Set<string>((Array.isArray(d.who) ? d.who : []).filter((x: unknown) => typeof x === 'string' && /^[\w-]{20,60}$/.test(x)))].slice(0, 500) };
}
export const cleanKeeps = (raw: any): LockBook => { const b = cleanBook(raw, isKeepable), who = new Map((Array.isArray(raw?.rules) ? raw.rules : []).map((r: any) => [`${r?.owner}|${r?.cid}`, r])); return { ...b, rules: b.rules.map((r) => ({ ...r, who: cleanKeepRule(who.get(`${r.owner}|${r.cid}`), r.owner, r.v)?.who ?? [] })) }; };
export const followKeepRules = (was: LockBook, seen: KeepRule[]): LockBook => followRules(was, seen);
export function keepsOf(book: LockBook): Map<Detail, Keep> {
  const out = new Map<Detail, Keep>();
  for (const [detail, owner] of Object.entries(book.pins)) {
    const r = book.rules.filter((x) => x.owner === owner && x.details.includes(detail)).sort((a, b) => b.v.localeCompare(a.v) || a.cid.localeCompare(b.cid))[0] as KeepRule | undefined;
    if (r) out.set(detail, { detail, owner, cid: r.cid, name: r.name, who: r.who ?? [] });
  }
  return out;
}

// ------------------------------------------------------------- on a record

/** The agreed value a record had last, kept beside it on this computer only, so a change made here shows. `n` is '' if it was empty and nobody's ever set it. */
export type Marks = Record<Detail, { n: string; v: KeptValue }>;
export interface Agreed { n: string; v: KeptValue }
/** On a record that's just arrived: what was agreed, whatever it says. A colleague's change must never look like one made here. */
export function keepOn(row: Row, rec: string, mine: Row | undefined, places: [Detail, Place][], agreed: Map<string, Agreed>): Row {
  let out = row;
  const marks: Marks = { ...(mine?.kept ?? {}) };
  for (const [d, p] of places) {
    const a = agreed.get(`${d}|${rec}`), had = marks[d], use = a && (!had || a.n >= had.n) ? { n: a.n, v: a.v } : had;
    if (!use) continue;
    if (plainValue(p.get(out)) !== use.v) out = p.set(out, use.v);
    marks[d] = use;
  }
  return Object.keys(marks).length ? { ...out, kept: marks } : out;
}

let check: ((ids: string[]) => Promise<void>) | null = null;
/** keptStore.ts knows who's in the group. It says so here, because it needs files that need this. */
export const knowsKept = (f: typeof check) => { check = f; };
/** Throws if this person can't change one of the business's own fields. */
export const checkMayOwn = async (ids: string[]): Promise<void> => (check ?? (await import('./keptStore')).checkMayOwn)(ids);
export { ownDetail };
