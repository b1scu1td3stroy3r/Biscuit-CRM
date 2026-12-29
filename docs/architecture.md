# Biscuit CRM Dual-Cloud Foundation
**Status:** Adopted engineering specification. Progress: milestone A done ([inventory.md](inventory.md)); milestone B started ([migration.md](migration.md), `packages/storage/src/contract/`); sync engine and cloud-enforced access control designed and built against a simulated cloud ([sync-and-access.md](sync-and-access.md)), with the Google and Microsoft adapters next.

## 1. Non-negotiable principles

- Biscuit CRM is permanently free.
- Biscuit CRM does not sell or provide customer business-data storage.
- Customers own their Google Workspace or Microsoft 365 accounts, data and storage costs.
- Google Workspace and Microsoft 365 are equal first-class providers.
- Customer business data must not be persisted on Biscuit-owned infrastructure.
- Each business brings its own data, storage, accounts and permissions. Biscuit CRM's own hosting is only the app and the short-lived requests it needs for sign-in and similar.
- Anything that needs a server running all the time, messages sent or a paid service runs on an account the business owns. What it costs, if anything, is said before it's switched on. A feature that could only work with Biscuit CRM paying for it isn't built.
- Operational metadata must be minimised and kept separate from business data.
- Security follows CIA: confidentiality, integrity and availability.
- Security accountability follows AAA: authentication, authorisation and accounting/accountability.

## 2. Target architecture

Business modules depend on shared application services, not directly on Google or Microsoft APIs.

**Business modules → Domain services → Provider-neutral storage contracts → Google adapter / Microsoft adapter**

Google adapter:
- Drive storage
- Sheets where appropriate
- Google identity and permissions
- Change tracking

Microsoft adapter:
- OneDrive storage
- SharePoint team storage
- Microsoft Graph
- Entra identity and permissions
- Delta/change tracking

Provider differences must be handled explicitly. A common interface must not pretend that Drive, Sheets, OneDrive and SharePoint have identical transaction or concurrency capabilities.

## 3. Data model

Every synchronised record needs:

- A globally unique stable identifier.
- Workspace/tenant identity.
- Entity type and schema version.
- Creation and modification timestamps.
- Actor identity where available.
- Revision/version information.
- Deletion tombstones.
- Provider-specific IDs and ETags stored separately from domain records.

Existing IndexedDB auto-increment IDs must not be treated as globally unique cross-device identifiers.

## 4. Storage contracts

The shared interface must support:

- Workspace connection and health checks.
- Record creation, reading and updating.
- Deletion through tombstones.
- Conditional writes and conflict detection.
- Batch operations with explicit partial-failure reporting.
- Change retrieval using provider cursors.
- File/document operations.
- Capability inspection.
- Portable export and import.

Every operation must distinguish success, permission denial, conflict, retryable failure, quota limits and provider outages.

## 5. Synchronisation

1. Validate edits and commit them locally with a durable outbox entry.
2. Give every mutation a stable unique ID.
3. Submit mutations to the selected provider.
4. Record acknowledgement only after verified success.
5. Retrieve remote changes and apply them safely.
6. Persist change cursors only after changes are successfully applied.
7. Detect concurrent edits rather than silently overwriting them.
8. Retain deletion tombstones.
9. Retry transient failures using bounded exponential backoff.
10. Resume safely after browser reloads, crashes and outages.

The initial conflict policy should preserve both versions and request resolution rather than silently applying last-write-wins.

## 6. Local-first behaviour

IndexedDB remains useful for caching and offline operation, but is not the cloud-connected product's only system of record.

The interface must distinguish:
- Local only
- Pending synchronisation
- Successfully synchronised
- Conflict
- Permission denied
- Error

Users must be warned that browser storage can be cleared or evicted. Cloud protection must not be claimed until a successful provider write has been verified.

## 7. Security

- OAuth with state validation and PKCE.
- Least-privilege provider scopes.
- Secure refresh-token handling.
- Server-side authentication and authorisation.
- Tenant isolation on every sensitive operation.
- CSRF protection for cookie-authenticated mutations.
- No secrets in source control, browser localStorage or logs.
- Rate limiting suitable for horizontally scaled deployments.
- Customer-controlled business audit records.
- Documented operational metadata and retention.
- Tested revocation and logout behaviour.

Client-side permission checks are for presentation only. They are not a security boundary.

## 8. Testing

Both adapters must pass the same provider-neutral contract tests.

Required tests include:
- Record creation and update.
- Concurrent edits.
- Duplicate mutation prevention.
- Offline edits and recovery.
- Deletion propagation.
- Token expiry and revocation.
- Permission failures.
- Quota and throttling responses.
- Tenant isolation.
- Schema migrations.
- Export and import.
- Provider switching.

Mocks alone do not prove provider parity. Dedicated Google Workspace and Microsoft 365 test tenants are required before production readiness can be claimed.

## 9. Migration and portability

Existing IndexedDB data must be exported and verified before migration.

Migration must preserve record identities and relationships, show validation errors, support retries and avoid deleting the source until destination verification succeeds.

Customers must be able to export their data in a provider-neutral format and move between Google and Microsoft without Biscuit CRM lock-in.

## 10. Delivery milestones

**A — Architecture inventory**
Map existing entities, reads, writes, authentication and provider integrations.

**B — Shared foundation**
Implement stable IDs, common contracts, durable outbox, sync state and typed errors.

**C — Google adapter**
Implement customer-owned Drive persistence and change tracking.

**D — Microsoft adapter**
Implement equivalent OneDrive/SharePoint persistence and change tracking.

**E — Security and recovery**
Enforce server-side authorisation, tenant isolation, audit, revocation and recovery.

**F — Production readiness**
Prove migrations, provider parity, recovery and portability. Update product claims to match tested functionality.

A milestone is complete only when implementation, tests, documentation and evidence agree.

## 11. Immediate priorities

1. Review the existing open PR #16 and its current checks.
2. Inventory direct IndexedDB and provider API dependencies.
3. Reconcile Google and Microsoft token handling.
4. Define stable record IDs and migration rules.
5. Implement common storage contracts and tests before replacing existing sync code.

## 12. Explicit exclusions

- No Biscuit-owned business-data database.
- No paid storage or subscription tiers.
- No treating browser storage as durable cloud storage.
- No silent conflict overwrites.
- No provider-specific code scattered through business modules.
- No claims of full provider parity without live testing.
