// packages/storage/src/sync/taxRateSync.ts
//
// A team's tax rates (taxRates.ts), so everyone chooses from the same list. What
// each one means is in its code, so an invoice is right even on a computer that
// hasn't had the list yet.

import { ukTax } from '../homeCurrency';
import { cleanRates, OwnCode, taxRates, TaxRate, TaxRates } from '../taxRates';
import { keepRates, RATES_NEW } from '../taxRateStore';
import type { SyncEngine } from './engine';
import { saveOver, View } from './whoChanged';

export const TAX_RATES = 'taxRates' as const;
const RECORD_ID = 'business-tax-rates';
const pending = () => { try { return !!globalThis.localStorage?.getItem(RATES_NEW); } catch { return false; } };
export const ratesTold = () => { try { globalThis.localStorage?.removeItem(RATES_NEW); } catch { /* nothing kept */ } };

/** `at`: when each rate was last added, stopped or put back. `usualAt`: when the usual one was chosen. Lists from before these were kept have neither. */
export interface SharedRates extends TaxRates { at: Record<string, string>; usualAt: string; by: string }
export function readRates(d: any): SharedRates {
  const clean = cleanRates(d), at: Record<string, string> = {};
  for (const { code } of clean.list) if (d?.at && typeof d.at === 'object' && Object.hasOwn(d.at, code) && typeof d.at[code] === 'string') at[code] = d.at[code];
  return { ...clean, at, usualAt: typeof d?.usualAt === 'string' ? d.usualAt : '', by: String(d?.by ?? '') };
}

/** A computer joining a space that has rates takes them, not the other way round. */
export function joinRates(engine: SyncEngine, spaceId: string) { const r = engine.get(RECORD_ID); if (r && r.spaceId === spaceId && !r.deleted && cleanRates(r.data).list.length) ratesTold(); }

/**
 * Several people's lists, read as one. Every rate any of them has is there. What was
 * last said about each counts, and if nobody knows when, stopping one wins. The same
 * on every computer, whatever order they come in.
 */
export function mergeRates(all: Record<string, unknown>[]): SharedRates {
  const lists = all.map(readRates), at: Record<string, string> = {}, off = new Map<string, boolean>();
  for (const r of lists) for (const x of r.list) {
    const t = r.at[x.code] ?? '', had = off.has(x.code), was = at[x.code] ?? '';
    if (had && t < was) continue;
    off.set(x.code, had && t === was ? !!x.off || off.get(x.code)! : !!x.off);
    if (t) at[x.code] = t;
  }
  const list = [...off].sort(([a], [b]) => (at[a] ?? '').localeCompare(at[b] ?? '') || a.localeCompare(b)).map(([code, o]): TaxRate => (o ? { code: code as OwnCode, off: true } : { code: code as OwnCode }));
  const newest = [...lists].sort((a, b) => b.usualAt.localeCompare(a.usualAt) || String(b.usual ?? '').localeCompare(String(a.usual ?? '')))[0];
  return readRates({ list, usual: newest?.usual ?? null, at, usualAt: newest?.usualAt ?? '', by: newest?.by ?? '' });
}

/** Before a sync: shares a change made here, dated, on top of what the team had. Rates only the team has are kept. */
export function sendRates(engine: SyncEngine, spaceId: string, by: string, view: View) {
  if (ukTax() || !pending()) return;
  const mine = taxRates(), team = view.data ? readRates(view.data) : null, now = Date.now();
  const later = (t = '') => { const n = Date.parse(t); return new Date(Number.isNaN(n) ? now : Math.max(now, n + 1)).toISOString(); };
  const was = new Map(team?.list.map((r) => [r.code, r])), at = { ...team?.at };
  for (const r of mine.list) if (!was.has(r.code) || !!was.get(r.code)!.off !== !!r.off) at[r.code] = later(at[r.code]);
  const here = new Set(mine.list.map((r) => r.code)), moved = !team || team.usual !== mine.usual;
  saveOver(engine, spaceId, TAX_RATES, view, { list: [...mine.list, ...(team?.list ?? []).filter((r) => !here.has(r.code))], usual: mine.usual, at, usualAt: moved ? later(team?.usualAt) : team!.usualAt, by });
  ratesTold();
}
/** After one: takes the team's. */
export async function takeRates(view: View): Promise<void> {
  if (ukTax() || pending() || !view.data) return;
  const team = cleanRates(view.data), same = (r: TaxRates) => JSON.stringify([[...r.list].map((x) => [x.code, !!x.off]).sort(), r.usual]);
  if (same(team) !== same(taxRates())) await keepRates(team, true);
}
