// packages/storage/src/companyCheck.ts
//
// Keeps what Companies House said on the customer, and puts them on credit hold
// if the company is in trouble. Used by the customer panel, Finance and the
// add-customer form, so they all agree on what counts.

import { Contact, db } from './db';
import { CompanyFacts, inTrouble, sayStatus } from './companyFacts';

export interface SavedCompany extends CompanyFacts { checkedAt: string; by?: string }
export const savedCompany = (c: Contact): SavedCompany | null => (c.companyFacts && typeof c.companyFacts === 'object' && c.companyFacts.number && c.companyFacts.status && c.companyFacts.number === c.crn ? (c.companyFacts as SavedCompany) : null);

/** Finance putting a hold on or lifting it. The old reason goes: it was for the hold before. */
export const changeHold = (hold: boolean): Partial<Contact> => ({ creditHold: hold, creditHoldReason: undefined });

/** Saves the check. Only fills in what's empty: a name or address someone typed is never replaced. */
export async function saveCompany(contactId: number, f: CompanyFacts, by: string, now = new Date()): Promise<{ held: boolean }> {
  const at = now.toISOString();
  return db.transaction('rw', [db.contacts, db.newsFeed, db.outbox], async () => {
    const c = await db.contacts.get(contactId);
    if (!c || c.isDeleted) throw new Error('That customer no longer exists.');
    const bad = inTrouble(f.status), was = savedCompany(c), held = bad && !c.creditHold;
    // Once somebody has let them off a hold, only fresh trouble puts it back.
    const known = bad && was?.status === f.status;
    const hold = bad && !known;
    await db.contacts.update(contactId, {
      crn: f.number, companyHouseStatus: f.status, companyVerifiedAt: at, companyFacts: { ...f, checkedAt: at, by },
      ...(!String(c.company || '').trim() ? { company: f.name } : {}),
      ...(!String(c.billingAddress || '').trim() && f.address ? { billingAddress: f.address } : {}),
      ...(hold ? { creditHold: true, upfrontOnly: true, ...(held ? { creditHoldReason: `Companies House: ${sayStatus(f.status)}` } : {}) } : {}),
      synced: false, updatedAt: at,
    });
    await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, updatedAt: at }, timestamp: now.getTime() });
    if (hold) await db.newsFeed.add({ title: `${c.company || c.name}: ${sayStatus(f.status)}`, content: `Companies House says ${f.name} (${f.number}) is not trading normally. They’re on credit hold.`, category: 'Credit Control', department: 'Finance', actor: by, badgeColor: 'border-rose-500/40 text-rose-400 bg-rose-500/10', createdAt: at } as any);
    return { held: hold && held };
  });
}
