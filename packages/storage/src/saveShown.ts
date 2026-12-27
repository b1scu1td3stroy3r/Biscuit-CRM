// Saves a record from the copy a screen was showing. If team sync gave it an ID
// after the screen was opened, that ID isn't in the copy, and replacing the row
// would lose it: colleagues would get the same person or ticket a second time.

import type { Table } from 'dexie';

const FROM_SYNC = ['syncId', 'syncHash', 'syncVersion', 'synced', 'syncRefs', 'syncAliases', 'sharedId'] as const;

export async function saveShown<T extends { id?: any }>(table: Table<T, any>, shown: T): Promise<void> {
  await table.db.transaction('rw', table, async () => {
    const now = (await table.get(shown.id)) as Record<string, unknown> | undefined;
    const kept = Object.fromEntries(FROM_SYNC.filter((f) => now?.[f] !== undefined && (shown as any)[f] === undefined).map((f) => [f, now![f]]));
    await table.put({ ...shown, ...kept });
  });
}
