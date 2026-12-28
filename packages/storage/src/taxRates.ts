// packages/storage/src/taxRates.ts
//
// Tax rates a business outside the UK types in itself: GST, HST, sales tax or VAT.
// Biscuit does the sums. It never says what anyone should charge, or on what.
//
// A rate's whole meaning is in its code, which is what a line on an invoice keeps:
//
//   own:Ontario HST|HST=13+
//   own:Vancouver|GST=5+|PST=7        two taxes on one sale
//
// "+" is one the business can claim back on what it buys. So an invoice says the
// same thing for good, on any computer, whatever happens to the list of rates. To
// change a rate, stop using it and add another.

import { here } from './country';
import type { VatCode } from './vat';

export type OwnCode = `own:${string}`;
export interface TaxPart { name: string; pct: number; back: boolean }
export interface OwnTax { name: string; parts: TaxPart[]; rate: number }
/** `usual` is what new lines start on. `off` is one that isn't used any more. */
export interface TaxRate { code: OwnCode; off?: true }
export interface TaxRates { list: TaxRate[]; usual: OwnCode | null }

export const TAX_KEY = 'biscuit_tax_rates';
export const MAX_RATES = 60, MAX_PARTS = 4;
const PART = /^([^|=]{1,20})=(\d{1,3}(?:\.\d{1,4})?)(\+?)$/;
/** Ten-thousandths of a percent, so nothing's lost: New York City's is 8.875%. */
const fine = (pct: number) => Math.round(pct * 10_000);
const tidy = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}|=<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

const read = new Map<string, OwnTax | null>();
/** What a code means, or null if it isn't one of these. */
export function ownTax(code: unknown): OwnTax | null {
  if (typeof code !== 'string' || !code.startsWith('own:') || code.length > 200) return null;
  if (read.has(code)) return read.get(code)!;
  const [name, ...rest] = code.slice(4).split('|'), parts = rest.map((p) => PART.exec(p));
  const good = !!name && name === tidy(name, 40) && rest.length >= 1 && rest.length <= MAX_PARTS && parts.every((m) => m && Number(m[2]) <= 100);
  const list = good ? parts.map((m) => ({ name: m![1], pct: Number(m![2]), back: m![3] === '+' })) : [];
  const out = good ? { name, parts: list, rate: list.reduce((t, p) => t + fine(p.pct), 0) / 10_000 } : null;
  if (read.size > 5000) read.clear();
  read.set(code, out);
  return out;
}

export function rateProblem(name: string, parts: { name: string; pct: number }[]): string | null {
  if (!tidy(name, 40)) return 'Give the rate a name, such as the place it’s for.';
  if (!parts.length || parts.length > MAX_PARTS) return `A rate can have up to ${MAX_PARTS} taxes in it.`;
  if (parts.some((p) => !tidy(p.name, 20))) return 'Say what each tax is called, as it should show on an invoice.';
  if (parts.some((p) => !Number.isFinite(p.pct) || p.pct < 0 || p.pct > 100)) return 'Each tax is a percentage from 0 to 100.';
  if (parts.some((p) => Math.abs(p.pct * 10_000 - fine(p.pct)) > 1e-6)) return 'A percentage can have up to 4 decimal places.';
  if (new Set(parts.map((p) => tidy(p.name, 20).toLowerCase())).size < parts.length) return 'Two of the taxes have the same name.';
  return null;
}
export function makeCode(name: string, parts: TaxPart[]): OwnCode {
  const problem = rateProblem(name, parts);
  if (problem) throw new Error(problem);
  return `own:${tidy(name, 40)}|${parts.map((p) => `${tidy(p.name, 20)}=${fine(p.pct) / 10_000}${p.back ? '+' : ''}`).join('|')}`;
}
/** "Ontario HST 13%" */
export const ownLabel = (t: OwnTax) => `${t.name} ${t.rate}%`;

// ------------------------------------------------------------------ the sums, in cents

/** Each tax on a price before tax, each rounded by itself, because each is paid over by itself. */
const onNet = (net: number, t: OwnTax) => t.parts.map((p) => Math.sign(net) * Math.round((Math.abs(net) * fine(p.pct)) / 1_000_000));
export const taxOnNet = (net: number, t: OwnTax) => onNet(net, t).reduce((a, b) => a + b, 0);
/** The tax inside a price that includes it. */
export const taxInGross = (gross: number, t: OwnTax) => Math.sign(gross) * Math.round((Math.abs(gross) * fine(t.rate)) / (1_000_000 + fine(t.rate)));
/** An amount of tax, as what's for each. When it isn't quite what the rates make it, it's shared out, and always adds up. */
export function splitTax(net: number, tax: number, t: OwnTax): number[] {
  const exact = onNet(net, t);
  if (exact.reduce((a, b) => a + b, 0) === tax || !t.rate) return exact;
  let left = tax;
  return t.parts.map((p, i) => { const x = i === t.parts.length - 1 ? left : Math.round((tax * fine(p.pct)) / fine(t.rate)); left -= x; return x; });
}
/** How much of the tax on something bought can be claimed back. The rest is part of what it cost. */
export const taxBack = (net: number, tax: number, t: OwnTax) => splitTax(net, tax, t).reduce((a, x, i) => a + (t.parts[i].back ? x : 0), 0);

// ------------------------------------------------------------------ this company's list

/** Fit to use, whoever it came from. */
export function cleanRates(raw: unknown): TaxRates {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { list?: unknown; usual?: unknown }, seen = new Set<string>();
  const list = (Array.isArray(r.list) ? r.list : []).flatMap((x: any): TaxRate[] => (ownTax(x?.code) && !seen.has(x.code) ? (seen.add(x.code), [{ code: x.code, ...(x.off === true ? { off: true as const } : {}) }]) : [])).slice(0, MAX_RATES);
  return { list, usual: list.some((x) => x.code === r.usual && !x.off) ? (r.usual as OwnCode) : null };
}
let mine: TaxRates = (() => { try { return cleanRates(JSON.parse(globalThis.localStorage?.getItem(TAX_KEY) || '{}')); } catch { return cleanRates(null); } })();
const watching = new Set<() => void>();
/** Runs when the list changes, for what's worked out from it (vat.ts). */
export const onRates = (f: () => void) => { watching.add(f); };
export const taxRates = (): TaxRates => mine;
export const liveRates = (): OwnCode[] => mine.list.filter((r) => !r.off).map((r) => r.code);
/** Only for the screen that changes them, team sync, and tests. */
export function setRates(r: TaxRates) {
  mine = cleanRates(r);
  try { if (mine.list.length) globalThis.localStorage?.setItem(TAX_KEY, JSON.stringify(mine)); else globalThis.localStorage?.removeItem(TAX_KEY); } catch { /* storage blocked */ }
  watching.forEach((f) => f());
}

/** The rate somebody else's percentage means: one of the business's own, or one made from what they called it. */
export function codeForPercent(pct: number, called = 'Imported'): VatCode {
  if (!(pct > 0) || pct > 100) return 'exempt';
  const near = liveRates().find((c) => Math.abs(ownTax(c)!.rate - pct) < 0.02);
  return near ?? makeCode(tidy(called, 40) || 'Imported', [{ name: tidy(here().taxWord, 20) || 'Tax', pct: Math.round(pct * 100) / 100, back: false }]);
}
/** For tax typed from a supplier's bill: the business's rate that makes it, if one does and some can be claimed back. */
export function codeForBought(net: number, tax: number): VatCode {
  const c = Math.round(net * 100), v = Math.round(tax * 100);
  const all = mine.usual ? [mine.usual, ...liveRates()] : liveRates();
  return (v > 0 && all.find((k) => { const t = ownTax(k)!; return t.parts.some((p) => p.back && p.pct > 0) && Math.abs(taxOnNet(c, t) - v) < 5; })) || 'exempt';
}
