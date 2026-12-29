# Moving from Xero or QuickBooks

Import data → **Moving from Xero or QuickBooks?** This is a one-off move from the CSV exports your current subscription already gives you. Biscuit CRM never connects to Xero or QuickBooks, so you can cancel the subscription once your data is across.

## What it reads

| Export | Xero | QuickBooks |
|---|---|---|
| Customers | Contacts export | Customer Contact List report |
| Sales invoices | Invoices export (one row per line) | Invoice List report (with Due date and Open balance) |
| Products and stock | Products and services export | Product/Service List report (with Qty on hand) |
| Opening balances | Trial Balance report | Trial Balance, or Account List with balances |

Biscuit CRM recognises each file by its columns, skips the title rows QuickBooks puts above a report, and shows what it found before importing anything. Dates are read day-first (UK). Tick **US style** for month-first exports.

## How things land

- **Customers** become contacts (stage: Customer Service, lead source: Existing customer). Anyone with the same email is skipped.
- **Invoices** keep their numbers, statuses and amounts paid. Each one links to its customer, and a customer is created if they're not in Biscuit CRM yet. Xero invoices keep their lines and VAT rates. A QuickBooks Invoice List has no VAT breakdown, so those come in as a single line. Imported invoices **aren't posted to the ledger again**, because their sales are already in your opening balances. Biscuit CRM's own numbering carries on after them (for example INV-0043 after INV-0042). Unpaid ones can be chased and paid in Biscuit CRM like any other invoice.
- **Products** become stock items with an opening-stock movement for the quantity on hand. Services are added but not counted.
- **Opening balances** are posted on the date you choose, each against `3999 Opening Balance Adjustments`. Debtors, creditors, bank and VAT map onto Biscuit CRM's own accounts (1100, 2100, 1200, 2200), so new invoices and payments land in the same place. Other accounts keep their old codes and names. If the trial balance doesn't balance, the difference stays in 3999: check it with your accountant.

Importing the same files twice is safe: matching emails, invoice numbers and SKUs are skipped. Opening balances are only replaced if you confirm it.

## Suggested order

Pick a switch-over date, usually the start of a month or VAT quarter. Export everything as at that date, drop all the files in together, and import. Biscuit CRM does customers first, then stock, invoices and balances.
