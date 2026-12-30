// packages/storage/src/referralStore.ts
//
// Saves who sent a customer, and when they were thanked for it.

import { Contact, db } from './db';
import { given, isReferred, RewardGiven, tidy } from './referrals';
import { homeSign } from './homeCurrency';

async function change(contactId: number, patch: Partial<Contact>): Promise<void> {
  const now = new Date().toISOString();
  await db.contacts.update(contactId, { ...patch, synced: false, updatedAt: now });
  await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, ...patch, updatedAt: now }, timestamp: Date.parse(now) });
}

/** A customer you already have, or the name of someone who isn't one. Neither takes it off. */
export async function setReferrer(contactId: number, from: { id?: number; name?: string }): Promise<void> {
  await db.transaction('rw', db.contacts, db.outbox, async () => {
    const c = await db.contacts.get(contactId);
    if (!c) return;
    if (c.partnerId && (from.id != null || tidy(from.name))) throw new Error('A partner’s already down as having sent them. Take that off first, or you could pay twice.');
    if (from.id === contactId) throw new Error('They can’t have sent themselves.');
    if (given(c)) throw new Error('The reward has already been given. Undo that first, in Marketing → Referrals.');
    const who = from.id != null ? await db.contacts.get(from.id) : undefined;
    if (from.id != null && (!who || who.isDeleted)) throw new Error('That customer isn’t in Biscuit CRM any more.');
    const name = who ? who.company || who.name : tidy(from.name);
    // The name is kept as well, so it still says who if their record goes.
    // syncRefs: a customer team sync was still waiting for, who isn't the answer any more.
    await change(contactId, { syncRefs: undefined, referredById: who?.id, referredBy: name || undefined, ...(name && !c.leadSource ? { leadSource: 'Referral' } : {}) });
  });
}

export async function giveReward(contactId: number, amount: number, by: string, note = ''): Promise<void> {
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter what it was worth, or 0 if you’re not giving one.');
  await db.transaction('rw', db.contacts, db.outbox, db.auditLogs, async () => {
    const c = await db.contacts.get(contactId);
    if (!c || !isReferred(c)) throw new Error('Nobody is down as having sent them.');
    if (given(c)) throw new Error('Someone has already recorded this one.');
    const at = new Date().toISOString(), worth = Math.round(amount * 100) / 100;
    const done: RewardGiven = { amount: worth, at, by: by || 'Someone', ...(tidy(note) ? { note: tidy(note) } : {}) };
    await change(contactId, { referralReward: done });
    await log(done.by, c, `reward of ${homeSign()}${worth.toFixed(2)} recorded for ${tidy(c.referredBy) || 'whoever sent them'}`, at);
  });
}

export async function undoReward(contactId: number, by: string): Promise<void> {
  await db.transaction('rw', db.contacts, db.outbox, db.auditLogs, async () => {
    const c = await db.contacts.get(contactId), had = c && given(c);
    if (!c || !had) return;
    await change(contactId, { referralReward: undefined });
    await log(by || 'Someone', c, `reward of ${homeSign()}${had.amount.toFixed(2)} taken back off the record`);
  });
}

const log = (actor: string, c: Contact, details: string, timestamp = new Date().toISOString()) =>
  db.auditLogs.add({ timestamp, actor, action: 'REFERRAL', entityId: `Contact_${c.id}`, details: `${c.name} [${c.accountNumber}]: ${details}` });
