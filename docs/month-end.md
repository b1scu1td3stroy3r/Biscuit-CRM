# The month-end check

Money or Finance → For your accountant → **Month-end check**. Choose the dates and press **Check these dates**. It reads your books and changes nothing.

If your team shares its records but not its accounts, each computer only has part of the books, so the check won't run. Share the accounts in Team sync first.

## What it checks

| Check | What it compares |
| :--- | :--- |
| Customers | What's owed on your invoices on the last day, with the ledger's Trade Debtors account |
| Suppliers | What's owed on bills in the ledger, with Trade Creditors |
| Bank | The ledger's balance less what isn't ticked off yet, with the balance you type from your statement |
| The rest | Sales and payments not in the books, bills with no cost in the ledger, entries with no date or account, anything counted twice, invoice numbers used twice, missing VAT codes, future dates and bank lines still to match |

If two figures differ, it lists where to look first. It never says which one is wrong.

**Listed as a reason, not a mistake:** what you owed suppliers when you moved to Biscuit CRM, and entries made straight to these accounts, such as one your accountant suggested.

**On cash accounting,** an invoice isn't in the ledger until it's paid, so it isn't counted as owed here. Money and Finance still show it.

## Running Biscuit CRM beside your old system

Open **Still using another system?** and type its figures for the same dates. Do it for a full month before you stop using the old one. **Save the check** keeps a record.

Good reasons for a difference: a different VAT scheme, a payment recorded on a different day, or bills entered in only one of them.

## What it can't tell you

- Whether something was never recorded anywhere in Biscuit CRM. Your bank statement is the best check of that.
- Whether the VAT code you chose was the right one.
- That your accounts are right. It isn't an audit, and no accountant has reviewed it yet.

The code is in `packages/storage/src/monthEnd.ts`, which has no screens in it.
