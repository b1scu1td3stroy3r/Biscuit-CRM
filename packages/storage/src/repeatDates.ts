// packages/storage/src/repeatDates.ts
// When something repeats. Kept free of the database, because the relay uses it too.

export type Unit = 'week' | 'month' | 'year';
export interface Repeats { /** The first date. Later ones keep its day of the month, or the last day of a shorter month. */ start: string; every: number; unit: Unit }

export const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** The date of number n, counting from 0. Worked out from the start each time, so the 31st doesn't drift to the 28th. */
export function occurrence(r: Repeats, n: number): string {
  if (r.unit === 'week') return plusDays(r.start, 7 * r.every * n);
  const [y, m, d] = r.start.split('-').map(Number);
  const month = m - 1 + (r.unit === 'year' ? 12 : 1) * r.every * n;
  const last = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, month, Math.min(d, last))).toISOString().slice(0, 10);
}
export const howOften = (r: Pick<Repeats, 'every' | 'unit'>) => (r.every === 1 ? `every ${r.unit}` : `every ${r.every} ${r.unit}s`);
