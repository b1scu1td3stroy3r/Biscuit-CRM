// packages/storage/src/unsubscribes.ts
//
// Applies unsubscribes: from the relay (link clicks), or recorded by hand.
// An unsubscribe goes on the suppression list (kept even if the contact is
// deleted) and marks matching contacts as opted out.

import { db } from './db';
import { Suppression, verifyUnsubscribe } from './marketing';

export async function suppress(email: string, reason: Suppression['reason'], campaignId?: string, at = new Date().toISOString()) {
  const id = email.trim().toLowerCase();
  if (!id) return;
  await db.marketingSuppressions.put({ id, reason, campaignId, at });
  const matches = await db.contacts.filter(c => String(c.email || '').trim().toLowerCase() === id).toArray();
  for (const c of matches) {
    if (c.id) await db.contacts.update(c.id, { marketingConsent: 'opted_out', consentSource: reason === 'unsubscribed' ? 'Unsubscribe link' : 'Recorded by hand', consentAt: at, updatedAt: at });
  }
}

export async function resubscribe(email: string, source: string) {
  const id = email.trim().toLowerCase();
  await db.marketingSuppressions.delete(id);
  const at = new Date().toISOString();
  const matches = await db.contacts.filter(c => String(c.email || '').trim().toLowerCase() === id).toArray();
  for (const c of matches) if (c.id) await db.contacts.update(c.id, { marketingConsent: 'opted_in', consentSource: source, consentAt: at, updatedAt: at });
}

/** For relay events with source "unsubscribe". Returns true if one was applied. */
export async function applyUnsubscribeEvent(body: string, receivedAt: string): Promise<boolean> {
  const campaigns = [...await db.campaigns.toArray(), ...await db.automations.toArray()];
  const ok = await verifyUnsubscribe(body, campaigns);
  if (!ok) return false;
  await suppress(ok.email, 'unsubscribed', ok.campaignId, receivedAt);
  return true;
}
