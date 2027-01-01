# Which country a company is in

**More → Your companies**, when you add one, or in **Getting started → Your business details** before there's an amount in it. Choosing a country chooses its currency too, and you can change that after.

**Ireland, the rest of the European Economic Area and the US aren't offered for now.** The [terms](https://biscuitcrm.app/terms) say so. Ireland and the US can't be chosen for a new company, but one already set to either carries on as it was, and they still work in a copy you run yourself if you take them out of `NOT_OFFERED` in `country.ts`.

| | UK | Ireland | US | Canada | Australia | New Zealand |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 03/04/2026 is | 3 April | 3 April | 4 March | 4 March | 3 April | 3 April |
| Phone code | +44 | +353 | +1 | +1 | +61 | +64 |
| Bank details on invoices | Sort code, account | IBAN | Routing number, account | Institution and transit, account | BSB, account | Account |
| Tax year starts | 6 April | 1 January | 1 January | 1 January | 1 July | 1 April |
| Paper | A4 | A4 | Letter | Letter | A4 | A4 |
| Tax | VAT | [Your own rates](tax-rates.md) | Your own rates | Your own rates | Your own rates | Your own rates |

**Somewhere else** works as before: British dates, no tax, and public holidays you add yourself.

## Tax outside the UK

Biscuit CRM doesn't know another country's rules, so it adds no tax until you [type in your own rates](tax-rates.md). It makes no returns and does no payroll. See [home-currency.md](home-currency.md).

**The tax year** is the one for someone working for themselves. It's what Profit this tax year counts from. Reports and budgets start in the same month until you choose another under Budgets, which a company with its own year end should do.

## Dates in files

Bank statements, imports and your own date fields are read the way your country writes them. A date you type that can't be right that way, such as 25/12/2026 in the US, is refused, not turned round.

**A bank statement, or invoices from Xero or QuickBooks, is read the same way all through.** One day after the 12th, such as 25/12/2026, shows the whole file is day first, so that's how all of it is read, and Biscuit CRM says so when you import a statement yourself. A file with some dates each way is refused.

**Canada uses both orders.** Biscuit CRM reads month first, as most bank files there do. If yours is day first and has no day after the 12th in it, Biscuit CRM can't tell, so check the first few lines after you import.

## Public holidays

The UK's come from gov.uk. The others are worked out from each country's rules, and are only the ones the whole country shares.

- **Leave → Settings:** untick any you work, and add other days you're closed. In the US a business chooses which it takes.
- **Not included:** state, province and regional holidays, such as the King's Birthday in Australia, Family Day in Canada and anniversary days in New Zealand.
- Anzac Day on a weekend moves to Monday in New Zealand. In Australia that depends on the state, so add it if yours does.
- Matariki is set by law, not by a rule. Biscuit CRM has it up to 2038.

## Time zones

The UK and Ireland each have one. For the others, choose it with the country, or later in **More → Your companies**. Biscuit CRM suggests the one your computer's on.

It decides what day it is, when shifts, booking hours, events and ticket hours start and end, and the hours of leave put in Outlook. Changing it moves nothing on the page: a shift at 9:00 is still at 9:00, on the new clock. **Publish your booking pages and events again** after changing it.

- **Your relay has to be up to date.** One from before 28 December 2026 only knows UK time, so Biscuit CRM won't publish a booking page or event to it from anywhere else. Deploy it again first. UK businesses don't need to.
- **British Columbia and Alberta** stopped changing their clocks in 2026. A browser that doesn't know is an hour out there in winter, and Biscuit CRM warns you when you choose either.
- **One clock for each company.** A business with branches in two time zones has to pick one, or keep them as two companies.
- Times things happened, such as when a message was sent, show on the clock of whoever's looking.
- Website visits are counted in UK days.

## What you're shown

A company outside the UK isn't shown what only applies in the UK:

- **Tax and pay:** HMRC, VAT returns, CIS, Gift Aid and payroll.
- **Companies House,** finding businesses on the map, and "Limited" on your website.
- **Mileage.** The rates are HMRC's. Add what your own country's rate gives as an expense. Until 1 January 2027 a journey was priced at HMRC's pence as if they were your own cents, so check any you claimed.
- **Four training courses** that teach UK law: safety, respect, scams and GDPR. Your first week and Using Biscuit CRM are still there.
- **Words:** bank holiday, Bacs, P45, DBS and the like say what they mean in general.

Some parts change to fit:

- **Scams:** who to ring and where to report one, in the UK, Canada, Australia and New Zealand. Anywhere else, it says to tell your bank and your police.
- **Sales calls:** the do-not-call list to check first.
- **[Sales territories](territories.md):** states, towns and postcodes as they're written in your customers' addresses. Until 1 January 2027, WA in Australia was read as Warrington.
- **The rota** gives no advice about working hours outside the UK, because Biscuit CRM only knows UK law.

## What's still British

- Online subscriptions, which only work in pounds.
- Spelling.
- The list of accounts and the files for an accountant. See [home-currency.md](home-currency.md).

## With a team

Everyone in a shared space has to be in a country with the same tax and the same order of dates. Like the currency, it's settled before a record goes either way, and a colleague joining with an empty Biscuit CRM takes the space's.

Once there are amounts in a company, it can't move into or out of the UK, or between day first and month first. Old dates and tax would change. Add another company instead.

## How it works

`packages/storage/src/country.ts` has one entry for each country, with its time zones in `ZONES`, and `publicHolidays.ts` its holidays. To add a country, add all three. Dates and amounts on screen use `locale()`; a test in `tests/country.test.ts` fails if a new screen writes the British way itself. `dayHere()` says what day it is and `zone()` which clock; `tests/timeZones.test.ts` checks nothing goes round them. The relay is told the clock with each page (`Clock`). `ukTax()` in `homeCurrency.ts` decides whether there's VAT, and `inUK()` in `country.ts` whether to show anything else that's only British. Who to report a scam to is in `countryHelp.ts`, with the date it was checked. `e2e/abroad.spec.ts` goes round every screen as an Australian company and fails if one mentions something British.
