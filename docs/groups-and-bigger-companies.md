# Biscuit CRM for groups and bigger companies: design

**Status, 28 December 2026: mostly a proposal.** Summaries (#236), [several companies](several-companies.md), a [simple total of their figures](head-office.md) and a [home currency for each](home-currency.md) are built. Nothing else here is. It covers companies within a group, departments that mustn't see each other's records, and thousands of staff. It builds on [team sync](sync-and-access.md) and sits beside [locked details](field-permissions.md).

One Biscuit CRM, not a small one and a big one. A sole trader sees none of this.

## Where things stand

- Each browser shares through **one** space. Everyone in it receives everything shared there.
- The sync engine can already follow several spaces. The screens, and the code that moves records in and out of tables, use one.
- A record can't move between spaces. The engine refuses it on purpose, because otherwise someone in one department could change another's.
- Invoice numbers, the ledger, VAT and bank details all assume one company. So each company has a database of its own.
- The most people tested on real accounts is nine.

## To decide

| # | Question | Suggested |
| :--- | :--- | :--- |
| 1 | How are the companies in a group kept apart? | **Each has its own database in the browser, and its own shared space.** Not a company column on every record |
| 2 | How are departments kept apart? | **A separate shared folder for each group of records**, with Google, Microsoft or your server deciding who can open it |
| 3 | Which folders to begin with? | **Two: Everyone and Money.** See [the plan](folders-plan.md). [Branches](branches-plan.md) after that |
| 4 | What does someone see when a record points at one they can't open? | **"In Money. Ask Jo."** Never a blank, and never a guess |
| 5 | Can a record move from one folder to another? | **Yes, as a copy with a new ID and a note saying where it went.** Say plainly that the old folder keeps its old copy |
| 6 | How does head office see the whole group? | **Each company sends it a locked file of totals**, as they can to an accountant now |
| 7 | Who runs it for thousands of people? | **The company, on its own servers or accounts.** Biscuit CRM hosts nothing |
| 8 | What do we say until it's proven? | "Designed to grow", not "ready for multinationals" |

## 1. Companies in a group

**A company is a workspace.** Biscuit CRM already gives each workspace a database of its own, and its own settings. One person can have several, and [switch between them](several-companies.md).

The other way is to put a company on every record. That looks simpler, and it's how many systems do it. Here it would be dangerous:

- Around 470 places in the code read a whole table. Each would need to filter by company. Miss one, and one company's sales are in another's VAT return.
- Nothing would stop it coming back. Every new feature would have to remember.
- Two databases can't be mixed up by forgetting something.

What each company has of its own: name, address, VAT number, bank details, invoice numbers, ledger, VAT returns, stock, home currency, year end, shared space and backups.

**The same customer or person in two companies** is two records. That's right in law, because each company decides what it does with their details. Someone who works for two is on two staff lists.

**Selling from one group company to another** is an invoice in one and a bill in the other. Biscuit CRM can make the matching bill as a file to open in the other company. Head office takes both out of the group's totals.

## 2. Departments

**The detail, and how an existing team would switch over, is in [the folder plan](folders-plan.md).** Where they differ, go by the plan.

Roles in Biscuit CRM tidy the screens. They protect nothing, because everything in a space is already on every computer. The only real protection is not sending it.

| Folder | Holds | Who |
| :--- | :--- | :--- |
| **Everyone** | Staff list, messages, handbook, boards for the whole company, leave, training, the business set-up | All staff |
| **Customers** | Customers, quotes, orders, jobs, tickets, stock, invoices and their payments | Sales, service, operations, Finance |
| **Money** | Ledger, bank lines, supplier bills and bank details, expense claims once approved, reports | Finance and directors |

Invoices are with customers, not money, because sales and service need to see whether one's paid. Wages stay where they are now: on the computer that recorded them.

A branch or region is kept apart too, so Leeds never receives Bristol's. [The plan for branches](branches-plan.md) makes each one a workspace of its own, not another Customers folder.

For a few people and one subject, such as grievances, a folder is more than is needed. [Lock a private app](private-apps.md) instead.

**Every record has one home.** Its kind decides which, and if you can open two of the same kind, Biscuit CRM asks when you make it.

**Links across folders.** 39 kinds of record point at a customer or a member of staff today, by an ID that's the same for everyone. If the other end is in a folder you can't open:

- the screen says which folder it's in, and who to ask
- it's never treated as deleted. That's the mistake to test hardest, because Biscuit CRM would tidy the link away and send that to everyone
- totals that would include it say so

**Work that crosses folders.** Taking a payment changes an invoice (Customers) and the ledger (Money). Someone in sales can't write to Money. So the payment goes on the invoice, and a computer in Finance puts it in the ledger. **That second half is new work.** Today the same computer does both at once. Ledger entries already get an ID from what they record, so two computers posting one payment would count once. Until Finance has synced, Money should say how many payments are waiting.

### Moving a record

1. A copy is made in the new folder with a new ID, and says where it came from.
2. The old one is marked as moved, with the new ID, and its words are taken out.
3. Links to the old ID follow the note.

**The old folder's files still hold the old words**, and so may colleagues' backups. Biscuit CRM has to say so before anyone moves something sensitive. If it matters, make a new folder and delete the old one.

## 3. Thousands of people

Every computer reads every other computer's changes in the same folder. With everybody in one, the reading grows with the square of the number of people. If each person writes 10 files a day:

| | File reads a day |
| :--- | :--- |
| 5,000 people in one folder | 250 million |
| 5,000 people in 100 folders of 50 | 2.5 million |

So folders are what make size possible, as well as what keep things private. **Aim for 50 people writing to one folder. Warn at 100.**

| Piece | State |
| :--- | :--- |
| Fetching several files at once, and carrying on after an interruption | Built (#226) |
| **Summaries**, so someone new reads about a tenth of the files | Built (#236), not tried on real accounts |
| Asking only for what's new, instead of listing the whole folder every minute | Built ([how](sync-and-access.md#asking-only-for-whats-new)), not tried on real accounts. About a sixth of the requests in a folder of 27,000 files |
| Clearing out old files once summaries cover them | Later. It needs every device to have read them first, and it would also remove words people thought were gone |
| Loading only what's needed, instead of every record in the browser | Later, when a real business has more than about 50,000 records |

Limits that come from others: SharePoint allows each person 3,000 requests every 5 minutes. A Google app that hasn't been through Google's yearly paid check is limited to 100 people, unless the company's own admin trusts it or the company runs its own copy. **Bigger companies should run their own copy.**

## 4. Joining and leaving

Folders follow groups in Google or Microsoft. Someone added to Finance there gets Money at their next sync. Someone taken out gets nothing more, and Biscuit CRM clears that folder's records from their computer when it next opens.

That clearing is tidying up, not protection. A laptop that never goes online again keeps what it had. For that, use the company's own device management, and encrypt the disk.

## 5. The group's figures

1. Each company makes a **group file** each month: the trial balance, what it's owed by and owes to the others, and its currency. No customers' names.
2. It's locked with a code, like the [accountant's file](accountant-access.md).
3. Head office opens them in a workspace of its own. It changes them into one currency, takes out what the companies sold to each other, and shows the total and each company side by side.

Profit is usually changed at the year's average rate and the balance sheet at the closing one, and the difference is shown by itself. **An accountant must agree the rules before any of this is built.** Until then there's a [simple total](head-office.md), side by side, which takes nothing out and says so.

## 6. Other countries

| Piece | Now | Needed |
| :--- | :--- | :--- |
| Home currency | [Chosen for each company](home-currency.md), before it has any amounts | Card payments and the portal in other currencies |
| Dates, numbers, phones, time zones, public holidays | [Follow the company's country](countries.md): the UK, Ireland, US, Canada, Australia, New Zealand | More countries, and branches on different clocks |
| Words | English | A translation file for each language, checked by someone who speaks it |
| Sales tax | UK VAT, or [rates a business types in itself](tax-rates.md) | A set of rules for each country, checked by someone qualified there. Until then, Biscuit CRM must say it can't work it out, not guess |
| Payroll, CIS, Making Tax Digital, bank holidays | UK only | Hidden for companies elsewhere |

Home currency comes first, because everything else in the books depends on it. Tax is the biggest job by far, and code isn't the hard part.

## 7. A server the company runs

Everything above works with no server. A big company may still want one of its own, for:

- jobs that run when nobody's computer is on
- group figures that make themselves
- an audit log no member of staff can change
- refusing a change, which a browser can't do to its own user

It would be the same Biscuit CRM code, reading the same folders with an account of its own. If it's off, everyone carries on.

## What could go wrong

| Risk | Answer |
| :--- | :--- |
| A link to a hidden record is taken for a deletion | The table bridge must know "not here" from "deleted". Tests where each person can open different folders |
| Something private is made in the wrong folder | The folder shows on the form. Its kind chooses it, so there's rarely a question |
| Someone changes their role in Biscuit CRM to see more | Nothing happens: the records never arrived |
| A supplier's bank details are approved by someone who can't open Money | They can't: the approval lives there |
| Two people's folders disagree about who owns something | A record's folder can't be changed by an edit, only by moving it, and only by someone who can write to both |
| A company is opened by mistake for another | Its name and colour always show, and sending an invoice repeats the name |

## Order of work

1. **Several companies:** add, name and switch. **Built**, with separate backups.
2. **Home currency** for each company. **Built**, without any tax outside the UK.
3. **Asking only for what's new**, on Google and Microsoft. **Built**, not tried on real accounts.
4. **Two folders: Everyone and Money.** The smallest version that keeps something truly private from most staff. [Built, and experimental](folders-plan.md).
5. **Branches**, sharing one Company folder. [Planned](branches-plan.md).
6. **Group file** and the head office view, once an accountant has agreed the rules.
7. **A company-run server.**

Each is useful alone. Stop after any of them and nothing's half built.

## Proving it

- The random-history tests, with people who can each open different folders. Nobody ever ends up with a word from one they can't open.
- 100, 1,000 and 5,000 made-up people on a pretend cloud that limits requests as Microsoft does.
- Two companies in one browser, everything done in both, and not one record, number or total in the wrong one.
- Then real accounts, a few people at a time, and a real business at each size before saying it works at that size.

## What code can't answer

A big company will ask who's liable, who answers at three in the morning, and who else could maintain it. Biscuit CRM has no company behind it and one maintainer. The honest answer today is that they'd run and support their own copy, and that more maintainers are needed before anyone should depend on it at that size.
