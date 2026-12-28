// packages/storage/src/publicHolidays.ts
//
// Public holidays outside the UK, worked out from each country's rules, so they
// need no internet. The UK's come from gov.uk (leaveSettings.ts).
//
// Only the ones a whole country shares. A state, province or region has more, and
// a business can add its own days, or take off ones it works.

import type { Where } from './country';

export interface PublicHoliday { name: string; date: string }

const DAY = 86_400_000;
const at = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const weekday = (t: number) => new Date(t).getUTCDay();

/** The nth Monday (1), Thursday (4) and so on of a month, or the last if n is -1. */
function nth(y: number, m: number, day: number, n: number): number {
  if (n < 0) { const end = at(y, m + 1, 0); return end - ((weekday(end) - day + 7) % 7) * DAY; }
  const first = at(y, m, 1);
  return first + (((day - weekday(first) + 7) % 7) + (n - 1) * 7) * DAY;
}

/** Easter Sunday in the Western churches (the Meeus, Jones and Butcher method). */
export function easter(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return at(y, Math.floor(n / 31), (n % 31) + 1);
}

/** Set by law, not by a rule: Te Kāhui o Matariki Public Holiday Act 2022. */
const MATARIKI: Record<number, [number, number]> = { 2022: [6, 24], 2023: [7, 14], 2024: [6, 28], 2025: [6, 20], 2026: [7, 10], 2027: [6, 25], 2028: [7, 14], 2029: [7, 6], 2030: [6, 21], 2031: [7, 11], 2032: [7, 2], 2033: [6, 24], 2034: [7, 7], 2035: [6, 29], 2036: [7, 18], 2037: [7, 10], 2038: [6, 25] };

/** A day, and what happens when it lands on a weekend: nothing, the next free weekday, or (in the US) Friday for a Saturday and Monday for a Sunday. */
type Rule = [name: string, day: number, weekend?: 'next' | 'nearest'];

function rules(c: Where, y: number): Rule[] {
  const e = easter(y);
  switch (c) {
    case 'IE': {
      const feb = at(y, 2, 1);
      return [['New Year’s Day', at(y, 1, 1)], ['St Brigid’s Day', weekday(feb) === 5 ? feb : nth(y, 2, 1, 1)], ['St Patrick’s Day', at(y, 3, 17)], ['Easter Monday', e + DAY], ['May bank holiday', nth(y, 5, 1, 1)], ['June bank holiday', nth(y, 6, 1, 1)], ['August bank holiday', nth(y, 8, 1, 1)], ['October bank holiday', nth(y, 10, 1, -1)], ['Christmas Day', at(y, 12, 25)], ['St Stephen’s Day', at(y, 12, 26)]];
    }
    case 'US': return [['New Year’s Day', at(y, 1, 1), 'nearest'], ['Martin Luther King Jr. Day', nth(y, 1, 1, 3)], ['Washington’s Birthday', nth(y, 2, 1, 3)], ['Memorial Day', nth(y, 5, 1, -1)], ['Juneteenth', at(y, 6, 19), 'nearest'], ['Independence Day', at(y, 7, 4), 'nearest'], ['Labor Day', nth(y, 9, 1, 1)], ['Columbus Day', nth(y, 10, 1, 2)], ['Veterans Day', at(y, 11, 11), 'nearest'], ['Thanksgiving Day', nth(y, 11, 4, 4)], ['Christmas Day', at(y, 12, 25), 'nearest']];
    case 'CA': return [['New Year’s Day', at(y, 1, 1), 'next'], ['Good Friday', e - 2 * DAY], ['Canada Day', at(y, 7, 1), 'next'], ['Labour Day', nth(y, 9, 1, 1)], ['Christmas Day', at(y, 12, 25), 'next']];
    case 'AU': return [['New Year’s Day', at(y, 1, 1), 'next'], ['Australia Day', at(y, 1, 26), 'next'], ['Good Friday', e - 2 * DAY], ['Easter Monday', e + DAY], ['Anzac Day', at(y, 4, 25)], ['Christmas Day', at(y, 12, 25), 'next'], ['Boxing Day', at(y, 12, 26), 'next']];
    case 'NZ': return [['New Year’s Day', at(y, 1, 1), 'next'], ['Day after New Year’s Day', at(y, 1, 2), 'next'], ['Waitangi Day', at(y, 2, 6), 'next'], ['Good Friday', e - 2 * DAY], ['Easter Monday', e + DAY], ['Anzac Day', at(y, 4, 25), 'next'], ['King’s Birthday', nth(y, 6, 1, 1)], ...(MATARIKI[y] ? [['Matariki', at(y, ...MATARIKI[y])] as Rule] : []), ['Labour Day', nth(y, 10, 1, 4)], ['Christmas Day', at(y, 12, 25), 'next'], ['Boxing Day', at(y, 12, 26), 'next']];
    default: return []; // the UK's come from gov.uk, and Biscuit doesn't know anywhere else's
  }
}

/** The days off themselves for holidays that fall in this year, earliest first. One can be at the end of the year before. */
export function publicHolidays(c: Where, year: number): PublicHoliday[] {
  const all = rules(c, year), taken = new Set(all.map(([, d]) => d));
  return all.map(([name, day, weekend]) => {
    const w = weekday(day);
    let on = day;
    if (weekend && (w === 0 || w === 6)) {
      if (weekend === 'nearest') on = w === 6 ? day - DAY : day + DAY;
      else { do on += DAY; while ([0, 6].includes(weekday(on)) || taken.has(on)); taken.add(on); }
    }
    return { name, date: iso(on) };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

/** From last year to two years ahead, which is as far as anyone books leave. */
export const holidaysAround = (c: Where, year: number): PublicHoliday[] => [-1, 0, 1, 2, 3].flatMap((n) => publicHolidays(c, year + n));
