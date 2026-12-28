// packages/storage/src/taxReport.ts
//
// What was charged and paid at each of a business's own tax rates, from the books.
// Totals to work from, not a tax return: Biscuit doesn't know any country's return.

import type { JournalEntry } from './db';
import { toIsoDate } from './dates';
import { ownTax, splitTax } from './taxRates';
import { accountCode, taxLabel, VatCode } from './vat';

export interface TaxLine { tax: string; pct: number; charged: number; back: number }
export interface RateRow { code: VatCode; label: string; /** Before tax. */ sales: number; bought: number; parts: TaxLine[] }
export interface TaxReport { rows: RateRow[]; /** Every tax by name, whatever rate it was part of. */ taxes: { tax: string; charged: number; back: number }[]; sales: number; charged: number; back: number; /** Sales or costs that nobody gave a rate. */ unknown: number; undated: number }

const cents = (n: unknown) => Math.round((Number(n) || 0) * 100);

/** Dates as YYYY-MM-DD, both included. Credit notes and refunds take off. */
export function taxReport(entries: Partial<JournalEntry>[], from: string, to: string): TaxReport {
  const rows = new Map<VatCode, { sales: number; bought: number; charged: number[]; back: number[] }>();
  let unknown = 0, undated = 0;
  const row = (code: VatCode) => { const n = ownTax(code)?.parts.length ?? 0, r = rows.get(code) ?? { sales: 0, bought: 0, charged: Array(n).fill(0), back: Array(n).fill(0) }; rows.set(code, r); return r; };
  for (const e of entries) {
    const day = toIsoDate(e.entryDate);
    if (!day) { undated++; continue; }
    if (day < from || day > to) continue;
    const cr = accountCode(e.creditAccount), dr = accountCode(e.debitAccount), amount = cents(e.amount), code = e.vatCode as VatCode | undefined;
    const sale = cr.startsWith('4') ? 1 : dr.startsWith('4') ? -1 : 0, cost = /^[5-8]/.test(dr) ? 1 : /^[5-8]/.test(cr) ? -1 : 0;
    if (!code) { if (sale || cost) unknown++; continue; }
    if (code === 'outside_scope') continue;
    if (sale) row(code).sales += sale * amount;
    if (cost) row(code).bought += cost * amount;
    const t = ownTax(code);
    if (!t) continue;
    const net = Math.max(0, cents(e.grossAmount) - amount);
    if (cr === '2200' || dr === '2200') splitTax(net, amount, t).forEach((x, i) => { row(code).charged[i] += (cr === '2200' ? 1 : -1) * x; });
    if (cr === '2201' || dr === '2201') {
      // Only the taxes that can be claimed are in this account.
      const can = t.parts.map((p, i) => ({ p, i })).filter(({ p }) => p.back), whole = can.reduce((n, { p }) => n + p.pct, 0);
      let left = amount;
      can.forEach(({ p, i }, k) => { const x = k === can.length - 1 ? left : Math.round((amount * p.pct) / (whole || 1)); left -= x; row(code).back[i] += (dr === '2201' ? 1 : -1) * x; });
    }
  }
  const out = [...rows].map(([code, r]): RateRow => ({ code, label: taxLabel(code), sales: r.sales / 100, bought: r.bought / 100, parts: (ownTax(code)?.parts ?? []).map((p, i) => ({ tax: p.name, pct: p.pct, charged: r.charged[i] / 100, back: r.back[i] / 100 })) }))
    .sort((a, b) => Number(!ownTax(a.code)) - Number(!ownTax(b.code)) || a.label.localeCompare(b.label));
  const by = new Map<string, { charged: number; back: number }>();
  for (const r of out) for (const p of r.parts) { const x = by.get(p.tax) ?? { charged: 0, back: 0 }; x.charged += cents(p.charged); x.back += cents(p.back); by.set(p.tax, x); }
  const add = (f: (r: RateRow) => number) => out.reduce((t, r) => t + cents(f(r)), 0) / 100;
  return { rows: out, taxes: [...by].map(([tax, x]) => ({ tax, charged: x.charged / 100, back: x.back / 100 })).sort((a, b) => a.tax.localeCompare(b.tax)), sales: add((r) => r.sales), charged: add((r) => r.parts.reduce((t, p) => t + cents(p.charged), 0) / 100), back: add((r) => r.parts.reduce((t, p) => t + cents(p.back), 0) / 100), unknown, undated };
}

export const taxReportRows = (r: TaxReport): (string | number)[][] => [
  ['Rate', 'Tax', '%', 'Sales before tax', 'Tax charged', 'Bought before tax you claim', 'Tax to claim back'],
  ...r.rows.flatMap((x) => (x.parts.length ? x.parts.map((p, i) => [x.label, p.tax, p.pct, i ? '' : x.sales, p.charged, i ? '' : x.bought, p.back]) : [[x.label, '', '', x.sales, '', x.bought, '']])),
];
