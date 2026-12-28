// packages/storage/src/sync/homeCurrencySync.ts
//
// Everyone in a shared space has to keep the books in the same currency, or one
// person's 100 pounds is another's 100 euros. The same goes for the country, which
// decides the tax and how dates are read. So this is settled before a single
// record goes either way.
//
// A space that doesn't say is in pounds, as every one was before 28 December 2026.

import { booksDiffer, chosenCountry, country, countryInfo, isCountry, setCountry, Where } from '../country';
import { home, HOME_CURRENCIES, setHome } from '../homeCurrency';
import { hasAmounts, HOME_EVENT, keepCountry, keepHome } from '../homeCurrencyStore';
import type { SyncEngine } from './engine';

export const HOME_CURRENCY = 'homeCurrency';
const RECORD_ID = 'business-home-currency';

export function spaceCurrency(engine: SyncEngine, spaceId: string): string {
  const r = engine.get(RECORD_ID), c = r && r.spaceId === spaceId && !r.deleted ? String((r.data as { currency?: unknown }).currency) : 'GBP';
  return (HOME_CURRENCIES as readonly string[]).includes(c) ? c : 'GBP';
}

/** Where the space's company is. Null if it's in another currency and has never said. */
export function spaceCountry(engine: SyncEngine, spaceId: string): Where | null {
  const r = engine.get(RECORD_ID), c = r && r.spaceId === spaceId && !r.deleted ? (r.data as { country?: unknown }).country : undefined;
  return isCountry(c) ? c : spaceCurrency(engine, spaceId) === 'GBP' ? 'GB' : null;
}

const say = (c: Where) => (c === 'XX' ? 'a country Biscuit doesn’t know' : c === 'GB' || c === 'US' ? `the ${countryInfo(c).name}` : countryInfo(c).name.replace(/^Republic/, 'the Republic'));
const elsewhere = (team: Where) => new Error(`This space is for a company in ${say(team)}, and this company is in ${say(country())}, so nothing was shared. Each company needs a space of its own.`);
const differs = (team: string) => new Error(`This space keeps its books in ${team}, and this company keeps them in ${home()}, so nothing was shared. Each company needs a space in its own currency.`);

/** Stops if the space and this company don't agree. */
export function checkCurrency(engine: SyncEngine, spaceId: string) {
  const team = spaceCurrency(engine, spaceId);
  if (team !== home()) throw differs(team);
  const where = spaceCountry(engine, spaceId);
  if (where && booksDiffer(where, country())) throw elsewhere(where);
}

/**
 * The first time a computer uses a space, once what's in it has arrived. A new
 * space takes this company's currency and country. A company with no amounts yet
 * takes the space's: that's a colleague joining.
 */
export async function joinCurrency(engine: SyncEngine, spaceId: string): Promise<void> {
  const team = spaceCurrency(engine, spaceId);
  const where = spaceCountry(engine, spaceId), moves = !!where && where !== country();
  if (team === home() && !moves) return;
  if (!engine.list(undefined, { includeDeleted: true }).some((r) => r.spaceId === spaceId)) {
    engine.put(spaceId, HOME_CURRENCY, RECORD_ID, { currency: home(), ...(chosenCountry() ? { country: chosenCountry() } : {}) });
    return;
  }
  if (await hasAmounts()) {
    if (team !== home()) throw differs(team);
    if (booksDiffer(where!, country())) throw elsewhere(where!);
  }
  if (team !== home()) { await keepHome(team); setHome(team); }
  if (moves) { await keepCountry(where!); setCountry(where!); }
  globalThis.dispatchEvent?.(new Event(HOME_EVENT)); // the page loads again, for labels already on it
}
