// packages/storage/src/recordTables.ts
//
// Procurement (vendors, purchase orders, quotes), dispatch orders, credit
// notes, financial transactions and shipping costs used to be one JSON block
// each in localDocs. They are now proper IndexedDB tables, one row per record
// with a stable ID, so screens share one live copy (no more two screens
// saving over each other) and records can sync one at a time.
//
// migrateLegacyRecords() moves any old block into its table once, checks
// every record arrived, and only then removes the block.

import { db } from './db';
import { localDocs, LocalDocKey } from './localDocs';
import { newRecordId } from './contract/ids';

export const RECORD_TABLES = {
  procurementVendors: 'biscuit_crm_procurement_vendors',
  purchaseOrders: 'biscuit_crm_procurement_pos',
  vendorQuotes: 'biscuit_crm_procurement_quotes',
  dispatchOrders: 'biscuit_crm_dispatch_orders',
  creditNotes: 'biscuit_crm_credit_notes',
  financialTransactions: 'biscuit_crm_financial_transactions',
  shippingCosts: 'biscuit_crm_daily_shipping_costs',
} as const satisfies Record<string, LocalDocKey>;

export type RecordTableName = keyof typeof RECORD_TABLES;

export interface StoredRecord {
  id: string;
  /** When this device first stored it; keeps lists in a stable newest-first order. */
  recordedAt?: string;
  [key: string]: unknown;
}

function table(name: RecordTableName) {
  return db.table<StoredRecord, string>(name);
}

/** Gives a record an ID and a recorded time if it has none. */
export function prepareRecord<T extends Record<string, any>>(rec: T, now = new Date().toISOString()): T & StoredRecord {
  const id = rec.id != null && String(rec.id).trim() ? String(rec.id) : newRecordId();
  return { ...rec, id, recordedAt: rec.recordedAt || rec.timestamp || rec.createdAt || now } as T & StoredRecord;
}

/** Old dispatch orders kept items as a single string; make them a one-item list rather than drop them. */
function normalise(name: RecordTableName, rec: Record<string, any>): Record<string, any> {
  if (name === 'dispatchOrders' && !Array.isArray(rec.items)) {
    const text = typeof rec.items === 'string' ? rec.items : 'Items';
    return { ...rec, items: [{ id: `${rec.id || 'item'}-1`, name: text, quantity: 1, location: '', status: 'Reserved' }] };
  }
  return rec;
}

export function sortNewestFirst<T extends StoredRecord>(rows: T[]): T[] {
  return [...rows].sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')) || String(b.id).localeCompare(String(a.id)));
}

export async function listRecords<T = StoredRecord>(name: RecordTableName): Promise<T[]> {
  return sortNewestFirst(await table(name).toArray()) as unknown as T[];
}

export async function addRecord<T extends Record<string, any>>(name: RecordTableName, rec: T): Promise<T & StoredRecord> {
  const row = prepareRecord(rec);
  await table(name).put(row);
  return row;
}

/** Writes the difference between two versions of a list: changed rows put, missing rows deleted. */
export async function saveListDiff(name: RecordTableName, before: StoredRecord[], after: StoredRecord[]): Promise<void> {
  const prev = new Map(before.map((r) => [r.id, JSON.stringify(r)]));
  const next = new Set(after.map((r) => r.id));
  const changed = after.filter((r) => prev.get(r.id) !== JSON.stringify(r));
  const removed = before.filter((r) => !next.has(r.id)).map((r) => r.id);
  if (!changed.length && !removed.length) return;
  await db.transaction('rw', table(name), async () => {
    if (changed.length) await table(name).bulkPut(changed);
    if (removed.length) await table(name).bulkDelete(removed);
  });
}

export interface MigrationResult {
  moved: Partial<Record<RecordTableName, number>>;
  problems: string[];
}

/** Moves old JSON blocks into their tables. Safe to run more than once. */
export async function migrateLegacyRecords(): Promise<MigrationResult> {
  const result: MigrationResult = { moved: {}, problems: [] };
  for (const [name, key] of Object.entries(RECORD_TABLES) as [RecordTableName, LocalDocKey][]) {
    const raw = localDocs.getItem(key);
    if (raw == null) continue;
    let items: unknown;
    try {
      items = JSON.parse(raw);
    } catch {
      result.problems.push(`${key} could not be read; it has been left as it is.`);
      continue;
    }
    if (!Array.isArray(items)) {
      result.problems.push(`${key} is not a list; it has been left as it is.`);
      continue;
    }
    // Duplicate IDs in an old block would collapse into one row: give later copies new IDs.
    const seen = new Set<string>();
    const rows = items
      .filter((x) => x && typeof x === 'object')
      .map((x, i) => {
        let rec = prepareRecord(normalise(name, x as Record<string, any>), new Date(Date.now() - i).toISOString());
        if (seen.has(rec.id)) rec = { ...rec, id: newRecordId() };
        seen.add(rec.id);
        return rec;
      });
    await table(name).bulkPut(rows);
    const stored = await table(name).bulkGet(rows.map((r) => r.id));
    if (stored.some((s) => !s)) {
      result.problems.push(`${key}: not every record arrived in the new table; the old copy has been kept.`);
      continue;
    }
    localDocs.removeItem(key);
    result.moved[name] = rows.length;
  }
  return result;
}
