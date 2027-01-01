// PayPal links on invoices: the business's own account, one link for exactly what's owed, and each payment recorded once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DELETE, GET, POST } from '../app/api/paypal/connection/route';
import { POST as link } from '../app/api/paypal/link/route';
import { POST as logout } from '../app/api/auth/logout/route';
import { PAYPAL_COOKIE } from '../lib/paypalAccount';
import { sealToken } from '../lib/tokenSeal';
import { PAYPAL_BALANCE, recordPayout, waitingPayouts } from '../packages/storage/src/cardPayouts';
import { db } from '../packages/storage/src/db';
import { invoiceEmail, issue, newDraft, recordPayment } from '../packages/storage/src/invoicing';
import type { Ask } from '../packages/storage/src/payLinks';
import { checkPayPalLinks, paypalPaymentId, withPayPalLink } from '../packages/storage/src/paypalLinks';
import { autoMerge, withAllPayments } from '../packages/storage/src/sync/invoiceMerge';

const APP = 'https://biscuit.example', CLIENT = 'A'.repeat(40) + 'id42', SECRET = 'E'.repeat(40) + 'hush';
const INV = '3f0c2f3e-1111-4222-8333-444455556666', PP = 'INV2-AAAA-BBBB-CCCC-DDDD', PAGE = 'https://www.sandbox.paypal.com/invoice/p/#AAAABBBBCCCCDDDD';
const SCOPE = 'openid https://uri.paypal.com/services/invoicing';
let calls: { url: string; auth: string; method: string; body: any }[] = [];
let scope = SCOPE, token = 200, answers: Record<string, { status: number; body: any }> = {};
const whole = (over: any = {}) => ({ id: PP, status: 'SENT', amount: { currency_code: 'GBP', value: '120.10' }, detail: { currency_code: 'GBP', invoice_number: 'INV-0042', memo: `Biscuit CRM ${INV}`, metadata: { recipient_view_url: PAGE } }, ...over });

beforeEach(() => {
  process.env.GOOGLE_CLIENT_SECRET = 'server-only';
  calls = []; scope = SCOPE; token = 200;
  answers = { 'POST /v2/invoicing/invoices': { status: 201, body: { rel: 'self', href: `https://api-m.sandbox.paypal.com/v2/invoicing/invoices/${PP}` } }, [`POST /v2/invoicing/invoices/${PP}/send`]: { status: 200, body: {} }, [`GET /v2/invoicing/invoices/${PP}`]: { status: 200, body: whole() } };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET', u = new URL(url), raw = String(init.body ?? '');
    calls.push({ url, method, auth: new Headers(init.headers).get('authorization')!, body: raw.startsWith('{') ? JSON.parse(raw) : raw });
    if (u.pathname === '/v1/oauth2/token') return new Response(JSON.stringify(token === 200 ? { access_token: 'pass', scope } : {}), { status: token });
    const a = answers[`${method} ${u.pathname}`] ?? { status: 404, body: {} };
    return new Response(a.status === 204 ? null : JSON.stringify(a.body), { status: a.status });
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.GOOGLE_CLIENT_SECRET; });

const sealed = () => sealToken('paypal', JSON.stringify({ clientId: CLIENT, secret: SECRET, mode: 'sandbox' }));
const req = (path: string, body?: unknown, cookie?: string) => new NextRequest(`${APP}/api/paypal/${path}`, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers: cookie ? { cookie: `${PAYPAL_COOKIE}=${cookie}` } : {} });
const post = (body: unknown, cookie: string | undefined = sealed()) => link(req('link', body, cookie));

describe('connecting', () => {
  it('checks the app with PayPal, then keeps it encrypted and out of sight', async () => {
    const res = await POST(req('connection', { clientId: CLIENT, secret: SECRET, mode: 'live' }));
    expect(calls[0].url).toBe('https://api-m.paypal.com/v1/oauth2/token');
    const set = res.headers.get('set-cookie')!, cookie = res.cookies.get(PAYPAL_COOKIE)!.value;
    expect(set).toMatch(/HttpOnly/i); expect(set).toMatch(/SameSite=strict/i); expect(set).toMatch(/Path=\/api\/paypal/i);
    const said = (await res.text()) + set + (await (await GET(req('connection', undefined, cookie))).text());
    expect(said).not.toContain(SECRET); expect(said).not.toContain(CLIENT);
    expect(await (await GET(req('connection', undefined, cookie))).json()).toEqual({ connected: true, mode: 'live', idEnding: 'id42' });
  });
  it('refuses what can’t be an app without asking PayPal', async () => {
    for (const bad of [{ clientId: CLIENT, secret: SECRET }, { clientId: 'x', secret: SECRET, mode: 'live' }, { clientId: CLIENT, secret: 'a\r\nX: 1', mode: 'live' }, { clientId: CLIENT, secret: CLIENT, mode: 'live' }, null]) expect((await POST(req('connection', bad))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('explains a wrong secret and an app without invoicing, and saves neither', async () => {
    token = 401;
    const wrong = await POST(req('connection', { clientId: CLIENT, secret: SECRET, mode: 'live' }));
    expect((await wrong.json()).error).toContain('doesn’t recognise'); expect(wrong.cookies.get(PAYPAL_COOKIE)).toBeUndefined();
    token = 200; scope = 'openid https://uri.paypal.com/services/payments/payment';
    const without = await POST(req('connection', { clientId: CLIENT, secret: SECRET, mode: 'live' }));
    expect((await without.json()).error).toContain('tick Invoicing'); expect(without.cookies.get(PAYPAL_COOKIE)).toBeUndefined();
  });
  it('never saves a secret it can’t encrypt', async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    const res = await POST(req('connection', { clientId: CLIENT, secret: SECRET, mode: 'live' }));
    expect(res.status).toBe(503); expect(res.cookies.get(PAYPAL_COOKIE)).toBeUndefined();
  });
  it('is undone by Disconnect, signing out and changing company, but not by leaving one provider', async () => {
    const out = async (q = '') => (await logout(new Request(`${APP}/api/auth/logout${q}`, { method: 'POST' }))).headers.get('set-cookie');
    expect((await DELETE()).headers.get('set-cookie')).toMatch(/biscuit_paypal=;/);
    expect(await out()).toContain('biscuit_paypal=;'); expect(await out('?provider=company')).toContain('biscuit_paypal=;'); expect(await out('?provider=google')).not.toContain('biscuit_paypal');
  });
});

describe('asking PayPal', () => {
  const want = { invoice: INV, number: 'INV-0042', amount: 120.1, turn: 0 };
  it('makes a page for the exact amount, paid all at once, that PayPal emails to nobody', async () => {
    expect(await (await post(want)).json()).toEqual({ id: PP, url: PAGE, currency: 'GBP' });
    const [, made, sent] = calls;
    expect(made.auth).toBe('Bearer pass');
    expect(made.body.items).toEqual([{ name: 'Invoice INV-0042', quantity: '1', unit_amount: { currency_code: 'GBP', value: '120.10' } }]);
    expect(made.body.configuration).toEqual({ allow_tip: false, partial_payment: { allow_partial_payment: false } });
    expect(sent.body).toEqual({ send_to_recipient: false, send_to_invoicer: false });
  });
  it('needs a connected account, and one written by hand doesn’t count', async () => {
    const forged = JSON.stringify({ clientId: CLIENT, secret: SECRET, mode: 'live' });
    for (const c of ['', encodeURIComponent(forged), sealToken('stripe', forged)]) expect((await post(want, c)).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it('refuses odd amounts and anything that isn’t a PayPal link, without asking PayPal', async () => {
    for (const bad of [{ ...want, amount: 0.5 }, { ...want, amount: 'x' }, { ...want, invoice: '../x' }, { ...want, number: '' }, { ...want, currency: 'xyz' }, { check: [] }, { check: PP }, { check: [`${PP}/../x`] }, { check: Array(21).fill(PP) }, { close: 'INV2-x' }, null]) expect((await post(bad)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('never hands over a page that isn’t PayPal’s, or that asks for another amount', async () => {
    for (const over of [{ detail: { ...whole().detail, metadata: { recipient_view_url: 'https://www.paypal.com.evil.example/invoice' } } }, { detail: { ...whole().detail, metadata: { recipient_view_url: 'http://www.paypal.com/invoice' } } }, { amount: { currency_code: 'GBP', value: '12.10' } }, { amount: { currency_code: 'USD', value: '120.10' } }]) {
      answers[`GET /v2/invoicing/invoices/${PP}`] = { status: 200, body: whole(over) };
      expect((await post(want)).status).toBe(502);
    }
  });
  it('carries on with the one a dropped connection left behind, but never with somebody else’s', async () => {
    answers['POST /v2/invoicing/invoices'] = { status: 422, body: { details: [{ issue: 'DUPLICATE_INVOICE_NUMBER' }] } };
    answers['POST /v2/invoicing/search-invoices'] = { status: 200, body: { items: [{ id: PP, detail: { invoice_number: 'INV-0042' } }] } };
    answers[`GET /v2/invoicing/invoices/${PP}`] = { status: 200, body: whole({ status: 'DRAFT' }) };
    expect((await (await post(want)).json()).id).toBe(PP);
    expect(calls.some((c) => c.url.endsWith('/send'))).toBe(true);
    for (const over of [{ detail: { ...whole().detail, memo: 'mine' } }, { status: 'PAID' }, { amount: { currency_code: 'GBP', value: '5.00' } }]) {
      answers[`GET /v2/invoicing/invoices/${PP}`] = { status: 200, body: whole(over) };
      const r = await post(want); expect([r.status, (await r.json()).code]).toEqual([409, 'TAKEN']);
    }
  });
  it('passes on only money that has arrived, by PayPal, in the right currency', async () => {
    const p = { type: 'PAYPAL', payment_id: '3HX12345AB678901C', payment_date: '2026-12-20', method: 'PAYPAL', amount: { currency_code: 'GBP', value: '120.10' } };
    const look = async (status: string) => { answers[`GET /v2/invoicing/invoices/${PP}`] = { status: 200, body: whole({ status, payments: { transactions: [p, { ...p, type: 'EXTERNAL' }, { ...p, amount: { currency_code: 'EUR', value: '1' } }, { ...p, payment_id: '<x>' }] } }) }; return (await (await post({ check: [PP] })).json()).links[0]; };
    expect(await look('PAID')).toEqual({ id: PP, payments: [{ id: p.payment_id, amount: 120.1, date: '2026-12-20' }] });
    expect(await look('PAYMENT_PENDING')).toEqual({ id: PP, payments: [], pending: true });
    expect(await look('REFUNDED')).toEqual({ id: PP, payments: [], refunded: true });
    expect(await look('CANCELLED')).toEqual({ id: PP, payments: [], gone: true });
  });
  it('says so when PayPal can’t answer, instead of that nothing’s been paid', async () => {
    answers[`GET /v2/invoicing/invoices/${PP}`] = { status: 500, body: {} };
    expect((await post({ check: [PP] })).status).toBe(502);
  });
  it('switching one off twice is fine, but not one that’s been paid', async () => {
    const cancel = `POST /v2/invoicing/invoices/${PP}/cancel`;
    answers[cancel] = { status: 204, body: null }; expect((await post({ close: PP })).status).toBe(200);
    answers[cancel] = { status: 422, body: { message: 'no' } };
    answers[`GET /v2/invoicing/invoices/${PP}`] = { status: 200, body: whole({ status: 'CANCELLED' }) }; expect((await post({ close: PP })).status).toBe(200);
    answers[`GET /v2/invoicing/invoices/${PP}`] = { status: 200, body: whole({ status: 'PAID' }) }; expect((await post({ close: PP })).status).toBe(502);
  });
});

describe('recording what’s been paid', () => {
  const made = () => ({ ...issue(newDraft({ customerName: 'Cafe', customerEmail: 'c@example.com', lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatCode: 'standard' }] }), [], '2026-12-01'), id: INV });
  let state: any = {}, asked: any[] = [];
  const paypal: Ask = async (b: any) => { asked.push(b); return { ok: true, status: 200, data: b.check ? { links: b.check.map((id: string) => ({ id, payments: [], ...state })) } : b.close ? { closed: true } : { id: `${PP}${asked.length}`, url: PAGE, currency: 'GBP' } }; };
  const paid = { payments: [{ id: '3HX12345AB678901C', amount: 120, date: '2026-12-20' }] };
  const inv = async () => (await db.invoices.get(INV))!;
  const byBank = async (amount: number) => { await db.invoices.put(recordPayment(await inv(), { date: '2026-12-02', amount, amountGBP: amount, method: 'Bank transfer' })); };
  beforeEach(async () => {
    const kv = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
    state = {}; asked = [];
    for (const t of db.tables) await t.clear();
    await db.invoices.put(made());
  });

  it('goes in the email while the amount is right, and a new one replaces it when it isn’t', async () => {
    const a = await withPayPalLink(await inv(), paypal);
    expect(invoiceEmail(a, { name: 'Me' } as any).text).toContain(`Or pay with PayPal: ${PAGE}`);
    expect((await withPayPalLink(await inv(), paypal)).paypalLink).toEqual(a.paypalLink);
    await byBank(20);
    expect(invoiceEmail(await inv(), { name: 'Me' } as any).text).not.toContain('PayPal');
    expect((await withPayPalLink(await inv(), paypal)).paypalLink).toMatchObject({ amount: 100, turn: 1 });
    expect(asked.map((x) => Object.keys(x)[0])).toEqual(['invoice', 'check', 'close', 'invoice']);
  });
  it('records a payment once, into the PayPal balance, and its fee when it reaches the bank', async () => {
    await withPayPalLink(await inv(), paypal); state = paid;
    expect((await checkPayPalLinks(paypal)).paid).toEqual([{ number: (await inv()).number, amount: 120 }]);
    expect((await checkPayPalLinks(paypal)).paid).toEqual([]);
    const i = await inv();
    expect([i.status, i.payments.length, i.payments[0].id, i.paypalLink!.closed]).toEqual(['paid', 1, paypalPaymentId(paid.payments[0].id), true]);
    const waiting = waitingPayouts(await db.journalEntries.toArray(), PAYPAL_BALANCE);
    expect(waiting.map((w) => w.amount)).toEqual([120]);
    const line = await db.bankLines.add({ date: '2026-12-22', description: 'PAYPAL TRANSFER', amount: 116.22, type: 'CREDIT', status: 'PENDING' } as any);
    expect(await recordPayout(line as number, waiting.map((w) => w.source), PAYPAL_BALANCE)).toBeCloseTo(3.78);
    expect((await db.journalEntries.toArray()).some((e) => e.memo === 'PayPal’s fee' && e.amount === 3.78)).toBe(true);
  });
  it('paid twice: records nothing extra, and keeps saying so', async () => {
    await withPayPalLink(await inv(), paypal); await byBank(120); state = paid;
    for (let n = 0; n < 2; n++) expect((await checkPayPalLinks(paypal)).look[0]).toMatch(/only £0.00 was owed/);
    expect((await inv()).payments).toHaveLength(1);
  });
  it('settled another way: switched off. Cancelled in PayPal: put away without asking again', async () => {
    await withPayPalLink(await inv(), paypal); await byBank(120); await checkPayPalLinks(paypal);
    expect(asked.at(-1)).toHaveProperty('close'); expect((await inv()).paypalLink!.closed).toBe(true);
    await db.invoices.put({ ...made(), paypalLink: { id: PP, url: PAGE, amount: 120, turn: 0 } }); state = { gone: true }; asked = [];
    await checkPayPalLinks(paypal);
    expect(asked).toHaveLength(1); expect((await inv()).paypalLink!.closed).toBe(true);
  });
  it('still going through: left open, and no second link is made meanwhile', async () => {
    await withPayPalLink(await inv(), paypal); state = { pending: true };
    expect(await checkPayPalLinks(paypal)).toEqual({ paid: [], look: [], changed: [] });
    expect((await inv()).paypalLink!.closed).toBeUndefined();
    await byBank(20);
    await expect(withPayPalLink(await inv(), paypal)).rejects.toThrow(/just been paid/);
  });
  it('one link PayPal won’t switch off doesn’t stop a payment for another invoice being recorded', async () => {
    const other = { ...made(), id: `${INV}z`, number: 'INV-9999', paypalLink: { id: `${PP}z`, url: PAGE, amount: 120, turn: 0 } };
    await db.invoices.put({ ...made(), paypalLink: { id: PP, url: PAGE, amount: 120, turn: 0 } }); await byBank(120); await db.invoices.put(other);
    const stuck: Ask = async (b: any) => b.close ? { ok: false, status: 502, data: { error: 'PayPal said no' } } : { ok: true, status: 200, data: { links: b.check.map((id: string) => ({ id, payments: id === other.paypalLink.id ? paid.payments : [] })) } };
    const r = await checkPayPalLinks(stuck);
    expect(r.paid).toEqual([{ number: 'INV-9999', amount: 120 }]);
    expect(r.look.join()).toMatch(/couldn’t be switched off/);
    expect((await inv()).paypalLink!.closed).toBeUndefined();
  });
  it('asks about many invoices in one go', async () => {
    await db.invoices.bulkPut(Array.from({ length: 25 }, (_, n) => ({ ...made(), id: `${INV}${n}`, number: `INV-1${n}`, paypalLink: { id: `${PP}${n}`, url: PAGE, amount: 120, turn: 0 } })));
    await checkPayPalLinks(paypal);
    expect(asked.map((a) => a.check.length)).toEqual([20, 5]);
  });
  it('two computers’ versions: the newest link wins, closed stays closed, and nobody’s asked to choose', () => {
    const one = made(); // the same invoice in each, down to when it was made
    const v = (paypalLink: any) => ({ deleted: false, data: { ...one, paypalLink } }) as any;
    const a = v({ id: 'a', url: 'u', amount: 1, turn: 0 }), b = v({ id: 'b', url: 'u', amount: 1, turn: 1 }), c = v({ id: 'b', url: 'u', amount: 1, turn: 1, closed: true });
    for (const all of [[a, b, c], [c, b, a]]) expect((withAllPayments(all[0], all) as any).paypalLink).toMatchObject({ id: 'b', closed: true });
    const pay = (id: string) => ({ id, date: '2026-12-20', amount: 10, amountGBP: 10, method: 'Cash' });
    expect(autoMerge([{ ...a, data: { ...a.data, payments: [pay('x')] } }, { ...b, data: { ...b.data, payments: [] } }])).not.toBeNull();
  });
});
