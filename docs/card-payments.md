# Card payments

Each business takes card payments through **its own Stripe account**. Biscuit CRM has no Stripe account in the middle, takes no fee and never holds money.

## Connecting

Invoices → **Ways to pay**, or Finance → **Connect Stripe** (MD, or a finance manager), in each browser that takes payments.

1. In Stripe, open **Developers → API keys** and create a secret key with **Payment Intents: Write** (and the two below for payment links). It starts with `rk_live_`.
2. Paste it with the publishable key (`pk_live_`) into Biscuit CRM. Biscuit CRM asks Stripe whether the key works, without creating a payment.
3. Keep the key in a password manager. Stripe shows a live key once, and signing out of Biscuit CRM disconnects it.

Full-access live keys (`sk_live_`) are refused. To try it out, use test keys (`pk_test_` with `rk_test_` or `sk_test_`) and card `4242 4242 4242 4242`. Test payments still mark invoices as paid in Biscuit CRM, so use test data.

If a device is lost, expire the key in Stripe.

## Links to pay an invoice

On an open invoice in the currency you keep your books in, **Card link** makes a page on Stripe where that invoice can be paid once, for what's still owed. The link goes in the invoice email and reminders from then on. If the amount owed changes, press it again: the old link is switched off and a new one made.

The key also needs **Payment Links: Write** and **Checkout Sessions: Read**. If it doesn't have them, Biscuit CRM shows what Stripe asked for.

Biscuit CRM asks Stripe about open links whenever Invoices is opened with Stripe connected, and records what's been paid, once. If an invoice is settled another way, its link is switched off at the next check, so check before chasing. If somebody pays more than is owed, Biscuit CRM says so and records nothing.

## Other currencies

Cards are charged in the currency your company [keeps its books in](home-currency.md). You can use any of them except the Chinese yuan, because Stripe doesn't say what the least it takes in yuan is.

- **Only invoices in that currency.** One in any other has no card link and can't be charged.
- **Your Stripe account should pay out in the same currency.** If it doesn't, Stripe exchanges the money and charges for that. The payout then won't match what was charged, so you'll have to post it by hand.
- **The least you can take** is Stripe's: £0.30, 0.50 in euros or any of the dollars but Hong Kong's, and more in some others. They're in `cardCurrencies.ts`.
- **Banks have their own rules** on charging a saved card or taking one over the phone, and they differ by country. If a bank says no, Biscuit CRM shows Stripe's reason. Send a card link instead.
- It hasn't been tried with a real Stripe account outside the UK. Take one small payment, check it in Stripe, and refund it there.

## Tickets for events

People can pay for places at your [events](events.md#taking-payment) through the same account. It needs the same two permissions as payment links, and a webhook to your relay.

## Charging a saved card for repeat invoices

For a business customer on a [repeat invoice](jobs-and-repeat-invoices.md), you can keep their card and charge it each time instead of waiting to be paid.

1. On the repeat invoice, press **Change** and set **Who's buying** to a business.
2. Issue one of its invoices, then press **Card link that keeps their card** and send them the link. Beside the pay button, Stripe's page shows who'll keep the card, how much, how often, what for and how to cancel. Paying is how they agree.
3. When Biscuit CRM next checks card payments, the card shows on the repeat invoice.

From then on, **Charge £60.00 for INV-0012** issues the invoice if it's still a draft, charges the card and records the payment. Stripe emails them a receipt when the account is live. Send the invoice itself from the list.

**Charge it when it's due, without asking me** is off until you tick it. It works while Biscuit CRM is open on a computer with Stripe connected, and catches up when it's next opened. It leaves it to you if:

- the card was turned down. It isn't tried again by itself
- more than one invoice is waiting, or one is over two weeks old.

Your key also needs **Payment Methods: Write** and **Customers: Read**.

**What stops the wrong charge**

- **Once per invoice:** before each charge, Biscuit CRM asks Stripe what it has already taken for that invoice, so a second computer or a lost connection can't charge twice.
- **Never more than they agreed:** if the price goes up, send a new card link so they can agree to it.
- **No more than four tries** on one invoice.
- An ordinary **Card link** never keeps a card.

**Remove card** takes it out of Stripe for good. Ending the repeat does this too. Pausing stops the charges and keeps the card. They can also stop it through their bank.

**Costs:** Stripe's usual card fee. It doesn't use Stripe Billing, which charges extra.

### Selling to people, not businesses

Biscuit CRM keeps a person's card only if they [subscribed on a page of their own](subscriptions-for-people.md), where they can see what they agreed to and end it. Before each charge it checks whether they've ended it. If it can't find out, it doesn't charge.

## Typing a card in

Finance → **Take payments** lists what customers owe, one row for each unpaid invoice. **Take card payment** opens Stripe's card box with the amount filled in.

If the tab is closed or the connection drops just after a card is charged, Stripe has the money but the invoice still says unpaid. Biscuit CRM looks for these when Invoices or Take payments opens, when you press **Check card payments**, and before it charges any card. It goes back 30 days, or a thousand payments if that's sooner. It shows what it found and asks:

- **Record it** puts the payment against its invoice, once.
- **Not needed** is for one you've refunded in Stripe, or already recorded by hand. Biscuit CRM can't tell, so it doesn't guess.

It won't charge a card again for an invoice with a payment waiting to be recorded. This works for payments taken since this was added.

## Payouts and fees

Card links and **Take card payment** both go to an account called **1210 Stripe Balance**, not the bank, because that's where the money is. Stripe takes its fee and pays out the rest, often several payments at once.

Import your bank statement as usual. On a line that says Stripe, Biscuit CRM lists the card payments not paid out yet and ticks the ones it most likely covers. Check them and press **Record payout**: the bank gets what arrived, and the difference goes to **7901 Bank and Card Charges**. It refuses a fee above 5% plus 50p a payment (or the least Stripe takes in your currency, if that's a bigger number), because that usually means the wrong payments are ticked. Fees are recorded without VAT; if Stripe sends you a VAT invoice for some other service, log that as a bill.

A payout that also holds a refund, or card payments Biscuit CRM doesn't know about, won't add up. Post that line by hand. Card payments recorded before this went to the bank account, so match those by hand too.

## Phone payments (MOTO)

A customer reading out a card can't answer their bank's security check. Stripe can treat these as mail or telephone orders, which are exempt, but **Stripe has to switch that on for your account first** and checks that you handle cards securely (PCI). Ask Stripe support, then tick the MOTO box in the Stripe panel. You can untick it again without reconnecting. Until then, phone payments may be declined, or the customer asked to approve them in their banking app.

Never write card numbers down or put them in notes.

## How it works

- `lib/stripeAccount.ts` keeps the key encrypted (AES-256-GCM) in an HttpOnly cookie that only `/api/stripe` receives. The page can see the publishable key, the mode and the last four characters, nothing more. It is not in backups or team sync.
- The card is typed into Stripe's own field, so its number goes to Stripe and not to Biscuit CRM.
- The page says which currency it wants, and the server only accepts ones on its own list. It's left out for pounds. A link or typed card in anything else is only used if the server says the same currency back.
- Each payment has an attempt number that Stripe uses to recognise repeats, so a double click or a dropped connection can't charge twice.

Why not Stripe Connect? Stripe advises new platforms against its OAuth sign-in, and a platform key on Biscuit CRM's server would reach every connected business. This way there is no such key to steal.
