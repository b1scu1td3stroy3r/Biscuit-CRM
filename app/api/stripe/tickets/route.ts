import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { readAccount, stripeCall, StripeReply } from '../../../../lib/stripeAccount';
import { cardCurrency, ticketRange } from '../../../../packages/storage/src/cardCurrencies';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
const fail = (status: number, error: string, code?: string) => NextResponse.json({ error, code }, { status, ...noStore });
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const LINK = /^plink_[A-Za-z0-9]{8,64}$/, SESSION = /^cs_(test|live)_[A-Za-z0-9]{8,200}$/;
const EVENT = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function explain(r: StripeReply | null) {
  if (!r) return fail(502, 'Stripe couldn’t be reached. Try again in a moment.');
  if (r.status === 401) return fail(401, 'Stripe no longer accepts your key. It may have expired: connect a new one.', 'NOT_CONNECTED');
  if (r.status === 403) return fail(403, `Your Stripe key can’t do this yet. In Stripe, edit it and allow Payment Links: Write and Checkout Sessions: Read. Stripe said: ${text(r.data.error?.message, 300)}`, 'NEEDS_PERMISSION');
  return fail(502, text(r.data.error?.message, 300) || 'Stripe had a problem. Try again in a moment.');
}

// Stripe's pages where people pay for places at an event, into the business's
// own account. One page for each number of places. Many people pay through each,
// and the relay tells them apart by the booking number in the address.
export async function POST(req: NextRequest) {
  const account = readAccount(req);
  if (!account) return fail(401, 'Connect your Stripe account first, under Finance.', 'NOT_CONNECTED');
  const input = await req.json().catch(() => null);
  const currency = cardCurrency(input?.currency);
  if (!currency) return fail(400, 'Biscuit CRM can’t take card payments in that currency.');

  // Everything paid through one page, a hundred at a time.
  if (input?.check !== undefined) {
    if (!LINK.test(String(input.check)) || (input.after !== undefined && !SESSION.test(String(input.after)))) return fail(400, 'That isn’t a payment link.');
    const r = await stripeCall(account.secretKey, `/checkout/sessions?payment_link=${input.check}&limit=100${input.after ? `&starting_after=${input.after}` : ''}`).catch(() => null);
    if (!r?.ok) return explain(r);
    const all: any[] = Array.isArray(r.data.data) ? r.data.data : [];
    const payments = all.filter((s) => s?.payment_status === 'paid' && s.currency === currency && SESSION.test(String(s.id)) && Number.isInteger(s.amount_total) && s.amount_total > 0)
      .map((s) => ({ id: s.id, amount: s.amount_total, at: new Date(Number(s.created) * 1000).toISOString(), guest: /^[0-9a-z-]{20,80}$/.test(String(s.client_reference_id)) ? s.client_reference_id : '', ...(/^pi_[A-Za-z0-9]{8,64}$/.test(String(s.payment_intent)) ? { pi: s.payment_intent } : {}) }));
    const last = all[all.length - 1]?.id;
    return NextResponse.json({ payments, ...(r.data.has_more && SESSION.test(String(last)) ? { after: last } : {}) }, noStore);
  }
  // Switch a page off, so nobody can pay through it.
  if (input?.close !== undefined) {
    if (!LINK.test(String(input.close))) return fail(400, 'That isn’t a payment link.');
    const r = await stripeCall(account.secretKey, `/payment_links/${input.close}`, new URLSearchParams({ active: 'false' })).catch(() => null);
    return r?.ok ? NextResponse.json({ closed: true }, noStore) : explain(r);
  }

  const { event, price, n, turn } = input ?? {}, [least, most] = ticketRange(currency), title = text(input?.title, 120), terms = text(input?.terms, 1000).replace(/[[\]<>]/g, '');
  let back: URL | null = null;
  try { back = new URL(String(input?.back)); } catch { /* checked below */ }
  if (!EVENT.test(String(event)) || !title || terms.length < 20 || back?.protocol !== 'https:' || back.pathname !== `/e/${event}/paid` || back.search || back.username) return fail(400, 'That event isn’t ready to sell yet.');
  if (!Number.isInteger(price) || price < least || price > most || !Number.isInteger(n) || n < 1 || n > 10 || !Number.isInteger(turn) || turn < 0) return fail(400, 'Check the price and how many places one person can book.');
  const body = new URLSearchParams({
    'line_items[0][price_data][currency]': currency,
    'line_items[0][price_data][unit_amount]': String(price),
    'line_items[0][price_data][product_data][name]': `A place at ${title}`,
    'line_items[0][quantity]': String(n),
    'payment_method_types[0]': 'card',
    // Some newer accounts have Managed Payments on by default, where Stripe is the seller. Here the business is.
    'managed_payments[enabled]': 'false',
    'after_completion[type]': 'redirect',
    'after_completion[redirect][url]': `${back.origin}${back.pathname}?s={CHECKOUT_SESSION_ID}`,
    // Copied on to each payment, so the relay knows it's one of its own.
    'metadata[event]': event,
    'payment_intent_data[description]': `${n} × ${title}`.slice(0, 200),
    'custom_text[submit][message]': terms,
  });
  // The same request sent twice makes one page.
  const r = await stripeCall(account.secretKey, '/payment_links', body, `biscuit-ticket-${event}-${turn}-${createHash('sha256').update(body.toString()).digest('hex').slice(0, 24)}`).catch(() => null);
  if (!r?.ok) return explain(r);
  if (!LINK.test(String(r.data.id)) || !/^https:\/\/[^\s"'<>?#]{4,300}$/.test(String(r.data.url))) return fail(502, 'Stripe’s answer didn’t make sense. Try again in a moment.');
  return NextResponse.json({ id: r.data.id, url: r.data.url, ...(currency === 'gbp' ? {} : { currency }) }, noStore);
}
