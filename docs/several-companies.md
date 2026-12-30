# Running more than one company

**More → Your companies**, or press **Companies** beside the logo in the full view.

Each company is completely separate: its own customers, books, VAT number, invoice numbers, stock, team and backups. Nothing is copied from one to another. If you only have one business, nothing changes.

To start the next one with the same forms, wording and settings, [save a set-up and reuse it](set-ups.md).

1. Type the new company's name, choose [where it is](countries.md) and [what it keeps its books in](home-currency.md), and press **Add and open**. It starts empty, with the same passcode if you have one.
2. Set up its backups before you put real records in, and turn on encryption if you use it. Neither carries over.
3. To move between them, press the company's name at the top. Its name and colour always show, so you can see which one you're in.

## What to know first

- **Only the company that's open is working.** The others don't sync, back up, send reminders, take card payments or collect enquiries until you open them. If you need two going all day, use two browsers or two computers.
- **HMRC and Stripe disconnect every time you switch**, and so does a second Google or Microsoft account unless both companies use it. Otherwise one company's VAT return or payments could go through the other's. Connect them again when you need them. Switching needs the internet for this.
- **Every tab follows.** Switch in one and the others move too. Anything you were in the middle of typing in them is lost.
- **Your role is the same in all of them.** If you're MD in one, you see the MD's screens in the others.
- **The same customer in two companies is two records.** Each company decides what it does with their details.
- **"Remove my data from this computer" removes the open company only.** It says which others stay.

## Backups

They can all go to the same Google Drive, OneDrive, folder or server. The first company's files keep the names they always had. The others' say which company they're of, so one is never offered another's backup or clears it away.

**On a new computer:** sign in, and the first company's backup is offered as usual. For the others, open **Your companies**, press **Look in your backups**, then **Add it here**. It opens empty and offers its own backup.

A company's name is in its backups' file names, even if they're encrypted.

## Their figures together

Each company can save a locked file of its totals, and you can [see them side by side](head-office.md).

## What they can't share

- **A team space.** Their records would be mixed on everyone's computer.
- **A phone and forms relay.** It hands each call and enquiry over once, so one company would get the other's.
- **A customer portal.**
- **Backups in a folder the other company's staff can open.** Biscuit CRM checks when you choose one.

These are checked between your own companies in this browser. Biscuit CRM can't see what you've set up on another computer.

## How it works

A company is a workspace: a database of its own in the browser, and its own settings. The other way would be a company on every record, and one screen that forgot to check would put one company's sales in another's VAT return.

When you switch, the page carries on for a moment before it reloads. In that moment it still sees only its own company's settings, and can't change the next one's (`packages/storage/src/workspace.ts`).

This keeps honest mistakes out. It isn't encryption: someone with the same computer login and technical knowledge could still read browser storage. Tests are in `tests/companies.test.ts`.
