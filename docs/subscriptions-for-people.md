# Subscriptions sold to people

From 1 January 2027, the UK has rules for subscriptions sold to consumers: people buying for themselves, not for a business. They're in the Digital Markets, Competition and Consumers Act 2024 (Part 4, Chapter 2) and the Consumer Subscription Contracts (Cancellation and Information) Regulations 2026. They cover contracts made from that day.

Biscuit CRM helps with one kind: **a service, at one price, with no trial, no minimum time and no notice to leave**. Think garden care, a website plan or a cleaning round.

**It isn't legal advice, and no solicitor has checked it.** The wording and dates come from the Act, the Regulations and the [government's guidance](https://www.gov.uk/search/all?keywords=consumer+subscription+contracts+guidance&order=relevance). Read your page before you use it, and get advice if your business depends on it.

## What it doesn't do

- **Goods, downloads and streaming, trials and introductory prices.** These have more rules. Don't use this for them.
- **Things the rules leave out,** such as childcare (including school-age teaching), rent, utilities, insurance, phone contracts and gambling. The guidance has the full list. Choose **The rules don't cover this one** for these. It's up to you to check that they really are left out.
- **Agreements before 1 January 2027.** Older rules apply to those.
- **Selling on someone's doorstep.** That has extra duties.

## Setting one up

You need your own [relay](../workers/webhook-relay/README.md#deploy), at its latest version, because their page lives there. Your business name, address, email and phone number have to be filled in under invoice settings.

1. **Finance → Invoices → New repeat.** Choose the customer, price and how often. Under **Who's buying**, choose **A person, for themselves**, then **They'll subscribe on a page of their own**.
2. Say what they get and how you deal with complaints. The business name in your invoice settings should be your legal name, which is your own if you're a sole trader. If customers know you by another name, or legal documents go to a different address, add those too. **See the page** shows what they'll read. Then **Put their page up**.
3. **Email them the page.** Nothing is billed until they press **Subscribe and pay…** on it.

Billing starts the day they subscribe. The invoices are drafts to check and send, like any repeat invoice. Once an invoice is issued you can also ask to [keep their card](card-payments.md#charging-a-saved-card-for-repeat-invoices).

If they didn't tick to start straight away, **don't start for 15 days**. Biscuit CRM shows the date, which is later if what they agreed to went late. If you do and they change their mind, they owe nothing.

## The emails

Biscuit CRM lists each email with the date it's due, and turns it red when it's late.

| Email | When |
|---|---|
| What they agreed to, to keep | The day they subscribe, and before you start |
| Reminder | About every six months, 21 to 7 days before a payment (6 to 2 if they pay weekly) |
| Extra reminder, if they pay yearly | 45 to 30 days before |
| New 14 days to cancel, if they pay yearly | The day it renews |
| Confirmation that it's ended | Within 24 hours if they ended it online. By the next day if they told you, or if you ended it |

**Send subscribers' emails from this computer** does it for you, from your own mailbox, while Biscuit CRM is open. Tick it on one computer only. **If Biscuit CRM is closed for more than a day, a confirmation can be late**, so open it every day.

The law gives people a right to cancel, and sometimes to money back, if they aren't sent these.

**If the first one, or the one after a year renews, goes late,** they have 14 days from the day it goes, and the email says so. If it never goes, they have about a year longer. Biscuit CRM works out their refund, and what their page says, from the day you sent it. So if you send one from your own mail app or by post, press **I've sent it** the same day. This needs your relay at its latest version.

## Ending it

They press **End my subscription** on their page, once. They don't have to give a reason. The link is in every one of these emails and doesn't run out.

They can also tell you any other clear way. Press **End it…** and give the day they said so.

- **In the first 14 days, or the 14 days after a year renews:** it stops at once. Biscuit CRM works out the least you must refund, and by when. **It doesn't send the money.** Refund it in Stripe or from your bank, then add a credit note. If their invoice still asks for the full price, Biscuit CRM says so.
- **Any other time:** it runs to the end of what they've been billed for, and nothing more is billed.

If an invoice for later time was already issued, Biscuit CRM says so. Void it, and refund anything paid.

Their page and what they did are kept on your relay for good. If you replace your relay or change its storage key, links already sent stop working, so send new ones.
