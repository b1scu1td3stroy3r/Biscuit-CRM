# Events people can book

Marketing → **Events**. For open days, classes, talks and shows with a set number of places, free or [paid for](#taking-payment). People book on a page of your own, and you see who's coming.

It needs your [relay](../workers/webhook-relay/README.md#deploy) at its latest version. If you set yours up before 29 December 2026, **deploy it again**.

## Set one up

1. **New event.** Say what it is, when, where, and how many places there are. Times are on [your business's clock](countries.md#time-zones).
2. Choose the most places one person can book, and when booking stops.
3. **Save and put it on the web**, then share its link. **Coming events** on [your website](website.md) lists it too.

If you change the day, time or place, everyone's page changes, but **nobody is told by itself**. Write to them.

You can't set fewer places than are booked already.

## Bookings

- Each person gets a page of their own, with a calendar file and a button to cancel. Tell them to keep its address, or send it with **Write to people**.
- Your relay counts the places, so the last one can't go twice.
- Biscuit CRM copies the list every minute while it's open. **Check for bookings** does it now.
- Someone who rings can be added by hand. The relay checks there's room.

People who book aren't added to your customers, and booking doesn't mean they've agreed to marketing.

## Taking payment

People pay you directly, by card, through your own Stripe account. Biscuit CRM takes no fee. Stripe charges its usual one.

**Set it up once:**

1. Connect Stripe under Finance. Its key needs **Payment Links: Write** and **Checkout Sessions: Read** ([card payments](card-payments.md)).
2. Deploy your relay again.
3. In Stripe, add a webhook for the event `checkout.session.completed`, sent to your relay's address with `/stripe` on the end.
4. Stripe shows a signing secret for it, starting `whsec_`. In `workers/webhook-relay`, run `npx wrangler secret put STRIPE_WEBHOOK_SECRET` and paste it there.
5. Fill in your address and email in your business details.

Try it in Stripe's test mode first, which has its own keys and its own webhook secret. Test payments are marked, and never go in your books.

**When someone books**, their place is kept for 30 minutes while they pay. They see the total, who's selling and your refund terms first. If they don't pay, the place goes back. Someone you offer a place from the waiting list, or add by hand, has a day.

**The price is the whole price.** In the UK, the law says you can't add a fee that everyone has to pay later on ([the CMA's guidance](https://www.gov.uk/government/publications/unfair-commercial-practices-cma207)). If you charge VAT, GST or sales tax, it's inside the price.

**In the UK and Ireland, you have to say if it's a leisure event.** People can usually change their mind for 14 days about something bought online. Leisure events on a set date are [let off](https://www.legislation.gov.uk/uksi/2013/3134/regulation/28). A course or training may not be, so if you're not sure, choose No. You can offer refunds up to a number of days before as well. Checked on 28 December 2026. This isn't legal advice.

**Write to everyone who's paid**, starting from **You're booked in**. The law asks you to send buyers what they've agreed to before the day, and that message has it in.

**Refunds:** Biscuit CRM never refunds anyone. It lists who should have their money back and opens the payment in Stripe. You refund it there, then tick it off. People are listed when:

- you cancel the event, or take them off
- they cancel in time, or after you've changed the day or time
- they paid too late and it was full, paid twice, or paid for nothing.

**Your books:** press **Put them in the books**. Each booking is one sale on the day it was paid, with no name on it, and waits under Stripe Balance for the payout. Refunds you've ticked off go in the same way. You need to see the money side of Biscuit CRM to do it. Sales count when they're paid, not on the day of the event, so ask your accountant if you sell a long way ahead.

**If Stripe can't reach your relay**, a payment won't show. **Check for bookings** asks Stripe directly, on a computer with Stripe connected.

If you change the price, anyone part way through paying keeps the old one.

### In another currency

Tickets are sold in the currency your company [keeps its books in](home-currency.md), any but the Chinese yuan. People see it written out, such as "$20 CAD", before they pay.

- **Deploy your relay again first.** One from before 29 December 2026 would put a pound sign on the price, so Biscuit CRM won't publish to it.
- **Tax** is one of [your own rates](tax-rates.md), and comes out of the price. If your customers expect tax to be added on top, put the price up to cover it: Biscuit CRM can't add it at the end.
- **Refund rules differ by country.** Outside the UK and Ireland, Biscuit CRM doesn't ask about leisure events, because that rule is theirs. It doesn't know yours. Check what you have to offer, and choose how long people can cancel for.
- It hasn't been tried with a real Stripe account. Use Stripe's test mode first.

## When it's full

With a waiting list, people can ask for a place. **You decide who gets one:** press **Give them the place**, then tell them. While anyone's waiting, new people join the back of the list, even if a place is free.

## On the day

Tick people off as they arrive. It works with no signal, and a colleague's Biscuit CRM gets the ticks through team sync. Or print the list.

## Writing to people

Choose who, and start from a message: booked in, a reminder, a change, or cancelled. You see one before you send. Everyone gets their own email from your own mailbox, with their own link, and nobody gets the same message twice.

Anyone with no email address is named, so you can ring them.

## Cancelling

**Cancel the event** changes its page and everyone's own page straight away. It can't be undone. Then write to people, because they may not look.

## Names, and how long they're kept

- On your relay, names and answers are locked. How many places each booking has isn't. It's all deleted 30 days after the event.
- In Biscuit CRM, the guest list is deleted 1, 3, 6 or 12 months after, whichever you choose. How many booked and came is kept. If someone's still owed a refund, or a sale isn't in your books, the list waits until that's done.
- Your team can see the list through team sync.
- People may tell you about their health or access needs under **Anything we should know?** Treat that with care, and don't copy it anywhere else.

## Limits

- 50 events on the web at once, 1,000 places each, 10 places for one booking, and 200 waiting.
- 5 bookings in 10 minutes from one internet connection. People sharing Wi-Fi may have to wait. 3 a day from one email address for each event.
- Event pages use your relay's daily allowance, which your forms and customer portal share. A very popular event could use it up.
- Places cost from £1 to £1,000, or from 1 to 1,000 in euros, Swiss francs or most dollars, with limits to match in the rest. They're all the same price, and by card. No discounts, children's prices or seat numbers.
- No automatic emails.
- Results doesn't count visits to event pages.
