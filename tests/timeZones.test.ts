// The clock a business keeps, whatever computer it's on and wherever its relay runs.
import 'fake-indexeddb/auto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayAt, moment, newBooking } from '../packages/storage/src/booking';
import { handleBookingRequest } from '../packages/storage/src/bookingRelay';
import { busyIn } from '../packages/storage/src/bookings';
import { syncLeaveToMicrosoftCalendar } from '../packages/storage/src/calendarSync';
import { clockHere, clockOutOfDate, CountryCode, dayHere, isZone, sayZone, setCountry, setZone, zone, ZONES, zonesFor } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { bookingForm, clockName, mailFor, sayWhen, toPublic } from '../packages/storage/src/happenings';
import { newHappening, publishHappening, saveHappening } from '../packages/storage/src/happeningStore';
import { chooseCountry, chooseZone, settleHome, ZONE_NEW } from '../packages/storage/src/homeCurrencyStore';
import { setHome } from '../packages/storage/src/homeCurrency';
import { shiftHours, shiftWarnings, startsAt } from '../packages/storage/src/rota';
import { sendZone, takeZone } from '../packages/storage/src/sync/homeCurrencySync';
import { afterMinutes, openMinutes, showDue, startingTargets } from '../packages/storage/src/ticketTargets';
import { newWebForm, publishForm } from '../packages/storage/src/webFormStore';

const KEY = newStorageKey(), HOUR = 3_600_000, store = new Map<string, string>();
const be = (c: CountryCode | null, z: string | null = null) => { setCountry(c); setZone(z); };
const utc = (n: number) => new Date(n).toISOString().slice(0, 16);
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  await Promise.all(db.tables.map((t) => t.clear()));
});
afterEach(() => { be(null); setHome('GBP'); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the clock', () => {
  it('is the country’s first unless another’s chosen, and every one listed is real', () => {
    expect(zone()).toBe('Europe/London');
    for (const [c, list] of Object.entries(ZONES)) { be(c as CountryCode); expect([zone(), list.every((z) => isZone(z.id))]).toEqual([list[0].id, true]); }
    for (const x of ['', 'Mars/Base', '../x', 'EST5EDT4;x', null, 5]) expect(isZone(x)).toBe(false);
    expect([sayZone('Asia/Dubai'), sayZone('America/New_York'), zonesFor('XX')[0].id]).toEqual(['Dubai time', 'Eastern time', 'Europe/London']);
    be('US', 'Pacific/Honolulu'); expect(zone()).toBe('Pacific/Honolulu');
  });
  it('decides what day it is', () => {
    const t = '2026-12-28T20:30:00Z'; // half past nine on the 29th in Auckland
    expect(dayHere(t)).toBe('2026-12-28');
    be('NZ'); expect(dayHere(t)).toBe('2026-12-29');
    be('US', 'America/Los_Angeles'); expect(dayHere('2026-12-29T03:00:00Z')).toBe('2026-12-28');
  });
  it('turns a date and time into the right moment, summer and winter', () => {
    be('NZ'); expect([utc(moment('2027-01-04', 540)), utc(moment('2027-07-05', 540))]).toEqual(['2027-01-03T20:00', '2027-07-04T21:00']);
    be('AU', 'Australia/Brisbane'); expect(utc(moment('2027-01-04', 540))).toBe('2027-01-03T23:00');
    be('AU', 'Australia/Adelaide'); expect(utc(moment('2027-01-04', 540))).toBe('2027-01-03T22:30');
    be('US'); expect([utc(moment('2027-01-04', 540)), utc(moment('2027-07-05', 540)), dayAt(moment('2027-03-14', 0))]).toEqual(['2027-01-04T14:00', '2027-07-05T13:00', '2027-03-14']);
  });
  it('knows when a browser hasn’t heard that a province stopped changing its clocks', () => {
    const real = Date.prototype.toLocaleTimeString;
    for (const [at, old] of [['05:00', false], ['04:00', true]] as const) { Date.prototype.toLocaleTimeString = () => at; try { expect(clockOutOfDate('America/Vancouver')).toBe(old); } finally { Date.prototype.toLocaleTimeString = real; } }
    expect(clockOutOfDate('America/Toronto')).toBe(false);
  });
});

describe('rotas and tickets', () => {
  const shift = (date: string, start: string, end: string) => ({ id: 'a', employeeId: 1, date, start, end, breakMinutes: 0 }) as any;
  it('a shift is on the business’s clock, and a night when it changes is the right length', () => {
    be('US'); expect([utc(startsAt(shift('2027-01-04', '09:00', '17:00'))), shiftHours(shift('2027-03-13', '22:00', '06:00')), shiftHours(shift('2027-11-06', '22:00', '06:00'))]).toEqual(['2027-01-04T14:00', 7, 9]);
    be('AU', 'Australia/Brisbane'); expect(shiftHours(shift('2027-04-03', '22:00', '06:00'))).toBe(8);
  });
  it('UK working time rules are only for the UK', () => {
    const long = shift('2027-01-04', '08:00', '18:00');
    expect(shiftWarnings(long, [], undefined, []).join()).toMatch(/20 minutes/);
    be('US'); expect(shiftWarnings(long, [], undefined, [])).toEqual([]);
  });
  it('ticket hours are the business’s, not the computer’s', () => {
    be('NZ'); const T = startingTargets('2027-01-01T00:00:00Z'), none = new Set<string>(), at = (d: string, h: number) => moment(d, h * 60);
    expect(openMinutes(at('2027-01-08', 16), at('2027-01-11', 10), T, none)).toBe(120); // Friday 4pm to Monday 10am
    expect(afterMinutes(at('2027-01-08', 16), 120, T, none)).toBe(at('2027-01-11', 10));
    expect(afterMinutes(at('2027-01-08', 16), 120, T, new Set(['2027-01-11']))).toBe(at('2027-01-12', 10));
    expect([showDue(at('2027-01-11', 10), at('2027-01-11', 1)), showDue(at('2027-01-12', 10), at('2027-01-11', 23))].map((x) => x.split(' ')[0])).toEqual(['today', 'tomorrow']);
  });
});

/** A relay, which has no company: whatever it says has to come with the page. */
function relay(ms: number, old = false) {
  const m = new Map<string, string>(), puts: string[] = [];
  const env = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
    get: async (k: string) => m.get(k) ?? null, delete: async (k: string) => void m.delete(k), put: async (k: string, v: string) => void m.set(k, v),
    bump: async (k: string) => { const n = Number(m.get(k) || 0) + 1; m.set(k, String(n)); return n; },
    list: async ({ prefix }: any) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  } } as unknown as FormEnv;
  const call = async (path: string, init: RequestInit = {}) => {
    const was = clockHere(); be(null);
    try { const r = new Request(`https://relay.test${path}`, init); return ((await handleBookingRequest(r, env, ms)) || (await handleFormRequest(r, env, Math.floor(ms / 1000))))!; }
    finally { be((was.country as CountryCode) ?? null, was.zone ?? null); }
  };
  const via = (async (u: string, i: any) => { const p = new URL(u).pathname; if (i?.method === 'PUT') puts.push(p); const r = await call(p, i); if (!old || p !== '/visits') return r; const { zones: _, ...rest } = await r.json(); return Response.json(rest); }) as any;
  return { call, via, puts, m };
}

describe('booking pages', () => {
  const now = Date.parse('2027-01-02T00:00:00Z');
  const form = () => ({ ...newWebForm('Kiwi Kitchens'), booking: { ...newBooking(), noticeHours: 0, aheadDays: 3, minutes: 60 as const } });
  it('offer the business’s hours, and say whose time they are', async () => {
    be('NZ'); const r = relay(now), f = await publishForm(form(), r.via);
    const page = await (await r.call(`/b/${f.id}`)).text(), at = Number(page.match(/at=(\d+)/)![1]);
    expect(utc(at)).toBe('2027-01-03T20:00'); // nine on Monday morning in Auckland
    expect(page).toContain('Times are New Zealand time.'); expect(page).toMatch(/Monday,? 4 January/); expect(page).not.toContain('UK time');
    const ask = await (await r.call(`/b/${f.id}?at=${at}`)).text(); expect(ask).toContain('60 minutes, New Zealand time.');
    // A booking still says so once the page it came from has been taken down.
    const token = ask.match(/name="token" value="([^"]*)"/)![1], later = relay(now + 5000); r.m.forEach((v, k) => later.m.set(k, v));
    const done = await later.call(`/b/${f.id}?at=${at}`, { method: 'POST', headers: { 'cf-connecting-ip': '192.0.2.1' }, body: new URLSearchParams({ token, q_name: 'Pat', q_email: 'pat@example.com' }) });
    expect(done.status).toBe(303); await later.m.delete(`form:${f.id}`);
    expect(await (await later.call(done.headers.get('location')!.replace('https://relay.test', ''))).text()).toMatch(/9:00.*\(New Zealand time\)/i);
  });
  it('say times the American way in America', async () => {
    be('US', 'America/Chicago'); const r = relay(now), f = await publishForm(form(), r.via), page = await (await r.call(`/b/${f.id}`)).text();
    expect(page).toContain('Monday, January 4'); expect(page).toMatch(/09:00\sAM/); expect(page).toContain('Times are Central time.');
  });
  it('don’t go live on a relay that would offer UK times', async () => {
    be('NZ'); const r = relay(now, true);
    await expect(publishForm(form(), r.via)).rejects.toThrow(/only knows UK time/);
    expect([r.puts, await db.webForms.count()]).toEqual([[], 0]);
    await expect(publishForm({ ...form(), booking: undefined }, r.via)).resolves.toBeTruthy(); // a plain form has no times
    be(null); await publishForm(form(), r.via); expect(r.puts).toHaveLength(2); // and the UK carries on as it was
    expect(JSON.parse(r.m.get([...r.m.keys()].filter((k) => k.startsWith('form:')).at(-1)!)!).booking.zone).toBeUndefined();
  });
});

describe('events', () => {
  const event = async () => ({ ...(await newHappening()), title: 'Open day', where: 'The shed', business: 'Kiwi', day: '2027-06-12', from: '10:00', to: '12:00', places: 5, most: 2 });
  it('happen, and are said, on the business’s clock', async () => {
    be('AU', 'Australia/Perth'); const p = toPublic(await event()); be(null);
    expect([utc(p.start), clockName(p), sayWhen(p.start, p.end, p)]).toEqual(['2027-06-12T02:00', 'Perth time', expect.stringMatching(/^Saturday 12 June 2027.*10:00/)]);
    expect(bookingForm(p, []).intro).toContain('(Perth time)');
    be('AU', 'Australia/Perth'); for (const k of ['booked', 'place', 'soon', 'changed'] as const) for (const price of [0, 500]) expect(mailFor({ price }, k).text).toContain('{when} (Perth time)');
    be(null); expect(mailFor({ price: 0 }, 'booked').text).toContain('(UK time)');
  });
  it('don’t go on an old relay either', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-06-01T09:00:00Z') });
    be('NZ'); const h = await saveHappening(await event()), asked: string[] = [];
    await expect(publishHappening(h.id, (async (u: string, i: any) => { asked.push(`${i.method} ${new URL(u).pathname}`); return Response.json({}); }) as any)).rejects.toThrow(/only knows UK time/);
    expect(asked).toEqual(['GET /visits']);
  });
});

describe('Outlook', () => {
  it('is read in UTC outside the UK, with days off kept to the business’s own day', async () => {
    be('NZ'); const f = vi.fn(async (..._: any[]) => Response.json({ value: [{ showAs: 'busy', start: { dateTime: '2027-07-05T09:00:00.0000000' }, end: { dateTime: '2027-07-05T10:00:00.0000000' } }, { showAs: 'oof', isAllDay: true, start: { dateTime: '2027-07-06T00:00:00' }, end: { dateTime: '2027-07-07T00:00:00' } }] }));
    expect((await busyIn({ provider: 'microsoft', token: 't' }, 0, 1, f as any)).map((x) => x.map(utc))).toEqual([['2027-07-05T09:00', '2027-07-05T10:00'], ['2027-07-05T12:00', '2027-07-06T12:00']]);
    expect(f.mock.calls[0][1].headers.Prefer).toBe('outlook.timezone="UTC"');
  });
  it('gets leave at the right hours', async () => {
    const sent: any[] = []; vi.stubGlobal('fetch', async (_: string, i: any) => { sent.push(JSON.parse(i.body)); return Response.json({ id: 'x' }); });
    const leave = { employeeName: 'A', startDate: '2027-01-04', endDate: '2027-01-05' } as any;
    await syncLeaveToMicrosoftCalendar('t', leave); be('US'); await syncLeaveToMicrosoftCalendar('t', leave);
    expect(sent.map((s) => [s.start, s.end])).toEqual([[{ dateTime: '2027-01-04T09:00:00', timeZone: 'Europe/London' }, { dateTime: '2027-01-05T17:30:00', timeZone: 'Europe/London' }], [{ dateTime: '2027-01-04T14:00:00', timeZone: 'UTC' }, { dateTime: '2027-01-05T22:30:00', timeZone: 'UTC' }]]);
  });
});

describe('choosing it', () => {
  it('is kept, can change once there are amounts, and follows a restored backup', async () => {
    await chooseCountry('US', 'USD', 'America/Denver');
    expect([zone(), store.get('biscuit_home_zone'), store.get(ZONE_NEW)]).toEqual(['America/Denver', 'America/Denver', '1']);
    await db.journalEntries.add({ amount: 1 } as any);
    await chooseZone('America/Chicago'); expect(zone()).toBe('America/Chicago');
    await expect(chooseZone('Mars/Base')).rejects.toThrow(/time zone/);
    await db.settings.put({ key: 'biscuit_home_zone', value: { zone: 'America/Phoenix' }, updatedAt: '' } as any);
    expect([await settleHome(), zone(), await settleHome()]).toEqual([true, 'America/Phoenix', false]);
  });
  it('a team has one, and the last one chosen wins', async () => {
    const space = new Map<string, any>(), engine = { get: (id: string) => space.get(id), put: (spaceId: string, _: string, id: string, data: any) => space.set(id, { spaceId, data }), list: () => [...space.values()] } as any;
    be('US'); sendZone(engine, 'co'); expect(space.size).toBe(0); // nobody's chosen
    await chooseZone('America/Denver'); sendZone(engine, 'co');
    expect([[...space.values()][0].data, store.has(ZONE_NEW)]).toEqual([{ currency: 'GBP', country: 'US', zone: 'America/Denver' }, false]);
    be('US'); await takeZone(engine, 'co'); expect([zone(), ((await db.settings.get('biscuit_home_zone')) as any).value.zone]).toEqual(['America/Denver', 'America/Denver']);
    [...space.values()][0].data.zone = 'Nowhere/Here'; await takeZone(engine, 'co'); expect(zone()).toBe('America/Denver');
  });
});

/** If this fails for something you've added, use zone() or dayHere() from country.ts. If it's only ever about the UK, add it here and say why. */
const LONDON = new Set(['country.ts', 'bookings.ts', 'calendarSync.ts', 'visits.ts', 'MarketingResults.tsx', 'Funnels.tsx', 'portalHtml.ts', 'PortalSigning.tsx', 'subscriptions.ts', 'Companies.tsx']); // the portal and subscriptions only work in pounds; visits are counted in UK days by relays that don't know whose they are
it('nothing else goes by UK time, or by the day in UTC', () => {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
  const bad = [...files('components'), ...files('packages/storage/src')].filter((f) => /\.tsx?$/.test(f)).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => ((/Europe\/London/.test(l) && !LONDON.has(f.split(/[\\/]/).pop()!)) || /new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/.test(l) ? [`${f}:${i + 1}`] : [])));
  expect(bad).toEqual([]);
});
