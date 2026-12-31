// packages/storage/src/locks.ts
//
// Which details only a group of people can see, and whose groups they are.
// Rules and what's remembered here; the locking is in sync/lockedDetails.ts, and
// lockStore.ts does the saving.
//
// A detail belongs to the first account seen locking it. Only that account can
// change or undo it. Anyone else who says it's theirs has made a claim, which
// does nothing until a person on this computer accepts it.

import { db } from './db';
import { OWN_ID } from './ownFields';

/** 'note' is the private note on a customer. 'cost' is what everything costs, wherever it's written (costs.ts). 'own:…' is one of the business's own fields. */
export type Detail = string;
export const NOTE: Detail = 'note', COST: Detail = 'cost';
export const ownDetail = (fieldId: string): Detail => `own:${fieldId}`;
export const fieldOf = (d: Detail): string => (d.startsWith('own:') ? d.slice(4) : '');
export const isDetail = (d: unknown): d is Detail => typeof d === 'string' && (d === NOTE || d === COST || (d.startsWith('own:') && OWN_ID.test(d.slice(4))));
export const MAX_NOTE = 5000;

export interface LockRule {
  /** The account that wrote it, from the storage. */
  owner: string;
  /** The group whose key locks these. */
  cid: string;
  /** Goes up with every change, so an old one can't undo a newer one. */
  e: number;
  details: Detail[];
  /** What the owner calls themselves. Shown with the account, never instead of it. */
  name: string;
  /** Its version in the shared space, or '' until it's been sent. */
  v: string;
}
export interface LockBook { rules: LockRule[]; pins: Record<Detail, string>; ignored: string[] }
export interface Lock { detail: Detail; owner: string; cid: string; name: string }
export type Locks = Map<Detail, Lock>;

/** A locked detail as this computer has it. */
export interface LockedValue {
  id: string;
  /** The record it belongs to, by its shared ID. */
  rec: string;
  detail: Detail;
  /** null is empty: someone cleared it. */
  v: string | number | boolean | null;
  /** When it was written and by which computer. Later ones win. */
  n: string;
  /** The latest one its writer had seen. Something newer than that was written at the same time. */
  b: string;
  by: string;
  cid: string;
  /** The version of it this computer last sent. Only for ones written here. */
  sent?: string;
  clash?: { v: LockedValue['v']; by: string; n: string };
}
export const valueId = (detail: Detail, rec: string) => `${detail}|${rec}`;

export const LOCK_BOOK = 'biscuit_locks';
/** The groups' keys, and which computers aren't up to date. They only mean anything on this computer, so they're left out of backups. */
export const LOCK_GROUPS = 'biscuit_lock_groups', LOCK_BEHIND = 'biscuit_lock_behind';
const gid = (r: { owner: string; cid: string }) => `${r.owner}|${r.cid}`;
/** One request, as it stands. If its rule changes later, it's asked again. */
const asked = (r: LockRule, d: Detail) => `${gid(r)}|${r.e}|${d}`;

export function cleanRule(d: any, owner: string, v: string, ok: (d: unknown) => d is Detail = isDetail): LockRule | null {
  if (!d || !owner || typeof d.cid !== 'string' || !/^[\w-]{1,80}$/.test(d.cid) || !Number.isSafeInteger(d.e) || d.e < 1 || !Array.isArray(d.details)) return null;
  return { owner, cid: d.cid, e: d.e, details: [...new Set<Detail>(d.details.filter(ok))].slice(0, 200), name: (typeof d.name === 'string' ? d.name : '').replace(/\s+/g, ' ').trim().slice(0, 80), v };
}
export function cleanBook(raw: any, ok: (d: unknown) => d is Detail = isDetail): LockBook {
  const pins: Record<Detail, string> = Object.create(null);
  for (const [d, o] of Object.entries(raw?.pins && typeof raw.pins === 'object' ? raw.pins : {})) if (ok(d) && typeof o === 'string') pins[d] = o;
  return {
    rules: (Array.isArray(raw?.rules) ? raw.rules : []).flatMap((r: any) => cleanRule(r, typeof r?.owner === 'string' ? r.owner : '', typeof r?.v === 'string' ? r.v : '', ok) ?? []),
    pins, ignored: (Array.isArray(raw?.ignored) ? raw.ignored : []).filter((x: unknown) => typeof x === 'string'),
  };
}
export const loadBook = async (): Promise<LockBook> => cleanBook((await db.settings.get(LOCK_BOOK))?.value);

const holding = (book: LockBook, d: Detail, owner: string) => book.rules.filter((r) => r.owner === owner && r.details.includes(d)).sort((a, b) => b.v.localeCompare(a.v) || a.cid.localeCompare(b.cid))[0];

/** Takes in what's in the shared space. A rule that's missing or written over by someone else changes nothing. */
export function followRules(was: LockBook, seen: LockRule[]): LockBook {
  const rules = new Map(was.rules.map((r) => [gid(r), r]));
  for (const r of [...seen].sort((a, b) => a.v.localeCompare(b.v))) {
    const had = rules.get(gid(r));
    if (!had || r.e > had.e || (r.e === had.e && r.v > had.v)) rules.set(gid(r), r);
  }
  const book: LockBook = { rules: [...rules.values()], pins: Object.assign(Object.create(null), was.pins), ignored: [...was.ignored] };
  const claimed = (d: Detail) => book.rules.filter((r) => r.details.includes(d));
  for (const [d, owner] of Object.entries(book.pins)) {
    if (holding(book, d, owner)) continue;
    // Its owner has unlocked it. That doesn't hand it to whoever else was asking.
    delete book.pins[d];
    for (const r of claimed(d)) book.ignored.push(asked(r, d));
  }
  for (const d of new Set(book.rules.flatMap((r) => r.details))) {
    if (Object.hasOwn(book.pins, d)) continue;
    const first = claimed(d).filter((r) => !book.ignored.includes(asked(r, d))).sort((a, b) => a.v.localeCompare(b.v))[0];
    if (first) book.pins[d] = first.owner;
  }
  book.ignored = [...new Set(book.ignored)];
  return book;
}

export function locksOf(book: LockBook): Locks {
  const out: Locks = new Map();
  for (const [detail, owner] of Object.entries(book.pins)) {
    const r = holding(book, detail, owner);
    if (r) out.set(detail, { detail, owner, cid: r.cid, name: r.name });
  }
  return out;
}
export const loadLocks = async () => locksOf(await loadBook());

/** Someone else saying a detail is theirs. */
export const claimsOn = (book: LockBook): Lock[] => book.rules.flatMap((r) => r.details.filter((d) => Object.hasOwn(book.pins, d) && book.pins[d] !== r.owner && !book.ignored.includes(asked(r, d))).map((detail) => ({ detail, owner: r.owner, cid: r.cid, name: r.name })));

/** This account's own groups: which details each covers now. */
export function assign(was: LockBook, owner: string, name: string, detail: Detail, cid: string | null): LockBook {
  const rules = was.rules.map((r) => (r.owner === owner && r.details.includes(detail) && r.cid !== cid ? { ...r, e: r.e + 1, details: r.details.filter((d) => d !== detail), v: '' } : r));
  const pins: LockBook['pins'] = Object.assign(Object.create(null), was.pins);
  if (cid) {
    const at = rules.findIndex((r) => r.owner === owner && r.cid === cid);
    if (at < 0) rules.push({ owner, cid, e: 1, details: [detail], name, v: '' });
    else if (!rules[at].details.includes(detail)) rules[at] = { ...rules[at], e: rules[at].e + 1, details: [...rules[at].details, detail], name, v: '' };
    pins[detail] = owner;
  } else delete pins[detail];
  // Unlocking it doesn't hand it to whoever else was asking for it.
  const ignored = cid ? was.ignored : [...new Set([...was.ignored, ...rules.filter((r) => r.owner !== owner && r.details.includes(detail)).map((r) => asked(r, detail))])];
  return { rules, pins, ignored };
}
export const accept = (was: LockBook, c: Lock): LockBook => ({ ...was, pins: { ...was.pins, [c.detail]: c.owner } });
export const ignore = (was: LockBook, c: Lock): LockBook => ({ ...was, ignored: [...new Set([...was.ignored, ...was.rules.filter((r) => gid(r) === gid(c)).map((r) => asked(r, c.detail))])] });

/** A record without its locked details. The same on every computer, so none of them sees it as a change. */
export function strip<T extends Record<string, any>>(data: T, locks: Pick<Locks, 'has' | 'size'>): T {
  const own = data?.customFields;
  if (!locks.size || !own || typeof own !== 'object' || !Object.keys(own).some((k) => locks.has(ownDetail(k)))) return data;
  const left = Object.fromEntries(Object.entries(own).filter(([k]) => !locks.has(ownDetail(k))));
  const { customFields: _, ...rest } = data;
  return (Object.keys(left).length ? { ...rest, customFields: left } : rest) as T;
}
