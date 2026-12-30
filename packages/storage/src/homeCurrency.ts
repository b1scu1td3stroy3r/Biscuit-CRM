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

import { cardCurrency, leastCents } from './cardCurrencies';
import { country, countryFor, currencyIs, locale, showCountry, Where } from './country';

export const HOME_KEY = 'biscuit_home_currency';
const CODE = /^[A-Z]{3}$/;

function saved(): string {
  try { const v = globalThis.localStorage?.getItem(HOME_KEY); return v && CODE.test(v) ? v : 'GBP'; } catch { return 'GBP'; }
}
let current = saved();
currencyIs(current);

export const home = (): string => current;
export const isHome = (currency?: string): boolean => (currency || current) === current;

/** An amount in the home currency. */
export const homeMoney = (n: number, options: Pick<Intl.NumberFormatOptions, 'minimumFractionDigits' | 'maximumFractionDigits'> = {}): string => n.toLocaleString(locale(), { style: 'currency', currency: current, ...options });

/** For a label, such as "Price (£)". */
export function homeUnit(currency = current): string {
  try { return new Intl.NumberFormat(locale(), { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')?.value || currency; } catch { return currency; }
}
/** For the front of an amount: "£", or "CHF " with its space. */
export const homeSign = (): string => { const u = homeUnit(); return /[A-Za-z]$/.test(u) ? `${u}\u00a0` : u; };

/** Only for the screen that sets a company up, and tests. */
export function setHome(currency: string) {
  if (!CODE.test(currency)) throw new Error('A currency is three letters, such as GBP or EUR.');
  current = currency;
  currencyIs(currency);
  try { globalThis.localStorage?.setItem(HOME_KEY, currency); } catch { /* storage blocked: it's pounds next time */ }
}

/** What a company can choose. Only ones with hundredths, because amounts are worked out in them: the yen has none. */
export const HOME_CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'ZAR', 'INR', 'AED', 'SGD', 'HKD', 'CNY'] as const;
/** "Euro (€)" */
export const currencyName = (code: string): string => { let name = code; try { name = new Intl.DisplayNames(locale(), { type: 'currency' }).of(code) || code; } catch { /* an old browser: the code will do */ } const u = homeUnit(code); return `${name} (${u === code ? code : `${u}, ${code}`})`; };

/**
 * UK tax, payroll and payment files are for a company in the UK (country.ts) that
 * keeps its books in pounds. For the rest no tax is worked out at all: getting
 * another country's wrong would be worse than saying so.
 */
export const ukTax = (): boolean => current === 'GBP' && country() === 'GB';
/** Only about the currency: the parts that only work in pounds, such as subscriptions, and words such as "in sterling". */
export const booksInPounds = (): boolean => current === 'GBP';
export const NO_TAX = 'Biscuit CRM doesn’t know the tax rules outside the UK, so it adds none until you type in your own rates, under Money, then Tax rates. It makes no tax returns.';
/** Said where someone sets up a company that isn't in the UK or in pounds. */
export const UK_SHAPED = 'The list of accounts, the layout of invoices and the files for an accountant follow UK habits, whatever the currency. If you sell to other countries, ask someone qualified whether you have to charge or report tax there. Check your own country’s rules on keeping records and e-invoicing too.';
/** Where a looked-up exchange rate comes from. */
export const RATE_FROM = 'It’s a daily central bank rate from Frankfurter, not what your bank will give you. Amounts are rounded to the nearest penny or cent, and what’s unpaid isn’t revalued if the rate moves. Any difference when it’s paid goes to 7900 Exchange Rate Gains and Losses.';
export const YOUR_RATES = 'Tax is worked out from the rates you typed in. Biscuit CRM doesn’t check them, or know what they should be on.';
/** Whether cards can be taken: in the company's own currency, if Stripe takes it. */
export const takesCards = (): boolean => cardCurrency(current) !== null;
/** The least a card can be charged. */
export const leastCard = (): number => leastCents(cardCurrency(current) ?? 'gbp') / 100;
/** Goes with everything asked of Stripe. Left out for pounds, which it takes as read. */
export const cardIn = (): { currency?: string } => (current === 'GBP' ? {} : { currency: current.toLowerCase() });
/** Stops something that only works in pounds. `what` starts the sentence: "Subscribing online". */
export function needsPounds(what: string) { if (!booksInPounds()) throw new Error(`${what} only works for companies that keep their books in pounds, for now.`); }

/** For reading somebody else's books in this tab, such as an accountant does. Nothing is kept. */
export function showBooksIn(currency: string, where: Where = countryFor(currency)) { if (CODE.test(currency)) { current = currency; currencyIs(currency); showCountry(where); } }
