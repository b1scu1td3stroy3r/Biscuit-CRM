// packages/storage/src/sync/moneyFolder.ts
//
// Moves a team's books out of the folder everyone can open and into one of their
// own (docs/folders-plan.md, step 6). The order is what keeps it safe:
//
//   1. Everyone is told it's starting, and stops sending or taking the books.
//   2. They're copied into Money, and read back from the storage.
//   3. Only then are they taken out of Everyone, and everyone's told it's done.
//   4. Each computer cleans its own old files, which still have the words in.
//
// Until 3, everything is still in Everyone. After it, everything is in Money.
//
// Anyone who can write to Everyone can write that note, so it's never enough to
// lose the books over. If they're still in Everyone, it's false or it isn't
// finished, and nothing's dropped. And whoever does the accounts keeps a hidden
// copy until they say they're happy, because a forger could empty Everyone too.
//
// A computer that was away can still send something to Everyone that belongs in
// Money. Any computer with both folders moves it across (carryOver).

import { SyncEngine, type SyncReport } from './engine';
import { FOLDER_OF } from './folders';
import { LEDGER_SWITCH } from './ledgerSync';
import { DEVICE_CAN } from './lockedDetails';
import { stable } from './tableBridge';
import type { SyncedRecord } from './types';

export const MONEY_FOLDER = 'moneyFolder';
const RECORD_ID = 'money-folder';
/** In Money itself, to say what it's for. */
export const MONEY_MARK = 'booksOnly';
const BOOKS_ONLY = 'books-only';

/**
 * What Everyone says about Money: that there is one, and who to ask. Never where
 * it is, because anyone who can write here could then point the books at a folder
 * of their own.
 */
export interface MoneyMove { state: 'moving' | 'moved'; ask: string; at: string }

export function moneyMove(engine: SyncEngine, spaceId: string): MoneyMove | null {
  const r = engine.get(RECORD_ID), d = r?.data as any;
  return r && r.spaceId === spaceId && r.entityType === MONEY_FOLDER && !r.deleted && (d.state === 'moving' || d.state === 'moved') ? { state: d.state, ask: String(d.ask ?? '').slice(0, 80), at: String(d.at ?? '') } : null;
}
/** Whether somebody has said the move is off. Not the same as nobody ever having said it was on. */
export const calledOff = (engine: SyncEngine, spaceId: string): boolean => { const r = engine.get(RECORD_ID); return !!r && r.spaceId === spaceId && r.entityType === MONEY_FOLDER && r.deleted; };
export const calledOffAt = (engine: SyncEngine): string | null => { const r = engine.get(RECORD_ID); return r?.deleted ? r.version : null; };
/** Who the storage says wrote it, whatever name it gives. */
export const movedBy = (engine: SyncEngine, spaceId: string): string => { const r = engine.get(RECORD_ID); return r && r.spaceId === spaceId ? engine.authorOf(r) : ''; };
export const callOff = (engine: SyncEngine, spaceId: string) => { if (moneyMove(engine, spaceId)) engine.remove(spaceId, MONEY_FOLDER, RECORD_ID); };
/** A folder made for a team's books. It can't be the one everyone uses: what they did would go where most can't see it. */
export const onlyBooks = (engine: SyncEngine, spaceId: string): boolean => { const r = engine.get(BOOKS_ONLY); return !!r && r.spaceId === spaceId && !r.deleted && r.entityType === MONEY_MARK && engine.list().every((x) => x.spaceId !== spaceId || isMoney(x.entityType)); }; // so writing one in Everyone keeps nobody out
export const markBooks = (engine: SyncEngine, spaceId: string) => { if (!onlyBooks(engine, spaceId)) engine.put(spaceId, MONEY_MARK, BOOKS_ONLY, { on: true }); };
export const sayMove = (engine: SyncEngine, spaceId: string, m: MoneyMove) => { engine.put(spaceId, MONEY_FOLDER, RECORD_ID, { ...m }); };

const isMoney = (kind: string) => FOLDER_OF.get(kind) === 'money';
/**
 * Not copied. Whether the accounts are shared and the two-person rule are set
 * again in Money by whoever makes it, and who confirmed a supplier's bank details
 * counts by who wrote it, so a copy would be worth nothing.
 */
const NOT_COPIED = new Set([LEDGER_SWITCH, MONEY_MARK, 'bankRule', 'bankVote']);
/** Wages stay on the computer that recorded them, whatever an old version of Biscuit did. */
const isWages = (r: Pick<SyncedRecord, 'entityType'>, data: Record<string, unknown>) => r.entityType === 'transaction' && data.category === 'Payroll';

/** Records in Everyone that belong in Money, and still say something. */
export const strays = (everyone: SyncEngine, spaceId: string): SyncedRecord[] =>
  everyone.list(undefined, { includeDeleted: true }).filter((r) => r.spaceId === spaceId && isMoney(r.entityType) && [r, ...r.conflicts].some((v) => !v.deleted));

/**
 * Makes sure Money says everything Everyone does. Where it says something
 * different (someone changed a bill here while they were away), both are kept
 * and a person chooses. Returns how many it wrote.
 */
export function carryOver(everyone: SyncEngine, from: string, money: SyncEngine, to: string): number {
  let wrote = 0;
  for (const r of strays(everyone, from)) {
    if (NOT_COPIED.has(r.entityType)) continue;
    for (const v of [r, ...r.conflicts].filter((x) => !x.deleted && !isWages(r, x.data)).sort((a, b) => a.version.localeCompare(b.version))) {
      const there = money.get(r.id);
      if (there && [there, ...there.conflicts].some((h) => !h.deleted && stable(h.data) === stable(v.data))) continue;
      // Built on nothing that's in Money, so it can't quietly replace what is.
      money.put(to, r.entityType, r.id, v.data, there ? { basedOn: `from-${r.id}` } : {});
      wrote++;
    }
  }
  return wrote;
}

/** What Everyone has that Money, as just read back from the storage, doesn't. */
export function notThere(everyone: SyncEngine, from: string, readBack: SyncEngine): number {
  return strays(everyone, from).filter((r) => {
    if (NOT_COPIED.has(r.entityType)) return false;
    const there = readBack.get(r.id), has = there ? [there, ...there.conflicts].filter((h) => !h.deleted).map((h) => stable(h.data)) : [];
    return [r, ...r.conflicts].some((v) => !v.deleted && !isWages(r, v.data) && !has.includes(stable(v.data)));
  }).length;
}

/** Takes them out of Everyone. Only once Money has them. */
export function takeOut(everyone: SyncEngine, from: string): number {
  const all = strays(everyone, from);
  for (const r of all) everyone.takeOut(r.id);
  return all.length;
}

/** Since when the storage has said this computer can't open Money, who to ask, and when each colleague had last said they could. */
export interface Lost { since: string; ask: string; saw: Record<string, string> }
export const REMOVE_AFTER_MS = 24 * 60 * 60_000;
/** Longer if something never reached the team, so there's time to write it down. */
export const UNSENT_AFTER_MS = 8 * REMOVE_AFTER_MS;

/**
 * Whether the storage has clearly said no, rather than not answered. A dropped
 * connection isn't being taken out, and nor is being able to look but not write.
 */
export const refused = (report: SyncReport, spaceId: string): boolean => {
  const e = report.errors[spaceId];
  return !!e && (e.kind === 'not_found' || (e.kind === 'permission_denied' && !/\(401\)$/.test(e.message))) && !report.begun?.includes(spaceId);
};

/**
 * Whether to take the books off this computer. The storage says the same thing
 * for a folder that's been deleted by mistake, and then these could be the last
 * copies. So it waits until a colleague's computer has opened Money since.
 */
export function timeToRemove(lost: Lost, open: { deviceId: string; at: string }[], me: string, unsent: number, now = Date.now()): boolean {
  const since = Date.parse(lost.since);
  if (!(now - since >= (unsent ? UNSENT_AFTER_MS : REMOVE_AFTER_MS))) return false;
  return open.some((o) => o.deviceId !== me && o.at !== lost.saw[o.deviceId] && Date.parse(o.at) > since);
}

/** Computers that once wrote something about money here, and haven't said their old files are clean. */
export function notCleaned(everyone: SyncEngine, spaceId: string): { who: string; mine: boolean }[] {
  const clean = new Set(everyone.list(DEVICE_CAN).filter((r) => (r.data as any).clean === true && r.version.endsWith(r.id.slice(4))).map((r) => r.id.slice(4)));
  return everyone.writersOf(spaceId, isMoney).filter((d) => !clean.has(d)).map((d) => ({ who: everyone.authorOf({ spaceId, version: `${'0'.repeat(22)}-${d}` }), mine: d === everyone.deviceId }));
}
