// packages/storage/src/sync/lockedDetails.ts
//
// Details only a group of people can see, in a space that everyone can open.
// Each group has a key of its own, given out like a private channel's
// (privateChannels.ts). A locked detail never goes in the shared record. It's
// kept beside it, sealed:
//
//   lockRule     which details a group covers. The account that wrote it is its owner
//   lockedValue  one computer's copy of one detail on one record
//   deviceCan    says a computer's version of Biscuit knows about all this
//
// Everyone can write to the space, so a shared copy could be written over by
// someone who can't read it. That's why each computer writes its own, and puts
// back any it can't find. A copy counts if it was sealed with the group's key as
// it is now, which someone who's been taken out never gets.

import { cleanRule, COST, Detail, isDetail, LockBook, LockedValue, Locks, LockRule, MAX_NOTE, valueId } from '../locks';
import { COSTS } from '../costs';
import type { SyncEngine } from './engine';
import { ChatKey, Computer, LOCK_GRANT, openWith, PrivateRoom, sealFor } from './privateChannels';

export const LOCK_RULE = 'lockRule', LOCKED_VALUE = 'lockedValue', DEVICE_CAN = 'deviceCan';
/** Never shown as a clash: there's nothing in them for a person to choose between. */
export const LOCK_TYPES = new Set([LOCK_GRANT, LOCK_RULE, LOCKED_VALUE, DEVICE_CAN, 'sealedRow', 'openForm', 'sentForm', 'keepRule', 'keptValue']);
/** The shared records that can have a locked detail. */
export const LOCKABLE = [...new Set(['contact', 'job', 'stockItem', 'vendor', ...Object.keys(COSTS)])];

export const heads = (engine: SyncEngine, spaceId: string, type: string) =>
  engine.list(type, { includeDeleted: true }).filter((r) => r.spaceId === spaceId)
    .flatMap((r) => [r, ...r.conflicts].filter((v) => !v.deleted).map((v) => ({ id: r.id, version: v.version, d: v.data as any, author: engine.authorOf({ spaceId, version: v.version }).toLowerCase() })))
    .filter((v) => v.author && v.author !== 'unknown');

// ------------------------------------------------- is everyone up to date

export const RECENT_DAYS = 30;
/** Goes up when there's something new to lock: a version from before it would go on sharing it. 2: what things cost. */
const KNOWS = 2;
/** This version knows the books can be in a folder of their own (moneyFolder.ts). */
const KNOWS_FOLDERS = 1;
const canId = (deviceId: string) => `can-${deviceId}`;
/** Says this computer keeps locked details locked, and knows about folders. True if it had to. `clean`: its old files have nothing in them from Money. `open`: it has just opened Money. */
export function sayReady(engine: SyncEngine, spaceId: string, also: { clean?: true; open?: string } = {}): boolean {
  const id = canId(engine.deviceId), r = engine.get(id), said = r && !r.deleted && r.version.endsWith(`-${engine.deviceId}`) ? (r.data as any) : null;
  if (said?.locks === KNOWS && said.folders === KNOWS_FOLDERS && (!also.clean || said.clean) && (!also.open || Date.parse(also.open) - Date.parse(said.open) < OPEN_EVERY_MS)) return false;
  engine.put(spaceId, DEVICE_CAN, id, { ...(said?.clean ? { clean: true } : {}), ...(said?.open ? { open: said.open } : {}), ...also, locks: KNOWS, folders: KNOWS_FOLDERS });
  return true;
}
/** This computer's files are about to have words in again that would need cleaning. */
export function notCleanNow(engine: SyncEngine, spaceId: string): void {
  const id = canId(engine.deviceId), r = engine.get(id);
  if (!r || r.deleted || !(r.data as any).clean) return;
  const { clean: _, ...rest } = r.data as any;
  engine.put(spaceId, DEVICE_CAN, id, rest);
}
/** Once a day is enough. */
const OPEN_EVERY_MS = 20 * 60 * 60_000;
/** The computers that have opened Money, and when each last said so. */
export const openers = (engine: SyncEngine, spaceId: string): { deviceId: string; who: string; at: string }[] =>
  heads(engine, spaceId, DEVICE_CAN).filter((v) => typeof v.d.open === 'string' && v.id === canId(v.version.slice(23))).map((v) => ({ deviceId: v.version.slice(23), who: v.author, at: v.d.open }));
/** Computers used lately whose version of Biscuit would still share a locked detail, or doesn't know about folders. */
export function notReady(engine: SyncEngine, spaceId: string, now = Date.now(), forFolders = false): { who: string; at: string }[] {
  const ready = new Set(heads(engine, spaceId, DEVICE_CAN).filter((v) => v.d.locks >= KNOWS && (!forFolders || v.d.folders >= KNOWS_FOLDERS) && v.id === canId(v.version.slice(23))).map((v) => v.version.slice(23)));
  return engine.lastWrites(spaceId).filter((d) => d.deviceId !== engine.deviceId && !ready.has(d.deviceId) && d.at > now - RECENT_DAYS * 864e5)
    .sort((a, b) => b.at - a.at).map((d) => ({ who: d.author, at: new Date(Math.min(d.at, now)).toISOString() }));
}

// ------------------------------------------------- which details

const ruleId = (cid: string) => `lockrule-${cid}`;
export const rulesIn = (engine: SyncEngine, spaceId: string): LockRule[] =>
  heads(engine, spaceId, LOCK_RULE).flatMap((v) => (v.id === ruleId(v.d.cid) ? cleanRule(v.d, v.author, v.version) ?? [] : []));

/** Sends this account's own rules, and puts back any that have been written over. */
export function publishRules(engine: SyncEngine, spaceId: string, book: LockBook, account: string): boolean {
  let changed = false;
  for (const r of book.rules) {
    if (!account || r.owner !== account) continue;
    const id = ruleId(r.cid), now = engine.get(id), d = now?.data as any;
    if (now && !now.deleted && engine.authorOf(now).toLowerCase() === account && d.e === r.e && JSON.stringify(d.details) === JSON.stringify(r.details)) continue;
    engine.put(spaceId, LOCK_RULE, id, { cid: r.cid, e: r.e, details: r.details, name: r.name });
    changed = true;
  }
  return changed;
}

// ------------------------------------------------- the details themselves

export interface Copy { rec: string; detail: Detail; by: string; v: LockedValue['v']; n: string; b: string }
/** The groups this computer is in, by owner and group ID. */
export type Groups = Map<string, PrivateRoom>;
export const groupFor = (groups: Groups, lock: { owner: string; cid: string } | undefined) => { const g = lock && groups.get(`${lock.owner}|${lock.cid}`); return g && !g.removed ? g : undefined; };

export const STAMP = /^\d{15}-[\w-]{20,60}$/;
export const stampAt = (n: string) => (STAMP.test(n) ? Number(n.slice(0, 15)) : 0);
/** Later than everything it's told about, however wrong this computer's clock is. */
export const stamp = (fp: string, after: string[] = [], now = Date.now()) => `${String(Math.max(now, ...after.map((n) => stampAt(n) + 1))).padStart(15, '0')}-${fp}`;

const copyId = (c: { cid: string; detail: Detail; rec: string; by: string }) => `locked-${c.cid}-${c.detail}-${c.rec}-${c.by}`;
const place = (c: { cid: string; detail: Detail; rec: string; by: string }) => ({ id: `${c.detail}|${c.rec}|${c.by}`, channelId: c.cid });
const okValue = (v: unknown, d: Detail): v is LockedValue['v'] => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= (d === COST ? 500_000 : MAX_NOTE));

const opened = new Map<string, unknown>(); // so each is only decrypted once while Biscuit is open
export async function readCopies(engine: SyncEngine, spaceId: string, locks: Locks, groups: Groups, computers: Computer[]): Promise<Copy[]> {
  const account = new Map(computers.map((c) => [c.fp, c.account])), out: Copy[] = [];
  for (const { id, d, author } of heads(engine, spaceId, LOCKED_VALUE)) {
    if (!isDetail(d.detail) || typeof d.rec !== 'string' || typeof d.by !== 'string' || typeof d.box !== 'string') continue;
    const lock = locks.get(d.detail), group = groupFor(groups, lock);
    // Its writer's own account, and the key as it is now.
    if (!group || d.cid !== lock!.cid || d.kid !== group.kid || id !== copyId(d) || account.get(d.by) !== author) continue;
    const key = `${id} ${d.box}`;
    if (!opened.has(key)) opened.set(key, await openWith(group, 'locked', { ...place(d), kid: d.kid, box: d.box }));
    const x = opened.get(key) as any;
    if (x && okValue(x.v, d.detail) && STAMP.test(x.n) && (x.b === '' || STAMP.test(x.b))) out.push({ rec: d.rec, detail: d.detail, by: d.by, v: x.v, n: x.n, b: x.b });
  }
  return out;
}

/** The latest of each, and another written at the same time by someone who hadn't seen it. */
export function newest(copies: Copy[]): Map<string, Copy & { clash?: LockedValue['clash'] }> {
  const all = new Map<string, Copy[]>();
  for (const c of copies) { const k = valueId(c.detail, c.rec); all.set(k, [...(all.get(k) ?? []), c]); }
  return new Map([...all].map(([k, list]) => {
    const [top, ...rest] = list.sort((a, b) => b.n.localeCompare(a.n) || b.by.localeCompare(a.by));
    // Costs change by themselves as deliveries come in, so the latest simply counts.
    const other = top.detail === COST ? undefined : rest.find((c) => c.n > top.b && c.n !== top.n && c.v !== top.v);
    return [k, { ...top, ...(other ? { clash: { v: other.v, by: other.by, n: other.n } } : {}) }];
  }));
}

export async function writeCopy(engine: SyncEngine, spaceId: string, group: PrivateRoom, key: ChatKey, c: Omit<Copy, 'by'>): Promise<void> {
  const at = { cid: group.channelId, detail: c.detail, rec: c.rec, by: key.fp };
  engine.put(spaceId, LOCKED_VALUE, copyId(at), { ...at, ...(await sealFor(group, 'locked', place(at), { v: c.v, n: c.n, b: c.b })) });
}

/** Takes back this computer's own copies of what's been unlocked, moved to another group or deleted. */
export function dropCopies(engine: SyncEngine, spaceId: string, locks: Locks, fp: string): boolean {
  let changed = false;
  for (const r of engine.list(LOCKED_VALUE)) {
    const d = r.data as any;
    if (r.spaceId !== spaceId || d.by !== fp || r.id !== copyId(d)) continue;
    if (locks.get(d.detail)?.cid === d.cid && !engine.get(d.rec)?.deleted) continue;
    engine.remove(spaceId, LOCKED_VALUE, r.id);
    changed = true;
  }
  return changed;
}

/** The owner's computer takes a locked detail out of the shared record, and again if an edit made elsewhere brings it back. */
export function cleanShared(engine: SyncEngine, spaceId: string, mine: Locks, tidy: (type: string, d: Record<string, unknown>) => Record<string, unknown>): boolean {
  let changed = false;
  if (mine.size) for (const type of LOCKABLE) for (const r of engine.list(type)) {
    if (r.spaceId !== spaceId || r.conflicts.length || tidy(type, r.data) === r.data) continue;
    engine.put(spaceId, type, r.id, tidy(type, r.data));
    changed = true;
  }
  return changed;
}
