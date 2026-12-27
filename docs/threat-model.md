# Threat model

How Biscuit could be attacked, what protects it today, and what is still open. Updated 27 December 2026. Read alongside [architecture.md](architecture.md) and [inventory.md](inventory.md).

## What we protect

| Asset | Why it matters |
| :--- | :--- |
| Business records: customers, ledger, staff, stock | Confidential, and the business depends on them being correct |
| Google and Microsoft refresh tokens | Long-lived access to the customer's cloud storage and calendar |
| Access tokens | Short-lived, but give the same access while valid |
| Backups in Drive and OneDrive | A full copy of the business's records |
| The MD privilege grant | Unlocks the most sensitive actions |

## Trust boundaries

1. **The browser.** Holds business data (IndexedDB) and short-lived access tokens in memory. Anything in the page can be read by a script that runs there, which is why scripts are locked down (below).
2. **Biscuit's server (Vercel, London).** Holds client secrets, exchanges sign-in codes, and relays HMRC, Companies House, exchange-rate and bank-holiday requests. It stores no business data and has no database.
3. **The customer's cloud.** Google Drive, OneDrive or SharePoint, controlled by the customer's account and sharing settings. This is the real access-control boundary for shared data.
4. **Third-party services.** Stripe, HMRC, Companies House, and the optional webhook relay on the customer's own Cloudflare account.

## Threats, protections and gaps

| Threat | Protection today | Gap |
| :--- | :--- | :--- |
| Stolen refresh token | HttpOnly, Secure, SameSite=Lax cookies scoped to `/api/auth`, never readable by page script, and **encrypted** (AES-256-GCM, `lib/tokenSeal.ts`) so a copied cookie store doesn't reveal the token. Same for HMRC's access and refresh tokens | A stolen cookie still works from another browser until it expires or is revoked; "sign out everywhere" is on the roadmap |
| Stolen access token through XSS | Access tokens live in memory only. A strict Content-Security-Policy with a fresh nonce per page (`proxy.ts`) means only Biscuit's own scripts run; no inline or third-party scripts beyond Stripe's. Pages can only connect to named Google services, and only load Biscuit's and Stripe's pictures | Access tokens have to reach the browser, because the browser talks to Drive and Graph directly. They expire within an hour. Pages may also connect to any `*.workers.dev` address, for each business's own relay |
| Cross-site requests (CSRF) | Every POST, PUT, PATCH and DELETE to `/api` must come from Biscuit's own origin (`proxy.ts`), checked centrally on every request whatever its headers, on top of SameSite=Lax cookies. Regression tests in `tests/security.test.ts` | None known |
| Taking payments through someone else's account | No Biscuit-wide Stripe key exists. Each business connects its own limited key (full-access live keys are refused), encrypted in an HttpOnly, SameSite=Strict cookie scoped to `/api/stripe` (`lib/stripeAccount.ts`). Without that cookie the payment route refuses. Signing out removes it | Anyone using a signed-in, connected browser can take payments into that business's account. Expire the key in Stripe if a device is lost |
| The next person to sign in on a shared computer | Records are kept per account (`packages/storage/src/workspace.ts`). A different account gets its own empty workspace, or must sign in to the original account to be let in. Nothing loads, syncs, backs up or emails before that check (`components/WorkspaceGate.tsx`). Accounts are matched on the provider's permanent ID, not the email, which a Microsoft tenant admin can set to anything. An account on the business's own server is matched on the folder address and username, after the server has opened the folder with the password and refused it without (`proveServerLogin`). Someone with only a typed name is offered a passcode once they have records (and from the start on the setup checklist), asked for whenever that name signs in, with a five-minute wait after five wrong tries. "Remove my data from this computer" deletes it after a checked backup | It isn't encryption: someone with the same computer login and technical knowledge can read browser storage. A typed name with no passcode set still opens its data |
| Clickjacking, MIME confusion | `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, HSTS, a narrow Permissions-Policy | None known |
| Sign-in hijack | State and PKCE (S256) generated server-side for Google, Microsoft and HMRC; state compared in constant time; short-lived cookie | None known |
| Backups sent to someone else's folder | Biscuit's Google folder is found by name, so it must also be owned by the signed-in person, and a remembered folder is checked again each time (`workspaceManager.ts`) | None known |
| Tampered or malicious backup file | Encrypted backups can't be changed without it showing. For all backups: SHA-256 checked against the value recorded at upload; strict validation of tables, keys and shapes; prototype keys rejected | For readable backups the checksum catches damage, not someone who can write to the folder and replaces both. Encrypted ones can still be deleted or swapped for an older one, so the date inside is shown before a restore |
| Someone reading the backups | Optional encryption (`backupLock.ts`): AES-256-GCM, with the key locked by a passphrase and a recovery key. The browser's copy can only encrypt. If it's damaged, backing up stops instead of writing a readable file. The readable Google Sheets stop too | It's off until turned on, in each browser. Losing both secrets loses the backups. Records in the browser and in team sync aren't covered |
| A colleague's malformed record crashing everyone | Fields shown as text are made text before they're stored (`tidyText`) | Covers the main text fields, not every field of every record |
| Hostile website enquiries | Pages have no scripts and a CSP that allows none; answers are escaped, checked on the relay and again in Biscuit, and stored encrypted. An enquiry can't change an existing customer, opt them in or undo an unsubscribe. One-use page tokens, a hidden box, limits for each address and each form. Publishing and collecting need the pull token (`formRelay.ts`, `tests/webForms.test.ts`) | No CAPTCHA, so a determined person could use up a form's 200 a day. An automation without the email check would write to whatever address was typed, once for each new address |
| Hostile live chat visitors | Everything typed is shown as text, and the chat page runs one script, by nonce. Each chat has its own secret, so nobody can read or join another. Biscuit connects with a one-use pass that lasts a minute, so the pull token never goes in an address. Chats are encrypted on the relay and checked again when collected. Limits for each address, form, chat and minute (`chatRelay.ts`, `tests/liveChat.test.ts`) | A visitor can claim to be anyone, so staff are warned when a name or email matches a customer. The business's website runs the button's script, so whoever controls the relay could change what it does there |
| Using up shared allowances | Companies House and HMRC test-user routes are limited per address; the relay checks an unsubscribe link's signature before it stores anything | The limit is per server instance. A Vercel firewall rule would be stronger |
| A colleague restoring or reading someone else's backup on a shared server folder | Each username's backups have their own folder, and only that username is offered them | Unless encryption is on, the server's own permissions decide who can open them |
| An empty browser overwriting good backups | Empty browsers never back up automatically; new or cleared browsers offer a restore first; 14 daily copies kept as well as the newest five (#59) | None known |
| Secrets leaking into backups | Allowlist of backed-up keys; tokens and credential settings excluded; tested | None known |
| Formula injection in spreadsheet exports | All CSV exports go through `csv.ts`, which neutralises leading `=`, `+`, `-`, `@` | None known |
| A user giving themselves more access | Role checks in `lib/permissions.ts` shape the screens only. Shared data is protected by Drive or SharePoint sharing, which Biscuit can't override | By design, a user can see any screen for the data already on their own device. Separate devices only receive the departments their cloud account can open |
| A colleague forging another's changes | On Google and Microsoft, authorship comes from the provider's own metadata, not the file; forged files are rejected | Confirm on real accounts. On a folder or WebDAV server, where there is no such metadata, every change file is signed by a non-exportable per-device key published once per space; unsigned, forged or edited files are never applied, nor are changes copied in from another space, blocking files are set aside, and each colleague pins the first key seen per device ([own-storage.md](own-storage.md#who-wrote-what)) | Someone with delete rights can still remove files (backups cover that); a new colleague trusts the first keys it sees until keys are compared in Devices writing here |
| Server credentials for WebDAV | The app password is held in memory only, never saved, and gone when the page closes or signs out. An address with a login in it is refused, and redirects aren't followed. Passwords saved by earlier versions are removed from storage the first time Biscuit opens. Requests carry no cookies, so another person's server session can't be used | A script running in the page could still read it while Biscuit is open. Use an app password limited to files |
| Someone reading the accounts who shouldn't | Ledger entries and bank lines aren't shared until Finance or the MD switches it on for the space, after a warning | The switch is a role check on screen, and anyone who can write to the space could set it. Once on, access is the shared folder's. Wage payments on an imported bank statement can be read there; wages recorded in Finance stay on the device |
| Wrong tax figures | One VAT calculation and one invoicing path (#55), tested; HMRC's own validation rules applied before submission; the business ticks HMRC's declaration | An accountant review before production HMRC use |
| Vulnerable dependencies | Dependabot, CodeQL, and `npm audit` on every pull request (fails on moderate or worse in shipped packages) | None open |

## Assumptions

- The customer's Google or Microsoft account is not itself compromised.
- The device running Biscuit is not compromised. A malicious browser extension can read anything the page can.
- Vercel and the identity providers behave as documented.
