# Apps only some people can read: design

**Status, 29 December 2026: a proposal. None of it is built.** It's step 5 of [building your own apps](app-builder.md), and it settles how that step fits with [bigger companies](groups-and-bigger-companies.md).

A private app would be for things like grievances, pay reviews or a sale you haven't announced. Colleagues who aren't in it would never receive what's in it.

## The short answer

**Lock private apps, and keep shared folders for departments.** They do different jobs, and neither has to wait for the other.

| | Locked for a group | A shared folder of its own |
| :--- | :--- | :--- |
| Set up by | Whoever makes the app, in Biscuit | Someone who can make and share folders in Google, Microsoft or on your server |
| Works on | Every kind of storage | The same, but on some a new folder is open to the whole team until somebody changes that |
| Built already | The keys, the groups and the code checks, for [locked details](field-permissions.md) and [private channels](messages.md#how-private-channels-work) | One extra folder, [Money](folders-plan.md). A record's kind decides its folder, so two apps can't have different ones yet |
| Other people can tell | That something's there, who changed it and when | Nothing |
| Other people can damage it | They can delete or write over locked files. Biscuit has to put them back | No. The storage refuses them |
| Good for | A few people and one subject | A department, a branch, or hundreds of people |

If a company later has a folder for HR, an app could live there instead, with no lock needed. That comes with [branches](folders-plan.md#then-branches), and nothing here gets in its way.

## Where things stand

An app says who can open it, but that only tidies the menu. In a trial with today's code, Jo made a board for Finance and shared it through a pretend cloud. Rae isn't in Finance and can't open the board. **Her computer received all of it,** in seven kinds of record:

| Kind of record | What Rae had |
| :--- | :--- |
| The board | Its name, columns and choices |
| Its items | Everything, including the answers sent on a form |
| Comments | All of them |
| Its form | Its name |
| Approvals | The form's name and every answer, in words |
| Tasks | The item's name, from an automation |
| Time records | The item's name, from a timer |

An item on a different board, open to everyone, also had the private item's name in it: once from a link, and once from an automation.

So locking the board and its items isn't enough. The other places have to be closed too, and that's most of the work.

## What it would be like

1. **New app → Who it's for → Only a group.** Choose a group you're in charge of, or make one. These are the groups in **Management → Who can see what**.
2. Biscuit says who'll be able to read it, and who's still waiting for their computer to be let in.
3. For people in the group, it's an ordinary app with a small lock beside its name.
4. For everyone else, there's nothing. It isn't in their menu, search or totals.

It would need team sync. **Just me** is still there for things nobody else should have.

## To decide

| # | Question | Suggested |
| :-- | :--- | :--- |
| 1 | Lock private apps, or give each one a folder? | **Lock them.** Folders stay for departments and branches |
| 2 | Can one board in an app be private? | **No, the whole app or none of it.** Otherwise links and totals between its boards would give things away |
| 3 | Who's in charge? | **Whoever makes the group, and only them,** as for locked details. The MD isn't let in automatically |
| 4 | Do other people see that it's there? | **Not on screen.** Someone who looks in the shared folder could tell that a locked app exists, but not its name |
| 5 | Can an app you already have be made private? | **Not at first.** Everything it ever held is still in the shared folder. Later, Biscuit could make a private copy, and say plainly that the old one can't be taken back |
| 6 | Can people outside the group fill in its forms? | **Not at first, but it's worth adding.** "Report a concern" needs it. They'd be able to send, but not read |
| 7 | What can leave the app? | **Nothing by itself.** See [below](#closing-the-other-places) |
| 8 | If two people change the same item while apart? | **The later one shows, with the other beside it to choose from,** as for locked details |

Questions 5 and 6 are the ones most worth disagreeing with.

## Closing the other places

| Place | What would happen |
| :--- | :--- |
| Links to customers, jobs, suppliers and stock | They work, and are locked with the item. "On your boards" shows them only to the group |
| Links from other boards | A board outside the app can't point at one inside it |
| Automations | They can change items, and tell people in the group. They can't add a task, or an item to a board outside the app |
| Approvals | Only people in the group can be asked, and the request is locked too |
| Time records | They say "Private app", never the item's name |
| Totals, workload, dashboards and portfolios | Worked out on each computer, so only the group sees them. If a dashboard is shared, everyone else is told it uses something they can't open, not given a wrong total |
| Photos | Their keys are on the item, so locking the item locks them |
| Saving the app as a file | As now: the design only, and only by someone who could change the app |
| Announcements, webhooks and the activity log | Left out |
| Backups | In the group's own backups, readable unless [backups are encrypted](encrypted-backups.md). Never in anybody else's |

Every kind of record that can point at a board item would have to say what it does with a private one. A test would fail if a new one didn't, as there is for folders.

## How it would work

- Each private app uses its group's key, locked separately for each computer of each person in the group.
- **Every record is sealed whole:** the app, its boards, items, comments, forms and approvals. What's left outside is a random ID, the group, who wrote it and when.
- **Each computer writes its own copy of what it changes.** Readers take the newest. The [trial for locked details](field-permissions.md#what-was-tried) showed why: with one shared copy, someone who couldn't read it could still wipe it for everyone.
- Sizes are rounded up, so a long item doesn't stand out.
- Sealed records would be new kinds. An older version shouldn't show them or change them, but that has to be tried.

### Speed

Sealing 5,000 items, the most a board can hold, with ten columns filled in on each:

| | Time to seal | Time to open | Size |
| :--- | :--- | :--- | :--- |
| Not locked | | | 3.5 MB |
| Locked, exact sizes | 0.4 s | 0.5 s | 5.0 MB |
| Locked, rounded as locked details are | 0.6 s | 1.0 s | 14.3 MB |

That was today's code, outside a browser, on a development computer. It gets the key ready again for every record. In a simpler test in Chrome that did so once, 5,000 took under 0.1 seconds each way. So time isn't the problem, but size could be. Locked details are rounded to 2 KB, which is too coarse for small items, so smaller steps need trying.

**Taking someone out changes the key,** so everything is sealed and sent again. For a full board that's the whole size above, once.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Reading it with the browser's tools, or in the shared folder | It never arrives unlocked | Who wrote what and when, how many records there are, and roughly how big |
| Changing your role or department in Biscuit | Roles have no say. Keys go to computers, by account | None known |
| Deleting or writing over locked records | Ignored, and put back by any computer in the group that has them | It may be missing until one of those is on |
| Making an app with the same name, to trick someone into using it | It's a separate app, and shows whose account it came from | Someone who doesn't look |
| Someone in the group passes it on | None | Anyone who can read it can copy it |
| A lost computer | Take it out of the group | What's already on it, unless its disk is encrypted |
| Whoever runs your Google or Microsoft account | They can't open what's locked | They could reset a colleague's password and sign in as them |

**If the only person in a group leaves or loses their computer, the app is gone,** apart from their backups. So Biscuit would ask for at least two people.

**Private doesn't mean exempt.** People can still ask what you hold about them, so whoever answers those requests needs to be in the group, or to ask it. This isn't legal advice.

## Steps

Each is its own pull request, and useful without the next.

1. **New private apps:** boards, items, comments, photos and links out, with every place in the table above closed. Forms and approvals aren't offered yet.
2. **Forms, approvals and time** inside the group.
3. **A private copy** of an app you already have.
4. **Forms from people outside the group,** who can send but not read.

Steps 1 to 3 would be marked experimental until somebody outside the project has tried to break them.

## How it would be checked

- The trial above, run again: a marker word in every part of a private app, and none of them on Rae's computer or in the shared folder.
- Someone outside the group deleting and writing over locked records many times. Nothing is ever lost.
- People joining, leaving, being away for a month and changing computers, in a random order.
- The version before it, sharing the same folder.
- A full board on a phone-sized screen.
- Each safeguard broken on purpose, to see a test fail.
- Then two people on real Google and Microsoft accounts.
