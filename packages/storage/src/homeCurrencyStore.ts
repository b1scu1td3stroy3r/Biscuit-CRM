// packages/storage/src/homeCurrencyStore.ts
//
// Choosing a company's home currency, and keeping it with the company's records
// so that a restored backup or a colleague's computer has the same one.
//
// It can't be changed once there's an amount anywhere. Biscuit wouldn't know
// what rate each one should be changed at, so it would only put a different sign
// in front of the same number.

import { db } from './db';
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

export async function chooseHome(currency: string): Promise<void> {
  if (!(HOME_CURRENCIES as readonly string[]).includes(currency)) throw new Error('Biscuit can’t keep books in that currency.');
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
