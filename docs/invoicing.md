# Invoicing

Finance → **Invoices**. Everything here is built into Biscuit CRM: no Xero, QuickBooks or paid email service.

## What it does

- **Who it's from**: your business name and address are asked for before your first quote or invoice. The sample business has made-up ones, and everything it makes is marked SAMPLE.
- **Create invoices** from scratch, from a won deal, or from an order that's been dispatched on account (Finance shows how many are still to be invoiced, and asks first if the customer already has an invoice that could be for it), with several lines, a VAT rate per line, payment terms and a note.
- **Issue** fixes the number (a gap-free `INV-0001` run, as HMRC requires; with team sync on, each device has its own run, such as `INV-K7Q-0001`, so two people can't use the same number), the invoice date and the due date. On invoice-basis VAT, it posts the sale and output VAT to the ledger.
- **Supply date**: when the work was done or the goods delivered, which UK invoices must show. It's the invoice date unless you say otherwise, and an order fills in its dispatch date. If a VAT-registered business supplied more than 14 days before invoicing, Biscuit CRM warns that the VAT may belong to an earlier period: it still records it on the invoice date.
- **What's missing**: the invoice form lists anything a UK invoice must show that isn't filled in yet, such as the customer's address.
- **PDF** made in the browser. It has your business details, VAT number, each line's VAT rate, totals and how to pay.
- **Send** emails the PDF from your own Gmail or Outlook. Until you allow email sending, Send downloads the PDF and opens your mail app instead.
- **Payments**: full or part, in the invoice currency. On cash-basis VAT the sale and VAT are recognised when paid.
- **Bank statements** (Finance → Bank Reconciliation): a line that matches a payment you've already recorded is ticked off rather than posted again, and one that pays an open invoice can be recorded against it.
- **Credit notes** (Credit Control → Issue Credit Note) come off what the customer owes, oldest invoice first. Anything over that waits under **Refunds to pay**, and the customer shows as "You owe them", until you mark it as paid or match it to the bank line. For returned goods, say how many came back: the amount and VAT are worked out from what was charged, and the stock goes back on the shelf unless you untick it. Print a copy for the customer from the same page. The VAT rate is taken from the customer's invoices when they all use the same one; otherwise you choose it. Nobody can be credited more than they've paid: if a payment is missing from Biscuit CRM, record it first. **Email** sends the customer the credit note as a PDF.
- **Overseas customers**: use *Service supplied outside the UK* for services where no UK VAT is due because of where the customer is. It charges no VAT but counts in box 6. *Outside the scope of VAT* is for money that isn't a sale at all, such as grants, and counts in no box.
- **Reminders**: a polite note 3 days before the due date, then 1, 14 and 30 days after (each can be changed or switched off). Reminders stop once the invoice is paid, never repeat, and never go back a stage. They can go out automatically while someone in Finance or the MD has Biscuit CRM open.
- **Credit holds**: a customer goes on hold when an invoice is too many days overdue (30 by default), when they go over their credit limit, or when Finance puts them on hold. Orders on account are blocked for held customers; paying by card up front still works. Credit Control shows what each customer really owes.
- **Multi-currency**: invoice in EUR, USD and others. The GBP rate is fixed when the invoice is issued (use **Today** for the central-bank reference rate, or type your own). The PDF shows the VAT in sterling, as UK VAT invoices must. The ledger stays in GBP, and the difference between the invoice rate and what actually reaches your bank is posted to `7900 Exchange Rate Gains and Losses`.

## Allowing email sending (one-off)

Biscuit CRM asks for permission to send email only when someone clicks **Allow email sending**, never at first sign-in.

**Google**: in Google Cloud Console → Google Auth Platform → Data Access, add the `https://www.googleapis.com/auth/gmail.send` scope to the Biscuit CRM app. While the app is in Testing, only listed test users can grant it. Before publishing to everyone, Google reviews apps that use this scope.

**Microsoft**: in Entra ID → App registrations → Biscuit CRM → API permissions, add Microsoft Graph → Delegated → `Mail.Send`. Reading customers' emails is separate: see [customer-inbox.md](customer-inbox.md#emails-from-your-outlook).

Emails are sent as the signed-in person and saved in their Sent folder. Nothing passes through a Biscuit CRM server.

## Where the data lives

Invoices are their own table (`invoices`, database v16). They are included in Drive and OneDrive backups and in team sync. Each invoice records the customer's sync ID, so the link to the customer holds on every device.

Every screen issues, pays, credits and voids invoices through `packages/storage/src/invoiceStore.ts`, which updates the invoice and the ledger together. Add new buttons there rather than posting to the ledger from a screen.

## Things that aren't in the books

Recording a sale or a payment puts it in the books at the same time. If something's missing, **Money** (or **Finance**, on the screens that use the books) says how many things aren't there. **See what** lists them, each with the day it would count from and how much.

- **Put them in the books** adds the ones you've ticked. Nothing's ever added by itself. In a team, it takes a Finance manager or a managing director.
- **What goes in** shows the accounts it would use, the tax, and what it does to your VAT return.
- **Is this already in?** appears when the same amount went into the bank within a week of the payment. It isn't ticked, so it stays out unless you say it's different money. If that money was recorded as a sale, the invoice's own sale isn't ticked either, because adding it would count the income twice. Don't leave it out for good, or its VAT could be missed. Press **It's the same money: put it right** to see every entry first, then **Move it onto the invoice**. It cancels what was recorded from the bank, VAT included, and puts in the payment, with the sale if that's missing too. Nothing is deleted. If any of the dates is in a VAT return you've sent, ask your accountant first.

  The button is only there for money recorded from a bank statement. For anything else, ask your accountant to suggest an entry that takes it from **4000 Sales Revenue** to **1100 Trade Debtors**. Then tick the sale, and leave the payment out. If VAT was recorded with the money too, that needs correcting as well.
- **Leave them out** if they're in your accounts some other way. You can bring them back.
- **Check the dates first.** The invoice's date decides which VAT return a sale is in, or the day you were paid if your VAT is on cash accounting. Biscuit CRM doesn't keep a record of the VAT returns you've sent. If something falls inside one, untick it and leave it for your accountant. They'll [correct it](https://www.gov.uk/submit-vat-return/correct-errors-in-your-vat-return) on your next return, or tell HMRC if it's a large amount.
- A payment can't go in without its sale, or the customer would look as if they were in credit.

It covers sales, payments, voids, credit notes, refunds, approved expense claims and closed tills. It leaves these alone:

- Drafts, invoices moved from another system, and what was paid there.
- On cash accounting, sales that haven't been paid.
- Anything with an older entry that might already be it.
- In a team, anything changed in the last ten minutes, or that two people disagree about.
- **A team that doesn't [share its accounts](sync-and-access.md#sharing-the-accounts).** There, each computer only has its own entries, so Biscuit CRM can't tell what's missing.

It's in `booksWaiting.ts`. The tests run 120 made-up businesses on both VAT schemes, check nothing's wrongly reported, then empty the books and put them back to the penny. It hasn't been used by a real business. An accountant has looked at the wording, but not at the changes made since.

**An invoice that may be paid already.** If money from a bank statement was recorded as a sale, and it's exactly what one unpaid invoice comes to, Biscuit CRM asks whether it's the same money. Say yes, and it takes that sale back out and marks the invoice as paid on the day the money arrived, so it counts once. It only asks when the bank's description names the customer or the invoice, or nothing else fits the amount.
