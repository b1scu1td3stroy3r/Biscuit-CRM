// packages/storage/src/companyFinderStore.ts
//
// Adds companies someone chose (companyFinder.ts) as prospects.

import { Contact, db } from './db';
import { Find, knownCompanies } from './companyFinder';
import { loadSharer } from './leadSharingStore';
import { contactsIn, knownPlaces, Place } from './placesFinder';
import { randomRef } from './refs';
import { safeLink } from './workBoards';
import { trades } from './companyFacts';

/**
 * They're Prospects, not new leads: nobody has been in touch, so nobody's waiting
 * for a reply. Whether the company's in trouble hasn't been checked in full, so
 * that isn't claimed either; the customer's panel has the button for it.
 */
export const addProspects = (list: Find[], me: Me, share: boolean, now?: Date) => add<Find>(list, knownCompanies, (f) => f.number, (f) => { const trade = trades(f.sic).join(', '); return { name: f.name, company: f.name, crn: f.number, billingAddress: f.address, leadSource: 'Companies House', note: `At Companies House, by ${me.name}.${trade ? ` Trade: ${trade}.` : ''}` }; }, me, share, now);
/** From the map. It doesn't say whether they're a company or a sole trader, so neither does this. */
export const addPlaces = (list: Place[], me: Me, share: boolean, now?: Date) => add<Place>(list, knownPlaces, (p) => p.id, (p) => ({ name: p.name, company: p.name, crn: '', billingAddress: p.address, phone: p.phone, email: p.email, ...(p.website ? { website: p.website } : {}), leadSource: 'Local search', note: `On OpenStreetMap, by ${me.name}.${p.kind ? ` ${p.kind}.` : ''} Not known whether they’re a company or a sole trader.` }), me, share, now);

type Me = { id?: number; name: string };
async function add<T>(list: T[], knower: (all: Contact[]) => (x: T) => Contact | undefined, idOf: (x: T) => string, make: (x: T) => Partial<Contact> & { note: string }, me: Me, share: boolean, now = new Date()): Promise<{ added: number; already: number; ids: number[] }> {
  const sharer = share ? await loadSharer().catch(() => null) : null, at = now.toISOString();
  const out = await db.transaction('rw', db.contacts, db.outbox, async () => {
    // From what's saved now: a colleague may have added one since the search.
    const known = knower(await db.contacts.toArray()), done = new Set<string>(), ids: number[] = [];
    for (const f of list) {
      if (done.has(idOf(f)) || known(f)) continue;
      done.add(idOf(f));
      const { note, ...facts } = make(f), to = sharer?.({ billingAddress: facts.billingAddress, company: facts.company, stage: 'Prospect' })?.person;
      const c = {
        accountNumber: randomRef('ACC'), email: '', phone: '', shippingAddress: '', ...facts, stage: 'Prospect', marketingConsent: 'unknown',
        accountManager: to?.name ?? me.name, ownerId: to ? to.id : me.id, internalNotes: `[FOUND ${at.slice(0, 10)}] ${note}`, createdAt: at, updatedAt: at, synced: false,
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

/** Fills in a phone number, email or website someone picked from a page they pasted. Never replaces one that's there. */
export async function fillContact(id: number, got: { phone?: string; email?: string; website?: string }, now = new Date()): Promise<void> {
  const at = now.toISOString(), site = got.website ? safeLink(got.website) : undefined;
  if (site === null) throw new Error('That isn’t a web address.');
  const read = contactsIn(`${got.phone ?? ''}\n${got.email ?? ''}`);
  if ((got.phone && !read.phones.length) || (got.email && !read.emails.length)) throw new Error('That phone number or email can’t be read.');
  await db.transaction('rw', db.contacts, db.outbox, async () => {
    const c = await db.contacts.get(id);
    if (!c || c.isDeleted) throw new Error('That customer no longer exists.');
    const change = { ...(got.phone && !c.phone ? { phone: read.phones[0] } : {}), ...(got.email && !c.email ? { email: read.emails[0] } : {}), ...(site ? { website: site } : {}), updatedAt: at };
    await db.contacts.update(id, { ...change, synced: false });
    await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id, ...change }, timestamp: now.getTime() } as any);
  });
  globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
}
