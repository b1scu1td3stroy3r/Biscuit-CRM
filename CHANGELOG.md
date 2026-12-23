# Changelog

## Unreleased

**New**
- Your own storage: backups and team sync through a local or network folder (Chrome and Edge) or your own WebDAV server, and use without a Google or Microsoft account (#66).
- Signed changes for folders and WebDAV: each device signs what it writes, unsigned or forged files are refused, and "Devices writing here" shows who is writing (#67).
- Opt-in test against a real WebDAV server or NAS (`tests/realServer.test.ts`) (#68).

**Fixed**
- No-account sign-in lost on reload; live check folder names rejected by Windows shares (#66).
- Same-address WebDAV proxy refused; Backups panel only mentioned Google Drive and OneDrive (#68).

- Team sync: two people moving the same stock, or recording payments on the same invoice, no longer lose one of the changes. An edit saved while a sync is running shows as a conflict instead of replacing a colleague's change.

- Shared computers: a second person signing in no longer sees the first person's records, and they are never backed up to the second person's cloud. Each account has its own workspace.
- "Remove my data from this computer", after a checked backup.
- Dates that followed the browser's language are now always British.

**Tested**
- Own storage against Apache `mod_dav` and WsgiDAV, and in real Chrome for both the server and folder options (#68).

## 0.2.0 (23 December 2026)

The "trustworthy before bigger" release: the modules a business runs on, then a round of real testing, fixes and security hardening.

**New**
- Invoicing: PDF invoices from your own mailbox, part payments, reminders, credit holds, 20 currencies (#49).
- Marketing: campaigns from your own mailbox, consent, unsubscribes, attribution to paid invoices; Mailchimp removed (#50).
- HR: leave approvals with real balances, org chart (#51); starter and leaver checklists, compliance and training reminders (#57).
- Stock and purchasing: PO to dispatch with movement history, back orders, three-way match (#52).
- Getting started checklist, Backups button in the header, crash safety net (#53).
- Import from Xero and QuickBooks exports (#54).
- Automatic bank matching from CSV and OFX statements (#56), with more UK bank layouts (#60).
- Splash page and sign-in gate; role from sign-in, no free MD unlock (#48).
- Team sync: permission research answered, permission asked for only when switched on, and a live check against your real storage (#58).
- Privacy notice and terms pages; security.txt (#61).

**Fixed**
- Finance: double-counted sales, bank lines posted twice, wrong supplier VAT, UK dates missing from VAT periods, P&L and balance sheet (#55).
- Microsoft restore could bring back nothing: an empty browser backed itself up over good copies. Now it never does, and 14 daily copies are kept (#59).
- Google sign-in sticking on the splash page; MD sign out (#47).
- Team sync failed at the first call in every real browser (#60).
- A Microsoft MD couldn't add staff; holiday owed on the last day of the year; spreadsheet formula injection in exports (#59).
- The bank reconciliation screen had no tab; the main page used the first roster entry as you (#56, #57).

**Security** (#61)
- Cross-site requests to the server refused centrally; Content-Security-Policy with per-request nonces; framing, MIME and transport headers.
- Sign-in tokens encrypted in their cookies.
- Server functions moved to London.
- Dependency audit on every pull request.
- Unused MD passcode and Stripe checkout routes removed.

**Not yet proven**: see the capability register in the README.

## 0.1.0 (December 2026)

First early release: pipeline, projects, finance and VAT with HMRC sandbox submission, calls, backups to Google Drive and OneDrive, team sync engine.
