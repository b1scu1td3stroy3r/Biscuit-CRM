// packages/storage/src/customerStage.ts
//
// Moves a customer along the pipeline when they buy, so someone with an order
// or an invoice isn't still listed as a lead.

import { db, Contact } from './db';

type Stage = Contact['stage'];
const EARLY: Stage[] = ['Prospect', 'Lead', 'Callback', 'Winback', 'Procurement'];

/** Only ever forward: a customer in Retention who orders again stays there. */
export function stageAfter(stage: Stage | undefined, event: 'bought' | 'dispatched'): Stage | null {
  const early = !stage || EARLY.includes(stage);
  if (event === 'bought') return early ? 'Sales' : null;
  return early || stage === 'Sales' ? 'Logistics' : null;
}

export async function advanceCustomer(contactId: number | undefined, event: 'bought' | 'dispatched'): Promise<Stage | null> {
  if (contactId == null) return null;
  const c = await db.contacts.get(contactId);
  const stage = c && stageAfter(c.stage, event);
  if (!stage) return null;
  const now = new Date().toISOString();
  await db.contacts.update(contactId, { stage, synced: false, updatedAt: now });
  await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, stage, updatedAt: now }, timestamp: Date.now() });
  globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return stage;
}
