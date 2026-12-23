# 🍪 Biscuit CRM
**An open-source business operating system that aims to run entirely on the storage you already pay for.**

👉 **[View the live app](https://biscuit-crm-six.vercel.app)**

[![The Biscuit CRM dashboard](docs/screenshot.png)](https://biscuit-crm-six.vercel.app)

> **Status: in active development.** Biscuit is not ready to be a business's only system of record. Most data lives in one browser, so turn on Google Drive or OneDrive backups. See [Where your data lives](#where-your-data-lives).

## The idea

Businesses often pay for storage several times over: once for Google Workspace or Microsoft 365, then again inside their CRM, accounting and project tools. Biscuit's goal is to bring those jobs into one app, with no central Biscuit database, and keep the data in the company's own Google or Microsoft account.

## Works today

- **Pipeline:** move customers from lead through sales, procurement, logistics and customer service.
- **Projects:** Kanban board and Gantt timeline.
- **Finance:** invoices, bank statement CSV import and reconciliation, and a ledger. Reconciliation does not split out VAT yet, so do not use the VAT figures for a return.
- **Team tools:** staff directory, leave requests, IT helpdesk, XP and levels, and a company newsfeed with emoji reactions.
- **Templates:** sales templates with automatic variable substitution.
- **Calls and email:** click-to-dial through your own phone app, call logging, and drafts opened in your email app.
- **Import and export:** CSV import, including exports from other systems, CSV export, and full JSON snapshots.
- **Backups to your own Google Drive or OneDrive:** a full copy of every table, checked by reading it back, with one-click restore. Google Drive backs up after each sync and OneDrive every ten minutes while connected; each keeps the newest five.

### Integrations

| Service | What it does now | Needs |
| :--- | :--- | :--- |
| Google Sheets | Saves contacts and an audit log of pipeline changes (one-way) | Google OAuth client |
| Microsoft 365 | Sign-in, OneDrive backups in Biscuit's own app folder, and approved leave in Outlook | Entra ID app (see `.env.example`) |
| Stripe | Card payments | Stripe keys |
| Mailchimp | Sends contacts to an audience | Mailchimp API key, entered in the app |
| Companies House | Company lookup (disabled until a key is set) | `COMPANIES_HOUSE_API_KEY` in `.env.local` |

## Where your data lives

| Data | Location |
| :--- | :--- |
| Contacts | This browser, with a copy of the main fields in Google Sheets |
| Everything else, including finance, stock, staff, projects and tickets | This browser only (IndexedDB) |

- Clearing your browser data deletes anything not in a cloud backup or an exported file. The backup panel shows when the last verified backup ran.
- Data does not sync back from Google Sheets to the app, or between colleagues' devices.
- Roles and permissions are checked in the browser. They tidy the interface, but they are not yet a security boundary.

## Roadmap

The plan is in [docs/architecture.md](docs/architecture.md), with progress in [docs/inventory.md](docs/inventory.md) and [docs/migration.md](docs/migration.md).

None of these work yet:

- [ ] Two-way sync of all data through Google Drive
- [ ] Microsoft 365: two-way OneDrive storage, and staff import from the directory
- [ ] Permissions enforced by Google or Microsoft folder access
- [ ] VAT handling in the ledger, then VAT submission to HMRC
- [ ] Xero and QuickBooks connections
- [ ] Open Banking feeds
- [ ] Outbound webhooks
- [ ] Royal Mail labels and real courier tracking
- [ ] Drag-to-reschedule Gantt, with calendar milestones
- [ ] Training hub
- [ ] Newsfeed comments

## Local development

```bash
git clone https://github.com/b1scu1td3stroy3r/Biscuit-CRM.git
cd Biscuit-CRM
npm install
cp .env.example .env.local   # then add your own keys
npm run dev
```

Run the tests with `npm test`.

## Licence

See [LICENSE](LICENSE).
