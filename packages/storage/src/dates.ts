// packages/storage/src/dates.ts
// Bank and accounting exports write dates many ways. The ledger compares dates
// as YYYY-MM-DD text, so everything is turned into that first.

import { monthFirst } from './country';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function valid(y: number, m: number, d: number): string {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
  return t.toISOString().slice(0, 10);
}

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** A date as YYYY-MM-DD, or '' if it can't be read. Slashed dates are read the way the company's country writes them: day first, or month first in the US and Canada. One that can't be right that way is refused, not turned round. */
export function toIsoDate(input: string | undefined | null): string {
  const s = String(input ?? '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(s);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{4})(\d{2})(\d{2})(?=\d{6}|\D|$)/.exec(s); // OFX: 20261223 or 20261223120000
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/.exec(s);
  if (m) return monthFirst() ? valid(fullYear(m[3]), Number(m[1]), Number(m[2])) : valid(fullYear(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-/. ]([A-Za-z]{3})[A-Za-z]*[-/., ]+(\d{4}|\d{2})(?!\d)/.exec(s);
  if (m) return valid(fullYear(m[3]), MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[1]));
  m = /^([A-Za-z]{3})[A-Za-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/.exec(s); // Dec 28, 2026
  if (m) return valid(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2]));
  return '';
}
