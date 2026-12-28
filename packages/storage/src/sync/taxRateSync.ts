// packages/storage/src/sync/taxRateSync.ts
//
// A team's tax rates (taxRates.ts), so everyone chooses from the same list. What
// each one means is in its code, so an invoice is right even on a computer that
// hasn't had the list yet.

import { ukTax } from '../homeCurrency';
import { cleanRates, taxRates } from '../taxRates';
import { keepRates, RATES_NEW } from '../taxRateStore';
import type { SyncEngine } from './engine';

export const TAX_RATES = 'taxRates';
const RECORD_ID = 'business-tax-rates';
const pending = () => { try { return !!globalThis.localStorage?.getItem(RATES_NEW); } catch { return false; } };
export const ratesTold = () => { try { globalThis.localStorage?.removeItem(RATES_NEW); } catch { /* nothing kept */ } };
const theirs = (engine: SyncEngine, spaceId: string) => { const r = engine.get(RECORD_ID); return r && r.spaceId === spaceId && !r.deleted ? cleanRates(r.data) : null; };

/** A computer joining a space that has rates takes them, not the other way round. */
export function joinRates(engine: SyncEngine, spaceId: string) { if (theirs(engine, spaceId)) ratesTold(); }
/** Before a sync: shares a change made here. Rates only the team has are kept. */
export function sendRates(engine: SyncEngine, spaceId: string) {
  if (ukTax() || !pending()) return;
  const mine = taxRates(), team = theirs(engine, spaceId);
  engine.put(spaceId, TAX_RATES, RECORD_ID, cleanRates({ list: [...mine.list, ...(team?.list ?? [])], usual: mine.usual }) as unknown as Record<string, unknown>);
  ratesTold();
}
/** After one: takes the team's. */
export async function takeRates(engine: SyncEngine, spaceId: string): Promise<void> {
  const team = theirs(engine, spaceId);
  if (ukTax() || pending() || !team || JSON.stringify(team) === JSON.stringify(taxRates())) return;
  await keepRates(team, true);
}
