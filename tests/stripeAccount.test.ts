// Each business's own Stripe account: what is stored, what is refused, and that nobody can charge without one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DELETE, GET, PATCH, POST } from '../app/api/stripe/connection/route';
import { POST as pay } from '../app/api/stripe/payment-intent/route';
import { POST as logout } from '../app/api/auth/logout/route';
import { keyProblem, STRIPE_COOKIE } from '../lib/stripeAccount';
import { sealToken } from '../lib/tokenSeal';

// Put together here so secret scanners don't take them for real keys.
const key = (kind: string, tail = 'A1b2C3d4E5f6G7h8') => `${kind}_${tail}`;
const RK = key('rk_live'), PK = key('pk_live');
const APP = 'https://biscuit.example';
const ATTEMPT = '3f0c2f3e-1111-4222-8333-444455556666';
const req = (path: string, body?: unknown, cookie?: string) => new NextRequest(`${APP}/api/stripe/${path}`, { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}), headers: cookie ? { cookie: `${STRIPE_COOKIE}=${cookie}` } : {} });

let calls: { url: string; auth: string; version: string | null; idem: string | null; body: URLSearchParams }[] = [];
let answer: (n: number) => Response;
const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  process.env.GOOGLE_CLIENT_SECRET = 'server-only';
  calls = [];
  answer = () => reply(400, { error: { param: 'amount' } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    calls.push({ url, auth: h.get('authorization')!, version: h.get('stripe-version'), idem: h.get('idempotency-key'), body: new URLSearchParams(String(init.body ?? '')) });
    return answer(calls.length);
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.GOOGLE_CLIENT_SECRET; delete process.env.STRIPE_SECRET_KEY; });

const connect = async (extra: object = {}) => {
  const res = await POST(req('connection', { secretKey: RK, publishableKey: PK, ...extra }));
  return { res, cookie: res.cookies.get(STRIPE_COOKIE)?.value };
};

describe('connecting', () => {
  it('refuses a live key with full access, mixed-up keys and mixed modes, without asking Stripe', async () => {
    expect(keyProblem(key('sk_live'), PK)).toContain('full access');
    expect(keyProblem(PK, RK)).toContain('wrong way round');
    expect(keyProblem(key('rk_test'), PK)).toContain('same mode');
    expect(keyProblem(key('sk_org_live'), PK)).toBeTruthy();
    expect(keyProblem('rk_live_x\r\nX-Evil: 1', PK)).toBeTruthy();
    expect(keyProblem(key('sk_test'), key('pk_test'))).toBeNull();
    const { res } = await connect({ secretKey: key('sk_live') });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('checks the key with Stripe without creating a payment, then keeps it encrypted and out of sight', async () => {
    const { res, cookie } = await connect();
    expect(calls[0].auth).toBe(`Bearer ${RK}`);
    expect(calls[0].body.has('amount')).toBe(false);
    const set = res.headers.get('set-cookie')!;
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=strict/i);
    expect(set).toMatch(/Path=\/api\/stripe/i);
    const said = await res.text() + set + (await (await GET(req('connection', undefined, cookie))).text());
    expect(said).not.toContain(RK);
    expect(await (await GET(req('connection', undefined, cookie))).json()).toMatchObject({ connected: true, mode: 'live', publishableKey: PK, keyEnding: RK.slice(-4) });
  });
  it.each([[401, 'recognise'], [403, 'Payment Intents to Write'], [500, 'Try again']])('explains a %s from Stripe and saves nothing', async (status, words) => {
    answer = () => reply(status, {});
    const { res, cookie } = await connect();
    expect((await res.json()).error).toContain(words);
    expect(cookie).toBeUndefined();
  });
  it('never saves a key it cannot encrypt', async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    const { res, cookie } = await connect();
    expect(res.status).toBe(503);
    expect(cookie).toBeUndefined();
  });
  it('turns phone payments on and off without the keys, and only for an account that is connected', async () => {
    const { cookie } = await connect();
    calls = [];
    const patch = (body: unknown, c?: string) => PATCH(new NextRequest(`${APP}/api/stripe/connection`, { method: 'PATCH', body: JSON.stringify(body), headers: c ? { cookie: `${STRIPE_COOKIE}=${c}` } : {} }));
    expect((await patch({ moto: true })).status).toBe(401);
    expect((await patch({ moto: 'yes' }, cookie)).status).toBe(400);
    const on = await patch({ moto: true, secretKey: key('sk_live') }, cookie);
    expect(await on.json()).toMatchObject({ connected: true, moto: true, keyEnding: RK.slice(-4) });
    const off = await patch({ moto: false }, on.cookies.get(STRIPE_COOKIE)?.value);
    expect(await (await GET(req('connection', undefined, off.cookies.get(STRIPE_COOKIE)?.value))).json()).toMatchObject({ connected: true, moto: false, publishableKey: PK });
    expect(calls).toHaveLength(0);
  });
  it('is undone by Disconnect and by signing out, but not by leaving one provider', async () => {
    expect((await DELETE()).headers.get('set-cookie')).toMatch(/biscuit_stripe=;/);
    expect((await logout(new Request(`${APP}/api/auth/logout`, { method: 'POST' }))).headers.get('set-cookie')).toContain('biscuit_stripe=;');
    expect((await logout(new Request(`${APP}/api/auth/logout?provider=google`, { method: 'POST' }))).headers.get('set-cookie')).not.toContain('biscuit_stripe');
  });
});

describe('taking a payment', () => {
  const body = { amount: 12.34, attempt: ATTEMPT, contact: { company: 'Acme', accountNumber: 'ACC-1' } };
  it('needs a connected account, whatever else is sent or set on the server', async () => {
    process.env.STRIPE_SECRET_KEY = key('sk_live');
    const forged = JSON.stringify({ secretKey: RK, publishableKey: PK });
    const sealedForGoogle = sealToken('google', forged);
    const { cookie } = await connect();
    calls = [];
    for (const c of [undefined, forged, sealedForGoogle, cookie!.slice(0, -3) + 'AAA']) expect((await pay(req('payment-intent', body, c && encodeURIComponent(c)))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it('charges through the business that connected, once per attempt', async () => {
    const { cookie } = await connect();
    calls = [];
    answer = () => reply(200, { id: 'pi_1', client_secret: 'pi_1_secret', status: 'requires_payment_method' });
    expect(await (await pay(req('payment-intent', body, cookie))).json()).toMatchObject({ clientSecret: 'pi_1_secret' });
    await pay(req('payment-intent', body, cookie));
    expect(calls[0].auth).toBe(`Bearer ${RK}`);
    expect(calls[0].body.get('amount')).toBe('1234');
    expect(calls[0].body.has('confirm')).toBe(false);
    // Stripe refuses payment_method_types on payments from 2026-09-30, and an account's own default version can't be relied on.
    expect(calls[0].version).toBe('2026-09-30.endive');
    expect(calls[0].body.has('payment_method_types[0]')).toBe(false);
    expect(calls[0].body.get('allowed_payment_method_types[0]')).toBe('card');
    expect(calls[0].idem).toBe(calls[1].idem);
    expect(calls[0].idem).toContain(ATTEMPT);
  });
  it('marks a payment with its invoice, and nothing that is not an invoice ID', async () => {
    const { cookie } = await connect();
    calls = [];
    answer = () => reply(200, { id: 'pi_1', client_secret: 's', status: 'requires_payment_method' });
    await pay(req('payment-intent', { ...body, invoice: ATTEMPT }, cookie));
    await pay(req('payment-intent', { ...body, invoice: 'x&confirm=true' }, cookie));
    expect(calls[0].body.get('metadata[biscuit_invoice]')).toBe(ATTEMPT);
    expect(calls[1].body.has('metadata[biscuit_invoice]')).toBe(false);
    expect(calls[1].body.has('confirm')).toBe(false);
  });
  it('finds what went through, page by page, and passes on only finished payments in pounds for an invoice', async () => {
    const { cookie } = await connect();
    calls = [];
    const p = { id: 'pi_1234567890', status: 'succeeded', currency: 'gbp', amount_received: 28800, created: 1798286400, metadata: { biscuit_invoice: ATTEMPT } };
    answer = (n) => (calls.length === 1 ? reply(200, { has_more: true, data: [p, { ...p, status: 'requires_action' }, { ...p, currency: 'eur' }, { ...p, metadata: {} }, { ...p, metadata: { biscuit_invoice: '<x>' } }] }) : reply(200, { has_more: false, data: [{ ...p, id: 'pi_0987654321', amount_received: 100 }] }));
    const said = await (await pay(req('payment-intent', { check: true }, cookie))).json();
    expect(said.payments).toEqual([{ id: 'pi_1234567890', invoice: ATTEMPT, amount: 288, date: new Date(1798286400000).toISOString().slice(0, 10) }, expect.objectContaining({ id: 'pi_0987654321', amount: 1 })]);
    expect(calls[0].url).toContain('/payment_intents?limit=100&created[gte]=');
    expect(calls[1].url).toContain('starting_after=pi_1234567890');
    expect(calls.every((c) => [...c.body.keys()].length === 0)).toBe(true); // only looks: creates nothing
  });
  it('never says nothing was found when Stripe could not be asked', async () => {
    const { cookie } = await connect();
    expect((await pay(req('payment-intent', { check: true }))).status).toBe(401);
    for (const status of [403, 429, 500]) { answer = () => reply(status, {}); expect((await pay(req('payment-intent', { check: true }, cookie))).status).toBe(502); }
    answer = () => { throw new TypeError('network'); };
    expect((await pay(req('payment-intent', { check: true }, cookie))).status).toBe(502);
  });
  it.each([[0], [-5], [0.29], ['abc'], [1e9]])('refuses the amount %s', async (amount) => {
    const { cookie } = await connect();
    calls = [];
    expect((await pay(req('payment-intent', { ...body, amount }, cookie))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('flags phone payments when Stripe has allowed them, and says so when it has not', async () => {
    const { cookie } = await connect({ moto: true });
    calls = [];
    expect((await pay(req('payment-intent', body, cookie))).status).toBe(400); // no card yet
    answer = () => reply(200, { id: 'pi_1', client_secret: 's', status: 'succeeded' });
    expect(await (await pay(req('payment-intent', { ...body, paymentMethod: 'pm_1A2b3C4d5E' }, cookie))).json()).toMatchObject({ status: 'succeeded' });
    expect(Object.fromEntries(calls[0].body)).toMatchObject({ payment_method: 'pm_1A2b3C4d5E', confirm: 'true', 'payment_method_options[card][moto]': 'true', error_on_requires_action: 'true' });
    answer = () => reply(400, { error: { message: 'Received unknown parameter: payment_method_options[card][moto]' } });
    expect((await (await pay(req('payment-intent', { ...body, paymentMethod: 'pm_1A2b3C4d5E' }, cookie))).json()).error).toContain('Ask Stripe support');
  });
  it('tells the browser when it is safe to try the same payment again', async () => {
    const { cookie } = await connect();
    answer = () => { throw new TypeError('network'); };
    expect(await (await pay(req('payment-intent', body, cookie))).json()).toMatchObject({ code: 'RETRY' });
    answer = () => reply(402, { error: { message: 'Your card was declined.' } });
    expect(await (await pay(req('payment-intent', body, cookie))).json()).toMatchObject({ code: 'DECLINED', error: 'Your card was declined.' });
  });
  it.each([[409], [429]])('does not call a %s from Stripe a decline, so the form keeps the same attempt', async (status) => {
    const { cookie } = await connect({ moto: true });
    answer = () => reply(status, { error: { message: 'Try again' } });
    expect(await (await pay(req('payment-intent', { ...body, paymentMethod: 'pm_1A2b3C4d5E' }, cookie))).json()).toMatchObject({ code: 'RETRY' });
  });
  it('after a 500, says to check Stripe for a phone payment, and starts afresh when nothing can have been charged', async () => {
    const phone = await connect({ moto: true });
    const online = await connect();
    answer = () => reply(500, {});
    const said = await (await pay(req('payment-intent', { ...body, paymentMethod: 'pm_1A2b3C4d5E' }, phone.cookie))).json();
    expect(said).toMatchObject({ code: 'CHECK_STRIPE' });
    expect(said.error).toContain('may have gone through');
    expect(await (await pay(req('payment-intent', body, online.cookie))).json()).toMatchObject({ code: 'START_AGAIN' });
  });
});
