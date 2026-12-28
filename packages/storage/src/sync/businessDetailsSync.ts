// packages/storage/src/sync/businessDetailsSync.ts
//
// Shares the business's name, address, contact and bank details through team
// sync, so everyone's invoices, purchase orders and emails carry them. The VAT
// number has its own rules (vatNumberSync.ts). Terms, numbering, reminders and
// credit rules stay on each device.
//
// Each detail is settled on its own, so one person changing the address and
// another the bank account at the same time both count.

import { BUSINESS_DETAILS_EVENT, BusinessDetails, DetailKey, loadInvoiceSettings, patchCompany, savedDetails, SHARED_DETAILS } from '../invoiceSettings';
import type { SyncEngine } from './engine';
import { saveOver, View } from './whoChanged';

export const BUSINESS_DETAILS = 'businessDetails' as const;
const RECORD_ID = 'business-details';

/** `at` says when each detail was last changed; one that isn't there was never shared. */
export interface SharedDetails { values: Partial<BusinessDetails>; at: Partial<Record<DetailKey, string>>; by: string }
/** What this device last agreed with the team, and when its own copy was last saved at that point. */
export interface SeenDetails { values: Partial<BusinessDetails>; at: string }

export const DETAIL_LABELS: Record<DetailKey, string> = {
  name: 'business name', address: 'address', email: 'email', phone: 'phone number', companyNumber: 'company number', bankName: 'bank name',
  sortCode: 'sort code', accountNumber: 'account number', iban: 'IBAN', bic: 'BIC', footer: 'invoice footer',
};

export function sharedDetails(engine: SyncEngine, spaceId: string): SharedDetails | null {
  const r = engine.get(RECORD_ID);
  return !r || r.spaceId !== spaceId || r.deleted ? null : readDetails(r.data);
}
export function readDetails(d: any): SharedDetails {
  const out: SharedDetails = { values: {}, at: {}, by: String(d.by || 'Someone') };
  for (const k of SHARED_DETAILS) if (typeof d.at?.[k] === 'string') { out.values[k] = String(d.values?.[k] ?? '').slice(0, 2000); out.at[k] = d.at[k]; }
  return out;
}

/** Two people changed them at once: the later change to each detail counts. */
export function mergeDetails(all: Record<string, unknown>[]): Record<string, unknown> {
  const out = { values: {} as any, at: {} as any, by: '' };
  let newest = '';
  for (const d of all as any[]) for (const k of SHARED_DETAILS) {
    const at = d.at?.[k], v = String(d.values?.[k] ?? '');
    if (typeof at !== 'string') continue;
    if (!out.at[k] || at > out.at[k] || (at === out.at[k] && v > out.values[k])) { out.at[k] = at; out.values[k] = v; }
    if (at > newest || (at === newest && String(d.by) > out.by)) { newest = at; out.by = String(d.by); }
  }
  return out;
}

export interface Who { name: string; email?: string; mayChange: boolean; isMD: boolean }

/**
 * Keeps the details the same for the whole team. Someone who may change them
 * (Finance or the MD) and has saved a change since `seen` shares it; otherwise
 * the team's are taken. The save has to be newer than what was last agreed, so
 * restoring an old backup can't bring old bank details back. A Finance or MD
 * device that joins with something different keeps it until they choose.
 */
export async function followDetails(engine: SyncEngine, spaceId: string, seen: SeenDetails | undefined, who: Who, view: View, choice?: 'team' | 'mine'): Promise<{ seen?: SeenDetails; differs: DetailKey[] }> {
  const saved = await savedDetails();
  const here: BusinessDetails = { ...saved.values };
  if (!seen) {
    // Things typed elsewhere in Biscuit before there were invoice settings.
    const { company } = await loadInvoiceSettings();
    for (const k of SHARED_DETAILS) if (k !== 'email' && !here[k]) here[k] = (company[k] || '').trim();
  }
  const team = view.data && readDetails(view.data);
  const agreed: Partial<BusinessDetails> = {}, share: Partial<BusinessDetails> = {}, take: Partial<BusinessDetails> = {}, differs: DetailKey[] = [];
  for (const k of SHARED_DETAILS) {
    const h = here[k], t = team?.values[k], old = seen?.values[k];
    if (h === (t ?? '')) agreed[k] = h;
    else if (old !== undefined) {
      if (who.mayChange && h !== old && saved.at > seen!.at) share[k] = h;
      else if (t !== undefined) take[k] = t;
      else agreed[k] = h;
    } else if (k === 'email' && h && h.toLowerCase() === who.email?.toLowerCase()) {
      // Filled in from their own sign-in, so it's only the business's if nobody has given a better one.
      if (t) take[k] = t;
      else if (who.isMD && who.mayChange) share[k] = h;
      else agreed[k] = h;
    } else if (!who.mayChange) {
      if (t !== undefined) take[k] = t; else agreed[k] = h;
    } else if (!h) take[k] = t!;
    else if (!t || choice === 'mine') share[k] = h;
    else if (choice === 'team') take[k] = t;
    else differs.push(k);
  }
  let at = saved.at;
  if (Object.keys(take).length) {
    const now = await patchCompany(take, saved.at);
    if (!now) return { seen, differs }; // they saved the form meanwhile: next time round
    at = now;
    globalThis.dispatchEvent?.(new Event(BUSINESS_DETAILS_EVENT));
  }
  if (Object.keys(share).length) {
    const next: SharedDetails = { values: { ...team?.values, ...share }, at: { ...team?.at }, by: who.name };
    // Later than the team's own, even if this computer's clock is behind.
    for (const k of Object.keys(share) as DetailKey[]) next.at[k] = new Date(Math.max(Date.now(), (Date.parse(team?.at[k] || '') || 0) + 1)).toISOString();
    saveOver(engine, spaceId, BUSINESS_DETAILS, view, next as any);
  }
  return { seen: { values: { ...agreed, ...take, ...share }, at }, differs };
}
