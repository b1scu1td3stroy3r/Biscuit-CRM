# Team sync and access control

How colleagues share data through their company's own Google or Microsoft storage, and how the cloud, not Biscuit CRM's browser code, decides who sees what. Milestones C to E in [architecture.md](architecture.md).

## The design

**Spaces.** Each department is a *space*: a shared folder in Google Drive, or a document library (or folder) on a SharePoint site. The company shares each space with the right people using the tools it already has, such as Google Groups or Microsoft 365 groups. Every record belongs to exactly one space.

**Access control is the cloud's.** Biscuit CRM only reads the spaces the provider lets the signed-in person open, and only writes where the provider allows it. If Google or Microsoft refuses someone the Finance folder, their Biscuit CRM never receives Finance records. The checks in `lib/permissions.ts` then only tidy the interface, which is all browser checks can ever do.

**One writer per file.** Inside a space, each device writes its changes as new files, `changes/<device>/<number>.json`, and never overwrites anything. Two devices never write to the same file, so Biscuit CRM doesn't need the provider to reject stale writes, which Google Drive can't do anyway. This is what lets one design work on both clouds.

**Merging.** Each device reads everyone else's new files and merges them record by record:

- An edit made on top of the latest version replaces it.
- Two edits made from the same starting point are a **conflict**. Both versions are kept. Every device shows the same one (the newer, by a hybrid logical clock), and the person resolves it by choosing. Nothing is silently overwritten.
- If two people changed **different details of one customer**, nobody is asked: both changes are kept (`sync/customerMerge.ts`). Each device remembers what a customer said before its last 20 or so changes, so it can tell who changed what. It still asks if they changed the same detail, if one of them deleted the customer, if it no longer knows the starting point, or if the details belong together, such as an email address and the consent given for it, or the account manager and their colleagues.
- Two things are combined instead of asked about. **Stock counts** aren't shared: every movement is, and each device adds them up. **Payments** on the same invoice are all kept, unless they could be one payment entered twice (the same amount within a week) or come to more than the invoice; then a person decides. A movement that must only happen once, such as the parts for one lot being made, has a fixed ID, so recorded on two computers it still counts once.
- **A delivery booked in is kept** when somebody else marks the purchase order as sent or books in another part of it (`sync/purchaseMerge.ts`), because the stock has already gone up. It still asks if it could be one delivery entered twice, or if what was ordered changed.
- Quote, purchase order and invoice numbers carry a short code for the device that made them (`Q-K7Q-0001`), so two people can't give out the same number.
- Moving to a different space shares everything this browser holds with the new one, except what that space has already deleted.
- The ledger, bank lines and project costs are only shared once Finance or the MD switches that on: see [Sharing the accounts](#sharing-the-accounts).
- The business's VAT number is shared, because Biscuit CRM adds VAT to a new quote or invoice only when there is one (`sync/vatNumberSync.ts`). A change by Finance or the MD reaches everyone. A blank only counts if someone took the number out, so restoring an old backup can't remove it. A device that joins with a different number keeps it, and Team sync says so. That is a check on screen: as with everything in a space, anyone who can write to the folder could change it.
- If the business asks for two people to approve supplier bank details, those details and who entered and confirmed them are shared too (`sync/bankVoteSync.ts`), so anyone who can open the space can read them. Who counts comes from the storage's own record of the author.
- The name, address, contact and bank details that go on invoices are shared too (`sync/businessDetailsSync.ts`), so anyone who can open the space can read them. Finance or the MD can change them, and each detail is settled on its own: the latest change to it counts. A blank counts only if someone saved it after the last sync, so restoring an old backup can't bring old bank details back. When Finance or the MD joins with different details, that device keeps its own and Team sync asks which to use. Payment terms, invoice numbering, reminders and credit rules stay on each device.
- The business set-up is shared (`sync/businessSetupSync.ts`): its shape, the approval limits for quotes and purchase orders, who can approve leave, quote settings and order types. The newest one saved by a director or the MD counts, so restoring an old backup can't bring old rules back. As with the VAT number, that is a check on screen: anyone who can write to the folder could change it.
- The extra tools each department has are shared (`sync/departmentToolsSync.ts`). The newest saved by the MD or IT counts, and each device only ever shows tools that are allowed to be shared.
- Wages recorded person by person in Finance, which older versions did, are never shared, because everyone who can open the space could read them. Versions before 26 December 2026 did share them. They're taken back when the device that recorded them next syncs, but the old change files stay in the shared folder, where someone could still open them by hand. To be rid of them, move everyone to a new space and delete the old folder.
- **Wages recorded with Record money out** stay on the computer that recorded them, and the books say Wages paid without the name (`sync/wages.ts`). Versions before 29 December 2026 shared them as ordinary payments, names included. They're taken back when the device that recorded them syncs. Supplier bills are shared whatever they were for.
- Messages are shared. Private channels and direct messages are encrypted first ([messages.md](messages.md)).
- Deletions are tombstones, and merge like edits.
- **Not being on a computer isn't being deleted.** A link to a customer or colleague is kept, and passed on as it was, unless the record it points at was deleted. `tests/missingLinks.test.ts` checks this over 150 random histories on three computers, with records leaving and coming back.
- **A team can keep its books in a second folder (experimental).** Each folder has an engine, a position and a computer number of its own, and never sees what's in the other. If one can't be opened, the other carries on. The books are only checked against the invoices once both have arrived. `tests/twoFolders.test.ts` covers what goes wrong, and `tests/twoFoldersLedger.test.ts` runs every test of the shared books again with two. See [the plan](folders-plan.md).
- **Someone who can't open the books is told who to ask.** `inMoney.ts` says who to ask. Anything new that reads the ledger, bank lines, bills or Gift Aid claims has to use `components/InMoney.tsx`, and anything that writes a sale, payment or refund goes through `addToBooks.ts`. `tests/inMoney.test.ts` fails if a screen reads them without.
- **Not every change to the business's own settings is believed.** Bank details, the invoice footer, approval rules, the VAT number, tax rates and department tools are only used if they come from whoever set them first, or somebody whose job it is has accepted them. `sync/whoChanged.ts` decides, and anything new that every computer obeys should go through it: a role is only checked on the screen of the person making the change.
- The merge only adds to sets of known versions, so every device ends up identical whatever order the files arrive in. `tests/syncEngine.test.ts` checks this across many random sequences of edits, deletions and syncs on three devices.

**Accountability.** Who made a change comes from the provider's own file metadata (Drive's `lastModifyingUser`, Graph's `lastModifiedBy`), not from what the file says about itself. A device is tied to the account that first wrote its files, so a colleague who can write to the folder can't slip edits in under someone else's name. Forged files are rejected and reported, and the real device's later files still apply. If the real one is put back later, it's read then.

**Reliability.**

- Edits are applied locally at once and kept in an outbox until the provider confirms the write.
- A change written twice (after a crash or retry) is applied once.
- A device's read position only moves after a file has been applied. If a file isn't visible yet, the engine waits for it rather than skipping it.
- **Files that are deleted or altered are made good by the computer that wrote them** (`mend` in `sync/engine.ts`). Anyone who hadn't read one would otherwise wait for it for ever, and get nothing that computer wrote afterwards. After each sync, Biscuit CRM checks its own files are all still there as it wrote them. If one hasn't been for two minutes:
  - It says again, in a new file, whatever in the missing one still counts, then puts an empty file under the old number so nobody waits for it. Details that had been replaced aren't written again.
  - Only that computer can, because the storage says who wrote a file. If it's never opened again, such as when someone has left, its missing files stay missing.
  - It does nothing if there's no file in the folder it can read, which is more likely to be a drive that isn't connected. So if only one computer has ever written there and its key file is deleted, that's put right when it next has a change to send.
  - Team sync says when it's happened. `tests/syncMend.test.ts` checks that everyone ends up identical over 300 random histories, with files deleted and written over, someone who's behind, and someone new.
- All state is plain JSON, so it can be saved and resumed after a reload.
- **Files are fetched six at a time and applied one by one**, in the same order as before.
- **A long first sync carries on after an interruption** (`sync/keptDownloads.ts`). Files are kept in the browser, a hundred at a time, until the run is saved. It's the files that are kept, not a half-finished merge: if the engine's position ran ahead of the tables, someone deleting a record after an interruption would wipe out a colleague's edit they'd never seen, with no clash. A kept file is only used if the storage has just listed it, from the same account, so losing access to a space still means getting nothing more from it.
- **Someone new starts from summaries** (`sync/summary.ts`). Once a device has written 100 files, and each time that grows by a quarter, it sums up its own changes in a file beside them, leaving out what its own later changes replaced. A newcomer reads one for each colleague, then only the files after it.
  - A device only sums up what it wrote itself. One file covering everybody would leave a newcomer with only its author's word for who said what, and bank details and private channels rely on that.
  - A summary is used only if every part is there, and every file it stands for is listed too, from the same account and no other. Otherwise the files are read, as before.
  - It's only for devices nothing has been read from yet. The originals stay where they are.
  - It keeps no older versions, so a newcomer may be asked about a clash on a customer that Biscuit CRM could have settled by itself for someone who'd read everything.
- **When storage says to slow down** (a 429, or SharePoint's 503 with a wait), the run stops there, keeps what arrived, and doesn't ask again until the time it was given. If it gives no time that the browser can read, the next run is a minute later as usual.

Single details can be locked for a group of people, so nobody else who can open the space can read them: [details only some people can see](field-permissions.md).

## What is built

| Piece | File | Status |
| :--- | :--- | :--- |
| Sync engine (merge, outbox, cursors, conflicts, statuses) | `packages/storage/src/sync/engine.ts` | Built and tested |
| What a provider must offer | `packages/storage/src/sync/types.ts` (`ChangeLogStore`) | Built |
| Simulated shared cloud that enforces sharing | `packages/storage/src/sync/memoryStore.ts` | Built; used by the tests |
| Google adapter | `packages/storage/src/sync/googleDriveStore.ts` | Built and tested against a simulated Drive API, and on 23 December 2026 between two real personal Google accounts: share, edit, clash and resolve, view only, removal. **Not yet verified on a live Workspace or a shared drive.** A newly shared folder took about two minutes to appear in Drive's search. Uses the full `drive` scope, asked for when team sync is switched on |
| Microsoft adapter | `packages/storage/src/sync/sharePointStore.ts` | Built and tested against a simulated Graph API, and on 24 December 2026 on a live Microsoft 365 Business Basic tenant: the built-in live check passed all seven steps (author recorded by Microsoft, about 0.3 s a write). Two people shared, clashed and were removed on it the same day, then took one sale from lead to reconciled bank payment. Uses `Sites.Selected`, asked for when team sync is switched on |
| Wiring into the app | `sync/tableBridge.ts` connects any table; `SYNCED_TABLES` in `sync/teamSync.ts` lists contacts, staff, projects, IT tickets, customer tickets, templates, stock, Gift Aid claims, suppliers, purchase orders, supplier quotes, dispatch orders, credit notes, transactions, shipping costs, invoices, campaigns, unsubscribes, stock movements, call logs, quotes, approvals, leave requests (name, dates and decision only), training, 1:1s, goals, whiteboards, boards (not personal ones), XP awards and tasks. Conflict screen; Tools → Team sync | **Built, off by default.** Run on two real Google accounts on 23 and 24 December 2026 (changes arrive, clashes ask, view only refused, removed person stopped). Links to records keyed by a local auto-number (a quote's customer, a person's manager, a team board) are shared as the target's sync ID and turned back into each device's own number (`TableSpec.refs`); the same person added on two devices is matched by email and kept once. Journal entries and bank lines wait for the shared-ledger milestone. |
| Conflict screen | `components/TeamSyncPanel.tsx`: shows both versions and lets the person choose | Built. Used on Google, SharePoint, and between two laptops on a network drive |

## Sharing the accounts

Tools → Team sync → **Share the accounts** (Finance or the MD) shares ledger entries, bank lines and [project costs](project-costs-and-what-if.md) with the whole space, so VAT returns and accounts are right on every device. The choice is for the space, and every computer in it uses the same VAT scheme.

**A director's or Finance's computer asks before it follows.** The switch is a record in the shared folder, so anyone who can change files there can set it. Until a person says yes on that computer, its books don't leave it and the team's don't arrive, and the question shows on every screen with who the storage says switched it on. **Until they answer, the team's accounts are without what's on that computer.**

- The same goes for any computer with a bank statement on it that hasn't been shared. Others follow without asking: what they have in the ledger comes from invoices and orders the team can already see.
- Whoever switches it on has said yes. So has a team that was already sharing, and somebody new with no books of their own.
- Yes lasts until sharing is switched off. If it's switched on again, it's asked again.

**Everyone who can open the space can then read the accounts**, whatever their department, because access is decided by the shared folder and not by roles in Biscuit CRM. If some people shouldn't see them, don't switch it on in a space they can open.

How it stays right (`postings.ts`, `sync/ledgerSync.ts`):

- Entries are never edited or merged. Each says what it records, such as one payment on one invoice.
- If two people record the same thing while apart, one counts and the other is cancelled by a reversing entry with the same date. Every device picks the same one. Nothing is deleted.
- When a clash on an invoice, bill or bank line is settled by hand, whatever the dropped version had put in the ledger is cancelled too.
- The same bank statement imported on two devices is one set of lines. If two people match a line to different things, Biscuit CRM asks.
- Entries made before this version get an ID from what they say, so a laptop restored from another's backup doesn't double the books.

Things to know:

- Before a VAT return, check everyone who takes payments has synced. Biscuit CRM can't know about a payment still waiting on a laptop that's switched off.
- A correction takes the date of the entry it corrects, which can be in a VAT period you've already filed. Check the return for that period, or ask your accountant.
- Wages recorded person by person in older versions stay private. [Payroll](payroll.md) now keeps only each payday's totals, which are in the ledger and shared with it. With one employee, that's their pay. And a wage payment on an imported bank statement is a bank line like any other, so it's shared with the accounts.

## Other places to sync

A local or network folder, and a business's own WebDAV server, work the same way: see [own-storage.md](own-storage.md). Neither records who wrote a file, so on those every change file is signed by its device's own key instead ([own-storage.md](own-storage.md#who-wrote-what)); access is the folder's or server's permissions.

## Mapping to each provider

| Need | Google | Microsoft |
| :--- | :--- | :--- |
| A space | A shared folder, or a shared drive (Workspace) | A SharePoint site's document library or folder |
| Who can open it | Folder or shared-drive sharing, ideally with Google Groups | Site or library permissions, ideally with Microsoft 365 groups |
| List spaces the user can open | Folders shared with the user that hold a Biscuit CRM marker file | Libraries on the Biscuit CRM site the user can open |
| Write a new file, never overwrite | Drive allows duplicate names, so the adapter checks first; safe because only one device writes its own numbers. If a colleague plants a duplicate, the engine prefers the file from the device's known author | `PUT` with `@microsoft.graph.conflictBehavior=fail` |
| Who wrote a file | `lastModifyingUser` | `lastModifiedBy` |
| Find new files quickly | The folder's files changed since a little before the newest one seen. Not the Changes API: that covers the person's whole Drive, their own files included | Delta query on the site's library, keeping only this folder's files. See [below](#asking-only-for-whats-new) |

## When a sync is cut off

Each record remembers what was last noted for sending, and the changes themselves wait in a list. Both have to survive a sync that fails, so the list is saved before anything goes over the internet (`runTeamSyncNow`). Until 28 December 2026 it was only saved at the end. SharePoint and Google Drive throw when there's no connection, so the list was dropped while the records still said "noted", and the next sync put the old version back.

If Biscuit CRM is closed between the two, the record carries this computer's own version number but the list doesn't have it. `recordLocalChanges` spots that and notes the change again. Tests are in `tests/offlineEdits.test.ts`.

## Asking only for what's new

Every sync used to list the whole folder. Now most ask Google or Microsoft only for what's changed since last time (`sync/whatsNew.ts`). Folders and WebDAV servers still list everything, because neither can answer that.

It's a shortcut, never the last word:

- **It has to earn it.** Microsoft only documents its delta query for a whole library, and its options suggest it can skip folders someone was given on their own, which is how spaces are often shared. So the whole folder is read each time until the shortcut has mentioned a file that's really there.
- **It's checked.** The whole folder is still read every 10 minutes, and before a computer puts back any of its own files. If the shortcut hasn't mentioned a file two minutes after that, it isn't used for that folder for six hours.
- **If it can't answer**, the whole folder is read. Only "slow down" is treated as an error.
- **Nothing is saved.** What's in each folder is remembered while the tab is open, so a reload starts with the whole list.
- **Google's list doesn't mention deletions**, so a file deleted from Drive can take 10 minutes to be noticed, and a couple more to be put back.
- **Contents are checked against the list on Google.** Remembering who wrote a file for longer would give someone longer to swap its contents under a colleague's name. Drive gives each file's SHA-256, so a file that doesn't match what was listed is refused and looked at again.

Requests for one person doing nothing for 10 minutes, at one sync a minute and about 1,000 files a page (worked out, not measured):

| Change files in the folder | Before | Now |
| :--- | :--- | :--- |
| Up to about 1,000 | 20 | 21 |
| 5,404 (the simulated team of 10) | 70 | 26 |
| 27,433 (the simulated team of 50) | 290 | 48 |

So a small team saves data rather than requests. Half of what's left for a big one is checking each time that the person can still open the space, which is kept on purpose: otherwise losing access would look like nothing new.

**On a real Microsoft 365 account** (28 December 2026) the live check said it works, and a space with about 200 files used it. Google, and a folder shared on its own, haven't been tried. The live check in Team sync's settings has a step that says whether the shortcut works on yours.

## Permissions: what we found (December 2026)

Researched against Google's and Microsoft's current documentation. Items marked *live check* still need confirming on real accounts.

### 1. Google: `drive.file` can't do team sync

`drive.file` access is per person and per file: an app can reach files that this person created through it, opened with it, or picked in the Google Picker. Picking a folder grants the folder itself, not the files already inside it, and a file a colleague's copy of Biscuit CRM created stays invisible until this person picks it. Team sync writes a new file for every batch of changes, so with `drive.file` alone nobody would ever see a colleague's changes.

**Decision:** keep `drive.file` for sign-in, backups and Sheets. Ask for the full `drive` scope **only when someone turns team sync on** (`/api/auth/google/start?team=1`), the same way email sending asks for `gmail.send`. `lib/extraScopes.ts` holds both.

**Off on biscuitcrm.app since 28 December 2026.** The public site no longer asks for `drive`, so that Google can verify Biscuit CRM for its other permissions first. Anyone who was syncing through Google Drive sees a notice on every screen; their records stay on their device, and changes not yet sent aren't lost. SharePoint, shared folders and WebDAV aren't affected. Since 30 December 2026, signing in again no longer brings the old `drive` permission back. Until somebody signs in again, their existing sign-in keeps it. A copy you run yourself, with your own OAuth client, turns it on by building with `NEXT_PUBLIC_GOOGLE_TEAM_SYNC="true"`.

`drive` is a *restricted* scope. What that means in practice:

- **Workspace companies:** an admin marks Biscuit CRM as **Trusted** (Admin console → Security → Access and data control → API controls → Manage third-party app access). A trusted app can be installed by that company's users whether or not it is verified, and Google lists admin-trusted apps among those that don't need verification.
- **A company running its own copy** of Biscuit CRM with its own OAuth client set to *Internal* needs no verification at all, and has no 100-user cap.
- **Biscuit CRM's shared public deployment**, for anyone not covered above: until restricted-scope verification is done, people see Google's "unverified app" warning and the app is capped at 100 users. Verification for restricted scopes also needs a yearly third-party security assessment. That's a later decision; sole traders on personal Gmail don't need team sync at all.

### 2. Microsoft: `Sites.Selected`

`Files.ReadWrite.AppFolder` is per person and can't reach a SharePoint library. The two candidates were `Sites.Selected` and `Files.ReadWrite.All`. The deciding fact: since mid-2025, Microsoft's default consent policy stops users consenting to `Files.ReadWrite.All` and `Sites.ReadWrite.All` (and the `.Read.All` versions) for third-party apps, so they need an admin anyway in any tenant on default settings. With an admin needed either way, the least access wins.

**Decision:** `Sites.Selected` (delegated, supported since February 2024), asked for only when team sync is turned on (`/api/auth/microsoft/start?team=1`). Biscuit CRM then reaches only the site an admin has granted it, and within it only what the signed-in person can already open. Biscuit CRM never asks for `Files.Read.All` or similar alongside it, because a broader permission would quietly cancel the limit.

What the company's admin does, once:

1. **Approve Biscuit CRM** for the organisation. In a new tenant Biscuit CRM isn't listed under Enterprise applications until someone has signed in, so the simplest way is to open this, signed in as an admin, and accept:
   `https://login.microsoftonline.com/<tenant>.onmicrosoft.com/v2.0/adminconsent?client_id=<Biscuit client ID>&scope=https%3A%2F%2Fgraph.microsoft.com%2F.default&redirect_uri=https%3A%2F%2Fbiscuitcrm.app%2Fapi%2Fauth%2Fmicrosoft%2Fcallback`
   Biscuit CRM then says it's approved for the organisation. (Once it's listed, Entra admin center → Enterprise applications → Biscuit CRM → Permissions → Grant admin consent does the same.)
2. **Grant Biscuit CRM the site** with write access. Granting needs `Sites.FullControl.All`, so it's done with an admin tool, not by Biscuit CRM. Either PnP PowerShell:
   ```
   Grant-PnPAzureADAppSitePermission -AppId <Biscuit client ID> -DisplayName "Biscuit CRM" -Site https://<company>.sharepoint.com/sites/<site> -Permissions Write
   ```
   or Graph Explorer, signed in as an admin: `POST https://graph.microsoft.com/v1.0/sites/<site-id>/permissions` with
   ```json
   { "roles": ["write"], "grantedToIdentities": [{ "application": { "id": "<Biscuit client ID>", "displayName": "Biscuit CRM" } }] }
   ```
   Graph Explorer asks the admin to consent to `Sites.FullControl.All` for itself first. Remove that afterwards: Entra admin center → Enterprise applications → Graph Explorer → Permissions (or delete the app from the tenant).
3. Share the site's libraries or folders with the right people as usual. That sharing is what decides who sees each department's records.

"Write" is enough: the adapter only creates folders and files in the site's document library. Personal Microsoft accounts have no SharePoint, and sole traders don't need team sync.

**For the Biscuit CRM app registration (one-off):** add the delegated Microsoft Graph permission `Sites.Selected` in Entra → App registrations → Biscuit CRM → API permissions.

### 3. Who wrote a file

Google fills `lastModifyingUser` only when a signed-in user made the last change. Biscuit CRM always writes as the signed-in person, so its own files always have it. Both adapters already skip any file with no recorded author (Drive `lastModifyingUser`, Graph `lastModifiedBy.user`), so a missing field fails safe: the file is ignored, not misattributed. *Live check:* confirm on a shared drive and on a SharePoint library.

### 4. Speed

Needs real accounts. The in-app live check (Tools → Team sync) times listing and writing on the person's own account; a space with thousands of files still needs a test with a seeded folder before deciding when to compact old files into a snapshot.

With each file taking 0.3 s (simulated), 200 files took 60 s one at a time and 10 s six at a time. Speed isn't the only limit: SharePoint allows each person 3,000 requests every 5 minutes, so 30,000 files can't take less than 50 minutes there however many are fetched at once. Summaries are the answer to that: in simulated teams with a mix of new and changed records, a newcomer read 494 files instead of 5,404 (10 people), 2,883 instead of 27,433 (50 people), and 13,273 instead of 112,823 (50 people, much longer). Every sync still lists the whole folder, which is what to improve next. A shared folder or WebDAV server gains less, because Biscuit CRM already reads every file there to check its signature before the sync starts, and that part isn't kept.

## Test accounts needed

- **Google:** a Workspace with at least two users and one shared folder. A trial is enough to start.
- **Microsoft:** a tenant with at least two users and a SharePoint site with two libraries.

Both adapters must then pass the same tests, adapted from `tests/syncEngine.test.ts`, run against the real services: two people editing offline, conflicts, deletions, removed access, forged files, and outages.
