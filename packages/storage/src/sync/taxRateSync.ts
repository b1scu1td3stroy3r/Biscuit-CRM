// packages/storage/src/sync/taxRateSync.ts
//
// A team's tax rates (taxRates.ts), so everyone chooses from the same list. What
// each one means is in its code, so an invoice is right even on a computer that
// hasn't had the list yet.

import { ukTax } from '../homeCurrency';
import { cleanRates, OwnCode, taxRates, TaxRate, TaxRates } from '../taxRates';
import { keepRates, RATES_NEW } from '../taxRateStore';
import type { SyncEngine } from './engine';
import { stable } from './tableBridge';

export const TAX_RATES = 'taxRates';
const RECORD_ID = 'business-tax-rates';
const pending = () => { try { return !!globalThis.localStorage?.getItem(RATES_NEW); } catch { return false; } };
export const ratesTold = () => { try { globalThis.localStorage?.removeItem(RATES_NEW); } catch { /* nothing kept */ } };
const theirs = (engine: SyncEngine, spaceId: string) => { const r = engine.get(RECORD_ID); return r && r.spaceId === spaceId && !r.deleted ? cleanRates(r.data) : null; };

/** A computer joining a space that has rates takes them, not the other way round. */
export function joinRates(engine: SyncEngine, spaceId: string) { if (theirs(engine, spaceId)) ratesTold(); }
/**
 * Two people changed the list while apart. Every rate either of them has is kept. What
 * each says about one counts if they changed it from how it was, and stopping one wins
 * over putting it back. The same on every computer, whatever order the versions come in.
 */
export function mergeRates(before: Record<string, unknown> | null, versions: Record<string, unknown>[]): Record<string, unknown> {
  const was = before && cleanRates(before), all = versions.map(cleanRates).sort((a, b) => stable(a).localeCompare(stable(b)));
  const state = (r: TaxRates | null, code: string) => { const x = r?.list.find((y) => y.code === code); return x && (x.off ? 'off' : 'on'); };
  const list = [...new Set([...(was?.list ?? []), ...all.flatMap((r) => r.list)].map((x) => x.code))].map((code): TaxRate => {
    const old = state(was, code), said = all.map((r) => state(r, code)).filter(Boolean), changed = said.filter((s) => s !== old);
    return (changed.length ? changed.includes('off') : old === 'off') ? { code, off: true } : { code };
  });
  const on = (c: OwnCode | null) => list.some((x) => x.code === c && !x.off), picks = all.map((r) => r.usual);
  const usual = picks.filter((c) => c !== was?.usual).find(on) ?? (picks.includes(null) && was?.usual ? null : picks.find(on)) ?? null;
  return cleanRates({ list, usual }) as unknown as Record<string, unknown>;
}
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
