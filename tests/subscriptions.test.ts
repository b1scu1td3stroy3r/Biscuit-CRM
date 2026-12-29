import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import type { FormEnv } from '../packages/storage/src/formRelay';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { makeDueInvoices, saveRecurring, setRecurringStatus } from '../packages/storage/src/recurring';
import { chargeCard } from '../packages/storage/src/savedCards';
import { handleSubscriptionRequest } from '../packages/storage/src/subscriptionRelay';
import { cleanSub, coolingEmail, endedEmail, endingOn, fullFacts, keyFacts, periodOn, PublicSub, refundFor, reminderEmail, remindedPayments, renderJoin, ukDay, welcomeEmail } from '../packages/storage/src/subscriptions';
import { coolingEnds } from '../packages/storage/src/subscriptions';
import { afterItEnded, asksTooMuch, endByHand, noticeEmail, noticesDue, noticeSent, offerSub, sendNotices, startsOn, subLink, syncSubs, withdrawOffer } from '../packages/storage/src/subscriptionStore';

const S: PublicSub = { what: 'Garden care', about: 'A visit each month', price: 60, every: 1, unit: 'month', business: 'Oak & Ember', address: '1 Yard\nExampleton', email: 'hi@oak.example', phone: '01632 960000', complaints: 'Email us', more: '', colour: '#1f2937' };
const Y: PublicSub = { ...S, unit: 'year', price: 365 };
const W: PublicSub = { ...S, unit: 'week' };

describe('dates in the rules', () => {
  it('reminds as the guidance’s example does: joined 1 June, before 1 December and 1 June', () => {
    expect(remindedPayments(S, '2027-06-01', '2028-12-31')).toEqual(['2027-12-01', '2028-06-01', '2028-12-01']);
  });
  it('reminds before every payment when they’re more than six months apart, and about twice a year when they’re weekly', () => {
    expect(remindedPayments(Y, '2027-06-01', '2029-12-31')).toEqual(['2028-06-01', '2029-06-01']);
    expect(remindedPayments({ every: 9, unit: 'month' }, '2027-01-31', '2029-01-01')).toEqual(['2027-10-31', '2028-07-31']);
    const w = remindedPayments(W, '2027-01-04', '2028-01-31');
    expect(w).toEqual(['2027-06-28', '2027-12-27']);
  });
  it('never leaves a six-month stretch without one', () => {
    for (const s of [S, W, { every: 2, unit: 'month' as const }, { every: 5, unit: 'week' as const }]) for (const j of ['2027-01-31', '2027-08-31', '2028-02-29']) {
      const got = [j, ...remindedPayments(s, j, '2031-01-01')];
      for (let i = 1; i < got.length; i++) expect((Date.parse(got[i]) - Date.parse(got[i - 1])) / 864e5).toBeLessThanOrEqual(184);
    }
  });
  it('gives 14 days to change their mind, and again when a year renews', () => {
    expect(endingOn(S, '2027-03-01', '2027-03-15')).toEqual({ cooling: 'first', lastDay: '2027-03-15' });
    expect(endingOn(S, '2027-03-01', '2027-03-16')).toEqual({ cooling: null, lastDay: '2027-03-31' });
    expect(endingOn(S, '2027-03-01', '2027-04-05')).toEqual({ cooling: null, lastDay: '2027-04-30' });
    expect(endingOn(Y, '2027-03-01', '2028-02-29')).toEqual({ cooling: null, lastDay: '2028-02-29' });
    expect(endingOn(Y, '2027-03-01', '2028-03-01').cooling).toBe('renewal');
    expect(endingOn(Y, '2027-03-01', '2028-03-15').cooling).toBe('renewal');
    expect(endingOn(Y, '2027-03-01', '2028-03-16')).toEqual({ cooling: null, lastDay: '2029-02-28' });
  });
  it('refunds as the guidance’s example does: £365 a year, cancelled on day 4, keeps £4', () => {
    expect(refundFor(Y, '2029-03-01', '2029-03-04', { paid: 365, early: true, told: true })).toEqual({ back: 361, keep: 4, by: '2029-03-18' });
    expect(refundFor(Y, '2029-03-01', '2029-03-04', { paid: 365, early: false, told: true }).back).toBe(365);
    expect(refundFor(Y, '2029-03-01', '2029-03-04', { paid: 365, early: true, told: false }).back).toBe(365);
    expect(refundFor(Y, '2029-03-01', '2029-03-04', { paid: 0, early: true, told: true })).toMatchObject({ back: 0, keep: 4 });
    // Any odd penny is theirs.
    expect(refundFor(S, '2027-03-01', '2027-03-10', { paid: 60, early: true, told: true })).toMatchObject({ keep: 19.35, back: 40.65 });
  });
  it('runs longer if they were told late, and a year more if never', () => {
    expect([coolingEnds('2027-03-01', '2027-03-01'), coolingEnds('2027-03-01', '2027-03-20'), coolingEnds('2027-03-01', '2028-03-01'), coolingEnds('2027-03-01', '2028-03-02'), coolingEnds('2027-03-01')]).toEqual(['2027-03-15', '2027-04-03', '2028-03-15', '2028-03-15', '2028-03-15']);
    const on = (day: string, told: any, s = S) => endingOn(s, '2027-03-01', day, told).cooling;
    expect([on('2027-04-03', { welcome: '2027-03-20' }), on('2027-04-04', { welcome: '2027-03-20' }), on('2027-06-01', {}), on('2027-06-01', undefined)]).toEqual(['first', null, 'first', null]);
    const w = '2027-03-01', y = (day: string, sent?: string) => on(day, { welcome: w, cooling: sent ? { '2028-03-01': sent } : {} }, Y);
    expect([y('2028-04-03', '2028-03-20'), y('2028-04-04', '2028-03-20'), y('2028-03-16', '2028-03-01'), y('2028-12-01')]).toEqual(['renewal', null, null, 'renewal']);
  });
  it('keeps a fair share of every period if they were told late, or none if never', () => {
    // Joined 1 March, cancelled 10 April: all of March, and 10 of April's 30 days.
    expect(refundFor(S, '2027-03-01', '2027-04-10', { paid: 120, early: true, told: true, cooling: 'first' })).toEqual({ back: 40, keep: 80, by: '2027-04-24' });
    expect(refundFor(S, '2027-03-01', '2027-04-10', { paid: 120, early: true, told: false, cooling: 'first' }).back).toBe(120);
  });
  it('goes by the date in the UK', () => {
    expect([ukDay('2027-07-01T23:30:00Z'), ukDay('2027-01-01T23:30:00Z')]).toEqual(['2027-07-02', '2027-01-01']);
    expect(periodOn(S, '2027-01-31', '2027-02-28')).toEqual({ n: 1, from: '2027-02-28', next: '2027-03-31' });
  });
});

describe('what they’re told', () => {
  const key = (s: PublicSub) => keyFacts(s).map((f) => f.join(': ')).join('\n');
  it('has everything Schedule 23 Part 1 asks for', () => {
    const k = key(S);
    for (const x of [/keep paying, until you end it/, /no minimum time/, /£60\.00 every month/, /due the day you subscribe/, /£60\.00 in total/, /can’t change unless you agree/, /hi@oak\.example, call 01632 960000/, /don’t have to give any/, /every six months, 21 to 7 days before/, /first 14 days/, /“Everything else”/]) expect(k).toMatch(x);
    expect(key(Y)).toMatch(/twice before each payment after the first: 45 to 30 days before, and 21 to 7/); expect(key(Y)).toMatch(/£30\.42 a month/); expect(key(Y)).toMatch(/each time it renews/);
    expect(key(W)).toMatch(/6 to 2 days before/);
  });
  it('shows it apart from the rest and before the button, which says they’ll pay, with nothing ticked', () => {
    const h = renderJoin({ ...S, what: '<b>x</b>' });
    expect(h.indexOf('Before you subscribe')).toBeLessThan(h.indexOf('Everything else')); expect(h.indexOf('Everything else')).toBeLessThan(h.indexOf('<button'));
    expect(h).toContain('>Subscribe and pay £60.00 every month</button>');
    expect(h).not.toMatch(/checked|<script|<b>x/i);
  });
  it('gives them the whole contract to keep', () => {
    const t = welcomeEmail(S, 'Jo', 'https://r/m/1', '2027-03-01', false).text;
    for (const [k, v] of [...keyFacts(S), ...fullFacts(S)]) { expect(t).toContain(k.toUpperCase()); expect(t).toContain(v); }
    expect(t).toContain('until the end of 15 March 2027'); expect(t).toContain('on 16 March 2027');
  });
  it('reminds with everything Part 3 asks for, and nothing else', () => {
    const m = reminderEmail(S, 'Jo', 'https://r/m/1', '2027-06-01', '2027-12-01');
    expect(m.subject).toMatch(/^Reminder: £60\.00 .* 1 December 2027/);
    for (const x of ['renews on 1 December 2027', 'unless you end it first', 'by the end of 30 November 2027', 'https://r/m/1', 'last payment was £60.00', 'the least you’ll owe is £60.00', '£60.00 every month', 'next payment is due on 1 January 2028']) expect(m.text).toContain(x);
    expect(reminderEmail(Y, 'Jo', 'l', '2027-06-01', '2028-06-01').text).toContain('Your first payment was');
  });
  it('says when a renewed year can be cancelled, and that it’s over first of all when it is', () => {
    expect(coolingEmail(Y, 'Jo', 'l', '2028-03-01').text).toMatch(/starts on 2 March 2028 and ends at the end of 15 March 2028/);
    const e = endedEmail(S, 'Jo', { cooling: null, lastDay: '2027-03-31' }, '');
    expect(e.subject).toBe('Your subscription to Garden care ends on 31 March 2027');
    expect(e.text.split('\n')[2]).toBe('You ended your subscription to Garden care. Its last day is 31 March 2027.');
  });
  it('has the postal address in the box at the top, and both names and addresses if they differ', () => {
    expect(key(S)).toContain('or write to 1 Yard, Exampleton.');
    const who = (s: PublicSub) => Object.fromEntries(fullFacts(s))['Who we are'];
    expect(who(S)).toBe('Oak & Ember\n1 Yard\nExampleton\nEmail: hi@oak.example\nPhone: 01632 960000');
    const t = cleanSub({ ...S, trading: ' Green Fingers ', legal: '2 Court\nExampleton' }).sub;
    expect(who(t)).toMatch(/^Oak & Ember, trading as Green Fingers\n[^]*Address for legal documents: 2 Court, Exampleton$/);
    expect(renderJoin(t)).toContain('<p>From Green Fingers</p>'); expect(welcomeEmail(t, 'Jo', 'l', '2027-03-01', true).text).toMatch(/Green Fingers\nhi@oak\.example\n01632 960000$/);
    expect(cleanSub({ ...S, trading: 'Oak & Ember', legal: S.address }).sub).toEqual(S);
    expect(renderJoin({ ...t, trading: '<i>x' })).not.toContain('<i>x');
  });
  it('asking for an early start doesn’t sound like giving up the 14 days', () => { expect(renderJoin(S)).toMatch(/I can still change my mind in that time\. If I do, I’ll pay only for what I’ve had up to the day I tell you/); });
  it('gives 14 days from when a late email goes, and says it’s late', () => {
    const c = coolingEmail(Y, 'Jo', 'l', '2028-03-01', '2028-03-20');
    expect(c.subject).toContain('until 3 April 2028'); expect(c.text).toContain('We should have told you this on 1 March 2028'); expect(c.text).toContain('14 days from today, until the end of 3 April 2028'); expect(c.text).not.toContain('15 March');
    const w = welcomeEmail(S, 'Jo', 'l', '2027-03-01', false, '2027-03-04').text;
    expect(w).toContain('you have longer to change your mind: 14 days from today, until the end of 18 March 2027'); expect(w).toContain('we’ll start after that, on 19 March 2027'); expect(w).not.toContain('15 March');
    expect(welcomeEmail(S, 'Jo', 'l', '2027-03-01', true).text).not.toContain('late');
  });
  it('can’t go up without the business’s own details', () => {
    expect(cleanSub(S).problems).toEqual([]);
    expect(cleanSub({ ...S, address: '', phone: '' }).problems.join()).toMatch(/address, email and phone/);
    expect(cleanSub({ ...S, complaints: ' ', price: 0, unit: 'day' }).problems).toHaveLength(3);
  });
});

const KEY = newStorageKey(), store = new Map<string, string>();
let kv: Map<string, string>, clock: number, down: boolean;
const env = (): FormEnv => ({ SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
  get: async (k) => kv.get(k) ?? null, delete: async (k) => void kv.delete(k), put: async (k, v) => void kv.set(k, v), bump: async () => 1,
  list: async ({ prefix, limit = 1000, cursor }) => { const all = [...kv.keys()].filter((k) => k.startsWith(prefix) && k > (cursor || '')).sort(), page = all.slice(0, limit); return { keys: page.map((name) => ({ name })), list_complete: all.length <= limit, cursor: page.at(-1) }; },
} });
const call = async (path: string, init: RequestInit = {}) => (await handleSubscriptionRequest(new Request(`https://relay.test${path}`, init), env(), clock)) || new Response('{}', { status: 404 });
const via = (async (u: string, i: any) => { if (down) throw new Error('offline'); return call(new URL(u).pathname, i); }) as unknown as typeof fetch;
const press = (path: string, body: Record<string, string>) => call(path, { method: 'POST', body: new URLSearchParams(body) });
const at = (day: string, time = '10:00') => { clock = Date.parse(`${day}T${time}:00Z`); vi.setSystemTime(clock); };
const only = async () => (await db.recurringInvoices.toArray())[0];
const words = { about: 'A visit each month', complaints: 'Email us', more: '' };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  kv = new Map(); down = false; store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  for (const t of db.tables) await t.clear();
  await db.contacts.add({ id: 5, name: 'Jo Bell', email: 'jo@example.com' } as any);
  const s = await loadInvoiceSettings();
  await saveInvoiceSettings({ ...s, company: { ...s.company, name: 'Oak & Ember', address: '1 Yard', email: 'hi@oak.example', phone: '01632 960000', vatNumber: 'GB123456789' } });
  at('2027-03-01');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const base = { contactId: 5, customerName: 'Jo Bell', lines: [{ description: 'Garden care', quantity: 1, unitPrice: 50, vatCode: 'standard' as const }], every: 1, unit: 'month' as const, start: '2027-03-01', termsDays: 14, buyer: 'consumer' as const, rules: 'page' as const };
const offered = async (over = {}) => { await saveRecurring({ ...base, ...over }, '2027-03-01'); const { id } = await only(); await offerSub(id, words, via); return { id, path: new URL(await subLink(id)).pathname }; };
const joined = async (over = {}, early = true) => { const o = await offered(over); await press(o.path, { do: 'join', ...(early ? { early: 'yes' } : {}) }); await syncSubs(via); return o; };

describe('from offer to end', () => {
  it('bills nothing until they subscribe, then from the day they did', async () => {
    const { id, path } = await offered();
    expect((await makeDueInvoices('2027-04-01')).made).toEqual([]);
    await expect(setRecurringStatus(id, 'active', '2027-03-01')).rejects.toThrow(/haven’t subscribed/);
    // Opening it, as an email scanner does, isn't subscribing.
    for (let i = 0; i < 3; i++) expect(await (await call(path)).text()).toContain('Subscribe and pay £60.00');
    expect(await syncSubs(via)).toEqual({ joined: 0, ended: 0 });
    at('2027-03-09'); await press(path, { do: 'join' });
    at('2027-03-12'); expect(await syncSubs(via)).toEqual({ joined: 1, ended: 0 });
    const r = await only();
    expect([r.start, r.status, r.consumer!.joined!.early, startsOn(r.consumer!, '2027-03-12')]).toEqual(['2027-03-09', 'active', false, '2027-03-27']);
    await noticeSent(id, 'welcome', '', '2027-03-09T12:00:00Z');
    expect(startsOn((await only()).consumer!, '2027-03-12')).toBe('2027-03-24');
    expect((await makeDueInvoices('2027-03-12')).made.map((i) => i.id)).toEqual([`rec-${id}-2027-03-09`]);
    expect(await syncSubs(via)).toEqual({ joined: 0, ended: 0 });
  });
  it('one press ends it; a second, or an old page, changes nothing', async () => {
    const { id, path } = await joined(); await noticeSent(id, 'welcome', ''); await syncSubs(via);
    at('2027-04-10');
    expect(await (await call(path)).text()).toContain('It carries on until 30 April 2027');
    expect(await (await press(path, { do: 'end' })).text()).toContain('Its last day is 30 April 2027');
    at('2027-05-20'); await press(path, { do: 'end' }); await press(path, { do: 'join' });
    expect(await (await call(path)).text()).toContain('Its last day is 30 April 2027');
    // Weeks later, it's still there to be heard.
    await syncSubs(via);
    expect((await only()).consumer!.ended).toMatchObject({ how: 'online', cooling: null, lastDay: '2027-04-30' });
    expect((await makeDueInvoices('2027-06-01')).made).toEqual([]);
    expect((await db.recurringInvoices.get(id))!.status).toBe('ended');
  });
  it('drops drafts for time after it ended, and points at any that were issued', async () => {
    const { id, path } = await joined();
    at('2027-04-10'); await press(path, { do: 'end' });
    await makeDueInvoices('2027-05-02');
    await db.invoices.update(`rec-${id}-2027-04-01`, { status: 'issued' });
    await syncSubs(via);
    expect((await db.invoices.toArray()).map((i) => i.id.slice(-10)).sort()).toEqual(['2027-03-01', '2027-04-01']);
    expect(afterItEnded(await only(), { id: `rec-${id}-2027-05-01`, status: 'issued' })).toBe(true);
    expect(afterItEnded(await only(), { id: `rec-${id}-2027-04-01`, status: 'issued' })).toBe(false);
  });
  it('changing their mind: a fair share if they asked to start early and were told, or all of it', async () => {
    const pay = async (id: string) => { await makeDueInvoices('2027-03-01'); await db.invoices.update(`rec-${id}-2027-03-01`, { payments: [{ id: 'p', date: '2027-03-01', amount: 60, amountGBP: 60, method: 'x' }] } as any); };
    const { id, path } = await joined(); await pay(id); await noticeSent(id, 'welcome', '');
    at('2027-03-10'); await press(path, { do: 'end' }); await syncSubs(via);
    expect((await only()).consumer!.ended).toMatchObject({ cooling: 'first', lastDay: '2027-03-10', refund: 'We’ll refund you £40.65 by 24 March 2027, the way you paid. That leaves £19.35 for the days you had.' });
    await db.recurringInvoices.clear(); at('2027-03-01');
    const b = await joined({}, false); await pay(b.id); await noticeSent(b.id, 'welcome', '');
    at('2027-03-10'); await press(b.path, { do: 'end' }); await syncSubs(via);
    expect((await only()).consumer!.ended!.refund).toMatch(/refund you £60.00/);
  });
  it('by phone: counts from the day they said so, and their page knows', async () => {
    const { id, path } = await joined();
    at('2027-04-20');
    await expect(endByHand(id, '2027-04-21', 'told', via)).rejects.toThrow(/up to today/);
    expect(await endByHand(id, '2027-04-18', 'told', via)).toBeNull();
    expect(await (await call(path)).text()).toContain('You’ve ended your subscription');
    const n = noticesDue(await only(), '2027-04-20').find((x) => x.kind === 'ended')!;
    expect([n.by, n.late]).toEqual(['2027-04-19', true]);
  });
  it('by phone on day 14, written down on day 16: still in time, here and on their page', async () => {
    const { id, path } = await joined();
    await makeDueInvoices('2027-03-01');
    at('2027-03-17'); await endByHand(id, '2027-03-15', 'told', via);
    expect((await only()).consumer!.ended).toMatchObject({ cooling: 'first', lastDay: '2027-03-15', how: 'told' });
    expect(await (await call(path)).text()).toContain('It ended on 15 March 2027. Any refund will be with you by 29 March 2027');
    const i = (await db.invoices.toArray())[0];
    expect([asksTooMuch(await only(), i), asksTooMuch(await only(), { ...i, status: 'paid' }), afterItEnded(await only(), i)]).toEqual([true, false, false]);
  });
  it('the business ending it: they get what they’ve paid for, and their page says who ended it', async () => {
    const { id, path } = await joined();
    at('2027-03-05'); await endByHand(id, '2027-03-05', 'us', via);
    const t = await (await call(path)).text();
    expect(t).toContain('Your subscription has been ended'); expect(t).toContain('Its last day is 31 March 2027'); expect(t).not.toContain('You’ve ended');
    expect((await only()).consumer!.ended).toMatchObject({ cooling: null, lastDay: '2027-03-31' });
  });
  it('and they’re emailed about it', async () => {
    const { id } = await joined(); await noticeSent(id, 'welcome', '');
    at('2027-03-05'); await endByHand(id, '2027-03-05', 'us', via);
    expect(noticesDue(await only(), '2027-03-05')).toMatchObject([{ kind: 'ended', by: '2027-03-06' }]);
    const m = await noticeEmail(id, 'ended', '');
    expect(m.text).toContain('We’ve ended your subscription to Garden care. Its last day is 31 March 2027.'); expect(m.text).toContain('If you have a question, email'); expect(m.text).not.toContain('refund');
  });
  it('never told what they agreed to: still in time in month two, all of it back, and their page agrees', async () => {
    const { id, path } = await joined();
    await makeDueInvoices('2027-04-02');
    for (const m of ['03', '04']) await db.invoices.update(`rec-${id}-2027-${m}-01`, { status: m === '03' ? 'paid' : 'issued', payments: m === '03' ? [{ id: 'p', date: '2027-03-01', amount: 60, amountGBP: 60, method: 'x' }] : [] } as any);
    at('2027-04-10');
    expect(await (await call(path)).text()).toContain('You still have time to change your mind. It ends today');
    expect(await (await press(path, { do: 'end' })).text()).toContain('It ended on 10 April 2027');
    await syncSubs(via);
    expect((await only()).consumer!.ended).toMatchObject({ cooling: 'first', free: true, refund: 'We’ll refund you £60.00 by 24 April 2027, the way you paid.' });
    for (const m of ['03', '04']) expect(asksTooMuch(await only(), { id: `rec-${id}-2027-${m}-01`, status: 'issued' })).toBe(true);
    expect(asksTooMuch(await only(), { id: `rec-${id}-2027-05-01`, status: 'issued' })).toBe(false);
  });
  it('told late: their page hears when, and goes by it', async () => {
    const { id, path } = await joined();
    at('2027-03-20'); expect((await noticeEmail(id, 'welcome', '')).text).toContain('until the end of 3 April 2027');
    await noticeSent(id, 'welcome', ''); await syncSubs(via);
    at('2027-04-03'); expect(await (await call(path)).text()).toContain('You still have time to change your mind');
    at('2027-04-04'); expect(await (await call(path)).text()).toContain('It carries on until 30 April 2027');
    // Only the relay's own business can say so, and only dates are kept.
    expect((await call(`/subscriptions/${id}`, { method: 'PUT', body: JSON.stringify({ told: {} }) })).status).toBe(401);
    await call(`/subscriptions/${id}`, { method: 'PUT', headers: { Authorization: 'Bearer pull' }, body: JSON.stringify({ told: { welcome: '<b>', cooling: { x: 'y' }, more: 'jo@example.com' } }) });
    expect(kv.get(`subt:${id}`)).toBe('{}');
  });
  it('the relay won’t take a day before they joined, or one still to come', async () => {
    const { id } = await joined();
    at('2027-03-20');
    await call(`/subscriptions/${id}`, { method: 'PUT', headers: { Authorization: 'Bearer pull' }, body: JSON.stringify({ ended: true, at: '2027-02-01T00:00:00Z' }) });
    await syncSubs(via);
    expect((await only()).consumer!.ended).toMatchObject({ how: 'told', at: '2027-03-20T10:00:00.000Z' });
  });
  it('by phone when they’d already done it online: the first one counts', async () => {
    const { id, path } = await joined(); await noticeSent(id, 'welcome', '');
    at('2027-04-10'); await press(path, { do: 'end' });
    at('2027-05-05'); await endByHand(id, '2027-05-05', 'told', via);
    expect((await only()).consumer!.ended).toMatchObject({ how: 'online', lastDay: '2027-04-30' });
  });
  it('terms can’t move under them', async () => {
    const { id, path } = await offered();
    await expect(saveRecurring({ ...base, lines: [{ ...base.lines[0], unitPrice: 55 }] }, '2027-03-01', id)).rejects.toThrow(/Take it back first/);
    await withdrawOffer(id, via);
    expect((await call(path)).status).toBe(404);
    await saveRecurring({ ...base, lines: [{ ...base.lines[0], unitPrice: 55 }] }, '2027-03-01', id);
    await offerSub(id, words, via);
    expect(await (await press(path, { do: 'join' })).text()).toContain('£66.00');
    await syncSubs(via);
    await expect(saveRecurring({ ...base, start: '2027-03-01', lines: [{ ...base.lines[0], unitPrice: 50 }] }, '2027-03-01', id)).rejects.toThrow(/subscribed at this price/);
    await expect(offerSub(id, words, via)).rejects.toThrow(/already subscribed/);
    await expect(withdrawOffer(id, via)).rejects.toThrow(/can’t be taken back/);
  });
  it('the relay keeps strangers out', async () => {
    const { id, path } = await offered();
    expect((await call(path.slice(0, -1) + (path.endsWith('0') ? '1' : '0'))).status).toBe(404);
    for (const [p, m] of [['/subscriptions', 'GET'], [`/subscriptions/${id}`, 'PUT'], [`/subscriptions/${id}`, 'DELETE']]) expect((await call(p, { method: m })).status).toBe(401);
    expect([...kv.values()].join()).not.toMatch(/Jo|jo@/);
  });
});

describe('the emails they’re owed', () => {
  const due = async (day: string) => noticesDue(await only(), day).map((n) => `${n.kind} ${n.on} ${n.by}${n.late ? ' late' : ''}`);
  it('monthly: what they agreed to at once, then a reminder about every six months', async () => {
    const { id } = await joined();
    expect(await due('2027-03-01')).toEqual(['welcome  2027-03-01']);
    expect(await due('2027-03-02')).toEqual(['welcome  2027-03-01 late']);
    await noticeSent(id, 'welcome', '');
    expect(await due('2027-08-10')).toEqual([]);
    expect(await due('2027-08-11')).toEqual(['reminder 2027-09-01 2027-08-25']);
    expect(await due('2027-08-26')).toEqual(['reminder 2027-09-01 2027-08-25 late']);
    await noticeSent(id, 'reminder', '2027-09-01');
    expect(await due('2027-08-26')).toEqual([]);
    expect(await due('2028-02-10')).toEqual(['reminder 2028-03-01 2028-02-23']);
  });
  it('yearly: two reminders, then a notice the day it renews', async () => {
    const { id } = await joined({ unit: 'year' });
    await noticeSent(id, 'welcome', '');
    expect(await due('2028-01-15')).toEqual([]);
    expect(await due('2028-01-16')).toEqual(['early 2028-03-01 2028-01-31']);
    expect(await due('2028-02-09')).toEqual(['reminder 2028-03-01 2028-02-23']);
    expect(await due('2028-03-01')).toEqual(['cooling 2028-03-01 2028-03-01']);
  });
  it('a year’s notice sent late gives 14 days from the day it’s sent, and their page and refund go by it', async () => {
    const { id, path } = await joined({ unit: 'year' });
    await noticeSent(id, 'welcome', ''); await makeDueInvoices('2028-03-01');
    await db.invoices.update(`rec-${id}-2028-03-01`, { payments: [{ id: 'p', date: '2028-03-01', amount: 60, amountGBP: 60, method: 'x' }] } as any);
    at('2028-03-20'); const sent: any[] = [];
    await sendNotices(async (m) => { sent.push(m); }, '2028-03-20'); await syncSubs(via);
    expect(sent.map((m) => m.subject)).toEqual(['You have until 3 April 2028 to cancel Garden care and get a refund']);
    at('2028-04-03'); expect(await (await press(path, { do: 'end' })).text()).toContain('It ended on 3 April 2028'); await syncSubs(via);
    expect((await only()).consumer!.ended).toMatchObject({ cooling: 'renewal', refund: expect.stringContaining('We’ll refund you £54.') });
  });
  it('sends each once, keeps one that fails, and says so', async () => {
    const { id, path } = await joined();
    const sent: any[] = [];
    const bad = await sendNotices(async () => { throw new Error('No connection'); }, '2027-03-01');
    expect(bad).toEqual({ sent: 0, problems: ['Jo Bell: No connection'] });
    await sendNotices(async (m) => { sent.push(m); }, '2027-03-01'); await sendNotices(async (m) => { sent.push(m); }, '2027-03-01');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'jo@example.com', subject: 'You’ve subscribed: Garden care' });
    expect(sent[0].text).toContain(await subLink(id));
    at('2027-04-10'); await press(path, { do: 'end' }); await syncSubs(via);
    await sendNotices(async (m) => { sent.push(m); }, '2027-04-10');
    expect(sent[1].subject).toBe('Your subscription to Garden care ends on 30 April 2027');
    await db.contacts.update(5, { email: '' });
    await expect(noticeEmail(id, 'ended', '')).rejects.toThrow(/no email address/);
  });
});

describe('charging a subscriber’s card', () => {
  const card = { customer: 'cus_1234567890', method: 'pm_1234567890', brand: 'visa', last4: '4242', exp: '2030-04', savedAt: '', agreed: { amount: 60, terms: '' } };
  const calls = (charged: any[]) => ({ card: async (b: any) => { charged.push(b); return { ok: true, status: 200, data: { id: 'pi_abcdefghij', amount: b.amount, date: '2027-04-01' } }; }, typed: async () => [], heard: () => syncSubs(via) });
  it('asks first whether they’ve ended it, and charges nothing if they have or nobody can say', async () => {
    const { id, path } = await joined(), charged: any[] = [];
    await db.recurringInvoices.update(id, { card });
    await makeDueInvoices('2027-04-01');
    at('2027-03-31', '20:00'); await press(path, { do: 'end' });
    at('2027-04-01');
    down = true;
    await expect(chargeCard(`rec-${id}-2027-04-01`, '2027-04-01', calls(charged))).rejects.toThrow(/couldn’t check whether they’ve ended it/);
    down = false;
    await expect(chargeCard(`rec-${id}-2027-04-01`, '2027-04-01', calls(charged))).rejects.toThrow(/ended/);
    expect(charged).toEqual([]);
  });
  it('charges when they haven’t', async () => {
    const { id } = await joined(), charged: any[] = [];
    await db.recurringInvoices.update(id, { card });
    await makeDueInvoices('2027-03-01');
    await chargeCard(`rec-${id}-2027-03-01`, '2027-03-01', calls(charged));
    expect(charged).toHaveLength(1);
  });
  it('and refuses on a computer with no relay to ask', async () => {
    const { id } = await joined();
    await db.recurringInvoices.update(id, { card }); await makeDueInvoices('2027-03-01');
    store.delete('biscuit_relay_settings');
    await expect(chargeCard(`rec-${id}-2027-03-01`, '2027-03-01', { card: async () => { throw new Error('charged'); }, typed: async () => [] })).rejects.toThrow(/Connect your relay/);
  });
});
