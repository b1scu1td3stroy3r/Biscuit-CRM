# Expenses, assets, cash flow and the accountant's pack

## Expenses and mileage

Employee Hub → Expenses, or Money → Expenses and mileage in the simple view.

1. Add expenses (with a photo or PDF of the receipt) and journeys, then send the claim.
2. It goes to someone more senior: a manager or above, or a director for a manager's own claim. If nobody is, it's approved straight away. They see it in Management → approvals and in Employee Hub → Expenses.
3. Approved claims wait with the bills to pay. Record the repayment there, or let the bank statement match it.

**Mileage** is for UK companies. It uses HMRC's approved rates for the date of the journey: cars and vans 55p a mile from 6 April 2026 (45p before), then 25p after 10,000 miles in the tax year, rising to 35p from 6 April 2027. Motorcycles are 24p and bicycles 20p. Miles from the same person's approved claims count towards the 10,000. The rates are in `mileageRates` in `packages/storage/src/expenses.ts`.

**In the ledger**, a claim's costs count on the day it's repaid, on either VAT scheme, and are posted by whoever repays it. VAT on a receipt is reclaimed only if the business has a VAT number, and never on entertaining customers. VAT on the fuel part of mileage isn't worked out.

**Privacy:** a claim stays on the computer it's written on until it's sent. Then it and its receipts are shared through team sync, readable by everyone who can open the space.

## Assets

Finance → Assets. Straight line or reducing balance, charged monthly from the month of purchase to the month before a sale. Missed months are caught up and no month is charged twice. Selling something moves its sale out of trading income and shows the gain or loss. None of this changes the VAT return. The register isn't shared through team sync; it is in backups. Capital allowances for tax aren't worked out.

## Cash flow

Finance → Cash Flow, or Money → Cash coming up. Thirteen weeks from unpaid invoices, bills waiting to be paid and payments you add. Wages, PAYE and pensions recorded in [Payroll](payroll.md) are there until they're paid. So is CIS tax held back from subcontractors, on the 22nd after the tax month, including on bills you haven't paid yet. VAT, other tax and future wages aren't guessed.

## For your accountant

Finance → For Your Accountant. A trial balance and every ledger entry for a period, as CSV. Earlier years' profit is one brought-forward line.
