# Architecture inventory (milestone A)

What Biscuit stores, where, and how it talks to Google and Microsoft, as of 23 December 2026. It is the starting point for the work in [architecture.md](architecture.md). It was built by reading the code, not by running it against live accounts.

## 1. Where data lives

Business data is split across **two browser stores**, and neither syncs between devices.

### IndexedDB (`biscuit_crm_db`, Dexie, schema version 12)

Every table except `settings` uses auto-increment numbers or ad-hoc strings as IDs. These are only unique within one browser.

| Table | Key | Read or written by |
| :--- | :--- | :--- |
| contacts | `++id` | page, BiscuitAICopilotDrawer, DataImportWizard, DealDetailDrawer, EmployeeHub, FinanceDesk, HealthWizard, MailchimpDesk, ManagementHub, TelephonyDesk, microsoftSync, sheetsSync |
| employees | `++id` | page, DataImportWizard, EmployeeHub, ITHelpdesk, ManagementHub, OrgRosterDesk |
| settings | `key` | page, DealDetailDrawer, EmployeeHub, FinanceDesk, ITHelpdesk, OrgRosterDesk, departmentConfig, workspaceConfig |
| journalEntries | `++id` | FinanceDesk, EnterpriseFinanceOperationsDesk, BiscuitAICopilotDrawer |
| bankLines | `++id` | FinanceDesk |
| inventory | `++id` | BiscuitAICopilotDrawer, CPQModal, LiveStockHUDModal |
| callLogs | `++id` | CustomerServicesDesk, DealDetailDrawer, ManagementHub, SalesPacingHUD |
| teamKpis | `++id` | CustomerServicesDesk, EmployeeHub, ManagementHub, SalesPacingHUD |
| customerTickets | `id` | CustomerServicesDesk, CustomerTickets |
| itTickets | `++id` | EmployeeHub, ITHelpdesk, ManagementHub |
| internalTickets, leaveRequests, complianceCertificates, whiteboardNotes | `++id` | EmployeeHub |
| newsFeed | `++id` | page, DepartmentNewsfeed, FinanceDesk, ProcurementDesk |
| outbox | `++id` | page, DataImportWizard, DealDetailDrawer, EmployeeHub, TelephonyDesk, sheetsSync |
| auditLogs | `++id` | page, FinanceDesk |
| giftAidClaims | `++id` | FinanceDesk (charities only: `giftAid.ts`) |
| projects | `++id` | page |
| templates | `++id` | Nothing now. quickActions replaced it |
| tasks | `id` (string) | ProjectBoard |
| fixedAssets, threeWayMatches | `id` (string) | EnterpriseFinanceOperationsDesk |
| organisations, intercompanyEliminations | `id` (string) | MultiEntityConsolidationDesk |
| billOfMaterials | `id` (string) | Nothing (its screen was never reachable, and has been removed) |
| signedContracts | `id` (string) | Nothing now. Its screen could never be opened, and was replaced by contracts |
| quickActions, quickLists, quickUses | `id` (string) | QuickActions, QuickType, quickActionStore.ts |
| contracts, contractLog, contractClauses | `id` (string) | ContractsDesk, contractStore.ts |
| mutationLog | `id` (string) | EnterpriseFleetHubModal (read only, nothing writes it) |
| holidays, itcmdbLinks, cloudBackupConfig | various | declared, never used |

`cloudBackupConfig` has a `secretAccessKey` field. It is unused, but it would hold a secret in IndexedDB, so it is excluded from backups.

### localStorage

These keys held **business data** outside IndexedDB. **They now live in the IndexedDB `localDocs` table** (moved on first load, removed from localStorage only after the copy verifies), and the Mailchimp API key is kept in memory only. Each key is still one JSON block rather than proper records:

`biscuit_crm_procurement_pos`, `biscuit_crm_procurement_quotes`, `biscuit_crm_procurement_vendors`, `biscuit_crm_dispatch_orders`, `biscuit_crm_daily_shipping_costs`, `biscuit_crm_credit_notes`, `biscuit_crm_financial_transactions`, `biscuit_crm_inventory`, `biscuit_crm_hmrc_settings`, `biscuit_audit_logs`, `biscuit_app_connectors`, `biscuit_dept_ownership`, `biscuit_crm_mailchimp_list`.

They should move into IndexedDB so they get IDs, tombstones and sync like everything else. Until then, the Drive backup copies them explicitly.

These keys hold **secrets or session data** and must never be backed up or synced:

| Key | Holds | Problem against the spec |
| :--- | :--- | :--- |
| `biscuit_crm_google_token`, `_exp` | Google access token | Spec 7: no secrets in localStorage |
| `biscuit_ms_session` | Microsoft access token and profile | Same |
| `biscuit_crm_mailchimp_key` | Mailchimp API key, sent to `/api/mailchimp` on each call | Same, and the key passes through the server on every request |

Other keys are preferences or identity hints: user email, department, sender name, Drive folder ID, active provider, CTI protocol, node ID and role.

## 2. References between records

These fields store another record's **numeric** ID, so they break when IDs change. The ID migration rewrites all of them ([migration.md](migration.md)).

| From | Field | Points at |
| :--- | :--- | :--- |
| contacts | `ownerId` | employees |
| contacts | `secondaryAssigneeIds` (list) | employees |
| employees | `primaryManagerId` | employees |
| employees | `matrixManagerIds` (list) | employees |
| leaveRequests, holidays | `employeeId` | employees |
| complianceCertificates | `employeeId` | employees |
| itTickets | `assignedTechId` | employees |
| teamKpis | `managerId`, `targetEmployeeId` | employees |
| callLogs | `contactId` | contacts |
| bankLines | `matchedJournalId` | journalEntries |
| journalEntries | `linkedEntityId` | contacts when `linkedEntityType` is `contact`; orders and POs live in localStorage, so those cannot be resolved yet |
| auditLogs | `entityId`, as text like `Contact_5` | contacts |

**Not yet mapped:** `tasks.projectId` and `employees.assignedProjectIds` are strings, but no table holds the projects they point at (`projects` stores `ProjectTask` rows with numeric IDs). Several fields also link records **by name**, such as `accountManager` and `employeeName`, so renaming a person breaks those links. Both need deciding before milestone C.

## 3. Provider calls

| File | Provider | Calls | Used? |
| :--- | :--- | :--- | :--- |
| sheetsSync | Google Sheets, Drive | Create sheet, read rows, overwrite rows, move to folder | Write: yes. Read: never called |
| auditLogger | Google Sheets, Drive | Create audit sheet, append rows | Yes, on stage changes |
| workspaceManager | Google userinfo, Drive | Find or create workspace folder | Yes, at sign-in |
| vaultEngine | Drive, Microsoft Graph | Find or create vault folder, read `biscuit_data.json` | Yes, in onboarding |
| biscuitSync | Drive, Microsoft Graph | Write `biscuit_data.json` (contacts only) | **Never called** |
| calendarSync | Google Calendar, Graph | Create and delete events | Leave: yes. Tasks: imported, not called |
| microsoftSync | Graph | Outlook leave events, CSV export | Export only |
| directoryEngine | Google Admin Directory, Graph `/users` | List staff | Yes, in onboarding, but see scopes |
| driveBackup (new) | Drive | Write, read back, list, bin old backups | Yes |
| app/api | Stripe, Mailchimp, Companies House | Server-side calls | Yes |

## 4. Authentication and tokens

**Google (fixed: now the same server flow as Microsoft, with state and PKCE, a refresh token in an HttpOnly cookie, the access token in memory, and the broad spreadsheets scope dropped. What follows describes the code before that change.)** The browser uses Google Identity Services' token client directly, and stores the access token in localStorage. The server routes `/api/auth/google/token` and `/refresh`, which keep a refresh token in an HttpOnly cookie, exist but are **never called**.

**Microsoft (fixed in the Microsoft 365 pull request: the server now starts sign-in with state and PKCE, handles the callback, keeps the refresh token in an HttpOnly cookie and the access token in memory, and requests the app folder only. What follows describes the code before that change.)** `CloudAccountDesk` redirects to Microsoft's authorise page with **no `state` and no PKCE**, and nothing handles the redirect back. `/api/auth/microsoft/token` and `/refresh` are never called and `setMicrosoftSession` is never called, so Microsoft sign-in cannot complete.

**MD privilege.** The old passcode route (`/api/auth/md-verify`) was removed in 0.2.0. Who is MD comes from sign-in (#48); server routes are protected by the cross-site check in `proxy.ts`.

### Scopes against what the code does

| Provider | Requested | Mismatch |
| :--- | :--- | :--- |
| Google | `userinfo.email`, `userinfo.profile`, `drive.file`, `spreadsheets`, `calendar.events` | `spreadsheets` grants every sheet the user can open; `drive.file` already covers sheets Biscuit created, so it may be removable. The Admin Directory call needs an admin scope that is never requested, so staff import from Google will fail. |
| Microsoft | `offline_access`, `User.Read`, `Files.ReadWrite.AppFolder`, `Calendars.ReadWrite`, `Mail.Send`, `Mail.Read` | The vault code writes to the drive root (`/me/drive/root:/Biscuit_CRM_Vault`), which the app-folder scope does not cover. Listing `/users` needs `User.Read.All`. `Mail.Send` and `Mail.Read` are each asked for only when someone turns on sending or reading email. `Mail.Read` covers the whole mailbox; Biscuit opens only emails with customers (`mailbox.ts`). |

## 5. What this means for the next milestones

1. **Reconcile token handling before building adapters** (spec 11.3). Pick one flow per provider, with state and PKCE, refresh tokens in HttpOnly cookies, and access tokens in memory only. Delete the unused routes or wire them in.
2. **Move the localStorage business data into IndexedDB**, so every record follows one path.
3. **Decide the project and by-name links** listed in section 2.
4. **Match scopes to code** before testing permissions with two accounts: the result of that test depends on them.
