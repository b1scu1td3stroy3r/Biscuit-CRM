import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { readAccount, stripeCall, StripeReply } from '../../../../lib/stripeAccount';
import { cardCurrency, leastCents, leastWords } from '../../../../packages/storage/src/cardCurrencies';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
const fail = (status: number, error: string, code?: string) => NextResponse.json({ error, code }, { status, ...noStore });
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const LINK = /^plink_[A-Za-z0-9]{8,64}$/;

/** The card a customer agreed to have kept when they paid, or null. */
function savedCard(s: any) {
  const m = s.payment_intent?.payment_method, c = m?.card;
  if (s.payment_intent?.setup_future_usage !== 'off_session' || m?.type !== 'card' || !c) return null;
  if (!/^cus_[A-Za-z0-9]{8,64}$/.test(String(s.customer)) || !/^pm_[A-Za-z0-9]{8,200}$/.test(String(m.id)) || !/^\d{4}$/.test(String(c.last4)) || !(c.exp_month >= 1 && c.exp_month <= 12) || !(c.exp_year > 2000 && c.exp_year < 2200)) return null;
  return { customer: s.customer, method: m.id, brand: text(c.brand, 20), last4: c.last4, exp: `${c.exp_year}-${String(c.exp_month).padStart(2, '0')}` };
}

function explain(r: StripeReply | null) {
  if (!r) return fail(502, 'Stripe couldn’t be reached. Try again in a moment.');
  if (r.status === 401) return fail(401, 'Stripe no longer accepts your key. It may have expired: connect a new one.', 'NOT_CONNECTED');
  if (r.status === 403) return fail(403, `Your Stripe key can’t do this yet. In Stripe, edit it and allow Payment Links: Write and Checkout Sessions: Read. Stripe said: ${text(r.data.error?.message, 300)}`, 'NEEDS_PERMISSION');
  return fail(502, text(r.data.error?.message, 300) || 'Stripe had a problem. Try again in a moment.');
}

// A page on Stripe where one invoice can be paid by card, once, into the
// business's own account.
export async function POST(req: NextRequest) {
  const account = readAccount(req);
  if (!account) return fail(401, 'Connect your Stripe account first.', 'NOT_CONNECTED');
  const input = await req.json().catch(() => null);
  const currency = cardCurrency(input?.currency);
  if (!currency) return fail(400, 'Biscuit CRM can’t take card payments in that currency.');

  // How a link is getting on: any payments made through it.
  if (input?.check !== undefined) {
    if (!LINK.test(String(input.check))) return fail(400, 'That isn’t a payment link.');
    const r = await stripeCall(account.secretKey, `/checkout/sessions?payment_link=${input.check}&limit=20${input.card === true ? '&expand[]=data.payment_intent.payment_method' : ''}`).catch(() => null);
    if (!r?.ok) return explain(r);
    const payments = (Array.isArray(r.data.data) ? r.data.data : [])
      .filter((s: any) => s?.payment_status === 'paid' && s.currency === currency && /^cs_[A-Za-z0-9_]{8,200}$/.test(String(s.id)) && Number.isInteger(s.amount_total) && s.amount_total > 0)
      .map((s: any) => ({ id: s.id, amount: s.amount_total / 100, date: new Date(Number(s.created) * 1000).toISOString().slice(0, 10), ...(input.card === true ? { card: savedCard(s) } : {}) }));
    return NextResponse.json({ payments }, noStore);
  }
  // Switch a link off, so it can't be paid any more.
  if (input?.close !== undefined) {
    if (!LINK.test(String(input.close))) return fail(400, 'That isn’t a payment link.');
    const r = await stripeCall(account.secretKey, `/payment_links/${input.close}`, new URLSearchParams({ active: 'false' })).catch(() => null);
    return r?.ok ? NextResponse.json({ closed: true }, noStore) : explain(r);
  }

  const pence = Math.round(Number(input?.amount) * 100);
  if (!Number.isFinite(pence) || pence < leastCents(currency)) return fail(400, `The smallest card payment Stripe takes is ${leastWords(currency)}.`);
  if (pence > 99_999_999) return fail(400, 'That’s more than Stripe takes in one payment.');
  const invoice = String(input?.invoice ?? '');
  const number = text(input?.number, 40);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(invoice) || !number) return fail(400, 'That invoice can’t be paid by link yet. Issue it first.');
  const body = new URLSearchParams({
    'line_items[0][price_data][currency]': currency,
    'line_items[0][price_data][unit_amount]': String(pence),
    'line_items[0][price_data][product_data][name]': `Invoice ${number}`,
    'line_items[0][quantity]': '1',
    'restrictions[completed_sessions][limit]': '1',
    'payment_method_types[0]': 'card',
    // Some newer accounts have Managed Payments on by default, where Stripe is the seller. Here the business is.
    'managed_payments[enabled]': 'false',
    'metadata[invoice]': number,
    'payment_intent_data[metadata][invoice]': number,
    'payment_intent_data[description]': `Invoice ${number}`,
  });
  // They're shown exactly what they're agreeing to next to the button, and Stripe adds its own notice that the card is kept.
  const terms = text(input?.terms, 1000).replace(/[[\]<>]/g, '');
  if (input?.terms !== undefined) {
    if (terms.length < 40) return fail(400, 'Say what their card will be charged for before asking to keep it.');
    body.set('customer_creation', 'always');
    body.set('payment_intent_data[setup_future_usage]', 'off_session');
    body.set('custom_text[submit][message]', terms);
  }
  const agreed = terms && `-${createHash('sha256').update(terms).digest('hex').slice(0, 12)}`;
  // The same request sent twice makes one link.
  const r = await stripeCall(account.secretKey, '/payment_links', body, `biscuit-link-${invoice}-${pence}-${Math.trunc(Number(input?.turn)) || 0}${agreed}${currency === 'gbp' ? '' : `-${currency}`}`).catch(() => null);
  if (!r?.ok) return explain(r);
  if (!LINK.test(String(r.data.id)) || !/^https:\/\/[^\s"'<>]{4,300}$/.test(String(r.data.url))) return fail(502, 'Stripe’s answer didn’t make sense. Try again in a moment.');
  return NextResponse.json({ id: r.data.id, url: r.data.url, ...(currency === 'gbp' ? {} : { currency }) }, noStore);
}
