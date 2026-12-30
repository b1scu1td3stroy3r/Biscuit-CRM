# Planned jobs and staff benefits

Both are in Employee Hub → **Hiring, starters & compliance**, for directors, the MD and HR managers.

## Planned jobs

What a new job would cost, before you advertise it.

1. Add the job, the month they'd start, and the pay. Add what you'd pay on top (employer's National Insurance and pension) and anything it costs once, such as a laptop. If you leave out what's on top, it says so.
2. You'll see the cost for the rest of this business year, and for a full one. The year starts in the month set in [Budgets](time-budgets-receipts.md). A month they start in counts as a whole one.
3. **Try it in What if** puts it in a [plan](project-costs-and-what-if.md), next to your real income and costs.
4. **Agree it**, then **Make a vacancy**. The pay isn't copied to the advert: what to say there is up to you.

Changing the money or the month after it's agreed means agreeing it again. Once it's filled it's in your wages, so it isn't counted here.

Biscuit CRM doesn't work out National Insurance or pension, because the rates change.

## Benefits

Write down what you offer, who can have it and how to ask. **Everybody can read that**, under the Handbook.

Then record who has each one, from when, what it costs you a month and what they pay towards it. You'll see the monthly total, any with no cost filled in, and anybody who's left and still has something. If you stop offering one, people who have it keep it.

Some benefits are taxed, or have to be reported. Ask your accountant: Biscuit CRM doesn't work that out.

## What's private

What a planned job would pay, and who has which benefit, **stay on the computer they're typed on** and in its backups. Team sync never shares them, because everybody who can open the shared space could read them. So keep them on one computer. Tests check that neither can be shared by accident.

The rules are in `packages/storage/src/plannedJobs.ts` and `benefits.ts`, and the tests in `tests/peopleTools.test.ts`.
