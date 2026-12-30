# Project costs, and "what if"

Both are in Money, and in Finance → Bank and planning in the full view. They read your books and never change them. If your team keeps its books in a separate folder, only people who can open it see these screens.

## Project costs

What a whole project has cost, against its price, when it's made of several jobs, bills and people's time.

1. **Add a project.** Give it a name, a customer and the agreed price. Leave the price empty if you charge by the hour: it then goes by what you've invoiced.
2. Say what an hour of work costs you: pay, plus what you pay on top. It's one figure for everybody on the project. A job that has its own hourly cost uses that instead.
3. Tick the invoices, jobs, suppliers' bills, approved expenses and time that belong to it. A job's own invoice comes with it.
4. Add anything else it cost that isn't in Biscuit CRM, such as stock you already had.

If you say what you expect it to cost, you're told when it's used 90% of that, and when it's over.

**Good to know**

- Everything's before VAT, in your own currency, with credit notes and refunds taken off.
- Each thing can only be in one project. If two people put the same bill in two projects before their computers have shared, the older project has it.
- **It can't tell if you've counted a cost twice in different forms.** Don't add a bill for materials that are already on a job, or time that's already in a job's hours.
- If a cost is blank, it says so. It doesn't treat it as nothing.
- A draft invoice isn't counted until it's sent.
- Pay from Payroll isn't offered, because time covers it. Till sales aren't either.
- [All projects](boards-and-workload.md) on your boards is separate. It adds up cost columns you typed on a board.

**Who sees it.** It says what suppliers charge you, and what an hour of somebody's work costs, so team sync shares it only if your team [shares its accounts](sync-and-access.md#sharing-the-accounts). Otherwise a project stays on the computer it was made on. Before 30 December 2026 it went to everyone in the team either way: once each computer has reloaded, what it sent is taken back, and copies go from the computers of people who aren't the MD or in Finance. If you've [kept costs to a group of people](field-permissions.md), everybody else gets the project without its costs, and the screen tells them who to ask. The price isn't hidden.

## What if

Try a decision before you make it. It takes an average month from your books, changes what you say, and shows the next 12 months both ways: sales, costs, profit before tax, and the bank.

You can put prices up or down, sell more or less, lose a customer, take somebody on, add or save a regular cost, add income, have something happen once, or borrow money. Put several together in one plan, and keep as many plans as you like.

**How it works it out**

- An average month is the last 3, 6 or 12 whole months in your books, or as many as there are. This month isn't used, because it isn't finished.
- Costs in accounts starting with 5, such as materials and subcontractors, go up and down with how much you sell. Everything else stays as it is. A price change doesn't move them.
- A customer you lose takes the same share of those costs with them.
- Depreciation counts against profit, but not the bank.
- A loan goes through the bank. Only its interest counts as a cost, spread evenly.
- The bank starts from the balance you typed in Cash Flow, or the ledger's if you haven't.

**It's a sum, not a forecast.** It takes every month as average, so it can't see busy and quiet times. It leaves out VAT, tax on profit, what owners take out, loans you already have, and the wait for customers to pay. For the next 13 weeks from real invoices and bills, use [Cash Flow](expenses-assets-cash-flow.md).

What you pay on top of somebody's wages isn't worked out for you, because the rates change. Your payroll software or accountant can tell you.

Plans stay on the computer they were made on, and in its backups. They can say what somebody would be paid, so team sync doesn't share them.

## Not checked yet

No accountant has looked at either.

The rules are in `packages/storage/src/projectCosts.ts` (table `projectCosts`, db v73) and `whatIf.ts`. The tests are `tests/projectCosts.test.ts`, `tests/whatIf.test.ts` and `e2e/money.spec.ts`.
