// packages/storage/src/companyFinderStore.ts
//
// Adds companies someone chose (companyFinder.ts) as prospects.

import { Contact, db } from './db';
import { Find, knownCompanies } from './companyFinder';
import { loadSharer } from './leadSharingStore';
import { randomRef } from './refs';
import { trades } from './companyFacts';

/**
 * They're Prospects, not new leads: nobody has been in touch, so nobody's waiting
 * for a reply. Whether the company's in trouble hasn't been checked in full, so
 * that isn't claimed either; the customer's panel has the button for it.
 */
export async function addProspects(list: Find[], me: { id?: number; name: string }, share: boolean, now = new Date()): Promise<{ added: number; already: number; ids: number[] }> {
  const sharer = share ? await loadSharer().catch(() => null) : null, at = now.toISOString();
  const out = await db.transaction('rw', db.contacts, db.outbox, async () => {
    // From what's saved now: a colleague may have added one since the search.
    const known = knownCompanies(await db.contacts.toArray()), done = new Set<string>(), ids: number[] = [];
    for (const f of list) {
      if (done.has(f.number) || known(f)) continue;
      done.add(f.number);
      const to = sharer?.({ billingAddress: f.address, company: f.name, stage: 'Prospect' })?.person, trade = trades(f.sic).join(', ');
      const c = {
        accountNumber: randomRef('ACC'), name: f.name, company: f.name, crn: f.number, email: '', phone: '', billingAddress: f.address, shippingAddress: '', stage: 'Prospect', leadSource: 'Companies House', marketingConsent: 'unknown',
        accountManager: to?.name ?? me.name, ownerId: to ? to.id : me.id, internalNotes: `[FOUND ${at.slice(0, 10)}] At Companies House, by ${me.name}.${trade ? ` Trade: ${trade}.` : ''}`, createdAt: at, updatedAt: at, synced: false,
      } as Contact;
      const id = (await db.contacts.add(c)) as number;
      await db.outbox.add({ type: 'INSERT', table: 'contacts', payload: { accountNumber: c.accountNumber }, timestamp: now.getTime() } as any);
      ids.push(id);
    }
    return { added: ids.length, already: list.length - ids.length, ids };
  });
  if (out.added) globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return out;
}
