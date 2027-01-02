# Changelog

## Unreleased

**Found on real SharePoint and Cloudflare** (2 January 2027)
- **Books in a folder of their own, on SharePoint:** it always warned that anyone in the organisation could open the folder, even when they couldn't, and nothing made the warning go. It now only warns about links that let somebody in. The steps to follow in SharePoint match Microsoft's new screen.
- **Courses for customers:** someone let in until 2 January was told 3 January on their own page. Both now say 2 January. Deploy your members' area again to get this.
- **Automatic replies in live chat** offer an article when a short question matches its words but not its title, such as "what's the deposit". It used to pass those straight to a person. Deploy your relay again to get this.
- **Team sync on SharePoint:** if someone was taken off the site and then given just the team's folder, without reloading, colleagues' changes could take up to 10 minutes to reach them.
- Team sync no longer lists Gift Aid claims for a company outside the UK.

**Backups button** (2 January 2027)
- **It could look green with nothing backed up.** It's now amber and says **Backups: not yet** until a backup's been made and checked. Found on a phone with no connection.
- After a week without a new one, it goes amber again and says **Backups: out of date**.
- Backups, screen lock and working offline say "this device" instead of "this computer", now that Biscuit CRM can be installed on a phone.

**Warehouse and invoices** (2 January 2027)
- **Scanning something new:** you can add it as a new item there and then, with the barcode filled in. With no stock yet, there was nothing to choose and no way on. ([guide](docs/warehouse.md#scanning))
- **Issue** asks for your business name first, as **Send** always has. An invoice could go out from "Your business".
- **Warehouse:** you can count an item that has none in stock, or that isn't on a shelf yet. Before, there was no way to say how many there were.
- **Customers:** somebody you've invoiced no longer says "Not bought yet".
- **Your business name and address come first.** Biscuit CRM asks for them before your first quote or invoice, then carries on where you were. To try things out without them, use the sample business.
- Invoices and quotes made in the sample business say SAMPLE, so they can't pass for real ones.
- Printed quotes now say who they're from. They didn't before.
- **Business set-up** in the More menu opens the set-up. It used to open Team overview.

**Customer portal** (1 January 2027)
- It's been run and attacked on a real Cloudflare account, with ordering and signing. Nothing got through, and nothing needed fixing. It stays experimental until somebody outside the project has tried. ([what was checked](README.md#capability-register))

**Update my website** (1 January 2027)
- It has now been run on a real Cloudflare account.
- If Cloudflare doesn't answer, it sends the files once more, then stops and says so. It used to wait for ever.
- It notices a colleague's update when you come back to the screen, not only when you open it.
- If its own update went live but the answer was lost, it no longer says somebody else may have done it.

**What applies in your country, and no more** (1 January 2027)
- A company outside the UK no longer sees HMRC, Companies House, CIS, Gift Aid, Bacs, UK employment law or the UK-law training courses. ([guide](docs/countries.md#what-youre-shown))
- **Mileage was wrong outside the UK.** Journeys were priced at HMRC's pence as if they were your own cents. Mileage is now only for UK companies. If you claimed any elsewhere, check them.
- **Sales territories work outside the UK.** WA in Australia was read as Warrington, and Canadian postcodes never matched. Use states, towns or postcodes, such as 6000-6199.
- After a scam call, it says who to tell in Canada, Australia and New Zealand, and which do-not-call list to check before a sales call.
- A company outside the UK can publish a website without a British company number, and claim a receipt with more than 20% tax on it.
- Nothing has changed for a company in the UK.

**Fixes** (1 January 2027)
- If bank money was recorded as a sale and it matches an invoice still shown as unpaid, Biscuit CRM asks whether it's the same money, and puts it right if you say so. ([guide](docs/invoicing.md#things-that-arent-in-the-books))
- Team sync says when a change file in the shared folder can't be trusted. It was always left out, but nobody was told.
- The API says it's busy when it is, instead of that Biscuit CRM hasn't been open for a while.
- After a refresh during a call, hanging up says the call was logged. **Back to the call** works while the page is still loading.

**Orders cancelled while they're being picked** (1 January 2027)
- A picking round now says to put back everything already on the trolley for an order that's been cancelled. It only mentioned the line being picked at the time.
- Cancelling an order lists what's already been picked.

**Setting up your own relay, portal, members' area or website** (1 January 2027)
- Cloudflare's tool needs Node.js 22 or later. The guides say so, and each `set-keys.sh` checks before it makes anything.
- If Cloudflare refuses a key, you're told its reason, not only asked if you're signed in.

**VAT returns: send them with other software, then pay** (1 January 2027)
- **Biscuit CRM no longer offers to send VAT returns to HMRC.** HMRC has to approve software first, and wants a registered business behind it. It never sent a real one. It still works out the nine boxes, and no figures have changed.
- **Download for bridging software** makes a spreadsheet of them, in the same cells every quarter. ([guide](docs/hmrc-vat.md#sending-and-paying-it))
- It shows what to pay, when it's usually due and the reference to use, with a link to pay on GOV.UK.
- If you run your own copy with your own HMRC application, set `HMRC_FILING=on` to keep sending returns from it.

**After a scam call** (31 December 2026)
- Once you've hung up, it helps you report it: what to do first, who to tell, and a report to copy or download. You send it yourself: Report Fraud has no published way for software to do it.
- If the number belongs to one of your customers, it says to ring them instead of reporting their number, which may have been faked.
- The call is logged as a scam call, not as having spoken to the customer, so it doesn't count in your figures.
- The two ways to listen now look the same and say what they're for: on a phone, on speaker, or on this computer, like Teams.

**Doing things during a call** (31 December 2026)
- **Take a payment** shows only what the customer on the phone owes, so the wrong one isn't charged. **Show everyone** brings back the rest.
- Refreshing the page no longer loses the call you're on, or its notes.
- The call screen has buttons to open the customer's record, start a quote or an invoice, and take a payment. The call, its timer and your notes are kept while you do. They used to be lost if you left the screen.
- Starting a call brings its panel into view.

**Calls that feel wrong** (31 December 2026)
- It says who's on the phone, or asks for the number and looks it up in your customers.
- On a call, "don't tell anyone" no longer hides a request for a code.
- Being asked to pay with gift cards is a warning.
- "Hang up on your phone now" says where to do it, with a button for once you have. That logs the call as one that felt wrong, and no longer sets a task to send the caller a quote.
- It doesn't say it's listening until the microphone has been allowed.

**PayPal, quicker team sync, and Biscuit CRM on your phone** (31 December 2026)
- Customers can pay an invoice with PayPal, into your own PayPal business account. Biscuit CRM records the payment, and PayPal's fee when the money reaches your bank. Experimental: it has worked in PayPal's sandbox, but not with real money yet. ([guide](docs/paypal.md))
- Invoices → **Ways to pay** connects Stripe and PayPal. In the simple view, there was nowhere to do it.
- Team sync sends most edits within about ten seconds, instead of up to a minute. It also syncs as soon as your connection's back, or you come back to the window. A button at the top says when you last shared.
- You can put Biscuit CRM on your phone's home screen, or install it on a computer, from the browser. ([guide](docs/install.md))
- On a phone, Invoices only shows the overdue boxes that have something in them, and suggested questions are one row you can swipe.
- One damaged invoice no longer stops all of them being shown.
- The front page and About page link to the README.
- If a card or PayPal link can't be switched off, Biscuit CRM tells you, and still records payments for your other invoices. It used to stop there.
- Biscuit CRM asks its server for less: it looks for a new version every two hours while it's open, not every half hour, and only asks about Stripe if you've connected it.

**Fixes from a scan** (31 December 2026)
- Checking for ticket or course payments carries on if Stripe can't answer for one page. It used to stop there, so payments on the others weren't recorded.
- Companies House finds a company from its number however you type it, such as sc 97664.
- Dates on orders, quotes, bank lines and 1:1s are written out, not shown as 2026-12-31.
- Code nothing used has been taken out.

**VAT for earlier years** (31 December 2026)
- The VAT screen lets you choose any calendar quarter, back to your oldest entry. It only had this year's, so from 1 January you couldn't see or download October to December. No figures have changed.
- History from HMRC says “None in these dates” when there are no bills or payments. It showed an error, and hid your returns too.

**Opens with no connection** (30 December 2026)
- Biscuit CRM keeps a copy of itself on your computer, so it opens when the internet or the site is down. Emails, team sync and online backups wait until you're back. ([guide](docs/offline.md))
- It needs opening once with a connection first. You can turn it off under Backups.

**Company goals, how work flows, and booking rooms and kit** (30 December 2026)
- Employee Hub → **My goals**: goals for the company and each team, with people's own under the ones they help with. ([guide](docs/goals.md))
- Employee Hub → **How work flows**: write the steps and who does them, and Biscuit CRM draws it, with how long it takes. ([guide](docs/how-work-flows.md))
- Employee Hub → **Rooms and kit**: see what's free and book it, once or every week. ([guide](docs/rooms-and-kit.md))
**Two people working on the same thing** (30 December 2026)
- An order that's been sent stays sent, even if somebody else was still picking it when they last shared. It could go back to Picked, be sent again, and take the stock twice.
- Project costs are only shared if your team shares its accounts. They went to everyone in the team, with what an hour of work costs you. Once each computer has reloaded, what it sent is taken back.
- If two people check the same return and you choose between their answers, the stock count now follows.
- Set-ups to reuse points out customers' company names in your writing, not only people's names.
- Half a penny in project costs is rounded up.
- **Everyone needs to reload Biscuit CRM** for the first two.

**Quizzes, calculators, partners, points and levels** (30 December 2026)
- Marketing → Website forms: **New quiz** gives people a result, and **New calculator** gives them an estimate. Both bring in leads. **Deploy your relay again** to use them. ([guide](docs/marketing.md#quizzes-and-calculators))
- Marketing → **Partners**: people you pay a share of what the customers they send go on to pay. Each has a link of their own, and a director agrees each month. ([guide](docs/marketing.md#partners))
- **Loyalty:** points to spend instead of a code, and levels such as Silver and Gold. ([guide](docs/loyalty.md#points))
- Website forms can ask for a number.

**Choose who can change prices and credit limits** (30 December 2026, experimental)
- Under Management, Who can see what, you can let only one of your groups change selling prices, shop prices, credit limits, credit terms or any of your own fields. Everyone else still sees them. ([guide](docs/field-permissions.md#choosing-who-can-change-something))
- If anyone else changes one, it's put back on every computer, they're told, and the rest of what they changed is kept.
- A price someone else puts on something new stays, marked "Not agreed yet", until one of the group agrees it.
- It protects your team's records. It can't stop someone changing their own copy, or typing a different price on a quote.
- Team sync does less work when nothing's changed. With 5,000 stock items, that took about 40% less time in a test.

**Private forms anyone can send** (30 December 2026, experimental)
- A form in a private app can be opened to people outside its group, for something like "Report a concern". They can send it, but can't read anything. ([guide](docs/private-apps.md#forms-from-people-outside))
- It's locked before it leaves their computer, and not even that computer can open it again.
- Before they write anything, it says who'll read it, that it isn't anonymous, and what somebody looking in the shared folder could tell.
- If someone deletes it on the way, it's sent again.

**A private copy of an app you have** (30 December 2026, experimental)
- An app's page has **Private copy**. It makes a new app with the same boards, items, comments, photos and forms, which only a group you choose can read. ([guide](docs/private-apps.md#a-private-copy-of-an-app-you-have))
- It can't take back what colleagues have already had, and says so first.
- The old app stays as it is, and deleting it doesn't touch the copy.
- Fixed: after locking a restored private app for a new group, something agreed could wrongly say it had been changed since.

**Clocking in, swapping shifts, planned jobs, benefits and staff surveys** (30 December 2026)
- Employee Hub → **Clock in**: clock in, out and for breaks. Managers check the week against the rota and download it for payroll. Every change keeps what it said before. ([guide](docs/rota.md#clocking-in))
- **Rota:** ask to swap a shift. The rota changes once a manager agrees.
- **Planned jobs:** what a new job would cost this year and in a full one, before you advertise it. ([guide](docs/planned-jobs-and-benefits.md))
- **Benefits:** what you offer, for everybody to read, and who has what, which only stays on your computer.
- **Staff surveys:** one link for everybody, no names or times kept, and no results until it's closed and 5 people have answered. **Deploy your relay again** to use them. ([guide](docs/staff-surveys.md))

**Which adverts pay off** (30 December 2026, experimental)
- Add what you spent from a Google Ads or Meta file, and see the leads, customers and money each campaign brought in: Marketing → Adverts. ([guide](docs/marketing.md#adverts))
- VAT is left out of both sides, and the same days are never counted twice.

**Set-ups to reuse** (30 December 2026, experimental)
- Save how one company is set up, and start the next from it with its own name and colour: More → Set-ups to reuse. ([guide](docs/set-ups.md))
- Customers, money, staff, prices and web addresses never go in the file. You see what's in it before you save it.
- Nothing's published or sent when you use one, and automations arrive switched off.

**Forms, approvals and time in private apps** (29 December 2026, experimental)
- Boards in a private app can have forms. Only its group can fill them in, agree them or see that they're there. ([guide](docs/private-apps.md))
- Requests to agree something, with the answers, are encrypted for the group. Directors outside it aren't asked.
- If two people decide at the same moment and one says no, it counts as turned down.
- You can record time on a private item. Only the group sees it, and it can't be billed or put against a customer.
- Everyone in the group needs this version to see forms, requests and time.

**Project costs, and "what if"** (30 December 2026)
- Money → **Project costs**: add up the jobs, bills, expenses and time on a whole project, and see what's left of its price. ([guide](docs/project-costs-and-what-if.md))
- It warns you before a project goes over what you expected, and says so if a cost is missing.
- Money → **What if**: try a price rise, a lost customer, somebody new or a loan, and see the next 12 months with and without it.
- Neither changes your books. No accountant has checked them yet.

**Team sync: somebody added on two computers before sharing** (30 December 2026)
- If the same person was on two computers’ rosters before they started sharing, those computers no longer keep re-sending every quote, task, leave request and board that names them, once a minute. It used up storage requests and could turn an ordinary deletion into a question about two versions.
- Somebody who joins that team later no longer gets that person on their roster twice.
- Everyone needs to reload Biscuit CRM to stop the re-sending.

**Courses: pictures, files, questions and certificates** (30 December 2026, experimental)
- Lessons can have a picture, files to download, and a question to get right before moving on. ([guide](docs/courses-for-customers.md))
- Customers can ask you about a lesson. It arrives as a support ticket.
- Tick a box to let people make a certificate at the end.
- Pictures and questions come across when you start from a staff course.
- **Deploy your members' area again** to use these.

**Selling courses, in test mode** (30 December 2026, experimental)
- Give a course a price, share its link, and people can buy it and start reading with Biscuit CRM closed. ([guide](docs/courses-for-customers.md#selling-a-course))
- Buyers become customers, get a confirmation by email, and can ask for their money back within 14 days of it.
- **Only Stripe's test payments work for now.** Real ones are switched off until the refund wording and the tax have been checked.
- **Deploy your members' area again** to try it.

**A shared folder that needs permission again** (30 December 2026)
- If your browser wants permission to use your team’s shared folder again, a notice on every screen now says you’re not getting each other’s changes. Before, only the Team sync screen did, so sharing could stop without anyone noticing.
- The privacy page no longer says project dates are added to your calendar, because they aren’t.

**Google: old permissions aren’t carried over** (30 December 2026)
- Signing in with Google no longer brings back permissions Biscuit CRM has stopped asking for, such as the whole of your Google Drive. If you connected Google before 28 December, disconnect it and connect again.
- After disconnecting Google, or on a new computer, press Allow email sending again if you send email from Biscuit CRM.

**Fixes from an end-to-end test on two accounts** (30 December 2026)
- Two people who import the same suppliers before sharing no longer get every supplier twice. Ones already listed twice stay until you sort them out.
- Restoring a backup says when it has switched your automations and messages to other apps off, so you know to switch them back on.
- Amounts below zero in Finance read -£183.28, not £-183.28.
- The month-end check no longer sends a team that doesn’t share its accounts to another computer, where it wouldn’t run either.
- The list of backups shows a new one straight away.

**Courses for customers** (30 December 2026, experimental)
- Marketing → **Courses**: write a course or a guide, choose which customers can open it and for how long, and see which lessons they've finished. ([guide](docs/courses-for-customers.md))
- Customers read it on a private page and sign in with a link you email them, so there's no password.
- You can start from a course written for staff.
- It says so if what's online isn't what you published.
- It needs a members' area on your own free Cloudflare account. You can't charge for a course yet.

**“Ask about your money” understands “can I cover my bills”** (29 December 2026)
- Questions like can I cover my bills, can we afford the wages, or can I pay my suppliers now get the cash-flow answer, instead of being turned away.

**Subscriptions sold to people: clearer, and fairer when an email is late** (29 December 2026)
- If the email with what they agreed to goes late, or the one after a year renews, they have 14 days from the day it goes. The email, their page and the refund all go by that. Before, a late one could give a date that had passed.
- They're emailed when you end their subscription, not only when they do.
- Your postal address is in the box at the top of their page. You can add the name customers know you by, and a separate address for legal documents.
- Asking for an early start says plainly that they can still change their mind.
- **Deploy your relay again** for their pages to know about late emails. ([guide](docs/subscriptions-for-people.md))

**Team sync: retire the oldest change files** (29 December 2026)
- This is only for teams sharing through a folder or their own server. Change files from before 27 December 2026 don't say which space they were written for, and stop being read on 27 March 2027.
- Each computer now replaces its own oldest files by itself the next time it syncs. **Open Biscuit CRM once before then on every computer that shared through a folder or server before 27 December.**
- Team sync says if a colleague's computer still has some. If that computer is never opened again, one that joins after the date misses what was in those files but still gets everything written since. Colleagues who have them already keep them.
- An old file copied in from another space over a computer's own is noticed, and what it really said is put back.
- A computer put back from an older copy, such as a Windows restore, gets back what it had shared since. It didn't before, and that work can't now be cleared away for everyone else.
- Files that have been replaced are deleted, not kept in the `rejected` folder.

**Courses for customers: the locks** (30 December 2026, not usable yet)
- The first part of a members' area, where customers will be able to open courses they've bought or been given. It lets people in and decides what they can open. Nothing in Biscuit CRM uses it yet. ([design](docs/customer-courses.md))

**Automatic replies in live chat** (30 December 2026)
- Tick **Answer from your help articles first** on a form with live chat, and visitors get an answer straight away, even when nobody's here. ([guide](docs/marketing.md#automatic-replies))
- It isn't AI and costs nothing: it only says what you've written in your help articles.
- Anyone can ask for a person, and people it couldn't help stay in your inbox.
- **Deploy your relay again** to use it, and have everyone who answers chats reload Biscuit CRM.

**Funnels** (30 December 2026)
- Marketing → **Funnels** joins pages into steps: an offer, one of your forms, then a page to pay or book. ([guide](docs/marketing.md#funnels))
- See how many people reach each page and which one loses the most, with no cookies.
- **Deploy your relay again** to use them.

**Commission, and customers who might leave** (30 December 2026)
- Management → **Commission** works out what each person has earned, with split sales, better rates and bonuses, for a director to agree and give to payroll. It stays on one computer. ([guide](docs/commission.md))
- Late payments, refunds and changed splits put themselves right the month after. Agreed months never change.
- **Quotes** points out customers who might leave, and says why.

**Quality** (30 December 2026)
- A new screen for what went wrong, why, and what will stop it. A fault only closes once somebody has checked the fix worked. ([guide](docs/quality.md))
- It suggests faults from failed deliveries, returns and complaints, and shows what keeps happening.
- Give a purchase order a promised day, and see how often each supplier is late.

**Warehouse: rounds, counts and returns** (30 December 2026)
- **Pick a round** walks you round once for several orders, shelf by shelf, with how many go to each. ([guide](docs/warehouse.md#pick-a-round))
- **To do** lists a few items to count, picking shelves to top up, and what could run out before more arrives.
- **Sent back** keeps returns out of stock until somebody has checked them. The credit note afterwards won't put them in twice.
- Putting something away suggests a shelf.

**Kit, access and security** (30 December 2026)
- IT Helpdesk has a list of the business's kit, its software and who can get into it, backups made elsewhere, changes to agree, and security incidents. ([guide](docs/it-register.md))
- **Needs doing** says what's been missed: a leaver with a laptop, a backup nobody has restored, a renewal about to go through.
- A leaver's checklist shows what they still have. A starter can be given the same systems as a colleague.
- Security incidents stay on your computer, with a 72-hour clock when people's personal details may be involved.

**Ask for reviews** (30 December 2026)
- Marketing → **Reviews** asks customers for a public review on Google, Trustpilot or anywhere else, once a job's finished or an order's gone out. No relay needed. ([guide](docs/marketing.md#reviews))
- It asks happy and unhappy customers alike, because Google doesn't allow anything else, and warns you if the email seems to offer something for a review.
- Copy in the reviews you get, and Biscuit CRM keeps the ones you haven't answered on a list.

**Private apps** (29 December 2026, experimental)
- Make a new app that only a group can read. Everything in it is encrypted before it leaves your computer, so nobody else in your team receives it, directors included. ([guide](docs/private-apps.md))
- The groups are the ones in **Management → Who can see what**. Taking someone out removes the app from their computer.
- If two people change the same item while apart, both versions are kept until somebody chooses.
- Boards outside a private app can't point into it, and its automations can't add tasks or write anywhere else.
- Forms and recorded time don't work in one yet, and an app you have already can't be made private.
- Update Biscuit for everyone in the group first. Older versions don't show private apps.

**Let Biscuit answer your business's number** (29 December 2026)
- Calls → Phone system: a welcome, a menu, your team's own phones in turn, opening hours, and voicemail when nobody's free. ([guide](docs/phone-system.md))
- Voicemails are on the ring-back list and in the customer inbox. Play or delete them there.
- Texts to your number arrive in the customer inbox, and you can text back. If one doesn't arrive, Biscuit says why.
- It can text a mobile that didn't get through, and you can ring customers from your business's number.
- It uses your own Twilio account, which charges you. Deploy your relay again first.

**Biscuit CRM in full** (29 December 2026)
- The app, its messages and its guides now say Biscuit CRM instead of just Biscuit. Biscuit Intelligence is now Call Intelligence, and the browser extension is called Biscuit CRM quick actions.
- **Nothing in your storage is renamed.** Backups and shared files stay in the folder called Biscuit, and your relay carries on without being deployed again.

**Clearer terms, and more kept out of the logs** (29 December 2026)
- The [terms of use](https://biscuitcrm.app/terms) have changed, so Biscuit CRM asks everyone to agree again. **You confirm that you have authority to agree for your business, or permission from a director, partner or owner.** Your records are as you left them.
- Save a receipt when you agree, or later from Help and support. You can also email an address for notices about a data breach or a change to who handles your data.
- **For now, Biscuit CRM isn't offered in the European Economic Area, which includes Ireland, or in the United States.** A company already set to Ireland or the US carries on as it was.
- VAT numbers and Companies House searches no longer go in web addresses, which the host keeps in its logs. If VAT or Companies House lookups stop working, reload the page.
- The pages about VAT, Income Tax and CIS say they aren't tax, accounting or legal advice.
- The public pages, the terms and the privacy notice say Biscuit CRM in full.

**Sign out everywhere** (28 December 2026)
- For a lost or stolen computer: **More → Sign out everywhere** ends your Google or Microsoft sign-in with Biscuit on every computer, including this one. One that's in use can carry on for up to an hour.
- It then lists what only you can do, such as changing your password and expiring a Stripe key.
- **It can't delete records already on a computer.** A computer that uses Microsoft goes back to the sign-in page. One that uses Google stops syncing, backing up and sending, but what's on it can still be seen.
- With Microsoft, it keeps a small file called signed-out.json in Biscuit's folder in your OneDrive. Leave it there. A work account with no OneDrive can't use this, and Biscuit says where to go instead. See [sign-out-everywhere.md](docs/sign-out-everywhere.md).

**A month-end check** (28 December 2026)
- Money or Finance → For your accountant → **Month-end check**: whether what customers and suppliers owe agrees with the ledger on any day you choose, what your bank statement should say, and entries that can't be right. Where something's out, it says by how much and which invoice or bill to look at first. It changes nothing.
- **Still using another system?** Type its figures beside Biscuit's and see each difference. Save the whole check as a spreadsheet for your accountant.
- See [month-end.md](docs/month-end.md).

**Orders paid for by card were missing from the books** (29 December 2026)
- Choosing **Procurement Card Upfront** on a purchase order recorded the payment, but its cost and VAT never reached the ledger, so reports and VAT returns left them out. They go in now. Finance and Money offer to put earlier ones in: **check the dates against any VAT return you've already sent.**
- When the invoice for an order like that was approved, Biscuit added the whole bill to pay again. **If you've approved one, check in Finance that you haven't paid it twice.** Now only what's over is left to pay.
- If that bill is still waiting, Bills to pay says it's been paid by card, and it can't go in a payment file for your bank. Marking it as paid puts the cost in your books once.
- If an order says it was paid by card and the payment hasn't reached your computer yet, Biscuit asks you to sync before it adds a bill.

**Quick with thousands of customers** (28 December 2026)
- Customers, invoices, quotes and the pipeline draw the first part of a long list, with buttons for more or all of it. Searching still looks through everything.
- With 5,000 made-up customers and 20,000 invoices, opening Customers went from 2.1 seconds to 0.3, and the pipeline from 1.6 to 0.1. Opening Biscuit itself still takes about 5 seconds with that many.
- **Search your invoices** by number, customer or what they were for, once you have more than 10.

**Nothing fails quietly** (28 December 2026)
- **If the computer can't keep a change, Biscuit says so,** in plain words, and it stays until you close it. Before, a full disk showed "DataError Failed to write blobs (IOError)" for nine seconds. What you typed is still there, and a button checks whether there's room yet.
- **One screen that can't be shown no longer takes the rest with it.** The menus, calls and backups carry on. The message no longer says your records are in your own cloud, which wasn't true for everyone.
- **A page left open says when there's a newer Biscuit,** and says it more firmly if another tab has already moved to it. It never reloads by itself.
- Signing in on a page opened before an update crashed, and "Try again" couldn't help. It now loads the page again, once.
- Every change to Biscuit is now checked in a real browser before it can go live: every screen, an invoice through to its payment, and a backup restored into an empty browser.

**Who can put things in the books** (29 December 2026)
- The list of things that aren't in the books told everyone in Finance that someone in Finance could add them. It takes a Finance manager or a managing director, and it now says so.

**Wages, deliveries and your own server** (29 December 2026)
- **Wages recorded with Record money out went to the whole team.** Somebody sharing with a team who chose Wages, PAYE and pensions there sent the person's name and the amount to every colleague's computer, whatever their department. Those now stay on the computer that recorded them, and the books say Wages paid, without the name. Older ones are taken back from colleagues the next time the computer that recorded them syncs. They stay in the shared folder's older files and in colleagues' backups. Books entries made before this still name them, so anybody the accounts are shared with can see those.
- **A delivery could be undone on the order.** If one person marked a purchase order as sent, or booked in another part of it, while somebody else booked in a delivery, Biscuit asked which to keep. Until somebody answered, the order could say nothing had arrived though the stock had gone up. Both are now kept. It still asks if it could be the same delivery twice.
- Sending an order again after it had arrived put it back to Sent. It stays as it was.
- **On your own server or a shared folder, every sync downloaded every file.** Now only what's new is, and joining downloads each file once, not twice. Opening Biscuit still downloads them all once. Google and Microsoft weren't affected.
- Two people looking up the same company at Companies House aren't asked which to keep.
- The question about sharing the accounts said nothing had left the computer. Bills and money out are shared separately, so it now says that.
- Plainer words when a server can't be reached or a login can't open a folder, and when an order's deliveries clash.

**Photos on boards, and apps you can pass on** (29 December 2026)
- Add a **Photos** column to a board, and up to 6 photos to each item. They're made smaller first, which also takes off the location a phone adds. ([guide](docs/boards-and-workload.md#photos))
- Forms can ask for photos, and whoever agrees the form sees them.
- With team sync on, each photo is encrypted and sent separately from your other records.
- Save an app as a file for someone else to open. It holds the design only, never what's on your boards. ([guide](docs/boards-and-workload.md#saving-an-app-as-a-file))
- An app from a file is shown to you before anything's made, and its automations start switched off.
- Colleagues on an older version don't see photo columns, but don't lose them.

**Tax rates and department tools are checked too** (29 December 2026)
- The same check as for bank details: a change by anyone except the person who first set them waits until somebody whose job it is has said yes. For tax rates that's a director or Finance, and for department tools it's the MD or IT.
- Before, anybody who could change files in the shared folder could change the tax a company outside the UK adds to its invoices. Biscuit shows each tax in a rate and whether it can be claimed back, so one that only looks the same stands out.
- If two people change the list of rates while apart, both changes still count once they've been accepted.
- Companies in the UK don't have a list of rates, so they're never asked.
- Everyone needs to reload Biscuit. A computer on an older version still takes any change.

**Boards that point at jobs, suppliers and stock** (29 December 2026)
- New kinds of column: a job, a supplier, or something in stock. Start typing and choose from the list, then open the record from the item. ([guide](docs/boards-and-workload.md#links-to-customers-jobs-suppliers-and-stock))
- Customers, jobs, suppliers and stock items now show what your boards have about them, with a box to add more. You only see boards you can open.
- Forms can ask for them too.
- Colleagues on an older version don't see these columns, but don't lose them.

**Boards: columns that work things out, and rules** (28 December 2026)
- Add a column that multiplies two others, totals another board, or works out a date, such as what a van's repairs have cost or how much of a budget is left. You choose from lists: there's no formula to type. ([guide](docs/boards-and-workload.md#columns-that-work-something-out))
- Say a column has to be filled in, always or only for a certain choice. Set the lowest and highest number, or allow no two the same. ([guide](docs/boards-and-workload.md#what-a-column-insists-on))
- Items that already break a new rule are listed, not changed.
- Seven of the boards in the ready-made apps come with some. Apps you've already made aren't changed.
- Colleagues on an older version don't see these, but don't lose them either.

**VAT could switch to cash accounting by itself: fixed** (28 December 2026)
- **This only affects a business that has never chosen its VAT scheme in Biscuit.** Recording a bank receipt that didn't match an invoice switched it to cash accounting, with nothing said. New invoices then stayed out of the books, and out of VAT, until they were paid.
- Now it stays on invoice accounting until someone chooses. If invoices were left out, Money lists them under **isn't in the books yet**. Check the dates against any VAT return you've sent, and ask your accountant if one falls inside it.
- If you're on HMRC's Cash Accounting Scheme, choose it under Finance, so Biscuit doesn't have to guess.

**Bank money that was paying an invoice** (28 December 2026)
- If money from your bank statement was recorded as a sale, and it was really paying an invoice that isn't in the books, you can now move it onto the invoice. You see every entry first. Nothing is deleted.
- The list of things that aren't in the books now updates as soon as you add one. If you'd chosen a VAT scheme, it stayed the same until you reloaded.
- **Income Tax** shows vans and other vehicles apart from other equipment, and says to keep to one way of treating VAT.
- Biscuit says where exchange differences go, and tells businesses outside the UK to check their own rules on records and e-invoicing.

**Bank details, approval rules and the VAT number are checked before they change: a serious fault fixed** (28 December 2026)
- **Anybody who could change files in a team's shared folder could change the bank details on everyone's invoices, the approval rules or the VAT number, in somebody else's name.** Nobody was told. Biscuit only checked their role on their own screen.
- Now a change by anyone except the person who first set them waits, and what you had is used until then. Every screen says so, with the account your storage says it came from. A director or Finance can accept it for everyone, or keep what you had.
- **Real changes wait too.** If the MD set the bank details and Finance changes them, the MD has to say yes. The address, phone number and other settings still go straight to everyone.
- If whoever set them has left, each person can accept a change for their own computer.
- **Check once, by hand:** Biscuit can't tell if they were changed before this version. Look at the account number on a recent invoice, your approval rules and your VAT number.
- Everyone needs to reload Biscuit. A computer on an older version still takes any change.

**Your books aren't shared until you say so** (28 December 2026)
- When somebody switches on **Share the accounts**, each director and Finance person is now asked on their own computer before its books go anywhere. Before, anyone who could change files in the team's shared folder could switch it on, and those computers sent their ledger and bank lines without a word.
- The question shows on every screen, says who the storage says switched it on, and can switch it off for everyone.
- **Until they answer, the team's figures are without what's on that computer,** so check before a VAT return.
- Teams already sharing their accounts aren't asked. Everyone should load Biscuit again to get this.

**A sale that could be counted twice** (28 December 2026)
- When something isn't in the books, Biscuit already warned that its payment might be there. If the bank money was recorded as a sale, it now warns about the invoice's sale too, and leaves both unticked.
- Another customer's payment for the same amount no longer sets off the warning.

**Make your own apps** (28 December 2026)
- **More → Apps and boards → New app**: put a few boards together under one name, with a front page, a tab for each board, and a place in the menu. Start from a list, from boards you have, or from nothing. ([guide](docs/boards-and-workload.md#apps-several-boards-that-work-together))
- Six more ready-made ones: equipment maintenance, quality control, compliance inspections, supplier assessments, customer onboarding, and things the business owns.
- Removing an app leaves its boards and everything on them.
- **Changed:** making a ready-made app for other people now takes someone who manages people, or the MD. Anyone can still make one for themselves, or make a board for others.
- An app isn't a lock: with team sync on, everyone in the shared space still receives the records.

**After an accountant's look at the books** (28 December 2026)
- **Income Tax:** if you count money when it's paid, equipment you've listed under Assets is now a cost on the day you pay for it. It was left out before. Cars still are, so Biscuit asks whether a vehicle is a car. **If you've already sent an update this year, look at it again:** the screen shows what's changed.
- **Things that aren't in the books:** see the accounts, the tax and the return each one falls in before you add it. Biscuit warns you if the same amount has already gone into the bank, and says what to do if you've sent that return.
- **Payroll:** employer's National Insurance and pension have accounts of their own, and Employment Allowance comes off the National Insurance. Paydays you've already recorded stay as they were.
- **The accountant's page** offers every account Biscuit uses, marks invoices as overdue, and says whether VAT goes by invoices or payments. Save a new file for your accountant to see that.
- It's plainer about why VAT is left out of Income Tax figures, where exchange rates come from, and what stays UK-shaped in another currency.

**A simpler logo** (29 December 2026)
- The logo is now just the square biscuit, on every page, in browser tabs, on phone home screens and in shared links. Your own records, invoices and logo aren't affected.

**Agreeing to the terms, and what they say** (28 December 2026)
- Biscuit asks everyone to tick that they agree to the [terms of use](https://biscuitcrm.app/terms) before their business opens: once, and again if the terms change in a way that matters. **You'll see this the next time you open it.** Your records are as you left them, and you can save a copy without agreeing. The sample business doesn't ask.
- The terms have a £100 limit if the wider one doesn't hold, and say more on calls and staff records, using Biscuit outside the UK, and data that passes through its server.
- A business can give an address to be emailed about a data breach or a change of processor.
- Reminders to check the figures next to **Submit VAT return to HMRC**, and the details next to supplier payment files. Biscuit Intelligence says what to do before using marks on staff.

**Small things from a first real business** (28 December 2026)
- On a phone, buttons such as **Choose folder** in Backups no longer come out narrower than their own words. **Making** and **Warehouse** in the full view, and the **Customers** tab on a narrow phone, did the same.
- Sort codes on invoices and in payment messages have their dashes, as in 12-34-56, however they were typed.
- The Invoices tab no longer has a dollar sign on it.
- Invoices says that drafts under **Open** aren't owed yet.

**Somebody in the team could make everyone's books disappear: fixed** (28 December 2026)
- **This affected any team that shares its accounts, from #284 until this version.** Anyone who can change files in the shared folder could write a note saying the books had moved. Every computer then dropped its copy, the MD's too, with no way back on the screen. The records were still in the shared folder's files.
- Now nothing's dropped while the books are still there, and an MD's or Finance's copy is only hidden until they agree. Biscuit says who wrote the note, and a director can press one button to put it right.
- A director can also stop a move that didn't finish, even if whoever started it has changed their settings.
- The Money folder can't be chosen as the one everyone uses. Before, what that person did never reached their team.
- While the books are moving, the screen no longer says they've arrived. On your own server or a shared drive, it reminds you that the backup you've just made has all of the books in it.
- **If your books vanished with this fault, reload Biscuit on every computer.** If they don't come back, restore your last backup.

**Someone new keeps their own books to themselves** (28 December 2026)
- Somebody who brought books of their own and joined a team while its books were being moved, or lost their connection while joining one that had moved them, had those books sent to the team. Now they stay on that person's computer.

**Taking someone out of the Money folder** (28 December 2026)
- Stop sharing the folder with someone, and the books are hidden on their computer when it next syncs, then removed about a day later. Let them back in and it all returns.
- Nothing's removed if the folder was deleted by mistake, or if they've only lost their connection. Anything they'd done that never reached the team is listed for them, and kept for eight days.
- **A computer that never goes online again keeps what it had, and so do backups.** Biscuit can't reach those.
- Someone joining the Money folder could see £0 or part of the figures while the books were still arriving. Now it says they're on their way.
- Biscuit warns when only one person has opened the folder in the last 30 days, because nobody else's backups have the books in.
- Team sync no longer says "Switch sync on to start" once it's on.

**Update your website with one button** (28 December 2026)
- Marketing → Website → **Check and publish** → **Update my website**. It runs on your own free Cloudflare account, sends only what's changed, and swaps the whole site at once. Setting it up takes about 20 minutes, once. ([guide](docs/website.md#update-it-with-one-button))
- Biscuit never has your Cloudflare key. It won't connect if the key can do more than change your website.
- If the website isn't what Biscuit last put there, it says so before replacing it.
- Downloading it to upload yourself works as before.
- It hasn't been run on a real Cloudflare account yet.

**Keep the books in a folder only some people can open: experimental** (28 December 2026)
- A director can move the ledger, bank lines, bills, Gift Aid claims and suppliers' bank checks into a second folder, in **Team sync**. Everyone else keeps customers, quotes, jobs and invoices, and sees "In Money. Ask Jo" where the figures were.
- Google, Microsoft or your server decides who can open it. **On SharePoint, a network drive or your own server, a new folder can be opened by the whole team until you change that,** and Biscuit reminds you before it moves anything.
- Everyone needs to have opened this version, the accounts have to be shared, and you need a backup from the last hour. If it's stopped part way, press the button again.
- Each computer cleans the books out of its own old files. Google and Microsoft keep deleted files for a while, and a computer that's never opened again keeps its old ones there. Biscuit lists whose are left.
- **Try it with a made-up team first.** It hasn't been used on real Google Drive or SharePoint. See [the plan](docs/folders-plan.md).
- Turning team sync off and on could undo a change made to its settings since you opened the window. It can't now.

**Ready for people who can't open the books** (28 December 2026)
- Groundwork for the same separate Money folder. When a team has one, anyone who can't open it will see "In Money. Ask Jo" in place of the figures, never £0. They can still send invoices, take payments and see who owes what, and somebody with the books puts those in.
- Nothing switches this on yet, so nothing looks or works differently.

**Two people's tax rates, and dates in bank files** (28 December 2026)
- **If two people each added a tax rate while one was offline, one of the rates was lost.** Team sync asked which list to keep, without saying what it was, and either answer lost somebody's. Now both are kept, and nobody's asked.
- **A bank statement is read the same way round all through.** In the US and Canada, a file written day first had 03/04 read as 4 March and 25/12 as 25 December. Now one day after the 12th settles it for the whole file, and a file with dates both ways is refused. The same goes for invoices from Xero and QuickBooks, in any country.
- Your companies says why a company with amounts in it can't change country, and no longer says a new one abroad can't take card payments.
- On a phone, the days in Leave settings are wide enough to read.

**Team sync can work with two folders** (28 December 2026)
- Groundwork for keeping the books in a folder only some people can open. A team still has one folder, and nothing looks or works differently.
- If two people changed a kind of record that only a newer version of Biscuit has, sync could stop on computers still using the older one. It doesn't now.

**Tried with a screen reader** (28 December 2026)
- Biscuit was used with Orca, a real screen reader, and no mouse: adding a customer, invoices, quotes, tasks, money and the Display settings. These came out of it.
- About 80 tabs and filters, such as **Overdue** on Invoices, only showed which one was on by its colour. Now it's said too.
- Buttons in an invoice's row say whose it is: "Resend INV-0004", not "Resend". In other lists the row's name is read out as you reach it.
- Saving a customer says so. Errors and notices on ten more screens are read out when they appear.
- The browser tab is named after the screen you're on, such as "Invoices | Biscuit CRM".
- **Read aloud** was tried with a real Windows voice. It no longer reads out the filter buttons above a list.
- The Backups button no longer describes itself as "Zero-Knowledge Local Storage Status".

**The customer portal outside the UK** (28 December 2026)
- **A business that isn't in the UK, or doesn't keep its books in pounds, can use the customer portal.** Its customers see its own currency, dates, clock and word for tax, and can order at its own tax rates. **Deploy your portal again first:** an older one would show dollars as pounds, so Biscuit sends nothing to it.
- Quotes and contracts there run out at the end of the day where the business is.
- A customer who's always on another tax rate is shown, and charged, that rate when they order in the portal.
- An order isn't lost if a tax rate is taken off your list while the customer is ordering.
- Outside the UK, asking for a signature says to check that signing online counts there.
- UK pages are as they were, and there's nothing to deploy.

**Search results and shared links** (28 December 2026)
- Sharing About, Questions, Accessibility, Privacy or Terms now shows that page's own title and address, not the front page's. Titles and descriptions say more about what's on each page.
- The question about using Biscuit outside the UK now covers other countries, currencies and your own tax rates.

**Sell event tickets in your own currency** (28 December 2026)
- [Paid events](docs/events.md#in-another-currency) now work in the currency your company keeps its books in, not only pounds. Dollars say whose they are, such as "$20 CAD".
- **Outside the UK, deploy your relay again first.** An older one would show a $20 ticket as £20, so Biscuit won't publish to it.
- The tax in a ticket is one of your own rates, and goes in the books under its own name.
- Whether it's a leisure event is only asked where that rule applies. Elsewhere, Biscuit says it doesn't know your refund rules.
- A sale goes in the books on the business's own day. A ticket bought in Auckland in the morning used to count the day before.
- It hasn't been tried with a real Stripe account.

**The right tax year, and fewer British words, outside the UK** (28 December 2026)
- **Profit this tax year** now starts when your country's tax year does: 1 January in Ireland, the US and Canada, 1 July in Australia and 1 April in New Zealand. It started on 6 April for everyone, so the figure covered the wrong months.
- **Reports, budgets and questions about "this year"** start in the same month until you choose another under Budgets.
- Asking what you owe HMRC, or how much VAT, now says Biscuit doesn't know your country's returns.
- Screens say GST, sales tax or tax where they said VAT. Nothing changes in the UK, except that a column in Finance headed 20% VAT now just says VAT, because not everything is at 20%.

**Card payments in your own currency** (28 December 2026)
- Card links, cards typed in, and saved cards for repeat invoices now work in the currency your company [keeps its books in](docs/home-currency.md), not only pounds. That's every one you can choose except the Chinese yuan.
- Only for invoices in that currency. A US company can't take a card for an invoice in euros yet.
- What someone agrees to when you keep their card says whose dollars they are, such as "$60.00 CAD".
- If Stripe has already taken money for an invoice in another currency, a saved card isn't charged for it again.
- Paid tickets, online subscriptions and the customer portal still only work in pounds. An event in another currency now says so before you type a price.
- Full accounts no longer asks companies outside the UK for a sort code.
- It hasn't been tried with a real Stripe account outside the UK, so take one small payment first. See [card-payments.md](docs/card-payments.md#other-currencies).

**Your own tax rates, outside the UK** (28 December 2026)
- **Money → Tax rates:** type in the GST, HST, sales tax or VAT you charge, and Biscuit adds it to sales. A rate can have two taxes in it, such as GST and PST, each shown by name.
- **It does the sums and nothing else.** It doesn't know what you should charge or on what. No accountant outside the UK has checked it yet.
- **Customers** can have their own rate, or none.
- Tax you can claim back on what you buy is kept apart. The rest is part of the cost.
- See what you've charged and paid, by rate and by tax, for any dates. It isn't a tax return.
- When a rate changes, stock, customers and repeat invoices move to the new one. Invoices already sent never change.
- UK companies see nothing different. See [tax-rates.md](docs/tax-rates.md).

**A business keeps its own clock** (28 December 2026)
- In the US, Canada, Australia and New Zealand, choose your [time zone](docs/countries.md) with your country. You can change it later, and a team shares one.
- **Rotas, booking pages, events, ticket hours and leave in Outlook** go by it, whatever the computer's clock says. Customers see whose time it is, such as "New Zealand time".
- **What day it is** goes by it too. Before, an invoice made in Auckland in the morning had the day before's date. In the UK, that was only between midnight and 1am in summer.
- **If you're outside the UK, deploy your relay again** before you publish a booking page or event. Biscuit checks, and won't publish to one that would show UK times.
- Warnings about working hours on the rota are UK law, so they only show in the UK.
- British Columbia and Alberta stopped changing their clocks in 2026. Biscuit says so if your browser doesn't know yet.

**Say which country a company is in** (28 December 2026)
- Choose the UK, the Republic of Ireland, the US, Canada, Australia or New Zealand when you [add a company](docs/several-companies.md), or in your business details before there's an amount in it. Nothing changes for a company in the UK.
- **Dates** are written, and read from files, the way that country does. In the US and Canada, 03/04 is 4 March.
- **Phone numbers** without a country code are read as that country's.
- **Invoices** say routing number, BSB or whatever the bank code is called there, and print on Letter paper in the US and Canada.
- **Public holidays** outside the UK are worked out without the internet. Untick any you work, and add your state's, province's or region's.
- **There's still no tax outside the UK.** UK tax now goes by the country, not by keeping books in pounds. See [countries.md](docs/countries.md).
- A bank file with dates such as "Dec 28, 2026" can now be read, wherever you are.

**Links to things that aren't on your computer** (28 December 2026)
- If a customer or colleague a record pointed at wasn't on one computer, that computer could take the link off for the whole team, and drop people from approval lists. Now a link only goes if what it points at was really deleted.
- When a manager's record was deleted, their team's board could be sent out as belonging to a different team. It isn't any more.
- Deleting someone no longer makes colleagues settle a clash over an approval list that says the same thing.

**Changes made with no internet are no longer lost** (28 December 2026)
- **On team sync through SharePoint,** if Biscuit tried to sync while you were offline, a change you'd made could go back to how it was once you were online again, with nothing said. If a colleague had changed the same record, theirs replaced yours without asking. Google Drive had the same fault. **Load Biscuit again on every computer to get the fix.** It can't bring back a change that's already gone, so check anything you changed while offline.
- Closing Biscuit in the middle of a sync could do the same. A change caught that way is now sent the next time.
- With no internet, Team sync says so in plain words.
- **Change** in Team sync asks before it stops sharing.
- **Events:** nobody is sent the same message twice, even if you open Write to people again. If the day, time or place has changed since, it counts as a new message.
- **Large text on a phone:** the customer panel, invoices and a new quote fit the screen at 150%.

**Accessibility, checked every time** (28 December 2026)
- Every change to Biscuit is now checked in a real browser, on the main screens and 26 pop-ups, before it can go live. It found 19 things, now fixed.
- **Esc closes pop-ups** that used to need a mouse or a lot of Tab. If you've typed something, the first Esc moves to Close, so you don't lose it by accident.
- Small buttons are at least 24 pixels each way, so they're easier to press. The search button shows Ctrl K on Windows and Linux.
- A page says what works, what doesn't yet and how to tell us: [biscuitcrm.app/accessibility](https://biscuitcrm.app/accessibility).
- **Bank details in Finance now save.** Pressing Save Credentials did nothing and kept nothing. If you filled them in there, please do it again: new invoices use them if you haven't set any under Invoice settings.

**Biscuit tells you if something isn't in the books** (28 December 2026)
- If a sale, payment, void, credit note, refund, expense claim or till never reached your accounts, **Money** and **Finance** now say so, and you can put it in with one press. Nothing's added by itself, and most people will never see it.
- **A refund can't be given twice** just because the first one isn't on this computer. The check now looks at credit notes too.
- Voided invoices keep the day they were voided, and credit notes the date you chose. See [invoicing.md](docs/invoicing.md#things-that-arent-in-the-books).

**Getting ready for a separate Money folder** (28 December 2026)
- Every kind of record that team sync shares now says which folder it will belong in, and the sync engine refuses to send one to the wrong place. Teams still have one folder, and nothing looks different. See [the plan](docs/folders-plan.md).

**Team sync asks only for what's new** (28 December 2026)
- On Google and Microsoft, Biscuit used to list every change file in the shared folder each minute. Now it mostly asks for what's changed since last time, so a folder with a lot of changes should stay quick. It works on a real SharePoint site, but hasn't been tried on a real Google account.
- It checks itself against the whole folder every 10 minutes, and goes back to the old way wherever the shortcut leaves something out.
- On Google, a file whose contents were changed after Biscuit listed it is refused, so it can't pass as a colleague's.
- The live check says whether it works on your account. See [how it works](docs/sync-and-access.md#asking-only-for-whats-new).

**Easier to read, hear and use** (28 December 2026)
- **Read aloud:** switch it on under Display and a button reads the screen, or whatever you've picked out. Lessons and handbook pages have a Listen button. It only uses your computer's own voice, never one that sends the words to a company.
- **Dictate:** speak instead of type, in browsers that keep your voice on the computer.
- **Cream:** a light look on softer paper than white. More space now uses the full amounts in the accessibility guidelines; it was too little before.
- **A warning before Biscuit locks or signs you out,** with a minute to stop it.
- **PDFs for screen readers:** invoices, credit notes, purchase orders, contracts and appraisals now say what's a heading, and which column each figure is under. Ones you've already saved don't change.
- **Plainer names:** Stock levels, not "Live Central Stock & Warehouse HUD". About 40 labels changed. Nothing has moved.
- **Your customers' pages:** forms, surveys, help articles and chat follow the text size set in their browser, and tables in the portal read properly. **Deploy your relay and your portal again to get these.** See [accessibility.md](docs/accessibility.md).

**Keep a company's books in another currency** (28 December 2026)
- When you [add a company](docs/several-companies.md), choose what it keeps its books in: euros, US dollars or 16 others. Invoices, bills, the ledger, reports and head office files all use it. Yours stays in pounds unless you change it.
- It can't be changed once there's an amount in the company.
- **Biscuit doesn't work out tax outside the UK.** It adds none, says so on every invoice, and hides VAT returns, CIS, payroll and Income Tax.
- Card payments through Stripe, paid event tickets, online subscriptions and the customer portal only work in pounds for now.
- A team has to agree: a space in one currency won't share anything with a company in another. See [home-currency.md](docs/home-currency.md).

**Getting ready for companies outside the UK** (28 December 2026)
- About 320 places that wrote a pound sign now ask what currency the company keeps its books in. It's still pounds for everyone, and nothing looks different. Choosing another comes next.
- Removed two more screens that nothing opened, one of them for consolidating companies. The real one is under [several companies](docs/several-companies.md).

**Long email addresses on customers' phones** (28 December 2026)
- On a narrow phone, a long email or web address ran out of its box on the pages your relay shows: subscriptions, forms, bookings, surveys, events and help articles. It now wraps. **Deploy your relay again** to get it.

**Light mode, and easier to see and use** (28 December 2026)
- A new **Display** button at the top of every page: light, dark or match your device, four text sizes, high contrast, more spacing and less movement. It stays dark until you choose.
- **Colour blindness:** if red and green look alike, good things turn blue. If blue and green look alike, information turns purple.
- **Screen readers and keyboards:** pop-ups are announced and keep the keyboard inside, you can skip past the menus, the open screen is announced, and about 140 boxes, menus and Close buttons now have names.
- For everyone: faint grey text is a little lighter, and green, blue and orange buttons with white writing are a little deeper, so they're easier to read.
- It hasn't been tried by someone who uses a screen reader yet. See [accessibility.md](docs/accessibility.md).

**Team sync puts back damaged files** (28 December 2026)
- If a change file in the shared folder was deleted or altered, colleagues who hadn't read it got nothing more from the computer that wrote it. That computer now notices, and makes it good within a few minutes. This covers locked details as well as everything else.
- On Google and Microsoft, a file somebody else had written over was passed over for good. It's now read if the real one comes back.
- Team sync says when it's happened, so you can find out who's changing them.

**See several companies' figures together** (28 December 2026)
- Money → For your accountant → **Part of a group**: each company saves a locked file of its account totals, and head office opens them side by side, with a simple total and a spreadsheet.
- It isn't consolidated accounts: what the companies sold or owe each other is counted in both. The screen says so.
- Files have account names and totals only, with no customers, suppliers or staff. See [head-office.md](docs/head-office.md).

**Run more than one company** (28 December 2026)
- More → **Your companies**: add another company and switch between them. Each has its own customers, books, VAT number, invoice numbers, stock, team and backups, and nothing passes between them.
- They can back up to the same place. One is never offered another's backup, or clears it away.
- Only the open company syncs, backs up and sends. HMRC and Stripe disconnect when you switch, so one company's tax and payments can't go through the other.
- Two of your companies can't use the same team space, relay or customer portal.
- If someone else signs in on the same computer, the last person's own HMRC application is forgotten too. Before, it stayed until a full sign-out. See [several-companies.md](docs/several-companies.md).

**Tickets, codes and the respect course** (28 December 2026)
- Type a customer's exact name, business, email or account number in a new ticket and it's linked to them. Biscuit says who it's for before you save, asks if two customers share the name, and warns you if they aren't on your list.
- Who can see what: colleagues on a shared folder or your own server are told the right place to find their computer's code, which is in Messages.
- The respect at work course has help lines for Scotland after a sexual assault. If you've already made the course, add them to yours: copies you've made don't change by themselves.

**Fixes from testing on 28 December** (28 December 2026)
- Finding local businesses: when the map's busy, Biscuit asks a second free one. If both are, it waits and tries again for up to two minutes, with a Stop button. Small searches ask for less, so they're turned away less often.
- Finding companies: it knows more trades the way people say them, such as sparky, chippy, locksmith, dog groomer, web design and man and van. A full postcode now looks all around its area.
- Ask about your sales: staff who ask about a colleague are told only a manager can see that. It also answers what people buy most, who's stopped buying, who hasn't replied, and your hit rate.
- An amount below zero shows as -£69.55, not £-69.55: in your own fields, quotes, stock, VAT, purchases, hire, making, management and the printed accounts.

**WhatsApp and Messenger, free** (28 December 2026)
- Answer an enquiry or ticket, or write to a customer from their record: **WhatsApp** opens with your words ready, and **Messenger** copies them and opens your Page's inbox. You press send, then tell Biscuit you have.
- Customer service → Inbox → **Add it here**: paste in a chat a customer started, so the team can see it and somebody owns it. A whole WhatsApp chat is split into who said what, and pasting it again adds only what's new.
- Biscuit can't see either app, so nothing arrives by itself. See [customer-inbox.md](docs/customer-inbox.md#whatsapp-and-messenger).

**Questions and answers** (28 December 2026)
- A new page answers what people ask before trying Biscuit: cost, where records live, VAT, teams, moving in and out, and what isn't ready yet. It's linked from every public page and from Help and support.

**A smaller Google Calendar permission** (28 December 2026)
- Biscuit now asks Google only for calendars you own, instead of every calendar you can edit. It has only ever used your main one, so leave, bookings and project dates work the same.
- You don't need to do anything. You'll see the new wording next time you sign in with Google.

**Customers' emails come in from Outlook** (28 December 2026)
- Customer service → Inbox → **Set it up**: emails from customers arrive there every couple of minutes. An answer to an enquiry or ticket goes with it, and a customer's record shows your emails both ways.
- Only emails with customers are opened. They stay on your computer, out of backups, and never go through a Biscuit server.
- Your reply joins the same conversation in Outlook, and always goes to the customer's own address.
- Some Microsoft 365 businesses need an admin to allow it. Gmail isn't included yet. See [customer-inbox.md](docs/customer-inbox.md#emails-from-your-outlook).

**An API, for connecting other apps** (28 December 2026)
- Marketing → Automations → **Let other apps in**: make a key for your own code, Zapier or Make, and choose what it can do. It can look up customers, quotes, invoices and stock, and add customers, notes and tasks. **Deploy your relay again first.** ([guide for developers](docs/api.md))
- It goes through your own relay, so nothing's held on a Biscuit server. It answers while Biscuit is open on the computer the key was made on. Otherwise requests wait up to a day.
- Costs, notes and locked fields are never sent. Contact details only go if you say so. An app can't change an email address that's already there.

**A respect at work course to start from** (28 December 2026)
- Bullying, discrimination and sexual harassment in six short lessons and a quiz: what they are, what to do if it happens to you or you see it, and what to do if someone says it's you. ([guide](docs/courses.md))
- It includes the harassment rules that changed on 30 October 2026, and asks for two people staff can tell, in case one is the problem.
- It lists the official pages it's based on. Nobody legally qualified has checked it.

**Find local businesses, with phone numbers** (28 December 2026)
- Marketing → Find businesses → **Places near you**: shops, offices and workshops where they really are, often with a phone number or website, and sole traders too. Search near a town or postcode. ([guide](docs/finding-businesses.md))
- It's free, from OpenStreetMap. Volunteers make it, so it's patchy for tradespeople who work from home.
- A customer with no phone or email has **Fill in from their website**: paste their contact page, and pick from what's in it.
- Customers can have a website.

**Team sync through Google Drive is off for now** (28 December 2026)
- Biscuit no longer asks Google for access to your whole Drive, so Google can check and approve the rest of it. Sign-in, backups, calendar and email carry on as before.
- If you were sharing through Google Drive, Biscuit says it's paused. Your records stay on each device. To carry on sharing, choose SharePoint or a shared folder in Tools → Team sync. ([why](docs/sync-and-access.md#1-google-drivefile-cant-do-team-sync))

**Find companies to sell to** (28 December 2026)
- Marketing → Find businesses → Registered companies: search the UK's company register by trade, place and age, using everyday words such as plumber or café. Add the ones you choose as prospects, or download them. ([guide](docs/finding-businesses.md))
- It marks companies that are customers already and won't add one twice.
- It's free. The register has no phone numbers, emails or websites, and no sole traders.

**Formulas, and your own lead scoring** (28 December 2026)
- Management → Business set-up: add fields that work themselves out, such as an area, a commission or the days until a renewal. They show on customers, jobs, stock and suppliers, and customers' ones work in groups, automations and downloads. ([guide](docs/your-own-fields.md#fields-that-work-themselves-out))
- Score leads your way: change Biscuit's points, and add rules about your own fields. It shows who'd move before you save. Hot still only means someone's said they'll order.
- A formula can't use a locked field, and gives no answer to anyone who can't see a cost it needs.
- Get everyone onto this version first: saving the set-up from an older one would remove formulas and scoring.

**A health and safety course to start from** (28 December 2026)
- Staying safe at work: six short lessons and a quiz, on the dangers that hurt people most and what to do if someone's hurt. Fill in your own first aider, meeting point and main dangers. ([guide](docs/courses.md))
- It lists the official pages it's based on. No health and safety professional has checked it, and it doesn't replace showing people the job.

**Ask about your sales** (28 December 2026)
- In Quotes, ask why quotes are lost, who's winning the most, what's holding things up, who might buy again, or what to do first. The answer and its figures are worked out from your records, not written by AI. ([guide](docs/ask.md#ask-about-your-sales))
- It says when there's too little to go on, and when a difference between two people could be luck.
- Fixed: asking "why are we losing quotes?" under Money got an answer about profit.

**Paid tickets for events** (28 December 2026)
- Charge for places at an event, by card, straight into your own Stripe account. **Deploy your relay again and add its Stripe webhook first.** ([guide](docs/events.md#taking-payment))
- A place is kept for 30 minutes while someone pays. They see the total, who's selling and your refund terms before they do.
- Biscuit lists who should be refunded, and why. You refund them in Stripe.
- Put ticket sales and refunds in your books with one button.

**Hide what things cost you** (28 December 2026)
- Management → Who can see what: choose who can see cost prices and margins. They come off stock, quotes, jobs, recipes, purchase orders and suppliers' quotes for everyone else, who see "Hidden from you". ([guide](docs/field-permissions.md#hiding-what-things-cost))
- People who can't see them can still write quotes, start orders and book in deliveries. Someone who can sees to the prices.
- A quote whose margin can't be checked waits for someone who can check it, however senior its writer is.
- Finance isn't covered: bills and the accounts still say what each supplier was paid.
- Everyone needs the new version before anything more can be locked.

**Tidied up** (28 December 2026)
- Removed eight screens that no button opened, about 1,300 lines. One claimed to be an "immutable cryptographic ledger" and had a rollback button that did nothing. Nobody could reach any of them, so nothing changes for anyone using Biscuit.

**Joining a busy team reads about a tenth of the files** (28 December 2026)
- Each computer now and then sums up its own changes in one file. Someone new starts from those, then reads only what came after, instead of every change ever made. In a simulated team of 50 with two months of history that was 2,900 files instead of 27,400.
- It works on Google Drive and SharePoint. Shared folders and WebDAV servers still read every file.
- Existing teams need nothing doing: each computer catches up the next few times it syncs. Someone on an older version carries on as before.

**Events people can book** (28 December 2026)
- Marketing → Events: put an open day, class or talk on the web with a set number of free places. **Deploy your relay again first.** ([guide](docs/events.md))
- Your relay counts the places, so the last one can't go twice. When it's full there's a waiting list, and you choose who gets a place.
- See who's coming, tick them off at the door, print the list, add people who ring, and write to everyone with their own link to cancel.
- Guest lists are deleted after the time you choose.
- Coming events can be listed on your website.

**Ring back, calling campaigns and call figures** (27 December 2026)
- Calls has a list of everyone who rang and didn't get through, with how long you have to ring them back. It's in the customer inbox too, and clears itself when somebody speaks to them. ([guide](docs/telephony.md#ringing-people-back))
- Calling campaigns: work through a list with what to say on screen, ringing the next person as you log the last. Anyone who doesn't answer comes back another day.
- Sales campaigns won't start until someone confirms the numbers have been checked against the TPS and CTPS, and leave out anyone who has asked not to be called.
- Figures for calls, missed callers, the best time to ring, and what was invoiced after a call.
- Automations can start when you miss a call or speak to someone, and check whether anyone has rung back.
- Fixed: a phone system saying "unanswered" was read as answered.
- Fixed: the next step chosen for one call could carry over to the next.

**Help answering customers** (27 December 2026)
- The Customer inbox lists what someone asked since you last answered, and ticks each one as your reply mentions it. What they'd like you to do can become a task. This works in any browser. ([guide](docs/customer-inbox.md#help-with-answering))
- If your browser has its own AI, it can sum up the conversation, suggest a reply, and reword yours. It never sends anything, and prices, dates and links it wasn't given become gaps for you to fill in.
- Biscuit asks before sending a reply with a gap such as [the price] still in it.

**News and links on your website** (27 December 2026)
- Write news with a date and a page of its own. Dated news waits for its day. ([guide](docs/website.md#news))
- Turn a social post into news, or news into a social post.
- Put your forms, booking pages, help articles and jobs in the website's menu, or behind a button. Results counts who came from the website.
- List the jobs you have on the web on any page. Closed ones come off the next time you download.
- Fixed: the website preview could stay on the old version after a save.

**Updating a record after a call** (27 December 2026)
- When a call's been written down, Biscuit suggests what to change on the customer's record: a competitor, their budget, their email if there isn't one, a new stage, a note and tasks with the day that was said. ([guide](docs/call-intelligence.md#updating-their-record))
- Each comes with the words behind it, and nothing changes until you save it. Sales steps still apply.

**Details only some people can see** (27 December 2026)
- Management → Who can see what: make a group of people, then lock one of your own fields for them, or keep a private note on each customer. ([guide](docs/field-permissions.md))
- They're encrypted before they leave your computer, so nobody else in your team can read them, even in the shared folder. Everyone else sees "Hidden from you", and who to ask.
- What's already been shared stays in the shared folder and in people's backups.
- Nothing can be locked until every computer your team has used in the last 30 days is up to date.
- Experimental: nobody outside the project has tried to break it.

**The front page, guides and README brought up to date** (27 December 2026)
- Two new guides people can find by searching: Making Tax Digital for Income Tax, and CIS deductions and statements. Both say what Biscuit can't send to HMRC.
- The front page lists what's been added lately, and no longer says Biscuit does nothing for Income Tax. The VAT, invoicing and moving guides are corrected the same way.
- The README sums up what was new on 27 December, and its notes on what's been proven match the day's tests.

**Your own website** (27 December 2026)
- Marketing → Website: make a website with a home page, a menu, pictures, prices, opening hours and more. Choose a style and a colour, and see it on a computer and a phone. ([guide](docs/website.md))
- Download it as plain files and put it on your own hosting. Biscuit doesn't host it.
- It checks what's missing first, including the business details the law asks for, and shows what's changed since last time.
- It has no code, no cookies and no tracking, so it needs no cookie banner.

**Fixes from finishing the test list** (27 December 2026)
- Calls: a competitor's name is spotted however it's written down. Speech recognition splits names, so "Fastprint" came out as "fast print" and was missed.
- Forms: something that only needs one person to agree no longer says "step 1 of 2".
- Boards: "snagging", "timber deliveries" and other building words now suggest Building projects.
- Messages: changing a bot's token says that its address changes too.
- Team sync lists what's shared in proper English ("time entries", not "time entrys").
- Vacancies: a note such as "too old" or "in her fifties" now gets the warning about age. Only questions about age did before.
- Warehouse: typing a shelf's name, such as A-01, finds it. Scanning the wrong thing while putting stock away says so, and no longer loses what you were doing.
- Till: if two computers refund the same receipt while one is offline, Biscuit now says so. The guide says to keep the tab open if the internet goes.
- Repeat invoices only say + VAT if the business has a VAT number.
- Courses: a picture that's chosen but not put in yet is no longer lost when you press Save or Publish. Biscuit asks you to finish it first.
- Fixed in team sync: saving something from a screen that was open before it was first shared could reach colleagues as a new record. A course edited that way lost everyone's place on it, and their Training page stopped with an error. The same could list a member of staff or an IT ticket twice.
- Contracts: hidden characters are named as that, rather than printed where nobody can see them.

**Before you ring** (27 December 2026)
- On a customer's record, and beside a live call: what to be careful about, what you and they said you'd do, what's open, what's worth asking, and what happened lately. ([guide](docs/call-intelligence.md#before-you-ring))
- Problems come first, such as an open complaint, so nobody's sold to while something's wrong.
- It's worked out from your records on your computer. Invoices, quotes and jobs only show to people who have those screens.

**About Biscuit, and clearer privacy and terms** (27 December 2026)
- A new page says why Biscuit exists, who makes it, how it stays free and how far it's been tested.
- The privacy notice now names who is responsible, lists every Google and Microsoft permission and what it's for, covers cookies, and says how to complain and get an answer.
- The terms now cover card and lookup requests Biscuit handles for your business (data processing terms), what happens if the site closes, and checking anything written automatically.
- All three are linked from the sign-in page or front page, and from Help and support inside Biscuit.

**Sharing out new leads** (27 December 2026)
- Send leads to people by what they asked about, what they're worth or who has the skill, before territories are looked at. Choose who gets everyone else. ([guide](docs/lead-sharing.md))
- Share them by who has the fewest open leads, or strictly in turn.
- Set how soon new leads should have a reply. Quotes shows who's still waiting, what's late, and how quickly each person replied over the last 30 days.
- If whoever has a new lead is off, or hasn't replied in time, Biscuit can give it to somebody else. It never moves one that somebody has replied to, or that a person chose to give someone.

**A faster first team sync, that carries on if it's interrupted** (27 December 2026)
- Joining a team with a lot of history is about six times quicker, because Biscuit now fetches six change files at a time instead of one. They're still applied in the same order.
- If you close Biscuit or lose your connection part way, it carries on from about where it got to. It used to start again.
- Team sync shows how many files it has fetched.
- When Google or Microsoft asks Biscuit to slow down, it now waits as long as they said, and uses what had already arrived. It used to keep asking for other people's files.

**Courses for staff** (27 December 2026)
- Training can be a course: several lessons done in order, with pictures, links to videos, and questions along the way. It keeps people's place. ([guide](docs/courses.md))
- Four to start from: Your first week, Spotting scams, Looking after people's information (GDPR), and Using Biscuit. Fill in your own details, change what you like, then publish.
- The scams and GDPR courses show the official pages they're based on and when those were last checked. They aren't legal advice.
- A certificate to print at the end. Earlier ones are kept when a course is done again.

**Pipelines of your own** (27 December 2026)
- Add pipelines beside the main one, such as New business, Renewals or Tenders, with your own stages. A director does it in Management → Business set-up. ([guide](docs/pipelines.md))
- They hold deals, so one customer can be in several at once. Each deal has a value, an owner, a date, what happens next, and a history.
- See what's open, what's likely to come in, what's past its date, and how many you win.
- Contracts coming to the end of their term are listed, ready to add as renewals.
- The main pipeline works as it did.

**More at the till** (27 December 2026)
- Things followed by batch or serial number can be sold, and go back to the right one if they're returned.
- Fixed: a cash sale could be refunded to a card, which is a known way to steal from a till. No more can go back to a card than was paid by card.
- A sale rung up as cash when it was card can be put right until the till is closed.
- Something bought with cash from the drawer goes under its kind of cost, and its VAT can be claimed back.
- Fixed: scanning straight after pressing an item could add that item again instead of the one scanned.
- On a phone, a button takes you to the basket.
- Fixed: a price rule for everyone, such as trade price, was ignored for less than one of something, such as half a kilo or half an hour. This affected quotes too.

**Social media posts** (27 December 2026)
- Marketing → Social posts: write a post once, see how it fits each network, and plan the month. You post it yourself, with the words and pictures ready to copy or share. ([guide](docs/social-posts.md))
- Posts due today or late show on the Marketing tab and in What needs your attention.
- Links to your own forms say which post and network brought each enquiry.

**Ordering in the customer portal** (27 December 2026)
- Business customers you switch on can order stock from their portal page, at their own prices. You choose the items, and they see stock in words, never numbers.
- Orders arrive in the Customer inbox. A person confirms each one, and it becomes a sales order with stock reserved. Or say no, and they see why.
- Biscuit works the price out again. If it's changed, you see both and choose.
- It warns you if their delivery address changed in the last 14 days, their email changed, or they sent the same order twice.
- Customers see their orders from the last 12 months, with tracking, and can order again.
- Still experimental: use made-up customers for now. Deploy your portal again to use it.
- Fixed: two computers collecting the same answer from the portal at the same moment showed it twice.
- Fixed: if two computers saved different records with the same ID, team sync sent them back and forth every minute.

**Two people changing one customer** (27 December 2026)
- When two people change different details of the same customer while apart, such as a phone number and a gate code, Biscuit now keeps both instead of asking which version to keep. It still asks if they changed the same detail, or details that belong together, such as an email address and the consent given for it. Everyone needs the new version: a computer still on an old one may ask as before.

**A till, for selling over the counter** (27 December 2026)
- Scan or pick, take cash or use your own card machine, print or email a receipt, and give refunds. Switch it on in Management → Business set-up. ([guide](docs/till.md))
- Count up at the end of the day, and Biscuit puts that day's sales and VAT in your books. The VAT return says if a till hasn't been closed.
- Stock items can have a shop price, VAT included. Price rules work at the till.
- Card machine payouts can be matched to a day's takings in Bank, with the fee worked out.
- Moving stock is much quicker once there's a long history.

**Messages with customers and suppliers** (27 December 2026)
- Share a channel with a customer or supplier (experimental). They read and answer on a private page, with files, and no app or password. ([guide](docs/messages.md#channels-with-customers-and-suppliers)) **If you have a customer portal, deploy it again first** ([how](workers/customer-portal/README.md#deploy)), and reload Biscuit on every computer.
- Suppliers can have their own page, with the purchase orders you've sent them.
- Automations now run on any of your team's computers that's open, not only the one that switched them on. Private channels' stay on one.
- Catch up lists what people said they'd do, to turn into tasks.
- Choose how long messages are kept, for the whole team or one channel. They're still kept for good until you do.
- Quotes, orders and purchase orders show what's been said about them. You can link sales orders and things waiting to be agreed.
- The quick search (⌘K or Ctrl K) finds everything your role can open: invoices, quotes, jobs, orders, tickets, documents and messages.
- Fixed: a letter could go missing when typing a / shortcut very quickly.

**Ordering in the customer portal, part 2 of 3** (27 December 2026)
- The portal can show a customer a list with their own prices, work out what their order comes to, and take it. Biscuit can't offer or collect orders yet, so nothing changes for your customers.
- A form never has a price in it. If a price, item or VAT rate changes after they check, nothing is sent and they're shown the new one.
- Orders wait where older versions of Biscuit can't find or delete them.

**Fixes from a second round of two-person testing** (27 December 2026)
- Fixed: when two people recorded the same thing being made while one was offline, the parts came off stock twice. It now happens once. A delivery check passed or failed on two computers had the same fault. If you've already had this happen, count the stock.
- Fixed: extra tools given to a department in Department Tools only showed on the computer that gave them. They now reach the whole team. Only the MD and IT can change them.
- Fixed: when a call was being written down, the last thing said could be lost. Chrome can stop without marking the last sentence as finished, and Biscuit only kept finished ones.
- Best calls: names in a pasted transcript are taken out even when no customer was chosen for the call.
- Corrected: the guide said that stopping sharing a call takes the words out of the shared space. It takes them off your colleagues' Biscuit, but the files already in the space keep them. Biscuit now says so before you share, and afterwards.
- Making: parts that are on the shelf no longer show as short after some went wrong. It says they aren't kept yet, with a button to keep them.
- When two people change the same thing being made, or your own fields on one record, the choice is shown in plain words.
- The Backups window's close button has a name for screen readers.

**Orders, VAT and portal fixes** (27 December 2026)
- New: **New sales order** on a customer's panel, for an order without a quote. The form existed but no button ever opened it. It uses the customer's own prices, and anything over your approval limits has to be a quote instead.
- New: stock items can say what VAT they're sold with (Procurement → Live Stock Levels → Edit). Quotes and orders start with it.
- Fixed: an order with no VAT rate saved, such as one from an old version, would have been invoiced with 20% VAT, even by a business that isn't registered for VAT.
- Fixed: pressing **Make sales order** twice could make two orders. Stock is now reserved and the order saved together, or not at all, and two orders raised at the same moment can't replace each other.
- Fixed: Biscuit told the customer portal to delete anything it didn't recognise. If someone was using an older version, something a customer sent could be lost. It's now left for a newer one.
- Fixed: customers added by import could be given an account number another customer already had. Ones already doubled up aren't changed.
- Fixed: a loyalty reward couldn't be given to one of two customers with the same account number.

**Subscriptions sold to people** (27 December 2026)
- UK rules for these start on 1 January 2027. For services at one price, Biscuit writes a page where someone subscribes and can later end it, and the emails they have to be sent. ([guide](docs/subscriptions-for-people.md)) **If you have a relay, deploy it again first** ([how](workers/webhook-relay/README.md#deploy)).
- Billing starts the day they subscribe. Once they have, the terms can't be changed.
- Lists what's to be sent and by when, or sends it for you while Biscuit is open. Works out the refund if someone changes their mind in time.
- Before charging a subscriber's saved card, Biscuit checks whether they've ended it.

**Forms for your team** (27 December 2026)
- Make a form from any board: a van check, a purchase request, an accident report. Each one sent becomes an item there. ([guide](docs/team-forms.md))
- People can fill one in without being able to open the board, and it works on a phone. Questions can depend on earlier answers.
- Ask up to five people to agree it, one after another, with extra steps for bigger amounts. Nobody can agree their own, or agree twice.
- If answers are changed after they were sent or agreed, Biscuit says so.

**Promo codes and loyalty** (27 December 2026)
- Promo codes (Quotes → Prices and bundles): a percentage off, or a price for one item, on quotes with the code on. Set dates, a least spend, how many times it can be used, and once for each customer. See how much each one brought in. ([guide](docs/prices-and-bundles.md#promo-codes))
- A code for everything also comes off lines typed by hand, such as labour. What it takes off doesn't need approving.
- Loyalty (Marketing → Loyalty): customers who've paid you enough earn a code of their own that works once. Set how much in Management → Business set-up. ([guide](docs/loyalty.md))

**Competitors and referrals** (27 December 2026)
- Say who else a customer is talking to on their panel, under **Up against**. If a director has written notes on that competitor in Management → Business set-up, they show there. ([guide](docs/competitors-and-referrals.md))
- When a quote is turned down, record why and who they chose. It can be filled in later.
- Won and lost (Quotes): how many quotes you win, why the rest are lost, and how you do against each competitor.
- Referrals (Marketing → Referrals): who sent you each customer, what those customers have been invoiced, and who's owed a reward. Set the reward in Business set-up. Biscuit keeps a note once it's given; it doesn't move money.

**Targets and orders show what really happened** (27 December 2026)
- Fixed: Sales this month, on the pipeline, counted a customer as a sale whenever their record was edited, lost sales once the order moved on, and compared every call ever logged with this month's sales.
- Fixed: Management → KPIs & targets worked out money as £1,250 for every deal, and counted all time against a daily, weekly or monthly target. Any figures it showed for money were wrong.
- Fixed: a target the MD set for a department was saved for the MD, so nobody's screen used it. Those old ones now show as Whole business. Delete and set them again if they were meant for a department.
- Fixed: Orders, in Customer Services, made up order numbers and values from the customer list. It now shows the real orders from Operations.
- Fixed: Customer Services showed answer-speed, ticket and refund limits that nobody had set.
- Fixed: a sales order's announcement always said it was by the Managing Director. It says who raised it.
- Sales, value, calls and tickets are counted from your records, once each. Targets can be for a person, a department or the whole business, show in Employee Hub, leave out bank holidays, and are shared by team sync.

**Charge a saved card for repeat invoices** (27 December 2026)
- For business customers: they pay one invoice by a link that says what they're agreeing to, and Biscuit can charge that card for the next ones. By a button, or by itself if you tick it. ([guide](docs/card-payments.md#charging-a-saved-card-for-repeat-invoices))
- Each invoice is charged once, never for more than they agreed to, and a card that's turned down waits for you. Your Stripe key needs two more permissions.
- Repeat invoices ask who's buying. New UK rules for selling subscriptions to people start on 1 January 2027, so Biscuit doesn't keep a person's card.

**Your own fields** (27 December 2026)
- Add your own fields to customers, jobs, stock and suppliers in Management → Business set-up. ([guide](docs/your-own-fields.md))
- On customers they work in groups, automations, sales steps, website forms, imports and downloads. A renewal date coming up can start a reminder by itself.
- A job can need one filled in before it's finished.
- Removed: two unfinished IT screens that nothing opened, for custom fields and automations. Neither did anything.
- Fixed: two people adding a supplier at the same time could overwrite each other's.

**Fixes from two people testing on Microsoft 365** (27 December 2026)
- Org Roster: a Team Leader or above can be chosen as someone's manager straight away. You had to raise their clearance level as well, and nothing said so.
- Org Roster: Customer Services is in the list of departments when you add someone.
- When two people change the same thing, a colleague's version shows their name as well as their email.

**Try two versions of a website form** (27 December 2026)
- Show each version to about half your visitors and see which brings in more enquiries. No cookies. ([guide](docs/marketing.md#trying-two-versions-of-a-form)) **If you have a relay, deploy it again first** ([how](workers/webhook-relay/README.md#deploy)).
- Biscuit only names a winner when the gap is much bigger than chance usually makes, so checking every day doesn't fool you.

**Automations that split** (27 December 2026)
- Send people two ways depending on what they do, such as thanking those who accept a quote and reminding those who don't. ([guide](docs/marketing.md#automations))
- A split can wait for something to happen: the yes side runs as soon as it does, and the no side when the time is up.
- Checks can also ask if someone accepted a quote or turned it down, paid an invoice, bought, or got in touch.
- If a quote is deleted or replaced, a split stops instead of sending a reminder about it.
- A new starting point: **Thank or remind after a quote**.

**Biscuit Intelligence** (27 December 2026)
- Calls can be written down as they happen, on your own computer, with who said what. Or bring in a transcript from Teams, Zoom or a phone system, or a recording.
- Each one is marked on your own scorecard, with links to the words behind every mark, coaching, and what each side said they'd do.
- During a call: what you haven't asked yet, and what to say when price or a competitor comes up.
- Deals at risk, which also lower the lead score, with the reason.
- A library of best calls with the customer's details taken out, and training made from them.
- For managers: scores over time, what to coach, and whether better calls lead to sales.
- Private to your computer unless you share a call, and deleted after 90 days unless you change that. See [call-intelligence.md](docs/call-intelligence.md).
- Call recordings now have you on the left and the other person on the right.
- A call's length no longer includes the time spent saving its recording.

**Making things** (27 December 2026)
- New Making screen: recipes, what's being made, what's short, and a timetable. ([guide](docs/making.md))
- Starting something keeps its parts. Recording some made takes the parts off stock, puts the finished ones on, and gives them to customers waiting.
- See what each one really cost: parts, time and the ones that went wrong.
- What's short counts parts inside parts, and drafts a purchase order for each supplier.
- Batches can be followed from a part into what it was made into, and on to who had it.
- Stock can be counted in parts of a unit, such as 2.5 kg. Before, a count was rounded to a whole number.
- Removed: an old bill of materials screen that nothing opened.

**Sales territories** (27 December 2026)
- Give postcodes or places to people in Management → Business set-up. New leads from your website forms and imports go to whoever covers them. Off until you add some. ([guide](docs/territories.md))
- With several people on one territory, a lead goes to whoever has the fewest open. Anyone on leave today is passed over.
- Share out customers you already have, after seeing who'd go where.
- Website forms: a ready-made postcode question, and enquiries say who they're with.
- Fixed: changing a customer's account manager left the last person able to see them on their own computer, and getting the credit when they paid.

**CIS tax in the cash forecast** (27 December 2026)
- Cash coming up, and "Will I run out of money?", now count the CIS tax you've held back from subcontractors, on the date HMRC wants it. That includes tax on bills waiting to be paid, which the forecast only counted in part.
- "What do I owe HMRC?" says if CIS tax looks late, as it did for PAYE.

**Sales steps** (27 December 2026)
- Choose what has to happen before a customer moves to each stage, such as a visit booked or a budget confirmed, in Management → Business set-up. Off until you add some. ([guide](docs/sales-steps.md))
- Biscuit checks what it can see, such as calls, visits, quotes and signed contracts. Someone ticks the rest.
- Skipping needs a reason, and someone senior enough to agree. Requests go to Management → Approvals.
- The board, a logged call and automations follow the same steps. An order still moves a customer on, and any steps missed go in the audit log.
- Fixed: a customer's panel kept showing their old stage after they'd moved, Callback was missing from its list of stages, and an MD had no Pipeline button to get back to the board.

**Ask about your money could be wrong once there was a payday** (27 December 2026)
- "Will I run out of money?" left out wages, PAYE and pensions waiting in Payroll, so it could say you were fine when Cash coming up said you weren't. Both now use the same forecast.
- "Do I owe HMRC anything?" said there were no bills to pay, whatever you owed. It now adds up PAYE, CIS and VAT so far, and says what it leaves out.
- "What do I owe?" includes unpaid wages, PAYE and pensions.
- "How much did I invoice in November?" is understood.
- Escape closes the shift form in the rota.

**Small fixes from testing on the live site** (27 December 2026)
- Boards: Escape closes an item while you're in one of its boxes. If you'd changed that box, the first press still undoes the change.
- Paying a bill: the suggested bank reference is the invoice number, without a cut-off `[PO: Di` on the end.
- Bank details on hold: the message and guide name the screen as it is now, Finance → Money out → Bills to pay.

**Security** (audit of 27 December 2026)
- Webhook relay: Cloudflare's request logs are now turned off in the set-up file. They could keep visitors' IP addresses, and customers' emails from unsubscribe links, for up to 7 days. **If you have a relay, add the setting and deploy it again** ([how](workers/webhook-relay/README.md#deploy)). The privacy notice now says Cloudflare can restore deleted relay data for 30 days.
- Own servers and folders: a signed change now names the space it was written for, so one can't be copied into another space and pass as genuine. Don't rename a shared space's folder; create a new space instead.
- Own servers: a file with an unreadable name no longer stops a space or your backups from loading; redirects aren't followed, so a backup can't be sent on to another server; an address with a username and password in it is refused, and taken out of storage if it was saved before.
- Own servers: the nginx example in the guide stopped old backups being tidied and forged files being set aside, and refused backups over 1 MB. **If you copied it, update yours** ([own-storage.md](docs/own-storage.md#2-let-biscuit-reach-your-server)).
- Google backups only ever go to a folder you own. Biscuit found its folder by name, so once team sync was allowed, someone could share a folder with the same name and a new browser could have sent its backups there. A remembered folder is checked too.
- The cross-site check and security headers can't be skipped by adding a prefetch header to a request.
- An email address with `?bcc=` hidden in it can't add a recipient to an email that opens in your mail app.
- A device's signing key is left out of backups and kept through a restore. Restoring used to replace it with a dead copy, which stopped team sync through folders and servers.
- A malformed record from a colleague can't crash everyone's screens, and record IDs that name built-in object parts are refused.
- Wrong passcodes on the screen lock are counted across reloads.
- Printed quotes escape every value. Profile and training links must be https.
- Unsubscribe links are signed, so forged ones can't use up the webhook relay's storage. Links already sent still work, up to 100 a week.
- Companies House lookups are for Biscuit's own pages, with a limit per address, and errors no longer describe the server's key.
- A tighter Content-Security-Policy: named Google services only, and no pictures from other sites.
- The experimental LAN relay needs a token, checks where browsers come from and listens on one computer by default; its built-in TURN password is gone.
- An automation's email goes only to the address you were shown when you approved it. If it has changed since, you check it again.
- Calendar event IDs can't lead a request anywhere but the calendar.
- Removed two unused screens that claimed single sign-on and protections Biscuit doesn't have.
- Builds use Node 24, and the GitHub Actions they run are pinned to exact versions.
- Removed unused Microsoft export and calendar code that skipped the spreadsheet formula and privacy rules.

**Fixed**
- **Finance's Companies House check called companies in administration, receivership or a voluntary arrangement “clean”.** It only looked for dissolved, liquidation and insolvent. Any status other than trading normally now counts and puts them on credit hold. Ones checked before show the right status in Finance → Money in → Credit control, but aren't put on hold until you press **Check again**.
- Removed a made-up line saying every customer had been vetted at Companies House. It was in a history panel that no button opened, so nobody will have seen it.
- Notes on a customer or deal: a second note added without closing the panel wiped the first. Notes added during a call, or by a colleague while the panel was open, could be lost the same way. Notes already lost can't be brought back, except from a backup.
- Layout: the main menu in the full view fits on one line instead of squashing labels onto three, and the top bar no longer runs into itself. Finance's 17 tabs are now five groups (Dashboard, Money in, Money out, Bank and planning, Books and tax). Received Invoices & Payables is now Bills to pay.
- People in Procurement had no Procurement button in the full view's menu, so they couldn't get back to it after opening something else.
- Card payments: if the tab closed just after a card was charged, the invoice stayed unpaid and could be charged again. Biscuit now finds these at Stripe, asks before recording them, and won't charge a card again for an invoice with one waiting.
- Invoices: the list fits on the screen instead of scrolling sideways, and scrollbars match the dark screens.
- Leaving the sample business with Biscuit open in two tabs could wipe your real workspace's settings: who it belongs to, the relay connection and your preferences. Records weren't touched. The same could happen when removing your data from a computer.
- Card payments and card links work on new Stripe accounts. Stripe had retired a setting Biscuit sent, and some accounts have Stripe's Managed Payments on by default. Biscuit now asks for one fixed version of Stripe's API, so every business gets the same behaviour. Checked against a real Stripe sandbox.
- Finance → Take payments (was Receive Incomings) shows what each customer's invoices say they owe. It went by the deal value on the customer's record, so someone owing £288 could show as £0.
- A payment goes against the invoice you picked. With two unpaid invoices for one customer, either could be chosen.
- Paid by bank and card payments show the invoice's own amount and VAT in the transactions list, not the deal value or a flat 20%.
- The Finance tabs fit on the screen, and each tab opens at its own work instead of below the summaries. Those, and your bank details, are on the Dashboard tab.
- Phone payments (MOTO) can be switched on and off while Stripe is connected, without pasting the keys again.
- Scam check: the listening section stays open after the speech download, and when listening stops. It used to fold shut, hiding what had happened.
- Marketing results counted a credit note as money paid.
- The preview of an automation's marketing email ended with a blank address in its unsubscribe line. The email sent was right.
- Team sync: someone who signs in with only a name takes over the entry their business made for them. They used to be on the roster twice, so an expense claim or anything else sent for them to approve never reached them.
- Team sync: two undated entries for one person no longer overwrite each other over and over, which could also clear their manager.
- Your own copy of Biscuit: choosing Google or Microsoft sign-in when it isn't set up brings you back to your own address, not the server's internal one.
- Phone card payments: if the connection drops and you try again while Stripe is still working on the first try, it's no longer treated as a decline, which could have led to a second charge. If Stripe has a fault, Biscuit says to check your Stripe payments before trying again.
- **Record Outgoing** in Finance said it was recorded in the ledger, but wasn't, and always assumed 20% VAT. It now goes in the ledger, and asks what it was for and what VAT it had. Ones recorded before this aren't in the ledger. If their bank lines weren't imported and posted either, add them.

**New**
- Company details: look a customer up at Companies House from their panel, Finance or when adding them. See whether it's trading, about to be struck off, late with its accounts, newly set up or renamed, with its trade and registered address. Empty details are filled in; nothing you've typed is replaced.
- Quick actions (More → Quick actions): type `/` and a word in almost any box, and Biscuit writes the text with the customer's details in it. They can ask questions, pick from lists, do sums, change what they say, fill in other boxes on a form, and add a note or task. Share them with the team, and see which get used. A free extension uses them on other websites. This replaces Template Vault, which could only be read. See [quick-actions.md](docs/quick-actions.md).
- Write an email from a customer or deal, sent from your own Gmail or Outlook and added to their notes. Emailing someone now counts as being in touch in their lead score.
- Contracts can be signed in the customer portal (experimental): the customer types their name and a code you give them by phone, and nothing changes until someone at your end confirms it. **Deploy your portal again first.** Not for deeds. See [contracts.md](docs/contracts.md#ask-a-customer-to-sign-on-their-own-device).
- Prices and bundles (Quotes → Prices and bundles): prices for chosen customers, for bigger orders or between two dates, and stock items sold together. Quotes fill them in and keep them right as the quantity changes. A bundle is one line for the customer, and its parts are reserved, picked and refunded as themselves. **Approval:** lowering the price of a stock item now counts as a discount, so it can't get round your discount rule. See [prices-and-bundles.md](docs/prices-and-bundles.md).
- Documents (Tools & Analytics → Documents): keep small files, link to the rest in your own Drive, OneDrive or SharePoint, and be told before insurance or a certificate runs out. See [documents-and-handbook.md](docs/documents-and-handbook.md).
- Staff handbook (Employee Hub → Handbook): how things are done, for your team only, with a record of who's read the pages that matter.
- Hiring (Employee Hub → Hiring, starters & compliance → Vacancies): a page to apply on, applications scored side by side, interviews, letters to start from, and hiring someone straight onto a starter's checklist. Applications stay on one computer, never become customers, and are deleted when their time is up. Biscuit points out questions that can break equality law. See [recruitment.md](docs/recruitment.md).
- Customer inbox (Customer service → Inbox): enquiries, chats, bookings, tickets, portal answers and unhappy surveys in one list, longest wait first. Give each to someone, reply from your own mailbox, and see what's happened with that customer before. Biscuit can't read your mailbox, so you add what they write back. See [customer-inbox.md](docs/customer-inbox.md).
- Messages: channels, replies, mentions, reactions and direct messages inside Biscuit, in the menu for everyone. Link a customer, invoice, quote, job, ticket or purchase order to a message and it shows how that record stands now; customers, invoices, jobs and tickets show what's been said about them. Private channels and direct messages are encrypted, so others who can open your shared folder can't read them. Also calls with cameras and screen sharing for up to 6, files, voice and video clips, documents written together, `/` commands, automations, bots for your own programs, a catch-up, search, tasks from messages and pop-ups. Your own free relay makes messages arrive in a second or two; deploy it again if you have one. See [messages.md](docs/messages.md).
- Appraisals (Management → Appraisals): look back on goals, agree new ones, and give each person a PDF to sign. They stay on the manager's computer and are never shared by team sync; a locked file passes them to a new manager. The 1:1 form now says who can read those notes. See [people-and-management.md](docs/people-and-management.md#appraisals).
- Bank statements from a folder: choose a folder once in Bank Reconciliation, save your bank's CSV or OFX files there, and Biscuit brings them in and matches them. It asks about each new layout first, and about files that look like payments you already have. Chrome and Edge only. ([how](docs/bank-matching.md#from-a-folder))
- Warehouse: shelves across buildings and vans, scanning by camera or USB scanner, printed labels, batches, serial numbers and expiry dates, and tracing a batch to everyone who had it. Picking says when it's the wrong item. Deliveries and dispatches now go through completely or not at all. Biscuit's pages may now ask to use the camera, only when you press Camera. See [warehouse.md](docs/warehouse.md).
- Corporation Tax in Tax & HMRC is now a rough estimate from the profit in your ledger for your own year, with the right rates, and only for limited companies. It charged 25% on everything over £50,000, on money in less money out with VAT in it. Several labels there and on the printed profit and balance sheet claimed more than they should, and now say what they are.
- Payroll (Finance → Payroll, or Money → Wages and PAYE): add each payday's totals from your payroll software. The whole cost goes in your profit, and you can see what's still owed to staff, HMRC and the pension, and when. It replaces recording wages one person at a time, which never reached the ledger. **Totals are in the ledger, so anyone you share the books with can see them.** ([how](docs/payroll.md))
- Removed: Tax & HMRC's PAYE figures. They were a flat 20%, 8% and 15% of recorded wages, whatever people's tax codes, and could be badly wrong. What's owed now comes from the paydays you add.
- Rota (Employee Hub → Rota): plan who's working when, copy last week, publish it to the team and print it. Biscuit won't put someone in two places, and warns about leave, short breaks, too little rest and long weeks. See [rota.md](docs/rota.md).
- Hire (Jobs → Hire): book things out to customers without booking more than you have, see what's late back, and invoice by the day or week, with any late days billed once. See [jobs-and-repeat-invoices.md](docs/jobs-and-repeat-invoices.md#hire).
- Income Tax for sole traders (Finance → Income Tax, or Money): your totals for the tax year so far under HMRC's headings, counted when money is paid or when it's invoiced, with every record behind them. Download them for software that sends quarterly updates. **Biscuit doesn't send them to HMRC, and an accountant hasn't checked the headings yet.** ([how](docs/income-tax.md))
- Follow-up sequences (Marketing → Automations): start one for everyone in a group, or whoever you choose, or have it start when someone comes into a group. It can stop by itself when they buy, book a meeting or get in touch. **Send all** approves the same email for everyone waiting. There's a ready-made one with three emails and a call.
- Contracts: write one from your own clauses, lock it, sign it on screen or keep the signed copy, compare versions, and be told before one renews by itself. Staff contracts never leave the computer. See [contracts.md](docs/contracts.md). It replaces an unused signature screen that nothing could open.
- Customer groups (Marketing → Groups): save who you want to reach as rules, such as people who haven't bought for six months, and send them a campaign or download the list. Who's in one is worked out each time. The Customers list can be narrowed to a group.
- Webhooks (Marketing → Automations → Tell other apps): send a signed message to Zapier, Make or your own code when a customer is added, a quote is sent or accepted, an invoice is issued, paid or overdue, or a ticket is opened or resolved. Off until you switch one on, and you see exactly what's sent. **It needs your webhook relay: if you already have one, deploy it again.**
- Ask about your money (Money, or the Finance dashboard): type a question such as “who owes me the most?” or “what did I spend on fuel last month?”. Biscuit works out the answer from your records and says what it counted. It works in any browser. In Chrome on a capable computer, the browser's own AI can help with wording Biscuit doesn't recognise; it only sees the question.
- Suppliers' bills in other currencies: log one in any of 20 currencies at the rate for its date. When it's paid, say what left your bank and Biscuit records the exchange gain or loss. A bank line close to the amount is suggested as a match.
- Services bought from abroad: the reverse charge now goes in the right boxes of the VAT return (1, 4, 6 and 7).
- Help articles (Customer Services → Help articles): write answers once, on a page of your own that customers can search. See how often each is opened and whether it helped. A ticket suggests articles that might answer it. No scripts or cookies. **Deploy your relay again** first.
- Customer portal (Customer Services → Customer portal), **experimental, so use made-up customers only for now**: give a customer a private page with their own quotes, invoices and visits. They sign in with a single-use link by email, with no password, and you can see and remove each device. It runs on your own free Cloudflare account ([design](docs/customer-portal.md), [set-up](workers/customer-portal/README.md)). Changing a customer's email removes their access. They can say yes or no to a quote, which a person here confirms, send a message, which becomes a ticket, pay an invoice by its Stripe link, and ask for a new sign-in link. **If you set the portal up already, deploy it again**, and send customers a new link to use these.
- Your accountant can look at the books (Finance → For Your Accountant): save one locked file, and they open it at biscuitcrm.app/accountant with a code. They need no account and can't change anything. They can send back questions and suggested entries, and you decide what goes in the ledger.
- Stripe's fees: card payments wait in a Stripe balance until they're paid out. When the payout is on your bank statement, Biscuit suggests the payments it covers and records the fee as a cost.
- Subcontractors and CIS (Finance → CIS): tick **Subcontractor, under CIS** on a bill, and Biscuit works out what to hold back on the labour, what to pay them and what HMRC is owed. Each tax month has the figures for your return and a statement for each subcontractor. If you're the subcontractor, enter the tax your customer kept when you record their payment. Returns and verification are still done with HMRC.
- Domestic reverse charge on a supplier's bill, in both boxes of the VAT return.
- Say what a bill, bank line or outgoing was for (rent, insurance, fuel and so on), so budgets and profit and loss are split by kind. Biscuit remembers the last kind for each supplier.
- Reports (Finance → Reports): profit and loss or a balance sheet, by month, quarter or year, or against the same dates last year, to download.
- Marketing → Results: follow people from opening your form or booking page, to enquiring, to buying, for 30 days, 90 days or all time, and see which link, campaign or website they came from. No cookies, and nothing kept about visitors. **Deploy your relay again** to start counting.
- Links to your form and booking pages in campaign emails say which campaign they're from, so an enquiry through one counts for it by itself.
- Sales forecast (Quotes → Sales forecast): what's agreed, what's likely and the most it could be, for this month and the next two. It goes by how often your own quotes are accepted, and says so when there aren't enough to tell.
- Surveys (Marketing → Surveys): ask customers how a job or order went, by a link of their own. Answers show on their record, and low scores are flagged for a call. If you have a webhook relay, deploy it again first.
- Accepted quotes can be booked as a job. The invoice is exactly what the customer agreed, and the quote can't be billed twice.
- Repeat visits: a job can say how often to go back, and the next visit is booked when one is finished.
- Equipment (Jobs → Equipment): customers' and your own, with a service schedule, warranty and history. Finishing a service job sets when it's next due.
- Delivery checks: hold what arrives until someone has passed it. What fails comes off stock, and off the purchase order if it's going back.
- Jobs: book work at a customer's address for a person and a time, with a warning if they're already busy or on leave. On the day, add photos, hours, materials and the customer's signature. Materials can come out of stock, managers see what the job made, and **Bill a job…** in Invoices turns it into a draft.
- Repeat invoices (Invoices → Repeat invoices): subscriptions, retainers and service plans by the week, month or year. Biscuit makes a draft for each one due, for you to check and send.
- Fill in an expense or a supplier's bill from a photo. It's read on your own computer, free, and nothing is sent anywhere. Check what it fills in.
- Time (Employee Hub → Time): a timer or typed hours for customers' work, and **Bill time…** in Invoices turns what's unbilled into a draft invoice.
- Budgets (Finance → Budgets): a monthly amount for each kind of income or cost, against what happened.
- Card links on invoices: with your own Stripe account connected, customers can pay an invoice by card, once. The link goes in the invoice email, and Biscuit records the payment when Invoices is next opened. Your Stripe key needs two more permissions: Payment Links (Write) and Checkout Sessions (Read).
- Expenses and mileage (Employee Hub → Expenses): claim what you paid for yourself, with a photo of the receipt, and business miles at HMRC's rate for that date. A manager approves it, and it waits with the bills to pay, where the bank statement can match it. Possible repeats are pointed out.
- Assets (Finance → Assets): put vans, machines and computers on the balance sheet, charge depreciation month by month, and record a sale. The earlier register couldn't be opened from any menu.
- Cash flow (Finance → Cash Flow): the next 13 weeks from unpaid invoices, bills and your regular payments, and the lowest your balance is likely to get.
- For your accountant (Finance): a trial balance and every ledger entry for a period, to download.
- Meeting booking: tick **Let people book a meeting** on a website form for a page where they choose a free time. It can use your Google or Outlook calendar, leaves out bank holidays, takes each time once, and lets them cancel. Each booking becomes an enquiry. If you have a webhook relay, deploy it again first.
- Live chat for your website: tick **Live chat too** on a website form and add one line to your site. Visitors can chat while someone in Biscuit has said they're here, and get the form the rest of the time. Each chat becomes an enquiry with everything that was said. If you have a webhook relay, deploy it again first.
- Skills and qualifications (Management → Workload): what each person can do and when it runs out, with training passed in Biscuit counted by itself. **Can we take this on?** now checks that the people who are free can do the work.
- Estimates and departments (Management): how long finished work took against its estimate, what's already gone over, and departments side by side. Time can be recorded on a task or a board item.
- What needs your attention (Dashboards): late payers, quotes going cold, late tickets and projects, jobs left open, low stock and overloaded people, each with why and what to do. Fixed rules, not AI, and nothing leaves the computer.
- Boards: work that repeats every week or month, and choices such as Approved that only a manager can make, with a record of who did.
- All projects (Boards): every project from every board on one page, the ones needing attention first and why, with progress and linked costs against budget.
- Automations on a board: when a choice changes, a date comes up or an item is added, tell someone, add a task, change the item or add to another board. They run while Biscuit is open on the computer that switched them on.
- Apps (Boards → New board): describe what you need, such as looking after your vans, and get a few linked boards and a dashboard to change as you like. Items on linked boards show from both ends, so a van lists its repairs and what they've cost.
- Boards: comment on an item and mention colleagues with @, and see a board as a roadmap with bars from start to deadline, grouped by stage, person, sprint or release.
- Ticket targets (Management → Business set-up): how quickly customers' tickets should be answered and sorted out, by priority, counted in your opening hours. Record a reply, stop the clock while you wait for the customer, and hand a ticket to someone else. Whoever has it is told as time runs out, then their manager, then directors.
- Dashboards: put sales, profit, what you're owed, stock, jobs, boards and how full the team is side by side, and make charts from any board. Money only shows for people who can open Finance.
- Boards: keep track of anything, with the columns your work needs. Start from ten templates, such as vehicles, recruitment, building sites or a bug tracker, and work as a table, cards or by date.
- Workload (Management → Workload): how full each person's weeks are from jobs, tasks and boards, with leave and bank holidays taken out, and whether there's room for new work by a date. Tasks can now say how many hours they should take.
- Encrypted backups (Backups → Encrypt my backups): a passphrase or a printed recovery key opens them, and nothing else does. It isn't switched on until both have opened a test backup. While it's on, customers aren't copied to the Google Sheet unless you ask for that.
- Restore from a file: a downloaded backup can be opened again from Backups, including ones made before.
- Website forms (Marketing → Website forms): build an enquiry form, put it live as its own page or inside your website, and each enquiry becomes a lead. Someone filling it in can't change a customer you already have. It needs the webhook relay; if you have one, deploy it again.
- Scam check, for everyone: check a saved email or pasted message for signs of a scam, and get quick advice when a call feels wrong. Nothing checked is sent, saved or opened. Listening for warning signs is optional and only works where the browser keeps speech on the computer.
- Two people for supplier bank details (Management → Business set-up → Paying suppliers): whoever enters them can't be the one who confirms them. It needs team sync, and is off until you turn it on. Only the person who turned it on can turn it off, and on a shared folder or your own server they say whose computer is whose.
- Finance → Payables → Pay by bank file: pay supplier bills with a Standard 18 or CSV file. A supplier's new or changed bank details are on hold until you've confirmed them. The earlier Bacs screen couldn't be reached from anywhere in Biscuit, and had no such check, so it's gone.
- Incoming call pop-ups say that caller ID can be faked, with a button for when a call feels off.
- Setting up the relay: one script makes the keys and hands them to Cloudflare, and the steps now warn that Cloudflare can name your public address after your email.
- Lead scores: each open lead is hot, warm or cold. Hot means they've had the price, said they'll order and have no objections, recorded on their panel or after a call, or they've accepted a quote. Warm and cold come from points, with the reasons listed (calls, quotes, past purchases, where they came from, how long since you last spoke). The warmest are at the top of their pipeline column and of “Not bought yet”, and an automation can start when a lead becomes hot.
- Automations (Marketing → Automations): when a customer is added, moves stage, gets a quote and so on, work through steps you choose: wait, check, email, add a task, move stage. Three ready-made ones to start from. You check each email before it goes until you say otherwise, and marketing emails follow the same consent rules as campaigns.
- Employee Hub → My goals: staff see the goals and 1:1 actions their manager set, update their own progress and tick off actions that are theirs.
- After a call, choose a next step (call back, send a quote, email information, not interested): Biscuit adds a task on the task board for the next working day or a date you pick, and moves early-stage contacts along the pipeline. The outcome suggests the usual step.
- Screen lock (Backups → Screen lock on this computer): after 5 to 60 minutes with no activity, lock behind a passcode or sign out. Five wrong passcodes sign out; the lock survives a reload and covers every tab. The passcode is kept only as a salted hash on this computer.
- Team sync shares staff, call logs, quotes, approvals, training, 1:1s, goals, whiteboards, XP awards and tasks. Links to customers and people are shared by a permanent ID and turned back into each device's own number, so a manager on another laptop sees the quote waiting for them. The same person added on two devices is matched by email and kept once.
- Help and support in IT Helpdesk and Management (MD): report a problem or suggest an improvement on GitHub with safe details filled in, or report a security problem privately. Issue templates for problems and ideas.
- Each business can use its own HMRC application (an in-house application from the HMRC Developer Hub) to file real VAT returns; Biscuit's own stays on the sandbox. Credentials are checked with HMRC and kept encrypted in an HttpOnly cookie.
- Levels: staff 10, team leaders and assistant managers 5, managers 5, directors 5 (new Assistant Manager position). XP only from real work, training and manager awards; each item pays once (#71).
- Ticker rebuilt for announcements (by position: team, department, company), wins, level-ups and promotions, with pinning (#71).
- Training area in the Employee Hub, linked to compliance reminders (#71).
- Management tools by position: team overview, 1:1s, goals, XP awards, approvals inbox, announcements, business set-up (#71).
- Business set-up for any shape of business, with approval rules for quotes and purchase orders and the kinds of order you take (#71).
- Quotes screen: approval, send, accept, revise, then invoice or sales order (#71).
- Whiteboard canvas with connectors and drawing, per team, department or company (#71).
- Import suppliers and quotes from CSV; staff import now keeps emails, managers and positions, and puts Procurement and Customer Services staff in the right department; re-importing skips duplicates.
- Card payments through each business's own Stripe account (#64); clearer team sync messages (#65).
- Your own storage: backups and team sync through a local or network folder (Chrome and Edge) or your own WebDAV server, and use without a Google or Microsoft account (#66).
- Signed changes for folders and WebDAV: each device signs what it writes, unsigned or forged files are refused, and "Devices writing here" shows who is writing (#67).
- Opt-in test against a real WebDAV server or NAS (`tests/realServer.test.ts`) (#68).
- Share the accounts (Tools → Team sync, Finance or the MD): ledger entries and bank lines reach every device in the space, so VAT returns and accounts are right wherever a sale or payment was recorded. If two people record the same thing, it counts once.
- Sign in with your own server (Nextcloud, NAS or other WebDAV), on a copy of Biscuit you run yourself. The server checks who you are; no Google or Microsoft account needed.
- Look around with sample data, from the sign-in page: a made-up business you can try anything in, without signing in. It has its own storage in the browser, can't be backed up or shared with a team, and is deleted when you leave.
- The setup checklist now leads from your business details to your first customer and first invoice, highlights what's next, and leaves out steps that don't apply to you.
- A simple view for people who work alone: Customers, Quotes, Invoices, Money and Tasks, with everything else under More. Bigger text, a bar along the bottom on phones, and no sales ladder, ticker or call targets. It's where someone running a business alone starts; an owner with staff starts on the full view. Switch either way with **More → Show everything** or **Simple view** in the MD console: the records are the same.
- New quotes open with a line ready to fill in, and quotes, invoices, suppliers, the Employee Hub and the helpdesk fit a phone screen.
- A proper front page: what Biscuit does, where your records live, how far to trust it yet and common questions, with the sample business and sign-in at the top. Search engines now get the whole page instead of “Signing you in…”, along with a sitemap, a clear title and a picture for shared links.
- The front page no longer downloads the whole app. That happens once you go in.
- Purchase orders as a PDF, emailed to the supplier with it attached: from your own mailbox if you've allowed sending, or through your mail app. This works for orders typed in as well as ones from a quote.
- Credit notes as a PDF, and an Email button to send one to the customer.
- New customers keep the date they were added.

- Who can approve leave now follows the business set-up (Management → Business set-up): managers, HR or both, with directors and the MD always able to. Teams and managers, matrix and multi-site businesses start with both; a small team starts with HR; a sole trader with neither. If two of them give the same answer at once, the first counts.
- Three guides anyone can read without signing in: free invoicing for sole traders, Making Tax Digital for VAT, and moving from Xero or QuickBooks. Their rules were checked against GOV.UK and HMRC on 26 December 2026.

**Fixed**
- The copy downloaded before a restore, and from Export Full Snapshot, couldn't be restored, and included settings that backups leave out on purpose. It's now an ordinary backup file. If making it fails, the restore stops.
- The webhook relay couldn't be read by a browser, so incoming-call pop-ups and one-click unsubscribe links never reached Biscuit. It now works, and keeps events in storage that suits checking every few seconds. If you've deployed a relay, deploy it again (`workers/webhook-relay/README.md`).
- Calls that rang while Biscuit was closed would have shown as ringing now, and been logged as answered. They show as missed, with the time.
- Nothing is collected from the relay into the sample business, or into another account's records after a switch in another tab.
- If your calendar refused to delete a leave entry, Biscuit forgot the leave anyway and left the entry behind without a word. It now asks before cancelling, and tells you which entry to delete yourself. For declined leave it keeps trying.
- When several bookings were approved at once, the same leave could go into your calendar twice.
- When team sync stopped, because a network drive had gone, the browser needed the folder allowed again, or someone had been taken out of the space, only the Team sync panel said so. A notice now shows on every screen until it’s working again.
- After a browser restart, a team folder picked by mistake couldn’t be changed without allowing it first.
- Phone numbers were cut off on the sales pipeline’s cards. Email and phone now have a line each.
- Business details other than the VAT number stayed on the computer they were saved on, so Finance couldn’t send an invoice, purchase orders had no buyer or delivery address, and marketing emails had no business name. With team sync on, everyone now gets the name, address and bank details Finance or the MD saved.
- A form taller than the window couldn’t be scrolled, so its buttons were out of reach. It scrolls now.
- A declined purchase order still said Draft and offered Approve. It now says Declined, by whom and why, with Ask again. Drafts no longer count as committed spend.
- Invoices didn’t show a supply date, which UK invoices must. There’s now a box for it, filled in from the dispatch date for orders, and the invoice form lists anything else that’s missing.
- Invoices from a business that isn’t VAT registered no longer have a VAT column showing 0%.
- The business set-up only applied on the computer it was saved on, so colleagues worked to Biscuit’s standard approval limits for quotes and purchase orders instead of yours. With team sync on, everyone now gets the set-up a director or the MD saved.
- Someone whose Biscuit hadn’t met their colleagues yet could have their own leave approved automatically. It now waits for a manager.
- A customer could be credited more than they had paid: Biscuit warned but let it through. It now refuses, and says how much is left. If they paid more than Biscuit shows, record that payment first.
- Leave of more than a day ended a day early in Google Calendar. New entries are right; ones already there aren't changed, so cancel and book again if it matters.
- Leave entries in Google and Outlook calendars showed the type of leave and the note, which colleagues can often read. They now only say the person is away.
- Adding a customer: the same one could be saved twice without a word, and blank names, half an email address and words for a phone number were accepted. Biscuit now says what's wrong, and shows who you may already have.
- When Google ended the sign-in, only Team sync said so. A banner now says what's paused, with a button to reconnect.
- Team sync said the accounts weren't shared when it hadn't been able to check.
- Purchase orders always added 20% VAT. They now do so only when the supplier's VAT number is saved.
- With team sync on, a colleague whose own Biscuit had no VAT number would send invoices with no VAT and no warning, even if the business was registered. The VAT number now goes to everyone in the space, and Biscuit warns you if a registered business leaves VAT off a line.
- Invoices from a business that isn't VAT registered were recorded under Other Income, so its accounts showed no sales. Everything invoiced is now recorded as sales, and still kept out of the VAT return. Entries already made aren't moved.
- Team sync said "Syncing…" for minutes when its network drive had gone. It now says within 15 seconds that the drive isn't answering, and that your changes are safe.
- If a network drive wasn't connected, team sync could write to the empty folder left in its place and count those changes as sent. It now stops instead.
- Team sync through a folder: choosing the "Biscuit" folder inside the shared one said there were no spaces, so people could start a separate one by mistake. Either folder now leads to the same place.
- Backups could be put in a folder inside the team folder, where colleagues could open them. Biscuit now refuses that, and stops automatic backups to one already set up that way.
- The clash screen showed internal IDs for linked records. It now shows names.
- A business with no VAT number had 20% VAT added to new invoices and quote lines by default. Only registered businesses can charge VAT, so these now start with none, and Biscuit warns you if you choose a VAT rate without a VAT number saved. If you are registered, check your VAT number is in Finance → Invoices → Invoice settings.
- Buttons on the setup checklist opened screens out of sight further down the page.
- Quotes couldn't be started without a customer, and there was no way to add one from there.
- Customers can be people as well as businesses: only a contact name is needed. The Google Sheets sync no longer mixes up customers who have no email.
- People signing in with only a name were asked for a passcode before they'd seen the app. It's now on the checklist, and asked for the next time they open Biscuit with records in it.
- Anyone who typed your name could open data made without an account, even with a screen lock set: signing out and back in skipped the passcode. Biscuit now offers a passcode and asks for it whenever that name signs in, or when another account claims the data.
- The password for your own server was saved as plain text in the browser and stayed there after signing out. It's now held in memory only, and one saved by an earlier version is removed. Biscuit asks for it again when the page is reopened.
- Backups on your own server went into one folder whoever made them, so colleagues sharing that folder were offered each other's, and one person's backups could push another's into the bin. Each username now has its own folder.
- Team sync wrote everything waiting to go out as one file, and colleagues' devices refuse files with more than 5,000 changes, for good. It now splits them.
- When two people made the same edit, Biscuit filed the settled record as an invoice whatever it was, so someone joining later could receive a customer or supplier in the wrong place.
- With team sync on, an invoice number dropped because two people issued the same invoice could be given to a different invoice.
- An optional link to chip in towards running costs, on the sign-in page and in Help and support. Every feature stays free.

**Fixed**
- Customer Services tickets were only on the screen, so reloading lost them. They're now saved, backed up and shared through team sync, with a history of who did what. Tickets no longer come with a made-up email address and phone number, and a call from an unknown number is no longer put down to the first customer in the list.
- IT tickets stayed on the computer they were raised on, and two computers could give the same number. They're now shared through team sync, with numbers that can't clash.
- HR requests were saved but shown nowhere. Employee Hub → Raise IT / HR Ticket now lists your own requests, and HR can work through them. They're confidential, so they stay on the computer they were written on, with a link to email them to HR.
- Leave requests never reached the approver's computer, so they could only be approved on the one they were made on. They now go through team sync, and the decision comes back. Only the name, dates and decision are shared: the type of leave and any notes stay private.
- Customers whose quote became an order or invoice stayed in the leads column. They now move to Active Sales, and to Logistics when the order goes out.
- Follow-up tasks after a call could be due on a bank holiday.
- "Email Summary" on the Customer Services desk said it had sent an email but hadn't. It now opens your email app with the notes filled in.
- When two people changed the same record through a folder or your own server, the clash showed the colleague's device key instead of their name.
- Discounted prices were rounded to the penny before being multiplied, so an order or invoice could come to more than the quote the customer accepted (31.5p became 32p, or £1.25 over on 250). Prices now keep fractions of a penny, and quotes work out VAT the same way invoices do.
- Refunds: a credit note on a paid invoice now says how much to pay back and waits as a refund until it's paid, instead of being marked settled. Its bank line matches the credit note, so it's no longer offered as a purchase that would reclaim the VAT twice. Returned goods can go back into stock, credit notes can be printed, and credit notes no longer count as money in or out on the Finance dashboard.
- Removed a refund approval window that nothing opened and that recorded nothing.
- Wages recorded in Finance were shared with everyone in the team space and posted, with the amount, on the news ticker. They now stay on the device that recorded them, ones already shared are taken back, and nothing is posted.
- Gift Aid was offered to every business in IT Helpdesk, and switching it on did nothing. It's now offered only to charities and sports or heritage organisations, needs an HMRC charity reference, and then appears in Finance. Gifts need the donor's declaration before they count or export.
- Finance offered to bill a dispatched order again when its invoice had been typed by hand, made from a deal or made by an older version. It now shows the customer's invoices that could be for that order, and one click marks the order as billed on one.
- Backups and team sync no longer share one folder setting. A backup could land in the shared team folder, where colleagues could open records meant to stay on one device, and a colleague's Biscuit then offered that backup as theirs to restore and paused their own backups. Biscuit now refuses the team folder for backups (found in TEST 11).
- Team sync said "0 sent" when changes had gone out: switching sync on started two runs and showed the second. It now says when changes were last sent and received, and switching on starts one run.
- The Team sync window opened on Google Drive or SharePoint and cleared your name each time; it now remembers both, and someone without a Google or Microsoft account starts on a folder.
- The Backups window was taller than a laptop screen and couldn't be closed; it now scrolls and Escape closes it.
- Calls logged from a deal recorded the customer's name as the caller; they now record who made the call.
- Team sync through a folder: after restarting the browser, "Allow access again" never appeared, so the only way on was to clear the settings and choose the folder again. It's now a button in Team sync, keeps your settings, and syncs straight away. Closing the folder picker no longer shows a technical error.
- Guide: how to connect a network drive on Linux, where browsers refuse shares opened from the file manager.
- Whiteboard: two saves in the same millisecond could both succeed, so a stale save could overwrite someone's change. Each save is now always newer than the one it replaces.
- After an admin approves Biscuit for the whole Microsoft organisation, Biscuit now says so instead of "Microsoft sign-in could not be verified".
- Project board tasks were never saved; everyone was named "Managing Director" instead of their sign-in name; turning on MHRA added made-up certificates; staff import gave away free XP; the quote builder only showed an alert (#71).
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
