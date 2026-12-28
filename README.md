# <img src="app/icon.svg" alt="" width="40" align="top"> Biscuit CRM
**A free, open-source business operating system that runs on the storage you already pay for.**

👉 **[View the live app](https://biscuitcrm.app)**

[![Invoices in Biscuit CRM's sample business: draft, sent, part paid, overdue and paid, with a reminder due](docs/screenshot.png)](https://biscuitcrm.app)

**Want a look first?** Choose **Look around with sample data** on the sign-in page. It's a made-up business you can try anything in, with no sign-in, and it's deleted when you leave.

**Working alone?** Biscuit opens on a simple view: Customers, Quotes, Invoices, Money and Tasks, on a computer or a phone. The rest is under **More**, and **More → Show everything** turns on every department's screens.

> **Status: v0.2.0, early release.** Biscuit is free and in active development. It isn't ready to be a business's only system of record yet: a whole sale has passed from lead to bank with nine people on Microsoft 365, and from lead to payment with two on Google, and someone other than the developer has reviewed the VAT rules, exchange gains and losses and the ledger, all on made-up data. The first outside business started a pilot on 26 December 2026. Card payments work with Stripe's test accounts. Still to prove: a full month of real use, a real VAT return and a card payment with real money. Keep your Google Drive or OneDrive backups switched on and your current systems running alongside. The [capability register](#capability-register) says exactly what has and hasn't been proven.

## The idea

Businesses pay for storage several times over: once for Google Workspace or Microsoft 365, then again inside their CRM, accounting and project tools. Biscuit does those jobs in one app with no central Biscuit database. The data stays in the browser and the company's own Google or Microsoft account, folder or server, and Biscuit itself is free, permanently.

## New on 27 December 2026

The biggest day so far: over 100 changes were merged. The main ones, by what they're for:

- **Getting paid:** repeat invoices, card links and saved cards through your own Stripe account, a till, subscriptions for people, promo codes and loyalty, and price rules and bundles.
- **Books and tax:** expenses and mileage, receipts read from a photo, bills in other currencies, CIS, payroll records, Income Tax totals for sole traders, a cash-flow forecast, assets, and a locked copy of the books for your accountant.
- **Winning work:** lead scores, sharing out leads, territories, sales steps, your own pipelines, a sales forecast, competitors and referrals, contracts, and Companies House checks that catch a company in administration.
- **Your website and customers:** a website of your own that you host and update with one button, enquiry forms, live chat, meeting booking, surveys, help articles, social posts, and an experimental customer portal with ordering and signing.
- **Doing the work:** jobs, hire, a warehouse with scanning and batches, making things from recipes, boards, workload, dashboards and forms your team fill in on a phone.
- **Your team:** messages with calls and files, a rota, hiring, appraisals, documents, a handbook and courses.
- **Staying safe:** encrypted backups, scam checks, two people for a supplier's bank details, and the findings of a security audit fixed.
- **Team sync:** joining a busy team is about six times quicker in tests and carries on if it's interrupted, and two people changing different details of one customer both keep their changes.

Most of it was tested with made-up data, and some of it only by one person. The [capability register](#capability-register) says which. Every change is in the [changelog](CHANGELOG.md).

## What it does

- **Sales and customers:** pipeline from lead to customer service, company details from Companies House with warnings before you give credit, sales templates, projects (Kanban and Gantt).
  - **Lead scores:** hot when they've had the price, said they'll order and have no objections; warm or cold from calls, quotes, past purchases and source, with every point explained.
  - **Sales forecast:** what's agreed, likely and the most it could be over three months, at the rate your own quotes are accepted. No rate is made up when there aren't enough answers.
  - **Quotes:** discounts, VAT, margin, deposits and versions; approval when a quote breaks your rules; accepted quotes become a draft invoice or a sales order.
  - **Pipelines of your own:** deals in as many pipelines as you need, such as new business and renewals, beside the main one. See [pipelines.md](docs/pipelines.md).
  - **Promo codes and loyalty:** codes with dates and limits for quotes, and money off for customers who keep buying. See [loyalty.md](docs/loyalty.md).
  - **Prices and bundles:** prices for chosen customers, bigger orders or set dates, and stock items sold together as one line. Lowering a price counts as a discount for approval. See [prices-and-bundles.md](docs/prices-and-bundles.md).
  - **Quick actions:** type `/` and a word in almost any box, or an email from a customer's record, to write it with their details filled in, with questions, sums, lists and follow-up tasks. A browser extension does the same on other websites. See [quick-actions.md](docs/quick-actions.md).
- **Customer service and IT:** tickets for customers and staff, with a history of who did what, shared with the team. Targets for replying and sorting out, in your opening hours, with managers told when one's late. See [ticket-targets.md](docs/ticket-targets.md). HR requests stay private to the computer they're written on.
  - **Customer portal (experimental):** a private page for each customer with their quotes, invoices and visits, where they can answer a quote, sign a contract, order stock at their own prices, talk to you or pay by card link. Suppliers can have one with their purchase orders. It runs on your own free Cloudflare account. See [customer-portal.md](docs/customer-portal.md).
  - **Help articles:** answers customers can search for themselves, on your own free relay, and suggestions on tickets. See [help-articles.md](docs/help-articles.md).
- **Finance:** numbered PDF invoices sent from your own Gmail or Outlook, part payments, automatic reminders, credit holds, 20 currencies, a double-entry ledger, P&L and balance sheet, VAT on cash or invoice basis, credit notes and refunds, supplier bills and Bacs payment files. VAT is only added once your VAT number is saved.
  - **Bank reconciliation:** import CSV or OFX statements from UK banks; payments that clearly match an invoice or supplier bill settle themselves, the rest are one-click suggestions. In Chrome or Edge, statements saved in a folder you choose are picked up for you. There's no live bank feed.
  - **Expenses and mileage:** staff claim with a photo of the receipt, a manager approves, and the repayment matches the bank. Mileage at HMRC's approved rates.
  - **Receipts read for you:** fill in an expense or a supplier's bill from a photo, on your own computer.
  - **Time and budgets:** hours on customers' work turned into invoices, and monthly budgets against the ledger. See [time-budgets-receipts.md](docs/time-budgets-receipts.md).
  - **Repeat invoices:** subscriptions, retainers and service plans, with a draft made for each period to check and send. See [jobs-and-repeat-invoices.md](docs/jobs-and-repeat-invoices.md).
  - **Card links:** customers pay an invoice by card into your own Stripe account.
  - **Subcontractors, CIS and reports:** tax held back under the Construction Industry Scheme, statements and the figures for the monthly return, and profit and loss or a balance sheet with periods side by side. See [cis-and-reports.md](docs/cis-and-reports.md).
  - **Ask about your sales:** why quotes are lost, who's winning, what's stuck, who might buy again and what to do first, with the figures behind each answer. See [ask.md](docs/ask.md#ask-about-your-sales).
  - **Ask about your money:** plain questions answered from your own records, on your computer. See [ask.md](docs/ask.md).
  - **Suppliers abroad:** bills in 20 currencies, exchange gains and losses, and the VAT reverse charge on services from abroad. See [foreign-bills.md](docs/foreign-bills.md).
  - **Your accountant:** a locked copy of the books they can open without an account, with questions and suggested entries sent back for you to accept. See [accountant-access.md](docs/accountant-access.md).
  - **Cash flow, assets and year end:** a 13-week forecast, depreciation and sales of assets, and a trial balance and full ledger for your accountant. See [expenses-assets-cash-flow.md](docs/expenses-assets-cash-flow.md).
  - **HMRC Making Tax Digital:** see VAT periods, submit 9-box returns, view past returns, liabilities and payments.
  - **Payroll records:** each payday's totals from the software that ran it, what's still owed to staff, HMRC and the pension, and when it's due. Biscuit doesn't work out tax or tell HMRC. See [payroll.md](docs/payroll.md).
  - **Income Tax for sole traders:** the tax year so far under HMRC's headings for Making Tax Digital, and a file for the software that sends it. Biscuit doesn't send it. See [income-tax.md](docs/income-tax.md).
  - **Moving from Xero or QuickBooks:** import customers, invoices, products and opening balances from their exports. No subscription to either needed afterwards.
- **Marketing:** campaigns sent from your own mailbox, consent records, unsubscribes, and attribution from campaign to paid invoice.
  - **Customer groups:** saved rules such as "bought before, but not in the last six months", always up to date, for campaigns and lists.
  - **Website forms:** an enquiry form for your website, or a page of its own to link to. Enquiries become leads. It runs on your own free Cloudflare account.
  - **Results:** how often your form and booking pages are opened, where people came from, and what they went on to buy. No cookies.
  - **Live chat:** a chat button for your website, on the same relay. It shows only while someone in Biscuit has said they're here, and each chat becomes an enquiry.
  - **Surveys:** a score and a few questions after a job or an order, on the same relay, with low scores flagged for a call.
  - **Meeting booking:** a page where people choose a free time, on the same relay, with your Google or Outlook calendar if you like.
  - **Two versions of a form:** show each to half your visitors and see which brings in more enquiries, without cookies.
  - **Automations:** when something happens to a customer, wait, check, email, add a task or move them along, step by step, and split depending on what they do, such as accepting a quote. Start one for a whole group, and have it stop when someone buys or gets in touch. They run while Biscuit is open on the computer that switched them on.
  - **Customer inbox:** customers' emails from Outlook, WhatsApp and Messenger chats you add, enquiries, chats, tickets, portal answers and unhappy surveys in one list, with an owner for each and replies from your own mailbox. It lists what they asked, turns requests into tasks, and can sum up or suggest a reply with your browser's own AI. See [customer-inbox.md](docs/customer-inbox.md).
- **Stock and purchasing:** purchase orders, goods in, reservations, pick, pack and dispatch with full movement history; back orders; deliveries held until they're checked; three-way match before paying suppliers.
- **Warehouse:** shelves in as many buildings and vans as you like, scanning with a phone's camera or a USB scanner, printed labels, batches, serial numbers and expiry dates, and who had a batch if there's a recall. See [warehouse.md](docs/warehouse.md).
- **Making:** recipes for what you make, parts kept and used up as you go, what to order or make next, when it could be ready, and what each one really cost. See [making.md](docs/making.md).
- **Jobs:** book work at customers' addresses, with photos, hours, materials from stock, a signature, what it made, and an invoice at the end. Book them from accepted quotes, repeat them, and keep service schedules for equipment. See [jobs-and-repeat-invoices.md](docs/jobs-and-repeat-invoices.md).
  - **Hire:** book out tools, plant or furniture without booking more than you have, see what's late back, and invoice by the day or week.
- **Your own website:** pages, news, pictures, prices and opening hours, with links to your forms, booking and jobs, as plain files for your own hosting. Download them, or update your own free Cloudflare site with one button. See [website.md](docs/website.md).
- **Events:** places people book on a page of yours, free or paid for by card, with a waiting list and a list for the door. See [events.md](docs/events.md).
- **Social media posts:** write, check and plan them for eight networks, then post them yourself. See [social-posts.md](docs/social-posts.md).
- **Till:** sell over the counter for cash or on your own card machine, with receipts, refunds and a count at the end of the day. See [till.md](docs/till.md).
- **Subscriptions for people:** a page where customers subscribe and can end it themselves, with the reminders and notices UK rules ask for from January 2027. Services only. See [subscriptions-for-people.md](docs/subscriptions-for-people.md).
- **Saved cards:** charge a business customer's card for each repeat invoice, through your own Stripe account, once they've agreed. See [card-payments.md](docs/card-payments.md#charging-a-saved-card-for-repeat-invoices).
- **Team forms:** checks, requests and reports filled in on a phone, each landing on a board, and agreed by several people in turn if you need it. See [team-forms.md](docs/team-forms.md).
- **Find businesses:** search the map for local firms with their phone numbers, or the public register for limited companies, and add the ones worth contacting as prospects. Free, with no key for the map. See [finding-businesses.md](docs/finding-businesses.md).
- **Formulas and your own scoring:** fields that work themselves out from others, such as a commission or the days until a renewal, and your own points for scoring leads. See [your-own-fields.md](docs/your-own-fields.md#fields-that-work-themselves-out).
- **Your own fields:** add what your business needs to customers, jobs, stock and suppliers, and use customers' in groups, automations, sales steps, website forms and imports. See [your-own-fields.md](docs/your-own-fields.md).
- **Who can see what:** hide what things cost you and your margins, lock one of your own fields, or keep a private note on customers, for a group of people. It's encrypted before it's shared, so nobody else in the team can read it. Experimental. See [field-permissions.md](docs/field-permissions.md).
- **Sales steps:** choose what has to happen before a customer moves to each stage, and who can agree to skip it. Biscuit checks what it can see and someone ticks the rest. See [sales-steps.md](docs/sales-steps.md).
- **Competitors and referrals:** who else a customer is talking to, why quotes were lost and how you do against each competitor, and who sent you each customer and what they're owed for it. See [competitors-and-referrals.md](docs/competitors-and-referrals.md).
- **Sharing out leads:** by what they asked about, what they're worth, skill or area, in turn or by who has room, with a time to reply in and late ones passed on. See [lead-sharing.md](docs/lead-sharing.md).
- **Sales territories:** give postcodes or places to people, and new leads go to whoever covers them. See [territories.md](docs/territories.md).
- **Contracts:** write them from your own clauses, lock a version, sign on screen, in the customer portal (experimental) or on paper, and be told before one renews. A change made after signing shows. See [contracts.md](docs/contracts.md).
- **Hiring:** a page to apply on, applications scored side by side, interviews, letters to start from, and a new starter's checklist when you hire. Applications are never shared by team sync, and are deleted when their time is up. See [recruitment.md](docs/recruitment.md).
- **Documents:** small files kept in Biscuit and links to the rest in your own storage, with older versions and a warning before something runs out. See [documents-and-handbook.md](docs/documents-and-handbook.md).
- **People:** leave requests and approvals with real balances and UK bank holidays, org chart, company directory, starter and leaver checklists, compliance and training expiry reminders.
  - **Rota:** plan the week, copy the last one, and publish it to the team, with warnings about leave, rest and long weeks. See [rota.md](docs/rota.md).
  - **Appraisals:** goals, feedback and a PDF to sign, kept on the manager's computer and never put in the team's shared space. See [people-and-management.md](docs/people-and-management.md#appraisals).
  - **Handbook:** how things are done, for staff only, with who's read what.
  - **Training:** write modules or link to courses, quizzes, renewals, assignment by managers, team progress. [Courses](docs/courses.md) with several lessons, six ready-made ones to start from, and certificates.
  - **Levels and the ticker:** 10 levels for staff, 5 each for team leaders and assistant managers, managers and directors; XP only from real work, training and manager awards. The ticker carries announcements, wins, level-ups and promotions.
  - **Boards:** track vehicles, vacancies, sites, sprints or anything else with columns you choose, as a table, cards, by date or on a roadmap, with comments and mentions. Ready-made apps, such as vehicle maintenance or lettings, set up several linked boards and a dashboard at once. Automations tell people, add tasks and update boards while Biscuit is open, and **All projects** shows which need attention. See [boards-and-workload.md](docs/boards-and-workload.md).
  - **Messages:** channels, replies, mentions and direct messages, linked to the customer, job or invoice they're about, with calls, screen sharing, files, clips, shared documents, automations and bots. Channels can be shared with a customer or supplier (experimental). Private ones are encrypted. See [messages.md](docs/messages.md).
  - **Dashboards:** sales, profit, stock, delivery and the team side by side, with charts made from any board, and a list of what needs attention and what to do about it. See [dashboards.md](docs/dashboards.md).
  - **Workload:** how full each person's weeks are, and whether the people with the right skills have room for a new piece of work.
  - **Whiteboard:** a canvas per team, department or company with stickies, shapes, connectors and drawing.
- **Targets:** for a person, a department or the whole business, counted from real sales, calls and tickets. See [people-and-management.md](docs/people-and-management.md#targets).
- **Management:** by position (team, department, everyone): team overview, 1:1s and goals, XP awards, an approvals inbox, announcements, and business set-up for any shape of business, from sole trader to multi-site.
- **Scam protection:** all of it runs in the browser. See [scam-protection.md](docs/scam-protection.md).
  - **Payments:** a supplier's new or changed bank details are held until someone confirms them with the supplier. You can ask for two people, so nobody can do both.
  - **Scam check:** look over a saved email or a pasted message for fake senders, lookalike domains, misleading links and risky files.
  - **Calls:** quick questions and advice when a call feels wrong, with optional listening that only works where speech stays on the computer.
- **Calls:** click-to-dial, call logs, incoming-call pop-ups from any phone system through the webhook relay, and in-browser call recording saved to your own cloud.
  - **Ring back, campaigns and figures:** missed callers with a time to ring them by, lists to ring one after another with a script and UK sales-call checks, and what calls lead to. See [telephony.md](docs/telephony.md).
  - **Before you ring:** what to be careful about, what was promised, what's open and what to ask, on their record and beside the call.
  - **After the call:** suggested changes to the customer's record from what was said, saved one at a time when you agree.
  - **Biscuit Intelligence:** calls written down on your own computer, marked on your own scorecard, with coaching, prompts during the call, deals at risk, a library of best calls and team progress. Private until you share it. See [call-intelligence.md](docs/call-intelligence.md).
- **Backups:** full, verified copies to your own Google Drive or OneDrive, with restore into a fresh browser.
  - **Encryption, if you turn it on:** your passphrase or a printed recovery key opens them, and nothing else does. See [encrypted-backups.md](docs/encrypted-backups.md).
- **Team sync (beta):** colleagues share records through a SharePoint site, a shared network drive or your own WebDAV server, with conflicts shown for a person to settle.
- **Your own storage:** use Biscuit with no Google or Microsoft account at all, backing up to a folder, a NAS or your own server. On a copy you run yourself, that server can also be how people sign in. See [own-storage.md](docs/own-storage.md).

- **Display and accessibility:** light and dark, high contrast, colours for colour blindness, bigger text, more spacing, less movement, reading aloud and dictation, on every page. PDFs are tagged for screen readers. Every change is checked with axe-core in a real browser. See [accessibility.md](docs/accessibility.md).

## Capability register

What has actually been proven, and how. Updated for every release.

**Tested** (automated tests plus checks on the live site or a production build in a real browser):

- Sign-in with Google and Microsoft: personal accounts become MD (sole trader), Microsoft work accounts get their department from their job title, Google Workspace staff pick a role once.
- Invoice to paid: one issuing path, no double counting, VAT shown straight away, ledger and balance sheet balance, supplier VAT taken from the bill.
- Starters and leavers, leave balances, holiday owed on leaving.
- Backup and restore into a wiped browser on **Google and Microsoft**, with totals matching the original.
- Stock lifecycle from purchase order to dispatch, and three-way match.
- Xero and QuickBooks import from their export files.
- Security: cross-site requests refused, Content-Security-Policy enforced, tokens encrypted, and an audit on 27 December 2026 whose findings are fixed (see [Security](#security)).
- HMRC VAT submission against HMRC's **sandbox**.
- Levels, XP, the ticker, training, management tools, quotes and approvals, and the whiteboard: automated tests plus a run in Chrome on a production build (quote to sales order, approvals, 1:1s, goals, awards, training quiz, whiteboard with connectors).
- Your own storage: backups and team sync through your own WebDAV server and through a local or network folder (Chrome and Edge), with every change signed by the device that wrote it. Run against real server software (Apache `mod_dav`, the engine Synology uses, and WsgiDAV) and in real Chrome, including restore into a fresh browser and forged files being refused. See [How it's been tested](#how-its-been-tested).
- Using Biscuit with no Google or Microsoft account.
- Team sync through Google Drive on two real Google accounts (23 December 2026): the live check (write, refuse to overwrite, read back, about 2.4 seconds a write); all 16 shared record types reaching the second person; 15 edits and 15 deletions following within seconds; a clash on one customer settled; a view-only person refused by Google; a removed person stopped, with a clear message. The edits were written into each browser's database rather than typed into the forms.
- Team sync through SharePoint on a live Microsoft 365 Business Basic tenant (24 December 2026): the built-in live check passed all seven steps, with the author recorded by Microsoft and about 0.3 seconds a write, after an admin approved Biscuit for the organisation and granted it one site with `Sites.Selected`.
- The 24 December test list on biscuitcrm.app with real Google and Microsoft accounts and made-up data: signing in on the new address, a part payment in Credit Control, the bank test pack, levels and the ticker, training, quotes and approvals, management tools, the whiteboard, two people working on one stock item and one invoice offline, separate data for each account on a shared computer, and an invoice emailed from Outlook with its PDF. Thirteen faults found were fixed in #79.
- The whole journey with two people through SharePoint (24 December 2026, live site, made-up data): sales takes a lead to a quote for 10 at 15% off; the MD approves the discount; the order reserves 2 and back-orders 8; the MD buys and receives 10 and the back order fills itself; dispatch leaves 2 in stock on both devices; a £1,020 invoice paid in two parts shows as paid to sales; all three bank lines match themselves. The books balance: £850 sales, £400 costs, £170 VAT charged, £80 to reclaim, £540 in the bank, nobody owing. Eight faults found were fixed in #92.
- Team sync through a shared network folder with two people (24 December 2026, two Chrome profiles on one external drive, one signed in and one with no account): customers and edits travel both ways; a clash when both change one record shows both versions and the choice reaches the other person; both see the same device names and keys; a hand-edited change file is refused and set aside without blocking later changes. Four faults found were fixed in #91.
- Two laptops on one network drive (26 December 2026, Windows and Linux over Wi-Fi, live site): customers, IT tickets and customer tickets crossed; both laptops claiming one IT ticket was caught and settled; a private HR request never reached the drive. With the drive's laptop offline, Biscuit kept working, and a customer added meanwhile arrived once it was back. Five faults found were fixed in #106.
- The whole journey with two people through Google Drive, with the accounts shared (26 December 2026, live site, made-up data): one sale from lead to payment and a refund, worked on from both accounts. The same payment recorded twice while offline was caught and counted once, and both ledgers ended with the same 13 entries. Two faults found were fixed in #111.
- A whole business of nine people on Microsoft 365 (26 December 2026, live site, made-up data and VAT number): an MD and eight departments, each in their own browser, took one order from lead to bank through one SharePoint space. Quote and purchase approvals, a back order, a supplier bill, a part-paid invoice, tickets, leave and a clash all reached the right people, with £850 sales, £400 costs and £540 in the bank on both the MD's and Finance's screens. Invoices, a leave decision and a marketing test arrived from the senders' own Outlook. Someone removed from the group stopped syncing within minutes and was told why, and caught up by themselves once added back. Three faults found were fixed in #116 and passed again on the same accounts.
- A team with one Google and one Microsoft account (26 December 2026, live site, made-up data), sharing through a folder on another laptop's network drive: one sale from lead to payment, worked on from both accounts, with a discount approved, a back order filled, an IT ticket, leave and a clash on one phone number. Every customer, order, invoice, stock level and ledger entry matched at the end, and a private HR request never reached the drive.
- A network drive that really goes (26 December 2026, live site): with the other laptop's Wi-Fi off, each window said so within 16 seconds of its next sync, which runs every minute. A customer added meanwhile was saved at once, and arrived once, by itself, within 22 seconds of the drive coming back.
- Email and calendar on Google (26 December 2026, live site): a purchase order and a credit note sent from Gmail with their PDFs, a leave decision emailed, and three days of leave put in Google Calendar.
- Mixed-price orders and refunds (26 December 2026, live site): a quote and its invoice matched at £5,859.95 before VAT with a 31.5p item in it; a £1,406.39 refund on a paid invoice put the goods back in stock, matched its bank line and left the ledger balanced. Faults fixed in #97.
- Sign in with your own server, on Parrot OS against WsgiDAV (26 December 2026, production build): the server has to accept the password and refuse a request without one, and the password wasn't found in the browser's storage. A passcode protects data opened with only a typed name.
- First use, from the sign-in page to a first invoice, and the sample business (26 December 2026, Chrome, production build).
- The simple view at computer and phone widths, every screen under More, and switching views (26 December 2026, Chrome, production build, sample business; not on a real phone).
- The front page at four screen sizes: readable without scripts, and never shown to someone already signed in (26 December 2026, Chrome, production build).
- The three guides at four screen sizes, and the supply date on an invoice (26 December 2026, Chrome, production build).
- A review by someone other than the developer (24 December 2026) of the VAT rules, exchange gains and losses and the whole ledger, including the two-person journey's figures: all check out.
- Each business's own HMRC application in HMRC's sandbox (24 December 2026): HMRC's permission page named the business's application, a nil return was accepted, and switching back to Biscuit's application asked to connect again.
- Website forms on a relay deployed to a real, free Cloudflare account (27 December 2026, live site, made-up data): a form published from Biscuit, an incomplete email refused with everything else kept, and a corrected enquiry that arrived by itself as a lead, with HTML typed into the name shown as plain text. A form inside another website, spam and taking a form down were checked on Cloudflare's own runtime, run locally. Real visitors are still to come.
- Live chat on the live site and a relay on a real, free Cloudflare account (27 December 2026, made-up data): a visitor's chat reached Biscuit, a reply went back, a reload lost nothing, and it arrived as an enquiry. The button on another website, dropped connections and nobody answering were checked on Cloudflare's own runtime, run locally. Not yet in Firefox or Safari, or with real visitors.
- An outside check (26 December 2026): an independent builder who runs a family firm worked through 20 checks on onboarding, leave, Google sync, refunds and stock. He reported 17 as fine. The other three were features Biscuit doesn't have, listed under "Not yet". These are his own results, not repeated by us.
- Importing staff (with positions and managers), customers, suppliers and quotes from CSV: a 25-person, 40-customer, 15-supplier, 26-quote test pack imported in Chrome with every link intact.

**Built, not yet proven on real accounts or data:**

- Events people can book: automated tests on the relay's real storage code, including 50 people booking the last 5 places at once, plus one person's run in Chrome with the relay in Cloudflare's local test server (28 December 2026). Not yet on a real Cloudflare account, with real email, or by two people through team sync.
- Paid tickets for events: the same, with a stand-in for Stripe that signs its messages the way Stripe does (28 December 2026). Not yet with a real Stripe account, in test mode or live.
- Your own website: automated tests, plus one person's run in Chrome on a production build with the sample business, and the finished site opened on Cloudflare's local test server (27 December 2026). Not yet put on real hosting.
- Update my website: automated tests, plus one person's run in Chrome on a production build with a made-up business (28 December 2026). The website ran on Cloudflare's local test server, with a stand-in for the part of Cloudflare that puts files live. A key that works on one Worker only was tried on a real account the same day. The whole button hasn't been.
- Joining a busy team from summaries: automated tests, including 30 random histories compared with reading every file, plus a run in Chrome on a production build with a simulated Google Drive (28 December 2026): 660 customers from 60 files and 6 summaries. Not yet on a real Google or Microsoft account.
- A faster first team sync that carries on after an interruption: automated tests, plus a run in Chrome on a production build with a simulated Google Drive (27 December 2026): a tab killed after 354 of 600 files, then reopened, fetched only the last 300. Not yet on a real Google or Microsoft account.
- Courses for staff: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026). Not yet by two people through team sync, or by real staff. Nobody legally qualified has checked the GDPR or respect courses, and no health and safety professional has checked the safety one.
- Promo codes and loyalty: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026). Not yet by two people through team sync, or in a real business.
- Pipelines of your own: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026). Not yet by two people through team sync, or in a real business.
- Ordering in the customer portal: automated tests, including two computers confirming the same order offline, plus one person's run of the whole journey in Chrome on a production build, with the portal on Cloudflare's own runtime, run locally (27 December 2026, made-up data). Not yet on a deployed portal, by two people through team sync, or by anyone trying to break it.
- New sales order from a customer's panel, and VAT rates on stock items: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026). Not yet by two people through team sync, or in a real business.
- Competitors and referrals: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026): a competitor listed with its notes, a quote lost to them and counted, and a referral's reward due, given and noted. Not yet by two people through team sync, or in a real business.
- Targets: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026), with the figures checked by hand. Not yet by two people through team sync, or in a real business.
- Prices and bundles: automated tests, including an order's refund adding up to what was paid, plus one person's run in Chrome on a production build with the sample business (27 December 2026): a trade price, a price for ten, a bundle, a quote through to an order. Not yet by two people through team sync, or in a real business.
- Quick actions: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026): notes, an email handed to the mail app, a list, a supplier form, and the extension on a test page. Not yet tried: sending from a real Gmail or Outlook account, the extension in Gmail or Outlook, sharing between two real accounts, and the browser's own AI.
- Hiring: automated tests, including applications sent through the relay's own code, plus one person's run in Chrome on a production build with the sample business (27 December 2026): a vacancy, two people scored, one turned down, one interviewed, offered and hired onto a starter's checklist. Not yet on a relay deployed to Cloudflare, with an email sent from a real mailbox, or with real applicants.
- Warehouse: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026): stock put away and counted, a barcode read through a simulated camera, a delivery with a batch, an order picked with the wrong item refused, and the batch traced to its customer. Not yet with a real camera, scanner or printer, on an iPhone, or by two people through team sync.
- Team forms: automated tests, plus one person's run in Chrome at computer and phone width on a production build with made-up data (27 December 2026): a van check, and a purchase request that needed two people. One person played every part, so the first person's agreement was typed into the data. Not yet by two people through team sync, on a real phone, or in a real business.
- Who can see what: automated tests with four people, one of them attacking, plus one person's run in three separate Chrome browsers sharing through a WebDAV server on one computer, with made-up data (27 December 2026). Not yet through real Google or Microsoft accounts, by two people, or tested by anyone outside the project.
- Your own fields: automated tests, plus one person's run in Chrome on a production build with made-up data (27 December 2026): fields on a customer, a job, stock and a supplier, a sales step, a group, a download and two imports. Website forms and automations filling them in have only been tested automatically. Not yet by two people through team sync, or in a real business.
- Your own fields: automated tests, plus one person's run in Chrome on a production build with made-up data (27 December 2026): fields on a customer, a job, stock and a supplier, a sales step, a group, a download and two imports. On the live site the same day, a date in one started an automation that added its task. Two people have changed them on one customer; keeping both changes was built afterwards, and hasn't been run on real accounts. Website forms filling them in have only been tested automatically. Not yet in a real business.
- The till: automated tests, plus one person's run in Chrome on a production build with made-up data (27 December 2026): a sale by cash and card, a refund across both, putting right how a sale was paid, cash spent from the drawer and closing, with the VAT and accounts checked by hand. Matching a card payout to the bank has only been tested automatically. Not yet with a real scanner, receipt printer or card machine, by two people through team sync, or in a real shop.
- Making: automated tests, plus one person's run in Chrome on a production build with made-up data (27 December 2026): two recipes, one inside the other, what was short for an order, a purchase order drafted, some made and some spoilt, the real cost checked by hand, and a batch followed to what it went into. Repeated on the live site the same day, with every figure as expected. Two people recording the same batch while apart took the parts off twice; that's fixed, and passed on two real accounts. Not yet in a business that makes things.
- Contracts: automated tests, plus one person's run in Chrome on a production build with the sample business (27 December 2026): a supplier's contract flagged before its notice date, and one written, changed, signed by both sides, saved as a PDF and then altered behind Biscuit's back, which it caught. Not yet by two people through team sync, emailed from a real mailbox, or on a real contract.
- Quotes booked as jobs, repeat visits, equipment and delivery checks: automated tests, plus one run of each in Chrome on a production build with the sample business (27 December 2026). Not yet by two people through team sync, or in a real business.
- Jobs and repeat invoices: automated tests, plus one person's job from booking to draft invoice, and two repeat drafts, in Chrome on a production build with the sample business (27 December 2026). Not yet on a real phone, by two people through team sync, or on a real job.
- Webhooks to other apps: automated tests, plus an invoice paid in Chrome on a production build, sent through the relay on Cloudflare's own runtime, run locally, to a stand-in for the other app (27 December 2026). Not yet through a deployed relay, or to the real Zapier or Make.
- Asking about your money: automated tests with about 60 ways of asking, plus a run in Chrome on a production build with the sample business (27 December 2026). On the live site the same day, two of 15 questions were answered wrongly once a payday was waiting to be paid; both are fixed. The browser's AI was a stand-in, so it hasn't been tried with the real one.
- Bills in other currencies: automated tests, plus a euro bill logged and paid in Chrome on a production build with the sample business, then on the live site with the real rate service (27 December 2026). Not yet on a real bill or a real bank statement.
- Books for an accountant, and Stripe payouts: automated tests, plus the whole round trip between two separate browsers, and a payout with its fee, in Chrome on a production build with the sample business (27 December 2026). No accountant has used it yet, and no real Stripe payout has been matched.
- CIS, kinds of cost and reports: automated tests, plus a subcontractor's bill from logging to payment, tax kept by a customer, and both reports in Chrome on a production build with the sample business (27 December 2026). Repeated on the live site the same day at 20% and 30%, with the statement, the totals held back and the balance sheet right. Not yet on a real bill, or checked by an accountant. Returns are sent on HMRC's own service, not from Biscuit.
- Reading receipts, time and budgets: automated tests, plus a run in Chrome on a production build (27 December 2026). The receipts read were drawn to look photographed; real, creased ones are still to try.
- Card links on invoices: automated tests, and paid through a real Stripe sandbox (27 December 2026): £556.80 paid by link and recorded once, the used link then refused, and a new link asking for less after a part payment by hand. Not yet with real money.
- Expenses, assets, cash flow and the accountant's pack: automated tests, plus one person's claim from receipt to repayment, an asset and a trial balance in Chrome on a production build with the sample business (27 December 2026). A claim with a receipt photo also went to a second person in another browser through an own server, was approved, repaid, and showed as repaid to the person who made it; another was sent back with a note. The trial balance and ledger files matched sums worked out separately from the raw entries. Not yet checked by an accountant.
- Lead scores: automated tests, plus a run in Chrome on a production build with the sample business (27 December 2026). The points for warm and cold are a sensible starting guess, not worked out from real sales.
- Sales forecast: automated tests, plus a run in Chrome on a production build with the sample business and a made-up year of quotes (27 December 2026). It hasn't been compared with how a real business's months turned out.
- Customer groups: automated tests, plus a run in Chrome on a production build with the sample business (27 December 2026): a group made, listed, downloaded, chosen for a campaign and deleted. Not yet a campaign sent to one.
- Counting page openings and campaign links: automated tests, plus a run in Chrome on a production build with the relay on Cloudflare's own runtime, run locally (27 December 2026): openings from four places, an enquiry through a campaign's link and a booking all counted to the right place, with no cookies on the visitor. On a relay deployed to a real Cloudflare account (27 December 2026, live site, made-up data), four openings, an enquiry and a booking were each counted to the right link. Not yet with a real campaign email or advert.
- Two people for supplier bank details: automated tests, plus two people in two Chrome windows sharing a test server on a production build (27 December 2026): one entered, the other confirmed once their computer had been put down to them, and only then could a payment file be made. The same day it passed between two real Google accounts sharing a Drive folder (live site, made-up data): the one who typed the details couldn't confirm them, the other could, and a changed account number went back on hold. Not yet on SharePoint.
- Reading customers' emails from Outlook: automated tests, plus one person's run in Chrome on a production build with a stand-in for Microsoft (28 December 2026). Not yet on a real mailbox, or with an admin's approval.
- WhatsApp and Messenger chats: automated tests, plus one person's run in Chrome on a production build (28 December 2026). WhatsApp and Facebook themselves weren't opened. Not yet with a chat copied out of the real app.
- Surveys: automated tests, plus the whole journey in Chrome on a production build with the relay on Cloudflare's own runtime, run locally (27 December 2026): put live, asked, answered on a phone-sized page, refused a second time, collected, and a ticket opened. On a relay deployed to a real Cloudflare account (27 December 2026, live site, made-up data), a survey was put live, a low score came back flagged and a second answer was ignored; the email was stopped before it was sent. Not yet sent from a real mailbox, or with real customers.
- Customer portal: automated tests that attack every address, plus the whole journey in Chrome on a production build with the portal on Cloudflare's own runtime, run locally (27 December 2026, made-up data): connected, previewed, a link used on a phone-sized page, a payment that showed by itself, a changed email that signed the customer out, a yes to a quote confirmed by a person, a message that became a ticket, and a request for a new link. Not yet on a portal deployed to Cloudflare, with a real mailbox, with two people through team sync, or tested by anyone outside the project.
- Help articles: automated tests, plus a run in Chrome on a production build with the relay on Cloudflare's own runtime, run locally (27 December 2026): two published, found by search on a phone-sized page, one marked as helpful, and one suggested on a ticket. The same on a relay deployed to a real Cloudflare account (27 December 2026, live site, made-up data), apart from the ticket. Not yet read by real customers.
- Meeting booking: automated tests, plus the whole journey in Chrome on a production build with the relay on Cloudflare's own runtime, run locally (27 December 2026): bank holidays and a day off left out, a time booked on a phone-sized page and gone for everyone else, the lead in Biscuit, and a cancellation freeing it. With a real Outlook calendar and a relay deployed to a real Cloudflare account (27 December 2026, live site, made-up data), a booking was added to the calendar and taken out when it was cancelled, going by Microsoft's replies. Google Calendar is tested against a stand-in only, and leaving out times you're busy hasn't been tried with a real calendar that has something in it.
- Customer inbox: automated tests, plus a run in Chrome on a production build with the sample business (27 December 2026), replying through the mail app. Not yet a reply sent from a real mailbox, or two people through real team sync.
- Company details: automated tests, plus a run in Chrome on a production build with the sample business and made-up answers from Companies House (27 December 2026). Not yet run against the real register.
- Statements from a folder: automated tests, plus a run in Chrome on a production build with the sample business, with a folder inside the browser standing in for one on the computer (27 December 2026). Not yet with a real folder or a real bank's file.
- Payroll records: automated tests, plus a run in Chrome on a production build with the sample business (27 December 2026). Not yet checked by an accountant, or used with a real payroll.
- Income Tax totals: automated tests, plus a run in Chrome on a production build with the sample business, with the Excel file opened in two other programs (27 December 2026). Not yet checked by an accountant, or brought into software that sends it to HMRC.
- Automations: automated tests with a stand-in mailbox, plus a run in Chrome on a production build with the sample business (27 December 2026), including one started for a group that stopped for the person who got in touch. On the live site the same day, one automated email waited for approval, then went through a real Outlook mailbox and arrived once. Not yet through Gmail, or to a real customer.
- Estimates and departments: automated tests, plus a run in Chrome on a production build with the sample business (27 December 2026). Not yet used by a real business.
- What needs your attention, repeating work and manager-only choices: automated tests, plus a run in Chrome on a production build with the sample business (27 December 2026). Not yet used by a real business.
- Skills in Workload: automated tests, including the sharing-out sums checked against a full search, plus a run in Chrome on a production build with the sample business (27 December 2026). Two people have used them on Microsoft 365 (below). Not yet by a real business.
- Board automations and All projects: automated tests, plus a run in Chrome on a production build with the sample business (27 December 2026). Two people have used the automations on Microsoft 365 (below). Not yet used by a real business.
- Board apps: automated tests that every app's links and charts work, plus a run in Chrome on a production build with the sample business (27 December 2026). Not yet used by a real business.
- Board comments and roadmap: automated tests, including two computers through a simulated cloud, plus a run in Chrome on a production build with the sample business (27 December 2026). Two people have used the comments and mentions on Microsoft 365 (below).
- Ticket targets: automated tests, including weekends, bank holidays and the clocks changing, plus one person's run in Chrome on a production build with the sample business (27 December 2026). Two people have used them on Microsoft 365, with the manager told on another computer (below).
- Two people on Microsoft 365, sharing through SharePoint (27 December 2026, live site, two Chrome windows, made-up data): an urgent ticket warned the person who had it, then told their manager too once it was late; a board, mentions both ways, and both changing one budget while offline, with the choice reaching both; an automation that told a colleague once; an approval only the manager could give; the rota, with drafts kept private; both booking the last digger while offline, and both told it was one short; time, skills, a document and a handbook page shared; and an appraisal that stayed private, then was handed over in a locked file. Afterwards none of the 59 files in the shared folder held the private board, document or appraisal. Three small faults were found and fixed.
- Dashboards: automated tests that money tiles match their own screens, plus a run in Chrome at desktop and phone sizes on a production build with the sample business (27 December 2026). Not yet with a real business's figures.
- Messages: automated tests, including forged keys, borrowed names and people taken out of a channel, plus three people in separate Chrome browsers on a production build, sharing through a simulated Google Drive, with real calls between them using Chrome's test camera and microphone, and the relay's own code running locally (27 December 2026). Channels with a customer and a supplier were checked the same way with the portal's own code running locally: files both ways, each seeing only their own records, and closing one. Two people used messages, private channels, files and shared documents on Microsoft 365 the same day (live site): messages took 4 to 6 seconds, nothing private could be read in the shared folder, and someone taken out of a channel got nothing more. Not yet through a deployed relay or portal, a call relay or two different networks, in Safari or Firefox, or reviewed by an independent security expert.
- Boards and workload: automated tests, including two computers sharing a board through a simulated cloud, plus one person's run in Chrome on a production build with the sample business and two made-up colleagues (27 December 2026). Two people have used them on Microsoft 365 (below). Not yet on a real phone.
- The business set-up reaching colleagues: two people passed on a production build through one test server (26 December 2026), not yet on Google or SharePoint.
- Google Workspace business accounts, and a mixed Google and Microsoft team sharing through anything but a network drive.
- Card payments: run against a real Stripe sandbox (27 December 2026): one paid, one declined and still owed, one approved through the bank check and charged once. A payment cut off just after the card was charged was found again and recorded once. Not yet with real money, or over the phone.
- Bank statement layouts for specific banks: written from the banks' published formats, and tested on made-up files only.
- Own storage on physical NAS hardware (Synology, QNAP) and on Nextcloud, for storage and for signing in, and servers at their own web address. The same server software has passed, as has TrueNAS in a virtual machine (storage only, not in a browser), and an opt-in test lets you check your own box: see [own-storage.md](docs/own-storage.md#what-it-has-been-tested-against).
- Incoming-call pop-ups: simulated calls went through the relay on Cloudflare's own runtime, run locally, into a production build in Chrome (27 December 2026). Not yet through a relay deployed to Cloudflare, or from a real phone system.
- Call recording on a real call.
- Ring back, calling campaigns and call figures: automated tests, plus the whole journey in Chrome on a production build with the sample business and made-up incoming calls (27 December 2026). Not yet with a real phone system, or two people sharing a campaign.
- Biscuit Intelligence: automated tests, including sharing and un-sharing between two devices, plus the whole journey in Chromium on a production build with the sample business (27 December 2026): a call written down and marked, prompts shown, a recording made with each person on their own side and read back, and a transcript brought in. On the live site the same day, Chrome on Linux wrote down a made-up call between two computer voices nearly word for word, each side under the right name. Not yet with real people and a microphone, in Edge, or with the browser's own AI.
- Scam protection: automated tests, including hostile emails, plus a run in Chromium on a production build with the sample business (27 December 2026). Eight made-up scam emails all got strong warnings and eight ordinary ones didn’t, and a payment file was read back correctly by a separate Standard 18 check. 18 real emails from different senders got no strong warnings, and three got a mild one. Not yet tried on real scam emails, or with a payment file uploaded to a bank. **Listening on calls is experimental:** in Chrome 159 on Windows, a computer-voiced scam call set off four warnings and an ordinary one none. The sound was fed straight in, so a real call, a microphone and Edge are still to try. In Chrome on Linux it gave no words that afternoon; speech recognition itself worked there once its download had finished, but listening hasn't been tried again.
- Encrypted backups: automated tests, including tampering and opening one without Biscuit, plus the whole journey in Chromium on a production build (27 December 2026): turned on, backed up to a folder, browser wiped, and everything restored with only the recovery key. The same journey passed on an Apache WebDAV server, and on real Google Drive and OneDrive accounts (live site, made-up data): nothing readable in the stored file, the wrong passphrase refused, every record back in an emptied browser with only the recovery key, and no new customers copied to the Google Sheet. Not yet restored on a second computer.

**Not yet:**

- A full month of real use by a real business. The first pilot started on 26 December 2026 and runs for a week to begin with.
- Filing real VAT returns: each business registers its own in-house HMRC application and adds it in Biscuit ([docs/hmrc-own-credentials.md](docs/hmrc-own-credentials.md)). Built and tested against simulated HMRC responses; not yet tried with a real business's application. Biscuit's own production approval isn't being pursued for now ([docs/hmrc-production.md](docs/hmrc-production.md)).
- Proving the shared ledger (milestone 3, built) with a real VAT-registered business.
- Welcome emails to new customers, changes coming back from Google Calendar (Biscuit only sends to it), recurring calendar events, and sending refunds to Stripe (they're recorded in Biscuit's books only).
- Details only some people can see ([design](docs/field-permissions.md)), which is being built.
- Sending Income Tax updates or CIS returns to HMRC. Biscuit works out the figures; you send them with other software or on HMRC's site.
- Gift Aid submission to HMRC, Open Banking feeds, staff import from Google and Microsoft directories, S3-compatible storage (MinIO), Sign in with Apple.

## How it's been tested

Biscuit is checked in layers, from code-level tests up to real accounts and real servers.

| Layer | What it covers | Status |
| :--- | :--- | :--- |
| Automated tests | Finance maths and the ledger, VAT, refunds, bank parsing and matching, stock, tickets, leave, imports, sync conflicts and permissions, a shared ledger on three devices, the team’s VAT number and bank details, what must stay private, backups, sign-in, security rules, signing and forgery | Run on every pull request, with a type check, build, CodeQL and `npm audit` |
| Real browser, production build | Scripted runs of the real app in Chrome: sign-in, the main journeys, printing, and no Content-Security-Policy or console errors | Run for each feature before merge |
| Live site, real accounts | Sign-in, staying signed in and sign-out on Google and Microsoft; encrypted sign-in surviving the security update; an invoice raised, backed up, wiped and restored with everything matching; an empty browser offered a restore with good backups untouched | Done on two Google and two Outlook accounts, 23 December 2026, with made-up data |
| HMRC | VAT periods, 9-box returns, liabilities and payments with fraud prevention headers | HMRC's sandbox only; no real return filed yet |
| Security | Pen test of the live site, then an audit of the whole code on 27 December 2026, each followed by fixes | The audit found 1 high, 4 medium and 6 low, all fixed. Tested on simulated accounts; what's still open is in the [threat model](docs/threat-model.md) |
| Bank statements | A test pack of one statement in 10 UK bank layouts, plus matching invoices, checked against the expected matches | Made-up data; real statements still to try |
| Your own storage | Apache `mod_dav` and WsgiDAV: password required, no overwrites, live check, backup and restore of 502 records, two devices syncing, forged files set aside. Real Chrome behind an HTTPS same-address proxy, and the folder option in real Chrome, including the device key surviving a restart. TrueNAS in a virtual machine, from another computer: the same checks as the first two | Real server software, not yet NAS hardware |
| Team sync on real accounts | Live check, all 16 record types, edits, deletions, a clash, view-only and removed access between two Google accounts; a whole sale from lead to bank between two people through SharePoint; two people on one network folder, with a clash and a forged file; two laptops on one network drive, including losing the connection; a whole sale and refund between two people through Google; a business of nine through SharePoint | Passed on Google, SharePoint and a network drive, and between a Google and a Microsoft account on a network drive |
| Outside business | 20 checks by a builder with a family firm, on onboarding, leave, Google sync, refunds and stock | 17 reported fine, 3 not in Biscuit; now piloting it for a week |

Real-world testing found and fixed real bugs: a second person on the same browser seeing the first person's customers (#75); two people's stock movements or payments on one invoice losing a change (#70); someone removed from a shared folder still seeing "Last synced" (#65); a card payment route that needed no sign-in (#64); team sync failing at its first step in real browsers (#60); an empty browser able to overwrite good backups (#59); sales counted twice (#55); project tasks never being saved, and everyone named "Managing Director" (#71); the same-address storage proxy being refused; print windows blocked by the security policy; supplier emails carrying made-up company details, orders from supplier quotes skipping approval, imported customers hidden by an unknown pipeline stage, bank money in shown as £0, and the task board never appearing (#79); backups landing in the shared team folder where colleagues could open them, and a colleague being offered them to restore (#91); moving to a new shared space sending nothing, orders that couldn't become invoices, two people giving out the same quote or order number, orders from quotes ignoring credit holds, and some purchase orders queuing the bill twice (#92); paid orders offered for billing again (#95); discounts rounded per item, and refunds that would have reclaimed VAT twice (#97); colleagues on one server folder being offered each other's backups (#96); wages shared with the whole team (#102); customer tickets lost on reload (#103); changes written to an empty folder when a network drive had gone, and counted as sent (#106); VAT added to invoices from businesses with no VAT number (#107); a colleague without the VAT number leaving VAT off (#111); refunds of more than the customer had paid (#113); and business details that stayed on one computer, so a colleague in Finance couldn't send an invoice (#116).

To repeat the own-storage test on your own NAS:

```bash
REAL_DAV_URL=https://your-nas:5006/biscuit/ REAL_DAV_USER=biscuit REAL_DAV_PASS=app-password npx vitest run tests/realServer.test.ts
```

## Where your data lives

| Data | Location |
| :--- | :--- |
| Your business records | This browser (IndexedDB), with verified backups to your own Google Drive, OneDrive, folder or server |
| The sample business | This browser only, in a database of its own. It can't be backed up or shared, and it's deleted when you leave |
| Shared records, when team sync is on | Also a SharePoint site, a shared folder or your own server, readable by whoever has access to it |
| Call recordings and documents | Your Google Drive or OneDrive |
| What was said on calls | This browser, for 90 days unless you change it, and your backups. In the team's shared space only if you share that call |
| Sign-in tokens for Google, Microsoft and HMRC | Encrypted, in HttpOnly cookies the page can't read |
| Anything on Biscuit's servers | Nothing stored. Requests to HMRC, Companies House and exchange rates pass through, in London |

- Clearing your browser deletes anything not in a backup, a synced space or an export. An empty browser never overwrites a good backup; a new browser offers to restore first.
- Roles inside Biscuit shape the screens; access to shared data is decided by Google Drive or SharePoint sharing, or the folder's or server's permissions, which Biscuit can't override. Everyone who can open a space can read everything in it, except private channels and [locked details](docs/field-permissions.md).
- Each account signed in on a browser gets its own workspace, checked before anything loads. "Remove my data from this computer" deletes it after a checked backup.
- You can run [more than one company](docs/several-companies.md) in one browser. Each has its own database, settings and backups.
- Read the [privacy notice](https://biscuitcrm.app/privacy) and [terms](https://biscuitcrm.app/terms).

### Known limits

- Sharing the ledger and bank lines is off until Finance or the MD switches it on (Tools → Team sync → Share the accounts). Until then each device only has what was recorded on it, so do VAT returns on one device. Once on, everyone who can open the space can read the accounts. It has passed simulated tests with three devices and, on 26 December 2026, a sale and refund between two real Google accounts, and a sale with VAT across nine real Microsoft accounts using a made-up VAT number.
- Team sync shares staff, quotes, approvals, IT and customer tickets, training, 1:1s, goals, whiteboards, XP, tasks and call logs, with links between them kept right on every device. The whole journey has passed with nine people through SharePoint and two through Google, and with a Google and a Microsoft account sharing one network drive. Leave requests share only the name, department, dates, approver and decision, so an approver can't see the type, the notes or the balance left. The business name, address, VAT and bank details that go on invoices are shared, and so is the business set-up (approval limits, who can approve leave, quote settings). Wages and HR requests stay on their own device.
- Wages were shared with the team before 26 December 2026. They're taken back at the next sync, but the old files stay in the shared folder. If you had real wages in Biscuit, move to a new space and delete the old folder.
- Backups and team sync use different folders: Biscuit won't put backups in a shared team folder, or anywhere inside it. If yours were there, automatic backups have stopped, so choose another folder and delete the old ones by hand.
- Without a VAT number saved in Finance → Invoices → Invoice settings, new invoices and quotes start with no VAT. If you're registered, check it's there: with team sync on, everyone in the space gets the one Finance or the MD saved, and the business name, address and bank details with it.
- Before #111, invoices with no VAT were recorded under Other Income instead of Sales. Totals are right, but those entries aren't moved.
- A company outside the UK gets no tax worked out until it types in [its own rates](docs/tax-rates.md), which no accountant abroad has checked, and no tax returns or payroll. Online subscriptions only work in pounds. Card payments and paid tickets in other currencies haven't been tried with a real Stripe account. See [countries.md](docs/countries.md) and [home-currency.md](docs/home-currency.md).
- With more than one company, only the open one syncs, backs up and sends, and HMRC and Stripe need connecting again after each switch. It has passed in Chrome with made-up data only: two companies on real Google and Microsoft accounts haven't been tried.
- Separate workspaces aren't encryption: someone with the same computer login and technical knowledge could still read browser storage.
- Using Biscuit with only a typed name proves nothing about who you are. Set the passcode on the setup checklist (Biscuit asks again once you have records), or anyone who types the same name in that browser opens its data. Forgotten passcodes can't be reset.
- Figures recorded before #55 aren't corrected: a sale counted twice then is still in the ledger twice.
- Someone other than the developer reviewed the VAT rules, exchange gains and losses and the ledger on 24 December 2026, using the two-person SharePoint test's figures. Have your own accountant check your first real return.

### Integrations

| Service | What it does | Needs |
| :--- | :--- | :--- |
| Google Workspace or Gmail | Sign-in, Drive backups, Calendar, sending email. Team sync only on a copy you run yourself ([why](docs/sync-and-access.md#1-google-drivefile-cant-do-team-sync)) | Google OAuth client |
| Microsoft 365 or Outlook | Sign-in, OneDrive backups in Biscuit's own app folder, Outlook calendar, sending email, team sync through SharePoint | Entra ID app |
| HMRC (MTD VAT) | VAT periods, returns, liabilities and payments, with fraud prevention headers | Biscuit's Developer Hub app for the sandbox; to file real returns, each business adds its own in-house HMRC application in Finance → Tax & HMRC. See [docs/hmrc-own-credentials.md](docs/hmrc-own-credentials.md) |
| Companies House | Company search and details | `COMPANIES_HOUSE_API_KEY` |
| OpenStreetMap | Finding local businesses | Nothing. `OVERPASS_URL` changes the map server |
| Stripe | Card payments into each business's own Stripe account | Nothing on the server: the business connects a limited key in Finance. See [docs/card-payments.md](docs/card-payments.md) |
| Tesseract | Reads photos of receipts, on the person's own computer | Nothing |
| Your own website | Its pages, updated with one button | [workers/website](workers/website) on your own Cloudflare account |
| Your website | Enquiry forms, pages, bookings, surveys and live chat | [workers/webhook-relay](workers/webhook-relay) on your own Cloudflare account |
| Your own code, Zapier or Make | Look up customers, quotes, invoices and stock, and add customers, notes and tasks. See [api.md](docs/api.md) | [workers/webhook-relay](workers/webhook-relay) on your own Cloudflare account |
| Zapier, Make or your own code | A signed message when something happens, such as an invoice being paid. See [webhooks.md](docs/webhooks.md) | [workers/webhook-relay](workers/webhook-relay) on your own Cloudflare account |
| Your customers' own pages | Their quotes, invoices and visits (experimental) | [workers/customer-portal](workers/customer-portal) on your own Cloudflare account |
| Your phone system | Incoming-call pop-ups | [workers/webhook-relay](workers/webhook-relay) on your own Cloudflare account |

All setup values are listed in [`.env.example`](.env.example).

### Moving from the old address

Biscuit now lives at **https://biscuitcrm.app**, and the old `biscuit-crm-six.vercel.app` address redirects there. Records are kept in the browser for each web address, so anything entered at the old address doesn't come across by itself: if it was backed up to Google Drive or OneDrive, sign in at biscuitcrm.app with the same account and choose **Backups → Restore latest** (offered as soon as you sign in). If you had records at the old address with no backup, [open an issue](https://github.com/b1scu1td3stroy3r/Biscuit-CRM/issues) and the redirect can be paused so you can back them up.

## Getting help

In Biscuit, **IT Helpdesk** (and **Management → Help and support** for the MD) has a Help and support card:

- **Report a problem** or **Suggest an improvement** opens a GitHub issue with Biscuit's version, your browser and the screen filled in. GitHub issues are public, so please leave out customer, staff and business data. You'll need a free GitHub account.
- **Report a security problem** goes to GitHub's [private vulnerability reporting](https://github.com/b1scu1td3stroy3r/Biscuit-CRM/security/advisories/new): only the maintainer sees it.

## Security

- Every state-changing request to Biscuit's server must come from Biscuit's own pages; a strict Content-Security-Policy means only Biscuit's own scripts run.
- Sign-in uses PKCE and state for Google, Microsoft and HMRC; long-lived tokens are encrypted and never readable by page script. A password for your own server is held in memory only, never saved.
- Every pull request runs the tests, a type check, a build, CodeQL and `npm audit`; Dependabot keeps dependencies current.

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). The design and open gaps are in [docs/threat-model.md](docs/threat-model.md).

## Docs

[Architecture](docs/architecture.md) · [Accessibility](docs/accessibility.md) · [What's stored where](docs/inventory.md) · [Team sync and access](docs/sync-and-access.md) · [More than one company](docs/several-companies.md) · [Which country a company is in](docs/countries.md) · [Your own tax rates](docs/tax-rates.md) · [Books in another currency](docs/home-currency.md) · [Several companies' figures together](docs/head-office.md) · [Groups and bigger companies (design)](docs/groups-and-bigger-companies.md) · [Folders (plan)](docs/folders-plan.md) · [Invoicing](docs/invoicing.md) · [Bank matching](docs/bank-matching.md) · [HMRC VAT](docs/hmrc-vat.md) · [Marketing](docs/marketing.md) · [Ordering in the portal](docs/online-ordering.md) · [Signing contracts in the portal](docs/contract-signing.md) · [Card payments](docs/card-payments.md) · [Leave](docs/hr-leave.md) · [Starters and leavers](docs/starters-leavers.md) · [Stock](docs/stock.md) · [Moving from Xero or QuickBooks](docs/moving-from-xero-quickbooks.md) · [Telephony](docs/telephony.md) · [Migration](docs/migration.md) · [Your own storage](docs/own-storage.md) · [People, management and quotes](docs/people-and-management.md)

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
