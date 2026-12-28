// packages/storage/src/homeCurrency.ts
//
// The one currency a company keeps its books in. Every amount in the ledger,
// and every total on a screen, is in it. An invoice or bill can be in another
// currency, with a rate that turns it into this one.
//
// Pounds unless the company chose something else. It's read once, as the page
// loads, so a figure can't change currency while someone's looking at it.
//
// Many stored fields end in GBP (amountGBP, netGBP), and fxRate was "pounds for
// one of it". Those names are older than this file. They mean the home currency,
// and are kept so that records, backups and colleagues' computers still agree.

export const HOME_KEY = 'biscuit_home_currency';
const CODE = /^[A-Z]{3}$/;

function saved(): string {
  try { const v = globalThis.localStorage?.getItem(HOME_KEY); return v && CODE.test(v) ? v : 'GBP'; } catch { return 'GBP'; }
}
let current = saved();

export const home = (): string => current;
export const isHome = (currency?: string): boolean => (currency || current) === current;

/** An amount in the home currency. */
export const homeMoney = (n: number, options: Pick<Intl.NumberFormatOptions, 'minimumFractionDigits' | 'maximumFractionDigits'> = {}): string => n.toLocaleString('en-GB', { style: 'currency', currency: current, ...options });

/** For a label, such as "Price (£)". */
export function homeUnit(currency = current): string {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')?.value || currency; } catch { return currency; }
}
/** For the front of an amount: "£", or "CHF " with its space. */
export const homeSign = (): string => { const u = homeUnit(); return /[A-Za-z]$/.test(u) ? `${u}\u00a0` : u; };

/** Only for the screen that sets a company up, and tests. */
export function setHome(currency: string) {
  if (!CODE.test(currency)) throw new Error('A currency is three letters, such as GBP or EUR.');
  current = currency;
  try { globalThis.localStorage?.setItem(HOME_KEY, currency); } catch { /* storage blocked: it's pounds next time */ }
}
