import { NextRequest, NextResponse } from 'next/server';
import { readAccount, stripeCall } from '../../../../lib/stripeAccount';
import { cardCurrency, leastCents, leastWords } from '../../../../packages/storage/src/cardCurrencies';

export const runtime = 'nodejs';

const fail = (status: number, error: string, code?: string) => NextResponse.json({ error, code }, { status });
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
// Which Biscuit invoice a payment is for. Payment links have their own way of being checked, so they don't carry it.
const INVOICE_KEY = 'biscuit_invoice';
const INVOICE = /^[A-Za-z0-9-]{8,64}$/;
const INTENT = /^pi_[A-Za-z0-9_]{8,200}$/;
const LOOK_BACK = 60 * 60 * 24 * 30;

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
  const currency = cardCurrency(input?.currency);
  if (!currency) return fail(400, 'Biscuit CRM can’t take card payments in that currency.');

  // Payments that went through for an invoice, so one that never got recorded (the tab was closed) can be found.
  if (input?.check === true) {
    const payments: { id: string; invoice: string; amount: number; date: string }[] = [];
    let after = '';
    for (let page = 0; page < 10; page++) {
      const r = await stripeCall(account.secretKey, `/payment_intents?limit=100&created[gte]=${Math.floor(Date.now() / 1000) - LOOK_BACK}${after && `&starting_after=${after}`}`).catch(() => null);
      if (!r) return fail(502, 'Stripe couldn’t be reached. Try again in a moment.');
      if (r.status === 401) return fail(401, 'Stripe no longer accepts your key. It may have expired: connect a new one.', 'NOT_CONNECTED');
      if (!r.ok || !Array.isArray(r.data.data)) return fail(502, 'Stripe couldn’t say which card payments have gone through. Try again in a moment.');
      for (const p of r.data.data) {
        const invoice = String(p?.metadata?.[INVOICE_KEY] ?? '');
        if (p?.status === 'succeeded' && p.currency === currency && INVOICE.test(invoice) && INTENT.test(String(p.id)) && Number.isInteger(p.amount_received) && p.amount_received > 0) {
          payments.push({ id: p.id, invoice, amount: p.amount_received / 100, date: new Date(Number(p.created) * 1000).toISOString().slice(0, 10) });
        }
      }
      const last = String(r.data.data.at(-1)?.id ?? '');
      if (!r.data.has_more) return NextResponse.json({ payments }, { headers: { 'Cache-Control': 'no-store' } });
      if (!INTENT.test(last)) break;
      after = last;
    }
    // Newest first, so what's left out is the oldest of more than a thousand.
    return NextResponse.json({ payments }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const pence = Math.round(Number(input?.amount) * 100);
  if (!Number.isFinite(pence) || pence < leastCents(currency)) return fail(400, `The smallest card payment Stripe takes is ${leastWords(currency)}.`);
  if (pence > 99_999_999) return fail(400, 'That’s more than Stripe takes in one payment.');
  const attempt = String(input?.attempt ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(attempt)) return fail(400, 'This payment form is out of date. Reload the page and try again.');

  const { contact, paymentMethod } = input;
  const accountNumber = text(contact?.accountNumber, 100);
  const body = new URLSearchParams({
    amount: String(pence),
    currency,
    'allowed_payment_method_types[0]': 'card',
    description: `Payment from ${text(contact?.company || contact?.name, 200) || 'customer'}${accountNumber ? ` [${accountNumber}]` : ''}`,
  });
  if (accountNumber) body.set('metadata[accountNumber]', accountNumber);
  if (INVOICE.test(String(input.invoice ?? ''))) body.set(`metadata[${INVOICE_KEY}]`, String(input.invoice));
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
  if (r.ok) return NextResponse.json({ clientSecret: r.data.client_secret, paymentIntentId: r.data.id, status: r.data.status, ...(currency === 'gbp' ? {} : { currency }) }, { headers: { 'Cache-Control': 'no-store' } });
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
