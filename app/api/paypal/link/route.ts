import { NextRequest, NextResponse } from 'next/server';
import { PayPalAccount, paypalCall, paypalPass, PayPalReply, readPayPal } from '../../../../lib/paypalAccount';
import { cardCurrency } from '../../../../packages/storage/src/cardCurrencies';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
const fail = (status: number, error: string, code?: string) => NextResponse.json({ error, code }, { status, ...noStore });
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ID = /^INV2-[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/;
/** One request asks about this many, so a long list of invoices doesn't mean a request for each. */
const MOST = 20;
const OPEN = ['SENT', 'SHARED', 'UNPAID'];
/** Where a customer pays. Nothing but PayPal's own site is ever sent to one. */
const payPage = (v: unknown) => { try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && !u.port && /^(www\.)?(sandbox\.)?paypal\.com$/.test(u.hostname) && u.href.length <= 300 ? u.href : null; } catch { return null; } };
const said = (r: PayPalReply | null) => text(r?.data?.details?.[0]?.description || r?.data?.message, 300);

function explain(r: PayPalReply | null) {
  if (!r) return fail(502, 'PayPal couldn’t be reached. Try again in a moment.');
  if (r.status === 401 || r.status === 403) return fail(403, `Your PayPal app can’t do this. In PayPal, open the app and tick Invoicing under its features. PayPal said: ${said(r)}`, 'NEEDS_PERMISSION');
  if (r.status === 429) return fail(429, 'PayPal has asked Biscuit CRM to slow down. Try again in a few minutes.');
  return fail(502, said(r) || 'PayPal had a problem. Try again in a moment.');
}

const cents = (m: any) => Math.round(Number(m?.value) * 100);

/** What's become of one, in the few words Biscuit CRM needs. Null if PayPal couldn't say. */
async function look(a: PayPalAccount, pass: string, id: string, currency: string) {
  const r = await paypalCall(a, pass, `/v2/invoicing/invoices/${id}`);
  if (r?.status === 404) return { id, payments: [], gone: true };
  if (!r?.ok) return null;
  const s = String(r.data.status), all = Array.isArray(r.data.payments?.transactions) ? r.data.payments.transactions : [];
  // One that's still going through, or has been given back, isn't money to record.
  const payments = !['PAID', 'PARTIALLY_PAID'].includes(s) ? [] : all
    .filter((p: any) => p?.type === 'PAYPAL' && /^[A-Z0-9]{8,22}$/.test(String(p.payment_id)) && p.amount?.currency_code === currency && cents(p.amount) > 0 && /^\d{4}-\d{2}-\d{2}/.test(String(p.payment_date)))
    .map((p: any) => ({ id: p.payment_id, amount: cents(p.amount) / 100, date: String(p.payment_date).slice(0, 10) }));
  return { id, payments, ...(/CANCELLED$|^MARKED_AS_PAID$|^PAID_EXTERNAL$/.test(s) ? { gone: true } : {}), ...(/REFUNDED/.test(s) ? { refunded: true } : {}), ...(s === 'PAYMENT_PENDING' ? { pending: true } : {}) };
}

// A page on PayPal where one invoice can be paid, once, into the business's own
// account. PayPal calls it an invoice too. It isn't emailed by PayPal: the link
// goes out with the business's own invoice.
export async function POST(req: NextRequest) {
  const account = readPayPal(req);
  if (!account) return fail(401, 'Connect your PayPal account first.', 'NOT_CONNECTED');
  const input = await req.json().catch(() => null);
  const currency = cardCurrency(input?.currency)?.toUpperCase();
  if (!currency) return fail(400, 'Biscuit CRM can’t take PayPal payments in that currency.');

  const checking = input?.check, closing = input?.close;
  if (checking !== undefined && (!Array.isArray(checking) || !checking.length || checking.length > MOST || !checking.every((x: unknown) => ID.test(String(x))))) return fail(400, 'That isn’t a list of PayPal links.');
  if (closing !== undefined && !ID.test(String(closing))) return fail(400, 'That isn’t a PayPal link.');
  const amount = Math.round(Number(input?.amount) * 100), invoice = String(input?.invoice ?? ''), number = text(input?.number, 20), turn = Math.trunc(Number(input?.turn)) || 0;
  if (checking === undefined && closing === undefined) {
    if (!Number.isFinite(amount) || amount < 100) return fail(400, 'The smallest PayPal link is for 1.00.');
    if (amount > 99_999_999) return fail(400, 'That’s too much for one PayPal payment.');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(invoice) || !number || turn < 0 || turn > 999) return fail(400, 'That invoice can’t be paid by PayPal yet. Issue it first.');
  }

  const got = await paypalPass(account);
  if ('problem' in got) return fail(got.status, got.status === 401 ? 'PayPal no longer accepts your app. Its secret may have been changed: connect it again.' : got.problem, got.status === 401 ? 'NOT_CONNECTED' : got.status === 403 ? 'NEEDS_PERMISSION' : undefined);
  const call = (path: string, body?: object) => paypalCall(account, got.pass, path, body);

  if (checking !== undefined) {
    const links = await Promise.all([...new Set<string>(checking)].map((id) => look(account, got.pass, id, currency)));
    if (links.every((l) => !l)) return fail(502, 'PayPal couldn’t say whether those have been paid. Try again in a moment.');
    return NextResponse.json({ links: links.filter(Boolean) }, noStore);
  }
  if (closing !== undefined) {
    const r = await call(`/v2/invoicing/invoices/${closing}/cancel`, { send_to_recipient: false, send_to_invoicer: false });
    if (r?.ok || r?.status === 404) return NextResponse.json({ closed: true }, noStore);
    // Already cancelled is what was wanted. Already paid isn't, so ask which it is.
    const now = await look(account, got.pass, closing, currency);
    return now && 'gone' in now ? NextResponse.json({ closed: true }, noStore) : explain(r);
  }

  const value = (amount / 100).toFixed(2), theirs = turn ? `${number}-${turn + 1}` : number, mark = `Biscuit CRM ${invoice}`;
  let id = '', status = '';
  const made = await call('/v2/invoicing/invoices', {
    detail: { invoice_number: theirs, currency_code: currency, memo: mark, note: `This page is for paying invoice ${number}, which was sent to you separately.` },
    items: [{ name: `Invoice ${number}`, quantity: '1', unit_amount: { currency_code: currency, value } }],
    configuration: { allow_tip: false, partial_payment: { allow_partial_payment: false } },
  });
  if (made?.ok) {
    // PayPal answers with the whole thing or only its address, depending on the account.
    id = String(made.data.id ?? made.data.href ?? made.data.links?.[0]?.href ?? '').match(/INV2-[A-Z0-9-]+/)?.[0] ?? '';
    status = 'DRAFT';
  } else if (/duplicate/i.test(JSON.stringify(made?.data ?? ''))) {
    // The number's taken. If it's by this very invoice for this much, an earlier try got that far before the connection went.
    const found = await call('/v2/invoicing/search-invoices?page=1&page_size=10', { invoice_number: theirs });
    for (const x of (Array.isArray(found?.data?.items) ? found!.data.items : []).filter((x: any) => x?.detail?.invoice_number === theirs && ID.test(String(x.id))).slice(0, 3)) {
      const whole = await call(`/v2/invoicing/invoices/${x.id}`), d = whole?.data;
      if (whole?.ok && d.detail?.memo === mark && d.detail.currency_code === currency && cents(d.amount) === amount && ['DRAFT', ...OPEN].includes(d.status)) { id = x.id; status = d.status; break; }
    }
    if (!id) return fail(409, `There’s already an invoice ${theirs} in your PayPal account. Cancel or delete it there, or take this payment another way.`, 'TAKEN');
  } else return explain(made);
  if (!ID.test(id)) return fail(502, 'PayPal’s answer didn’t make sense. Try again in a moment.');

  if (status === 'DRAFT') {
    const sent = await call(`/v2/invoicing/invoices/${id}/send`, { send_to_recipient: false, send_to_invoicer: false });
    if (!sent?.ok) return explain(sent);
  }
  const ready = await call(`/v2/invoicing/invoices/${id}`), url = payPage(ready?.data?.detail?.metadata?.recipient_view_url);
  if (!ready?.ok) return explain(ready);
  // What the customer will be asked for has to be what's owed.
  if (!url || cents(ready.data.amount) !== amount || ready.data.amount?.currency_code !== currency) return fail(502, 'PayPal’s answer didn’t make sense, so the link wasn’t used. Try again in a moment.');
  return NextResponse.json({ id, url, currency }, noStore);
}
