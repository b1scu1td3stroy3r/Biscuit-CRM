// packages/storage/src/pricingStore.ts
// Saving price rules and bundles, and reading everything a price depends on.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { normaliseSku } from './stock';
import { tidyCode } from './promos';
import { Bundle, bundleProblem, cleanBundle, cleanRule, PriceBook, PriceRule, ruleProblem } from './pricing';

const now = () => new Date().toISOString();

export async function loadPriceBook(): Promise<PriceBook> {
  const [items, rules, bundles] = await Promise.all([db.inventory.toArray(), db.priceRules.toArray(), db.bundles.toArray()]);
  return { items, rules: rules.flatMap((r) => cleanRule(r) ?? []), bundles: bundles.flatMap((b) => cleanBundle(b) ?? []) };
}

export const newRule = (): PriceRule => ({ id: newRecordId(), name: '', what: { kind: 'all' }, contactIds: null, breaks: [{ from: 1, kind: 'off', amount: 10 }], createdAt: now(), updatedAt: now() });
export const newCode = (): PriceRule => ({ ...newRule(), contactIds: [], code: '' });
export const newBundle = (): Bundle => ({ id: newRecordId(), name: '', parts: [], price: { kind: 'off', amount: 10 }, createdAt: now(), updatedAt: now() });

export async function saveRule(r: PriceRule): Promise<void> {
  const row = { ...r, name: r.name.trim(), starts: r.starts || undefined, ends: r.ends || undefined, breaks: [...r.breaks].sort((a, b) => a.from - b.from), updatedAt: now() };
  if (row.code !== undefined) { row.code = tidyCode(row.code); row.contactIds = []; }
  const problem = ruleProblem(row);
  if (problem) throw new Error(problem);
  if (row.code && (await db.priceRules.toArray()).some((x) => x.id !== r.id && x.code === row.code)) throw new Error(`${row.code} is already a code. Choose another, so old quotes still say what they used.`);
  await db.priceRules.put({ ...(await db.priceRules.get(r.id)), ...row });
}
export const deleteRule = (id: string) => db.priceRules.delete(id);

export async function saveBundle(b: Bundle): Promise<void> {
  const row = { ...b, name: b.name.trim(), parts: b.parts.map((p) => ({ sku: normaliseSku(p.sku), quantity: p.quantity })), updatedAt: now() };
  const problem = bundleProblem(row, await db.inventory.toArray());
  if (problem) throw new Error(problem);
  if ((await db.bundles.toArray()).some((x) => x.id !== b.id && !x.retired && String(x.name).trim().toLowerCase() === row.name.toLowerCase())) throw new Error(`There’s already a bundle called ${row.name}.`);
  await db.bundles.put({ ...(await db.bundles.get(b.id)), ...row });
}
export const retireBundle = (id: string, retired: boolean) => db.bundles.update(id, { retired: retired || undefined, updatedAt: now() });
