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

export const COUNTRY_KEY = 'biscuit_home_country', ZONE_KEY = 'biscuit_home_zone';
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
  /** What people call the tax on a sale, in the middle of a sentence. */
  taxWord: string;
  /** The number a business registered for it puts on invoices. Null if there isn't one, or it's the company number (Australia's ABN). */
  taxNumber: string | null;
  companyNumber: string;
  addressExample: string;
  /** The month and day the tax year starts for someone working for themselves. */
  taxYear: [number, number];
  paper: 'A4' | 'Letter';
}

export const COUNTRIES = {
  GB: { name: 'United Kingdom', currency: 'GBP', locale: 'en-GB', phone: { code: '44', trunk: '0', abroad: '00', min: 11, example: '01632 960123' }, bankCode: 'Sort code', taxWord: 'VAT', taxNumber: 'VAT number', companyNumber: 'Company number', addressExample: '1 High Street, Exampleton, EX1 1AA', taxYear: [4, 6], paper: 'A4' },
  IE: { name: 'Republic of Ireland', currency: 'EUR', locale: 'en-IE', phone: { code: '353', trunk: '0', abroad: '00', min: 11, example: '020 911 1234' }, bankCode: null, ibanOnly: true, taxWord: 'VAT', taxNumber: 'VAT number', companyNumber: 'Company number', addressExample: '1 Main Street, Exampletown, Co. Kildare, W91 X2Y3', taxYear: [1, 1], paper: 'A4' },
  US: { name: 'United States', currency: 'USD', locale: 'en-US', monthFirst: true, phone: { code: '1', trunk: '', abroad: '011', min: 11, example: '(212) 555-0123' }, bankCode: 'Routing number', taxWord: 'sales tax', taxNumber: null, companyNumber: 'Company number', addressExample: '1 Main Street, Springfield, IL 62701', taxYear: [1, 1], paper: 'Letter' },
  CA: { name: 'Canada', currency: 'CAD', locale: 'en-CA', monthFirst: true, phone: { code: '1', trunk: '', abroad: '011', min: 11, example: '(416) 555-0123' }, bankCode: 'Institution and transit numbers', taxWord: 'tax', taxNumber: 'GST/HST number', companyNumber: 'Corporation number', addressExample: '1 Main Street, Toronto, ON M5V 2T6', taxYear: [1, 1], paper: 'Letter' },
  AU: { name: 'Australia', currency: 'AUD', locale: 'en-AU', phone: { code: '61', trunk: '0', abroad: '0011', min: 11, example: '(02) 5550 1234' }, bankCode: 'BSB', taxWord: 'GST', taxNumber: null, companyNumber: 'ABN', addressExample: '1 High Street, Parramatta NSW 2150', taxYear: [7, 1], paper: 'A4' },
  NZ: { name: 'New Zealand', currency: 'NZD', locale: 'en-NZ', phone: { code: '64', trunk: '0', abroad: '00', min: 10, example: '09 555 1234' }, bankCode: null, taxWord: 'GST', taxNumber: 'GST number', companyNumber: 'NZBN', addressExample: '1 High Street, Te Aro, Wellington 6011', taxYear: [4, 1], paper: 'A4' },
} as const satisfies Record<string, Country>;

export type CountryCode = keyof typeof COUNTRIES;
/** "XX" is somewhere Biscuit doesn't know: no tax, and dates and phone numbers read the British way. */
export type Where = CountryCode | 'XX';

const ELSEWHERE: Country = { ...COUNTRIES.GB, name: 'Somewhere else', taxWord: 'tax', taxNumber: 'Tax number', taxYear: [1, 1] };
/** The first is the one used if nobody's chosen. `say` is what customers see after a time. */
export interface Zone { id: string; name: string; say: string }
const zone1 = (id: string, name: string, say: string): Zone => ({ id, name, say });
export const ZONES: Record<CountryCode, Zone[]> = {
  GB: [zone1('Europe/London', 'UK', 'UK time')],
  IE: [zone1('Europe/Dublin', 'Ireland', 'Irish time')],
  US: [zone1('America/New_York', 'Eastern', 'Eastern time'), zone1('America/Chicago', 'Central', 'Central time'), zone1('America/Denver', 'Mountain', 'Mountain time'), zone1('America/Phoenix', 'Arizona', 'Arizona time'), zone1('America/Los_Angeles', 'Pacific', 'Pacific time'), zone1('America/Anchorage', 'Alaska', 'Alaska time'), zone1('Pacific/Honolulu', 'Hawaii', 'Hawaii time')],
  CA: [zone1('America/Toronto', 'Eastern (Ontario, Quebec)', 'Eastern time'), zone1('America/Winnipeg', 'Central (Manitoba)', 'Central time'), zone1('America/Regina', 'Saskatchewan', 'Saskatchewan time'), zone1('America/Edmonton', 'Alberta', 'Alberta time'), zone1('America/Vancouver', 'British Columbia', 'British Columbia time'), zone1('America/Halifax', 'Atlantic', 'Atlantic time'), zone1('America/St_Johns', 'Newfoundland', 'Newfoundland time')],
  AU: [zone1('Australia/Sydney', 'NSW, Victoria, Tasmania, ACT', 'Sydney time'), zone1('Australia/Brisbane', 'Queensland', 'Brisbane time'), zone1('Australia/Adelaide', 'South Australia', 'Adelaide time'), zone1('Australia/Darwin', 'Northern Territory', 'Darwin time'), zone1('Australia/Perth', 'Western Australia', 'Perth time')],
  NZ: [zone1('Pacific/Auckland', 'New Zealand', 'New Zealand time'), zone1('Pacific/Chatham', 'Chatham Islands', 'Chatham Islands time')],
};
const LONDON = 'Europe/London';
export function isZone(v: unknown): v is string {
  if (typeof v !== 'string' || !/^[A-Za-z]+(\/[A-Za-z0-9_+-]+){1,2}$/.test(v)) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: v }); return true; } catch { return false; }
}
/** What can be chosen in a country. Somewhere Biscuit doesn't know can be on any clock the browser knows. */
export function zonesFor(c: Where): Zone[] {
  if (c !== 'XX') return ZONES[c];
  let all: string[] = [];
  try { all = Intl.supportedValuesOf('timeZone'); } catch { /* an old browser */ }
  return [...new Set([LONDON, ...all])].filter(isZone).map((id) => zone1(id, id.replace(/_/g, ' '), sayZone(id)));
}
/** "Eastern time", or "Dubai time" for one that isn't listed. */
export const sayZone = (id: string): string => Object.values(ZONES).flat().find((z) => z.id === id)?.say ?? `${id.split('/').pop()!.replace(/_/g, ' ')} time`;
/** The clock this computer's on if it's one of the country's, or else the country's first. */
export function likelyZone(c: Where): string {
  let mine = '';
  try { mine = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* leave it */ }
  return (c === 'XX' ? isZone(mine) : ZONES[c].some((z) => z.id === mine)) ? mine : zonesFor(c)[0].id;
}
/** British Columbia and Alberta stopped changing their clocks in 2026. A browser from before that is an hour out there every winter. */
export function clockOutOfDate(id: string): boolean {
  const summer = ({ 'America/Vancouver': '05:00', 'America/Edmonton': '06:00' } as Record<string, string>)[id];
  return !!summer && new Date(Date.UTC(2027, 0, 15, 12)).toLocaleTimeString('en-GB', { timeZone: id, hour: '2-digit', minute: '2-digit' }) !== summer;
}

export const isCountry = (v: unknown): v is Where => v === 'XX' || (typeof v === 'string' && Object.hasOwn(COUNTRIES, v));
export const countryInfo = (c: Where): Country => (c === 'XX' ? ELSEWHERE : COUNTRIES[c]);
/**
 * Not offered for now, on legal advice: the EU's data protection law needs a
 * representative there, and the US needs advice of its own. A company already in
 * one carries on as it was. To offer one again, take it out of here and change the
 * terms (app/terms), the questions (components/Questions.tsx) and docs/countries.md.
 */
export const NOT_OFFERED: Where[] = ['IE', 'US'];
export const COUNTRY_CHOICES: Where[] = [...(Object.keys(COUNTRIES) as CountryCode[]).filter((c) => !NOT_OFFERED.includes(c)), 'XX'];

/** Where a company is if it's never said. */
export const countryFor = (currency: string): Where => (currency === 'GBP' ? 'GB' : 'XX');

function kept(key: string): string | null { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } }
let currency = kept(CURRENCY_KEY) || 'GBP';
let chosen: Where | null = (() => { const v = kept(COUNTRY_KEY); return isCountry(v) ? v : null; })();
let clock: string | null = (() => { const v = kept(ZONE_KEY); return isZone(v) ? v : null; })();

export const country = (): Where => chosen ?? countryFor(currency);
/** For what only makes sense in the UK, whatever the currency: Companies House, UK law, sole traders. UK tax is ukTax() in homeCurrency.ts. */
export const inUK = (): boolean => country() === 'GB';
/** What days off for everybody are called, in the middle of a sentence. */
export const holidayWord = (): string => (inUK() ? 'bank holiday' : 'public holiday');
/** What the company said, or null if it hasn't. */
export const chosenCountry = (): Where | null => chosen;
export const here = (): Country => countryInfo(country());

/** Only for the screen that sets a company up, team sync, and tests. Null goes back to not having said. */
export function setCountry(c: Where | null) {
  if (c !== null && !isCountry(c)) throw new Error('Biscuit CRM doesn’t know that country.');
  chosen = c;
  try { if (c) globalThis.localStorage?.setItem(COUNTRY_KEY, c); else globalThis.localStorage?.removeItem(COUNTRY_KEY); } catch { /* storage blocked: it's worked out from the currency next time */ }
}
/** The clock the business keeps, whatever this computer's says: its rota, bookings, events and what day it is. */
export const zone = (): string => clock ?? (country() === 'XX' ? LONDON : ZONES[country() as CountryCode][0].id);
export const chosenZone = (): string | null => clock;
/** Like setCountry. */
export function setZone(z: string | null) {
  if (z !== null && !isZone(z)) throw new Error('Biscuit CRM doesn’t know that time zone.');
  clock = z;
  try { if (z) globalThis.localStorage?.setItem(ZONE_KEY, z); else globalThis.localStorage?.removeItem(ZONE_KEY); } catch { /* storage blocked */ }
}
/** What day it is for the business, or was at a moment, as YYYY-MM-DD. */
export const dayHere = (at: number | string | Date = Date.now()): string => new Date(at).toLocaleDateString('en-CA', { timeZone: zone(), year: 'numeric', month: '2-digit', day: '2-digit' });

/** How somebody else's page says times: the relay's, which has no company of its own. Nothing said is the UK. */
export interface Clock { zone?: string; country?: Where }
export const cleanClock = (raw: any): Clock => ({ ...(isZone(raw?.zone) ? { zone: raw.zone } : {}), ...(isCountry(raw?.country) ? { country: raw.country } : {}) });
/** Ours, to send with a page. Left out in the UK, where nothing's changed. */
export const clockHere = (): Clock => (country() === 'GB' && zone() === LONDON ? {} : { zone: zone(), country: country() });
export const zoneOf = (c: Clock): string => c.zone ?? LONDON;
export const localeOf = (c: Clock): string => countryInfo(c.country ?? 'GB').locale;

/** For homeCurrency.ts, which says when the currency changes. */
export function currencyIs(code: string) { currency = code; }
/** For reading somebody else's books in this tab. Nothing is kept. */
export function showCountry(c: Where) { chosen = c; }

/** For toLocaleString, toLocaleDateString and Intl. Never for anything that reads the answer back. */
export const locale = (): string => here().locale;
/** "VAT", "GST" or "sales tax", for a label such as "before GST". */
export const taxWord = (): string => here().taxWord;
/** The same at the start of a label. */
export const TaxWord = (): string => here().taxWord[0].toUpperCase() + here().taxWord.slice(1);
export const monthFirst = (): boolean => !!here().monthFirst;
/** A page's width and height in points. */
export const paper = (): [number, number] => (here().paper === 'Letter' ? [612, 792] : [595.28, 841.89]);

/** Whether going from one to the other would change what's already in the books: the tax, or how an old date is read. */
export const booksDiffer = (a: Where, b: Where): boolean => a !== b && ((a === 'GB') !== (b === 'GB') || !!countryInfo(a).monthFirst !== !!countryInfo(b).monthFirst);

/** The day the tax year holding this date began, in the company's country. */
export function taxYearHere(today: string): string {
  const [m, d] = here().taxYear.map((n) => String(n).padStart(2, '0')), y = Number(today.slice(0, 4));
  return today >= `${y}-${m}-${d}` ? `${y}-${m}-${d}` : `${y - 1}-${m}-${d}`;
}
/** The last day of the tax year that began then. */
export const taxYearEnd = (start: string): string => new Date(Date.parse(`${Number(start.slice(0, 4)) + 1}${start.slice(4)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
