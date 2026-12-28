// packages/storage/src/portalHtml.ts
//
// Small pieces the customer portal's pages share. Anything put on a page goes
// through `esc` first.

import { cleanClock, clockHere, countryInfo, localeOf, sayZone, zoneOf, type Clock } from './country';
import { home } from './homeCurrency';

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Where the business is, and what it keeps its books in. The portal has no company of its own, so each copy says. Nothing said is the UK, in pounds. */
export interface Place extends Clock { currency?: string }
export const cleanPlace = (raw: any): Place => ({ ...cleanClock(raw), ...(typeof raw?.currency === 'string' && /^[A-Z]{3}$/.test(raw.currency) ? { currency: raw.currency } : {}) });
/** Ours, to send with a copy. Empty for a UK company in pounds. */
export const placeHere = (): Place => ({ ...clockHere(), ...(home() === 'GBP' ? {} : { currency: home() }) });
/** Whether UK VAT rates mean anything there. The same rule as ukTax. */
export const inUk = (p: Place) => (p.country ?? 'GB') === 'GB' && (p.currency ?? 'GBP') === 'GBP';

/** How one business's page says things. Everything that comes back is safe to put on a page. */
export type Say = ReturnType<typeof sayer>;
export function sayer(p: Place) {
  const lang = localeOf(p), timeZone = zoneOf(p), home = p.currency ?? 'GBP', tax = countryInfo(p.country ?? 'GB').taxWord, uk = timeZone === 'Europe/London';
  const amount = (n: number, currency: string, most?: number) => { try { return n.toLocaleString(lang, { style: 'currency', currency, ...(most ? { maximumFractionDigits: most } : {}) }); } catch { return `${currency} ${n.toFixed(2)}`; } };
  let named = home;
  try { named = new Intl.DisplayNames(lang, { type: 'currency' }).of(home) || home; } catch { /* the code will do */ }
  return {
    lang, home,
    /** In the middle of a sentence, and at the start of a label. */
    tax: esc(tax), Tax: esc(tax[0].toUpperCase() + tax.slice(1)),
    count: (n: number) => esc(n.toLocaleString(lang)),
    money: (n: number, currency = home) => esc(amount(n, currency)),
    /** A price each can be part of a penny, and is shown exactly. */
    each: (n: number) => esc(amount(n, home, 4)),
    date: (iso: string) => (iso ? esc(new Date(`${iso}T12:00:00Z`).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })) : ''),
    day: (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }),
    /** Outside the UK it says whose time it is, because the customer may be on another clock. */
    clock: (ms: number) => esc(new Date(ms).toLocaleString(lang, { timeZone, dateStyle: 'long', timeStyle: 'short' }) + (uk ? '' : ` ${sayZone(timeZone)}`)),
    /** 09:30, or 9:30 AM where that's how it's written. */
    time: (hhmm: string) => (lang === 'en-GB' || !hhmm ? hhmm : esc(new Date(`2000-01-01T${hhmm}:00Z`).toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }))),
    /** Which dollar it is, since a customer may take it for their own. */
    whose: amount(1, home).startsWith('$') ? `<p>Prices are in ${esc(named)}s${lang === 'en-US' ? '' : ` (${esc(home)})`}, unless it says otherwise.</p>` : '',
  };
}
export const row = (a: string, b: string) => `<tr><th scope="row">${a}</th><td class="n">${b}</td></tr>`;
export const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
