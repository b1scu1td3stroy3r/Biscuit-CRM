// packages/storage/src/taxRateStore.ts
//
// Changing a business's tax rates, and keeping them with its records so that a
// restored backup or a colleague's computer has the same ones.

import { db } from './db';
import { ukTax } from './homeCurrency';
import { cleanRates, makeCode, MAX_RATES, ownLabel, OwnCode, ownTax, setRates, TAX_KEY, TaxPart, taxRates, TaxRates } from './taxRates';

/** Set until a shared space has been told about a change made here (sync/taxRateSync.ts). */
export const RATES_NEW = 'biscuit_tax_rates_new';
export const RATES_EVENT = 'biscuit:tax-rates';

/** Keeps them here. `told` is for ones that came from the team. */
export async function keepRates(r: TaxRates, told = false): Promise<void> {
  const clean = cleanRates(r);
  await db.settings.put({ key: TAX_KEY, value: clean, updatedAt: new Date().toISOString() });
  setRates(clean);
  if (!told) try { globalThis.localStorage?.setItem(RATES_NEW, '1'); } catch { /* storage blocked: colleagues type them in themselves */ }
  globalThis.dispatchEvent?.(new Event(RATES_EVENT));
}

function mayChange() { if (ukTax()) throw new Error('Biscuit CRM works out UK VAT by itself, so a company in the UK has no rates of its own.'); }

/** The first one becomes the usual one. */
export async function addRate(name: string, parts: TaxPart[], usual = false): Promise<OwnCode> {
  mayChange();
  const code = makeCode(name, parts), now = taxRates(), had = now.list.find((r) => r.code === code);
  if (had && !had.off) throw new Error('You have that rate already.');
  if (now.list.some((r) => !r.off && ownTax(r.code)!.name.toLowerCase() === ownTax(code)!.name.toLowerCase())) throw new Error(`There’s a rate called ${ownTax(code)!.name} already. Give this another name, or stop using that one first.`);
  if (!had && now.list.length >= MAX_RATES) throw new Error(`Biscuit CRM can keep ${MAX_RATES} rates.`);
  await keepRates({ list: had ? now.list.map((r) => (r.code === code ? { code } : r)) : [...now.list, { code }], usual: usual || !now.usual ? code : now.usual });
  return code;
}
/** Null for no tax unless it's chosen. */
export async function setUsualRate(code: OwnCode | null): Promise<void> { mayChange(); await keepRates({ ...taxRates(), usual: code }); }

/** Where a rate would still be used on something new. */
export async function usesOf(code: OwnCode): Promise<{ stock: number; customers: number; repeats: number }> {
  const [stock, customers, repeats] = await Promise.all([db.inventory.filter((i) => i.vatCode === code).count(), db.contacts.filter((c) => c.taxCode === code && !c.isDeleted).count(), db.recurringInvoices.filter((r) => r.status !== 'ended' && r.lines.some((l) => l.vatCode === code)).count()]);
  return { stock, customers, repeats };
}
/**
 * Stops using a rate, and moves what's still to come to another: stock, customers
 * and repeat invoices. Invoices and quotes already made keep the one they had.
 */
export async function stopRate(code: OwnCode, instead: OwnCode | 'exempt'): Promise<void> {
  mayChange();
  const now = taxRates(), updatedAt = new Date().toISOString();
  if (instead === code || (instead !== 'exempt' && !now.list.some((r) => r.code === instead && !r.off))) throw new Error('Choose what to use instead.');
  await db.transaction('rw', db.inventory, db.contacts, db.recurringInvoices, async () => {
    await db.inventory.filter((i) => i.vatCode === code).modify({ vatCode: instead, updatedAt } as any);
    await db.contacts.filter((c) => c.taxCode === code).modify({ taxCode: instead, updatedAt });
    await db.recurringInvoices.filter((r) => r.status !== 'ended' && r.lines.some((l) => l.vatCode === code)).modify((r) => { r.lines = r.lines.map((l) => (l.vatCode === code ? { ...l, vatCode: instead } : l)); r.updatedAt = updatedAt; });
  });
  await keepRates({ list: now.list.map((r) => (r.code === code ? { code, off: true } : r)), usual: now.usual === code ? (instead === 'exempt' ? null : instead) : now.usual });
}

/** Before anything opens: the records decide, as after a backup's restored. */
export async function settleRates(): Promise<void> {
  const has = cleanRates((await db.settings.get(TAX_KEY))?.value);
  if (JSON.stringify(has) !== JSON.stringify(taxRates())) setRates(has);
}
export const rateName = (code: OwnCode) => ownLabel(ownTax(code)!);
