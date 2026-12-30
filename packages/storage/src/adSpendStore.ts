// packages/storage/src/adSpendStore.ts
//
// Keeps what adverts cost, and which leads are whose (adSpend.ts).

import { type AdFile, type AdLink, type AdSource, type AdSpend, goodPlace, type Plan, planAds } from './adSpend';
import { db } from './db';
import { currencyName, home } from './homeCurrency';

/** The same campaign and dates always have the same ID, so two people adding one file have one lot of figures. */
async function idOf(...parts: string[]): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts))));
  return Array.from(h.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}
const later = (was?: string) => new Date(Math.max(Date.now(), (Date.parse(was ?? '') || 0) + 1)).toISOString();

export function adProblem(f: AdFile, now = home()): string | null {
  if (f.currency && f.currency !== now) return `That file’s in ${currencyName(f.currency)}, and your books are in ${currencyName(now)}. Biscuit CRM doesn’t convert it, because a guess at the rate would make the results wrong.`;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(f.from) || !day.test(f.to)) return 'Say which dates the file covers.';
  return f.from > f.to ? 'The first day is after the last one.' : null;
}
export const planFor = async (f: AdFile, source: AdSource): Promise<Plan> => planAds(f, source, home(), await db.adSpend.toArray());

/** Adds a file. All of it, or none. */
export async function addAds(f: AdFile, source: AdSource): Promise<void> {
  const wrong = adProblem(f);
  if (wrong) throw new Error(wrong);
  const ids = new Map<string, string>(), key = (x: Pick<AdSpend, 'campaign' | 'from' | 'to' | 'days'>) => JSON.stringify([x.campaign, x.from, x.to, !!x.days]);
  // Made first: the database can't wait for anything else part-way through.
  for (const x of (await planFor(f, source)).put) ids.set(key(x), await idOf(source, x.campaign, x.from, x.to, x.days ? 'days' : 'total'));
  await db.transaction('rw', db.adSpend, async () => {
    const plan = await planFor(f, source);
    await db.adSpend.bulkDelete(plan.drop);
    for (const x of plan.put) {
      const id = ids.get(key(x));
      if (!id) throw new Error('Something changed while that was being added. Try again.');
      await db.adSpend.put({ ...x, id, updatedAt: later((await db.adSpend.get(id))?.updatedAt) });
    }
  });
}

/** Says which leads are a campaign's. Empty for none of them. */
export async function matchAd(source: AdSource, campaign: string, to: string): Promise<void> {
  if (to && !goodPlace(to)) throw new Error('Choose a link or a lead source.');
  const id = await idOf(source, campaign), l: AdLink = { id, source, campaign, to, updatedAt: later((await db.adLinks.get(id))?.updatedAt) };
  await db.adLinks.put(l);
}
/** Takes out everything from one place for one period. Which leads are whose is kept, for when it's added again. */
export const removeAds = (source: AdSource, from: string, to: string) => db.adSpend.filter((x) => x.source === source && x.from === from && x.to === to).delete();
