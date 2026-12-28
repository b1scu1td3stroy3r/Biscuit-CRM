import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Booking, calendarFile, cleanBooking, freeTimes, moment, newBooking, sayTime, dayAt } from '../packages/storage/src/booking';
import { handleBookingRequest, PER_EMAIL_DAY } from '../packages/storage/src/bookingRelay';
import { busyIn, chooseCalendar, sendBusy, settleBookings } from '../packages/storage/src/bookings';
import { db } from '../packages/storage/src/db';
import { handleRelayRequest, newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest, PER_ADDRESS } from '../packages/storage/src/formRelay';
import { line } from '../packages/storage/src/webForms';
import { applyWaitingCancels, bookingLink, collectEnquiries, newWebForm, publishForm, receive } from '../packages/storage/src/webFormStore';

const KEY = newStorageKey(), HOUR = 3_600_000;
const MON = moment('2027-01-04', 9 * 60); // a Monday, 9am
function relay() {
  const m = new Map<string, { v: string; until: number }>();
  let ms = MON - 48 * HOUR;
  const live = (k: string) => { const x = m.get(k); return x && x.until > ms ? x : undefined; };
  const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
    get: async (k) => live(k)?.v ?? null, delete: async (k) => void m.delete(k),
    put: async (k, v, o) => void m.set(k, { v, until: ms + (o?.expirationTtl ?? 1e10) * 1000 }),
    bump: async (k, ttl) => { const x = live(k), n = Number(x?.v || 0) + 1; m.set(k, { v: String(n), until: x?.until ?? ms + ttl * 1000 }); return n; },
    list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix) && live(k)).sort(); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
  } };
  const call = async (path: string, init: RequestInit = {}) => { const r = new Request(path.startsWith('http') ? path : `https://relay.test${path}`, init), s = Math.floor(ms / 1000); return (await handleBookingRequest(r, env, ms)) || (await handleFormRequest(r, env, s)) || handleRelayRequest(r, env, s); };
  const times = async (id: string) => [...(await (await call(`/b/${id}`)).text()).matchAll(/at=(\d+)/g)].map((x) => Number(x[1]));
  const token = async (id: string, at: number) => (await (await call(`/b/${id}?at=${at}`)).text()).match(/name="token" value="([^"]*)"/)?.[1] || '';
  const book = async (id: string, at: number, o: { ip?: string; extra?: object; token?: string; wait?: number } = {}) => { const t = o.token ?? (await token(id, at)); ms += o.wait ?? 3000; return call(`/b/${id}?at=${at}`, { method: 'POST', headers: { 'cf-connecting-ip': o.ip || '192.0.2.1' }, body: new URLSearchParams({ q_name: 'Pat Jones', q_email: 'pat@example.com', q_message: 'Shelves', token: t, ...o.extra } as any) }); };
  return { m, call, times, token, book, pass: (x: number) => { ms += x; }, count: (p: string) => [...m.keys()].filter((k) => k.startsWith(p) && live(k)).length, now: () => ms };
}
const store = new Map<string, string>();
let r: ReturnType<typeof relay>;
const via = ((u: string, i: any) => r.call(new URL(u).pathname, i)) as unknown as typeof fetch;
const make = (b: Partial<Booking> = {}) => publishForm({ ...newWebForm('Oak & Ember'), booking: { ...newBooking(), ...b } }, via);
const where = (res: Response) => res.headers.get('location')!;

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  await Promise.all(db.tables.map((t) => t.clear()));
  r = relay();
});
afterEach(() => vi.unstubAllGlobals());

describe('which times are free', () => {
  const b = { ...newBooking(), noticeHours: 0, aheadDays: 0, minutes: 60 };
  it('keeps to the hours, the notice, the calendar and the gaps', () => {
    const now = MON - 9 * HOUR, hours = (o: Partial<Booking>, taken: any = [], busy: any = [], at = now) => freeTimes({ ...b, ...o }, at, taken, busy).map((x) => sayTime(x));
    expect(hours({})).toEqual(['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00']);
    expect(hours({ noticeHours: 14 })).toEqual(['14:00', '15:00', '16:00']);
    expect(hours({}, [], [[MON + 1.5 * HOUR, MON + 3 * HOUR]])).toEqual(['09:00', '12:00', '13:00', '14:00', '15:00', '16:00']);
    expect(hours({ gap: 30 }, [[MON + 1.5 * HOUR, MON + 2.5 * HOUR]])).toEqual(['09:00', '12:00', '13:30', '15:00']);
    for (const k of ['holidays', 'daysOff']) expect(hours({ [k]: ['2027-01-04'] })).toEqual([]);
    expect(cleanBooking({ ...b, holidays: ['2027-01-04'], skipHolidays: false, daysOff: ['x', '2027-02-02', '2027-02-02'] }, line).booking).toMatchObject({ holidays: [], daysOff: ['2027-02-02'] });
    expect(hours({ week: Array(7).fill(null) })).toEqual([]);
  });
  it('stays at nine o’clock when the clocks change, both ways', () => {
    for (const [from, utc] of [['2027-03-26', ['09:00', '08:00']], ['2027-10-29', ['08:00', '09:00']]] as const) {
      const t = freeTimes({ ...b, aheadDays: 3, week: [[540, 600], null, null, null, [540, 600], null, null] }, moment(from, 0), [], []);
      expect(t.map((x) => [sayTime(x), new Date(x).toISOString().slice(11, 16)])).toEqual(utc.map((u) => ['09:00', u]));
    }
    expect(dayAt(moment('2027-07-01', 0))).toBe('2027-07-01');
  });
  it('refuses a set-up that can’t work, and tidies nonsense', () => {
    expect(cleanBooking({ ...b, week: [[600, 610]], where: '' }, line).problems).toHaveLength(2);
    expect(cleanBooking({ week: 'x', minutes: 1e9, gap: -5, aheadDays: 'soon' }, line).booking).toMatchObject({ minutes: 30, gap: 0, aheadDays: 21 });
    expect(cleanBooking(undefined, line)).toEqual({ problems: [] });
  });
});

describe('a booking, start to finish', () => {
  it('takes the time once, becomes a lead, and can be cancelled by the visitor', async () => {
    const f = await make(), [at] = await r.times(f.id);
    expect(at).toBe(MON);
    const done = await r.book(f.id, at);
    expect(done.status).toBe(303);
    expect(await (await r.call(where(done))).text()).toMatch(/You’re booked in[^]*Monday,? 4 January[^]*09:00 to 09:30/);
    expect(await r.times(f.id)).not.toContain(at);
    expect(where(await r.book(f.id, at, { token: 'x' }))).toMatch(/gone=1/);
    expect(JSON.stringify([...r.m])).not.toMatch(/pat@example|Shelves/);
    await collectEnquiries(via);
    expect((await db.contacts.toArray())[0]).toMatchObject({ name: 'Pat Jones', stage: 'Lead' });
    const e = (await db.enquiries.toArray())[0];
    expect(e.booking).toMatchObject({ start: new Date(at).toISOString(), where: 'We’ll phone you', link: where(done).split('?')[0] });
    const file = await (await r.call(`${e.booking!.link}?file=1`)).text();
    expect(file).toMatch(/DTSTART:20270104T090000Z\r\nDTEND:20270104T093000Z/);
    expect(await (await r.call(e.booking!.link, { method: 'POST' })).text()).toMatch(/cancelled/);
    expect((await r.call(e.booking!.link, { method: 'POST' })).status).toBe(404);
    r.pass(31_000);
    expect(await r.times(f.id)).toContain(at);
    await collectEnquiries(via);
    expect((await db.enquiries.toArray())).toEqual([expect.objectContaining({ status: 'new', booking: expect.objectContaining({ cancelledAt: expect.any(String) }) })]);
  });

  it('two people choosing the same moment: one gets it', async () => {
    const f = await make(), [at] = await r.times(f.id), [a, b] = [await r.token(f.id, at), await r.token(f.id, at)];
    const got = await Promise.all([r.book(f.id, at, { token: a, ip: '10.0.0.1' }), r.book(f.id, at, { token: b, ip: '10.0.0.2', extra: { q_email: 'sam@example.com' } })]);
    expect(got.map((x) => /new=1/.test(where(x))).sort()).toEqual([false, true]);
    expect([r.count('bk:'), r.count('fm:')]).toEqual([1, 1]);
  });

  it('a cancellation that arrives before its booking waits for it', async () => {
    const f = await make(), done = await r.book(f.id, MON);
    await r.call(where(done), { method: 'POST' });
    const list = [...r.m.entries()].filter(([k]) => k.startsWith('fm:')).map(([k]) => k), booking = r.m.get(list[0])!;
    r.m.delete(list[0]);
    await collectEnquiries(via);
    expect(await applyWaitingCancels()).toBe(0);
    r.m.set(list[0], booking);
    await collectEnquiries(via);
    expect(await applyWaitingCancels()).toBe(1);
    expect((await db.enquiries.toArray())[0].booking!.cancelledAt).toBeTruthy();
    expect(await applyWaitingCancels()).toBe(0);
  });
});

describe('what a stranger can’t do', () => {
  it('book a time that isn’t offered, or without the page', async () => {
    const f = await make();
    for (const at of [MON + 60_000, MON - 24 * HOUR, 0, NaN, Infinity]) expect(where(await r.call(`/b/${f.id}?at=${at}`)), String(at)).toMatch(/gone=1/);
    expect((await r.book(f.id, MON, { token: await r.token(f.id, MON + HOUR) })).status).toBe(400);
    expect((await r.book(f.id, MON, { wait: 0 })).status).toBe(400);
    expect((await r.book(f.id, MON, { extra: { q_email: '' } })).status).toBe(400);
    expect((await r.book(f.id, MON, { extra: { website: 'x' } })).status).toBe(200);
    expect(r.count('bk:')).toBe(0);
  });
  it('fill the week', async () => {
    const f = await make(), t = await r.times(f.id);
    for (let i = 0; i < PER_EMAIL_DAY; i++) expect((await r.book(f.id, t[i], { ip: `10.0.0.${i}` })).status).toBe(303);
    expect((await r.book(f.id, t[5], { ip: '10.0.0.9', extra: { q_email: 'PAT@example.com' } })).status).toBe(429);
    for (let i = 0; i < PER_ADDRESS; i++) await r.book(f.id, t[10 + i], { ip: '10.9.9.9', extra: { q_email: `a${i}@example.com` } });
    expect((await r.book(f.id, t[20], { ip: '10.9.9.9', extra: { q_email: 'z@example.com' } })).status).toBe(429);
  });
  it('see or cancel somebody else’s, or run anything', async () => {
    const f = await make({ where: '"><script>x</script>' }), g = await make(), a = await r.book(f.id, MON, { extra: { q_name: '<script>y</script>' } });
    const ref = where(a).split('?')[0].split('/').pop()!, forged = `${ref.split('.')[0]}.${'0'.repeat(64)}`;
    expect((await r.call(`/b/${f.id}/${forged}`, { method: 'POST' })).status).toBe(404);
    expect((await r.call(`/b/${g.id}/${ref}`, { method: 'POST' })).status).toBe(404);
    for (const p of [`/b/${f.id}`, `/b/${f.id}?at=${MON + HOUR}`, where(a)]) { const res = await r.call(p); expect(await res.text()).not.toMatch(/<script/); expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'/); }
    expect((await r.call(`/forms/${f.id}/busy`, { method: 'PUT', body: '{"busy":[]}' })).status).toBe(401);
    expect((await r.call(`/forms/${f.id}/busy`, { method: 'OPTIONS' })).status).toBe(204);
    expect(calendarFile({ id: 'i', start: MON, end: MON + 1, title: 'A\r\nATTENDEE:x;y', where: 'b,c', now: MON })).toMatch(/SUMMARY:A\\nATTENDEE:x\\;y/);
  });
  it('slip a nonsense meeting into Biscuit', async () => {
    const f = newWebForm('x'), answers = [{ key: 'name', label: 'N', value: 'A' }, { key: 'email', label: 'E', value: 'a@example.com' }];
    const e = await receive({ id: 'e1', receivedAt: '2027-01-01', body: JSON.stringify({ form: f.id, answers, booking: { start: '2027-01-01T10:00:00Z', end: '2027-01-01T11:00:00Z', where: 'x', link: 'javascript:alert(1)' } }) });
    expect(e!.booking!.link).toBe('');
    expect((await receive({ id: 'e2', receivedAt: '', body: JSON.stringify({ form: f.id, answers, booking: { start: 'x', end: 5 } }) }))!.booking).toBeUndefined();
    expect(await receive({ id: 'e3', receivedAt: '', body: JSON.stringify({ form: newWebForm('y').id, cancel: 'e1' }) })).toBeNull();
    expect((await db.enquiries.get('e1'))!.booking!.cancelledAt).toBeUndefined();
  });
});

describe('the calendar', () => {
  const google = { provider: 'google' as const, token: 't' };
  it('sends only times, and stops offering any when they’re out of date', async () => {
    const f = await make({ calendar: true });
    expect((await r.call(`/b/${f.id}`)).status).toBe(503);
    const cal = vi.fn(async (u: string, i: any) => u.includes('googleapis') ? Response.json({ items: [{ summary: 'Doctor', start: { dateTime: '2027-01-04T09:00:00Z' }, end: { dateTime: '2027-01-04T10:00:00Z' } }, { start: { date: '2027-01-05' }, end: { date: '2027-01-06' } }, { transparency: 'transparent', start: { date: '2027-01-06' }, end: { date: '2027-01-07' } }] }) : via(u, i)) as any;
    await sendBusy(f, google, cal, r.now());
    expect(cal.mock.calls[0][0]).toMatch(/fields=nextPageToken%2Citems%28start%2Cend/);
    expect(cal.mock.calls[1][1].body).toBe(JSON.stringify({ busy: [[MON, MON + HOUR], [moment('2027-01-05', 0), moment('2027-01-06', 0)]] }));
    const t = await r.times(f.id);
    expect(t[0]).toBe(MON + HOUR);
    expect(t.some((x) => dayAt(x) === '2027-01-05')).toBe(false);
    expect(t.some((x) => dayAt(x) === '2027-01-06')).toBe(true);
    r.pass(8 * 24 * HOUR);
    expect((await r.call(`/b/${f.id}`)).status).toBe(503);
  });
  it('reads Outlook in UK time, and never follows a link off Microsoft', async () => {
    const f = vi.fn(async () => Response.json({ value: [{ showAs: 'busy', start: { dateTime: '2027-07-05T09:00:00.0000000' }, end: { dateTime: '2027-07-05T10:00:00.0000000' } }, { showAs: 'free', start: { dateTime: '2027-07-05T12:00:00' }, end: { dateTime: '2027-07-05T13:00:00' } }], '@odata.nextLink': 'https://evil.test/' })) as any;
    expect((await busyIn({ provider: 'microsoft', token: 't' }, 0, 1, f)).map((x) => x.map((y) => new Date(y).toISOString()))).toEqual([['2027-07-05T08:00:00.000Z', '2027-07-05T09:00:00.000Z']]);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('adds a booking once, invites only if asked, and takes it out when it’s cancelled', async () => {
    const f = await make(); await r.book(f.id, MON); await collectEnquiries(via);
    const seen: [string, string, any][] = [], cal = (async (u: string, i: any) => { seen.push([i.method, u, i.body && JSON.parse(i.body)]); return new Response(i.method === 'DELETE' ? null : '{}', { status: i.method === 'DELETE' ? 204 : 200 }); }) as any;
    expect(await settleBookings(google, cal, r.now())).toBe(0); // not this computer's
    chooseCalendar(f.id, { provider: 'google', invite: false });
    expect([await settleBookings(google, cal, r.now()), await settleBookings(google, cal, r.now())]).toEqual([1, 0]);
    expect(seen[0]).toMatchObject(['POST', expect.stringMatching(/sendUpdates=none/), { summary: 'Meeting with Pat Jones', start: { dateTime: new Date(MON).toISOString() } }]);
    expect(seen[0][2].attendees).toBeUndefined();
    const e = (await db.enquiries.toArray())[0];
    await r.call(e.booking!.link, { method: 'POST' }); await collectEnquiries(via);
    expect(await settleBookings(google, cal, r.now())).toBe(1);
    expect(seen.at(-1)!.slice(0, 2)).toEqual(['DELETE', expect.stringContaining(e.booking!.calendarId!)]);
    expect((await db.enquiries.toArray())[0].booking!.calendarId).toBeUndefined();
  });
  it('says so when the relay is too old', async () => {
    await expect(publishForm({ ...newWebForm('Oak'), booking: newBooking() }, (async () => new Response('{"published":true}')) as any)).rejects.toThrow(/older version without bookings/);
    expect(bookingLink({ url: 'https://relay.test/f/abc' })).toBe('https://relay.test/b/abc');
  });
});
