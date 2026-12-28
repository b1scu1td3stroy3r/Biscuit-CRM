// Tickets for a company that doesn't keep its books in pounds. The set-up is the same as in tickets.test.ts.
import 'fake-indexeddb/auto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as route } from '../app/api/stripe/tickets/route';
import { STRIPE_COOKIE } from '../lib/stripeAccount';
import { sealToken } from '../lib/tokenSeal';
import { STRIPE_BALANCE, waitingPayouts } from '../packages/storage/src/cardPayouts';
import { db } from '../packages/storage/src/db';
import { newStorageKey, signPayload } from '../packages/storage/src/edgeWorkerRelay';
import { handleFormRequest } from '../packages/storage/src/formRelay';
import { handleHappeningRequest, HappeningEnv } from '../packages/storage/src/happeningRelay';
import { cleanHappening, Happening, mailFor, money, paidWords, refundDue, refundWords, ticketVat, toPublic } from '../packages/storage/src/happenings';
import { ObjectStorage, RelayStore } from '../packages/storage/src/relayStore';
import { SOURCE } from '../packages/storage/src/postings';
import { ACCOUNTS } from '../packages/storage/src/vat';

const mail = vi.hoisted(() => ({ sent: [] as any[] }));
vi.mock('../packages/storage/src/mailer', async (real) => ({ ...(await real<any>()), sendMail: async (m: any) => { mail.sent.push(m); return { provider: 'google' }; } }));
import { addGuest, cancelHappening, checkPayments, deleteHappening, givePlace, newHappening, publishHappening, removeGuest, saveHappening, syncGuests, tidyGuests, writeToGuests } from '../packages/storage/src/happeningStore';
import { showBooksIn } from '../packages/storage/src/homeCurrency';
import { makeCode, setRates } from '../packages/storage/src/taxRates';
import { asksLeisure } from '../packages/storage/src/happenings';
import { ticketRange } from '../packages/storage/src/cardCurrencies';
import { bookTickets, setRefunded, ticketMoney } from '../packages/storage/src/ticketStore';

const sqlite = (() => { try { return createRequire(import.meta.url)('node:sqlite'); } catch { return null; } })();
const KEY = newStorageKey(), WH = 'whsec_test', store = new Map<string, string>(), MIN = 60_000, DAY = 86_400_000;
let env: HappeningEnv, dbs: any, who = 0, seq = 0, made: any[] = [], closed: string[] = [], stripeDown = false, paidOn: Record<string, any[]> = {}, old = false, says: string | undefined = 'cad', coin: any = { currency: 'cad', country: 'CA' }, was = false;
const now = () => Date.now(), pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const call = async (path: string, init: RequestInit = {}) => (await handleHappeningRequest(new Request(path.startsWith('http') ? path : `https://relay.test${path}`, init), env, now()))!;
const via = (async (u: string, i: any) => (old && u.endsWith('/stripe') ? new Response('{"error":"Not found."}', { status: 404 }) : was && u.endsWith('/visits') ? Response.json({ visits: {}, zones: true }) : u.endsWith('/visits') ? handleFormRequest(new Request(u, i), env as any) : call(u, i))) as unknown as typeof fetch;
const text = async (r: Response) => (await r.text()).replace(/<style>[^]*<\/style>/, '');
/** Stands in for Stripe: makes pages, closes them, says what's been paid. */
const stripe = async (b: any) => {
  if (stripeDown) return { ok: false, status: 401, data: { error: 'Connect your Stripe account first, under Finance.' } };
  if (b.close) { closed.push(b.close); return { ok: true, status: 200, data: { closed: true } }; }
  if (b.check) return { ok: true, status: 200, data: { payments: paidOn[b.check] ?? [] } };
  made.push(b); const id = `plink_${String(made.length).padStart(10, '0')}`; return { ok: true, status: 200, data: { id, url: `https://buy.stripe.com/${id}`, ...(says ? { currency: says } : {}) } };
};
const make = async (x: Partial<Happening> = {}) => { const h = await saveHappening({ ...(await newHappening()), title: 'Gin tasting', where: 'The Barn, Leeds', day: '2027-06-12', from: '19:00', to: '21:00', places: 5, most: 4, business: 'Oak & Co', price: 1050, ...x }); return publishHappening(h.id, via, stripe); };
const book = async (id: string, n = 1) => { const t = (await (await call(`/e/${id}`)).text()).match(/name="token" value="([^"]*)"/)?.[1] ?? ''; pass(3000); who++; return call(`/e/${id}`, { method: 'POST', headers: { 'cf-connecting-ip': `192.0.2.${who}` }, body: new URLSearchParams({ q_name: `Pat ${who}`, q_email: `p${who}@example.com`, q_many: `${n} (${money(n * 1050, coin)})`, token: t }) }); };
const mineOf = (r: Response) => r.headers.get('location')!.split('?')[0].replace('https://relay.test', ''), gidOf = (path: string) => path.split('/')[3].split('.')[0];
const session = () => `cs_live_${String(++seq).padStart(12, '0')}`;
const event = (id: string, gid: string, amount: number, x: any = {}, type = 'checkout.session.completed') => JSON.stringify({ type, created: Math.floor(now() / 1000), data: { object: { id: session(), payment_intent: `pi_${String(seq).padStart(12, '0')}`, payment_status: 'paid', currency: 'cad', amount_total: amount, client_reference_id: gid, metadata: { event: id }, ...x } } });
const tell = async (body: string, secret = WH) => call('/stripe', { method: 'POST', headers: { 'stripe-signature': await signPayload(secret, body, Math.floor(now() / 1000)) }, body });
const pay = async (id: string, gid: string, amount: number, x: any = {}) => (await (await tell(event(id, gid, amount, x))).json()).settled;
const guests = async (id: string) => { await syncGuests(id, via); return (await db.guests.where('eventId').equals(id).toArray()).sort((a, b) => a.at.localeCompare(b.at)); };
const left = async (id: string) => (await text(await call(`/e/${id}`))).match(/(\d+) places? left/)?.[1] ?? 'full';
const settings = (company: any) => db.settings.put({ key: 'biscuit_invoice_settings', value: { company }, updatedAt: '2027-01-01' } as any);

beforeEach(async () => {
  store.clear(); mail.sent.length = 0; who = 0; made = []; closed = []; stripeDown = false; paidOn = {}; old = false;
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-06-01T09:00:00Z') });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  await Promise.all(db.tables.map((t) => t.clear()));
  await settings({ name: 'Oak & Co', address: '1 High Street\nLeeds', email: 'hello@oak.example', phone: '0113 496 0000' });
  if (sqlite) { dbs = new sqlite.DatabaseSync(':memory:'); let alarm: number | null = null; const s: ObjectStorage = { sql: { exec: (q, ...v) => { const p = dbs.prepare(q), out = /^SELECT/.test(q) ? p.all(...v) : (p.run(...v), []); return { toArray: () => out }; } }, getAlarm: async () => alarm, setAlarm: async (a) => { alarm = a; } }; env = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, STRIPE_WEBHOOK_SECRET: WH, RELAY_KV: new RelayStore(s, now) }; }
});
afterEach(() => { showBooksIn('GBP', 'GB'); setRates({ list: [], usual: null }); says = 'cad'; coin = { currency: 'cad', country: 'CA' }; was = false; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('prices', () => {
  it('say whose dollars they are, and come back from a form as they went', () => {
    expect(money(1050, { currency: 'cad', country: 'CA' })).toBe('$10.50'); expect(money(1000, { currency: 'chf', country: 'XX' })).toBe('CHF 10');
    expect(money(1000, {})).toBe('£10'); // the relay, with an event from before there was a currency to say
    showBooksIn('USD', 'US'); expect(money(123456)).toBe('$1,234.56');
    expect(asksLeisure()).toBe(false); showBooksIn('EUR', 'IE'); expect(asksLeisure()).toBe(true);
  });
  it('have limits that fit the currency', async () => {
    expect([ticketRange('gbp'), ticketRange('usd'), ticketRange('sek')]).toEqual([[100, 100_000], [100, 100_000], [300, 1_000_000]]);
    const bad = (x: object) => cleanHappening({ price: 99, currency: 'cad', country: 'CA', ...x }, now()).problems.join(' ');
    expect(bad({})).toContain('from $1 to $1,000'); expect(bad({ price: 200, currency: 'sek' })).toContain('SEK'); expect(bad({ price: 1000, currency: 'jpy' })).toContain('in that currency');
    showBooksIn('USD', 'US'); expect(cleanHappening(toPublic({ ...(await newHappening()), price: NaN }), now()).problems.join(' ')).toContain('from $1');
  });
});

describe('Stripe’s pages', () => {
  const ID = '019b0000-1111-7222-8333-444455556666', ok = { event: ID, title: 'Gin', price: 1050, n: 2, turn: 0, terms: 'It’s for a set date, so no refunds.', back: `https://relay.test/e/${ID}/paid` };
  let sent: URLSearchParams[] = [], answer: any;
  const post = (body: unknown) => route(new NextRequest('https://biscuit.example/api/stripe/tickets', { method: 'POST', body: JSON.stringify(body), headers: { cookie: `${STRIPE_COOKIE}=${sealToken('stripe', JSON.stringify({ secretKey: 'rk_live_A1b2C3d4E5f6G7h8', publishableKey: 'pk_live_A1b2C3d4E5f6G7h8', moto: false }))}` } }));
  beforeEach(() => { process.env.GOOGLE_CLIENT_SECRET = 'server-only'; sent = []; answer = { id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' }; vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { sent.push(new URLSearchParams(String(init.body ?? ''))); return Response.json(answer); }); });
  afterEach(() => { delete process.env.GOOGLE_CLIENT_SECRET; });
  it('charge in the currency asked for, and only count payments in it', async () => {
    expect(await (await post({ ...ok, currency: 'cad' })).json()).toMatchObject({ currency: 'cad' }); expect(sent[0].get('line_items[0][price_data][currency]')).toBe('cad');
    expect((await post({ ...ok, currency: 'jpy' })).status).toBe(400); expect((await post({ ...ok, price: 200, currency: 'sek' })).status).toBe(400); expect((await post({ ...ok, price: 900_000, currency: 'sek' })).status).toBe(200); expect((await post({ ...ok, price: 900_000 })).status).toBe(400);
    answer = { data: ['cad', 'gbp', 'usd'].map((currency, i) => ({ id: `cs_live_123456789${i}`, payment_status: 'paid', currency, amount_total: 2100, created: 1798286400, client_reference_id: 'x' })) };
    expect((await (await post({ check: 'plink_1234567890', currency: 'cad' })).json()).payments).toHaveLength(1);
  });
});

describe.skipIf(!sqlite)('selling places in Canada', () => {
  const BC = makeCode('British Columbia', [{ name: 'GST', pct: 5, back: true }, { name: 'PST', pct: 7, back: false }]);
  beforeEach(() => { showBooksIn('CAD', 'CA'); setRates({ list: [{ code: BC }], usual: BC }); });
  it('shows dollars and never a pound, takes the money, and books it with its own tax', async () => {
    const h = await make({ price: 1120 }); coin = { currency: 'cad', country: 'CA' };
    const page = await text(await call(`/e/${h.id}`)); for (const x of ['$11.20 CAD a place, including tax', '2 ($22.40)']) expect(page, x).toContain(x);
    const t = page.match(/name="token" value="([^"]*)"/)![1]; pass(3000);
    const r = await call(`/e/${h.id}`, { method: 'POST', headers: { 'cf-connecting-ip': '192.0.2.99' }, body: new URLSearchParams({ q_name: 'Pat', q_email: 'p@example.com', q_many: '2 ($22.40)', token: t }) }), mine = mineOf(r);
    const own = await text(await call(mine)); expect(own).toContain('2 places: $22.40 CAD in total, including tax'); expect(own).toContain('Pay $22.40 by card');
    expect(await pay(h.id, gidOf(mine), 2240)).toBe('in');
    const done = await text(await call(mine)); expect(done).toContain('You’ve paid $22.40'); expect(page + own + done).not.toMatch(/£|VAT/);
    const [g] = await guests(h.id); expect(paidWords(h, g, now())).toBe('You’ve paid $22.40, including tax.');
    expect(await bookTickets(h.id)).toMatchObject({ sales: 1, total: 22.4 });
    const books = await db.journalEntries.toArray(), sum = (k: 'debitAccount' | 'creditAccount', a: string) => books.filter((e) => e[k] === a).reduce((n, e) => n + e.amount, 0);
    expect(sum('creditAccount', ACCOUNTS.sales)).toBeCloseTo(20); expect(sum('creditAccount', ACCOUNTS.outputVat)).toBeCloseTo(2.4); expect(sum('debitAccount', STRIPE_BALANCE)).toBeCloseTo(22.4);
    expect(books.filter((e) => e.creditAccount === ACCOUNTS.outputVat).map((e) => [e.vatCode, e.memo])).toEqual([[BC, 'Tax on 2 × Gin tasting']]);
  });
  it('a payment in pounds for the same number isn’t one for this event', async () => {
    const h = await make(), mine = mineOf(await book(h.id)), body = event(h.id, gidOf(mine), 1050, { currency: 'gbp' });
    expect((await (await tell(body)).json())).toEqual({ ignored: true }); expect(await text(await call(mine))).toContain('Pay $10.50');
    expect(await pay(h.id, gidOf(mine), 1050)).toBe('in');
  });
  it('never puts a price on a relay that would show it in pounds, or makes pages for it', async () => {
    was = true; await expect(make()).rejects.toThrow(/only knows pounds/); expect(made).toHaveLength(0);
  });
  it('won’t use a page that might be in pounds, and switches it off', async () => {
    says = undefined; await expect(make()).rejects.toThrow(/which currency/); expect(closed).toEqual(['plink_0000000001']);
  });
  it('doesn’t ask about leisure, or promise the UK’s 14 days', async () => {
    const h = await make({ leisure: false }); expect(toPublic(h).refunds.cooling).toBe(false); expect(await text(await call(`/e/${h.id}`))).not.toContain('14 days');
    showBooksIn('EUR', 'IE'); says = 'eur'; await expect(make()).rejects.toThrow(/leisure event/);
  });
  it('with no rates, says nothing about tax and still counts as a sale', async () => {
    setRates({ list: [], usual: null }); const h = await make(), mine = mineOf(await book(h.id)); expect(await text(await call(mine))).not.toMatch(/including/);
    await pay(h.id, gidOf(mine), 1050); await guests(h.id); await bookTickets(h.id);
    expect((await db.journalEntries.toArray()).map((e) => [e.creditAccount, e.amount, e.vatCode])).toEqual([[ACCOUNTS.sales, 10.5, 'exempt'], [ACCOUNTS.debtors, 10.5, 'outside_scope']]);
  });
  it('and goes in the books on the business’s own day', async () => {
    showBooksIn('NZD', 'NZ'); says = 'nzd'; coin = { currency: 'nzd', country: 'NZ' }; setRates({ list: [], usual: null });
    const h = await make(), mine = mineOf(await book(h.id)); vi.setSystemTime(Date.parse('2027-06-02T20:00:00Z')); // 8am on the 3rd in Auckland
    const again = mineOf(await book(h.id)); await pay(h.id, gidOf(again), 1050, { currency: 'nzd' }); await guests(h.id); await bookTickets(h.id);
    expect(new Set((await db.journalEntries.toArray()).map((e) => e.entryDate))).toEqual(new Set(['2027-06-03'])); expect(mine).toBeTruthy();
  });
});
