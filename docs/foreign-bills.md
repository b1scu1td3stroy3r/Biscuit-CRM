# Bills from suppliers abroad

## Logging and paying one

Log the bill as usual and choose its currency. Type the exchange rate, or press **Get rate** for the reference rate on the bill's date. It's a daily central bank rate from [Frankfurter](https://frankfurter.dev), not what your bank will give you. Only the currency and date are sent to look it up. Amounts are rounded to the nearest penny. The books hold the bill in pounds at that rate, and the list shows both amounts.

Biscuit CRM doesn't send money. Pay the supplier from your bank or a service such as Wise, then either:

- press **Pay Invoice** and say what left your bank in pounds, or
- import your bank statement. A payment within 8% of the amount is suggested as a match, but never matched for you on the amount alone.

The difference between the bill's rate and what you paid goes to **7900 Exchange Rate Gains and Losses**. If your bank's fee is in the same payment, it's part of that difference.

Bills in other currencies are left out of Bacs payment files, which only pay pounds.

## VAT

Suppliers abroad don't usually charge UK VAT, so choosing a currency sets VAT to zero. Change it if the bill has UK VAT on it.

**Services from abroad, if you're VAT registered:** tick the reverse charge box. You account for the VAT yourself. As HMRC asks ([Notice 741A, section 5.2](https://www.gov.uk/guidance/vat-place-of-supply-of-services-notice-741a)), it's due in box 1 and reclaimed in box 4, with the value of the service in both box 6 and box 7. A supplier abroad who bills in pounds has the same choice under **Who accounts for the VAT**. This differs from UK building work, which isn't in the customer's box 6 ([Notice 700/12, section 4.6](https://www.gov.uk/guidance/how-to-fill-in-and-submit-your-vat-return-vat-notice-70012)). Biscuit CRM reclaims all of it, so if your business is partly exempt, ask your accountant.

**If you aren't VAT registered:** services from abroad can count towards the limit for registering. HMRC plans to change that from 1 April 2027 ([Brief 17 (2026)](https://www.gov.uk/government/publications/revenue-and-customs-brief-17-2026-vat-reverse-charge-on-services-received-from-abroad/vat-reverse-charge-on-services-received-from-abroad)). Biscuit CRM doesn't add these up for you.

**Goods from abroad:** import VAT and duty aren't worked out. Log what the courier or customs agent charges as its own bill.

HMRC has its own rules on which exchange rate to use for VAT, in section 7 of VAT Notice 700. The reference rate is a daily central bank rate; type HMRC's if you use those.

## Not done

Paying part of a bill, bank accounts held in other currencies, and re-valuing unpaid bills at the year end.
