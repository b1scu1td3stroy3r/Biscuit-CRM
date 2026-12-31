# Details only some people can see or change

**Status, 30 December 2026: steps 1 to 3 are built, and experimental.** You can lock your own fields, keep a private note on each customer, hide what things cost you, and choose who can change prices, credit limits and your own fields. Nobody outside the project has tried to break it, so don't rely on it for anything that would do real harm if it got out. It adds to [team sync](sync-and-access.md) and uses the same locks as [private channels](messages.md#how-private-channels-work).

You choose a detail, such as what an item costs you, and the people who can see it. Everyone else's Biscuit CRM never receives it, so there's nothing on their computer to find.

## Using it

You need team sync, and yourself on the team list.

1. **Management → Who can see what → New group.** Name it and tick who's in it. You're in it already, and in charge of it.
2. If your team shares a folder or your own server, rather than Google or Microsoft, ring each person and check the code Biscuit CRM shows. They'll find theirs in Messages, under **New channel or message**. Google and Microsoft say whose account it is, so there's no code.
3. Under **What's locked**, choose **Lock for…** beside a detail. Biscuit CRM says who'll see it and who won't.
4. You'll find it on the record, with who else can see it. Everyone else sees "Hidden from you", and who to ask.

| To | Do this |
| :--- | :--- |
| Take someone out | **Take out**, in the group. It's removed from their computer at their next sync, and they get nothing new |
| Move a detail | **Move to…** People who aren't in the new group lose it |
| Share it with everyone again | **Unlock**, by whoever locked it. A private note can move, but can't be unlocked |
| Follow a new owner | If someone says a detail is theirs now, Biscuit CRM asks you first. Check with them |

**You can't lock** a field that's needed to finish a job, or used by a customer group, an automation, a website form or a sales step. Take it out of there first. Once it's locked, none of them offer it, and imports and downloads leave it out.

**If two people in the group change the same one while apart,** the later one shows, with the other beside it to choose from.

### Hiding what things cost

Choose **What things cost you, and margins**. It covers cost prices on stock, quotes, jobs, recipes and what you've made, the prices on purchase orders and suppliers' quotes, and what an hour's work costs you. Selling prices aren't hidden.

| Someone who can't see costs | What happens |
| :--- | :--- |
| Writes a quote | They can't see its margin. If you have a margin rule, it goes to someone who can, however senior they are. Biscuit CRM fills in what stock items cost there |
| Starts a purchase order | It's a draft with no price, never £0. Someone who can see costs prices, approves and sends it |
| Books in a delivery | Works as usual. What the items cost is brought up to date on the next sync of someone who can see it |
| Records something as made | Works, but what the finished item costs isn't worked out |
| Checks or approves a supplier's invoice, or logs a supplier's quote | They can't |
| Has a supplier's portal page | Their computer leaves it alone, and one that can see prices keeps it up to date |

**What it doesn't cover:**

- **Finance.** Bills, bank lines and the accounts still say what each supplier was paid. If an order was for one thing, that gives its price away. Anyone who can open the shared folder can read the bills.
- **Suppliers' names, and how many you ordered.**
- What someone already knows, or has on paper.
- If two people in the group change costs on the same record while apart, the later one counts. It isn't shown as a clash, because costs change by themselves as deliveries come in.

**Before you lock anything,** ask everyone to sync. If someone in the group had changed it without syncing, both versions are shown. If someone outside had, their change is lost.

### Choosing who can change something

Some details everyone needs to see, but only some people should change. Under **Management → Who can see what → Who can change what**, choose **Only let…** and one of your groups.

| You can choose | For |
| :--- | :--- |
| Selling price, and shop price at the till | Stock |
| Credit limit, and credit terms | Customers |
| Any of your own fields that isn't locked | Customers, jobs, stock and suppliers |

- **Everyone still sees it,** and Biscuit CRM says who to ask.
- **If someone else changes it, it's put back,** on their computer and everyone's. They're told, and anything else they changed on that record is kept.
- **Something new can have a price from anybody,** because losing a real one would be worse. It's marked "Not agreed yet" and stays in use until someone in the group agrees it or clears it.
- **If two people in the group change it while apart,** the later one counts.
- **Take someone out of the group** and what they'd agreed stays, but they can't change it any more.

**Before you choose one,** ask everyone to sync. What each record says on your computer becomes the agreed one. Everyone who's allowed to change it needs the latest Biscuit CRM, or their changes will be put back too.

**This is weaker than a lock.** It protects your team's records, not what someone does with their own copy: see [Changing, not seeing](#changing-not-seeing). It also doesn't cover:

- price lists, offers and bundles, or a price typed straight onto a quote or invoice
- someone deleting an item and adding it again. The new one says "Not agreed yet"
- putting a customer on hold, or taking them off

## Where things stood

- Everything else in a shared space reaches every computer in the team. Any Biscuit CRM user can read all of it, whatever their department, with the browser's own tools.
- Roles in Biscuit CRM tidy the screens. They don't protect anything, and the [threat model](threat-model.md) says so.
- There's no Biscuit CRM server holding the data that could say no. Hiding a box on screen would look like a permission without being one.

So there are only two real protections: **don't send it**, which needs a separate shared folder, or **lock it before it's sent**.

## What was decided

| # | Question | Decision |
| :--- | :--- | :--- |
| 1 | How is it enforced? | **By locking the detail for chosen people before it leaves the computer.** It works on Google, Microsoft, a folder and your own server, with nothing for an admin to set up |
| 2 | Which details first? | **Your own fields, and a new private note on customers.** What items cost you comes next. See [Which details](#which-details) |
| 3 | Who's in charge of a group? | **Whoever makes it, and only them.** The MD isn't let in automatically. They have to be added, like anyone else |
| 4 | What do other people see? | **"Hidden from you", and who to ask.** Never a blank or a zero, because someone would act on it |
| 5 | What about what's already been shared? | **Say plainly that it can't be taken back,** and suggest a new space if it matters |
| 6 | What if a colleague's Biscuit CRM is out of date? | **A detail can't be locked until every computer used in the last 30 days is up to date** |
| 7 | Can a detail be visible to all, but changed by a few? | **Yes, as a later step.** It's weaker, and the screen should say so |
| 8 | Hiding whole customers from some people? | **Not with this.** It needs separate spaces, and a design of its own. A whole app can be locked: see [private apps](private-apps.md) |

## How it goes

1. In Management → **Who can see what**, someone makes a group, such as Costs, and adds people. Their computers are recognised as for private channels: by Google or Microsoft account, or by checking a code where storage has no accounts.
2. They choose the details it covers. Biscuit CRM says who'll lose sight of them, and that old copies remain.
3. For people in the group, nothing changes. A small lock shows who else can see each one.
4. For everyone else it says "Hidden from you. Ask Jo."
5. Taking someone out changes the key. They get nothing new.

## How it works

- Each group has a random 256-bit key, locked separately for each computer of each person in it. This is the private channel code, which is already tested.
- **A locked detail leaves the shared record.** It's kept beside it in a record of its own, so someone who can't see it can still edit the rest without wiping it.
- **Each computer writes its own copy.** Readers take the newest from someone in the group. Who wrote it comes from the storage, never from the record.
- Lengths are rounded up, so the size of a note says little about it.
- On a group member's computer it's kept in a table of its own, not on the record. Costs are the exception: too much needs them where they are, so in the group they stay on the record, and come off as it's shared. So search, exports, automations, the portal and anything added later can't come across it by accident. Someone taken out has it deleted from their computer. That's tidying up, not protection: they could have copied it.

### What was tried

A throwaway test on the simulated cloud, with a director, a finance person in the group, and a rep who isn't. This isn't a review by anyone outside the project.

| Tried | What happened |
| :--- | :--- |
| Reading a locked cost as the rep | Nothing to open. The words aren't in any shared file |
| The rep writes over the locked record | **With one shared record, the cost was lost for everyone,** with no clash shown. This is why each computer writes its own |
| The rep writes over the finance person's own copy | It's ignored, but the cost disappears until the finance person's Biscuit CRM puts it back. So Biscuit CRM has to check its own copies each time, as it does for keys |
| Taking the finance person out | They can't open anything new, and their Biscuit CRM knows |
| A cost that was shared first and locked afterwards | **The old one is still in the shared folder,** readable by everyone in the space |
| The rep makes a group with the same name and adds the director | It arrives as a separate group. Names aren't proof, so the screen has to show who owns each one |
| Two locked values, one long and one short | The sizes differed, so lengths need rounding |

## Which details

A detail can only be hidden if nothing else gives it away. That rules out more than you'd expect.

| Detail | How far it spreads | When |
| :--- | :--- | :--- |
| **Your own fields** on customers, jobs, stock and suppliers | Kept together on each record. Also used by customer groups, automations, sales steps and website forms, which refuse a locked one | **Built** |
| **A private note** on a customer | New, so it has no past to leak | **Built** |
| **What items cost you,** and margins | Used in 25 files. Copied onto quotes, jobs, purchase orders and what you make. Stock value on dashboards gives it away too | **Built** |
| Customer notes as they are now | Calls, handovers and stage changes all write into them, whoever makes them, and lead scores read them | Not suggested. Use the private note |
| Credit limits | Refusing an order gives the limit away, and hiding it means nobody else can check one | Not suggested |
| Deal values | Used in 21 files, and in every total and forecast | Not suggested |
| Bank details and accounts | These have protections of their own already | No change |

**Costs change how approvals work.** If a quote needs approval below a certain margin, the rep's own Biscuit CRM used to work that out. Without costs it can't, so every quote they write goes to someone who can see costs, and more wait for a person. That's the price of hiding costs from sales.

**Where a locked detail mustn't turn up:** search, exports, totals, dashboards, the activity log, announcements, webhooks, the customer portal, Ask, quick actions, and the copy of customers in Google Sheets. Each needs a test.

## Changing, not seeing

Some details everyone needs, but only some should change, such as a selling price.

Everyone can write to a shared record, and it holds a lot of details, so refusing a whole change because of its price would lose the rest of it. Instead, **the agreed value has a record of its own,** and only counts if it was written by the computer of someone in the group, from their own account. Every computer puts the agreed value on its records as they arrive, so a rep's changed price never lasts, and whoever sees it first puts the shared record right.

It doesn't stop the rep changing it **on their own computer** and sending a customer a quote at that price. Nothing in a browser can. It protects the team's records, not what someone does with their own copy.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Reading it with the browser's tools, or from the shared folder | It never arrives, and what's in the folder is locked | Copies from before it was locked |
| Changing your role in Biscuit CRM | Roles have no say. A key goes to a computer, by account | None known |
| Someone who can write to the space says a detail now belongs to **their** group, so colleagues lock it for them | Each computer follows the first owner it saw for a detail, and takes changes only from them, as for bank approval | Someone could lock a detail nobody has locked yet, and it would go from everyone else's computers. They could already have deleted it, and old versions stay in the shared folder. A new computer trusts the first it sees, so the screen shows the owner's account |
| Someone says a detail isn't locked any more | The same. And Biscuit CRM never starts sharing a locked one because a message said so: the owner has to unlock it | None known |
| Writing over or deleting locked copies | Ignored, and put back by any computer in the group that has them. If the files themselves are damaged or deleted, the computer that wrote them [says it again](sync-and-access.md) after about two minutes | A new computer may have to wait until one of those is next on |
| Changing a price straight in the shared folder | Put right by whoever syncs next, from the agreed one. Seen first by someone who's allowed, it isn't taken for a change of theirs | It's wrong in the shared record until then, for anyone on an older version |
| Writing an agreed price of their own, or deleting everyone's | It only counts from the group's computers, and they put back any that go missing | A new computer shows the shared record's price as "Not agreed yet" until one of those is on |
| Someone in the group passes it on | None | Anyone who can see it can copy it |
| Working it out from something else | Margins, stock value and order totals are hidden with costs | Bills and the accounts aren't, and one could have been missed. A total for a single item can still give it away |
| Whoever runs the Google or Microsoft account | They can read the files, but not what's locked | They could reset a colleague's password and sign in as them. A new computer would then be let in by account |
| A group member's lost or shared computer | Take the computer out of the group | What's on it, unless the disk is encrypted |
| Knowing that something is there | Lengths are rounded | Which records have a locked detail, who wrote it and when |
| Backups | Only group members' backups hold it, never the keys | Those aren't encrypted unless [that's switched on](encrypted-backups.md) |

## If the owner leaves

Keys are only in browsers, and are left out of backups. If the owner goes, people in the group can still read and write, but nobody can be added.

Anyone in the group can make a new one and move the details to it, because they can read them. Every colleague's Biscuit CRM asks a person before following the new owner. So **put at least two people in every group**, and Biscuit CRM warns about a group of one: if that computer is lost, only their backup has the details. Restored on a new computer, it shows them, and you can move them to a new group.

## Things to know before switching it on

- **It only starts from now.** Every change ever sent is still in the shared folder, and team sync keeps some earlier versions on each colleague's computer. To be rid of old copies, move everyone to a new space and delete the old folder. Colleagues may still have their own copies and backups.
- **People can still ask to see what you hold about them.** Locking a note about a person doesn't take it out of a subject access request, so whoever answers those needs to be in the group. The time limit is normally one month ([ICO](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/subject-access-requests/a-guide-to-subject-access/)). This isn't legal advice.
- **Someone has to be there.** If only one person can see costs, only they can answer a question about them.
- It needs team sync. On one computer with no colleagues there's nobody to hide it from. Two people sharing a computer and a sign-in see the same things.

## Hiding whole customers

Every quote, invoice, job and call carries the customer's name, and more than 20 kinds of record point to a customer. Locking the customer would mean locking all of them.

The better answer is the one team sync was designed around: **a separate shared folder for each part of the business** ([the plan](folders-plan.md)), with Google, Microsoft or your server deciding who can open each. The sync engine can already follow several. Biscuit CRM's screens only use one. That's a bigger piece of work: a record can't move between folders today, and a quote in one could be for a customer in another.

## Proving it

**Tested automatically,** with whole copies of Biscuit CRM syncing through a pretend Google Drive, and one test with a folder's codes: everything under "Using it"; reading, writing over, deleting, claiming and "unlocking" locked details from outside the group; someone outside editing the same customer 40 times; edits made before hearing of a lock; removal and return; new computers; lost owners; backups; and a browser that can't keep a key. A marker phrase was looked for in the shared folder and in every table on the outsider's computer. For costs, 17 different numbers were put in the places a cost can be, and none was left on the outsider's computer or in the newest shared records. Then each safeguard was switched off in turn, to check a test noticed.

**In Chrome** (27 December 2026): three separate browsers with made-up data, sharing through a simple WebDAV server on one computer, with a code checked between two of them. One locked a field and wrote a note, the second read and changed them, and the third saw "Hidden from you". The note and the changed value were in no file on the server. Then the second was taken out, and the field unlocked. On 28 December the same was done with costs: someone outside the group, signed in as an MD, raised an order, booked in a delivery and wrote a quote without seeing a price, and the first priced the order and was asked about the quote.

**Still to do:**

- Three people, one outside the group, trying every row of the attacks table on each kind of storage.
- A marker word in every locked detail, and a check that it's in no shared file, export, log, message, webhook or portal page.
- Someone outside the group editing the same customer hundreds of times. Nothing locked is ever lost.
- Two people in the group changing the same detail while apart.
- An older version joining after something's been locked.
- Someone taken out, put back, and using a new computer.
- Then two people on real Google and Microsoft accounts, and somebody outside the project trying to break it.

## Order of work

1. **Built.** Groups, the locked record, and the check that everyone is up to date. Used for your own fields and the private note.
2. **Built.** What things cost you, with margins, purchase orders and approvals.
3. **Built.** Details everyone sees but only some can change.
4. A design for separate spaces, if you need to hide whole customers.

## Against what was asked for

| Asked for | Here |
| :--- | :--- |
| Permissions on single fields | Yes, for the details listed, and enforced by locks rather than screens |
| Permissions on whole records | **Not yet.** Contracts, reviews and private channels can already be kept back. Whole customers need separate spaces |
| Enforced on the data itself | Yes for seeing. **Partly** for changing: a change that isn't allowed is put back for everyone, but nobody can stop someone altering their own copy |
