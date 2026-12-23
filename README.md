# 🍪 Biscuit CRM
**An open-source business operating system that runs on the storage you already pay for.**

👉 **[View the live app](https://biscuit-crm-six.vercel.app)**

[![The Biscuit CRM dashboard](docs/screenshot.png)](https://biscuit-crm-six.vercel.app)

> **Status: v0.1.0, early release.** Biscuit is free and in active development. It is not yet ready to be a business's only system of record: most data lives in the browser until team sync has been proven on real accounts, so keep Google Drive or OneDrive backups switched on. See [Where your data lives](#where-your-data-lives).

## The idea

Businesses often pay for storage several times over: once for Google Workspace or Microsoft 365, then again inside their CRM, accounting and project tools. Biscuit brings those jobs into one app with no central Biscuit database, keeping the data in the company's own Google or Microsoft account. Biscuit is free, permanently.

## Works today

- **Pipeline:** move customers from lead through sales, procurement, logistics and customer service. Company lookup from Companies House.
- **Projects:** Kanban board and Gantt timeline.
- **Finance:** invoices, bank statement CSV import and reconciliation, and a double-entry ledger with VAT on every line.
  - **VAT:** cash or invoice basis (following your VAT scheme setting), credit notes and settlements, and one 9-box return calculation.
  - **Submit VAT returns to HMRC (Making Tax Digital):** connect to HMRC, see open VAT periods, check the 9 boxes for the period, and submit with HMRC's declaration. Currently in HMRC's sandbox; production needs HMRC's approval.
  - **Supplier payments by Bacs:** Standard 18 or CSV files from your account to each supplier's, checked before export and never paying the same bill twice. You upload and approve them in your bank.
- **Calls:** click-to-dial through your phone, softphone or Teams; every call logged; incoming-call pop-ups with any phone system that can send a webhook; and call recording in the browser, with a consent check, saved to your own Drive or OneDrive. See [docs/telephony.md](docs/telephony.md).
- **Team tools:** staff directory, leave requests (approved leave goes to Outlook), IT helpdesk, XP and levels, and a company newsfeed.
- **Templates:** sales templates with automatic variable substitution.
- **Import and export:** CSV import, including exports from other systems, CSV export, and full JSON snapshots.
- **Backups to your own Google Drive or OneDrive:** a full copy of every table, checked by reading it back, with one-click restore.

### Integrations

| Service | What it does now | Needs |
| :--- | :--- | :--- |
| Google Workspace | Sign-in, Drive backups, Calendar, a Google Sheet of contacts (one-way), team sync | Google OAuth client |
| Microsoft 365 | Sign-in, OneDrive backups in Biscuit's own app folder, approved leave in Outlook, team sync through SharePoint | Entra ID app |
| HMRC (MTD VAT) | View VAT periods and submit returns, with fraud prevention headers (sandbox) | HMRC Developer Hub app |
| Companies House | Company search | `COMPANIES_HOUSE_API_KEY` |
| Stripe | Card payments | Stripe keys |
| Mailchimp | Sends contacts to an audience | Mailchimp API key, entered in the app |
| Your phone system | Incoming-call pop-ups through the webhook relay | [workers/webhook-relay](workers/webhook-relay) on your own Cloudflare account |

All setup values are listed in [`.env.example`](.env.example).

## Where your data lives

| Data | Location |
| :--- | :--- |
| Everything: contacts, finance, stock, staff, projects, tickets | This browser (IndexedDB), with verified backups to your Google Drive or OneDrive |
| Contacts, when team sync is on | Also a shared folder in your Google Drive or SharePoint, readable by whoever it is shared with |
| Call recordings | Your Google Drive or OneDrive |
| Sign-in tokens for Google, Microsoft and HMRC | HttpOnly cookies, never readable by the page |

- Clearing your browser data deletes anything not in a cloud backup, a synced space or an exported file. The backup panel shows when the last verified backup ran.
- **Team sync** (Tools → Team sync) is off by default and covers contacts so far. When two people edit the same contact at once, Biscuit keeps both versions and asks which to keep. It has been tested against simulated clouds, not yet on real two-person accounts.
- Roles and permissions inside Biscuit tidy the interface but are not a security boundary. Team sync access is enforced by Google Drive or SharePoint sharing.

## Security

See [SECURITY.md](SECURITY.md) to report a vulnerability, and [docs/threat-model.md](docs/threat-model.md) for the design. Every pull request runs the tests, a type check, a build and CodeQL, and Dependabot keeps dependencies up to date.

## Roadmap

The plan is in [docs/architecture.md](docs/architecture.md), with sync in [docs/sync-and-access.md](docs/sync-and-access.md).

Not built yet:

- [ ] Team sync for everything beyond contacts, and proven on real Google Workspace and Microsoft 365 accounts
- [ ] HMRC production approval for VAT submission
- [ ] Staff import from the Microsoft and Google directories
- [ ] Xero and QuickBooks connections
- [ ] Open Banking feeds
- [ ] Outbound webhooks
- [ ] Royal Mail labels and real courier tracking
- [ ] Sign in with Apple
- [ ] Drag-to-reschedule Gantt, with calendar milestones

## Local development

```bash
git clone https://github.com/b1scu1td3stroy3r/Biscuit-CRM.git
cd Biscuit-CRM
npm install
cp .env.example .env.local   # then add your own keys
npm run dev
```

Run the tests with `npm test`, and `npm run typecheck` for types.

## Licence

MIT. See [LICENSE](LICENSE).
