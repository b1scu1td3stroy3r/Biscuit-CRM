# Branches: how thousands of people could use one Biscuit CRM

**Status, 29 December 2026: decided apart from VAT, and nothing here is built.** It's step 8 of [the folder plan](folders-plan.md), and it changes what that plan suggested. Don't start it until the Money folder has worked for a real team on real storage.

A branch is a shop, site, region or country office of **one** legal company. Separate legal companies already have [their own answer](several-companies.md).

**A business without branches sees no change.**

## The short version

- **Each branch is a workspace of its own**, with its own customers, quotes, jobs, stock, staff, invoices and books. Leeds never receives Bristol's.
- **All of them share one Company folder** that everybody can read and only a few can change. It holds what has to be the same everywhere: the business details, the rules, the handbook, training and templates.
- **Head office sees totals from every branch**, not every record.

## Decided, 29 December 2026

| # | Question | Answer |
| :--- | :--- | :--- |
| 1 | Is a branch a label on each record, or a workspace? | **A workspace, for the first version.** Not a promise that it's always enough: see [Not closing the door](#not-closing-the-door). [Why](#why-not-a-label-on-every-record) |
| 2 | Who can change what's in Company? | **A few named people**, set in Google, Microsoft or your server. Everyone else can only read it. Changes are logged |
| 3 | Does each branch keep its own books? | **Yes**, with the same account codes everywhere, and transfers that have to match |
| 4 | Can someone at head office search every branch's customers? | **Not in the first version.** They see totals, and can open a branch they've been let into |
| 5 | Where's the staff list? | **In each branch**, with one home branch for pay and leave |
| 6 | Can a customer move to another branch? | **Yes, as a copy.** The old one is cleared only after the steps in [Moving a customer](#moving-a-customer) |
| 7 | One VAT return for the company? | **Not decided.** An accountant has to answer [three questions](#the-books-and-vat) first |

If a manager needs live records from ten branches on one screen, this plan is the wrong one.

## Not closing the door

Separate branches are the safe way to start. What could go wrong if they stayed that way for ever, and what's done about it from the first version:

| Risk | From the start |
| :--- | :--- |
| The same customer in two branches, with nobody knowing | Every customer gets an ID that says which branch made it and never changes, and a moved one remembers its old ID. So lists can be matched later |
| Records that don't match, such as different account codes | The codes, tax rates and rules come from Company, so a branch can't invent its own |
| Head office needing to search everywhere | **A finder could be added without starting again**, in the same way as totals: each branch sends a small locked list with only a customer's name, postcode and branch. Whether head office may hold that is a privacy question, so it isn't in the first version. A search of full records would still need a different design |

**There's no Biscuit CRM server to enforce rules on.** That's on purpose: the business's data never reaches one. So a rule is only as strong as one of these, and never relies on what a screen hides:

1. **Google, Microsoft or your server refuses it.** This decides who can open or change a folder.
2. **Every computer that receives a change checks who made it**, and holds it if they shouldn't have ([already built](sync-and-access.md) for bank details, rules, VAT and tax rates).

## Who can open what

| Folder | Holds | Can change it | Can read it |
| :--- | :--- | :--- | :--- |
| **Company** (one) | Business details, VAT number, tax rates, approval rules, handbook, training, templates, contract wording, help articles | A few people | Everyone |
| **Branch** (one each) | Customers, quotes, orders, jobs, stock, invoices, that branch's staff, leave, tasks and messages | People in the branch | The same people |
| **Branch money** (one each, if wanted) | Ledger, bank lines, bills, suppliers' bank checks | Whoever does that branch's accounts | The same people |

**The kind of record still decides its folder**, as it does now, so nobody's asked and nothing goes in the wrong one. Of the 120 kinds Biscuit CRM shares, 39 have links to other records. With this split, only one would link from Company into a branch: price rules made for particular customers. Those stay in the branch.

Announcements to everybody go in Company. Conversations are in the branch. That deals with what the folder plan couldn't solve, which was messages for 5,000 people in one folder.

## Why not a label on every record

The folder plan suggested that each customer would carry its branch. Looking closer, a workspace is safer and less work.

| | A label on every record | A workspace for each branch |
| :--- | :--- | :--- |
| Code that reads a whole table (about 530 places) | Each has to remember the branch. Miss one, and Leeds' figures include Bristol's | Can't mix them, because they're in different databases |
| Which folder a record goes in | Has to be worked out for each one, and can be wrong | Its kind decides |
| Links to records you can't open | On ordinary screens every day | Rare |
| Somebody in two branches | Sees both together | Switches between them |
| What exists already | Very little | Workspaces, switching, folders by kind, and head office totals |

What's given up is one screen showing several branches together.

**It was tried.** Two branches and a read-only Company folder ran on pretend storage with about six lines changed, then the change was thrown away. Customers stayed in their branch, a handbook page reached both, and all of today's tests for the Money folder still passed. It found two things to build:

- Somebody who can only read Company could still edit a handbook page on their own computer. Nobody else got it, but they were left looking at their own version, with Team sync complaining. **Those screens have to be read-only for them.**
- Biscuit CRM refuses to let two workspaces share a folder, on purpose. **Company has to be the one exception.**

## Size

If each person writes 10 files a day, and 20 people can change Company:

| 5,000 people | Files read each day, by everyone together |
| :--- | :--- |
| All in one folder | 250 million |
| 100 branches of 50 | 2.5 million |
| And Company, read by all 5,000 | Up to 1 million |

These are sums, not measurements. The point is that few people write to Company, so it doesn't matter how many read it. The advice stays the same: aim for 50 people writing to one folder, and warn at 100. A branch of 300 should be split.

## What a dishonest colleague could try

In December 2026, a note saying "the books have moved" was believed because it was in the shared folder, and it made everyone's books disappear. So each thing a computer acts on has to answer one question: **who could have written this, and what's the worst it could do?**

| They could try | Why it mustn't work |
| :--- | :--- |
| Changing the company's details or rules for everyone | Settings that belong to the company are only ever taken from Company, which they can't write to. One found in a branch folder is ignored, and a director is told |
| Making a folder of their own called Company | A person chooses it, and sees who made it, as they do with Money. No shared record ever says where it is |
| Saying "this branch has closed" or "you've moved" | Nothing's removed from any computer because a record said so. Only the storage refusing them counts, and then only after the wait [already built](folders-plan.md#joining-and-leaving) |
| Emptying the branch folder | Same as today: it's their branch, and they can write to it. Backups are the answer, so each branch needs somebody who backs up |
| Reading another branch | Google, Microsoft or your server refuses them. Changing their role in Biscuit CRM does nothing |
| Sending head office false totals | Each file is locked with a code for that branch alone, not one code for the group as now. Head office sees who sent it, and what changed since last time |
| Moving a customer to a branch where nobody would look | Both branches keep a note of the move and who made it |
| Someone who can change Company turning bad | It can't be prevented, so it's made visible: a change to bank details or approval rules is shown to every director, with who the storage says made it, and needs a second person if the business has asked for that |

**On a shared drive or your own server, the permissions are yours to set.** To begin with, anyone who can open the team folder can write to Company too. Biscuit CRM has to test this, by trying to write, and say so before anyone relies on it.

## Keeping a log

- **Changes to Company:** what changed, when, and who the storage says made it. Everyone who can read Company can read the log.
- **Who opened a branch:** Biscuit CRM writes a line in that branch when somebody from another branch or head office opens it, and the branch can see it. **Somebody using something other than Biscuit CRM wouldn't leave one**, because they'd be opening the files directly. The real record is the one your storage keeps. What Google and Microsoft log, and on which plans, has to be checked before anyone's told to rely on it.
- **A log is a file in the same folder**, so somebody who can write there could write a false line. They can't remove a line another computer already has without it showing.

## The books and VAT

Each branch's own books are complete, because everything it sells and buys is in that branch. Head office's costs go in a branch called Head office.

- **Totals:** each branch saves a locked file, as [companies in a group do now](head-office.md). Head office opens them side by side.
- **The same account codes everywhere.** They come from Company, and a branch can't add its own, so the totals add up like for like.
- **Goods or money sent between branches** isn't a sale, because it's one company. Both sides record it with the same reference and amount. Until the other side has, it's shown as on its way, and head office sees any that don't match.
- **One VAT return.** Each branch sends what goes in each box, in pence, and it's rounded only once they're added. Branches can't send a return themselves. Every branch has to use the same VAT scheme.
- **A branch that hasn't sent its figures is named**, and the return can't be sent without it.

**An accountant has to agree all of this before any of it is built.** The questions:

1. **Is it one legal entity, and how is it registered?** This plan is for one company with one VAT number. HMRC also has [two other ways](https://www.gov.uk/guidance/group-and-divisional-registration-vat-notice-7002), and they can't be combined. Separate companies can form a VAT group and send one return. One company can register its divisions separately, each with a return of its own, and then adding them up would be wrong. Should Biscuit CRM ask which it is, and refuse to add up branches that are registered separately?
2. **Do all the branches use the same scheme and the same dates?** Biscuit CRM would refuse to add up any that don't. Is that enough to stop something being counted twice or missed? What about a branch on a special scheme, such as a margin scheme?
3. **How should stock moving between branches be recorded?** HMRC says supplies between divisions of one company are [outside the scope of VAT](https://www.gov.uk/hmrc-internal-manuals/vat-groups/vgroups09350), and that VAT invoices mustn't be issued for them. Does the same go for ordinary branches, and what about a branch outside the UK? How should partial exemption, imports, and goods taken for private use be handled?

Also: does passing the figures by file meet HMRC's rules on keeping digital records?

**Invoice numbers have to be different across the whole company.** Each computer now picks a three-character code for its own run, out of 33,696. That's fine for a small team. With 5,000 computers, a few hundred pairs would pick the same one. So each branch gets a short code from Company, such as LDS, that goes in front.

## Moving a customer

**Nothing's cleared until every step before it is done**, and a dropped connection at any point leaves the customer whole in Leeds.

1. **Sent.** Somebody in Leeds saves a locked file with the customer, their quotes and jobs. Leeds shows them as moving, and keeps everything. It can be called off.
2. **Arrived.** Somebody in Bristol opens it. Biscuit CRM checks that all of it is there before saving any of it. The copies get new IDs, and say where they came from. Opening the same file twice doesn't make two.
3. **Confirmed.** Bristol saves a reply that lists what arrived. Leeds opens it, and it has to match what was sent. If it doesn't, Leeds shows what's missing.
4. **Moved.** In Leeds the customer can be read but not changed, so the two copies can't drift apart.
5. **Cleared**, by a person, not by itself. Biscuit CRM asks for a backup first. **A short history stays in both branches:** who moved them, when, where to, and what was sent. It doesn't keep the customer's details.

**Unpaid invoices stay with the branch that issued them at first.** Moving money owed from one set of books to another is a question for the accountant. Leeds' old files and backups still have the customer's details, and Biscuit CRM says so.

**If somebody asks for a copy of what you hold on them, every branch has to look.** The same goes for deleting it. Head office needs a list of the branches to ask, with who's answered.

## Somebody who works across branches

They're let into each one, and switch between them. Today only the workspace that's open syncs, and switching disconnects Stripe and HMRC. That's right for separate companies, and a nuisance for a manager with four shops. Two things would help, in this order:

1. Branches of one company keep the same sign-in when switching.
2. Totals for each branch they can open, on one screen, without opening them all.

**Each person has one home branch, which does their pay, leave and training.** Other branches have them as a visitor: they can be given work there, but their pay and leave aren't kept twice. Hours worked elsewhere go back to the home branch as a total for somebody to accept.

## Order of work

Each is a pull request of its own. Nothing changes for a team without branches.

| # | Step | Useful by itself? |
| :--- | :--- | :--- |
| 0 | The Money folder proved on real SharePoint, with three accounts | Needed first |
| 1 | **The Company folder, for one team.** Company settings taken only from there, and read-only screens for people who can't change it | **Yes, for any team.** It decides who can change the business's details and rules |
| 2 | Warn directors when important settings change, with who the storage says did it | **Yes** |
| 3 | Branches as workspaces that share a Company folder. Add, name and switch, with a code for invoice numbers, home branches and the log | This is where branches start, marked experimental |
| 4 | Totals from each branch, each with its own code, and the ones that are missing | Yes |
| 5 | Moving a customer | Yes |
| 6 | Goods and money between branches, and one VAT return | Only once an accountant has agreed |
| 7 | A finder for head office: name, postcode and branch only | Later, if real customers ask for it |

**Step 1 comes first because it helps every team**, not only big ones, and everything after it depends on it.

## Proving it

- Random histories with three branches and people who are in one, two or all of them. No computer ever holds a word from a branch its person can't open.
- **Every row of the table above, tried for real**, with a forged file and not just on the screen.
- **Moving a customer, with the connection cut at every step.** Either they're whole in Leeds or whole in both, and never in neither.
- Each branch's totals add up to the same as if one person had kept all the books, to the penny.
- 5,000 made-up people in 100 branches, on pretend storage that limits requests as Microsoft does.
- Then real SharePoint with two branches and five accounts, before anyone's told it works.

## What it won't do

- Show live records from several branches on one screen.
- Stop somebody copying what they're allowed to see.
- Reach a computer that never goes online again.
- Make Biscuit CRM ready for a multinational by itself. [What code can't answer](groups-and-bigger-companies.md#what-code-cant-answer) still stands: who's liable, and who picks up the phone.
