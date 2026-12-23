# Threat model

How Biscuit could be attacked, what protects it today, and what is still open. Updated 23 December 2026. Read alongside [architecture.md](architecture.md) and [inventory.md](inventory.md).

## What we protect

| Asset | Why it matters |
| :--- | :--- |
| Business records: customers, ledger, staff, stock | Confidential, and the business depends on them being correct |
| Google and Microsoft refresh tokens | Long-lived access to the customer's cloud storage and calendar |
| Access tokens | Short-lived, but give the same access while valid |
| Backups in Drive and OneDrive | A full copy of the business's records |
| The MD privilege grant | Unlocks the most sensitive actions |

## Trust boundaries

1. **The browser.** Holds business data (IndexedDB and localStorage) and access tokens. Anything in the page can be read by a script that runs there.
2. **Biscuit's server (Vercel).** Holds client secrets and handles the sign-in routes. It stores no business data.
3. **The customer's cloud.** Google Drive or OneDrive, controlled by the customer's account and sharing settings.
4. **Third-party APIs.** Stripe, Mailchimp, Companies House.

## Threats, protections and gaps

| Threat | Protection today | Gap |
| :--- | :--- | :--- |
| Stolen refresh token | Kept in HttpOnly, Secure, SameSite cookies scoped to `/api/auth`; never sent to page script | None known |
| Sign-in hijack (code injection, CSRF on the callback) | Google and Microsoft both use state and PKCE (S256) generated server-side, state compared in constant time, short-lived cookie | None known |
| Stolen access token through XSS | Google and Microsoft access tokens kept in memory only | No Content Security Policy yet |
| Tampered or malicious backup file | SHA-256 checked against the value recorded at upload; strict validation of tables, keys and shapes; prototype keys rejected | None known |
| A backup that silently failed | A backup counts only after it is read back and its hash matches | None known |
| Secrets leaking into backups | Allowlist of backed-up keys; tokens, API keys and credential settings excluded; tested | None known |
| Formula injection into Google Sheets | Values written with `RAW` | None known |
| A user giving themselves more access | Fail-closed checks in `lib/permissions.ts` | **Checks run in the browser, so a user can bypass them.** Fix: milestone E |
| Seeing another team's data | None yet beyond the account's own cloud permissions | Per-department folders, milestone E |
| Two devices overwriting each other | Stable UUIDv7 IDs and a contract that rejects stale writes | Sync not built yet; milestone C |
| Brute-forcing the MD passcode | scrypt hash, signed short-lived grant, rate limit | The rate limit is held in memory per server instance |
| Wrong tax figures | One VAT calculation, tested against worked examples; warnings for entries with no VAT code | Cash basis only; returns are not submitted to HMRC |
| Vulnerable dependencies | Dependabot, CodeQL and `npm audit` | Open advisories are listed in [SECURITY.md](../SECURITY.md) |

## Assumptions

- The customer's Google or Microsoft account is not itself compromised.
- The device running Biscuit is not compromised. A malicious browser extension can read anything the page can.
- Vercel and the identity providers behave as documented.
