# Commission, and customers who might leave

## Commission

**Management → Commission**, for directors and the MD. It works out what each person has earned from your invoices, for you to agree and give to payroll. **It doesn't pay anyone, put anything in the books or work out tax.**

**Always do it on the same computer.** It's part of people's pay, so it's never shared by team sync. It stays on that computer and in its backups. Another director's computer can't see what's been agreed on yours, so doing it on both could pay somebody twice.

### Setting it up

For each person: a rate, whether it's earned when the customer pays or when they're invoiced, and the day it counts from. You can add a better rate for whatever's over an amount in a month, and a bonus for reaching one. Match their contract: Biscuit CRM can't check it.

### Who a sale belongs to

1. **A split**, if you've set one. Shares have to come to 100%.
2. Whoever it's already been counted for, so giving a customer to somebody new doesn't take back what the last person earned.
3. The customer's account manager.
4. If there isn't one, whoever wrote the quote the invoice was made from.

Anything left is under **Not credited to anyone**.

### Each month

1. Once the month's over, check the invoices, and change the amount by hand if you need to, with a reason.
2. **Agree** it. That fixes it. Somebody else has to agree a director's own, unless there's only one.
3. Print their copy, download the figures for payroll, and press **I've given it to payroll**. Until then it can be undone.

Agreed months never change. The next one counts only the difference, so a payment typed in late, a refund, a voided invoice or a new split puts itself right the month after. If a month comes out below zero, it's carried forward. **Taking money back from somebody's pay may need to be in their contract,** so check before you do.

### Good to know

- Everything is before VAT, and in your own currency.
- Money taken off with a credit note doesn't count as paid.
- A refund that doesn't say which invoice it's for isn't taken off. Those are pointed out.
- When money's taken back, it's at the ordinary rate, even if it was earned at the better one.
- It's based on sales, not profit, because invoices don't say what things cost.
- Till sales aren't included.

## Customers who might leave

Under **Quotes**, when there are any. Each one says why:

- they usually buy more often than this (it takes three separate purchases to know);
- they're spending less than half what they did in the six months before;
- a complaint is open, or there have been two in 90 days;
- they gave you 1 or 2 out of 5 in a survey;
- their contract is ending, or they've given notice;
- an invoice is 30 days or more overdue.

There's no score. They're reasons to ring, not facts about somebody. People who can't see the business's money aren't shown the ones about spending and invoices.

Press **I've been in touch** and say how it went. It goes in their notes, and they're off the list for 30 days.

Code: `packages/storage/src/commission.ts` (table `commission`, db v70, never shared) and `customerHealth.ts`.
