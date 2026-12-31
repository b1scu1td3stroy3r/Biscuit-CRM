// packages/storage/src/ownFieldStore.ts
//
// Saves what's in a business's own fields (ownFields.ts) on a record.

import { db } from './db';
import { loadStructure } from './approvals';
import { loadLocks, ownDetail } from './locks';
import { checkMayOwn, plainValue } from './kept';
import type { ScoreBook } from './leadScoring';
import { cantRead, fieldsOn, OwnField, OwnOn, OwnValue, ownValue } from './ownFields';

/** Without any that are locked, so a screen, rule or import can't use one by accident. For those, see lockStore.ts. */
export const ownFields = async (on?: OwnOn): Promise<OwnField[]> => { const [setup, locks] = await Promise.all([loadStructure(), loadLocks()]), all = (setup.ownFields ?? []).filter((f) => !locks.has(ownDetail(f.id))); return on ? fieldsOn(all, on) : all; };
/** The formulas and scoring, with the fields they can use. Locked ones are left out, so nothing worked out can give one away. */
export async function scoreBook(): Promise<ScoreBook> {
  const [setup, own] = await Promise.all([loadStructure(), ownFields()]);
  return { own, worked: setup.workedOut ?? [], scoring: setup.leadScoring };
}
export const everyOwnField = async (): Promise<OwnField[]> => (await loadStructure()).ownFields ?? [];
export const OWN_TABLE: Record<OwnOn, string> = { customer: 'contacts', job: 'jobs', stock: 'inventory', supplier: 'procurementVendors' };

/** Changes only the fields given, on the record as it is now. Undefined empties one. */
export async function saveOwn(on: OwnOn, id: number | string, change: Record<string, OwnValue | undefined>): Promise<Record<string, unknown>> {
  const fields = await ownFields(on), table = db.table(OWN_TABLE[on]);
  const was = ((await table.get(id as any)) as any)?.customFields ?? {};
  await checkMayOwn(Object.keys(change).filter((k) => plainValue(was[k]) !== plainValue(change[k])));
  const next = await db.transaction('rw', table, db.outbox, async () => {
    const r: any = await table.get(id as any);
    if (!r) throw new Error('That no longer exists.');
    const values: Record<string, unknown> = { ...(r.customFields && typeof r.customFields === 'object' ? r.customFields : {}) };
    for (const [k, v] of Object.entries(change)) {
      const f = fields.find((x) => x.id === k);
      if (!f) throw new Error('One of these fields has been taken away. Close this and open it again.');
      if (v === undefined || v === false) { delete values[k]; continue; }
      if (ownValue(f, { [k]: v }) === undefined) throw new Error(cantRead(f));
      values[k] = v;
    }
    const updatedAt = new Date().toISOString(), patch = { customFields: values, updatedAt, ...(on === 'customer' ? { synced: false } : {}) };
    await table.update(id as any, patch);
    if (on === 'customer') await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id, customFields: values, updatedAt }, timestamp: Date.parse(updatedAt) } as any);
    return values;
  });
  if (on === 'customer') globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return next;
}
