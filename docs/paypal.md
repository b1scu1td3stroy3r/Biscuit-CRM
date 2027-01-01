# PayPal

Customers can pay an invoice with PayPal, into **your own PayPal business account**. Biscuit CRM takes no fee and never holds money. PayPal charges its usual fee.

**It's experimental.** It has worked from start to finish in PayPal's sandbox (31 December 2026), but not yet with real money. Try the sandbox first, then one small real payment.

## Connecting

Invoices → **Ways to pay** (MD, or a finance manager), in each browser that sends invoices.

1. Open [your apps in PayPal](https://developer.paypal.com/dashboard/applications/live), switch to **Live** and make an app just for Biscuit CRM.
2. Under its features, tick **Invoicing** and untick everything else it lets you.
3. Copy its client ID and secret into Biscuit CRM. It asks PayPal whether they work, without creating anything.

Keep the secret in a password manager. Signing out of Biscuit CRM disconnects it. If a computer is lost, change the secret in PayPal.

**To try it out,** make the app on PayPal's **Sandbox** side and tick the sandbox box. Sandbox payments still mark invoices as paid here, so use made-up customers.

To pay as the customer, use the **Personal** account under Testing Tools → Sandbox Accounts. Sign in with it at `sandbox.paypal.com` first, then open the link. When we signed in inside PayPal's payment window instead, it hung twice.

## Sending a link

On an open invoice in the currency you keep your books in, press **PayPal link**. It's copied for you, and goes in the invoice email and reminders from then on. PayPal isn't asked to email your customer.

- It's for exactly what's owed and can only be paid in full. If that changes, press it again: the old link is switched off and a new one made.
- PayPal calls its page an invoice too, with the same number. It has one line, and says your own invoice was sent separately. Yours is the one that counts for VAT.
- An invoice can have a card link and a PayPal link. When one's paid, the other is switched off at the next check. If both are paid first, Biscuit CRM says so and records only what was owed. Refund the other one in PayPal or Stripe.
- PayPal links don't show in the customer portal yet.

## Recording payments

Biscuit CRM asks PayPal about open links when Invoices is opened, and when you press **Check payments**. Each payment is recorded once, however many computers ask. A payment PayPal is still holding isn't recorded until it's gone through.

Money waits in **1240 PayPal Balance** until you move it to your bank. On a bank line that says PayPal, Biscuit CRM lists what hasn't been paid out and ticks what it most likely covers. Press **Record payout**, and the difference goes to **7901 Bank and Card Charges**. If you move only part of your balance, or spend from it, post that by hand.

Refunds are done in PayPal, then recorded here with a credit note.

## How it works

- `lib/paypalAccount.ts` keeps the app's ID and secret encrypted (AES-256-GCM) in an HttpOnly cookie that only `/api/paypal` receives.
- `app/api/paypal/link` uses PayPal's Invoicing API: a draft with one line, "sent" without an email, then its payment page. It asks about up to 20 links in one request.
- `packages/storage/src/paypalLinks.ts` records what's been paid. Tests are in `tests/paypal.test.ts` and `e2e/paypal.spec.ts`.
