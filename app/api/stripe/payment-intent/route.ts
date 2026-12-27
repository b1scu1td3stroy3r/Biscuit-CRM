import { NextRequest, NextResponse } from 'next/server';
import { readAccount, stripeCall } from '../../../../lib/stripeAccount';

export const runtime = 'nodejs';

const fail = (status: number, error: string, code?: string) => NextResponse.json({ error, code }, { status });
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// Creates a card payment on the business's own Stripe account. The card is
// typed into Stripe's own field in the browser, so its number never comes here.
// - Normally: returns a client secret, and the browser confirms the card with
//   Stripe, including any check the customer's bank asks for.
// - Phone payments (MOTO), if Stripe has switched them on for the account:
//   flagged as such and confirmed here, because nobody is there to answer a bank check.
export async function POST(req: NextRequest) {
  const account = readAccount(req);
  if (!account) return fail(401, 'Connect your Stripe account first.', 'NOT_CONNECTED');

  const input = await req.json().catch(() => null);
  const pence = Math.round(Number(input?.amount) * 100);
  // Stripe's own limits for sterling.
  if (!Number.isFinite(pence) || pence < 30) return fail(400, 'The smallest card payment Stripe takes is £0.30.');
  if (pence > 99_999_999) return fail(400, 'That’s more than Stripe takes in one payment.');
  const attempt = String(input?.attempt ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(attempt)) return fail(400, 'This payment form is out of date. Reload the page and try again.');

  const { contact, paymentMethod } = input;
  const accountNumber = text(contact?.accountNumber, 100);
  const body = new URLSearchParams({
    amount: String(pence),
    currency: 'gbp',
    'allowed_payment_method_types[0]': 'card',
    description: `Payment from ${text(contact?.company || contact?.name, 200) || 'customer'}${accountNumber ? ` [${accountNumber}]` : ''}`,
  });
  if (accountNumber) body.set('metadata[accountNumber]', accountNumber);
  if (contact?.company) body.set('metadata[company]', text(contact.company, 400));
  if (account.moto) {
    if (!/^pm_[A-Za-z0-9]{8,200}$/.test(String(paymentMethod ?? ''))) return fail(400, 'Enter the card details again.');
    body.set('payment_method', paymentMethod);
    body.set('payment_method_options[card][moto]', 'true');
    body.set('confirm', 'true');
    body.set('error_on_requires_action', 'true');
  }

  // The same attempt sent twice (a double click, or a retry after the connection dropped) is one payment.
  const r = await stripeCall(account.secretKey, '/payment_intents', body, `biscuit-${attempt}`).catch(() => null);
  if (!r) return fail(502, 'Stripe couldn’t be reached. Press the button again: it won’t charge twice.', 'RETRY');
  if (r.ok) return NextResponse.json({ clientSecret: r.data.client_secret, paymentIntentId: r.data.id, status: r.data.status }, { headers: { 'Cache-Control': 'no-store' } });
  if (r.status === 401) return fail(401, 'Stripe no longer accepts your key. It may have expired: connect a new one.', 'NOT_CONNECTED');
  if (r.status === 403) return fail(403, 'Your Stripe key can’t take payments. In Stripe, edit it and set Payment Intents to Write.');
  // Not a decline. 409: the first try of this same attempt is still running. 429: too many requests at once.
  // The form has to keep the attempt number, or its next try would be a second charge.
  if (r.status === 409 || r.status === 429) return fail(503, 'Stripe is busy with this payment. Wait a few seconds, then press the button again: it won’t charge twice.', 'RETRY');
  if (r.status >= 500) {
    // Stripe repeats a saved 500 for the same attempt number, so trying it again can't help.
    // A phone payment is confirmed in this call and may have gone through. Otherwise nothing was charged, and a new attempt is safe.
    return account.moto
      ? fail(502, 'Stripe had a problem, and this payment may have gone through. Look under Payments in Stripe. If it’s there, record it on the Invoices tab. If it isn’t, close this form and start again.', 'CHECK_STRIPE')
      : fail(502, 'Stripe had a problem. No money was taken. Press the button again.', 'START_AGAIN');
  }
  if (account.moto && /moto/i.test(String(r.data.error?.param ?? '') + String(r.data.error?.message ?? ''))) {
    return fail(400, 'Stripe hasn’t switched on phone payments for your account yet. Ask Stripe support to enable MOTO, or reconnect without that box ticked.');
  }
  return fail(402, text(r.data.error?.message, 300) || 'The payment was declined.', 'DECLINED');
}
