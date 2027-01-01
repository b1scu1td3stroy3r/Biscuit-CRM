// packages/storage/src/reports.ts
//
// Profit and loss, and the balance sheet, account by account, with whichever
// periods someone wants side by side.

import { locale } from './country';
import type { JournalEntry } from './db';
import { toIsoDate } from './dates';
import { addDays } from './invoicing';
import { accountCode, sayAccount } from './vat';

export interface Column { label: string; from: string; to: string }
export interface ReportRow { kind: 'heading' | 'account' | 'total'; label: string; code?: string; values: number[] }
export type Layout = 'months' | 'quarters' | 'years' | 'compare';

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const short = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' });
const plusYear = (d: string, n: number) => { const [y, m, day] = d.split('-').map(Number); const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate(); return iso(y + n, m - 1, Math.min(day, last)); };

/** The periods to show, for a business year that starts on `start`. Nothing in the future gets a column. */
export function columnsFor(layout: Layout, start: string, today: string): Column[] {
  const [y, m, d] = start.split('-').map(Number);
  const year = (n: number): Column => { const from = plusYear(start, n); return { label: `Year from ${short(from, { day: 'numeric', month: 'short', year: 'numeric' })}`, from, to: addDays(plusYear(start, n + 1), -1) }; };
  if (layout === 'years') return [-2, -1, 0].map(year);
  if (layout === 'compare') return [{ ...year(0), label: 'This year so far', to: today }, { label: 'Same dates last year', from: plusYear(start, -1), to: plusYear(today, -1) }];
  const step = layout === 'months' ? 1 : 3, out: Column[] = [];
  for (let i = 0; i < 12; i += step) {
    const from = iso(y, m - 1 + i, d);
    if (from > today) break;
    const to = addDays(iso(y, m - 1 + i + step, d), -1);
    out.push({ label: step === 1 ? short(from, { month: 'short', year: '2-digit' }) : `${short(from, { month: 'short' })} to ${short(to, { month: 'short', year: '2-digit' })}`, from, to });
  }
  return out;
}

function sums(entries: Partial<JournalEntry>[], columns: Column[], pick: (code: string) => boolean): Map<string, { account: string; values: number[] }> {
  const by = new Map<string, { account: string; values: number[] }>();
  for (const e of entries) {
    const date = toIsoDate(e.entryDate);
    if (!date || !e.debitAccount || !e.creditAccount) continue;
    columns.forEach((c, i) => {
      if (date < c.from || date > c.to) return;
      for (const [account, sign] of [[e.debitAccount!, 1], [e.creditAccount!, -1]] as const) {
        const code = accountCode(account) || account;
        if (!pick(code)) continue;
        const r = by.get(code) ?? { account, values: columns.map(() => 0) };
        r.values[i] += sign * pence(e.amount);
        by.set(code, r);
      }
    });
  }
  return by;
}

const pounds = (v: number[]) => v.map((n) => n / 100 || 0);
function section(label: string, data: Map<string, { account: string; values: number[] }>, test: RegExp, sign: 1 | -1, n: number): { rows: ReportRow[]; total: number[] } {
  const mine = [...data].filter(([code, r]) => test.test(code) && r.values.some((v) => v !== 0)).sort(([a], [b]) => a.localeCompare(b));
  const total = Array.from({ length: n }, (_, i) => mine.reduce((t, [, r]) => t + sign * r.values[i], 0));
  if (!mine.length) return { rows: [], total };
  return { total, rows: [{ kind: 'heading', label, values: [] }, ...mine.map(([code, r]): ReportRow => ({ kind: 'account', label: sayAccount(r.account).replace(/^\s*\d+\s*/, ''), code, values: pounds(r.values.map((v) => sign * v)) })), { kind: 'total', label: `Total ${label.toLowerCase()}`, values: pounds(total) }] };
}
const less = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);

export function profitReport(entries: Partial<JournalEntry>[], columns: Column[]): ReportRow[] {
  const data = sums(entries, columns, (c) => /^[4-8]/.test(c)), n = columns.length;
  const income = section('Income', data, /^4/, -1, n), direct = section('Direct costs', data, /^5/, 1, n), over = section('Overheads', data, /^[678]/, 1, n);
  if (!data.size) return [];
  const gross = less(income.total, direct.total);
  return [...income.rows, ...direct.rows, { kind: 'total', label: 'Gross profit', values: pounds(gross) }, ...over.rows, { kind: 'total', label: 'Net profit, before tax', values: pounds(less(gross, over.total)) }];
}

/** Balances at the end of each period. */
export function balanceReport(entries: Partial<JournalEntry>[], columns: Column[], today: string): ReportRow[] {
  const at = columns.map((c) => ({ ...c, from: '0000-01-01', to: c.to > today ? today : c.to })), n = columns.length;
  const data = sums(entries, at, () => true);
  if (!data.size) return [];
  const assets = section('What the business owns', data, /^[01]/, 1, n), owed = section('What it owes', data, /^2/, -1, n), put = section('Put in, and opening balances', data, /^(3|[^0-8])/, -1, n);
  const profit = Array.from({ length: n }, (_, i) => [...data].reduce((t, [c, r]) => t + (/^[4-8]/.test(c) ? -r.values[i] : 0), 0));
  return [...assets.rows, ...owed.rows, { kind: 'total', label: 'Net assets', values: pounds(less(assets.total, owed.total)) }, ...put.rows,
    { kind: 'account', label: 'Profit kept in the business', values: pounds(profit) }, { kind: 'total', label: 'Total, which matches net assets', values: pounds(put.total.map((x, i) => x + profit[i])) }];
}

export const reportCsv = (title: string, columns: Column[], rows: ReportRow[]): unknown[][] => [[title], [], ['Code', 'Account', ...columns.map((c) => c.label)], ...rows.map((r) => [r.code ?? '', r.label, ...r.values.map((v) => v.toFixed(2))])];
