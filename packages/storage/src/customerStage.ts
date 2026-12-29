// packages/storage/src/customerStage.ts
//
// Moves a customer along the pipeline when they buy, so someone with an order
// or an invoice isn't still listed as a lead.

import { db, Contact } from './db';
import { loadIdentity } from './identity';
import { moveCustomer } from './salesStepStore';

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
  // It has already happened, so no step stands in the way; any that were missed are logged.
  await moveCustomer(contactId, stage, loadIdentity()?.name || 'Biscuit CRM', event === 'bought' ? 'They bought' : 'Their order was dispatched');
  globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return stage;
}
