// packages/storage/src/sync/sealedRows.ts
//
// How a private app's records travel (docs/private-apps.md). Each is sealed whole
// with its group's key: what kind it is, its name, everything. What anybody can
// see is a random ID, the group, whose computer wrote it, and when.
//
// Everyone can write to the space, so a shared copy could be wiped by someone who
// can't read it. So each computer writes copies of its own, as for locked details
// (lockedDetails.ts), and puts back any it can't find.
//
// A version is known by its stamp: when it was made, and on which computer. Every
// computer picks from the same copies in the same way, so they all agree.

import { heads, STAMP } from './lockedDetails';
import type { SyncEngine } from './engine';
import { Computer, openWith, PrivateRoom, sealFor } from './privateChannels';

export const SEALED_ROW = 'sealedRow';
export type RowKind = 'app' | 'board' | 'item' | 'comment' | 'form' | 'approval' | 'time';
/** One from a newer version is left alone. */
const KINDS: RowKind[] = ['app', 'board', 'item', 'comment', 'form', 'approval', 'time'];
export const MAX_SEALED = 400_000;

export type Plain = Record<string, unknown>;
export interface Version {
  rec: string;
  t: RowKind;
  /** null: it was deleted. */
  d: Plain | null;
  n: string;
  /** The latest its writer had seen. Something newer was written without knowing about this. */
  b: string;
  /** Another version made at the same time, which nobody has chosen between yet. */
  c?: { n: string; d: Plain };
}
/** `by` is the computer whose copy it is, which may not be the one that made the version. */
export type SharedCopy = Version & { by: string };
export interface Picked extends Version { /** The latest anybody's written. */ seen: string }

const slot = (cid: string, rec: string, by: string) => `sealed-${cid}-${rec}-${by}`;
const place = (cid: string, rec: string, by: string) => ({ id: `${rec}|${by}`, channelId: cid });
const isObj = (x: unknown): x is Plain => !!x && typeof x === 'object' && !Array.isArray(x);
const REC = /^[\w-]{8,80}$/;

const opened = new Map<string, unknown>(); // so each is only decrypted once while Biscuit is open
/** Every copy that counts, for groups this computer's still in: sealed with the key as it is now, and written by the account whose computer it says. */
export async function readRows(engine: SyncEngine, spaceId: string, groups: PrivateRoom[], computers: Computer[]): Promise<Map<string, SharedCopy[]>> {
  const out = new Map<string, SharedCopy[]>(groups.map((g) => [g.id, []])), account = new Map(computers.map((c) => [c.fp, c.account]));
  // Two owners could give their groups the same ID. The key says which it's for.
  const byKey = new Map(groups.map((g) => [`${g.channelId}|${g.kid}`, g]));
  if (!byKey.size) return out;
  for (const { id, d, author } of heads(engine, spaceId, SEALED_ROW)) {
    const g = byKey.get(`${d.cid}|${d.kid}`);
    if (!g || typeof d.rec !== 'string' || !REC.test(d.rec) || typeof d.by !== 'string' || typeof d.box !== 'string' || id !== slot(d.cid, d.rec, d.by) || account.get(d.by) !== author) continue;
    const key = `${id} ${d.box}`;
    if (!opened.has(key)) opened.set(key, d.box.length > MAX_SEALED * 3 ? null : await openWith(g, 'row', { ...place(d.cid, d.rec, d.by), kid: d.kid, box: d.box }));
    const x = opened.get(key) as any;
    if (!isObj(x) || !KINDS.includes(x.t as RowKind) || !(x.d === null || isObj(x.d)) || !STAMP.test(String(x.n)) || !(x.b === '' || STAMP.test(String(x.b)))) continue;
    const c = isObj(x.c) && STAMP.test(String(x.c.n)) && isObj(x.c.d) ? { n: x.c.n as string, d: x.c.d } : undefined;
    out.get(g.id)!.push({ rec: d.rec, by: d.by, t: x.t as RowKind, d: x.d as Plain | null, n: x.n as string, b: x.b as string, ...(c ? { c } : {}) });
  }
  return out;
}

/** What's worth showing a person. When it was saved, and by whom, isn't. */
const words = (d: Plain) => JSON.stringify(Object.keys(d).filter((k) => k !== 'updatedAt' && k !== 'updatedBy' && d[k] !== undefined).sort().map((k) => [k, d[k]]));
export const sameWords = (a: Plain, b: Plain) => words(a) === words(b);

/** Decided at the same moment on two computers: a no counts over a yes, so nothing goes ahead that somebody turned down. */
const FIRMNESS: Record<string, number> = { declined: 3, withdrawn: 2, approved: 1 };
const firmness = (v: Version) => FIRMNESS[String(v.d?.status)] ?? 0;

/** The version that counts. A change made without knowing about a deletion wins over it, or somebody's work would vanish. */
export function choose(all: Version[]): Picked {
  const list = [...new Map(all.map((v) => [v.n, v])).values()].sort((a, b) => b.n.localeCompare(a.n)), seen = list[0].n;
  let top = list[0];
  if (!top.d) top = list.find((v) => v.d && v.n > list[0].b) ?? top;
  const { c: carried, ...rest } = top;
  if (!top.d) return { ...rest, seen };
  if (top.t === 'approval') { const { c: _c, ...firm } = list.filter((v) => v.d && (v === top || v.n > top.b)).sort((a, b) => firmness(b) - firmness(a) || b.n.localeCompare(a.n))[0]; return { ...firm, seen }; }
  const other = top === list[0] ? list.find((v) => v !== top && v.d && v.n > top.b && !sameWords(v.d, top.d!)) : undefined;
  const c = other ? { n: other.n, d: other.d! } : carried;
  return { ...rest, ...(c ? { c } : {}), seen };
}

export async function writeRow(engine: SyncEngine, spaceId: string, g: PrivateRoom, by: string, v: Version): Promise<void> {
  const { rec, t, d, n, b, c } = v;
  engine.put(spaceId, SEALED_ROW, slot(g.channelId, rec, by), { cid: g.channelId, rec, by, ...(await sealFor(g, 'row', place(g.channelId, rec, by), { t, d, n, b, ...(c ? { c } : {}) })) });
}
/** This computer's own copies that are doing nothing: somebody else has the version that counts, and this one's been seen. `all` is every copy, `picks` what counts. */
export function tidyRows(engine: SyncEngine, spaceId: string, g: PrivateRoom, by: string, all: SharedCopy[], picks: Map<string, Picked>): boolean {
  const theirs = new Map<string, SharedCopy[]>(), mine = new Map<string, SharedCopy>();
  for (const c of all) if (c.by === by) mine.set(c.rec, c); else theirs.set(c.rec, [...(theirs.get(c.rec) ?? []), c]);
  let changed = false;
  for (const r of engine.list(SEALED_ROW)) {
    const d = r.data as any;
    if (r.spaceId !== spaceId || d.cid !== g.channelId || d.by !== by || r.id !== slot(d.cid, d.rec, by)) continue;
    const pick = picks.get(d.rec), own = mine.get(d.rec), other = theirs.get(d.rec)?.filter((c) => c.n === pick?.n).map((c) => c.by).sort().at(-1);
    // Of two with the same version, the same one stays on everybody's reckoning.
    if (!pick || !other || (own && (own.n === pick.n ? by > other : own.n > pick.b))) continue;
    engine.remove(spaceId, SEALED_ROW, r.id);
    changed = true;
  }
  return changed;
}
