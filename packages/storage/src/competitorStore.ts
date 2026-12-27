// packages/storage/src/competitorStore.ts
//
// Saves who you're up against on a customer, and why a quote was turned down.

import { db } from './db';
import { cleanNames, LOST_WHY, LostWhy, tidyName } from './competitors';
import type { Quote } from './quoting';

export async function setRivals(contactId: number, names: string[]): Promise<void> {
  const now = new Date().toISOString();
  const change = { rivals: cleanNames(names), synced: false, updatedAt: now };
  await db.transaction('rw', db.contacts, db.outbox, async () => {
    if (!(await db.contacts.update(contactId, change))) return;
    await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, ...change }, timestamp: Date.parse(now) });
  });
}

/** Who they were up against when a quote was answered. Kept on the quote, so it doesn't change afterwards. */
export async function rivalsNow(contactId: number | undefined): Promise<string[] | undefined> {
  const names = contactId == null ? [] : cleanNames((await db.contacts.get(contactId))?.rivals);
  return names.length ? names : undefined;
}

/** Why a quote was turned down, and who they chose. Can be filled in or changed any time after. */
export async function setLostWhy(quoteId: string, why: LostWhy, to = ''): Promise<Quote> {
  const q = await db.quotes.get(quoteId);
  if (!q) throw new Error('That quote no longer exists.');
  if (q.status !== 'declined') throw new Error('Only a quote they turned down needs a reason.');
  if (!Object.hasOwn(LOST_WHY, why)) throw new Error('Choose a reason.');
  const name = why === 'competitor' || why === 'price' ? tidyName(to) : '';
  const next: Quote = { ...q, lostWhy: why, lostTo: name || undefined, updatedAt: new Date().toISOString() };
  await db.quotes.put(next);
  return next;
}
