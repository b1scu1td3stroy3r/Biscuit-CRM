// packages/storage/src/sync/vatNumberSync.ts
//
// Shares the business's VAT number through team sync. Biscuit adds VAT to a new
// quote or invoice only when there's a number, so a colleague without it would
// leave VAT off. The rest of the business details stay on each device.

import { BUSINESS_DETAILS_EVENT, InvoiceSettings, loadInvoiceSettings, plainVatNumber, saveInvoiceSettings } from '../invoiceSettings';
import type { SyncEngine } from './engine';

export const VAT_NUMBER = 'vatNumber';
const RECORD_ID = 'business-vat-number';

/** An empty number means the business stopped being registered. */
export interface SharedVatNumber { number: string; by: string; at: string }

export function sharedVatNumber(engine: SyncEngine, spaceId: string): SharedVatNumber | null {
  const r = engine.get(RECORD_ID);
  return r && r.spaceId === spaceId && !r.deleted ? (r.data as unknown as SharedVatNumber) : null;
}

/** Two people changed it at once: the later change counts. */
export const latestVatNumber = (all: Record<string, unknown>[]): Record<string, unknown> =>
  [...all].sort((a, b) => String(b.at).localeCompare(String(a.at)) || String(b.number).localeCompare(String(a.number)))[0];

async function take(s: InvoiceSettings, number: string) {
  await saveInvoiceSettings({ ...s, company: { ...s.company, vatNumber: number }, vatRemoved: number ? undefined : s.company.vatNumber });
  globalThis.dispatchEvent?.(new Event(BUSINESS_DETAILS_EVENT));
}

/**
 * Keeps the VAT number the same for the whole team. `seen` is what this device
 * last agreed with the team. Someone who may change it (Finance or the MD) and
 * has since done so shares it; otherwise the team's is taken. A blank only
 * counts as a change if they took the number out, so a restored backup can't.
 * A device that joins with a different number keeps it, and is told.
 */
export async function followVatNumber(engine: SyncEngine, spaceId: string, seen: string | undefined, mayChange: boolean, by: string): Promise<{ seen?: string; differs?: string }> {
  const settings = await loadInvoiceSettings();
  const here = settings.company.vatNumber?.trim() || '';
  const same = (a: string, b: string) => plainVatNumber(a) === plainVatNumber(b);
  const share = () => {
    engine.put(spaceId, VAT_NUMBER, RECORD_ID, { number: here, by, at: new Date().toISOString() });
    return { seen: here };
  };
  const team = sharedVatNumber(engine, spaceId);
  if (!team) return here && mayChange ? share() : {};
  if (same(here, team.number)) return { seen: here };
  if (seen === undefined) {
    if (here) return { differs: here };
  } else if (mayChange && !same(here, seen) && (here || settings.vatRemoved)) return share();
  await take(settings, team.number);
  return { seen: team.number };
}
