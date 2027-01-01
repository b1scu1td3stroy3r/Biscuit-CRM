import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as link } from '../app/api/stripe/payment-link/route';
import { STRIPE_COOKIE } from '../lib/stripeAccount';
import { sealToken } from '../lib/tokenSeal';
import { db } from '../packages/storage/src/db';
import { STRIPE_BALANCE } from '../packages/storage/src/cardPayouts';
import { Ask, checkPayLinks, paymentId, withPayLink } from '../packages/storage/src/payLinks';
import { invoiceEmail, issue, newDraft, recordPayment } from '../packages/storage/src/invoicing';
import { withAllPayments } from '../packages/storage/src/sync/invoiceMerge';
import { ACCOUNTS } from '../packages/storage/src/vat';

const key = (kind: string) => `${kind}_A1b2C3d4E5f6G7h8`;
const ID = '3f0c2f3e-1111-4222-8333-444455556666';
let calls: { url: string; idem: string | null; body: URLSearchParams }[] = [];
let answer: { status: number; body: object };

describe('asking Stripe', () => {
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_SECRET = 'server-only';
    calls = [];
    answer = { status: 200, body: { id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' } };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, idem: new Headers(init.headers).get('idempotency-key'), body: new URLSearchParams(String(init.body ?? '')) }); return new Response(JSON.stringify(answer.body), { status: answer.status }); });
  });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.GOOGLE_CLIENT_SECRET; });
  const cookie = () => sealToken('stripe', JSON.stringify({ secretKey: key('rk_live'), publishableKey: key('pk_live'), moto: false }));
  const post = (body: unknown, signedIn = true) => link(new NextRequest('https://biscuit.example/api/stripe/payment-link', { method: 'POST', body: JSON.stringify(body), headers: signedIn ? { cookie: `${STRIPE_COOKIE}=${cookie()}` } : {} }));

  it('makes a link for the exact amount that can be paid once', async () => {
    const res = await post({ invoice: ID, number: 'INV-0042', amount: 120.1, turn: 1 });
    expect(await res.json()).toEqual({ id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' });
    expect(calls[0].body.get('line_items[0][price_data][unit_amount]')).toBe('12010');
    expect(calls[0].body.get('restrictions[completed_sessions][limit]')).toBe('1');
    expect(calls[0].body.get('payment_method_types[0]')).toBe('card');
    expect(calls[0].body.get('managed_payments[enabled]')).toBe('false');
    expect(calls[0].idem).toBe(`biscuit-link-${ID}-12010-1`);
  });
  it('refuses without an account, odd amounts and anything that isn’t a link ID, without calling Stripe', async () => {
    expect((await post({ invoice: ID, number: 'X', amount: 5 }, false)).status).toBe(401);
    for (const bad of [{ invoice: ID, number: 'X', amount: 0.1 }, { invoice: '../x', number: 'X', amount: 5 }, { invoice: ID, number: '', amount: 5 }, { check: 'plink_x/../../balance' }, { close: 'pi_1234567890' }, null]) expect((await post(bad)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('passes on only finished payments in pounds', async () => {
    const s = { id: 'cs_live_1234567890', payment_status: 'paid', currency: 'gbp', amount_total: 12000, created: 1798286400 };
    answer = { status: 200, body: { data: [s, { ...s, payment_status: 'unpaid' }, { ...s, currency: 'eur' }, { ...s, id: '<x>' }] } };
    expect((await (await post({ check: 'plink_1234567890' })).json()).payments).toEqual([{ id: s.id, amount: 120, date: new Date(1798286400000).toISOString().slice(0, 10) }]);
  });
  it('says which permissions a key is missing', async () => {
    answer = { status: 403, body: { error: { message: 'needs rak_payment_links_write' } } };
    const e = await (await post({ invoice: ID, number: 'X', amount: 5 })).json();
    expect(e).toMatchObject({ code: 'NEEDS_PERMISSION' });
    expect(e.error).toContain('Payment Links: Write');
  });
});

describe('recording what’s been paid', () => {
  const made = () => ({ ...issue(newDraft({ customerName: 'Cafe', customerEmail: 'c@example.com', lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatCode: 'standard' }] }), [], '2026-12-01'), id: ID });
  let paid: { id: string; amount: number; date: string }[] = [], asked: any[] = [];
  const stripe: Ask = async (body: any) => { asked.push(body); return { ok: true, status: 200, data: body.check ? { payments: paid } : body.close ? { closed: true } : { id: `plink_${asked.length}234567890`, url: `https://buy.stripe.com/${asked.length}` } }; };
  beforeEach(async () => {
    const kv = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
    paid = []; asked = [];
    for (const t of db.tables) await t.clear();
    await db.invoices.put(made());
  });
  afterEach(() => vi.unstubAllGlobals());
  const inv = async () => (await db.invoices.get(ID))!;

  it('goes in the email, and is used again while the amount is right', async () => {
    const a = await withPayLink(await inv(), stripe);
    expect(invoiceEmail(a, { name: 'Me' } as any).text).toContain('Or pay by card: https://buy.stripe.com/1');
    expect((await withPayLink(await inv(), stripe)).payLink).toEqual(a.payLink);
    const part = recordPayment(await inv(), { date: '2026-12-02', amount: 20, amountGBP: 20, method: 'Cash' });
    await db.invoices.put(part);
    expect(invoiceEmail(part, { name: 'Me' } as any).text).not.toContain('card');
    const b = await withPayLink(part, stripe);
    expect(b.payLink).toMatchObject({ amount: 100, turn: 1 });
    expect(asked.map((x) => Object.keys(x)[0])).toEqual(['invoice', 'close', 'check', 'invoice']);
  });
  it('records a payment once, whoever asks and however often', async () => {
    await withPayLink(await inv(), stripe);
    paid = [{ id: 'cs_live_1', amount: 120, date: '2026-12-20' }];
    expect((await checkPayLinks(stripe)).paid).toEqual([{ number: (await inv()).number, amount: 120 }]);
    expect((await checkPayLinks(stripe)).paid).toEqual([]);
    const i = await inv();
    expect([i.status, i.payments.length, i.payments[0].id, i.payLink!.closed]).toEqual(['paid', 1, paymentId('cs_live_1'), true]);
    const waiting = (await db.journalEntries.toArray()).filter((e) => e.debitAccount === STRIPE_BALANCE).reduce((t, e) => t + e.amount, 0);
    expect(waiting).toBe(120);
  });
  it('paid twice: says so, records nothing extra, and keeps saying so', async () => {
    await withPayLink(await inv(), stripe);
    await db.invoices.put(recordPayment(await inv(), { date: '2026-12-02', amount: 120, amountGBP: 120, method: 'Bank transfer' }));
    paid = [{ id: 'cs_live_1', amount: 120, date: '2026-12-20' }];
    for (let n = 0; n < 2; n++) expect((await checkPayLinks(stripe)).look[0]).toMatch(/only £0.00 was owed/);
    expect((await inv()).payments).toHaveLength(1);
  });
  it('settled another way: the link is switched off', async () => {
    await withPayLink(await inv(), stripe);
    await db.invoices.put(recordPayment(await inv(), { date: '2026-12-02', amount: 120, amountGBP: 120, method: 'Bank transfer' }));
    await checkPayLinks(stripe);
    expect(asked.at(-1)).toHaveProperty('close');
    expect((await inv()).payLink!.closed).toBe(true);
  });
  it('one link Stripe won’t switch off doesn’t stop a payment for another invoice being recorded', async () => {
    const link = (n: number) => ({ id: `plink_${n}`, url: `https://buy.stripe.com/${n}`, amount: 120, turn: 0 });
    await db.invoices.put(recordPayment({ ...made(), payLink: link(1) } as any, { date: '2026-12-02', amount: 120, amountGBP: 120, method: 'Bank transfer' }));
    await db.invoices.put({ ...made(), id: `${ID}z`, number: 'INV-9999', payLink: link(2) } as any);
    const stuck: Ask = async (b: any) => b.close ? { ok: false, status: 502, data: { error: 'Stripe said no' } } : { ok: true, status: 200, data: { payments: b.check === 'plink_2' ? [{ id: 'cs_live_9', amount: 120, date: '2026-12-20' }] : [] } };
    const r = await checkPayLinks(stuck);
    expect(r.paid).toEqual([{ number: 'INV-9999', amount: 120 }]);
    expect(r.look.join()).toMatch(/couldn’t be switched off/);
    expect((await inv()).payLink!.closed).toBeUndefined();
  });
  it('won’t replace a link that’s just been paid', async () => {
    await withPayLink(await inv(), stripe);
    await db.invoices.put(recordPayment(await inv(), { date: '2026-12-02', amount: 20, amountGBP: 20, method: 'Cash' }));
    paid = [{ id: 'cs_live_1', amount: 120, date: '2026-12-20' }];
    await expect(withPayLink(await inv(), stripe)).rejects.toThrow(/just been paid/);
  });
  it('two computers’ versions: the newest link wins, and closed stays closed', () => {
    const v = (payLink: any) => ({ deleted: false, data: { ...made(), payLink } }) as any;
    const a = v({ id: 'a', url: 'u', amount: 1, turn: 0 }), b = v({ id: 'b', url: 'u', amount: 1, turn: 1 }), c = v({ id: 'b', url: 'u', amount: 1, turn: 1, closed: true });
    expect((withAllPayments(a, [a, b, c]) as any).payLink).toMatchObject({ id: 'b', closed: true });
    expect((withAllPayments(c, [c, b, a]) as any).payLink).toMatchObject({ id: 'b', closed: true });
  });
});
