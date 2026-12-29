# Stable IDs and the migration plan

How Biscuit CRM moves from browser-only numeric IDs to globally unique IDs without losing a record or a link. Part of milestone B in [architecture.md](architecture.md).

## The problem

IndexedDB numbers records 1, 2, 3 in each browser. Two devices both create "contact 5", and when they sync, one overwrites the other or links point at the wrong record. Records also refer to each other by these numbers ([inventory.md, section 2](inventory.md#2-references-between-records)), so changing an ID means changing every link to it.

## The record envelope

Every synchronised record becomes a `StoredRecord` (`packages/storage/src/contract/types.ts`):

| Field | Purpose |
| :--- | :--- |
| `meta.id` | UUIDv7: unique on every device without coordination, and sorted by creation time |
| `meta.workspaceId` | The tenant the record belongs to |
| `meta.entityType`, `meta.schemaVersion` | What it is, and which shape its data has |
| `meta.createdAt`, `meta.updatedAt`, `createdBy`, `updatedBy` | When and by whom |
| `meta.revision` | Increments on every write, for conflict detection |
| `meta.deleted`, `meta.deletedAt` | Deletion tombstone, kept so deletions sync |
| `meta.legacyId` | The old numeric ID, for tracing during and after migration |
| `data` | The business fields, with references rewritten to UUIDs |

Provider file IDs and ETags are kept separately, in `ProviderRef`, so a record does not change when it moves between Google and Microsoft.

## The steps

No step deletes or replaces data until the step after it has verified the result.

1. **Back up and verify.** Write a full backup to Drive and read it back (`backupToDrive`). Also download a local copy. Stop if either fails.
2. **Plan.** Run `planIdMigration` on the backup snapshot. It gives every record a UUID, keeps the old ID in `legacyId`, and rewrites every known reference. It reads and writes nothing else.
3. **Review issues.** The plan lists anything it could not resolve: dangling links, records without keys, duplicate keys, and links whose target is not a table yet (journal entries pointing at orders or POs). Show these to the user. Unresolved values are kept as they were, never dropped.
4. **Verify independently.** `verifyMigration` re-checks the output without trusting the planner: every source row is accounted for, no two records share an ID, and every rewritten link points at a record of the right type.
5. **Write to new storage.** Write the records to a new IndexedDB database (`biscuit_crm_v2`) keyed by UUID, alongside the old one. Dexie cannot change a table's primary key in place, so a new database is cleaner than a new schema version.
6. **Verify the write.** Read the new database back and compare record counts and IDs with the plan.
7. **Switch.** Point the app at the new database. Keep the old database read-only and untouched.
8. **Retire the old database** only after a period of use with no problems, and only when the user confirms. A fresh backup comes first.

Any failure stops the process and leaves the old database as the system of record. Every step can be retried, because nothing earlier has been changed.

## What happened instead (December 2026)

Team sync needed stable links sooner than a full database switch could safely be done, so links are made stable **in the shared copy** rather than in the local database:

- Every shared row already had a UUIDv7 sync ID (`syncId`). A link to a table keyed by an auto-number (`contactId`, `employeeId`, `primaryManagerId`, `approverIds`, a board scope `team:3`) is written to the shared copy as `{ "$ref": "<syncId>" }` and turned back into this device's own number when it arrives (`TableSpec.refs` in `sync/tableBridge.ts`).
- A link whose target hasn't arrived yet is kept in `syncRefs` and filled in once it does, so it's never dropped or sent back as empty.
- Staff are matched by email, so the same person added on two devices stays one row on each (`matchBy`); the other device's record is remembered in `syncAliases` and never treated as deleted.
- Tests: `tests/stableRefs.test.ts` (two devices with deliberately different local numbers).

This unblocks sharing staff, call logs and the people-and-management records. The full switch below is still the long-term plan, and journal entries and bank lines still wait for it or for the shared-ledger milestone.

## Not done yet

- Steps 5 to 8, which need the database layer to read records through the storage contract. Until then, employees, journal entries, bank lines and call logs can't join team sync, because they point at other records by per-device numbers.
- (Done in #31: business data that used to sit in localStorage now lives in IndexedDB, so it migrates the same way.)
- Deciding the links listed under "Not yet mapped" in the inventory: projects, and links by name.

## Tests

`tests/idMigration.test.ts` covers UUID assignment, every reference type (single, list, polymorphic, and text such as `Contact_5`), the same legacy number in different tables, issue reporting, and catching a tampered plan. `tests/driveBackup.test.ts` covers step 1, including a restore into a wiped browser with every link intact.
