import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as route } from '../app/api/stripe/courses/route';
import { STRIPE_COOKIE } from '../lib/stripeAccount';
import { sealToken } from '../lib/tokenSeal';
import { STRIPE_BALANCE } from '../packages/storage/src/cardPayouts';
import { cleanSale, LIVE_SALES, payPage } from '../packages/storage/src/courseSale';
import { db } from '../packages/storage/src/db';
import { signPayload } from '../packages/storage/src/edgeWorkerRelay';
import { saveInvoiceSettings, loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { BUYS_EACH, handleMembersRequest, runCommand, type MembersDesk } from '../packages/storage/src/members';
import { MEMBER_KEEP, FileStore, MemberStore, ShelfStore } from '../packages/storage/src/membersStore';
import { InboxStore, SEND_LIFE, type PortalStorage } from '../packages/storage/src/portalStore';
import { ACCOUNTS } from '../packages/storage/src/vat';
import { sqlite } from './portalObjects';

const mail = vi.hoisted(() => ({ sent: [] as any[], can: true, fail: false }));
vi.mock('../packages/storage/src/mailer', async (real) => ({ ...(await real<any>()), mailStatus: async () => ({ provider: 'google', canSend: mail.can }), sendMail: async (m: any) => { if (mail.fail) throw new Error('No mail'); mail.sent.push(m); return { provider: 'google' }; } }));
import { changesIn, connectMembers, deleteCourse, giveCourse, keepMembers, membersRun, newCourse, newLesson, type OwnCourse, publishCourse, readyCourse, saveCourse, takeDownCourse } from '../packages/storage/src/memberClient';
import { abroad, bookCourses, checkSales, closePay, confirmationFor, courseMoney, courseRefunded, markConfirmed, owed } from '../packages/storage/src/courseMoney';

const HOST = 'https://members.test', TOKEN = 'publishing-token-for-tests-0123456789', WH = 'whsec_for_tests_0123456789', NOW = Date.parse('2027-02-01T10:00:00Z'), DAY = 86_400_000;

/** Through JSON, as it is between a Worker and its storage. A file goes as it is. */
const wire = (r: unknown) => (r instanceof Uint8Array ? r : JSON.parse(JSON.stringify(r ?? null)));
describe.skipIf(!sqlite)('selling a course', () => {
  let objects: Map<string, MembersDesk & { everything: () => string; tables: () => number; alarm: number | null }>, env: any, made: any[], closed: string[], paidOn: Record<string, any[]>, stripeDown: boolean, seq = 0, ip = 0;
  const store = new Map<string, string>();
  const of = (name: string) => {
    let o = objects.get(name);
    if (!o) {
      let d = new sqlite.DatabaseSync(':memory:');
      const names = () => d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
      const storage: PortalStorage = { sql: { exec: (q, ...v) => { const out = d.prepare(q).all(...v); return { toArray: () => out }; } }, getAlarm: async () => o!.alarm, setAlarm: async (at) => { o!.alarm = at; }, deleteAll: async () => { d = new sqlite.DatabaseSync(':memory:'); o!.alarm = null; } };
      o = { member: new MemberStore(storage, Date.now), shelf: new ShelfStore(storage), files: new FileStore(storage), inbox: new InboxStore(storage, Date.now), alarm: null, tables: () => names().length, everything: () => JSON.stringify(names().map((t: any) => d.prepare(`SELECT * FROM ${t.name}`).all())) };
      objects.set(name, o);
    }
    return o;
  };
  const worker = (r: Request) => handleMembersRequest(r, env, async (name, c, bytes) => wire(await runCommand(JSON.parse(JSON.stringify(c)), of(name), bytes)));
  const via = (async (u: string, i: any) => { const { redirect: _, credentials: __, ...rest } = i; return worker(new Request(u, rest)); }) as unknown as typeof fetch;
  const all = () => [...objects.values()].map((o) => o.everything()).join();
  const stripe = async (b: any) => {
    if (stripeDown) return { ok: false, status: 401, data: { error: 'Connect your Stripe account first, under Finance.' } };
    if (b.close) { closed.push(b.close); return { ok: true, status: 200, data: { closed: true } }; }
    if (b.check) return { ok: true, status: 200, data: { payments: paidOn[b.check] ?? [] } };
    made.push(b); const n = String(made.length).padStart(10, '0'); return { ok: true, status: 200, data: { id: `plink_${n}`, url: `https://buy.stripe.com/test_${n}` } };
  };
  const forSale = async (over: Partial<OwnCourse> = {}) => publishCourse({ ...newCourse(), title: 'Tying knots', about: 'How to.', lessons: [{ ...newLesson(), title: 'Reef knot', body: 'SECRET-WORDS' }], sale: { price: 2400, days: 30, vatCode: 'standard', privacyUrl: '' }, ...over }, 'Jo', via, undefined, stripe);
  const cookieOf = (r: Response) => (r.headers.get('set-cookie') || '').split(';')[0];
  const get = async (path: string, cookie = '') => { const r = await worker(new Request(HOST + path, { headers: { cookie } })); return { status: r.status, html: await r.text(), to: r.headers.get('location') }; };
  /** Fills in the form as a browser would, and gets as far as Stripe's address. */
  async function order(id: string, who = { name: 'Lee Buyer', email: 'lee@example.com' }, cookie = '') {
    const { html } = await get(`/buy/${id}`), shown = /name="shown" value="([^"]+)"/.exec(html)![1];
    const r = await worker(new Request(`${HOST}/buy/${id}`, { method: 'POST', headers: { origin: HOST, cookie, 'cf-connecting-ip': `192.0.2.${++ip}` }, body: new URLSearchParams({ ...who, home: '1', start: '1', shown }) }));
    const mine = cookieOf(r) || cookie, to = r.headers.get('location') ?? '', page = to.startsWith('/pay/') ? await get(to, mine) : null, link = page && new URL(/href="(https:\/\/buy[^"]+)"/.exec(page.html)![1].replace(/&amp;/g, '&'));
    return { cookie: mine, status: r.status, html: page?.html ?? (await r.text()), link, id: to.slice(5), ref: link?.searchParams.get('client_reference_id') ?? '', course: id };
  }
  const event = (o: { ref: string; course: string }, over: any = {}, type = 'checkout.session.completed') => ({ type, created: Math.floor(Date.now() / 1000), data: { object: { id: `cs_test_${String(++seq).padStart(12, '0')}`, payment_status: 'paid', payment_intent: `pi_${String(seq).padStart(12, '0')}`, amount_total: 2400, currency: 'gbp', client_reference_id: o.ref, metadata: { course: o.course }, customer_details: { address: { country: 'GB' } }, ...over } } });
  const tell = async (e: object, secret = WH) => { const body = JSON.stringify(e), r = await worker(new Request(`${HOST}/stripe`, { method: 'POST', body, headers: { 'stripe-signature': await signPayload(secret, body, Math.floor(Date.now() / 1000)) } })); return { status: r.status, ...(await r.json()) }; };
  const pay = async (o: { ref: string; course: string }, over = {}) => (await tell(event(o, over))).settled;
  const askBack = async (o: { cookie: string; id: string }) => { const { html } = await get('/', o.cookie), token = new RegExp(`action="/refund/${o.id}"[^]*?value="([^"]+)"`).exec(html)?.[1] ?? ''; return worker(new Request(`${HOST}/refund/${o.id}`, { method: 'POST', headers: { origin: HOST, cookie: o.cookie }, body: new URLSearchParams({ token }) })); };
  const collect = () => keepMembers(true, via), sales = () => db.courseSales.toArray();

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    objects = new Map(); env = { PUBLISH_TOKEN: TOKEN, STRIPE_WEBHOOK_SECRET: WH }; made = []; closed = []; paidOn = {}; stripeDown = false; store.clear(); mail.sent.length = 0; mail.can = true; mail.fail = false;
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
    for (const t of db.tables) await t.clear();
    const s = await loadInvoiceSettings();
    await saveInvoiceSettings({ ...s, company: { ...s.company, name: 'Oak & Co', address: '1 High Street\nLeeds', email: 'hello@oak.example', phone: '', vatNumber: 'GB123456789' } });
    await connectMembers(HOST, TOKEN, via);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('sells one with Biscuit closed: order, pay, read', async () => {
    const c = await forSale(), page = (await get(`/buy/${c.id}`)).html;
    for (const s of ['Tying knots', 'Reef knot', '£24.00, including VAT', 'for 30 days', '1 High Street, Leeds', 'hello@oak.example', 'I’m 18 or over, and I live in the United Kingdom', 'within 14 days']) expect(page, s).toContain(s);
    expect(page).not.toContain('SECRET-WORDS');
    const o = await order(c.id), lesson = `/c/${c.id}/${c.lessons[0].id}`;
    expect([o.status, o.link!.origin, o.html.includes('Pay £24.00 by card'), o.html.includes('No real money')]).toEqual([303, 'https://buy.stripe.com', true, true]);
    // An order opens nothing, and nor does coming back from Stripe.
    expect([(await get(lesson, o.cookie)).status, (await get(`/c/${c.id}`, o.cookie)).status, (await get('/bought', o.cookie)).to, (await get(lesson, o.cookie)).status]).toEqual([404, 404, '/', 404]);
    expect((await get('/', o.cookie)).html).toContain('We haven’t heard that you’ve paid yet');
    expect(await pay(o)).toBe('in');
    expect((await get(lesson, o.cookie)).html).toContain('SECRET-WORDS');
    vi.setSystemTime(NOW + 30 * DAY - 1); expect((await get(lesson, o.cookie)).status).toBe(200);
    vi.setSystemTime(NOW + 30 * DAY); expect((await get(lesson, o.cookie)).status).toBe(404);
  });

  it('only believes Stripe, for the right course, amount and money', async () => {
    const cheap = await forSale({ title: 'Cheap', sale: { price: 100, days: null, vatCode: 'standard', privacyUrl: '' } }), dear = await forSale({ title: 'Dear' }), o = await order(dear.id), shut = async () => (await get(`/c/${dear.id}`, o.cookie)).status;
    expect((await tell(event(o), 'whsec_somebody_else_123')).status).toBe(401);
    // Stripe did take each of these, so the money's listed to go back, and it opens nothing.
    for (const over of [{ amount_total: 100 }, { amount_total: 2401 }, { currency: 'usd' }, { metadata: { course: cheap.id }, amount_total: 100 }, { metadata: { course: cheap.id } }, { client_reference_id: '' }, { client_reference_id: null }, { client_reference_id: `${o.ref.slice(0, 22)}${'A'.repeat(22)}` }, { client_reference_id: 'A'.repeat(44) }, { id: 'cs_live_abcdefgh1234' }]) expect([await pay(o, over), await shut()], JSON.stringify(over)).toEqual(['loose', 404]);
    for (const e of [event(o, { payment_status: 'unpaid' }), event(o, {}, 'checkout.session.expired'), event(o, { metadata: {} }), event(o, { id: 'x' }), event(o, { amount_total: -5 })]) expect([(await tell(e)).ignored, await shut()]).toEqual([true, 404]);
    await collect();
    expect([(await sales()).length, (await sales()).every((x) => x.why === 'loose' && owed(x)), await db.contacts.count()]).toEqual([10, true, 0]);
    expect([await pay(o), await shut()]).toEqual(['in', 200]);
    // A look at an ID nobody has leaves nothing behind.
    expect([of('A'.repeat(22)).tables(), of('A'.repeat(22)).alarm]).toEqual([0, null]);
  });

  it('counts a payment once, however often it’s told, and lists a second one to go back', async () => {
    const c = await forSale(), o = await order(c.id), e = event(o);
    expect([(await tell(e)).settled, (await tell(e)).settled, (await Promise.all([tell(e), tell(e)])).map((r) => r.settled)]).toEqual(['in', 'had', ['had', 'had']]);
    await collect(); await tell(e); await collect();
    expect([(await sales()).length, mail.sent.length, await pay(o)]).toEqual([1, 1, 'loose']);
    await collect(); expect((await sales()).filter(owed).map((x) => x.why)).toEqual(['loose']);
  });

  it('puts it in Biscuit: a customer, what they have, and one confirmation with everything in it', async () => {
    const c = await forSale(), o = await order(c.id); await pay(o); await collect();
    const [x] = await sales(), [person] = await db.contacts.toArray(), [g] = await db.courseGrants.toArray();
    expect([person.name, person.email, person.marketingConsent, person.leadSource]).toEqual(['Lee Buyer', 'lee@example.com', 'unknown', 'Course']);
    expect([x.amount, x.test, x.contactId, x.sent, abroad(x), g.sale, g.until]).toEqual([2400, true, person.id, new Date(NOW).toISOString(), false, x.id, NOW + 30 * DAY]);
    const [m] = mail.sent;
    expect(m.to).toEqual(['lee@example.com']);
    for (const s of ['Tying knots', 'for 30 days', '£24.00, including VAT', '1 February 2027', 'I want to start straight away', 'by the end of 15 February 2027', '1 High Street, Leeds', 'hello@oak.example', `${HOST}/in/`]) expect(m.text, s).toContain(s);
    // Its link works, and nothing looks out of place.
    expect((await worker(new Request(/https:\S+\/in\/\S+/.exec(m.text)![0], { method: 'POST', headers: { origin: HOST } }))).status).toBe(303);
    await collect(); expect([membersRun()!.strangers, mail.sent.length]).toEqual([[], 1]);
  });

  it('keeps a buyer’s name locked, then not at all', async () => {
    const c = await forSale(), o = await order(c.id); await pay(o);
    for (const s of ['Lee B', 'Buyer', 'lee@example.com']) expect(all(), s).not.toContain(s);
    expect(all()).toContain('"who"'); await collect();
    expect((of(o.ref.slice(0, 22)).member.sold())[0].who).toBeNull();
    // Somebody who never pays isn't kept either.
    const never = await order(c.id, { name: 'Never', email: 'never@example.com' }), n = of(never.ref.slice(0, 22));
    vi.setSystemTime(NOW + 4 * DAY); await n.member.sweep(); expect([n.tables(), n.alarm]).toEqual([0, null]);
  });
  it('keeps a sale Biscuit hasn’t collected, however long that takes', async () => {
    const c = await forSale(), o = await order(c.id); await pay(o); await pay(o);
    vi.setSystemTime(NOW + 30 * DAY + MEMBER_KEEP + SEND_LIFE); await of(o.ref.slice(0, 22)).member.sweep(); await of('inbox').inbox.sweep(); await collect();
    expect((await sales()).map((x) => x.why ?? 'sold').sort()).toEqual(['loose', 'sold']);
  });

  it('gives the 14 days from the confirmation, whatever they’ve read, and then stops', async () => {
    const c = await forSale({ sale: { price: 2400, days: null, vatCode: 'standard', privacyUrl: '' } }), o = await order(c.id); await pay(o);
    mail.can = false; await collect();
    // No confirmation yet, so the 14 days haven't begun.
    vi.setSystemTime(NOW + 20 * DAY); expect((await get('/', o.cookie)).html).toContain('I want my money back');
    const [x] = await sales(); expect(x.sent).toBeUndefined();
    const m = await confirmationFor(x.id, via); expect(m.text).toContain('by the end of 7 March 2027'); await markConfirmed(x.id, via);
    vi.setSystemTime(NOW + 35 * DAY - 1); expect((await get('/', o.cookie)).html).toContain('until 7 March 2027');
    vi.setSystemTime(NOW + 35 * DAY); expect((await get('/', o.cookie)).html).not.toContain('I want my money back');
    expect((await askBack(o)).status).toBe(403);
    expect(of(o.ref.slice(0, 22)).member.mark(o.id, 'sent')).toBe(false);
  });

  it('takes a refund from asking to closed', async () => {
    const c = await forSale(), o = await order(c.id); await pay(o); await collect();
    expect((await askBack(o)).status).toBe(200); await collect();
    const [x] = await sales();
    expect([owed(x), mail.sent[1].subject, mail.sent.length, (await get(`/c/${c.id}`, o.cookie)).status]).toEqual([true, 'You’ve asked for your money back: Tying knots', 2, 200]);
    await courseRefunded(x.id, via);
    expect([(await get(`/c/${c.id}`, o.cookie)).status, owed((await sales())[0]), await db.courseGrants.count(), (await get('/', o.cookie)).html.includes('has refunded it')]).toEqual([404, false, 0, true]);
    await collect(); expect([mail.sent.length, membersRun()!.strangers]).toEqual([2, []]);
  });
  it('gives back the time they had before, when a second go is refunded', async () => {
    const c = await forSale(), o = await order(c.id); await pay(o); await collect();
    const again = await order(c.id, undefined, o.cookie); expect(again.cookie).toBe(o.cookie); await pay(again); await collect();
    expect((await db.courseGrants.toArray())[0].until).toBe(NOW + 60 * DAY);
    await courseRefunded((await sales()).find((x) => x.orderId === again.id)!.id, via);
    expect([(await db.courseGrants.toArray())[0].until, (await get(`/c/${c.id}`, o.cookie)).status]).toEqual([NOW + 30 * DAY, 200]);
  });

  it('won’t sell somebody what they have for good, and sends it back if they pay anyway', async () => {
    const c = await forSale({ sale: { price: 2400, days: null, vatCode: 'standard', privacyUrl: '' } }), first = await order(c.id), second = await order(c.id, undefined, first.cookie);
    await pay(first); expect((await order(c.id, undefined, first.cookie)).html).toContain('You already have this');
    expect(await pay(second)).toBe('in'); await collect();
    const twice = (await sales()).find((x) => x.why === 'twice')!; expect(owed(twice)).toBe(true);
    await courseRefunded(twice.id, via); expect((await get(`/c/${c.id}`, first.cookie)).status).toBe(200);
  });

  it('gives it to a customer’s own devices too, and tells the buyer nothing about them', async () => {
    const c = await forSale(), other = await forSale({ title: 'PRIVATE-ONE', sale: undefined });
    await db.contacts.add({ id: 7, syncId: 's7', accountNumber: 'A7', name: 'Lee B', email: 'LEE@example.com', phone: '1', stage: 'Lead' } as any);
    const m = await giveCourse(7, other.id, null, 'Jo', via), mine = cookieOf(await worker(new Request(/https:\S+/.exec(m.text)![0], { method: 'POST', headers: { origin: HOST } })));
    const o = await order(c.id); await pay(o); await collect();
    expect([(await get(`/c/${c.id}`, mine)).status, (await get(`/c/${other.id}`, o.cookie)).status, (await get('/', o.cookie)).html.includes('PRIVATE-ONE')]).toEqual([200, 404, false]);
    // Typing somebody's address never changes their record.
    expect([await db.contacts.count(), (await db.contacts.get(7))!.name, (await db.contacts.get(7))!.stage]).toEqual([1, 'Lee B', 'Lead']);
    await courseRefunded((await sales())[0].id, via);
    expect([(await get(`/c/${c.id}`, mine)).status, (await get(`/c/${other.id}`, mine)).status]).toEqual([404, 200]);
  });

  it('sends one confirmation when two computers collect at once, and keeps it to send by hand if it can’t', async () => {
    const c = await forSale(), o = await order(c.id); await pay(o); mail.fail = true; await collect();
    const [x] = await sales(); expect([x.sent, mail.sent.length]).toEqual([undefined, 0]);
    const left = of(o.ref.slice(0, 22)).member; expect([left.mark(o.id, 'taken'), left.access().length]).toEqual([false, 1]);
    mail.fail = false; const m = await confirmationFor(x.id, via); expect(m.to).toBe('lee@example.com'); await markConfirmed(x.id, via);
    expect((await sales())[0].sent).toBeTruthy();
  });

  it('refuses an order for something that’s changed, and slows down a flood', async () => {
    const c = await forSale(), { html } = await get(`/buy/${c.id}`), shown = /name="shown" value="([^"]+)"/.exec(html)![1];
    const send = (over = {}, from = '198.51.100.9') => worker(new Request(`${HOST}/buy/${c.id}`, { method: 'POST', headers: { origin: HOST, 'cf-connecting-ip': from }, body: new URLSearchParams({ name: '<b>Lee</b>', email: 'lee@example.com', home: '1', start: '1', shown, ...over }) }));
    const bad = await send({ email: 'x' }); expect([bad.status, (await bad.text()).includes('&lt;b&gt;Lee')]).toEqual([400, true]);
    await publishCourse({ ...c, sale: { ...c.sale!, price: 9900 } }, 'Jo', via, undefined, stripe);
    const r = await send(); expect([r.status, (await r.text()).includes('has changed since you opened it')]).toEqual([400, true]);
    const now = /name="shown" value="([^"]+)"/.exec((await get(`/buy/${c.id}`)).html)![1], got: number[] = [];
    for (let i = 0; i < BUYS_EACH + 2; i++) got.push((await send({ shown: now })).status);
    expect([got.filter((s) => s === 303).length, got.slice(-2), (await send({ shown: now }, '198.51.100.10')).status]).toEqual([BUYS_EACH, [429, 429], 303]);
  });

  it('gives one answer for a course that isn’t for sale and one that was never there', async () => {
    const c = await forSale({ sale: undefined, title: 'PRIVATE-ONE' }), say = async (id: string) => { const r = await get(`/buy/${id}`); return `${r.status} ${r.html.replace(/nonce="[^"]+"/g, '')}`; };
    expect(new Set([await say(c.id), await say('A'.repeat(22)), await say('x')]).size).toBe(1);
  });

  it('makes a new page when the price changes, and closes the old one two days later', async () => {
    const c = await forSale(), o = await order(c.id), first = c.pay!.id;
    expect(changesIn((await readyCourse({ ...c, sale: { ...c.sale!, price: 3000 } })).course, c.live!.course)).toEqual(['Price: now £30.00, including VAT']);
    const d = await publishCourse({ ...c, sale: { ...c.sale!, price: 3000 } }, 'Jo', via, undefined, stripe);
    expect([d.pay!.id === first, closed, made.map((m) => m.price)]).toEqual([false, [], [2400, 3000]]);
    expect(await pay(o)).toBe('in'); // part way through at the old price
    vi.setSystemTime(NOW + 3 * DAY); expect([await closePay(c.id, stripe), closed]).toEqual([0, [first]]);
    // Words alone don't need a new page.
    await publishCourse({ ...d, about: 'More.' }, 'Jo', via, undefined, stripe); expect(made.length).toBe(2);
    // An old editor doesn't bring back an old page.
    expect((await saveCourse(c)).pay!.id).toBe(d.pay!.id);
  });
  it('lists what’s paid after a course is taken down', async () => {
    const c = await forSale(), o = await order(c.id); stripeDown = true;
    expect(await takeDownCourse(c.id, via, stripe)).toEqual({ stillOpen: true }); await expect(deleteCourse(c.id, via, stripe)).rejects.toThrow('couldn’t be switched off');
    await pay(o); await collect();
    expect((await sales()).map((x) => [x.why, owed(x)])).toEqual([['down', true]]);
    stripeDown = false; await checkSales(via, stripe); expect(closed).toEqual([c.pay!.id]);
    await courseRefunded((await sales())[0].id, via); await deleteCourse(c.id, via, stripe); expect(await db.customerCourses.count()).toBe(0);
  });
  it('asks Stripe about payments it couldn’t tell anyone about', async () => {
    const c = await forSale(), o = await order(c.id);
    paidOn[c.pay!.id] = [{ id: 'cs_test_missed123456', pi: 'pi_missed123456', amount: 2400, currency: 'gbp', at: NOW, country: 'FR', ref: o.ref }];
    expect([await checkSales(via, stripe), await checkSales(via, stripe), (await get(`/c/${c.id}`, o.cookie)).status, (await sales()).map(abroad)]).toEqual([1, 0, 200, [true]]);
  });
  it('one page Stripe can’t answer for doesn’t hide another course’s sale', async () => {
    const x = await forSale(), c = await forSale(), o = await order(c.id);
    paidOn[c.pay!.id] = [{ id: 'cs_test_missed123456', pi: 'pi_missed123456', amount: 2400, currency: 'gbp', at: NOW, country: 'FR', ref: o.ref }];
    const stuck = async (b: any) => (b.check === x.pay!.id ? { ok: false, status: 502, data: { error: 'Stripe said no' } } : stripe(b));
    await expect(checkSales(via, stuck as typeof stripe)).rejects.toThrow('Stripe said no'); expect(await sales()).toHaveLength(1);
  });

  it('won’t put one up that couldn’t be paid for', async () => {
    const sell = (over: any) => forSale({ sale: { price: 2400, days: 30, vatCode: 'standard', privacyUrl: '', ...over } });
    await expect(sell({ price: 5 })).rejects.toThrow('from £1.00 to £1,000.00'); await expect(sell({ days: 0 })).rejects.toThrow('how many days'); await expect(sell({ privacyUrl: 'http://x' })).rejects.toThrow('https://');
    // Written the way the business's own country writes money.
    expect(cleanSale({ price: 5, currency: 'eur', days: null }, false, { country: 'IE', currency: 'EUR' }).problems[0]).toContain('€1.00');
    env = { PUBLISH_TOKEN: TOKEN }; await expect(forSale()).rejects.toThrow('can’t hear from Stripe');
    env = { PUBLISH_TOKEN: TOKEN, STRIPE_WEBHOOK_SECRET: WH }; const old = (async (u: string, i: any) => (u.endsWith('/api/stripe') ? new Response('{"error":"Not found."}', { status: 404 }) : via(u, i))) as typeof fetch;
    await expect(publishCourse({ ...newCourse(), title: 'T', lessons: [{ ...newLesson(), title: 'a', body: 'b' }], sale: { price: 2400, days: null, vatCode: 'standard', privacyUrl: '' } }, 'Jo', old, undefined, stripe)).rejects.toThrow('older version');
    const s = await loadInvoiceSettings(); await saveInvoiceSettings({ ...s, company: { ...s.company, address: '' } }); await expect(forSale()).rejects.toThrow('your address and email');
    expect(made).toEqual([]);
  });

  it('can’t take real money until it’s switched on in the code', async () => {
    expect(LIVE_SALES).toBe(false);
    const c = await forSale(), live = { ...c.live!.course, sale: { ...c.live!.course.sale!, pay: 'https://buy.stripe.com/abcdef123456' } };
    const put = await worker(new Request(`${HOST}/api/courses/${c.id}`, { method: 'PUT', headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(live) }));
    expect([put.status, payPage(live.sale.pay), payPage(live.sale.pay, true), cleanSale(live.sale, true).sale.pay]).toEqual([400, null, 'live', live.sale.pay]);
    process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
    const post = (secretKey: string) => route(new NextRequest('https://biscuit.example/api/stripe/courses', { method: 'POST', headers: { cookie: `${STRIPE_COOKIE}=${sealToken('stripe', JSON.stringify({ secretKey, publishableKey: secretKey.replace('rk_', 'pk_'), moto: false }))}` }, body: JSON.stringify({ course: c.id, title: 'Knots', price: 2400, turn: 0, terms: 'You can have your money back.', back: `${HOST}/bought` }) }));
    const calls: any[] = []; vi.stubGlobal('fetch', async (u: string, i: any) => { calls.push([u, String(i.body)]); return new Response(JSON.stringify({ id: 'plink_1234567890', url: 'https://buy.stripe.com/test_1234567890' })); });
    const refused = await post('rk_live_A1b2C3d4E5f6G7h8'); expect([refused.status, (await refused.json()).code, calls.length]).toEqual([403, 'TEST_ONLY', 0]);
    const ok = await post('rk_test_A1b2C3d4E5f6G7h8'); expect([ok.status, new URLSearchParams(calls[0][1]).get('metadata[course]'), new URLSearchParams(calls[0][1]).get('line_items[0][price_data][unit_amount]')]).toEqual([200, c.id, '2400']);
  });

  it('puts real sales and refunds in the books once, and never tests or money that goes back', async () => {
    const row = (id: string, over = {}) => ({ id, courseId: 'c', title: 'Knots', amount: 2400, currency: 'gbp', vatCode: 'standard' as const, days: null, agreed: '', at: '2027-01-31T23:30:00Z', updatedAt: '', ...over });
    await db.courseSales.bulkAdd([row('cs_live_aaaaaaaaaaaa'), row('cs_live_bbbbbbbbbbbb', { refunded: '2027-02-01T09:00:00Z' }), row('cs_test_cccccccccccc', { test: true }), row('cs_live_dddddddddddd', { why: 'loose' })] as any);
    expect([await bookCourses(), await bookCourses()]).toEqual([{ sales: 1, backs: 0 }, { sales: 0, backs: 0 }]);
    const lines = await db.journalEntries.toArray(), into = (a: string) => lines.reduce((t, e) => t + (e.debitAccount === a ? e.amount : 0) - (e.creditAccount === a ? e.amount : 0), 0);
    expect([into(STRIPE_BALANCE), into(ACCOUNTS.sales), into(ACCOUNTS.outputVat), into(ACCOUNTS.debtors), new Set(lines.map((e) => e.entryDate))]).toEqual([24, -20, -4, 0, new Set(['2027-01-31'])]);
    await db.courseSales.update('cs_live_aaaaaaaaaaaa', { refunded: '2027-02-02T09:00:00Z' });
    expect((await courseMoney(await sales())).backs.length).toBe(1); expect(await bookCourses()).toEqual({ sales: 0, backs: 1 });
    const after = await db.journalEntries.toArray(); expect(after.reduce((t, e) => t + (e.debitAccount === ACCOUNTS.sales ? e.amount : 0) - (e.creditAccount === ACCOUNTS.sales ? e.amount : 0), 0)).toBe(0);
    expect(JSON.stringify(after)).not.toMatch(/Lee|@/);
  });
});
