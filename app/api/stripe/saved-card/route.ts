import { NextRequest, NextResponse } from 'next/server';
import { readAccount, stripeCall, StripeReply } from '../../../../lib/stripeAccount';
import { cardCurrency, leastCents, leastWords } from '../../../../packages/storage/src/cardCurrencies';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
const fail = (status: number, error: string, code?: string) => NextResponse.json({ error, code }, { status, ...noStore });
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const CUSTOMER = /^cus_[A-Za-z0-9]{8,64}$/, METHOD = /^pm_[A-Za-z0-9]{8,200}$/, INTENT = /^pi_[A-Za-z0-9_]{8,200}$/;
const INVOICE = /^[A-Za-z0-9-]{8,64}$/;
/** The same name as payment-intent uses, so a charge that never got recorded is found the same way. */
const INVOICE_KEY = 'biscuit_invoice';
/** Banks count tries on a card that's been turned down, and charge for too many. */
const MOST_TRIES = 4;

function explain(r: StripeReply | null) {
  if (!r) return fail(502, 'Stripe couldn’t be reached. Try again in a moment: Biscuit CRM checks what’s been charged first.', 'UNSURE');
  if (r.status === 401) return fail(401, 'Stripe no longer accepts your key. It may have expired: connect a new one.', 'NOT_CONNECTED');
  if (r.status === 403) return fail(403, `Your Stripe key can’t do this yet. In Stripe, edit it and allow Payment Intents: Write, Payment Methods: Write and Customers: Read. Stripe said: ${text(r.data.error?.message, 300)}`, 'NEEDS_PERMISSION');
  if (r.data.error?.code === 'resource_missing') return fail(409, 'That card isn’t in the Stripe account connected here. It may have been removed, or saved while a different account or test mode was connected.', 'CARD_GONE');
  if (r.status === 409 || r.status === 429 || r.data.error?.type === 'idempotency_error') return fail(503, 'Stripe is busy with this payment. Wait a minute, then try again: Biscuit CRM checks what’s been charged first.', 'UNSURE');
  return fail(502, text(r.data.error?.message, 300) || 'Stripe had a problem. Try again in a moment: Biscuit CRM checks what’s been charged first.', 'UNSURE');
}

const receipt = (p: any) => ({ id: p.id, amount: p.amount_received / 100, date: new Date(Number(p.created) * 1000).toISOString().slice(0, 10) });
const went = (p: any, currency: string) => p?.status === 'succeeded' && p.currency === currency && INTENT.test(String(p.id)) && Number.isInteger(p.amount_received) && p.amount_received > 0;

// Charges a card a customer agreed to have kept, for one repeat invoice, on the
// business's own Stripe account. An invoice is charged once however many
// computers ask and however far apart: Stripe is asked what it already has for
// it, and two asking at the same moment carry the same key.
export async function POST(req: NextRequest) {
  const account = readAccount(req);
  if (!account) return fail(401, 'Connect your Stripe account first.', 'NOT_CONNECTED');
  const input = await req.json().catch(() => null);
  const currency = cardCurrency(input?.currency);
  if (!currency) return fail(400, 'Biscuit CRM can’t take card payments in that currency.');

  // Forgets a card for good.
  if (input?.remove !== undefined) {
    if (!METHOD.test(String(input.remove))) return fail(400, 'That isn’t a saved card.');
    const r = await stripeCall(account.secretKey, `/payment_methods/${input.remove}/detach`, new URLSearchParams()).catch(() => null);
    // Already gone counts as done.
    const gone = r?.data.error?.code === 'resource_missing' || (r?.status === 400 && /not attached/i.test(String(r.data.error?.message)));
    return r?.ok || gone ? NextResponse.json({ removed: true }, noStore) : explain(r);
  }

  const customer = String(input?.customer ?? ''), method = String(input?.method ?? ''), invoice = String(input?.invoice ?? ''), number = text(input?.number, 40);
  const pence = Math.round(Number(input?.amount) * 100);
  if (!CUSTOMER.test(customer) || !METHOD.test(method)) return fail(400, 'That isn’t a saved card.');
  if (!INVOICE.test(invoice) || !number) return fail(400, 'Issue the invoice before charging for it.');
  if (!Number.isFinite(pence) || pence < leastCents(currency)) return fail(400, `The smallest card payment Stripe takes is ${leastWords(currency)}.`);
  if (pence > 99_999_999) return fail(400, 'That’s more than Stripe takes in one payment.');

  let tries = 0, after = '';
  for (let page = 0; ; page++) {
    // Not knowing what's been charged means not charging.
    if (page === 10) return fail(409, 'This customer has too many payments for Biscuit CRM to check. Charge this one in Stripe and record it by hand.');
    const r = await stripeCall(account.secretKey, `/payment_intents?customer=${customer}&limit=100${after && `&starting_after=${after}`}`).catch(() => null);
    if (!r?.ok || !Array.isArray(r.data.data)) return explain(r);
    for (const p of r.data.data) {
      if (p?.metadata?.[INVOICE_KEY] !== invoice) continue;
      if (went(p, currency)) return NextResponse.json({ ...receipt(p), already: true }, noStore);
      // Paid already, but not in a way Biscuit can record. It isn't a failed try, so it's never charged again.
      if (p.status === 'succeeded') return fail(409, 'Stripe has already taken a payment for this invoice, but not in the currency it’s in. Look in Stripe before charging anything else.', 'UNSURE');
      if (['processing', 'requires_capture'].includes(p.status)) return fail(409, 'A payment for this invoice is still going through. Look again later.', 'UNSURE');
      tries++;
    }
    after = String(r.data.data.at(-1)?.id ?? '');
    if (!r.data.has_more) break;
    if (!INTENT.test(after)) return fail(502, 'Stripe’s answer didn’t make sense. Try again in a moment.', 'UNSURE');
  }
  if (tries >= MOST_TRIES) return fail(402, `Their card has been turned down ${tries} times for this invoice, so Biscuit CRM won’t try it again. Send them a card link instead.`, 'DECLINED');

  const body = new URLSearchParams({
    amount: String(pence), currency, customer, payment_method: method, off_session: 'true', confirm: 'true',
    'allowed_payment_method_types[0]': 'card', description: `Invoice ${number}`, [`metadata[${INVOICE_KEY}]`]: invoice, 'metadata[invoice]': number,
  });
  const email = text(input.email, 254);
  if (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) body.set('receipt_email', email);
  const r = await stripeCall(account.secretKey, '/payment_intents', body, `biscuit-repeat-${invoice}-${tries}`).catch(() => null);
  if (r?.ok && went(r.data, currency)) return NextResponse.json(receipt(r.data), noStore);
  if (r?.ok) return fail(409, 'Stripe hasn’t finished with this payment yet. Look again later: Biscuit CRM checks what’s been charged first.', 'UNSURE');
  if (r?.status === 402) {
    if (r.data.error?.code === 'authentication_required') return fail(402, 'Their bank wants them to approve this payment. Send them a card link for it.', 'DECLINED');
    return fail(402, text(r.data.error?.message, 300) || 'Their card was turned down.', 'DECLINED');
  }
  return explain(r);
}
