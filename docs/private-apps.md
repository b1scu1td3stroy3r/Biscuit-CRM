# Apps only some people can read

**Status, 30 December 2026: all four steps are built, and experimental.** You can make a new private app with boards, items, comments, photos, forms, approvals and recorded time, or a private copy of one you have. People outside the group can send you a form without being able to read anything. Nobody outside the project has tried to break it, so don't rely on it for anything that would do real harm if it got out. It's step 5 of [building your own apps](app-builder.md), and it settles how that step fits with [bigger companies](groups-and-bigger-companies.md).

A private app is for a few people and one subject, such as grievances, pay reviews or a sale you haven't announced. Colleagues who aren't in it never receive what's in it.

## Using it

You need team sync, and yourself on the team list.

1. **Management → Who can see what → New group.** Name it and tick who's in it. You're in it already, and in charge of it. If you're on the simple view, **More → Show everything** brings up Management. On a shared folder or your own server, [check each person's code](field-permissions.md#using-it).
2. **Apps and boards → New app.** Under **Who it's for**, choose **Locked for…** your group. Biscuit CRM says who'll be able to read it, and who hasn't been let in yet.
3. It works like any other app, with a small padlock beside its name. Nobody else sees that it's there.

| To | Do this |
| :--- | :--- |
| Add someone | Add them to the group. They get everything in it |
| Take someone out | Take them out of the group. It goes from their computer at their next sync, and they get nothing new |
| Choose between two changes | If two people change the same item while apart, the later one shows, with the other beside it. Either of you can choose |
| Use a form | Open a board and press **Forms**. Only the group can fill it in, or be asked to agree it |
| Let people outside send a form | Change the form and tick **Let people outside the group send this**. See [below](#forms-from-people-outside) |
| Record time | On an item, or under **Time**. Only the group sees it, and it can't be for a customer or billed |
| Make a private copy of an app you have | Open the app and press **Private copy**. See [below](#a-private-copy-of-an-app-you-have) |
| Get one back from a backup | It opens on your computer only. If its group has gone, make a new one and lock it for that, at the top of **Apps and boards** |

**Things to know:**

- **An app or board you have already can't be made private,** because colleagues have had what's in it. You can make a private copy, and carry on in that.
- **Put at least two people in the group.** The key is only in your browsers. If you're alone in it and lose the computer, only your backup has the app.
- **Update everyone in the group first.** An older version doesn't show private apps, or shows them without their forms, requests and time.
- **Each step needs somebody in the group.** If a form has to go to a director and the only one in the group sent it, Biscuit CRM says nobody can agree it. Add someone, or ask a person by name.
- **If two people decide at the same moment,** one saying yes and one no, it counts as turned down.
- **Backups aren't locked** unless [you've switched that on](encrypted-backups.md). Yours has the app in it.

The rest of this page is why it works this way, and what's next.

## The short answer

**Lock private apps, and keep shared folders for departments.** They do different jobs, and neither has to wait for the other.

| | Locked for a group | A shared folder of its own |
| :--- | :--- | :--- |
| Set up by | Whoever makes the app, in Biscuit CRM | Someone who can make and share folders in Google, Microsoft or on your server |
| Works on | Every kind of storage | The same, but on some a new folder is open to the whole team until somebody changes that |
| Built already | The keys, the groups and the code checks, for [locked details](field-permissions.md) and [private channels](messages.md#how-private-channels-work) | One extra folder, [Money](folders-plan.md). A record's kind decides its folder, so two apps can't have different ones yet |
| Other people can tell | That something's there, who changed it and when | Nothing |
| Other people can damage it | They can delete or write over locked files. Biscuit CRM has to put them back | No. The storage refuses them |
| Good for | A few people and one subject | A department, a branch, or hundreds of people |

If a company later has a folder for HR, an app could live there instead, with no lock needed. That comes with [branches](folders-plan.md#then-branches), and nothing here gets in its way.

## Where things stand

An app says who can open it, but that only tidies the menu. Before private apps, in a trial, Jo made a board for Finance and shared it through a pretend cloud. Rae isn't in Finance and can't open the board. **Her computer received all of it,** in seven kinds of record:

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

## A private copy of an app you have

**It can't take back what colleagues have already had.** It's for what you add from now on.

It takes someone who could change the app, and a group they made. Before anything's copied, Biscuit CRM says what will go in it and what won't.

| Copied | Not copied |
| :--- | :--- |
| Boards, items, comments and photos | Boards in the app that you can't open |
| Forms, and what's been agreed on them | Requests still waiting to be agreed. Whoever they're with may not be in the group, so send those again |
| The front page | Recorded time, or the same hours would count twice |
| Your automations, switched off | Automation steps that add something outside the app |

- **The old app stays as it is.** From then on they're separate. If nobody needs the old one, open each of its boards and delete them.
- **Deleting the old one doesn't touch the copy.** Everything in the copy has a new ID, and each photo is encrypted again with a new key.
- **If a photo can't be fetched, nothing's copied.** You can then choose to go on without it.
- **If a form asks for somebody who isn't in the group,** you're told, so you can choose someone who is.

## Forms from people outside

For something like **Report a concern**, where anyone should be able to tell a few people, and nobody else should know what they said.

1. Make a form on one of the app's boards, and tick **Let people outside the group send this**. Only whoever made the group can.
2. After the next sync, everyone else has it under **Forms → Send in private**. It says who'll read it before they write anything.
3. What they send becomes an item on the board, and says who it's from.

| | |
| :--- | :--- |
| **Everyone in the business can see** | The form's name, what it's for, its questions, and who's in the group |
| **Only the group can read** | What's sent. Not even the computer it was sent from can open it again |
| **They can be asked for** | Words, numbers, dates, choices, ticks, web links and a colleague. Not photos, customers, or anything on another board |

**Tell people this before they rely on it:**

- **It isn't anonymous.** The group sees who sent it.
- **Someone who looks in the shared folder can tell that a person sent something, and when.** It doesn't say who it's for or which form it was, but if you only have one form like this, they could guess.
- **On a shared folder or your own server, names aren't proved.** Someone could make a form of their own that looks like yours. It says who made it, and who reads it, so check with them in person. On Google Drive and OneDrive the account settles it.
- **Whoever sends one doesn't hear back.** Speak to them.
- **If it's about somebody in the group, they'll read it.** Think about who's in it, and say where else people can go.

**Nothing's lost on the way.** Anyone can delete files from a shared folder, so the sender's computer keeps the locked copy until someone in the group has collected it, and sends it again if it goes missing. If the form's been changed meanwhile, whatever no longer fits goes in a comment. If the form's been deleted, it can't arrive, and the sender's screen goes on saying it hasn't been collected.

**After taking someone out of the group,** anything sent before the sender's next sync is still locked for their computer too.

## What was decided

| # | Question | Decision |
| :-- | :--- | :--- |
| 1 | Lock private apps, or give each one a folder? | **Lock them.** Folders stay for departments and branches |
| 2 | Can one board in an app be private? | **No, the whole app or none of it.** Otherwise links and totals between its boards would give things away |
| 3 | Who's in charge? | **Whoever makes the group, and only them,** as for locked details. The MD isn't let in automatically |
| 4 | Do other people see that it's there? | **Not on screen.** Someone who looks in the shared folder could tell that a locked app exists, but not its name |
| 5 | Can an app you already have be made private? | **No, but you can make a private copy.** Colleagues have had everything the old one held, and it's been in the shared folder. Biscuit CRM says so before it copies anything |
| 6 | Can people outside the group fill in its forms? | **Yes, if whoever made the group says so.** "Report a concern" needs it. They can send, but not read |
| 7 | What can leave the app? | **Nothing by itself.** See [below](#closing-the-other-places) |
| 8 | If two people change the same item while apart? | **The later one shows, with the other beside it to choose from,** as for locked details |

## Closing the other places

| Place | What happens |
| :--- | :--- |
| Links to customers, jobs, suppliers and stock | They work, and are locked with the item. "On your boards" shows them only to the group |
| Links from other boards | A board outside the app can't point at one inside it |
| Automations | They can change items, and tell people in the group. They can't add a task, or an item to a board outside the app |
| Forms | Locked with the app. Only the group can fill them in, unless one's been opened to people outside |
| Approvals | Only people in the group can be asked, however senior anybody else is. The request, with its answers, is locked too |
| Time records | Locked. They can't have a customer or be billed, because an invoice would carry the words outside |
| Workload and portfolios | Worked out on each computer, so only the group sees them |
| Dashboards | Can't use a private board. The app's own front page can |
| Photos | Their keys are on the item, so locking the item locks them |
| Saving the app as a file | As now: the design only, and only by someone who could change the app |
| Announcements, webhooks and the activity log | Left out |
| Backups | In the group's own backups, readable unless [backups are encrypted](encrypted-backups.md). Never in anybody else's |

## How it works

- Each private app uses its group's key, locked separately for each computer of each person in the group.
- **Every record is sealed whole:** the app, its boards, items, comments, forms, requests to agree and time. What's left outside is a random ID, the group, who wrote it and when. Not even what kind of record it is.
- **Each computer writes its own copy of what it changes.** Readers take the newest. The [trial for locked details](field-permissions.md#what-was-tried) showed why: with one shared copy, someone who couldn't read it could still wipe it for everyone.
- **What arrives can only go where its key belongs.** Someone in one group can't use it to change a board outside it, or another group's. And an ordinary, unlocked record that says it's on a private board isn't shown there.
- Sizes are rounded up, so a long item doesn't stand out.
- On computers in the group, the records are kept with other boards' and marked, so team sync leaves them alone. An older version doesn't know about sealed records, and leaves them as they are.
- A change made without knowing that somebody had deleted the item brings it back, so nobody's work vanishes.

### Speed

Sealing 5,000 items, the most a board can hold, with ten columns filled in on each:

| | Time to seal | Time to open | Size |
| :--- | :--- | :--- | :--- |
| Not locked | | | 3.5 MB |
| Locked, exact sizes | 0.4 s | 0.5 s | 5.0 MB |
| Locked, rounded as locked details are | 0.6 s | 1.0 s | 14.3 MB |

That was measured before it was built, outside a browser, on a development computer. Private apps go up in steps of 512 bytes instead of 2 KB. With it built, sending a full board like that one took about 1.5 seconds and added 9 MB to the shared folder. A colleague's computer took about 2 seconds to take it in. Taking someone out sent the 9 MB again.

**Taking someone out changes the key,** so everything is sealed and sent again, once.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Reading it with the browser's tools, or in the shared folder | It never arrives unlocked | Who wrote what and when, how many records there are, and roughly how big |
| Changing your role or department in Biscuit CRM | Roles have no say. Keys go to computers, by account | None known |
| Deleting or writing over locked records | Ignored, and put back by any computer in the group that has them | It may be missing until one of those is on |
| Making an app with the same name, to trick someone into using it | It's a separate app, and shows whose account it came from | Someone who doesn't look |
| Someone in the group writes something false | It can't leave the app, or change anything outside it | They can change anything in it, as in any app. They could make a change look like a colleague's, **including who agreed something** |
| Someone in the group passes it on | None | Anyone who can read it can copy it |
| A lost computer | Take it out of the group | What's already on it, unless its disk is encrypted |
| Whoever runs your Google or Microsoft account | They can't open what's locked | They could reset a colleague's password and sign in as them |

**If the only person in a group leaves or loses their computer, the app is gone,** apart from their backups. So Biscuit CRM asks for at least two people.

**Private doesn't mean exempt.** People can still ask what you hold about them, so whoever answers those requests needs to be in the group, or to ask it. This isn't legal advice.

## Steps

Each is its own pull request, and useful without the next.

1. **New private apps** (built)**:** boards, items, comments, photos and links out, with every place in the table above closed.
2. **Forms, approvals and time** (built) inside the group.
3. **A private copy** (built) of an app you already have.
4. **Forms from people outside the group** (built), who can send but not read.

All of it stays marked experimental until somebody outside the project has tried to break them.

## How it was checked

**Tested automatically,** with whole copies of Biscuit CRM sharing a pretend Google Drive: two people in the group, a director outside it, and someone attacking the shared folder.

- A marker word went in every part of a private app: its name, boards, columns, items, comments, photos and what automations wrote. None of it was on the director's computer, in her backup, or readable in the shared folder.
- Locked records were deleted and written over six times. Nothing was lost.
- People were added and taken out, used a second computer, changed the same thing while apart, and restored old backups.
- Someone in the group tried to change boards outside it. Someone taken out tried their old key, and tried sending an ordinary item with a private one's ID.
- Forms were sent, agreed in turn, turned down, taken back and decided by two people at once. Unlocked requests that claimed something private was agreed were ignored, and the group's key couldn't be used to make a request, form or time record outside the app.
- An app everybody had was copied, then the old one deleted. The copy kept everything, photos too, and nobody outside the group received any of it.
- Somebody outside sent a form. Their own computer couldn't open it afterwards, and nothing in the shared folder said who it was for. It was deleted and written over on the way, and still arrived. Sending one in a colleague's name didn't work, nor did sending a colleague's again.
- Each safeguard was then broken on purpose, to see a test fail.

**In Chrome** (29 December 2026): three separate browsers with made-up people, sharing through a simple WebDAV server on one computer, with codes checked between them. Two were in the group. The third was a director on the version before this one, and had none of it on her computer or in the shared files. One person changed an item with no internet while the other changed it too, and chose between them afterwards. Then one was taken out, and it went from their computer. Adding the older version to the group showed nothing there, and broke nothing.

**Still to do:** two people on real Google and Microsoft accounts, a real phone, and somebody outside the project trying to break it.
