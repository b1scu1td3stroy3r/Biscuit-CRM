// packages/storage/src/inMoney.ts
//
// For a team that keeps its books in a folder of their own (docs/folders-plan.md),
// on a computer that can't open it: whoever's here sees "In Money. Ask Jo" where the
// figures would be, and nothing they do writes to the books.
//
// Half a ledger is worse than none. If this computer wrote entries for its own
// sales, its reports would look real and leave out everyone else's. So the
// invoice says what happened, and somebody who can open Money puts it in the
// books (booksWaiting.ts).
//
// Team sync sets this once a team has moved its books (sync/teamSync.ts).

import { isSample } from './workspace';

/** The tables that only hold what's in Money. Suppliers' bank details and who confirmed them are kept with the settings. */
export const MONEY_TABLES: readonly string[] = ['journalEntries', 'bankLines', 'financialTransactions', 'giftAidClaims', 'projectCosts'];
export const IN_MONEY_EVENT = 'biscuit-in-money';

export interface InMoney {
  /** Who can open it. */
  ask: string;
  /** This computer can open it, and hasn't had all of it yet. Half a ledger is as wrong as none. */
  arriving?: boolean;
}

/**
 * Who to ask, or null if the books are here. It holds even while team sync is
 * paused: what's here is no more complete for that.
 */
export function inMoney(): InMoney | null {
  if (isSample()) return null; // made-up books, and all of them are here
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem('biscuit_team_sync') || 'null');
    // `lost`: it was using them, and the storage has said it can't any more. Hidden from then on, and removed later.
    const away = s?.money ? s.lost ?? s.arriving : s?.inMoney;
    if (!s?.spaceId || !away) return null;
    return { ask: String(away.ask ?? '').trim().slice(0, 80) || 'someone who can open it', ...(s.money && !s.lost ? { arriving: true } : {}) };
  } catch { return null; }
}

export const askFor = (m: InMoney) => (m.arriving ? 'The books are on their way.' : `In Money. Ask ${m.ask}.`);

/** For what can't be done without the books. Throws in words a person can act on. */
export function needBooks(what = 'This needs the books'): void {
  const m = inMoney();
  if (m) throw new Error(m.arriving ? `${what}, which are still on their way to this computer. Try again once they’re here.` : `${what}, which are in Money. Ask ${m.ask}.`);
}
