# Details only some people can see or change: design

**Status, 27 December 2026: a proposal. Nothing here is built.** It adds to [team sync](sync-and-access.md) and uses the same locks as [private channels](messages.md#how-private-channels-work).

You choose a detail, such as what an item costs you, and the people who can see it. Everyone else's Biscuit never receives it, so there's nothing on their computer to find.

## Where things stand

- Everything in a shared space reaches every computer in the team. Any Biscuit user can read all of it, whatever their department, with the browser's own tools.
- Roles in Biscuit tidy the screens. They don't protect anything, and the [threat model](threat-model.md) says so.
- There's no Biscuit server holding the data that could say no. Hiding a box on screen would look like a permission without being one.

So there are only two real protections: **don't send it**, which needs a separate shared folder, or **lock it before it's sent**.

## To decide

| # | Question | Suggested |
| :--- | :--- | :--- |
| 1 | How is it enforced? | **By locking the detail for chosen people before it leaves the computer.** It works on Google, Microsoft, a folder and your own server, with nothing for an admin to set up |
| 2 | Which details first? | **Your own fields, and a new private note on customers.** What items cost you comes next. See [Which details](#which-details) |
| 3 | Who's in charge of a group? | **Whoever makes it, and only them.** The MD isn't let in automatically. They have to be added, like anyone else |
| 4 | What do other people see? | **"Hidden from you", and who to ask.** Never a blank or a zero, because someone would act on it |
| 5 | What about what's already been shared? | **Say plainly that it can't be taken back,** and suggest a new space if it matters |
| 6 | What if a colleague's Biscuit is out of date? | **A detail can't be locked until every computer used in the last 30 days is up to date** |
| 7 | Can a detail be visible to all, but changed by a few? | **Yes, as a later step.** It's weaker, and the screen should say so |
| 8 | Hiding whole customers from some people? | **Not with this.** It needs separate spaces, and a design of its own |

## How it goes

1. In Management → **Who can see what**, someone makes a group, such as Costs, and adds people. Their computers are recognised as for private channels: by Google or Microsoft account, or by checking a code where storage has no accounts.
2. They choose the details it covers. Biscuit says who'll lose sight of them, and that old copies remain.
3. For people in the group, nothing changes. A small lock shows who else can see each one.
4. For everyone else it says "Hidden from you. Ask Jo."
5. Taking someone out changes the key. They get nothing new.

## How it works

- Each group has a random 256-bit key, locked separately for each computer of each person in it. This is the private channel code, which is already tested.
- **A locked detail leaves the shared record.** It's kept beside it in a record of its own, so someone who can't see it can still edit the rest without wiping it.
- **Each computer writes its own copy.** Readers take the newest from someone in the group. Who wrote it comes from the storage, never from the record.
- Lengths are rounded up, so the size of a note says little about it.
- On a group member's computer the detail is stored as it is now. Someone taken out has it deleted from their computer. That's tidying up, not protection: they could have copied it.

### What was tried

A throwaway test on the simulated cloud, with a director, a finance person in the group, and a rep who isn't. This isn't a review by anyone outside the project.

| Tried | What happened |
| :--- | :--- |
| Reading a locked cost as the rep | Nothing to open. The words aren't in any shared file |
| The rep writes over the locked record | **With one shared record, the cost was lost for everyone,** with no clash shown. This is why each computer writes its own |
| The rep writes over the finance person's own copy | It's ignored, but the cost disappears until the finance person's Biscuit puts it back. So Biscuit has to check its own copies each time, as it does for keys |
| Taking the finance person out | They can't open anything new, and their Biscuit knows |
| A cost that was shared first and locked afterwards | **The old one is still in the shared folder,** readable by everyone in the space |
| The rep makes a group with the same name and adds the director | It arrives as a separate group. Names aren't proof, so the screen has to show who owns each one |
| Two locked values, one long and one short | The sizes differed, so lengths need rounding |

## Which details

A detail can only be hidden if nothing else gives it away. That rules out more than you'd expect.

| Detail | How far it spreads | When |
| :--- | :--- | :--- |
| **Your own fields** on customers, jobs, stock and suppliers | Kept together on each record. Also used by customer groups, automations, sales steps and website forms, which would refuse a locked one | First |
| **A private note** on a customer | New, so it has no past to leak | First |
| **What items cost you,** and margins | Used in 25 files. Copied onto quotes, jobs, purchase orders and what you make. Stock value and profit on dashboards give it away too | Second, by itself |
| Customer notes as they are now | Calls, handovers and stage changes all write into them, whoever makes them, and lead scores read them | Not suggested. Use the private note |
| Credit limits | Refusing an order gives the limit away, and hiding it means nobody else can check one | Not suggested |
| Deal values | Used in 21 files, and in every total and forecast | Not suggested |
| Bank details and accounts | These have protections of their own already | No change |

**Costs change how approvals work.** If a quote needs approval below a certain margin, the rep's own Biscuit works that out today. Without costs it can't. The quote would say "margin can't be checked here" and go to someone who can see costs, so more quotes would wait for a person. That's the price of hiding costs from sales.

**Where a locked detail mustn't turn up:** search, exports, totals, dashboards, the activity log, announcements, webhooks, the customer portal, Ask, quick actions, and the copy of customers in Google Sheets. Each needs a test.

## Changing, not seeing

Some details everyone needs, but only some should change, such as a selling price.

Each colleague's Biscuit can ignore a change from someone who isn't allowed to make it, because storage says who wrote it. So a rep's changed price would never reach anyone else.

It doesn't stop the rep changing it **on their own computer** and sending a customer a quote at that price. Nothing in a browser can. It protects the team's records, not what someone does with their own copy.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Reading it with the browser's tools, or from the shared folder | It never arrives, and what's in the folder is locked | Copies from before it was locked |
| Changing your role in Biscuit | Roles have no say. A key goes to a computer, by account | None known |
| Someone who can write to the space says a detail now belongs to **their** group, so colleagues lock it for them | Each computer follows the first owner it saw for a detail, and takes changes only from them, as for bank approval | A new computer trusts the first it sees, so the screen shows the owner's account |
| Someone says a detail isn't locked any more | The same. And Biscuit never starts sharing a locked one because a message said so: the owner has to unlock it | None known |
| Writing over or deleting locked copies | Ignored, and put back by whoever wrote them | It's missing for others until that computer is next on |
| Someone in the group passes it on | None | Anyone who can see it can copy it |
| Working it out from something else, such as profit | Those figures are hidden with it | One that's been missed, so each is tested. A total for a single item can still give it away |
| Whoever runs the Google or Microsoft account | They can read the files, but not what's locked | They could reset a colleague's password and sign in as them. A new computer would then be let in by account |
| A group member's lost or shared computer | Take the computer out of the group | What's on it, unless the disk is encrypted |
| Knowing that something is there | Lengths are rounded | Which records have a locked detail, who wrote it and when |
| Old backups | Only group members' backups hold it | Those aren't encrypted unless [that's switched on](encrypted-backups.md) |

## If the owner leaves

Keys are only in browsers, and are left out of backups. If the owner goes, people in the group can still read and write, but nobody can be added.

Anyone in the group can make a new one and move the details to it, because they can read them. Every colleague's Biscuit asks a person before following the new owner. So **put at least two people in every group**, and Biscuit should warn about a group of one: if that computer is lost, only their backup has the details.

## Things to know before switching it on

- **It only starts from now.** Every change ever sent is still in the shared folder. To be rid of old copies, move everyone to a new space and delete the old folder. Colleagues may still have their own copies and backups.
- **People can still ask to see what you hold about them.** Locking a note about a person doesn't take it out of a subject access request, so whoever answers those needs to be in the group. The time limit is normally one month ([ICO](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/subject-access-requests/a-guide-to-subject-access/)). This isn't legal advice.
- **Someone has to be there.** If only one person can see costs, only they can answer a question about them.
- It needs team sync. On one computer with no colleagues there's nobody to hide it from. Two people sharing a computer and a sign-in see the same things.

## Hiding whole customers

Every quote, invoice, job and call carries the customer's name, and more than 20 kinds of record point to a customer. Locking the customer would mean locking all of them.

The better answer is the one team sync was designed around: **a separate shared folder for each part of the business**, with Google, Microsoft or your server deciding who can open each. The sync engine can already follow several. Biscuit's screens only use one. That's a bigger piece of work: a record can't move between folders today, and a quote in one could be for a customer in another.

## Proving it

- Three people, one outside the group, trying every row of the attacks table on each kind of storage.
- A marker word in every locked detail, and a check that it's in no shared file, export, log, message, webhook or portal page.
- Someone outside the group editing the same customer hundreds of times. Nothing locked is ever lost.
- Two people in the group changing the same detail while apart.
- An older version joining after something's been locked.
- Someone taken out, put back, and using a new computer.
- Every total that includes a hidden figure says so.
- Then two people on real Google and Microsoft accounts, and somebody outside the project trying to break it.

## Order of work

1. Groups, the locked record, and the check that everyone is up to date. Used for your own fields and the private note.
2. What items cost you, with margins, dashboards and approvals.
3. Details everyone sees but only some can change.
4. A design for separate spaces, if you need to hide whole customers.

## Against what was asked for

| Asked for | Here |
| :--- | :--- |
| Permissions on single fields | Yes, for the details listed, and enforced by locks rather than screens |
| Permissions on whole records | **Not yet.** Contracts, reviews and private channels can already be kept back. Whole customers need separate spaces |
| Enforced on the data itself | Yes for seeing. **Partly** for changing: colleagues ignore a change that isn't allowed, but nobody can stop someone altering their own copy |
