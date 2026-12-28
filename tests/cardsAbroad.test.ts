import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as link } from '../app/api/stripe/payment-link/route';
import { POST as typed } from '../app/api/stripe/payment-intent/route';
import { POST as saved } from '../app/api/stripe/saved-card/route';
import { STRIPE_COOKIE } from '../lib/stripeAccount';
import { sealToken } from '../lib/tokenSeal';
import { cardCurrency, leastCents } from '../packages/storage/src/cardCurrencies';
import { recordCard } from '../packages/storage/src/cardCheck';
import { likelyPayout, STRIPE_BALANCE } from '../packages/storage/src/cardPayouts';
import { db } from '../packages/storage/src/db';
import { cardIn, HOME_CURRENCIES, setHome, takesCards } from '../packages/storage/src/homeCurrency';
import { issue, newDraft } from '../packages/storage/src/invoicing';
import { askLinks, canHaveLink, checkPayLinks, withPayLink } from '../packages/storage/src/payLinks';
import { cantCharge, termsFor } from '../packages/storage/src/savedCards';

const key = (kind: string) => `${kind}_A1b2C3d4E5f6G7h8`;
const ID = '3f0c2f3e-1111-4222-8333-444455556666';
const cookie = () => `${STRIPE_COOKIE}=${sealToken('stripe', JSON.stringify({ secretKey: key('rk_live'), publishableKey: key('pk_live'), moto: false }))}`;
const req = (body: unknown) => new NextRequest('https://b.example/api/stripe/x', { method: 'POST', body: JSON.stringify(body), headers: { cookie: cookie() } });
let calls: { url: string; method?: string; idem: string | null; body: URLSearchParams }[] = [], answer: (url: string, init: RequestInit) => { status: number; body: any };

beforeEach(async () => {
  process.env.GOOGLE_CLIENT_SECRET = 'server-only';
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  calls = [];
  answer = () => ({ status: 200, body: {} });
  // The browser's own calls go to the real routes, and theirs go to a pretend Stripe.
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/stripe/payment-link') return link(req(JSON.parse(String(init.body))));
    calls.push({ url, method: init.method, idem: new Headers(init.headers).get('idempotency-key'), body: new URLSearchParams(String(init.body ?? '')) });
    const a = answer(url, init);
    return new Response(JSON.stringify(a.body), { status: a.status });
  });
  for (const t of db.tables) await t.clear();
});
afterEach(() => { setHome('GBP'); vi.unstubAllGlobals(); delete process.env.GOOGLE_CLIENT_SECRET; });

describe('which currencies', () => {
  it('is every one a company can choose but the yuan, and pounds when nothing is said', () => {
    expect(HOME_CURRENCIES.filter((c) => !cardCurrency(c))).toEqual(['CNY']);
    expect(cardCurrency(undefined)).toBe('gbp');
    for (const bad of ['jpy', '', 'toString', '__proto__', 'usd&confirm=true', {}, 5]) expect(cardCurrency(bad)).toBeNull();
    expect([leastCents('gbp'), leastCents('usd'), leastCents('sek')]).toEqual([30, 50, 300]);
  });
  it('is only mentioned to the server when it isn’t pounds', () => {
    expect(cardIn()).toEqual({});
    setHome('CAD');
    expect(cardIn()).toEqual({ currency: 'cad' });
    setHome('CNY');
    expect(takesCards()).toBe(false);
  });
});

describe('asking Stripe', () => {
  it('a link is in the currency asked for, and never the same request as one in pounds', async () => {
    answer = () => ({ status: 200, body: { id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' } });
    expect(await (await link(req({ invoice: ID, number: 'INV-1', amount: 11.32, currency: 'cad' }))).json()).toMatchObject({ currency: 'cad' });
    await link(req({ invoice: ID, number: 'INV-1', amount: 11.32 }));
    expect(calls.map((c) => c.body.get('line_items[0][price_data][currency]'))).toEqual(['cad', 'gbp']);
    expect(calls[0].body.get('line_items[0][price_data][unit_amount]')).toBe('1132');
    expect(calls[0].idem).not.toBe(calls[1].idem);
  });
  it('refuses a currency it doesn’t know and less than Stripe takes, without asking Stripe', async () => {
    const card = { invoice: ID, number: 'INV-1', customer: 'cus_1234567890', method: 'pm_1234567890', attempt: ID };
    for (const route of [link, typed, saved]) {
      expect((await route(req({ ...card, amount: 50, currency: 'jpy' }))).status).toBe(400);
      const small = await route(req({ ...card, amount: 0.4, currency: 'usd' }));
      expect(small.status).toBe(400);
      expect((await small.json()).error).toContain('USD 0.50');
    }
    expect(calls).toHaveLength(0);
  });
  it('a typed card is charged in dollars, and only payments in dollars are found again', async () => {
    answer = (_, i) => ({ status: 200, body: i.method === 'GET' ? { has_more: false, data: ['usd', 'gbp', 'cad'].map((currency, n) => ({ id: `pi_123456789${n}`, status: 'succeeded', currency, amount_received: 5000, created: 1798286400, metadata: { biscuit_invoice: ID } })) } : { id: 'pi_1', client_secret: 's', status: 'requires_payment_method' } });
    expect(await (await typed(req({ amount: 50, attempt: ID, currency: 'usd' }))).json()).toMatchObject({ currency: 'usd' });
    expect(calls[0].body.get('currency')).toBe('usd');
    expect((await (await typed(req({ check: true, currency: 'usd' }))).json()).payments).toMatchObject([{ id: 'pi_1234567890', amount: 50 }]);
  });
  it('a saved card is never charged again for an invoice already paid in another currency', async () => {
    answer = (_, i) => ({ status: 200, body: i.method === 'GET' ? { has_more: false, data: [{ id: 'pi_1234567890', status: 'succeeded', currency: 'gbp', amount_received: 6000, created: 1798286400, metadata: { biscuit_invoice: ID } }] } : {} });
    const r = await saved(req({ invoice: ID, number: 'INV-1', amount: 60, customer: 'cus_1234567890', method: 'pm_1234567890', currency: 'usd' }));
    expect(r.status).toBe(409);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
});

describe('a company that keeps its books in dollars', () => {
  const made = (currency: string) => ({ ...issue({ ...newDraft({ customerName: 'Cafe', customerEmail: 'c@example.com', lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatCode: 'exempt' }] }), currency }, [], '2026-12-01'), id: ID });
  it('gets a link, and what’s paid goes in its books in dollars', async () => {
    setHome('USD');
    await db.invoices.put(made('USD'));
    answer = (url) => ({ status: 200, body: url.includes('/checkout/sessions') ? { data: [{ id: 'cs_live_1234567890', payment_status: 'paid', currency: 'usd', amount_total: 10000, created: 1798286400 }] } : { id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' } });
    const inv = await withPayLink((await db.invoices.get(ID))!, askLinks);
    expect(inv.payLink).toMatchObject({ amount: 100 });
    expect(calls[0].body.get('line_items[0][price_data][currency]')).toBe('usd');
    expect((await checkPayLinks()).paid).toEqual([{ number: inv.number, amount: 100 }]);
    expect((await db.invoices.get(ID))!.status).toBe('paid');
    expect((await db.journalEntries.toArray()).filter((e) => e.debitAccount === STRIPE_BALANCE).map((e) => e.amount)).toEqual([100]);
  });
  it('gets none for an invoice in another currency, pounds included, or in one Stripe has no least for', () => {
    setHome('USD');
    expect(canHaveLink(made('USD'))).toBe(true);
    expect(canHaveLink(made('GBP'))).toBe(false);
    setHome('CNY');
    expect(canHaveLink(made('CNY'))).toBe(false);
    setHome('GBP');
    expect(canHaveLink(made('GBP'))).toBe(true);
    expect(canHaveLink(made('USD'))).toBe(false);
  });
  it('won’t use a link from a server that didn’t say it’s in dollars, and switches it off', async () => {
    setHome('USD');
    await db.invoices.put(made('USD'));
    const asked: any[] = [];
    await expect(withPayLink((await db.invoices.get(ID))!, async (b: any) => { asked.push(b); return { ok: true, status: 200, data: b.close ? { closed: true } : { id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' } }; })).rejects.toThrow('which currency');
    expect(asked[1]).toEqual({ close: 'plink_1234567890' });
    expect((await db.invoices.get(ID))!.payLink).toBeUndefined();
  });
  it('won’t put a dollar payment on an invoice in euros', async () => {
    setHome('USD');
    await db.invoices.put(made('EUR'));
    await expect(recordCard({ id: 'pi_1234567890', invoiceId: ID, number: 'x', customer: 'Cafe', amount: 50, date: '2026-12-02' })).rejects.toThrow('isn’t in USD');
    expect((await db.invoices.get(ID))!.payments).toEqual([]);
  });
  it('says whose dollars they are when someone agrees to be charged', () => {
    const r = { lines: [{ description: 'Cleaning' }], every: 1, unit: 'month' } as any, company = { name: 'Maple', email: 'a@example.com' };
    setHome('CAD');
    expect(termsFor(r, 60, company)).toMatch(/charge it \S*60\.00 CAD every month/);
    setHome('GBP');
    expect(termsFor(r, 60, company)).toContain('charge it £60.00 every month');
  });
  it('can charge a saved card in its own currency only', () => {
    setHome('USD');
    const r = { id: ID, status: 'active', buyer: 'business', card: { customer: 'cus_1', method: 'pm_1', brand: 'visa', last4: '4242', exp: '2030-01', agreed: { amount: 100, terms: '' } } } as any;
    const id = `rec-${ID}-2027-01-01`;
    expect(cantCharge(r, { ...made('USD'), id }, '2027-01-01')).toBeNull();
    expect(cantCharge(r, { ...made('GBP'), id }, '2027-01-01')).toContain('USD');
  });
  it('allows for a bigger fixed fee where the money is worth less', () => {
    const waiting = [{ source: 'a', date: '2026-12-01', label: '', amount: 20 }], line = { date: '2026-12-03', amount: 17.6, type: 'CREDIT', description: 'STRIPE' } as any;
    expect(likelyPayout(line, waiting)).toBeNull();
    setHome('SEK');
    expect(likelyPayout(line, waiting)).toHaveLength(1);
  });
});
