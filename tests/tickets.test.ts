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
import { handleHappeningRequest, HappeningEnv } from '../packages/storage/src/happeningRelay';
import { cleanHappening, Happening, mailFor, money, paidWords, refundDue, refundWords, ticketVat, toPublic } from '../packages/storage/src/happenings';
import { ObjectStorage, RelayStore } from '../packages/storage/src/relayStore';
import { SOURCE } from '../packages/storage/src/postings';
import { ACCOUNTS } from '../packages/storage/src/vat';

const mail = vi.hoisted(() => ({ sent: [] as any[] }));
vi.mock('../packages/storage/src/mailer', async (real) => ({ ...(await real<any>()), sendMail: async (m: any) => { mail.sent.push(m); return { provider: 'google' }; } }));
import { addGuest, cancelHappening, checkPayments, deleteHappening, givePlace, newHappening, publishHappening, removeGuest, saveHappening, syncGuests, tidyGuests, writeToGuests } from '../packages/storage/src/happeningStore';
import { bookTickets, setRefunded, ticketMoney } from '../packages/storage/src/ticketStore';

const sqlite = (() => { try { return createRequire(import.meta.url)('node:sqlite'); } catch { return null; } })();
const KEY = newStorageKey(), WH = 'whsec_test', store = new Map<string, string>(), MIN = 60_000, DAY = 86_400_000;
let env: HappeningEnv, dbs: any, who = 0, seq = 0, made: any[] = [], closed: string[] = [], stripeDown = false, paidOn: Record<string, any[]> = {}, old = false;
const now = () => Date.now(), pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const call = async (path: string, init: RequestInit = {}) => (await handleHappeningRequest(new Request(path.startsWith('http') ? path : `https://relay.test${path}`, init), env, now()))!;
const via = (async (u: string, i: any) => (old && u.endsWith('/stripe') ? new Response('{"error":"Not found."}', { status: 404 }) : call(u, i))) as unknown as typeof fetch;
const text = async (r: Response) => (await r.text()).replace(/<style>[^]*<\/style>/, '');
/** Stands in for Stripe: makes pages, closes them, says what's been paid. */
const stripe = async (b: any) => {
  if (stripeDown) return { ok: false, status: 401, data: { error: 'Connect your Stripe account first, under Finance.' } };
  if (b.close) { closed.push(b.close); return { ok: true, status: 200, data: { closed: true } }; }
  if (b.check) return { ok: true, status: 200, data: { payments: paidOn[b.check] ?? [] } };
  made.push(b); const id = `plink_${String(made.length).padStart(10, '0')}`; return { ok: true, status: 200, data: { id, url: `https://buy.stripe.com/${id}` } };
};
const make = async (x: Partial<Happening> = {}) => { const h = await saveHappening({ ...(await newHappening()), title: 'Gin tasting', where: 'The Barn, Leeds', day: '2027-06-12', from: '19:00', to: '21:00', places: 5, most: 4, business: 'Oak & Co', price: 1050, leisure: true, ...x }); return publishHappening(h.id, via, stripe); };
const book = async (id: string, n = 1) => { const t = (await (await call(`/e/${id}`)).text()).match(/name="token" value="([^"]*)"/)?.[1] ?? ''; pass(3000); who++; return call(`/e/${id}`, { method: 'POST', headers: { 'cf-connecting-ip': `192.0.2.${who}` }, body: new URLSearchParams({ q_name: `Pat ${who}`, q_email: `p${who}@example.com`, q_many: `${n} (${money(n * 1050)})`, token: t }) }); };
const mineOf = (r: Response) => r.headers.get('location')!.split('?')[0].replace('https://relay.test', ''), gidOf = (path: string) => path.split('/')[3].split('.')[0];
const session = () => `cs_live_${String(++seq).padStart(12, '0')}`;
const event = (id: string, gid: string, amount: number, x: any = {}, type = 'checkout.session.completed') => JSON.stringify({ type, created: Math.floor(now() / 1000), data: { object: { id: session(), payment_intent: `pi_${String(seq).padStart(12, '0')}`, payment_status: 'paid', currency: 'gbp', amount_total: amount, client_reference_id: gid, metadata: { event: id }, ...x } } });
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
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the rules', () => {
  const e = { start: 100 * DAY, cancelled: false, refunds: { days: null as number | null, cooling: false } };
  it('says when somebody gets their money back', () => {
    const due = (x: object, paid: number, at: number, start = e.start) => refundDue({ ...e, ...x }, paid, start, at);
    expect(due({}, 0, DAY)).toBe(false); expect(due({ cancelled: true }, 0, 101 * DAY)).toBe(true);
    expect(due({}, 0, DAY, 99 * DAY)).toBe(true); // it moved
    const cool = { refunds: { days: null, cooling: true } };
    expect(due(cool, 0, 15 * DAY - 1)).toBe(true); expect(due(cool, 0, 15 * DAY)).toBe(false); expect(due(cool, 95 * DAY, 100 * DAY)).toBe(false);
    const week = { refunds: { days: 7, cooling: false } };
    expect(due(week, 0, 93 * DAY)).toBe(true); expect(due(week, 0, 93 * DAY + 1)).toBe(false); expect(due({ refunds: { days: 0, cooling: false } }, 0, 100 * DAY - 1)).toBe(true);
  });
  it('tells them the same thing it does', () => {
    const w = (days: number | null, cooling: boolean) => refundWords({ price: 100, refunds: { days, cooling } });
    expect(w(null, false)).toMatch(/can’t change your mind/); expect(w(7, false)).toMatch(/up to 7 days before/); expect(w(1, false)).toMatch(/1 day before/); expect(w(0, true)).toMatch(/within 14 days of paying, or up to when it starts/); expect(w(null, true)).not.toMatch(/ or up/);
    for (const x of [w(null, false), w(7, true)]) expect(x).toMatch(/If we cancel it, or change the day or time, you can have all your money back/);
    expect(refundWords({ price: 0, refunds: { days: 1, cooling: true } })).toBe('');
  });
  it('won’t sell without a price in range, an address, an email and pages to pay on', async () => {
    const p = toPublic({ ...(await newHappening()), title: 'T', where: 'W', business: 'B', day: '2027-06-12', from: '10:00', to: '11:00', most: 2, price: 1000, links: { 1: { id: 'a', url: 'https://buy.stripe.com/a' }, 2: { id: 'b', url: 'https://buy.stripe.com/b' } } });
    const bad = (x: object, live = true) => cleanHappening({ ...p, ...x }, now(), live).problems.join(' ');
    expect(bad({})).toBe('');
    for (const price of [99, 100_001, 10.5, '1000', -5, NaN]) expect(bad({ price }), String(price)).toMatch(/from £1 to £1,000/);
    expect(bad({ seller: { address: '', email: 'a@b.c' } })).toMatch(/address and email/); expect(bad({ seller: { address: 'x', email: '' } })).toMatch(/address and email/);
    expect(bad({ pay: { 1: 'https://buy.stripe.com/a' } })).toMatch(/payment pages/); expect(bad({ pay: { 1: 'https://x.com/a"><script>', 2: 'https://x.com/b' } })).toMatch(/payment pages/); expect(bad({ pay: {} }, false)).toBe('');
    expect(bad({ refunds: { days: 400 } })).toMatch(/up to 365/); expect(bad({ price: 0, pay: {}, seller: null })).toBe('');
  });
  it('works out the VAT inside, to the penny, at every price', () => { for (let p = 100; p < 3000; p++) { const { net, vat, gross } = ticketVat(p, 'standard'); expect(Math.round(net * 100) + Math.round(vat * 100)).toBe(p); expect(gross * 100).toBeCloseTo(p); } expect(ticketVat(1200, 'standard').vat).toBe(2); expect(ticketVat(1200, 'exempt').vat).toBe(0); });
  it('shows whole pounds and pence properly', () => { expect([money(1000), money(1050), money(123456)]).toEqual(['£10', '£10.50', '£1,234.56']); });
});

describe('Stripe’s pages', () => {
  const ID = '019b0000-1111-7222-8333-444455556666', ok = { event: ID, title: 'Gin [tasting]', price: 1050, n: 2, turn: 0, terms: 'It’s for a set date, so <b>no</b> refunds.', back: `https://relay.test/e/${ID}/paid` };
  let calls: { url: string; idem: string | null; body: URLSearchParams }[] = [], answer: { status: number; body: any };
  const post = (body: unknown, signedIn = true) => route(new NextRequest('https://biscuit.example/api/stripe/tickets', { method: 'POST', body: JSON.stringify(body), headers: signedIn ? { cookie: `${STRIPE_COOKIE}=${sealToken('stripe', JSON.stringify({ secretKey: 'rk_live_A1b2C3d4E5f6G7h8', publishableKey: 'pk_live_A1b2C3d4E5f6G7h8', moto: false }))}` } : {} }));
  beforeEach(() => { process.env.GOOGLE_CLIENT_SECRET = 'server-only'; calls = []; answer = { status: 200, body: { id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' } }; vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, idem: new Headers(init.headers).get('idempotency-key'), body: new URLSearchParams(String(init.body ?? '')) }); return new Response(JSON.stringify(answer.body), { status: answer.status }); }); });
  afterEach(() => { delete process.env.GOOGLE_CLIENT_SECRET; });
  it('charge the price for each place, show the terms, and come back to the booking', async () => {
    expect(await (await post(ok)).json()).toEqual({ id: 'plink_1234567890', url: 'https://buy.stripe.com/abc' });
    const b = calls[0].body;
    expect([b.get('line_items[0][price_data][unit_amount]'), b.get('line_items[0][quantity]'), b.get('payment_method_types[0]'), b.get('managed_payments[enabled]'), b.get('metadata[event]')]).toEqual(['1050', '2', 'card', 'false', ID]);
    expect(b.get('after_completion[redirect][url]')).toBe(`https://relay.test/e/${ID}/paid?s={CHECKOUT_SESSION_ID}`); expect(b.get('custom_text[submit][message]')).toBe('It’s for a set date, so bno/b refunds.');
    await post(ok); expect(calls[1].idem).toBe(calls[0].idem); await post({ ...ok, turn: 1 }); await post({ ...ok, price: 1100 }); expect(new Set(calls.map((c) => c.idem)).size).toBe(3);
  });
  it('are refused for anything that isn’t right, without asking Stripe', async () => {
    expect((await post(ok, false)).status).toBe(401);
    for (const x of [{ event: '../x' }, { title: '' }, { terms: 'short' }, { price: 99 }, { price: 10.5 }, { n: 0 }, { n: 11 }, { turn: -1 }, { back: `http://relay.test/e/${ID}/paid` }, { back: 'https://evil.example/' }, { back: `https://u:p@relay.test/e/${ID}/paid` }, { back: `https://relay.test/e/${ID}/paid?x=1` }, { back: 7 }]) expect((await post({ ...ok, ...x })).status, JSON.stringify(x)).toBe(400);
    for (const x of [null, { check: 'plink_x/../..' }, { check: 'plink_1234567890', after: 'x' }, { close: 'pi_1234567890' }]) expect((await post(x)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('are checked for finished payments in pounds, however many', async () => {
    const s = { id: 'cs_live_1234567890', payment_status: 'paid', currency: 'gbp', amount_total: 2100, created: 1798286400, client_reference_id: '0abcdefghijkl-019b0000-1111-7222-8333-444455556666', payment_intent: 'pi_1234567890' };
    answer = { status: 200, body: { has_more: true, data: [s, { ...s, payment_status: 'unpaid' }, { ...s, currency: 'eur' }, { ...s, id: 'cs_live_0987654321', client_reference_id: '<x>', payment_intent: null }] } };
    expect(await (await post({ check: 'plink_1234567890' })).json()).toEqual({ after: 'cs_live_0987654321', payments: [{ id: s.id, amount: 2100, at: new Date(1798286400000).toISOString(), guest: s.client_reference_id, pi: s.payment_intent }, { id: 'cs_live_0987654321', amount: 2100, at: new Date(1798286400000).toISOString(), guest: '' }] });
    answer = { status: 403, body: { error: { message: 'no' } } }; expect((await (await post({ check: 'plink_1234567890' })).json()).error).toMatch(/Payment Links: Write/);
  });
});

describe.skipIf(!sqlite)('selling places', () => {
  it('shows the whole price, the seller and the terms before anyone pays', async () => {
    const h = await make(), page = await text(await call(`/e/${h.id}`));
    for (const x of ['£10.50 a place.', '2 (£21)', '3 (£31.50)', 'Sold by Oak &amp; Co, 1 High Street, Leeds. hello@oak.example, 0113 496 0000', 'you can’t change your mind', 'Next: check it and pay']) expect(page, x).toContain(x);
    expect(page).not.toContain('free'); expect(page).not.toContain('VAT'); expect(made.map((m) => m.n)).toEqual([1, 2, 3, 4]); expect(made[0].back).toBe(`https://relay.test/e/${h.id}/paid`);
    const mine = mineOf(await book(h.id, 2)), own = await text(await call(mine));
    for (const x of ['2 places: £21 in total.', 'Kept for you until 10:30 today', 'Pay £21 by card', `https://buy.stripe.com/plink_0000000002?client_reference_id=${gidOf(mine)}"`, 'Sold by Oak', 'you can’t change your mind']) expect(own, x).toContain(x);
    expect(own).not.toContain('calendar'); expect(await left(h.id)).toBe('3');
  });
  it('gives the place when Stripe says so, once, and sends them back to it', async () => {
    const h = await make(), mine = mineOf(await book(h.id, 2)), gid = gidOf(mine), body = event(h.id, gid, 2100), s = JSON.parse(body).data.object.id;
    expect(await text(await call(`/e/${h.id}/paid?s=${s}`))).toContain('Look again');
    expect((await (await tell(body)).json()).settled).toBe('in'); expect((await (await tell(body)).json()).settled).toBe('had');
    const r = await call(`/e/${h.id}/paid?s=${s}`); expect(r.status).toBe(303); expect(r.headers.get('location')).toBe(`https://relay.test${mine}?new=1`);
    const own = await text(await call(`${mine}?new=1`)); expect(own).toContain('You’re booked in'); expect(own).toContain('You’ve paid £21'); expect(own).toContain('Add it to your calendar'); expect(own).toContain('Cancel without a refund');
    expect(await guests(h.id)).toMatchObject([{ state: 'in', n: 2, pay: { due: 2100, amount: 2100, id: s } }]); expect((await guests(h.id))[0].pay!.until).toBeUndefined();
    pass(40 * MIN); expect(await left(h.id)).toBe('3');
  });
  it('believes only Stripe', async () => {
    const h = await make(), gid = gidOf(mineOf(await book(h.id))), body = event(h.id, gid, 1050);
    expect((await tell(body, 'whsec_wrong')).status).toBe(401); expect((await call('/stripe', { method: 'POST', body })).status).toBe(401);
    const sig = await signPayload(WH, body, Math.floor(now() / 1000)); pass(10 * MIN); expect((await call('/stripe', { method: 'POST', headers: { 'stripe-signature': sig }, body })).status).toBe(401);
    expect((await call('/stripe', { method: 'POST', headers: { 'stripe-signature': await signPayload(WH, body, Math.floor(now() / 1000)) }, body: body.replace('1050', '1051') })).status).toBe(401);
    expect((await call('/stripe')).status).toBe(405); expect((await call('/stripe', { method: 'POST', body: 'x'.repeat(300_000) })).status).toBe(413);
    for (const [x, type] of [[{ payment_status: 'unpaid' }], [{ currency: 'eur' }], [{ metadata: {} }], [{ metadata: { event: '../x' } }], [{ id: 'x' }], [{}, 'charge.succeeded']] as any) expect((await (await tell(event(h.id, gid, 1050, x, type))).json()).ignored, JSON.stringify(x)).toBe(true);
    expect((await guests(h.id))[0].state).toBe('pay'); const { STRIPE_WEBHOOK_SECRET: _, ...none } = env; env = none as HappeningEnv; expect((await tell(body)).status).toBe(503);
  });
  it('lets a place go after half an hour, and still takes late money if there’s room', async () => {
    const h = await make({ places: 2, most: 2 }), a = mineOf(await book(h.id, 2)); expect(await left(h.id)).toBe('full');
    pass(30 * MIN); expect(await left(h.id)).toBe('2'); expect(await text(await call(a))).toContain('Your place has gone back'); expect(await guests(h.id)).toEqual([]);
    expect(await pay(h.id, gidOf(a), 2100)).toBe('in'); expect(await left(h.id)).toBe('full'); expect(await guests(h.id)).toMatchObject([{ state: 'in' }]);
  });
  it('asks for a refund when the money’s late and it’s full', async () => {
    const h = await make({ places: 2, most: 2 }), a = mineOf(await book(h.id, 2)); pass(31 * MIN); const b = mineOf(await book(h.id, 2)); expect(await pay(h.id, gidOf(b), 2100)).toBe('in');
    expect(await pay(h.id, gidOf(a), 2100)).toBe('over'); expect(await text(await call(a))).toContain('will refund you'); const g = await guests(h.id);
    expect(g.map((x) => x.state).sort()).toEqual(['in', 'over']); expect((await ticketMoney(h, g)).owed).toMatchObject([{ name: 'Pat 1' }]); expect((await ticketMoney(h, g)).sales).toHaveLength(1);
  });
  it('never sells more than there are, with everyone paying at once', async () => {
    const h = await make({ places: 3, most: 1 }), all = [...Array(12)].map(() => 0), first = []; for (const _ of all) { const r = await book(h.id); if (r.status === 303) first.push(mineOf(r)); }
    const rows = () => dbs.prepare("SELECT value FROM items WHERE key LIKE 'hg:%'").all().map((r: any) => JSON.parse(r.value)); expect(rows().filter((g: any) => g.s === 'pay')).toHaveLength(3);
    pass(31 * MIN); const later = []; for (const _ of [1, 2, 3]) later.push(mineOf(await book(h.id).then(async (r) => r)));
    await Promise.all([...first, ...later].map((m) => pay(h.id, gidOf(m), 1050))); expect(rows().filter((g: any) => g.s === 'in')).toHaveLength(3);
    expect(rows().filter((g: any) => g.paid && g.s !== 'in').every((g: any) => g.refund)).toBe(true);
  });
  it('keeps money it can’t place, so it can go back', async () => {
    const h = await make(), a = gidOf(mineOf(await book(h.id)));
    expect(await pay(h.id, a, 1000)).toBe('loose'); expect(await pay(h.id, 'nobody', 1050)).toBe('loose'); expect(await pay(h.id, a, 1050)).toBe('in'); expect(await pay(h.id, a, 1050)).toBe('loose');
    const g = await guests(h.id), m = await ticketMoney(h, g); expect(g).toHaveLength(4); expect(m.owed.map((x) => [x.name, x.pay!.amount]).sort()).toEqual([['Pat 1', 1000], ['Pat 1', 1050], ['Someone with no booking', 1050]]); expect(m.sales).toHaveLength(1);
    await syncGuests(h.id, via); expect(await db.guests.count()).toBe(4); expect(await left(h.id)).toBe('4');
  });
  it('refunds by the rules when they cancel, and always when they’re taken off', async () => {
    const h = await make({ refundDays: 7 }), [a, b, c, d] = [mineOf(await book(h.id)), mineOf(await book(h.id)), mineOf(await book(h.id)), mineOf(await book(h.id))]; for (const m of [a, b, c]) await pay(h.id, gidOf(m), 1050);
    expect(await text(await call(a))).toContain('you’ll get your £10.50 back'); expect(await text(await call(a, { method: 'POST' }))).toContain('will refund your £10.50'); expect((await call(a, { method: 'POST' })).status).toBe(303);
    expect(await text(await call(d, { method: 'POST' }))).not.toContain('refund'); expect((await call(d)).status).toBe(404);
    pass(5 * DAY); expect(await text(await call(b))).toContain('won’t get your money back'); expect(await text(await call(b, { method: 'POST' }))).toContain('too late for a refund'); expect(await text(await call(b))).toContain('too late');
    await syncGuests(h.id, via); await removeGuest({ id: gidOf(c), eventId: h.id }, via); const g = await guests(h.id), m = await ticketMoney(h, g);
    expect(m.owed.map((x) => x.name).sort()).toEqual(['Pat 1', 'Pat 3']); expect(m.sales).toHaveLength(3); expect(await left(h.id)).toBe('5');
    expect(await pay(h.id, gidOf(d), 1050)).toBe('loose'); expect((await ticketMoney(h, await guests(h.id))).owed).toHaveLength(3); // so late that who it was has gone
    const e = mineOf(await book(h.id)); await call(e, { method: 'POST' }); expect(await pay(h.id, gidOf(e), 1050)).toBe('off'); expect((await ticketMoney(h, await guests(h.id))).owed).toHaveLength(4); expect(await text(await call(e))).toContain('will refund your £10.50'); // paid after saying no
  });
  it('gives money back if the day moves, or it’s cancelled', async () => {
    const h = await make(), a = mineOf(await book(h.id)); await pay(h.id, gidOf(a), 1050); expect(await text(await call(a))).toContain('won’t get');
    await publishHappening((await saveHappening({ ...(await db.happenings.get(h.id))!, from: '18:00' })).id, via, stripe); expect(await text(await call(a))).toContain('you’ll get your £10.50 back');
    await syncGuests(h.id, via); expect(await cancelHappening(h.id, via, stripe)).toEqual({ stillOpen: false }); expect(await text(await call(a))).toContain('will refund your £10.50');
    expect((await ticketMoney((await db.happenings.get(h.id))!, await guests(h.id))).owed).toHaveLength(1); expect(new Set(closed).size).toBe(4);
  });
  it('cancels even when Stripe can’t be reached, and says its pages are still on', async () => { const h = await make(); stripeDown = true; expect(await cancelHappening(h.id, via, stripe)).toEqual({ stillOpen: true }); expect((await db.happenings.get(h.id))!.cancelled).toBe(true); stripeDown = false; await checkPayments(h.id, via, stripe); expect(closed).toHaveLength(4); expect((await db.happenings.get(h.id))!.closing).toEqual([]); });
  it('keeps the old price for anyone part way through paying', async () => {
    const h = await make(), a = mineOf(await book(h.id)), t = await call(`/e/${h.id}`).then((r) => r.text()).then((x) => x.match(/name="token" value="([^"]*)"/)![1]);
    const up = await publishHappening((await saveHappening({ ...(await db.happenings.get(h.id))!, price: 2000 })).id, via, stripe); expect(made).toHaveLength(8); expect(closed).toEqual([]); expect(up.closing).toHaveLength(4);
    expect(await text(await call(a))).toContain('Pay £10.50'); expect(await text(await call(`/e/${h.id}`))).toContain('£20 a place'); expect(await pay(h.id, gidOf(a), 1050)).toBe('in');
    pass(26 * 60 * MIN); await checkPayments(h.id, via, stripe); expect(closed).toHaveLength(4); const now_ = (await db.happenings.get(h.id))!; expect(now_.closing).toEqual([]); expect(now_.updatedAt <= now_.publishedAt!).toBe(true); void t;
  });
  it('makes no new pages when nothing that matters changes, and picks up where it stopped', async () => {
    const h = await make(); await publishHappening((await saveHappening({ ...(await db.happenings.get(h.id))!, about: 'More' })).id, via, stripe); expect(made).toHaveLength(4);
    const s = await saveHappening({ ...(await newHappening()), title: 'B', where: 'W', day: '2027-06-12', business: 'Oak', most: 3, price: 500, leisure: false }); let n = 0;
    await expect(publishHappening(s.id, via, async (b: any) => (++n === 2 ? { ok: false, status: 502, data: {} } : stripe(b)))).rejects.toThrow('Stripe'); expect((await call(`/e/${s.id}`)).status).toBe(404);
    await publishHappening(s.id, via, stripe); expect(made).toHaveLength(7); expect(await text(await call(`/e/${s.id}`))).toContain('within 14 days of paying');
  });
  it('won’t go up as free on an older relay, or where payments wouldn’t be noticed', async () => {
    old = true; await expect(make()).rejects.toThrow('older version'); old = false; env = { ...env, STRIPE_WEBHOOK_SECRET: undefined }; await expect(make()).rejects.toThrow('can’t hear from Stripe'); await expect(make({ leisure: undefined })).rejects.toThrow('leisure');
    expect(made).toHaveLength(0); expect(dbs.prepare("SELECT key FROM items WHERE key LIKE 'hp:%'").all()).toEqual([]);
    const h = await make({ price: 0 }); const put = await call(`/happenings/${h.id}`, { method: 'PUT', headers: { authorization: 'Bearer pull' }, body: JSON.stringify({ ...toPublic({ ...h, price: 500, links: Object.fromEntries([1, 2, 3, 4].map((n) => [n, { id: 'x', url: 'https://buy.stripe.com/a' }])) }) }) }); expect(put.status).toBe(409);
  });
  it('gives somebody waiting a day to pay, and lets cash be taken by hand', async () => {
    const h = await make({ places: 2, most: 2 }), a = mineOf(await book(h.id, 2)); await pay(h.id, gidOf(a), 2100); const w = mineOf(await book(h.id)); expect(await text(await call(w))).toContain('waiting list'); await syncGuests(h.id, via); await removeGuest({ id: gidOf(a), eventId: h.id }, via);
    await givePlace({ id: gidOf(w), eventId: h.id }, via); expect(await text(await call(w))).toContain('Pay £10.50'); pass(23 * 60 * MIN); expect(await left(h.id)).toBe('1'); let g = (await guests(h.id)).find((x) => x.id === gidOf(w))!; expect(g.state).toBe('pay');
    await givePlace(g, via, true); g = (await guests(h.id)).find((x) => x.id === gidOf(w))!; expect(g).toMatchObject({ state: 'in', pay: { due: 1050, other: true } }); expect((await ticketMoney(h, [g])).sales).toEqual([]);
    await addGuest(h.id, { name: 'Sam', email: '', phone: '', note: '', n: 1 }, via); g = (await guests(h.id)).find((x) => x.name === 'Sam')!; expect(g.state).toBe('pay'); await expect(addGuest(h.id, { name: 'Jo', email: '', phone: '', note: '', n: 1 }, via)).rejects.toThrow('no places');
    pass(25 * 60 * MIN); await addGuest(h.id, { name: 'Jo', email: '', phone: '', note: '', n: 1, other: true }, via); expect((await guests(h.id)).find((x) => x.name === 'Jo')!.state).toBe('in'); await expect(givePlace(g, via)).rejects.toThrow('no places');
  });
  it('finds payments the relay never heard of, by asking Stripe', async () => {
    const h = await make(), a = gidOf(mineOf(await book(h.id))), at = new Date(now()).toISOString(); paidOn = { plink_0000000001: [{ id: session(), amount: 1050, at, guest: a, pi: 'pi_1234567890' }], plink_0000000002: [{ id: session(), amount: 2100, at, guest: '' }] };
    expect(await checkPayments(h.id, via, stripe)).toBe(2); expect((await guests(h.id)).map((g) => [g.state, g.n])).toEqual(expect.arrayContaining([['in', 1], ['gone', 0]])); expect(await checkPayments(h.id, via, stripe)).toBe(0);
    expect((await call(`/happenings/${h.id}`, { method: 'POST', headers: { authorization: 'Bearer pull' }, body: '{"paid":{"id":"x"}}' })).status).toBe(400); expect((await call(`/happenings/${h.id}`, { method: 'POST', body: '{"paid":{}}' })).status).toBe(401);
  });
  it('one page Stripe can’t answer for doesn’t hide what the others took, or leave them on', async () => {
    const h = await make(), a = gidOf(mineOf(await book(h.id))), at = new Date(now()).toISOString(); paidOn = { plink_0000000002: [{ id: session(), amount: 1050, at, guest: a, pi: 'pi_1234567890' }] };
    const stuck = async (b: any) => (b.check === 'plink_0000000001' || b.close === 'plink_0000000001' ? { ok: false, status: 502, data: { error: 'Stripe said no' } } : stripe(b));
    await expect(checkPayments(h.id, via, stuck as typeof stripe)).rejects.toThrow('Stripe said no'); expect((await guests(h.id)).map((g) => [g.state, g.n])).toEqual([['in', 1]]);
    expect(await cancelHappening(h.id, via, stuck as typeof stripe)).toEqual({ stillOpen: true }); expect(new Set(closed).size).toBe(3); expect((await db.happenings.get(h.id))!.closing!.map((c) => c.id)).toEqual(['plink_0000000001']);
  });
  it('writes to them about the money, with the terms', async () => {
    const h = await make(), a = mineOf(await book(h.id, 2)); await syncGuests(h.id, via); const send = async (k: 'booked' | 'place' | 'cancelled') => { mail.sent.length = 0; const e = (await db.happenings.get(h.id))!; await writeToGuests(h.id, (await db.guests.toArray()).map((g) => g.id), mailFor(e, k).subject, mailFor(e, k).text, undefined, via); return mail.sent[0].text as string; };
    const offer = await send('place'); expect(offer).toContain('pay £21 by 10:30 today'); expect(offer).toContain(a); await pay(h.id, gidOf(a), 2100); await syncGuests(h.id, via);
    const done = await send('booked'); for (const x of ['You’ve paid £21.', 'Sold by Oak & Co, 1 High Street, Leeds.', 'If we cancel it']) expect(done).toContain(x); expect(done).not.toMatch(/\{|undefined/);
    await cancelHappening(h.id, via, stripe); expect(await send('cancelled')).toContain('refund the £21 you paid'); expect(paidWords((await db.happenings.get(h.id))!, undefined, 0)).toMatch(/don’t need/);
  });
});

describe.skipIf(!sqlite)('awkward moments', () => {
  const PULL = { authorization: 'Bearer pull' }, one = async (h: Happening) => gidOf(mineOf(await book(h.id)));
  it('paying again after cancelling, after paying cash, or after the event’s cancelled', async () => {
    const h = await make(), a = await one(h); await pay(h.id, a, 1050); await syncGuests(h.id, via); await removeGuest({ id: a, eventId: h.id }, via); expect(await pay(h.id, a, 1050)).toBe('loose');
    const b = await one(h); await givePlace({ id: b, eventId: h.id }, via, true); expect(await pay(h.id, b, 1050)).toBe('loose'); expect((await guests(h.id)).find((g) => g.id === b)).toMatchObject({ state: 'in', pay: { other: true } });
    const c = await one(h); await cancelHappening(h.id, via, stripe); expect(await pay(h.id, c, 1050)).toBe('off'); expect((await ticketMoney((await db.happenings.get(h.id))!, await guests(h.id))).owed).toHaveLength(4);
  });
  it('a price that goes up while they’re filling it in', async () => {
    const h = await make(), t = (await (await call(`/e/${h.id}`)).text()).match(/name="token" value="([^"]*)"/)![1]; pass(3000); const real = env.RELAY_KV.together.bind(env.RELAY_KV); let once = false;
    env.RELAY_KV.together = async (p, w, also) => { if (also && !once) { once = true; const k = JSON.parse(dbs.prepare('SELECT value FROM items WHERE key = ?').get(`hp:${h.id}`).value); dbs.prepare('UPDATE items SET value = ? WHERE key = ?').run(JSON.stringify({ ...k, price: 9000 }), `hp:${h.id}`); } return real(p, w, also); };
    const r = await call(`/e/${h.id}`, { method: 'POST', body: new URLSearchParams({ q_name: 'P', q_email: 'p@example.com', q_many: '1 (£10.50)', token: t }) }); expect(r.status).toBe(409); expect(await text(r)).toContain('Something has changed');
  });
  it('booking just before it starts, and going to another event’s thank-you page', async () => {
    const h = await make({ day: '2027-06-01', from: '10:10', to: '12:00' }), m = mineOf(await book(h.id)); expect(await text(await call(m))).toContain('until 10:10 today');
    const b = event(h.id, gidOf(m), 1050), s = JSON.parse(b).data.object.id; await tell(b); const k = await make(); expect((await call(`/e/${k.id}/paid?s=${s}`)).status).toBe(200); expect((await call(`/e/${h.id}/paid?s=${s}`)).status).toBe(303);
  });
  it('taking off someone who’d already cancelled too late, and giving a place to them', async () => {
    const h = await make(), m = mineOf(await book(h.id)), g = { id: gidOf(m), eventId: h.id }; await pay(h.id, g.id, 1050); await call(m, { method: 'POST' }); await removeGuest(g, via); expect((await db.guests.get(g.id))!.pay!.refund).toBeUndefined(); await expect(givePlace(g, via)).rejects.toThrow('cancelled');
  });
  it('offering more places than one person can book now', async () => {
    const h = await make({ places: 4 }), a = mineOf(await book(h.id, 4)); await pay(h.id, gidOf(a), 4200); const w = gidOf(mineOf(await book(h.id, 3))); await removeGuest({ id: gidOf(a), eventId: h.id }, via);
    await publishHappening((await saveHappening({ ...(await db.happenings.get(h.id))!, most: 2 })).id, via, stripe); await expect(givePlace({ id: w, eventId: h.id }, via)).rejects.toThrow('more than one person can book now'); expect((await db.guests.get(w))!.state).toBe('wait');
  });
  it('changing the event doesn’t keep the names of people who never paid', async () => { const h = await make(); await book(h.id); pass(DAY); await publishHappening((await saveHappening({ ...(await db.happenings.get(h.id))!, about: 'More' })).id, via, stripe); pass(3 * DAY); expect(dbs.prepare("SELECT expires FROM items WHERE key LIKE 'hg:%'").get().expires).toBeLessThan(now()); });
  it('deleting one switches its pages off and leaves no payments behind', async () => { const h = await make(); await pay(h.id, 'nobody', 1050); await guests(h.id); await setRefunded((await db.guests.toArray())[0].id, true); await deleteHappening(h.id, via, stripe); expect(closed).toHaveLength(4); expect(dbs.prepare("SELECT key FROM items WHERE key LIKE 'hl:%'").all()).toEqual([]); });
  it('old payment pages stay on for a day, a stale copy can’t lose them, and a new address is picked up', async () => {
    const h = await make(), { links: _, linksFor: __, ...stale } = (await db.happenings.get(h.id))!; await settings({ name: 'Oak', address: '9 New Road', email: 'a@b.example' }); const s = await saveHappening({ ...stale, price: 2000 } as Happening); await publishHappening(s.id, via, stripe);
    expect(await text(await call(`/e/${h.id}`))).toContain('9 New Road'); await checkPayments(h.id, via, stripe); expect(closed).toEqual([]); expect((await db.happenings.get(h.id))!.closing).toHaveLength(4);
  });
  it('more payments than Stripe gives at once', async () => { const h = await make(), at = new Date(now()).toISOString(), p = () => ({ id: session(), amount: 1050, at, guest: '' }), first = p(), second = p(); expect(await checkPayments(h.id, via, async (b: any) => (b.check === 'plink_0000000001' ? { ok: true, status: 200, data: b.after ? { payments: b.after === first.id ? [second] : [] } : { payments: [first], after: first.id } } : stripe(b)))).toBe(2); });
  it('says VAT only where there is some', () => { const v = (vat: boolean, vatCode: any) => toPublic({ vat, vatCode, price: 100, most: 1, closeHours: 0, day: '', endDay: '', from: '', to: '' } as unknown as Happening).vat; expect([v(true, 'standard'), v(true, 'zero'), v(true, 'exempt'), v(false, 'standard')]).toEqual([true, true, false, false]); });
  it('a listing on somebody else’s say-so is refused', async () => { const h = await make(); expect((await call(`/happenings/${h.id}/stripe`)).status).toBe(401); expect(await (await call(`/happenings/${h.id}/stripe`, { headers: PULL })).json()).toEqual({ ready: true }); });
});

describe.skipIf(!sqlite)('the books', () => {
  const entries = async () => (await db.journalEntries.toArray()).map((e) => [e.debitAccount, e.creditAccount, e.amount]);
  it('get one sale for each booking, once, with the VAT inside the price', async () => {
    await settings({ name: 'Oak', address: 'x', email: 'a@b.example', vatNumber: 'GB123456782' });
    const h = await make({ price: 1200 }), page = await text(await call(`/e/${h.id}`)); expect(page).toContain('£12 a place, including VAT.');
    const t = page.match(/name="token" value="([^"]*)"/)![1]; pass(3000); const r = await call(`/e/${h.id}`, { method: 'POST', body: new URLSearchParams({ q_name: 'Pat Lee', q_email: 'p@example.com', q_many: '2 (£24)', token: t }) }), gid = gidOf(mineOf(r)); await pay(h.id, gid, 2400); await syncGuests(h.id, via);
    expect(await bookTickets(h.id)).toEqual({ sales: 1, backs: 0, total: 24 }); expect(await bookTickets(h.id)).toEqual({ sales: 0, backs: 0, total: 0 });
    expect(await entries()).toEqual([[ACCOUNTS.debtors, ACCOUNTS.sales, 20], [ACCOUNTS.debtors, ACCOUNTS.outputVat, 4], [STRIPE_BALANCE, ACCOUNTS.debtors, 24]]); expect(JSON.stringify(await db.journalEntries.toArray())).not.toContain('Pat');
    expect(waitingPayouts(await db.journalEntries.toArray())).toMatchObject([{ amount: 24, source: SOURCE.ticket((await db.guests.get(gid))!.pay!.id!) }]);
    await removeGuest({ id: gid, eventId: h.id }, via); await setRefunded(gid, true); expect(await bookTickets(h.id)).toEqual({ sales: 0, backs: 1, total: -24 }); expect(await bookTickets(h.id)).toMatchObject({ backs: 0 });
    const net = new Map<string, number>(); for (const [d, c, n] of (await entries()) as [string, string, number][]) { net.set(d, (net.get(d) ?? 0) + n); net.set(c, (net.get(c) ?? 0) - n); } expect([...net.values()].every((n) => Math.abs(n) < 0.001)).toBe(true);
  });
  it('leave out test payments, and ones refunded before they were ever put in', async () => {
    const h = await make(), [a, b] = [gidOf(mineOf(await book(h.id))), gidOf(mineOf(await book(h.id)))]; await pay(h.id, a, 1050, { id: 'cs_test_123456789012' }); await pay(h.id, b, 1050); await syncGuests(h.id, via); await removeGuest({ id: b, eventId: h.id }, via); await setRefunded(b, true);
    expect((await ticketMoney(h, await guests(h.id))).test).toBe(1); expect(await bookTickets(h.id)).toEqual({ sales: 0, backs: 0, total: 0 }); expect(await db.journalEntries.count()).toBe(0);
  });
  it('don’t get the same sale from a second computer that can’t see the first one’s books', async () => { const h = await make(), a = gidOf(mineOf(await book(h.id))); await pay(h.id, a, 1050); await syncGuests(h.id, via); await bookTickets(h.id); await db.journalEntries.clear(); await syncGuests(h.id, via); expect(await bookTickets(h.id)).toMatchObject({ sales: 0 }); });
  it('charge no VAT without a VAT number', async () => { const h = await make(), a = gidOf(mineOf(await book(h.id))); await pay(h.id, a, 1050); await syncGuests(h.id, via); await bookTickets(h.id); expect(await entries()).toEqual([[ACCOUNTS.debtors, ACCOUNTS.sales, 10.5], [STRIPE_BALANCE, ACCOUNTS.debtors, 10.5]]); });
  it('and refunds are sorted out before the list can go', async () => {
    const h = await make(), a = gidOf(mineOf(await book(h.id))); await pay(h.id, a, 1050); await syncGuests(h.id, via); await cancelHappening(h.id, via, stripe); await expect(deleteHappening(h.id, via, stripe)).rejects.toThrow('owed a refund');
    pass(200 * DAY); await tidyGuests(); expect(await db.guests.count()).toBe(1); await setRefunded(a, true); expect(await tidyGuests()).toBe(1); expect((await db.happenings.get(h.id))!.after).toEqual({ booked: 1, came: 0, sold: 0 });
    const k = await make({ day: '2028-06-01' }), b = gidOf(mineOf(await book(k.id))); await pay(k.id, b, 1050); await syncGuests(k.id, via); await cancelHappening(k.id, via, stripe); await setRefunded(b, true); await deleteHappening(k.id, via, stripe); expect(await db.guests.count()).toBe(0); expect(dbs.prepare("SELECT key FROM items WHERE key LIKE 'h_:%'").all().filter((r: any) => r.key.includes(k.id))).toEqual([]);
  });
});
