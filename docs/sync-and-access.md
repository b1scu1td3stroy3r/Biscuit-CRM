# Team sync and access control

How colleagues share data through their company's own Google or Microsoft storage, and how the cloud, not Biscuit's browser code, decides who sees what. Milestones C to E in [architecture.md](architecture.md).

## The design

**Spaces.** Each department is a *space*: a shared folder in Google Drive, or a document library (or folder) on a SharePoint site. The company shares each space with the right people using the tools it already has, such as Google Groups or Microsoft 365 groups. Every record belongs to exactly one space.

**Access control is the cloud's.** Biscuit only reads the spaces the provider lets the signed-in person open, and only writes where the provider allows it. If Google or Microsoft refuses someone the Finance folder, their Biscuit never receives Finance records. The checks in `lib/permissions.ts` then only tidy the interface, which is all browser checks can ever do.

**One writer per file.** Inside a space, each device writes its changes as new files, `changes/<device>/<number>.json`, and never overwrites anything. Two devices never write to the same file, so Biscuit doesn't need the provider to reject stale writes, which Google Drive can't do anyway. This is what lets one design work on both clouds.

**Merging.** Each device reads everyone else's new files and merges them record by record:

- An edit made on top of the latest version replaces it.
- Two edits made from the same starting point are a **conflict**. Both versions are kept. Every device shows the same one (the newer, by a hybrid logical clock), and the person resolves it by choosing. Nothing is silently overwritten.
- Deletions are tombstones, and merge like edits.
- The merge only adds to sets of known versions, so every device ends up identical whatever order the files arrive in. `tests/syncEngine.test.ts` checks this across many random sequences of edits, deletions and syncs on three devices.

**Accountability.** Who made a change comes from the provider's own file metadata (Drive's `lastModifyingUser`, Graph's `lastModifiedBy`), not from what the file says about itself. A device is tied to the account that first wrote its files, so a colleague who can write to the folder can't slip edits in under someone else's name. Forged files are rejected and reported, and the real device's later files still apply.

**Reliability.**

- Edits are applied locally at once and kept in an outbox until the provider confirms the write.
- A change written twice (after a crash or retry) is applied once.
- A device's read position only moves after a file has been applied. If a file isn't visible yet, the engine waits for it rather than skipping it.
- All state is plain JSON, so it can be saved and resumed after a reload.

## What is built

| Piece | File | Status |
| :--- | :--- | :--- |
| Sync engine (merge, outbox, cursors, conflicts, statuses) | `packages/storage/src/sync/engine.ts` | Built and tested |
| What a provider must offer | `packages/storage/src/sync/types.ts` (`ChangeLogStore`) | Built |
| Simulated shared cloud that enforces sharing | `packages/storage/src/sync/memoryStore.ts` | Built; used by the tests |
| Google adapter | `packages/storage/src/sync/googleDriveStore.ts` | Built and tested against a simulated Drive API. **Not yet verified on a live Workspace** |
| Microsoft adapter | `packages/storage/src/sync/sharePointStore.ts` | Built and tested against a simulated Graph API. **Not yet verified on a live tenant**, and needs a permission Biscuit does not request yet |
| Wiring into the app | `sync/tableBridge.ts` connects any table; `SYNCED_TABLES` in `sync/teamSync.ts` lists contacts, projects, templates, stock, Gift Aid claims, suppliers, purchase orders, quotes, dispatch orders, credit notes, transactions and shipping costs. Conflict screen; Tools → Team sync | **Built, off by default.** Not yet run on real two-person accounts. Journal entries, bank lines, employees and call logs wait for the ID migration, because they point at other records by local auto-numbers. |
| Conflict screen | Shows both versions and lets the person choose | **Not built** |

## Mapping to each provider

| Need | Google | Microsoft |
| :--- | :--- | :--- |
| A space | A shared folder, or a shared drive (Workspace) | A SharePoint site's document library or folder |
| Who can open it | Folder or shared-drive sharing, ideally with Google Groups | Site or library permissions, ideally with Microsoft 365 groups |
| List spaces the user can open | Folders shared with the user that hold a Biscuit marker file | Libraries on the Biscuit site the user can open |
| Write a new file, never overwrite | Drive allows duplicate names, so the adapter checks first; safe because only one device writes its own numbers. If a colleague plants a duplicate, the engine prefers the file from the device's known author | `PUT` with `@microsoft.graph.conflictBehavior=fail` |
| Who wrote a file | `lastModifyingUser` | `lastModifiedBy` |
| Find new files quickly | Changes API | Delta query |

## Open questions to answer with real accounts first

These decide how the adapters are built, so they come before any adapter code:

1. **Google permission scope.** Biscuit asks for `drive.file`, which only covers files Biscuit created or the user chose. A colleague's Biscuit didn't create the department folder. Test whether choosing the folder once with the Google Picker gives access to the files inside it. If it doesn't, the options are the broader `drive` scope, which Google treats as restricted and which needs a security review for a public app, or a Workspace admin trusting Biscuit for the whole company.
2. **Microsoft permission scope.** `Files.ReadWrite.AppFolder` is per person, so it can't reach a shared SharePoint library. Compare `Sites.Selected`, where an admin grants Biscuit one site, and is the least access, with `Files.ReadWrite.All`, which is broader but needs no admin. Check which of them work with the sign-in Biscuit uses.
3. **Metadata.** Confirm that `lastModifyingUser` and `lastModifiedBy` are always filled in for files in shared folders and shared drives, since accountability depends on them.
4. **Speed.** Measure listing a space with a few thousand change files, and decide when to compact old files into a snapshot.

## Test accounts needed

- **Google:** a Workspace with at least two users and one shared folder. A trial is enough to start.
- **Microsoft:** a tenant with at least two users and a SharePoint site with two libraries.

Both adapters must then pass the same tests, adapted from `tests/syncEngine.test.ts`, run against the real services: two people editing offline, conflicts, deletions, removed access, forged files, and outages.
