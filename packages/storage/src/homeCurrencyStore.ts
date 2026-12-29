// packages/storage/src/homeCurrencyStore.ts
//
// Choosing a company's home currency and country, and keeping them with the
// company's records so that a restored backup or a colleague's computer has the same.
//
// It can't be changed once there's an amount anywhere. Biscuit wouldn't know
// what rate each one should be changed at, so it would only put a different sign
// in front of the same number.

import { booksDiffer, chosenCountry, chosenZone, country, COUNTRY_KEY, countryInfo, isCountry, isZone, setCountry, setZone, Where, zone, ZONE_KEY } from './country';
import { db } from './db';
import { settleRates } from './taxRateStore';
import { home, HOME_CURRENCIES, HOME_KEY, setHome } from './homeCurrency';

export const HOME_EVENT = 'biscuit:home-currency';

/** Every table with amounts in it. One row in any is enough. */
const AMOUNTS = ['journalEntries', 'invoices', 'quotes', 'recurringInvoices', 'financialTransactions', 'creditNotes', 'purchaseOrders', 'vendorQuotes', 'dispatchOrders', 'expenseClaims', 'jobs', 'bankLines', 'tillSales', 'tillShifts', 'timeEntries', 'contracts', 'deals', 'fixedAssets', 'campaigns', 'priceRules', 'happenings', 'hireItems', 'hires', 'recipes', 'makes', 'bundles', 'goals', 'inventory'];

export async function hasAmounts(): Promise<boolean> {
  for (const t of AMOUNTS) if (await db.table(t).count()) return true;
  return !!(await db.contacts.filter((c) => Number(c.dealValue) > 0 || Number((c as { creditLimit?: number }).creditLimit) > 0).count());
}

async function saved(): Promise<string | null> {
  const c = ((await db.settings.get(HOME_KEY))?.value as { currency?: string } | undefined)?.currency;
  return c && (HOME_CURRENCIES as readonly string[]).includes(c) ? c : null;
}
export const keepHome = (currency: string) => db.settings.put({ key: HOME_KEY, value: { currency }, updatedAt: new Date().toISOString() });

async function savedCountry(): Promise<Where | null> {
  const c = ((await db.settings.get(COUNTRY_KEY))?.value as { country?: unknown } | undefined)?.country;
  return isCountry(c) ? c : null;
}
export const keepCountry = (c: Where) => db.settings.put({ key: COUNTRY_KEY, value: { country: c }, updatedAt: new Date().toISOString() });

/** Where the company is, and what it keeps its books in. The country can still change once there are amounts, but not if it would change the tax or how old dates are read. */
export async function chooseCountry(where: Where, currency: string, clock?: string): Promise<void> {
  if (clock !== undefined && !isZone(clock)) throw new Error('Biscuit CRM doesn’t know that time zone.');
  if (!isCountry(where)) throw new Error('Biscuit CRM doesn’t know that country.');
  if (booksDiffer(country(), where) && await hasAmounts()) throw new Error(`This company already has amounts in it, so it can’t move to ${where === 'XX' ? 'another country' : countryInfo(where).name}. Add another company there instead.`);
  await chooseHome(currency);
  await keepCountry(where);
  setCountry(where);
  if (clock) await chooseZone(clock);
}

/** Set until a shared space has been told about a clock chosen here (homeCurrencySync.ts). */
export const ZONE_NEW = 'biscuit_home_zone_new';
export const keepZone = (z: string) => db.settings.put({ key: ZONE_KEY, value: { zone: z }, updatedAt: new Date().toISOString() });
/** The clock the business keeps. It can change at any time: a shift at 9:00 is still at 9:00, on the new clock. */
export async function chooseZone(z: string): Promise<void> {
  if (!isZone(z)) throw new Error('Biscuit CRM doesn’t know that time zone.');
  await keepZone(z);
  setZone(z);
  try { globalThis.localStorage?.setItem(ZONE_NEW, '1'); } catch { /* storage blocked: colleagues choose it themselves */ }
}

export async function chooseHome(currency: string): Promise<void> {
  if (!(HOME_CURRENCIES as readonly string[]).includes(currency)) throw new Error('Biscuit CRM can’t keep books in that currency.');
  if (currency === home()) return;
  if (await hasAmounts()) throw new Error('This company already has amounts in it, so its currency can’t change. Add another company for the other currency.');
  await keepHome(currency);
  setHome(currency);
}

/**
 * Before anything opens: the records decide, and this browser's setting follows.
 * They differ after a backup's restored. True if the page has to load again.
 */
export async function settleHome(): Promise<boolean> {
  const currency = await settleCurrency(), where = await settleCountry(), clock = await settleZone();
  await settleRates();
  return currency || where || clock;
}

async function settleZone(): Promise<boolean> {
  const v = ((await db.settings.get(ZONE_KEY))?.value as { zone?: unknown } | undefined)?.zone, has = isZone(v) ? v : null, here = chosenZone();
  if (has === here) return false;
  if (!has && here && !(await hasAmounts())) { await keepZone(here); return false; } // just been added
  const was = zone();
  setZone(has);
  if (zone() === was) return false;
  try { return (globalThis.localStorage?.getItem(ZONE_KEY) ?? null) === has; } catch { return false; }
}

async function settleCountry(): Promise<boolean> {
  const has = await savedCountry(), here = chosenCountry();
  if (has === here) return false;
  // A company that's just been added. Otherwise it's a backup from before there was a country to choose.
  if (!has && here && !(await hasAmounts())) { await keepCountry(here); return false; }
  const was = country();
  setCountry(has);
  if (country() === was) return false;
  try { return (globalThis.localStorage?.getItem(COUNTRY_KEY) ?? null) === has; } catch { return false; }
}

async function settleCurrency(): Promise<boolean> {
  const has = await saved(), here = home();
  if (has === here) return false;
  // A company that's just been added says so in its settings first. Otherwise, with nothing kept, it was always pounds.
  if (!has && here !== 'GBP' && !(await hasAmounts())) { await keepHome(here); return false; }
  const right = has ?? 'GBP';
  if (right === here) return false;
  setHome(right);
  // If this browser won't keep it, loading again would only ask again.
  try { return globalThis.localStorage?.getItem(HOME_KEY) === right; } catch { return false; }
}
