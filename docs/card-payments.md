# Card payments

Each business takes card payments through **its own Stripe account**. Biscuit has no Stripe account in the middle, takes no fee and never holds money.

## Connecting

Finance → **Connect Stripe** (MD, or a finance manager), in each browser that takes payments.

1. In Stripe, open **Developers → API keys** and create a secret key with **Payment Intents: Write** (and the two below for payment links). It starts with `rk_live_`.
2. Paste it with the publishable key (`pk_live_`) into Biscuit. Biscuit asks Stripe whether the key works, without creating a payment.
3. Keep the key in a password manager. Stripe shows a live key once, and signing out of Biscuit disconnects it.

Full-access live keys (`sk_live_`) are refused. To try it out, use test keys (`pk_test_` with `rk_test_` or `sk_test_`) and card `4242 4242 4242 4242`. Test payments still mark invoices as paid in Biscuit, so use test data.

If a device is lost, expire the key in Stripe.

## Links to pay an invoice

On an open invoice in pounds, **Card link** makes a page on Stripe where that invoice can be paid once, for what's still owed. The link goes in the invoice email and reminders from then on. If the amount owed changes, press it again: the old link is switched off and a new one made.

The key also needs **Payment Links: Write** and **Checkout Sessions: Read**. If it doesn't have them, Biscuit shows what Stripe asked for.

Biscuit asks Stripe about open links whenever Invoices is opened with Stripe connected, and records what's been paid, once. If an invoice is settled another way, its link is switched off at the next check, so check before chasing. If somebody pays more than is owed, Biscuit says so and records nothing.

Stripe takes its fee before paying out, so the payout on the bank statement is less than the invoice. Biscuit doesn't record the fee yet: post the difference as a cost.

## Phone payments (MOTO)

A customer reading out a card can't answer their bank's security check. Stripe can treat these as mail or telephone orders, which are exempt, but **Stripe has to switch that on for your account first** and checks that you handle cards securely (PCI). Ask Stripe support, then tick the MOTO box when connecting. Until then, phone payments may be declined, or the customer asked to approve them in their banking app.

Never write card numbers down or put them in notes.

## How it works

- `lib/stripeAccount.ts` keeps the key encrypted (AES-256-GCM) in an HttpOnly cookie that only `/api/stripe` receives. The page can see the publishable key, the mode and the last four characters, nothing more. It is not in backups or team sync.
- The card is typed into Stripe's own field, so its number goes to Stripe and not to Biscuit.
- Each payment has an attempt number that Stripe uses to recognise repeats, so a double click or a dropped connection can't charge twice.

Why not Stripe Connect? Stripe advises new platforms against its OAuth sign-in, and a platform key on Biscuit's server would reach every connected business. This way there is no such key to steal.
