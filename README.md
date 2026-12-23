# 🍪 Biscuit CRM
**A free, open-source business operating system that runs on the storage you already pay for.**

👉 **[View the live app](https://biscuit-crm-six.vercel.app)**

[![The Biscuit CRM dashboard](docs/screenshot.png)](https://biscuit-crm-six.vercel.app)

> **Status: v0.2.0, early release.** Biscuit is free and in active development. It isn't ready to be a business's only system of record yet: team sync has had one two-person test on Google Drive and none on SharePoint, and finance hasn't had an accountant's review. Keep your Google Drive or OneDrive backups switched on and your current systems running alongside. The [capability register](#capability-register) says exactly what has and hasn't been proven.

## The idea

Businesses pay for storage several times over: once for Google Workspace or Microsoft 365, then again inside their CRM, accounting and project tools. Biscuit does those jobs in one app with no central Biscuit database. The data stays in the browser and the company's own Google or Microsoft account, and Biscuit itself is free, permanently.

## What it does

- **Sales and customers:** pipeline from lead to customer service, Companies House lookup, sales templates, projects (Kanban and Gantt).
  - **Quotes:** discounts, VAT, margin, deposits and versions; approval when a quote breaks your rules; accepted quotes become a draft invoice or a sales order.
- **Finance:** numbered PDF invoices sent from your own Gmail or Outlook, part payments, automatic reminders, credit holds, 20 currencies, a double-entry ledger, P&L and balance sheet, VAT on cash or invoice basis, credit notes, supplier bills and Bacs payment files.
  - **Bank reconciliation:** import CSV or OFX statements from UK banks; payments that clearly match an invoice or supplier bill settle themselves, the rest are one-click suggestions.
  - **HMRC Making Tax Digital:** see VAT periods, submit 9-box returns, view past returns, liabilities and payments.
  - **Moving from Xero or QuickBooks:** import customers, invoices, products and opening balances from their exports. No subscription to either needed afterwards.
- **Marketing:** campaigns sent from your own mailbox, consent records, unsubscribes, and attribution from campaign to paid invoice.
- **Stock and purchasing:** purchase orders, goods in, reservations, pick, pack and dispatch with full movement history; back orders; three-way match before paying suppliers.
- **People:** leave requests and approvals with real balances and UK bank holidays, org chart, company directory, starter and leaver checklists, compliance and training expiry reminders.
  - **Training:** write modules or link to courses, quizzes, renewals, assignment by managers, team progress.
  - **Levels and the ticker:** 10 levels for staff, 5 each for team leaders and assistant managers, managers and directors; XP only from real work, training and manager awards. The ticker carries announcements, wins, level-ups and promotions.
  - **Whiteboard:** a canvas per team, department or company with stickies, shapes, connectors and drawing.
- **Management:** by position (team, department, everyone): team overview, 1:1s and goals, XP awards, an approvals inbox, announcements, and business set-up for any shape of business, from sole trader to multi-site.
- **Calls:** click-to-dial, call logs, incoming-call pop-ups from any phone system through the webhook relay, and in-browser call recording saved to your own cloud.
- **Backups:** full, verified copies to your own Google Drive or OneDrive, with restore into a fresh browser.
- **Team sync (beta):** colleagues share records through a Google Drive folder, a SharePoint site, a shared network drive or your own WebDAV server, with conflicts shown for a person to settle.
- **Your own storage:** use Biscuit with no Google or Microsoft account at all, backing up to a folder, a NAS or your own server. See [own-storage.md](docs/own-storage.md).

## Capability register

What has actually been proven, and how. Updated for every release.

**Tested** (automated tests plus checks on the live site or a production build in a real browser):

- Sign-in with Google and Microsoft: personal accounts become MD (sole trader), Microsoft work accounts get their department from their job title, Google Workspace staff pick a role once.
- Invoice to paid: one issuing path, no double counting, VAT shown straight away, ledger and balance sheet balance, supplier VAT taken from the bill.
- Starters and leavers, leave balances, holiday owed on leaving.
- Backup and restore into a wiped browser on **Google and Microsoft**, with totals matching the original.
- Stock lifecycle from purchase order to dispatch, and three-way match.
- Xero and QuickBooks import from their export files.
- Security: cross-site requests refused, Content-Security-Policy enforced, tokens encrypted, no high-risk findings in a pen test (see [Security](#security)).
- HMRC VAT submission against HMRC's **sandbox**.
- Levels, XP, the ticker, training, management tools, quotes and approvals, and the whiteboard: automated tests plus a run in Chrome on a production build (quote to sales order, approvals, 1:1s, goals, awards, training quiz, whiteboard with connectors).
- Your own storage: backups and team sync through your own WebDAV server and through a local or network folder (Chrome and Edge), with every change signed by the device that wrote it. Run against real server software (Apache `mod_dav`, the engine Synology uses, and WsgiDAV) and in real Chrome, including restore into a fresh browser and forged files being refused. See [How it's been tested](#how-its-been-tested).
- Using Biscuit with no Google or Microsoft account.

**Built, not yet proven on real accounts or data:**

- Team sync through Google Drive and SharePoint. Tested with three people on a simulated cloud that enforces sharing; a live check against your real storage is built in (Tools → Team sync). On 23 December 2026 two real Google accounts shared a customer, edited it, resolved a clash, and were held to view-only and removed access. SharePoint at the pilot stage.
- Bank statement layouts for specific banks: written from the banks' published formats, and tested on made-up files only.
- Sending email from Gmail and Outlook on the live site.
- Own storage on physical NAS hardware (Synology, QNAP) and on Nextcloud. The same server software has passed, and an opt-in test lets you check your own box: see [own-storage.md](docs/own-storage.md#what-it-has-been-tested-against).
- Incoming-call pop-ups through a deployed relay, and call recording on a real call.

**Not yet:**

- HMRC production approval (needed before live VAT returns): see [docs/hmrc-production.md](docs/hmrc-production.md).
- An accountant's review of the VAT and exchange-rate treatment.
- Team sync for staff, ledger entries, bank lines and call logs (waits for the stable-ID switch in [docs/migration.md](docs/migration.md)).
- Gift Aid submission to HMRC, Open Banking feeds, staff import from Google and Microsoft directories, S3-compatible storage (MinIO), Sign in with Apple.

## How it's been tested

Biscuit is checked in layers, from code-level tests up to real accounts and real servers.

| Layer | What it covers | Status |
| :--- | :--- | :--- |
| Automated tests | 574 tests across 47 files: finance maths and the ledger, VAT, bank parsing and matching, stock, leave, imports, sync conflicts and permissions, backups, security rules, signing and forgery | Run on every pull request, with a type check, build, CodeQL and `npm audit` |
| Real browser, production build | Scripted runs of the real app in Chrome: sign-in, the main journeys, printing, and no Content-Security-Policy or console errors | Run for each feature before merge |
| Live site, real accounts | Sign-in with Google and Microsoft; backup and restore into a wiped browser on both, with totals matching | Done by hand on the live site |
| HMRC | VAT periods, 9-box returns, liabilities and payments with fraud prevention headers | HMRC's sandbox; production approval pending |
| Security | Pen test of the live site, then fixes: cross-site requests refused, strict CSP, encrypted tokens | No high-risk findings remaining |
| Bank statements | A test pack of one statement in 10 UK bank layouts, plus matching invoices, checked against the expected matches | Made-up data; real statements still to try |
| Your own storage | Apache `mod_dav` and WsgiDAV: password required, no overwrites, live check, backup and restore of 502 records, two devices syncing, forged files set aside. Real Chrome behind an HTTPS same-address proxy, and the folder option in real Chrome, including the device key surviving a restart | Real server software, not yet NAS hardware |
| Team sync on real accounts | Three people on a simulated cloud that enforces sharing; a live check against real storage is built in | Two-person test on real Google accounts next; SharePoint at the pilot stage |

Real-world testing found and fixed real bugs: the same-address proxy set-up being refused, a no-account sign-in lost on reload, folder names Windows shares reject, and print windows blocked by the security policy.

To repeat the own-storage test on your own NAS:

```bash
REAL_DAV_URL=https://your-nas:5006/biscuit/ REAL_DAV_USER=biscuit REAL_DAV_PASS=app-password npx vitest run tests/realServer.test.ts
```

## Where your data lives

| Data | Location |
| :--- | :--- |
| Your business records | This browser (IndexedDB), with verified backups to your own Google Drive, OneDrive, folder or server |
| Shared records, when team sync is on | Also a Google Drive folder, a SharePoint site, a shared folder or your own server, readable by whoever has access to it |
| Call recordings and documents | Your Google Drive or OneDrive |
| Sign-in tokens for Google, Microsoft and HMRC | Encrypted, in HttpOnly cookies the page can't read |
| Anything on Biscuit's servers | Nothing stored. Requests to HMRC, Companies House and exchange rates pass through, in London |

- Clearing your browser deletes anything not in a backup, a synced space or an export. An empty browser never overwrites a good backup; a new browser offers to restore first.
- Roles inside Biscuit shape the screens; access to shared data is decided by Google Drive or SharePoint sharing, which Biscuit can't override.
- Read the [privacy notice](https://biscuit-crm-six.vercel.app/privacy) and [terms](https://biscuit-crm-six.vercel.app/terms).

### Integrations

| Service | What it does | Needs |
| :--- | :--- | :--- |
| Google Workspace or Gmail | Sign-in, Drive backups, Calendar, sending email, team sync | Google OAuth client |
| Microsoft 365 or Outlook | Sign-in, OneDrive backups in Biscuit's own app folder, Outlook calendar, sending email, team sync through SharePoint | Entra ID app |
| HMRC (MTD VAT) | VAT periods, returns, liabilities and payments, with fraud prevention headers | HMRC Developer Hub app (sandbox today) |
| Companies House | Company search | `COMPANIES_HOUSE_API_KEY` |
| Stripe | Card payments into each business's own Stripe account | Nothing on the server: the business connects a limited key in Finance. See [docs/card-payments.md](docs/card-payments.md) |
| Your phone system | Incoming-call pop-ups | [workers/webhook-relay](workers/webhook-relay) on your own Cloudflare account |

All setup values are listed in [`.env.example`](.env.example).

## Security

- Every state-changing request to Biscuit's server must come from Biscuit's own pages; a strict Content-Security-Policy means only Biscuit's own scripts run.
- Sign-in uses PKCE and state for Google, Microsoft and HMRC; long-lived tokens are encrypted and never readable by page script.
- Every pull request runs the tests (574), a type check, a build, CodeQL and `npm audit`; Dependabot keeps dependencies current.

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). The design and open gaps are in [docs/threat-model.md](docs/threat-model.md).

## Docs

[Architecture](docs/architecture.md) · [Team sync and access](docs/sync-and-access.md) · [Invoicing](docs/invoicing.md) · [Bank matching](docs/bank-matching.md) · [HMRC VAT](docs/hmrc-vat.md) · [Marketing](docs/marketing.md) · [Card payments](docs/card-payments.md) · [Leave](docs/hr-leave.md) · [Starters and leavers](docs/starters-leavers.md) · [Stock](docs/stock.md) · [Moving from Xero or QuickBooks](docs/moving-from-xero-quickbooks.md) · [Telephony](docs/telephony.md) · [Migration](docs/migration.md) · [Your own storage](docs/own-storage.md) · [People, management and quotes](docs/people-and-management.md)

## Local development

```bash
git clone https://github.com/b1scu1td3stroy3r/Biscuit-CRM.git
cd Biscuit-CRM
npm install
cp .env.example .env.local   # then add your own keys
npm run dev
```

Run the tests with `npm test`, and `npm run typecheck` for types. `tests/realServer.test.ts` runs only when `REAL_DAV_URL` points at a real WebDAV server.

## Licence

MIT. See [LICENSE](LICENSE).
