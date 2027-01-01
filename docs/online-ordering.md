# Ordering through the customer portal: security design

**Status, 27 December 2026: agreed, with all seven suggestions. All three steps are built. Nobody outside the project has tried to break it, so use made-up customers until somebody has.** One order has gone from start to finish on a real Cloudflare account (1 January 2027). It adds to the [customer portal](customer-portal.md), which is itself still experimental.

A customer who's already in the portal sees what they can buy, at their own prices, and sends an order. A person in Biscuit CRM confirms it, and it becomes a sales order: stock is reserved, and it's picked, dispatched and invoiced as usual. It's free, and nothing is hosted by Biscuit CRM.

It isn't a public shop. Only customers you've given access to can see anything.

## Decisions

Agreed on 27 December 2026.

| # | Question | Decided |
| :--- | :--- | :--- |
| 1 | Does an order take effect by itself? | **No. A person confirms it.** Prices, stock and credit are checked against Biscuit CRM's own records then, not the portal's copy |
| 2 | Who can order? | **Business customers you switch on, one at a time.** Selling to consumers needs more (see [What the law needs](#what-the-law-needs)), and would come later |
| 3 | What can they buy? | **Stock items you choose.** Nothing appears because it's in stock. No bundles or photos at first |
| 4 | What do they see about stock? | **Words, never numbers:** In stock, Only a few left, or Not in stock, ask us |
| 5 | Can they pay when they order? | **No.** They pay the invoice as now, by card link or on account |
| 6 | Can they change where it goes? | **No.** It goes to the address on their record. They can ask in a note, and Biscuit CRM says to ring them first |
| 7 | What if Biscuit CRM has been closed for days? | **Ordering stops once their copy is 3 days old,** and the page says to ring. Prices and stock may be wrong by then |

## How it goes

1. In Biscuit CRM, someone chooses which stock items can be ordered, and gives each a VAT rate. Then they switch ordering on for a customer, and see exactly what that customer will.
2. The customer's page has a list of those items, with a box for how many of each. They fill in some and press **Check your order**.
3. The next page shows each item, the price for that many, VAT, the total, where it's going, what you've said about delivery, and room for their order number and a note. They can change how many on the same page. If they change something and press Send without checking again, nothing is sent and they're shown the new total.
4. They press **Send order**. Their page says it's been sent, when, and a reference. It says the order isn't agreed until the business confirms it.
5. In Biscuit CRM, it's in the Customer inbox. A person sees what was ordered, what the customer was shown, what it comes to today, whether there's enough, and whether they're on credit hold. They confirm it, or say no and why.
6. Confirming makes the sales order and offers an email to say so. The customer's page shows the order, its status, and the carrier and tracking number once it's gone.

**Order again:** each past order has a button that fills in the boxes. It uses today's prices, and leaves out anything they can't buy now.

There's no script on the page, so there's no basket that updates as they type. Checking the order is a page of its own.

## The price

**A price that comes back from the portal is never used.** That's the oldest trick in online shops: change the price on the way.

- The customer's form carries only how many of each item. There's no price in it to change.
- The portal reads the price from that customer's own locked copy, which Biscuit CRM made.
- What it sends to Biscuit CRM names what they were shown, by a fingerprint of each item: its name, price, quantity breaks and VAT rate.
- The fingerprint leaves out the words for stock, which change too often. Something that sells out before they press Send is taken off, and they're asked to check again.
- **Biscuit CRM works the price out again** from its own rules, for that customer and quantity. If the fingerprint matches, that's the price they saw. If it doesn't, the person confirming sees both prices and chooses. Honouring the lower one is a choice for a person.
- Quantities are whole numbers from 1 to 9,999, for up to 50 items. The portal checks, and Biscuit CRM checks again.

A copy holds one customer's prices, and only the prices: not the name of the rule that gave them, the usual price, what it costs you, or your margin. "Difficult customer, +10%" is the kind of thing people call a rule.

## Using it

1. Procurement → Live Stock Levels: give each item a selling price and a VAT rate.
2. Customer service → Customer portal → **What customers can order**: tick what's on the list.
3. Management → Business set-up → **Orders from the customer portal**: say when you deliver and what it costs.
4. On a customer with portal access and a delivery address, press **Let them order**. **See what they'll see** shows their list.
5. Orders arrive in Customer service → **Inbox**. Confirm, or say no and why. Your limits on discounts apply here too.

"Only a few left" is at or below the item's reorder point, or 5 if it has none. Their note is only shown to whoever confirms the order, not to pickers, in case it asks for the goods to go somewhere else.

If you confirm at a price other than the one they saw, the email says so. Paying more than they were shown isn't something they've agreed to, so ring first.

## The last one in stock

Two customers can order the last one at the same moment. Nothing on the internet is allowed to reserve stock, so **neither gets it by ordering**. The first one a person confirms does.

- Confirming reserves what's there through the same code as any other order. What's short goes on back order, and the person sees that before they confirm.
- **An order can only be confirmed once.** The sales order's ID is made from the ID of what the customer sent. Two people confirming at once, even offline, make one order and not two.
- If one person says no while another, offline, confirms, the order stands and that's what the customer sees. Cancel it in Operations if it shouldn't.
- Two different orders confirmed offline on two computers can still promise the same item. That's already true of orders today. Nothing points that out.

## What an older Biscuit CRM would do

This one was found by reading the code, not by thinking of attackers. **When Biscuit CRM collects something from the portal that it doesn't recognise, it tells the portal to delete it.** So a colleague with an old tab open could collect an order, understand none of it, and throw it away. The customer would have been told it was sent.

- Orders wait in a list of their own, at an address older versions never ask for.
- The note that tells Biscuit CRM to look is of a new kind too, which older versions leave alone.
- Biscuit CRM only offers ordering once the portal says it can take orders, as for signing.
- Biscuit CRM no longer deletes what it doesn't recognise. That only helps from this version on, so the rest is still needed.

## What's shared

| Added to the copy | Still never sent |
| :--- | :--- |
| For each item you chose: its name, price at each quantity, VAT rate, and words for stock | Every other stock item, how many there are, stock codes, where it's kept, cost, margin, supplier |
| Their delivery address, so they can see where it's going | Other addresses, and the billing address |
| Their orders from the last 12 months: number, date, items, status, carrier and tracking | Who picked it, staff names, shelf places, batches, back-order plans |
| What you've written about delivery | Credit limits, and whether they're on hold |

The delivery address is new. It's personal data in the portal for the first time, locked like the rest, and the privacy notice needs to say so.

If a customer is on credit hold they can still send an order. They aren't told; the person confirming is.

**Limits.** 200 items. The copy is at most 300 KB, and items take about 30 KB of that. Stock words change more often than anything else here, so they're refreshed at most every 15 minutes. With 100 customers on two devices each, that's up to 19,200 updates a day. Cloudflare's free plan allows 100,000 requests a day for the whole account, shared with website forms and call pop-ups.

## Attacks, and what's left

| Attack | Defence | What's left |
| :--- | :--- | :--- |
| Changing a price on the way | No price in the form; Biscuit CRM works it out again | None known |
| Negative, huge or part quantities | Checked in the portal and in Biscuit CRM; whole numbers from 1 to 9,999 | A silly but valid order, which a person sees |
| Ordering something not offered to them | Each item is named by a fingerprint that includes the customer, and has to be in their own copy | A coding mistake, so it's tested |
| Seeing another customer's prices | Separate storage, and a copy built for one customer | As above |
| **Someone in the customer's mailbox orders goods on account** | They can only go to the address on record, a person confirms, and Biscuit CRM offers to email the customer | **The likeliest real fraud.** They could collect from the address, or ring and ask for it to be changed. Biscuit CRM warns if a customer's delivery address changed in the last 14 days |
| "Please send it somewhere else" in the note | Shown apart from the order, with a warning to ring the number you already have | Someone who doesn't ring |
| Working out how much you have or sell | Words, not numbers, refreshed every 15 minutes | Someone watching sees when you run low |
| Pressing Send twice, or going back | A form works once. The same order twice in a day is pointed out | None known |
| The price list changes between checking and sending | The fingerprint of what they checked must still match their copy, or they're shown the new one | None known |
| Flooding you with orders | 20 things a day from each customer, shared with messages and answers | 20 from each |
| Hostile text in the note or order number | Capped, plain text, escaped | None known |
| A stolen publishing token | It can't read or make up an order: the key for replies is only inside the customer's locked copy | It can remove access |
| A stolen laptop with Biscuit CRM open | None in this design | It could publish false prices to customers. A person still confirms each order |
| "I never ordered that" | Which device, when, and the confirmation email | A shared login is still shared |

## What the law needs

Checked on 27 December 2026. This isn't legal advice.

- **Orders from businesses.** The [Electronic Commerce Regulations 2002](https://www.legislation.gov.uk/uksi/2002/2013/regulation/11) say to acknowledge an order by electronic means without undue delay, and to let people find and correct mistakes before they order. Businesses can agree otherwise between themselves; consumers can't. The checking page and the "sent" page are for this.
- **Orders from consumers** need more: the full price with tax, delivery costs, and the right to cancel, before they order. [GOV.UK](https://www.gov.uk/online-and-distance-selling-for-businesses) says they can cancel for up to 14 days after delivery, and that if they aren't told so, they can cancel at any time in the next 12 months. Where pressing a button commits them to pay, [regulation 14](https://www.legislation.gov.uk/uksi/2013/3134/regulation/14) of the Consumer Contracts Regulations 2013 sets out how it has to be labelled, and they aren't bound if it isn't.

So the suggestion is to start with businesses. Switching a customer on asks "Do they buy as a business?", and stops if not. A sole trader buying for the business is a business; the same person buying for home isn't, and Biscuit CRM can't tell. The page shows the price both without and with VAT.

**When it's agreed.** The page says an order is a request and isn't agreed until it's confirmed. That's so a wrong price or an item that's sold out isn't a promise.

## What has to change in Biscuit CRM first

- ~~Stock items have no VAT rate.~~ Done. An item can't be offered until someone has set one.
- ~~Raising an order is written twice.~~ Done, in `orderStore.ts`.
- ~~Biscuit CRM deletes what it doesn't recognise.~~ Done.
- ~~Nothing records when a customer's delivery address last changed.~~ Done, however the record is changed. Changes made before 27 December 2026 weren't noted.
- Only orders in the currency you keep your books in. Outside the UK, each item has one of [your own tax rates](tax-rates.md), and a customer who's always on another rate is shown that one.

## Proving it

- Two customers with different prices, each trying the other's items, fingerprints, cookies and form tokens. New addresses fail the build until they have attacks written for them, as now.
- A marker in every private field of a stock item, a price rule and an order, and a check that none reaches the portal.
- A price changed between publishing, checking, sending and confirming, at each step.
- Quantities: 0, -1, 1.5, 1e9, blank, words, and the same item twice.
- One order confirmed at the same moment on two computers, and on two that are offline: one sales order.
- Two orders for the last one, confirmed one after the other.
- **An older version collecting while an order is waiting.** It has to still be there afterwards.
- A customer switched off, or whose email changed, while an order waits.
- What the portal makes the total and what the invoice does, compared over thousands of made-up baskets.
- One order from start to finish on a real Cloudflare account, done on 1 January 2027 for a Canadian company. Still to do: someone outside the project trying to break it.

## Order of work

1. Stop Biscuit CRM deleting what it doesn't recognise, give stock items a VAT rate, and make one way to raise an order. Useful by themselves, and no risk to the portal.
2. The portal: the list, checking and sending, with the attacks above that reach it. **Built.** Tested on Cloudflare's local runtime with a made-up customer, then on a real Cloudflare account on 1 January 2027.
3. Biscuit CRM: choosing items and customers, confirming, and the customer's order history. **Built.** The whole journey was run in Chrome with the portal on Cloudflare's local runtime.

Not planned: a public shop, paying at the time of ordering, promo codes typed by customers, photos, delivery prices worked out by weight or distance, or orders accepted without a person.

## Against what was asked for

| Asked for | Here |
| :--- | :--- |
| Product catalogue, online baskets, placing orders | Yes, for customers with access. The basket is a list with a checking page |
| Customer accounts and order histories | Yes |
| Availability linked to stock | Yes, in words |
| Customer-specific pricing | Yes, from price rules, with quantity breaks |
| Repeat ordering | Yes |
| Joined to the warehouse and dispatch | Yes, as an ordinary sales order |
| Automatic order processing | **Partly.** Everything after a person confirms is automatic |
