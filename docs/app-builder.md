# Building your own apps

**Status, 29 December 2026: steps 1 to 4 are built.** You can make [apps of your own](boards-and-workload.md#apps-several-boards-that-work-together), with [columns that work something out](boards-and-workload.md#columns-that-work-something-out), [rules](boards-and-workload.md#what-a-column-insists-on), [links to customers, jobs, suppliers and stock](boards-and-workload.md#links-to-customers-jobs-suppliers-and-stock) and [photos](boards-and-workload.md#photos), and [save one as a file](boards-and-workload.md#saving-an-app-as-a-file) for someone else. [Private apps](private-apps.md), the first part of step 5, are built and experimental. The choices [at the end](#to-decide) were agreed as suggested.

An app is a set of lists that work together, made without writing code: equipment and its servicing, or suppliers and their yearly assessments.

## Where things stood

This is what there was before step 1.

Boards already do much of this, so the suggestion is to build on them and not start a second system beside them.

| An app needs | Today | Missing |
| :--- | :--- | :--- |
| Its own records | Boards, with up to 30 columns of 13 kinds | Photos, and columns that work something out |
| Links between records | To customers, your team, and items on other boards, from both ends | Links to jobs, suppliers and stock |
| Forms | On any board, with "only ask if" and up to five people to agree | Photos |
| Rules | Forms can insist on an answer | Boards can't: any column can be left empty |
| Workflows and automations | Per board | They run only while Biscuit CRM is open on the computer that switched them on |
| Dashboards | One can be made with a ready-made app | Nothing shows on the app itself |
| Permissions | Who can open a board, and choices only managers can pick | They shape the screens. Everyone in the team's space still receives the records |
| Being an app | Eight ready-made ones, which become ordinary boards | You can't make, change, name or copy an app of your own, or open it from the menu |

## What it would be

**Apps and boards → New app.** Name it, choose a picture and who it's for, then add boards: new ones, or ones you already have. With a ready-made app you can change its name and its boards' names, and leave boards out, before you make it. Their columns can be changed afterwards.

The app then has one page of its own, with its boards as tabs, its forms, and a front page of up to six figures or charts. It's in the menu for the people it's for, if they can open at least one of its boards. A board can be in one app for the team at a time. It can be in an app of your own as well. Removing an app leaves its boards and their items alone.

### Columns that work something out

You choose from a list. There's nowhere to type a formula.

| Kind | Example |
| :--- | :--- |
| Two columns added, taken away, multiplied or divided | How many × price each |
| A total, count, average, lowest or highest of linked items | What a van's repairs have cost |
| A date plus a number of days or months | Next service, 12 months after the last |
| Days until or since a date | Days until the MOT |

Nobody types in these columns. They're worked out when they're shown and never saved, so two computers can't disagree about them. They can use typed columns, and totals from other boards, such as a budget less what's been spent. A total can't be added up again, so they can't go round in circles. If a number is missing, the answer is blank, not nought.

### Rules

A column can be marked **has to be filled in**, always or only when another has a certain choice, such as a reason when the result is "Failed". Numbers can have a lowest and highest, and a text column can be marked **no two the same**, for serial numbers.

Rules apply when someone adds or changes an item. Existing items that break one are listed, not changed. "No two the same" can only check what a computer has, so two people apart can both use a number. Biscuit CRM points it out after they sync.

### Copying an app

**Save as a file** keeps the design: boards, columns, links, rules, forms, front page and automations. It has no items in it, and no names of customers or staff. Someone else can open it to make their own copy.

A file could come from anyone, so it's checked in the same way as what arrives from a colleague. You see what's in it before anything is made, you choose who it's for, and its automations start switched off.

### More ready-made apps

Six from the comparison that aren't covered yet: equipment maintenance, quality control, compliance inspections, supplier assessments, customer onboarding, and things the business owns.

## Keeping it safe

- **No code, ever.** An app is a description that Biscuit CRM reads. It can't run a script, show its own web page or send anything to another website.
- **Limits:** 30 apps, 10 boards in each, and the same 30 columns and 5,000 items a board has now.
- **Nothing new is hidden by making an app.** It says who can open it, and that everyone in the team's space receives the records.
- **Really hiding an app** from people means encrypting its items, as locked details are now. That's step 5, because it changes how boards are shared.

## Team sync and older versions

Apps would be shared as boards are, and ones marked **Just me** stay on your computer.

Someone on an older version is the main risk. In a trial with today's code, changing an item kept what a newer version had put on it, but changing the board's **columns** removed any kind the older version didn't know. So new kinds of column and rules would be kept beside the columns, in a place the trial showed is left alone. An older version wouldn't show them or follow the rules, but shouldn't lose them. That was then tried for real, with the older version and the new one sharing a folder in two browsers. The older one renamed a board, added a column and changed an item. Every sum and rule came back unchanged.

## Speed

Adding up linked items one record at a time took about 150 ms for 2,000 records and 5,000 linked items, which you'd notice as you type. Going through them once took under 1 ms, so that's how it would work. Both were measured on a development computer, not a phone.

## Steps

Each is its own pull request, and useful without the next.

1. **Apps of your own** (built): name, icon, boards as tabs, a place in the menu, a front page, and the six new ready-made ones.
2. **Columns that work something out, and rules** (built)**.**
3. **Links to jobs, suppliers and stock** (built)**,** and what's on boards shown on the record itself, customers included.
4. **Photos, and saving an app as a file** (built)**.** Photos are made smaller first, encrypted, and sent separately from team sync, as files in messages are.
5. **Apps only some people can read,** using the groups from [locked details](field-permissions.md). [Private apps](private-apps.md) are locked, and the first part is built. Shared folders are kept for the departments of [bigger companies](groups-and-bigger-companies.md).

**Left out:** drag-and-drop page layouts, typed formulas, scripts, a shop for other people's apps, and automations that run while Biscuit CRM is closed. That last one needs a server, so it belongs with the plan for two-way email and texts.

## How it would be checked

- Tests for each rule and sum, including blanks, dividing by nought, month ends, and deleted boards and columns.
- Damaged and hostile app files, which must be refused or cleaned without making anything.
- Two versions of Biscuit CRM sharing a space, to show the older one doesn't remove what the newer one added.
- A browser run for each step, at phone and computer sizes: make each of the eight apps in the comparison from nothing, and use it.
- Each safeguard broken on purpose, to see a test fail.

## To decide

| | Question | Suggestion |
| :-- | :--- | :--- |
| 1 | Build on boards, or start again? | Build on boards. Forms, automations, workload and dashboards already work with them |
| 2 | Who can make an app? | Anyone can make one for themselves. Team leaders and above can make one for other people. Boards on their own stay as they are, so anyone can still make one for anybody |
| 3 | Where do apps go in the menu? | Under a heading of their own. Each person can hide ones they don't use |
| 4 | Typed formulas? | No. A list of sums covers the examples here, and can't be used to run anything |
| 5 | What if an existing item breaks a new rule? | List it, and leave it alone until someone changes it |
| 6 | Share apps as files? | Yes, the design only, never the records |
| 7 | Hide apps from some people properly? | Yes, but last. Until then, say plainly that it isn't hidden. Decide it with the plan for [bigger companies](groups-and-bigger-companies.md) |
| 8 | What order? | As above. Step 1 makes it an app builder, and step 2 makes it a useful one |
