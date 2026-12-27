// packages/storage/src/addressNote.ts
//
// Notes the day a customer's delivery address last changed, so an order that
// comes soon after can be checked. It's on its own because the database itself
// uses it, on every change to a customer.

import type { Contact } from './db';

const flat = (s: unknown) => String(s ?? '').replace(/[\s,]+/g, ' ').trim().toLowerCase();
/**
 * What to add when a customer's record changes, so there's a note of the day their
 * delivery address did. It's run on every change, however it was made, including
 * ones from a colleague whose version doesn't keep the note.
 */
export function addressNote(changes: Record<string, any>, was: Partial<Contact>): { addressChangedOn?: string } | undefined {
  const moved = 'shippingAddress' in changes && flat(changes.shippingAddress) !== flat(was.shippingAddress);
  if (changes.addressChangedOn) return undefined;
  // Only the day: two computers working it out from the same change then agree.
  if (moved) { const t = Date.parse(changes.updatedAt); return { addressChangedOn: new Date(Number.isFinite(t) ? t : Date.now()).toISOString().slice(0, 10) }; }
  return 'addressChangedOn' in changes && was.addressChangedOn ? { addressChangedOn: was.addressChangedOn } : undefined;
}
