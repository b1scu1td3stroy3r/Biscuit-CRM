// packages/storage/src/country.ts
//
// The country a company is in: how dates, numbers and phone numbers are written
// and read, what its bank details are called, and the size of its paper. UK tax
// goes by this too (ukTax in homeCurrency.ts). Adding a country is one entry here,
// and its public holidays in publicHolidays.ts.
//
// A company that hasn't said is in the UK if its books are in pounds. Otherwise
// it's "somewhere else", which works as it did before there was a country to choose.
//
// It's read once, as the page loads, like the home currency.

export const COUNTRY_KEY = 'biscuit_home_country';
const CURRENCY_KEY = 'biscuit_home_currency'; // HOME_KEY in homeCurrency.ts, which needs this file

export interface Country {
  name: string;
  currency: string;
  /** For dates, times and amounts on the screen and on paper. */
  locale: string;
  /** Dates such as 03/04/2026 in files and boxes. */
  monthFirst?: true;
  phone: {
    code: string;
    /** What a number starts with at home and loses abroad: the 0 of 01925. */
    trunk: '' | '0';
    /** What people dial for another country. */
    abroad: string;
    /** The shortest a whole number can be with its country code. */
    min: number;
    example: string;
  };
  /** What the bank's own number is called, or null if there isn't one apart from the account number. */
  bankCode: string | null;
  /** Whether people there are paid by IBAN and not by an account number. */
  ibanOnly?: true;
  companyNumber: string;
  addressExample: string;
  paper: 'A4' | 'Letter';
}

export const COUNTRIES = {
  GB: { name: 'United Kingdom', currency: 'GBP', locale: 'en-GB', phone: { code: '44', trunk: '0', abroad: '00', min: 11, example: '01632 960123' }, bankCode: 'Sort code', companyNumber: 'Company number', addressExample: '1 High Street, Exampleton, EX1 1AA', paper: 'A4' },
  IE: { name: 'Republic of Ireland', currency: 'EUR', locale: 'en-IE', phone: { code: '353', trunk: '0', abroad: '00', min: 11, example: '020 911 1234' }, bankCode: null, ibanOnly: true, companyNumber: 'Company number', addressExample: '1 Main Street, Exampletown, Co. Kildare, W91 X2Y3', paper: 'A4' },
  US: { name: 'United States', currency: 'USD', locale: 'en-US', monthFirst: true, phone: { code: '1', trunk: '', abroad: '011', min: 11, example: '(212) 555-0123' }, bankCode: 'Routing number', companyNumber: 'Company number', addressExample: '1 Main Street, Springfield, IL 62701', paper: 'Letter' },
  CA: { name: 'Canada', currency: 'CAD', locale: 'en-CA', monthFirst: true, phone: { code: '1', trunk: '', abroad: '011', min: 11, example: '(416) 555-0123' }, bankCode: 'Institution and transit numbers', companyNumber: 'Corporation number', addressExample: '1 Main Street, Toronto, ON M5V 2T6', paper: 'Letter' },
  AU: { name: 'Australia', currency: 'AUD', locale: 'en-AU', phone: { code: '61', trunk: '0', abroad: '0011', min: 11, example: '(02) 5550 1234' }, bankCode: 'BSB', companyNumber: 'ABN', addressExample: '1 High Street, Parramatta NSW 2150', paper: 'A4' },
  NZ: { name: 'New Zealand', currency: 'NZD', locale: 'en-NZ', phone: { code: '64', trunk: '0', abroad: '00', min: 10, example: '09 555 1234' }, bankCode: null, companyNumber: 'NZBN', addressExample: '1 High Street, Te Aro, Wellington 6011', paper: 'A4' },
} as const satisfies Record<string, Country>;

export type CountryCode = keyof typeof COUNTRIES;
/** "XX" is somewhere Biscuit doesn't know: no tax, and dates and phone numbers read the British way. */
export type Where = CountryCode | 'XX';

const ELSEWHERE: Country = { ...COUNTRIES.GB, name: 'Somewhere else' };
export const isCountry = (v: unknown): v is Where => v === 'XX' || (typeof v === 'string' && Object.hasOwn(COUNTRIES, v));
export const countryInfo = (c: Where): Country => (c === 'XX' ? ELSEWHERE : COUNTRIES[c]);
export const COUNTRY_CHOICES: Where[] = [...(Object.keys(COUNTRIES) as CountryCode[]), 'XX'];

/** Where a company is if it's never said. */
export const countryFor = (currency: string): Where => (currency === 'GBP' ? 'GB' : 'XX');

function kept(key: string): string | null { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } }
let currency = kept(CURRENCY_KEY) || 'GBP';
let chosen: Where | null = (() => { const v = kept(COUNTRY_KEY); return isCountry(v) ? v : null; })();

export const country = (): Where => chosen ?? countryFor(currency);
/** What the company said, or null if it hasn't. */
export const chosenCountry = (): Where | null => chosen;
export const here = (): Country => countryInfo(country());

/** Only for the screen that sets a company up, team sync, and tests. Null goes back to not having said. */
export function setCountry(c: Where | null) {
  if (c !== null && !isCountry(c)) throw new Error('Biscuit doesn’t know that country.');
  chosen = c;
  try { if (c) globalThis.localStorage?.setItem(COUNTRY_KEY, c); else globalThis.localStorage?.removeItem(COUNTRY_KEY); } catch { /* storage blocked: it's worked out from the currency next time */ }
}
/** For homeCurrency.ts, which says when the currency changes. */
export function currencyIs(code: string) { currency = code; }
/** For reading somebody else's books in this tab. Nothing is kept. */
export function showCountry(c: Where) { chosen = c; }

/** For toLocaleString, toLocaleDateString and Intl. Never for anything that reads the answer back. */
export const locale = (): string => here().locale;
export const monthFirst = (): boolean => !!here().monthFirst;
/** A page's width and height in points. */
export const paper = (): [number, number] => (here().paper === 'Letter' ? [612, 792] : [595.28, 841.89]);

/** Whether going from one to the other would change what's already in the books: the tax, or how an old date is read. */
export const booksDiffer = (a: Where, b: Where): boolean => a !== b && ((a === 'GB') !== (b === 'GB') || !!countryInfo(a).monthFirst !== !!countryInfo(b).monthFirst);
