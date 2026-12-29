# Your own tax rates, outside the UK

**Money → Tax rates**, or **Finance → Books and tax → Tax rates**. It's there for a company [outside the UK](countries.md). In the UK, Biscuit CRM works out VAT by itself.

**You type in the rates. Biscuit CRM does the sums.** It doesn't know what you should charge, on what, or when you have to register. Ask your tax office or an accountant, and check again when rates change.

## Adding a rate

- **What to call it:** what you'll choose it by, such as Ontario, or Texas.
- **The tax:** its name as it should show on an invoice, and its percentage, with up to 4 decimal places.
- **We can claim this back on what we buy:** tick it if you can. Tax you can't claim is counted as part of what something cost.
- **Another tax on the same sale:** for a place with two, such as GST and PST. Each is rounded by itself and shown by itself.

The first one becomes your usual rate, which new sales start on. You can choose another, or **No tax**, on any line.

**A customer who's always charged something else**, such as another state's rate or none, can have their own: open the customer, edit their details, and choose **Tax they're charged**. Theirs comes before a stock item's.

## Changing one

A rate can't be edited, because that would change invoices you've already sent. Add the new one, then press **Stop using** on the old one and choose which takes its place. Stock, customers and repeat invoices move to it. Invoices and quotes already made keep the one they had.

## What it does with them

- **Invoices, quotes, credit notes and receipts** show each tax by name, with your tax number if your country has one. In Australia, an invoice with GST on it says Tax invoice.
- **Bills, bank payments and expenses:** what you can claim back is kept apart, and the rest is part of the cost. If the tax typed from a bill or receipt doesn't match one of your rates, it all counts as cost.
- **What you've charged and paid:** totals for any dates, by rate and by tax, to download as a spreadsheet. **It's not a tax return.** Biscuit CRM doesn't know any other country's return, and sends nothing.
- **From Xero or QuickBooks,** a line keeps the tax that was charged, even at a rate you haven't added.

## What it doesn't do

- Look up a rate from an address, or tell you that you've sold enough somewhere to register there.
- Charge tax on tax, or stop at a maximum.
- Count tax when an invoice is paid. It goes by the invoice's date.
- Record tax you owe on something bought from abroad without it.
- Show prices without tax at the till. They include it, as in the UK.

**No accountant outside the UK has checked this yet.** Try it beside what you use now before you rely on it.

## With a team

Everyone shares one list. If two people change it while apart, every rate either of them added is kept, and the last thing said about each one counts. A change by anyone except the person who first set them waits until a director or Finance has said yes. What a rate means is kept in each line of an invoice, so it's right even on a computer that hasn't had the list yet.

## How it works

`packages/storage/src/taxRates.ts` has the rates and the sums. A code such as `own:BC|GST=5+|PST=7` is the whole rate, and `+` means it can be claimed back. Everything else asks `vat.ts`, as it does for UK VAT. `taxReport.ts` adds up the ledger. Tests are in `tests/ownTax.test.ts`.
