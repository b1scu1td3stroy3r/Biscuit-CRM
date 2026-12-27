import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as saved } from '../app/api/stripe/saved-card/route';
import { POST as link } from '../app/api/stripe/payment-link/route';
import { STRIPE_COOKIE } from '../lib/stripeAccount';
import { sealToken } from '../lib/tokenSeal';
import { STRIPE_BALANCE } from '../packages/storage/src/cardPayouts';
import { db } from '../packages/storage/src/db';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { issueInvoice } from '../packages/storage/src/invoiceStore';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { Ask, checkPayLinks, withPayLink } from '../packages/storage/src/payLinks';
import { makeDueInvoices, RecurringInvoice } from '../packages/storage/src/recurring';
import { autoPlan, cantCharge, cardKept, chargeCard, chargeDue, endRepeat, linkThatKeepsCard, removeCard, setAuto } from '../packages/storage/src/savedCards';

const key = (kind: string) => `${kind}_A1b2C3d4E5f6G7h8`;
const RID = '3f0c2f3e-1111-4222-8333-444455556666';
const INV = `rec-${RID}-2027-01-01`;

describe('asking Stripe to charge', () => {
  /** Just enough of Stripe: it keeps what it's charged, and repeats its answer for a key it has seen. */
  let intents: any[], keys: Map<string, { status: number; body: any }>, calls: { url: string; body: URLSearchParams; idem: string | null }[], bank: () => { status: number; body: any } | null, down: string | null;
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_SECRET = 'server-only';
    intents = []; keys = new Map(); calls = []; bank = () => null; down = null;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const path = url.replace('https://api.stripe.com/v1', ''), body = new URLSearchParams(String(init.body ?? '')), idem = new Headers(init.headers).get('idempotency-key');
      calls.push({ url: path, body, idem });
      const say = (status: number, b: any) => new Response(JSON.stringify(b), { status });
      if (init.method === 'GET') return say(200, { data: [...intents].reverse(), has_more: false });
      if (path.includes('/detach')) return down ? say(400, { error: { message: down } }) : say(200, {});
      if (idem && keys.has(idem)) { const k = keys.get(idem)!; return say(k.status, k.body); }
      const no = bank();
      const p = { id: `pi_${String(intents.length).padStart(10, '0')}`, status: no ? 'requires_payment_method' : 'succeeded', currency: 'gbp', amount_received: no ? 0 : Number(body.get('amount')), created: 1798790400, metadata: { biscuit_invoice: body.get('metadata[biscuit_invoice]') } };
      intents.push(p);
      const a = no ?? { status: 200, body: p };
      if (idem) keys.set(idem, a);
      return say(a.status, a.body);
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.GOOGLE_CLIENT_SECRET; });
  const cookie = () => `${STRIPE_COOKIE}=${sealToken('stripe', JSON.stringify({ secretKey: key('rk_live'), publishableKey: key('pk_live'), moto: false }))}`;
  const post = (body: unknown, on = true) => saved(new NextRequest('https://b.example/api/stripe/saved-card', { method: 'POST', body: JSON.stringify(body), headers: on ? { cookie: cookie() } : {} }));
  const ask = { invoice: INV, number: 'INV-0007', amount: 60, customer: 'cus_1234567890', method: 'pm_1234567890', email: 'c@example.com' };
  const charges = () => calls.filter((c) => c.url === '/payment_intents');

  it('charges once, however often and however late it’s asked', async () => {
    expect(await (await post(ask)).json()).toEqual({ id: 'pi_0000000000', amount: 60, date: '2027-01-01' });
    const b = charges()[0].body;
    expect(Object.fromEntries(['amount', 'customer', 'payment_method', 'off_session', 'confirm', 'receipt_email', 'metadata[biscuit_invoice]'].map((k) => [k, b.get(k)]))).toEqual({ amount: '6000', customer: 'cus_1234567890', payment_method: 'pm_1234567890', off_session: 'true', confirm: 'true', receipt_email: 'c@example.com', 'metadata[biscuit_invoice]': INV });
    keys.clear(); // Stripe forgets keys after a day
    expect(await (await post(ask)).json()).toMatchObject({ id: 'pi_0000000000', already: true });
    expect(charges()).toHaveLength(1);
  });
  it('two computers at the same moment carry the same key', async () => {
    const both = await Promise.all([post(ask), post(ask)]);
    expect(new Set(await Promise.all(both.map(async (r) => (await r.json()).id))).size).toBe(1);
    expect(intents).toHaveLength(1);
  });
  it('after a decline uses a new key, and stops after four', async () => {
    bank = () => ({ status: 402, body: { error: { message: 'Your card has insufficient funds.' } } });
    for (let i = 0; i < 4; i++) expect(await (await post(ask)).json()).toMatchObject({ code: 'DECLINED', error: 'Your card has insufficient funds.' });
    expect(new Set(charges().map((c) => c.idem)).size).toBe(4);
    expect((await (await post(ask)).json()).error).toMatch(/turned down 4 times/);
    expect(charges()).toHaveLength(4);
  });
  it('doesn’t charge while another payment is going through, or when it can’t tell', async () => {
    intents = [{ id: 'pi_1234567890', status: 'processing', metadata: { biscuit_invoice: INV } }];
    expect((await (await post(ask)).json()).code).toBe('UNSURE');
    vi.stubGlobal('fetch', async (u: string, i: RequestInit) => { if (i.method === 'POST') throw new Error('charged'); return new Response('{}', { status: 500 }); });
    expect((await (await post(ask)).json()).code).toBe('UNSURE');
  });
  it('says when their bank wants them there, and when the card has gone', async () => {
    bank = () => ({ status: 402, body: { error: { code: 'authentication_required', message: 'x' } } });
    expect((await (await post(ask)).json()).error).toMatch(/approve this payment/);
    bank = () => ({ status: 400, body: { error: { code: 'resource_missing', message: 'No such payment_method' } } });
    expect((await (await post(ask)).json()).code).toBe('CARD_GONE');
  });
  it('refuses nonsense without asking Stripe', async () => {
    expect((await post(ask, false)).status).toBe(401);
    for (const bad of [{ customer: 'cus_x/../y' }, { method: 'src_123' }, { invoice: 'a b' }, { number: '' }, { amount: 0.1 }, { amount: 'x' }]) expect((await post({ ...ask, ...bad })).status).toBe(400);
    expect((await post({ remove: 'pm_x/../../customers' })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('forgets a card, and one already gone counts', async () => {
    expect(await (await post({ remove: 'pm_1234567890' })).json()).toEqual({ removed: true });
    expect(calls[0].url).toBe('/payment_methods/pm_1234567890/detach');
    down = 'The payment method you provided is not attached to a customer so detachment is impossible.';
    expect((await post({ remove: 'pm_1234567890' })).status).toBe(200);
    down = 'Something else';
    expect((await post({ remove: 'pm_1234567890' })).status).toBe(502);
  });
  it('makes a link that says what they’re agreeing to, and reads the card back', async () => {
    const send = (body: object) => link(new NextRequest('https://b.example/api/stripe/payment-link', { method: 'POST', body: JSON.stringify(body), headers: { cookie: cookie() } }));
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: new URLSearchParams(String(init.body ?? '')), idem: new Headers(init.headers).get('idempotency-key') });
      const pm = { id: 'pm_1234567890', type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2030 } }, s = { id: 'cs_live_1234567890', payment_status: 'paid', currency: 'gbp', amount_total: 6000, created: 1798790400, customer: 'cus_1234567890', payment_intent: { setup_future_usage: 'off_session', payment_method: pm } };
      return new Response(JSON.stringify(init.method === 'GET' ? { data: [s, { ...s, payment_intent: { payment_method: pm } }] } : { id: 'plink_1234567890', url: 'https://buy.stripe.com/a' }));
    });
    const terms = 'By paying, you agree that Oak can keep this card and charge it £60.00 every month [x](https://evil.example).';
    await send({ invoice: INV, number: 'INV-1', amount: 60, turn: 0, terms });
    const b = calls[0].body;
    expect([b.get('customer_creation'), b.get('payment_intent_data[setup_future_usage]')]).toEqual(['always', 'off_session']);
    expect(b.get('custom_text[submit][message]')).toContain('£60.00 every month'); expect(b.get('custom_text[submit][message]')).not.toMatch(/[[\]]/);
    await send({ invoice: INV, number: 'INV-1', amount: 60, turn: 0 });
    expect(calls[1].body.has('payment_intent_data[setup_future_usage]')).toBe(false);
    expect(calls[1].idem).not.toBe(calls[0].idem);
    expect((await send({ invoice: INV, number: 'INV-1', amount: 60, terms: 'ok' })).status).toBe(400);
    const { payments } = await (await send({ check: 'plink_1234567890', card: true })).json();
    expect(payments.map((p: any) => p.card)).toEqual([{ customer: 'cus_1234567890', method: 'pm_1234567890', brand: 'visa', last4: '4242', exp: '2030-04' }, null]);
  });
});

describe('in Biscuit', () => {
  const TODAY = '2027-01-02';
  const card = { customer: 'cus_1234567890', method: 'pm_1234567890', brand: 'visa', last4: '4242', exp: '2030-04' };
  const kept = { ...card, savedAt: '', agreed: { amount: 60, terms: 'x' } };
  const rec = (p: Partial<RecurringInvoice> = {}): RecurringInvoice => ({ id: RID, contactId: 5, customerName: 'Cafe', lines: [{ description: 'Care plan', quantity: 1, unitPrice: 50, vatCode: 'standard' }], every: 1, unit: 'month', start: '2027-01-01', made: 0, status: 'active', termsDays: 14, buyer: 'business', createdAt: '', updatedAt: '', ...p });
  let charged: any[], answer: any, links: Ask, linkSays: any[], linkCalls: any[];
  const calls = () => ({ card: (async (b: any) => { charged.push(b); return answer ?? { ok: true, status: 200, data: { id: 'pi_abcdefghij', amount: b.amount, date: TODAY } }; }) as Ask, links, typed: async () => [] as { invoiceId: string }[] });
  const get = async () => (await db.recurringInvoices.get(RID))!;
  beforeEach(async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {}, length: 0, key: () => null });
    for (const t of db.tables) await t.clear();
    await db.contacts.add({ id: 5, name: 'Cafe', email: 'c@example.com' } as any);
    const s = await loadInvoiceSettings();
    await saveInvoiceSettings({ ...s, company: { ...s.company, name: 'Oak', email: 'hi@oak.example', vatNumber: 'GB123456789' } });
    charged = []; answer = null; linkSays = []; linkCalls = [];
    links = async (b: any) => { linkCalls.push(b); return { ok: true, status: 200, data: b.check ? { payments: linkSays } : b.close ? { closed: true } : { id: `plink_${linkCalls.length}234567890`, url: 'https://buy.stripe.com/x' } }; };
  });
  afterEach(() => vi.unstubAllGlobals());
  const due = async (p: Partial<RecurringInvoice> = {}) => { await db.recurringInvoices.put(rec(p)); await makeDueInvoices(TODAY); return (await db.invoices.get(INV))!; };

  it('keeps the card when they pay by the link that says so, and never charges it by itself until told', async () => {
    const inv = await issueInvoice(await due());
    const made = await linkThatKeepsCard(inv.id, links);
    expect(made.payLink!.terms).toBe('By paying, you agree that Oak can keep this card and charge it £60.00 every month for Care plan, until you or they cancel. You’ll be emailed a receipt each time. To cancel, email hi@oak.example.');
    linkSays = [{ id: 'cs_live_1234567890', amount: 60, date: TODAY, card }];
    await checkPayLinks(links);
    expect(linkCalls.at(-1)).toMatchObject({ card: true });
    expect((await db.invoices.get(INV))!.status).toBe('paid');
    expect((await get()).card).toMatchObject({ last4: '4242', agreed: { amount: 60 } });
    expect((await get()).card!.auto).toBeUndefined();
    expect(await chargeDue('2027-02-01', calls())).toBe(0);
  });
  it('an ordinary card link never keeps a card, and one that does replaces it', async () => {
    const inv = await issueInvoice(await due());
    const plain = await withPayLink(inv, links);
    expect(linkCalls[0].terms).toBeUndefined();
    const keeps = await linkThatKeepsCard(inv.id, links);
    expect(linkCalls.some((c) => c.close === plain.payLink!.id)).toBe(true);
    expect(keeps.payLink!.id).not.toBe(plain.payLink!.id);
    linkSays = [{ id: 'cs_1', amount: 60, date: TODAY }]; // paid without a card coming back
    await checkPayLinks(links);
    expect((await get()).card).toBeUndefined();
  });
  it('is for businesses only', async () => {
    const inv = await issueInvoice(await due({ buyer: 'consumer', card: kept }));
    await expect(linkThatKeepsCard(inv.id, links)).rejects.toThrow(/businesses, and for people who’ve subscribed/);
    await expect(chargeCard(INV, TODAY, calls())).rejects.toThrow(/businesses, and for people who’ve subscribed/);
    await db.recurringInvoices.update(RID, { buyer: undefined });
    await expect(chargeCard(INV, TODAY, calls())).rejects.toThrow(/businesses, and for people who’ve subscribed/);
    expect(charged).toEqual([]);
  });
  it('charges what’s owed, records it once and puts it with Stripe’s money', async () => {
    await due({ card: kept });
    const paid = await chargeCard(INV, TODAY, calls());
    expect(paid).toMatchObject({ status: 'paid' });
    expect(charged[0]).toMatchObject({ invoice: INV, number: paid.number, amount: 60, customer: card.customer, method: card.method });
    expect((await db.journalEntries.toArray()).some((e) => e.debitAccount === STRIPE_BALANCE && Number(e.amount) === 60)).toBe(true);
    await expect(chargeCard(INV, TODAY, calls())).rejects.toThrow(/nothing to pay/);
    expect(charged).toHaveLength(1);
  });
  it('won’t charge more than they agreed to, an expired card, or a repeat that isn’t running', async () => {
    const inv = await due({ card: kept });
    const more = { ...inv, lines: [{ ...inv.lines[0], unitPrice: 50.01 }] };
    expect(invoiceTotals(more).gross).toBeGreaterThan(60);
    expect(cantCharge(await get(), more, TODAY)).toMatch(/agreed to £60.00/);
    expect(cantCharge(await get(), { ...inv, lines: [{ ...inv.lines[0], unitPrice: 10 }] }, TODAY)).toBeNull();
    expect(cantCharge(await get(), inv, '2030-04-30')).toBeNull();
    expect(cantCharge(await get(), inv, '2030-05-01')).toMatch(/expired/);
    expect(cantCharge(rec({ card: kept, status: 'paused' }), inv, TODAY)).toMatch(/isn’t running/);
    expect(cantCharge(rec({ id: 'other', card: kept }), inv, TODAY)).toMatch(/no card/);
  });
  it('doesn’t charge if they’ve just paid another way', async () => {
    const inv = await issueInvoice(await due({ card: kept }));
    await withPayLink(inv, links);
    linkSays = [{ id: 'cs_9', amount: 60, date: TODAY }];
    await expect(chargeCard(INV, TODAY, calls())).rejects.toThrow(/just paid this by link/);
    linkSays = [];
    await expect(chargeCard(INV, TODAY, { ...calls(), typed: async () => [{ invoiceId: INV }] })).rejects.toThrow(/waiting to be recorded/);
    expect(charged).toEqual([]);
    await chargeCard(INV, TODAY, calls());
    expect((await db.invoices.get(INV))!.payLink!.closed).toBe(true);
  });
  it('by itself: charges one that’s due, and leaves a decline for a person', async () => {
    await db.recurringInvoices.put(rec({ card: kept }));
    await setAuto(RID, true);
    answer = { ok: false, status: 402, data: { code: 'DECLINED', error: 'Your card was declined.' } };
    expect(await chargeDue(TODAY, calls())).toBe(0);
    expect((await get()).cardProblem).toMatchObject({ invoiceId: INV, text: 'Your card was declined.' });
    await chargeDue(TODAY, calls()); await chargeDue('2027-01-03', calls());
    expect(charged).toHaveLength(1);
    answer = null;
    await chargeCard(INV, TODAY, calls());
    expect((await get()).cardProblem).toBeUndefined();
    expect(await chargeDue('2027-02-01', calls())).toBe(1);
    expect(charged.at(-1).invoice).toBe(`rec-${RID}-2027-02-01`);
  });
  it('by itself: tries again when Stripe couldn’t say, as nothing is known to be wrong', async () => {
    await db.recurringInvoices.put(rec({ card: { ...kept, auto: true } }));
    answer = { ok: false, status: 502, data: { code: 'UNSURE', error: 'x' } };
    await chargeDue(TODAY, calls());
    expect((await get()).cardProblem).toBeUndefined();
    answer = null;
    expect(await chargeDue(TODAY, calls())).toBe(1);
  });
  it('by itself: holds back a backlog or an old one', () => {
    const r = rec({ card: { ...kept, auto: true } });
    expect(autoPlan(r, [], '2027-01-15')).toEqual({ charge: INV, make: true });
    expect(autoPlan(r, [], '2027-01-16').hold).toMatch(/14 days/);
    expect(autoPlan(r, [], '2027-02-01').hold).toMatch(/^2 invoices/);
    expect(autoPlan({ ...r, made: 1 }, [{ id: INV, status: 'paid' }], '2027-02-01')).toEqual({ charge: `rec-${RID}-2027-02-01`, make: true });
    expect(autoPlan({ ...r, card: kept }, [], TODAY)).toEqual({});
  });
  it('removing it forgets it in Stripe first; ending does both, even if Stripe can’t be reached', async () => {
    const asked: any[] = [], good: Ask = async (b) => { asked.push(b); return { ok: true, status: 200, data: {} }; }, bad: Ask = async () => ({ ok: false, status: 502, data: { error: 'Stripe couldn’t be reached.' } });
    await db.recurringInvoices.put(rec({ card: kept }));
    await expect(removeCard(RID, bad)).rejects.toThrow();
    expect((await get()).card).toBeTruthy();
    await removeCard(RID, good);
    expect(asked).toEqual([{ remove: card.method }]); expect((await get()).card).toBeUndefined();
    await db.recurringInvoices.put(rec({ card: { ...kept, auto: true } }));
    expect(await endRepeat(RID, TODAY, bad)).toMatch(/still saved in Stripe/);
    expect((await get()).status).toBe('ended');
    expect(await chargeDue(TODAY, calls())).toBe(0);
    await cardKept((await db.invoices.get(INV)) ?? ({ id: INV, lines: [], payments: [] } as any), { ...card, method: 'pm_new4567890' }, 'x');
    expect((await get()).card!.method).toBe(card.method);
  });
});
