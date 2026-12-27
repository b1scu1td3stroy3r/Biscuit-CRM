// packages/storage/src/localDocs.ts
//
// Business data that used to sit in localStorage (procurement, dispatch, credit
// notes, transactions, the security audit log and a few settings) now lives in
// IndexedDB, in the `localDocs` table, alongside every other table.
//
// IndexedDB reads are asynchronous, but these screens read synchronously while
// rendering. So the table is loaded into memory once at start-up
// (hydrateLocalDocs), reads come from memory, and every write goes to both.
//
// Each key still holds a JSON block rather than one row per record; turning
// them into proper tables with record IDs comes with the sync wiring
// (docs/sync-and-access.md).

import { db } from './db';

/** Every key that moved out of localStorage. Secrets are not on this list. */
export const LOCAL_DOC_KEYS = [
  'biscuit_audit_logs',
  'biscuit_app_connectors',
  'biscuit_crm_bank_details',
  'biscuit_crm_credit_notes',
  'biscuit_crm_daily_shipping_costs',
  'biscuit_crm_dispatch_orders',
  'biscuit_crm_financial_transactions',
  'biscuit_crm_hmrc_receipts',
  'biscuit_crm_hmrc_settings',
  'biscuit_crm_inventory',
  'biscuit_crm_mailchimp_list',
  'biscuit_crm_procurement_pos',
  'biscuit_crm_procurement_quotes',
  'biscuit_crm_procurement_vendors',
  'biscuit_crm_supplier_bank_checks',
  'biscuit_crm_supplier_bank_details',
  'biscuit_crm_supplier_bank_votes',
  'biscuit_dept_ownership',
] as const;
export type LocalDocKey = (typeof LOCAL_DOC_KEYS)[number];
const KEY_SET = new Set<string>(LOCAL_DOC_KEYS);

const cache = new Map<string, string>();
let hydrated: Promise<{ migrated: number }> | null = null;

/**
 * Load the table into memory, and move any data still in localStorage into it.
 * A localStorage key is removed only after its value has been written to
 * IndexedDB and read back identical. Safe to call more than once.
 */
export function hydrateLocalDocs(): Promise<{ migrated: number }> {
  if (!hydrated) {
    hydrated = (async () => {
      const rows = await db.localDocs.toArray();
      for (const r of rows) cache.set(r.key, r.value);

      let migrated = 0;
      const ls = globalThis.localStorage;
      for (const key of LOCAL_DOC_KEYS) {
        const legacy = ls?.getItem(key);
        if (legacy === null || legacy === undefined) continue;
        if (!cache.has(key)) {
          await db.localDocs.put({ key, value: legacy, updatedAt: new Date().toISOString() });
          const check = await db.localDocs.get(key);
          if (check?.value !== legacy) continue; // keep the original if the copy did not verify
          cache.set(key, legacy);
          migrated++;
        }
        ls?.removeItem(key);
      }
      return { migrated };
    })().catch((err) => {
      hydrated = null; // allow a retry
      throw err;
    });
  }
  return hydrated;
}

function assertKey(key: string): asserts key is LocalDocKey {
  if (!KEY_SET.has(key)) throw new Error(`Unknown local document key: ${key}`);
}

export const localDocs = {
  getItem(key: LocalDocKey): string | null {
    assertKey(key);
    return cache.has(key) ? cache.get(key)! : null;
  },
  setItem(key: LocalDocKey, value: string): void {
    assertKey(key);
    cache.set(key, value);
    db.localDocs.put({ key, value, updatedAt: new Date().toISOString() }).catch((err) => console.error(`Saving ${key} failed:`, err));
  },
  removeItem(key: LocalDocKey): void {
    assertKey(key);
    cache.delete(key);
    db.localDocs.delete(key).catch((err) => console.error(`Removing ${key} failed:`, err));
  },
};

/** For restore and tests: replace the in-memory copy after the table changed underneath it. */
export async function reloadLocalDocs(): Promise<void> {
  cache.clear();
  for (const r of await db.localDocs.toArray()) cache.set(r.key, r.value);
}
