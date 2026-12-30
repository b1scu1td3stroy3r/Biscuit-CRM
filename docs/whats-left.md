# What's left to build

A list of about 130 things other business systems do was checked against the code on 30 December 2026. Most are already here: see [what it does](../README.md#what-it-does). These are the ones that aren't, or only partly. They were found by searching the code and guides, so check again before starting one.

**There's no marketplace, and there won't be.** Every tool is in Biscuit CRM for everyone, free, with nothing to add on.

## Can be built, in this order

| Batch | What's missing | What's there to build on |
| :--- | :--- | :--- |
| 1. IT | *Built:* [kit, access, backups, changes, incidents](it-register.md). Still to come: weaknesses found in systems, which system depends on which, things staff can ask for, and plans for when something goes wrong | IT tickets, documents |
| 2. Warehouse | *Built:* [counting a few items a day, one round for several orders, where to put stock, topping up picking shelves, goods sent back, what's running out](warehouse.md). Still to come: how quickly people pick, and booking lorries and loading bays | Shelves, scanning, batches |
| 3. Quality | *Built:* [faults, why they happened, the fix and whether it worked, and suppliers' late and failed deliveries](quality.md). Still to come: planned inspections of your own work | Delivery checks, a quality board, equipment |
| 4. Selling | *Built:* [commission, split sales, agreeing what's owed, and customers who might leave](commission.md). Still to come: commission on profit, and a plan for each new customer's first weeks | Targets, formulas, groups, contracts |
| 5. Money | *Built:* [cost of a whole project against its price, and "what if" plans](project-costs-and-what-if.md). Still to come, once an accountant has answered some questions: income spread over the time it's earned, and locking a finished month with a sign-off list | Jobs, budgets, the ledger, the month-end check |
| 6. People | *Built:* [clocking in, swapping shifts](rota.md), [planned jobs and their cost, staff benefits](planned-jobs-and-benefits.md), [staff surveys without names](staff-surveys.md). Still to come: one shared screen to clock in on, and people saying when they're free | Rota, time, surveys, hiring |
| 7. Marketing | *Built:* [quizzes and calculators that bring in leads, partners paid for sales](marketing.md#quizzes-and-calculators), [points and levels for customers](loyalty.md#points), and [what adverts cost against what they brought in](marketing.md#adverts) | Results, forms |
| 8. Planning | *Built:* [goals that run from the company to a team to a person](goals.md), [drawing how work flows](how-work-flows.md), [booking kit and rooms](rooms-and-kit.md) | Goals, whiteboard, workload |
| 9. Groups | Accounts for a group of companies, with sales between them taken out | [Head office](head-office.md). Needs an accountant's answers first |
| 10. Works with no connection from the start | Biscuit CRM keeps working when the connection drops, but the page itself needs one to open | Everything's already stored on the computer |

## Can't be done free, or safely, as asked

| What | Why | What we do instead |
| :--- | :--- | :--- |
| Payroll that works out tax | It has to be recognised by HMRC and changed every tax year. A mistake is somebody's wages | [Records from the software that runs it](payroll.md) |
| Live bank feeds | They need a regulated company in the middle, which charges | Statements picked up from a folder |
| Managing devices, installing updates, locking people out | A web page can't control a computer or another company's system | The IT list, with reminders |
| Google and Meta advert management | Each platform has to approve the app first, and the adverts themselves cost money | What each advert cost and brought in, from a file you download |
| Watching social media for mentions | The networks charge for it, or don't allow it | Reviews copied in by hand |
| Conveyors and picking robots | Each make needs its own equipment to build and test against | The [API](api.md) and [webhooks](webhooks.md) |
| Working out what each kind of marketing contributed, by statistics | It needs years of figures from a big business. On a small one it would be a guess | Results from real sales |
