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
// A computer that was away can still send something to Everyone that belongs in
// Money. Any computer with both folders moves it across (carryOver).

import { SyncEngine } from './engine';
import { FOLDER_OF } from './folders';
import { LEDGER_SWITCH, SWITCH_ID as LEDGER_SWITCH_ID } from './ledgerSync';
import { DEVICE_CAN } from './lockedDetails';
import { stable } from './tableBridge';
import type { SyncedRecord } from './types';

export const MONEY_FOLDER = 'moneyFolder';
const RECORD_ID = 'money-folder';

/**
 * What Everyone says about Money: that there is one, and who to ask. Never where
 * it is, because anyone who can write here could then point the books at a folder
 * of their own.
 */
export interface MoneyMove { state: 'moving' | 'moved'; ask: string; at: string }

/** `by` is who the storage says wrote it, not who it says to ask. */
export function moneyMove(engine: SyncEngine, spaceId: string): (MoneyMove & { by: string }) | null {
  const r = engine.get(RECORD_ID);
  if (!r || r.spaceId !== spaceId || r.entityType !== MONEY_FOLDER) return null;
  const v = [r, ...r.conflicts].find((x) => !x.deleted && ['moving', 'moved'].includes((x.data as any).state)), d = v?.data as any;
  return v ? { state: d.state, ask: String(d.ask ?? '').slice(0, 80), at: String(d.at ?? ''), by: engine.authorOf({ spaceId, version: v.version }) } : null;
}
/** Takes back what Everyone says about Money. */
export const unsayMove = (engine: SyncEngine) => engine.takeOut(RECORD_ID);
export const sayMove = (engine: SyncEngine, spaceId: string, m: MoneyMove) => { engine.put(spaceId, MONEY_FOLDER, RECORD_ID, { ...m }); };

const isMoney = (kind: string) => FOLDER_OF.get(kind) === 'money';
/**
 * Not copied. Whether the accounts are shared and the two-person rule are set
 * again in Money by whoever makes it, and who confirmed a supplier's bank details
 * counts by who wrote it, so a copy would be worth nothing.
 */
const NOT_COPIED = new Set([LEDGER_SWITCH, 'bankRule', 'bankVote']);
/** Wages stay on the computer that recorded them, whatever an old version of Biscuit did. */
const isWages = (r: Pick<SyncedRecord, 'entityType'>, data: Record<string, unknown>) => r.entityType === 'transaction' && data.category === 'Payroll';

/** Records in Everyone that belong in Money, and still say something. */
export const strays = (everyone: SyncEngine, spaceId: string): SyncedRecord[] =>
  everyone.list(undefined, { includeDeleted: true }).filter((r) => r.spaceId === spaceId && isMoney(r.entityType) && [r, ...r.conflicts].some((v) => !v.deleted));

/** The team's books, as this computer has them: which are still there, and whether the accounts are shared. */
const stillIn = (everyone: SyncEngine, spaceId: string) => strays(everyone, spaceId).filter((r) => [r, ...r.conflicts].every((v) => !v.deleted));
export const accountsStillIn = (everyone: SyncEngine, spaceId: string) => stillIn(everyone, spaceId).some((r) => r.entityType === LEDGER_SWITCH);
export const booksIn = (everyone: SyncEngine, spaceId: string): string[] => stillIn(everyone, spaceId).map((r) => r.id);

/**
 * Whether the books really have gone, whatever the note says. Anyone who can
 * write to Everyone can write the note, and a computer that believed it would
 * put its books away. But a real move takes every one of them out first.
 *
 * `had` is what the team had here before this sync, less anything this computer
 * has just changed itself. Something newer may be from a computer that was away,
 * and is carried across later. With no `had` (someone who's just joined), there's
 * no telling which is which, so everything has to have gone.
 */
export function reallyMoved(everyone: SyncEngine, spaceId: string, had: string[] | null): boolean {
  const here = booksIn(everyone, spaceId);
  if (had) return !had.some((id) => here.includes(id));
  return !here.length && !!everyone.get(LEDGER_SWITCH_ID)?.deleted;
}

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

/** Computers that once wrote something about money here, and haven't said their old files are clean. */
export function notCleaned(everyone: SyncEngine, spaceId: string): { who: string; mine: boolean }[] {
  const clean = new Set(everyone.list(DEVICE_CAN).filter((r) => (r.data as any).clean === true && r.version.endsWith(r.id.slice(4))).map((r) => r.id.slice(4)));
  return everyone.writersOf(spaceId, isMoney).filter((d) => !clean.has(d)).map((d) => ({ who: everyone.authorOf({ spaceId, version: `${'0'.repeat(22)}-${d}` }), mine: d === everyone.deviceId }));
}
