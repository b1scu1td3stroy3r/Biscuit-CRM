# Folders: who receives what

**Status, 28 December 2026: steps 1 to 7 are built, and marked experimental.** A director can move the books in **Team sync → Keep the books in a folder only some people can open**. It hasn't been tried on real Google Drive or SharePoint. So try it with a made-up team before relying on it. It's the detail behind parts 2 to 4 of [Biscuit for groups and bigger companies](groups-and-bigger-companies.md), checked against the code as it is today.

Today a team shares one folder, and everyone in it receives everything. This splits it, so the ledger, bank lines and bills only reach the people who should have them. Later it splits customers by branch too, which is what makes a very large company possible.

**A business that doesn't turn this on sees no change.**

## To decide

| # | Question | Suggested |
| :--- | :--- | :--- |
| 1 | Which folders first? | **Two: Everyone and Money.** Branches come after, once two have been used by a real business |
| 2 | Who can open Money? | **Whoever Google, Microsoft or your server lets in.** Biscuit suggests Finance and directors, but its own roles decide nothing |
| 3 | Do existing teams start again with new folders? | **No.** The folder they have becomes Everyone, and money is taken out of it ([below](#switching-over)) |
| 4 | Who puts a payment in the ledger if the person who took it can't open Money? | **Any computer that can**, at its next sync |
| 5 | What does everyone else see in place of the figures? | **"In Money. Ask Jo."** Never £0, and never a blank |
| 6 | Can someone without Money log a supplier's bill? | **Not at first.** It's the same rule as [hidden costs](field-permissions.md#hiding-what-things-cost) |
| 7 | Do expense claims move to Money? | **Not at first.** The person claiming and their manager both need them |
| 8 | What about someone who's taken out of Money? | **Hidden at once, and removed from their computer the next day** |

Questions 3 and 7 are the ones most worth disagreeing with.

## What goes where

Biscuit shares about 100 kinds of record, plus the ledger and bank lines if you switch them on. With two folders, **the kind alone decides**, so nobody is ever asked and nothing can be put in the wrong one.

| Money | Everyone |
| :--- | :--- |
| Ledger entries and bank lines | Everything else, including customers, quotes, invoices and what's been paid on them |
| Bills, and other money in and out (`transaction`) | Purchase orders and supplier quotes, with what they cost hidden if you've [locked costs](field-permissions.md) |
| Suppliers' bank details, and who confirmed them | Suppliers |
| Gift Aid claims | Expense claims and receipts |

Wages stay where they are now, on the computer that recorded them.

**Every kind has to name its folder**, and a test fails if one doesn't. A new feature then can't put something in Everyone because nobody thought about it.

## What has to change first

Today's code was tried with two folders. Three things went wrong, so each is a rule for the build.

| Found | What it would do | Rule |
| :--- | :--- | :--- |
| The code that shares a table sends **every row to whichever folder it's given** | Syncing Everyone after Money sent a bill to a salesperson | The table's folder is checked where records are sent, not by whoever calls it. The wrong folder is refused |
| A record belongs to the first folder it's seen in, and **some records have the same ID everywhere** | One folder's settings were ignored. Someone who can write to Everyone could also use up an ID so Money's record is refused | Each folder has an engine and saved state of its own. They never see each other's IDs |
| Moving to a new folder **brings back deleted records** from a computer that was away, and everything carried across is **shown as written by whoever moved it** | Deleted customers return. Messages and bank confirmations rely on who wrote them | Existing teams keep their folder |

## The hard part: the ledger

At the moment, recording a payment changes the invoice and writes the ledger, together, on one computer. If that person can't open Money, the second half has nowhere to go.

**So the invoice says what happened, and somebody with Money puts it in the ledger.** Every entry says what it came from, such as "this payment on this invoice". A computer with Money looks for anything without entries and lists it. If two people put the same thing in, one set counts and the other is cancelled, which is how it works now.

**This part is built** (`booksWaiting.ts`), and works in one folder too: see [things that aren't in the books](invoicing.md#things-that-arent-in-the-books). It waits for a person to press the button, because these are the books and Biscuit doesn't know which VAT returns have been sent. With two folders, that would be a job every day, so it may need to do sales and payments by itself. That's worth deciding once a real business has used it.

| What happened | Can it be worked out later from the record? |
| :--- | :--- |
| Invoice issued | Yes |
| Payment taken | Yes |
| Till closed | Yes |
| Ticket sold or refunded | Yes, by hand, on the event's own page as now |
| Invoice voided | Yes. The day it was voided is kept from now on. For older ones it's the day it was last changed |
| Credit note | Yes. Its entries say which one they came from, and its date is kept, from now on |
| Refund owed on a credit note | Yes. The credit note says how much |
| Expense claim approved, so there's something to pay | Yes, from the claim |
| Purchase order paid up front by card | **Not yet** |
| Bills, bank lines, card payouts, payroll, assets, CIS | Only done by people with Money |

- **Someone without Money writes no entries, refunds or bills at all.** Otherwise their computer would hold a ledger with only their own sales in it, and its reports would look real.
- **The check against refunding too much uses credit notes** as well as the refunds themselves, which will be in Money. Otherwise someone in sales could refund a customer twice. **Built.**
- **Money says what's waiting:** "3 payments from Everyone aren't in the ledger yet". It checks again before a VAT return, a year end or an accountant's file.
- **Biscuit doesn't keep a record of the VAT returns you've sent,** so it can't warn about one particular payment. It asks you to check the dates. Keeping one is worth doing before anything's added by itself.
- **Anyone who can write to Everyone can say an invoice was paid.** That's true today. The entry shows whose account it came from, and it isn't ticked off until it's matched to the bank.

This is useful even without folders, so it's built early and by itself.

## What people see

**With Money:** as now.

**Without it (built):** about 20 screens read the books, including Reports, Budgets, Cash flow, Dashboards, Ask Biscuit and the simple Money screen. Each says "In Money. Ask Jo", and **a total that needs it isn't shown**, rather than shown wrong. They can still make an invoice, take a payment and see who owes what. Approving a supplier's invoice, paying for an order by card up front and putting ticket sales in the books need somebody with Money, and Biscuit says who.

**Links.** 39 kinds of record point at a customer or a member of staff. Both are in Everyone, so with two folders those links still work. What breaks is the other way round: an order whose bill is in Money. The rule from the start is that **"not here" and "deleted" are different answers**. A link is only ever tidied away if its own folder says the record was deleted.

**Backups.** A computer without Money makes a backup without it, so **at least two people in Money should back up**, and Biscuit warns if only one can. Restoring a backup from before the split, on a computer without Money, leaves the money out. That part is built.

## Joining and leaving

| Someone is | What happens |
| :--- | :--- |
| Added to Money in Google, Microsoft or your server | Biscuit finds it and offers it. They say yes, and it arrives |
| Taken out | The storage refuses them. The screens change at once, and nothing new arrives. A day later, if it's still refused, the records are removed from their computer |
| Offline for a month, then back | The same, from when they're next online |
| Leaving with something unsent | They're told what never reached Money before it's removed |

- **A dropped connection isn't being taken out.** Only a clear "no", while Everyone still answers, counts.
- **Removing records is tidying, not protection.** A computer that never goes online again keeps what it had, and so do its backups.

**Built** (`sync/moneyFolder.ts` and `runTeamSyncNow` in `sync/teamSync.ts`), and where it differs:

- **A deleted folder looks the same as being taken out.** So nothing's removed until a colleague's computer has opened Money since. If the folder's gone, nobody can, and everyone keeps their copy, hidden.
- **Anything that never reached the team is listed**, and the books are then kept for eight days instead of one.
- **What's gone is written down before it's removed.** Otherwise, someone let back in after Biscuit closed half way would delete the books for everyone.
- **Someone joining sees "The books are on their way"** until all of them are here, not half a ledger.
- **It's a tidy-up, not a lock.** A computer that never syncs again keeps what it had, and so do backups. Someone who means to keep a copy can.

**Biscuit never opens a folder because a shared record says to.** Anyone who can write to Everyone could write "Money is over here", and Finance's computers would send the books there. So Everyone only says that Money exists and who to ask. The person picks it from what the storage shows them, and Biscuit names its owner first.

## Switching over

For a team already sharing one folder. A director starts it, from a computer that has everything.

1. **Check.** Every computer used in the last 30 days must be on a version that knows about folders, or it would go on sending bills to Everyone. Biscuit names any that aren't, as locked details do now.
2. **Back up.** It won't go on without one.
3. **Make Money**, and share it with the right people in Google, Microsoft or on your server. Biscuit shows who the storage says can open it, where the storage will say.
4. **Copy money in**, then read it back. Nothing's removed until every record has been checked.
5. **Take it out of Everyone.** It goes from the computers of people without Money at their next sync.
6. **Clean the old files.** Taking something out leaves the words in old change files. Each computer deletes its own files that held any, and the repair Biscuit already does for deleted files puts back only what still counts.
7. **Say what's left** (below).

Stopping at any point leaves everything in Everyone, or in both, and never in neither. Press the button again to finish. While it's going on, other computers keep what they do about money to themselves.

**How it was built, where that differs:**

- **A new folder isn't private everywhere.** On SharePoint, a network drive or your own server, anyone who can open the team's folder can open Money too until somebody changes that. Biscuit says so, shows who SharePoint or Google says can open it where they'll tell it, and won't go on until a person ticks that it's right.
- **The accounts have to be shared first**, so one computer has all of the books.
- **Everyone else's copy goes at their next sync.** A director's or Finance's is hidden, and goes when they choose the Money folder or say they don't need it.
- **Being told the books have moved isn't enough.** Anyone who can write to Everyone can write that note. If the books are still there, nothing's hidden or dropped, and Biscuit names who wrote it. If a forger empties Everyone too, the directors and Finance still have their hidden copies.
- **A director can stop a move** that isn't finished, or that somebody only said had happened, and everyone's books come back. After a real move, the computers with Money say so again if somebody takes the note away.
- **Money can't be picked as the folder everyone uses.**
- **Someone who was away** can still send a bill to Everyone. A computer with both folders moves it into Money, then takes it out. If the same bill was changed in both, a person chooses.
- **Someone who joins at a bad moment** is remembered as new until the move is settled, however many syncs that takes. Their own books were never the team's, so they stay on their computer.
- **Files are cleaned newest first.** In a signed folder, a file that names its space makes later ones that don't look forged, so there every file is written again.

The summaries that newcomers start from are deleted and made again too. `tests/moneyFolder.test.ts` stops the move at every write and carries on, and checks over random histories that nobody without Money can find a word from it in Everyone.

**What can still be found afterwards:**

- Google and Microsoft keep deleted files for a while, and an admin can bring them back.
- Files from a computer that's never opened again stay. The switch-over lists whose they are.
- What's already on people's computers and in their backups, until each one next syncs, or for ever if it doesn't.
- Suppliers' bank details have to be confirmed again in Money, because a confirmation counts by who wrote it.

If that isn't good enough, start a new company folder by hand and delete the old one. Messages then lose who wrote them.

**Going back** to one folder is the same in reverse, and puts the books in front of everyone again. Biscuit says so.

## Then branches

Only once two folders work for a real business. A branch is a folder of customers, with their quotes, jobs, stock and invoices. This is what makes thousands of people possible.

It's harder, because the kind no longer decides: Leeds and Bristol both have customers.

- **Each record carries its folder**, and one that doesn't say is never sent anywhere.
- **Links cross folders for real**, so "In Bristol. Ask Sam" appears on ordinary screens.
- **Moving a customer** makes a copy with a new ID and leaves a note, as in [the design](groups-and-bigger-companies.md#moving-a-record). The files it leaves behind still hold the old words.
- **Finance reads every branch.** With 100 branches, that's a lot of folders for one computer. It's the best reason for a server the company runs itself.
- **Staff and messages stay in Everyone**, so in a company of 5,000 that folder is still too big. Messages will probably need folders by team. This isn't solved.

**The numbers to work to:** aim for 50 people writing to one folder, and warn at 100. Each folder adds about two requests a minute, so someone in three folders makes about 30 every five minutes. SharePoint allows a person 3,000.

## Order of work

Each is a pull request of its own, and changes nothing you'd notice until step 6.

| # | Step | Useful by itself? |
| :--- | :--- | :--- |
| 1 | Every kind of record names its folder, with the test, and sending to the wrong one is refused. **Built** (`sync/folders.ts`) | A safety net |
| 2 | Biscuit says which sales, payments, voids, credit notes, refunds, claims and tills aren't in the books, and puts them in when asked. **Built** | **Yes**, for any team that shares its accounts |
| 3 | Sync runs once for each folder, each with its own engine. Still only one folder. **Built** (`placesOf` in `sync/teamSync.ts`) | No |
| 4 | "Not here" and "deleted" are told apart everywhere. **Built** (`keepLinks` and `letGo` in `sync/tableBridge.ts`) | A safety net, and it fixes three faults in one folder |
| 5 | The screens that need the books say "In Money. Ask Jo", and nothing done without them writes to them. **Built** (`inMoney.ts`, `addToBooks.ts` and `components/InMoney.tsx`) | No |
| 6 | Make Money, switch over, and clean the old files. **Built** (`sync/moneyFolder.ts`, `moveBooks` in `sync/teamSync.ts` and `cleanFiles` in `sync/engine.ts`) | **This is where it goes live**, marked experimental |
| 7 | Joining, leaving, and removing records from a computer. **Built** (`sync/moneyFolder.ts`) | Needed before anyone relies on it |
| 8 | Branches | A plan of its own first |

## Proving it

- **Nobody ever ends up with a word from a folder they can't open.** Random histories, with people who can each open different folders, who join, leave and go offline. After each one, search every computer, change file and summary for words planted in Money.
- **The books come to the same total** as if one person had done everything on one computer.
- **Interrupt the switch-over** after every step, and carry on. Then do it with a computer that's been away the whole time.
- **Try to cheat:** use up Money's IDs from Everyone, point at a false Money folder, change a role in the browser's tools, and send a bill from an old version.
- Then real SharePoint with three accounts: a director, someone in Finance and someone in sales. Then an accountant, on whether the ledger's right.

## What it won't do

- Stop someone who can open Money from copying it.
- Hide an invoice or what's been paid on it. Everyone in the team sees those.
- Hide what a supplier was paid from someone who can see the order, unless costs are locked too.
- Make Biscuit ready for thousands of people. That needs branches, an answer for messages, and proof on real accounts at each size.
