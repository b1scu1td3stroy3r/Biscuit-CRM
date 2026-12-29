# Payroll

Finance → Payroll, or Money → Wages and PAYE. Biscuit CRM keeps what each payday cost and what's still to pay. **It doesn't work out tax, pay anyone or tell HMRC.**

## Each payday

1. Run the payroll in software HMRC recognises. [HMRC's own](https://www.gov.uk/basic-paye-tools) is free for employers with fewer than 10 employees, and makes payslips. It doesn't work out pension contributions.
2. **Add a payday**, with the totals for everyone paid that day. Biscuit CRM checks that gross pay less what was taken out comes to the take-home pay.
3. Pay staff, HMRC and the pension provider as you normally do.

## What's owed, and when

| | Due |
|---|---|
| Take-home pay | On payday |
| PAYE and National Insurance | [The 22nd](https://www.gov.uk/pay-paye-tax) after the tax month ends, or after the quarter if you tick that you pay every three months. That's for paying online |
| Pension contributions | [The 22nd of the next month](https://www.thepensionsregulator.gov.uk/en/employers/managing-a-scheme/contributions-and-funding) at the latest. Your provider can ask for them sooner |
| Other deductions | When you've been told to pay them |

Anything late, or due within a week, shows on Money and on the Finance dashboard. It's all in the cash flow forecast too.

## When you've paid

- **If you import bank statements:** on each bank line, choose what it paid under **Already recorded in Payroll**. Staff can be paid one by one.
- **If you don't,** or it went as one payment: press **I've paid this**. A bank line for the same amount will tick it off later.

Doing both for the same money counts it twice.

If you're a contractor and pay HMRC's PAYE and CIS together, it's one bank line for two amounts. Record each one, in Payroll and in CIS, and choose **Ignore** on the bank line.

## In the ledger

| When | Debit | Credit |
|---|---|---|
| Payday | 7050 Wages and Salaries | 2220 Wages Owed to Staff, for take-home pay |
| Payday | 7050 | 2221 PAYE and National Insurance Owed to HMRC, for tax, employees' National Insurance and student loans |
| Payday | 7050 | 2230 Pension Contributions Owed, for employees' share |
| Payday | 7050 | 2240 Other Pay Deductions Owed |
| Payday | 7051 Employer's National Insurance | 2221 |
| Payday | 7052 Employer's Pension Contributions | 2230 |
| Payday | 2221 | 7051, for Employment Allowance |
| Payday | 2221 | 7050, for statutory pay kept back |
| Paid | 2220, 2221, 2230 or 2240 | 1200 Bank |

Paydays recorded before 29 December 2026 have all of it in 7050. They're left as they were, so a year can have some of each.

None of it is in the VAT return. A sole trader's [Income Tax](income-tax.md) totals count each part when it's paid, or on payday if they count money when it's invoiced.

**Take back** adds entries that cancel a payday or a payment. Nothing is deleted. A payment that's been matched to a bank line can't be taken back.

## Who can see it

Only totals are kept: no names, and nobody's own pay. But they're in the ledger, so anyone you share the books with can see them, including your accountant. **With one employee, the total is their pay.**

Wages recorded one person at a time in older versions stay on the computer they were recorded on. They were never in the ledger, and Biscuit CRM no longer adds new ones.

Wages can also be recorded as they're paid, with Finance → Record money out. Those are in the ledger as Wages paid. Who was paid stays on that computer, but if your team shares the accounts, they can see the amount.

## What's checked, and what isn't

An accountant has looked at the entries for one made-up payday. No real payroll has been through it. The code is in `packages/storage/src/payroll.ts`.
