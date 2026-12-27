# CIS, kinds of cost and reports

## Paying subcontractors under CIS

Finance → CIS, or Money → Subcontractors and CIS. Add each subcontractor with the rate HMRC gave when you verified them: 20%, 30% or none. Someone who isn't on the list starts at 30%.

On their bill, tick **Subcontractor, under CIS** and enter the materials. The deduction is the rate on the bill before VAT, less materials. The bill then waits to be paid for what the subcontractor is due, so payment files and bank matching use the right amount.

| When | Debit | Credit |
|---|---|---|
| The bill arrives (on payment, under cash accounting) | 5100 Subcontractors, 2201 VAT | 2100 Creditors, for the whole bill |
| It's paid | 2100 Creditors | 1200 Bank, for what they were sent |
| It's paid | 2100 Creditors | 2210 CIS Tax Owed to HMRC, for the deduction |
| HMRC is paid | 2210 | 1200 Bank |

Tax months run from the 6th to the 5th, and a bill counts in the month it was paid. For each month there are the figures for the return as a CSV, a payment and deduction statement for each subcontractor, and the dates to send and pay by.

Biscuit doesn't verify subcontractors or send returns. Both are done on HMRC's CIS online service. The rules followed are in HMRC's guide for contractors, [CIS 340](https://www.gov.uk/government/publications/construction-industry-scheme-cis-340).

Tax references and rates are in this browser and its backups, and aren't shared through team sync. The amounts held back are part of the bill, which is.

## When a customer holds tax back from you

Record their payment on the invoice and enter the CIS tax they kept. The invoice is settled in full. The tax goes to 1150 CIS Tax Deducted by Customers, not the bank, for your accountant to set against your own tax.

## Domestic reverse charge

When a UK supplier's bill says you account for the VAT, choose that under **Who accounts for the VAT**. The VAT shows as due in box 1 and reclaimed in box 4, and the cost in box 7. Services from abroad are different: see [foreign-bills.md](foreign-bills.md). Biscuit doesn't yet add the reverse charge wording to invoices you send.

## Kinds of cost

Bills, bank lines posted without a document, and **Record Outgoing** ask what the cost was for. The list is in `costKinds.ts`, and only accounts on it are ever used. A supplier's last kind is filled in next time. Anything left as **Not sure** goes to 5000 Cost of Sales, as before, and what's already recorded doesn't move.

## Reports

Finance → Reports, or Money → Reports. Profit and loss or a balance sheet, account by account: this year against the same dates last year, by month, by quarter, or for three years. The year starts in the month set under Budgets. On cash accounting, sales and costs show when they're paid.

Wages recorded in Payroll, and courier costs from Operations, aren't put in the ledger by themselves. Wages are kept off team sync, and a ledger entry could be shared. They count once their bank lines are posted, with **Wages, PAYE and pensions** as the kind for wages.
