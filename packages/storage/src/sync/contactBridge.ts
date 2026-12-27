// packages/storage/src/sync/contactBridge.ts
//
// Contacts through the general table bridge (tableBridge.ts). Kept as its own
// entry point for the contact-only tests and callers.

import type { Contact } from '../db';
import type { SyncEngine, SyncReport } from './engine';
import type { SyncedRecord } from './types';
import { applyRemoteChanges, BridgeMeta, conflictsFor, fingerprint, LocalTable, recordLocalChanges, syncableData as tableSyncable, TableSpec } from './tableBridge';

export type { BridgeMeta } from './tableBridge';
export { fingerprint } from './tableBridge';

export const CONTACT_ENTITY = 'contact';

export const CONTACT_SPEC: TableSpec = {
  entityType: CONTACT_ENTITY,
  table: 'contacts',
  key: 'auto',
  localOnly: ['ownerId', 'secondaryAssigneeIds'],
  // Whoever sent them is another customer, whose number differs on every computer.
  refs: { referredById: { entityType: CONTACT_ENTITY } },
};

export interface LocalContacts {
  all(): Promise<Contact[]>;
  add(c: Contact): Promise<number>;
  update(id: number, changes: Partial<Contact>): Promise<void>;
  remove(id: number): Promise<void>;
}

export function syncableData(c: Contact): Record<string, unknown> {
  return tableSyncable(CONTACT_SPEC, c);
}

export interface ContactSyncResult {
  report: SyncReport;
  recorded: number;
  applied: { added: number; updated: number; removed: number };
  conflicts: SyncedRecord[];
}

export async function runContactSync(engine: SyncEngine, local: LocalContacts, spaceId: string, meta: BridgeMeta): Promise<ContactSyncResult> {
  const table = local as unknown as LocalTable;
  const recorded = await recordLocalChanges(engine, table, CONTACT_SPEC, spaceId, meta);
  const report = await engine.sync();
  const applied = await applyRemoteChanges(engine, table, CONTACT_SPEC, spaceId, meta);
  return { report, recorded, applied, conflicts: conflictsFor(engine, spaceId, [CONTACT_ENTITY]) };
}
