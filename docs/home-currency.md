# Keeping a company's books in another currency

**More → Your companies → Add a company**, then **Keeps its books in**. There are 18 to choose from. Pounds is the usual one, and nothing changes for a company that stays in pounds.

This is the currency of the ledger and every total. You can still send an invoice, or enter a bill, in any other currency: Biscuit CRM asks for the rate, and records the difference when it's paid.

**It can't be changed once there's an amount in the company**: a price, a quote, a customer's deal value, anything in the ledger. Biscuit CRM wouldn't know what rate to change each one at. If you chose wrongly, add another company. An empty company can still change, under **Your companies**.

## Biscuit CRM doesn't work out tax outside the UK

UK tax is for a company [in the UK](countries.md) that keeps its books in pounds. One that hasn't said where it is counts as in the UK if it's in pounds. For any other:

- No tax is added until you [type in your own rates](tax-rates.md). Until then, invoice lines say **No tax**.
- VAT returns, CIS, payroll, Income Tax and Gift Aid aren't there.
- Tax on a supplier's bill or a receipt is part of the cost, unless one of your rates says you can claim it back.

**If you have to charge VAT or sales tax, add your rates before you send an invoice.** Biscuit CRM can't tell you what they are. Each country's rules need someone qualified there to check them, and getting them wrong would be worse than leaving them to you.

**The books are UK-shaped whatever the currency:** the list of accounts, the layout of invoices, and the files for an accountant. It's enough to keep track of invoices and money. It isn't a full set of books for another country's tax office. If you sell to customers in other countries, ask someone qualified whether you have to charge or report tax there. Check your own country's rules on keeping records and e-invoicing too.

Someone in the UK who keeps books in dollars would lose the UK parts too.

## What only works in pounds for now

Online subscriptions. Biscuit CRM refuses, and says why.

[Card payments](card-payments.md#other-currencies) and [tickets for events](events.md#in-another-currency) work in the currency you keep your books in, except the Chinese yuan. So does the [customer portal](customer-portal.md#outside-the-uk), in all 18.

A company that hasn't said where it is gives its IBAN and BIC to be paid, in Invoice settings. In a country Biscuit CRM knows, it can give its local account too.

Some screens still say "before VAT". Dates, phone numbers and public holidays follow [the country](countries.md).

## With a team

Everyone in a shared space has to use the same currency, or one person's 100 pounds is another's 100 euros. So it's settled before a single record goes either way:

- A new space takes the first company's currency.
- A colleague joining with an empty Biscuit CRM takes the space's, and the page loads again.
- If a company already has amounts in a different currency, nothing is shared, and Biscuit CRM says so.
- If someone changes the space's currency later, sharing stops. Nobody's books change.

A space from before 28 December 2026 is in pounds. **Everyone in a space that isn't in pounds needs the latest Biscuit CRM**: an older one would show the same figures with a £.

## Backups

A backup carries its currency, and restoring it brings that back. Files for head office and for an accountant say which currency they're in.

## How it works

`packages/storage/src/homeCurrency.ts` says what the currency is, once, as the page loads. Amounts in the database are still in fields named `GBP`, such as `amountGBP`: they mean the home currency, and changing the names would stop old backups and colleagues' computers from agreeing.

UK VAT rates count as nothing for a company that isn't in pounds, in the one place every screen asks (`vat.ts`). Tests are in `tests/euroCompany.test.ts`. Another, in `tests/homeCurrency.test.ts`, fails if a new screen writes a pound sign itself.
