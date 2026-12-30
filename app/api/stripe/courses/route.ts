import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { readAccount, stripeCall, StripeReply } from '../../../../lib/stripeAccount';
import { cardCurrency, ticketRange } from '../../../../packages/storage/src/cardCurrencies';
import { LIVE_SALES, ORDER_REF, PAID_SESSION, payPage } from '../../../../packages/storage/src/courseSale';
import { PORTAL_ID } from '../../../../packages/storage/src/portalKeys';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
const fail = (status: number, error: string, code?: string) => NextResponse.json({ error, code }, { status, ...noStore });
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const LINK = /^plink_[A-Za-z0-9]{8,64}$/;

function explain(r: StripeReply | null) {
  if (!r) return fail(502, 'Stripe couldn’t be reached. Try again in a moment.');
  if (r.status === 401) return fail(401, 'Stripe no longer accepts your key. It may have expired: connect a new one.', 'NOT_CONNECTED');
  if (r.status === 403) return fail(403, `Your Stripe key can’t do this yet. In Stripe, edit it and allow Payment Links: Write and Checkout Sessions: Read. Stripe said: ${text(r.data.error?.message, 300)}`, 'NEEDS_PERMISSION');
  return fail(502, text(r.data.error?.message, 300) || 'Stripe had a problem. Try again in a moment.');
}

// Stripe's page where people pay for a course, into the business's own account.
// Many people pay through each one, and the members' area tells them apart by
// the order's number in the address.
export async function POST(req: NextRequest) {
  const account = readAccount(req);
  if (!account) return fail(401, 'Connect your Stripe account first, under Finance.', 'NOT_CONNECTED');
  const input = await req.json().catch(() => null), currency = cardCurrency(input?.currency);
  if (!currency) return fail(400, 'Biscuit CRM can’t take card payments in that currency.');

  // Everything paid through one page, a hundred at a time.
  if (input?.check !== undefined) {
    if (!LINK.test(String(input.check)) || (input.after !== undefined && !PAID_SESSION.test(String(input.after)))) return fail(400, 'That isn’t a payment link.');
    const r = await stripeCall(account.secretKey, `/checkout/sessions?payment_link=${input.check}&limit=100${input.after ? `&starting_after=${input.after}` : ''}`).catch(() => null);
    if (!r?.ok) return explain(r);
    const all: any[] = Array.isArray(r.data.data) ? r.data.data : [], last = all[all.length - 1]?.id;
    const payments = all.filter((s) => s?.payment_status === 'paid' && PAID_SESSION.test(String(s.id)) && Number.isInteger(s.amount_total) && s.amount_total > 0)
      .map((s) => ({ id: s.id, pi: text(s.payment_intent, 80), amount: s.amount_total, currency: text(s.currency, 3), at: Number(s.created) * 1000, country: text(s.customer_details?.address?.country, 2), ref: ORDER_REF.test(String(s.client_reference_id)) ? s.client_reference_id : '' }));
    return NextResponse.json({ payments, ...(r.data.has_more && PAID_SESSION.test(String(last)) ? { after: last } : {}) }, noStore);
  }
  // Switch a page off, so nobody can pay through it.
  if (input?.close !== undefined) {
    if (!LINK.test(String(input.close))) return fail(400, 'That isn’t a payment link.');
    const r = await stripeCall(account.secretKey, `/payment_links/${input.close}`, new URLSearchParams({ active: 'false' })).catch(() => null);
    return r?.ok ? NextResponse.json({ closed: true }, noStore) : explain(r);
  }

  if (!LIVE_SALES && account.secretKey.includes('_live_')) return fail(403, 'Selling courses for real money isn’t switched on yet, because the refund wording hasn’t been checked by a lawyer. To try it, connect Stripe’s test mode.', 'TEST_ONLY');
  const { course, price, turn } = input ?? {}, [least, most] = ticketRange(currency), title = text(input?.title, 140), terms = text(input?.terms, 1000).replace(/[[\]<>]/g, '');
  let back: URL | null = null;
  try { back = new URL(String(input?.back)); } catch { /* checked below */ }
  if (!PORTAL_ID.test(String(course)) || !title || terms.length < 20 || back?.protocol !== 'https:' || back.pathname !== '/bought' || back.search || back.username) return fail(400, 'That course isn’t ready to sell yet.');
  if (!Number.isInteger(price) || price < least || price > most || !Number.isInteger(turn) || turn < 0) return fail(400, 'Check the price.');
  const body = new URLSearchParams({
    'line_items[0][price_data][currency]': currency,
    'line_items[0][price_data][unit_amount]': String(price),
    'line_items[0][price_data][product_data][name]': title,
    'line_items[0][quantity]': '1',
    'payment_method_types[0]': 'card',
    // Some newer accounts have Managed Payments on by default, where Stripe is the seller. Here the business is.
    'managed_payments[enabled]': 'false',
    'after_completion[type]': 'redirect',
    'after_completion[redirect][url]': back.href,
    // Copied on to each payment, so the members' area knows which course it's for.
    'metadata[course]': course,
    'payment_intent_data[description]': `Course: ${title}`.slice(0, 200),
    'custom_text[submit][message]': terms,
  });
  // The same request sent twice makes one page.
  const r = await stripeCall(account.secretKey, '/payment_links', body, `biscuit-course-${course}-${turn}-${createHash('sha256').update(body.toString()).digest('hex').slice(0, 24)}`).catch(() => null);
  if (!r?.ok) return explain(r);
  if (!LINK.test(String(r.data.id)) || !payPage(r.data.url)) return fail(502, 'Stripe’s answer didn’t make sense. Try again in a moment.');
  return NextResponse.json({ id: r.data.id, url: r.data.url, ...(currency === 'gbp' ? {} : { currency }) }, noStore);
}
