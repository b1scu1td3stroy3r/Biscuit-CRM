import 'fake-indexeddb/auto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { handleHappeningRequest, HappeningEnv, PER_EMAIL_DAY } from '../packages/storage/src/happeningRelay';
import { cleanHappening, deleteFrom, fillMail, Happening, howFull, placeFor, sayWhen, toPublic, upcoming } from '../packages/storage/src/happenings';
import { ObjectStorage, RelayStore } from '../packages/storage/src/relayStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const mail = vi.hoisted(() => ({ sent: [] as any[], fail: new Set<string>() }));
vi.mock('../packages/storage/src/mailer', async (real) => ({ ...(await real<any>()), sendMail: async (m: any) => { if (mail.fail.has(m.to[0]) || mail.fail.has('*')) throw new Error('Mailbox full.'); mail.sent.push(m); return { provider: 'google' }; } }));
import { addGuest, cancelHappening, deleteHappening, givePlace, guestLink, newHappening, publishHappening, removeGuest, saveHappening, setCame, syncAllGuests, syncGuests, tidyGuests, writeToGuests } from '../packages/storage/src/happeningStore';

// Real SQLite, as on Cloudflare. Node has it built in from version 22.
const sqlite = (() => { try { return createRequire(import.meta.url)('node:sqlite'); } catch { return null; } })();
const KEY = newStorageKey(), store = new Map<string, string>();
let ms = 0, env: HappeningEnv, dbs: any, down = false;
const call = async (path: string, init: RequestInit = {}) => (await handleHappeningRequest(new Request(path.startsWith('http') ? path : `https://relay.test${path}`, init), env, ms))!;
const via = (async (u: string, i: any) => { if (down) throw new TypeError('offline'); return call(u, i); }) as unknown as typeof fetch;
const text = async (r: Response) => (await r.text()).replace(/<style>[^]*<\/style>/, '');
const make = async (x: Partial<Happening> = {}) => { const h = await saveHappening({ ...(await newHappening()), title: 'Open day', about: 'Come and see.', where: 'The Workshop, Leeds', day: '2027-06-12', from: '10:00', to: '12:00', places: 5, most: 4, business: 'Oak & Co', ...x }); return publishHappening(h.id, via); };
const token = async (id: string) => (await (await call(`/e/${id}`)).text()).match(/name="token" value="([^"]*)"/)?.[1] ?? '';
let who = 0;
const book = async (id: string, n = 1, x: Record<string, string> = {}, t?: string) => { const pass = t ?? (await token(id)); ms += 3000; who++; return call(`/e/${id}`, { method: 'POST', headers: { 'cf-connecting-ip': `192.0.2.${who % 250}` }, body: new URLSearchParams({ q_name: `Pat ${who}`, q_email: `p${who}@example.com`, q_many: String(n), token: pass, ...x }) }); };
const guests = async (id: string) => (await db.guests.where('eventId').equals(id).toArray()).sort((a, b) => a.at.localeCompare(b.at));
const rows = (p: string) => dbs.prepare('SELECT key, value, expires FROM items WHERE key LIKE ? ORDER BY key').all(`${p}%`);

beforeEach(async () => {
  store.clear(); mail.sent.length = 0; mail.fail.clear(); who = 0; down = false;
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-06-01T09:00:00Z') }); ms = Date.now();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  await Promise.all(db.tables.map((t) => t.clear()));
  if (sqlite) { dbs = new sqlite.DatabaseSync(':memory:'); let alarm: number | null = null; const s: ObjectStorage = { sql: { exec: (q, ...v) => { const p = dbs.prepare(q), out = /^SELECT/.test(q) ? p.all(...v) : (p.run(...v), []); return { toArray: () => out }; } }, getAlarm: async () => alarm, setAlarm: async (a) => { alarm = a; } }; env = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: new RelayStore(s, () => ms) }; }
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('what an event has to have', () => {
  const ok = { title: 'T', where: 'W', business: 'B', start: 2e12, end: 2e12 + 1, closes: 2e12, places: 5, most: 2 }, bad = (x: object, now = 1.99e12) => cleanHappening({ ...ok, ...x }, now).problems.join(' ');
  it('is checked', () => {
    expect(bad({})).toBe('');
    for (const [x, m] of [[{ title: ' ' }, /name/], [{ where: '' }, /where/], [{ business: '' }, /business/], [{ start: NaN }, /start/], [{ end: 2e12 }, /ends before/], [{ closes: 2e12 + 1 }, /booking stops/], [{ places: 0 }, /how many/], [{ places: 1001 }, /1,000/], [{ most: 11 }, /up to 10/], [{ most: 6 }, /more places than/], [{ privacyUrl: 'http://x' }, /https/], [{ places: '5' }, /how many/]] as const) expect(bad(x), JSON.stringify(x)).toMatch(m);
    expect(bad({}, 2e12 + 2)).toMatch(/past/); expect(bad({}, 1.9e12)).toMatch(/two years/);
  });
  it('uses UK time, summer and winter, and can go past midnight', async () => {
    const h = { ...(await newHappening()), day: '2027-06-12', from: '19:00', to: '01:00', endDay: '2027-06-13', closeHours: 2 }, p = toPublic(h);
    expect(new Date(p.start).toISOString()).toBe('2027-06-12T18:00:00.000Z'); expect(p.closes).toBe(p.start - 7_200_000);
    expect(sayWhen(p.start, p.end)).toBe('Saturday 12 June 2027, 19:00, to Sunday 13 June 2027, 01:00');
    expect(sayWhen(toPublic({ ...h, day: '2027-01-12', endDay: '', from: '10:00', to: '11:00' }).start, toPublic({ ...h, day: '2027-01-12', endDay: '', from: '10:00', to: '11:00' }).end)).toBe('Tuesday 12 January 2027, 10:00 to 11:00');
    expect(upcoming(h, Date.parse('2027-06-12T23:59:00Z'))).toBe(true); expect(upcoming(h, Date.parse('2027-06-13T00:00:00Z'))).toBe(false);
  });
  it('puts new people behind anyone waiting', () => {
    const e = { places: 5, waiting: true }, held = [{ n: 3, s: 'in' as const }];
    expect(placeFor(e, held, 2)).toBe('in'); expect(placeFor(e, held, 3)).toBe('wait'); expect(placeFor({ ...e, waiting: false }, held, 3)).toBe('full');
    expect(placeFor(e, [...held, { n: 4, s: 'wait' }], 1)).toBe('wait'); expect(placeFor(e, Array(200).fill({ n: 1, s: 'wait' }), 1)).toBe('full');
    expect(howFull(e, held)).toBe('2 places left.'); expect(howFull({ places: 50, waiting: true }, held)).toBe('There are places left.');
    expect(howFull(e, [...held, { n: 4, s: 'wait' }])).toMatch(/waiting list/);
  });
  it('fills in an email once, so nobody’s name can pull anything else in', () => { expect(fillMail('{name} {link} {x}', { name: '{link}', link: 'L' })).toBe('{link} L {x}'); });
  it('keeps names for as long as it said', () => { expect(deleteFrom({ day: '2027-11-30', endDay: '', keepMonths: 3 })).toBe('2028-02-29'); expect(SYNCED_TABLES.filter((t) => ['happenings', 'guests'].includes(t.table))).toHaveLength(2); });
});

describe.skipIf(!sqlite)('booking', () => {
  it('works from start to finish: booked, calendar, cancelled', async () => {
    const h = await make(), page = await text(await call(`/e/${h.id}`));
    expect(h.url).toBe(`https://relay.test/e/${h.id}`); expect(page).toContain('Saturday 12 June 2027, 10:00 to 12:00 (UK time)'); expect(page).toContain('5 places left.'); expect(page).toContain('Oak &amp; Co');
    const r = await book(h.id, 3, { q_message: 'By bus' }); expect(r.status).toBe(303);
    const mine = r.headers.get('location')!, own = await text(await call(mine)); expect(own).toContain('You’re booked in'); expect(own).toContain('You have 3 places.');
    const ics = await (await call(`${mine.split('?')[0]}?file=1`)).text(); expect(ics).toContain('DTSTART:20270612T090000Z'); expect(ics).toContain('SUMMARY:Open day');
    expect(await text(await call(`/e/${h.id}`))).toContain('2 places left.');
    await syncGuests(h.id, via); expect(await guests(h.id)).toMatchObject([{ name: 'Pat 1', email: 'p1@example.com', n: 3, state: 'in', note: 'By bus' }]);
    expect(mine.split('?')[0]).toBe(await guestLink(h, (await guests(h.id))[0].id, KEY));
    expect(await text(await call(mine, { method: 'POST' }))).toContain('cancelled'); expect((await call(mine)).status).toBe(404);
    await syncGuests(h.id, via); expect((await guests(h.id))[0].state).toBe('gone'); expect(await text(await call(`/e/${h.id}`))).toContain('5 places left.');
  });
  it('50 people at once for the last 5 places: 5 get one, and nobody’s lost', async () => {
    const h = await make({ most: 1 }), t = await Promise.all(Array.from({ length: 50 }, () => token(h.id)));
    ms += 3000;
    const got = await Promise.all(t.map((x, i) => call(`/e/${h.id}`, { method: 'POST', headers: { 'cf-connecting-ip': `198.51.100.${i}` }, body: new URLSearchParams({ q_name: `N${i}`, q_email: `n${i}@example.com`, token: x }) })));
    expect(got.every((r) => r.status === 303)).toBe(true);
    await syncGuests(h.id, via); const g = await guests(h.id);
    expect(g.filter((x) => x.state === 'in')).toHaveLength(5); expect(g.filter((x) => x.state === 'wait')).toHaveLength(45);
    const none = await make({ most: 1, waiting: false }), u = await Promise.all(Array.from({ length: 50 }, () => token(none.id))); ms += 3000;
    const r = await Promise.all(u.map((x, i) => call(`/e/${none.id}`, { method: 'POST', headers: { 'cf-connecting-ip': `203.0.113.${i}` }, body: new URLSearchParams({ q_name: `N${i}`, q_email: `n${i}@example.com`, token: x }) })));
    expect(r.filter((x) => x.status === 303)).toHaveLength(5); expect(r.filter((x) => x.status === 409)).toHaveLength(45);
    expect(await text(await call(`/e/${none.id}`))).toContain('Sorry, it’s full.');
  });
  it('the waiting list goes in order of who you say, and only if there’s room', async () => {
    const h = await make({ places: 2, most: 2 });
    await book(h.id, 2); const w = await book(h.id, 2); await book(h.id, 1);
    expect(await text(await call(w.headers.get('location')!))).toMatch(/waiting list[^]*You’ve asked for 2 places/); expect((await (await call(`${w.headers.get('location')!.split('?')[0]}?file=1`)).text())).not.toContain('VCALENDAR');
    await syncGuests(h.id, via); let [a, b, c] = await guests(h.id); expect([a, b, c].map((g) => g.state)).toEqual(['in', 'wait', 'wait']);
    await expect(givePlace(c, via)).rejects.toThrow(/no places left/);
    await removeGuest(a, via); await givePlace(c, via); await expect(givePlace(b, via)).rejects.toThrow(/Only 1 place left/);
    [a, b, c] = await guests(h.id); expect([a, b, c].map((g) => g.state)).toEqual(['gone', 'wait', 'in']);
    // What's kept only here stays when the relay's part changes.
    await setCame(b.id, true); dbs.prepare("UPDATE items SET value = replace(value, '\"n\":2', '\"n\":1') WHERE key LIKE 'hg:%'").run(); await syncGuests(h.id, via); expect((await guests(h.id))[1]).toMatchObject({ n: 1, came: true }); dbs.prepare("UPDATE items SET value = replace(value, '\"s\":\"wait\"', '\"s\":\"wait\"') WHERE key LIKE 'hg:%'").run();
    await removeGuest(b, via); await expect(givePlace(b, via)).rejects.toThrow(/cancelled/);
  });
  it('refuses what it should', async () => {
    const h = await make({ most: 2 }), t = await token(h.id);
    expect((await book(h.id, 3)).status).toBe(400); expect((await book(h.id, 1, { q_email: 'nope' })).status).toBe(400); expect((await book(h.id, 1, {}, 'x')).status).toBe(400);
    expect(await text(await book(h.id, 1, { website: 'x' }))).toContain('booked in'); expect(rows('hg:')).toHaveLength(0);
    expect((await book(h.id, 1, {}, t)).status).toBe(303); expect(await text(await book(h.id, 1, {}, t))).toContain('already have this one'); expect(rows('hg:')).toHaveLength(1);
    for (let i = 0; i < PER_EMAIL_DAY; i++) await book(h.id, 1, { q_email: 'same@example.com' }); expect((await book(h.id, 1, { q_email: 'SAME@example.com' })).status).toBe(429);
    const other = await make(), mine = (await book(other.id)).headers.get('location')!.split('?')[0];
    expect((await call(mine.replace(other.id, h.id))).status).toBe(404); expect((await call(`${mine.slice(0, -1)}${mine.endsWith('0') ? '1' : '0'}`)).status).toBe(404);
    expect((await call('/e/nope')).status).toBe(404); expect(await call('/f/x').catch(() => null)).toBeNull();
    for (const [m, p] of [['GET', ''], ['PUT', ''], ['DELETE', ''], ['POST', `/${mine.split('/').pop()!.split('.')[0]}`]]) expect((await call(`/happenings/${other.id}${p}`, { method: m, ...(m === 'PUT' || m === 'POST' ? { body: '{}' } : {}), headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
  });
  it('limits one address, and one event a day', async () => {
    const h = await make({ places: 400 }), ip = { 'cf-connecting-ip': '2001:db8::1' }, go = async (i: number) => { const t = await token(h.id); ms += 3000; return (await call(`/e/${h.id}`, { method: 'POST', headers: ip, body: new URLSearchParams({ q_name: 'A', q_email: `a${i}@example.com`, q_many: '1', token: t }) })).status; };
    for (let i = 0; i < 5; i++) expect(await go(i)).toBe(303); expect(await go(9)).toBe(429);
    await env.RELAY_KV.put(`fday:${h.id}`, '399', { expirationTtl: 999 }); expect((await book(h.id)).status).toBe(303); expect((await book(h.id)).status).toBe(503);
  });
  it('a booking that’s run out doesn’t take up a place, even before it’s cleared away', async () => {
    const h = await make({ places: 1, most: 1 }); await book(h.id); dbs.prepare("UPDATE items SET expires = 1 WHERE key LIKE 'hg:%'").run();
    await book(h.id); await syncGuests(h.id, via); expect((await guests(h.id)).map((g) => g.state)).toEqual(['in']);
  });
  it('shows words, never code, and can’t be read from the relay’s storage', async () => {
    const X = '<script>alert(1)</script>', h = await make({ title: X, about: X, where: X, business: X });
    await book(h.id, 1, { q_name: `SECRET ${X}`, q_email: 'secret@example.com', q_message: 'SECRETNOTE' });
    expect(await (await call(`/e/${h.id}`)).text()).not.toContain('<script'); const r = await call(`/e/${h.id}`); expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(JSON.stringify(rows(''))).not.toMatch(/secret/i);
  });
  it('closes on time, says when it’s over or cancelled, and forgets after 30 days', async () => {
    const h = await make({ closeHours: 24 }), t = await token(h.id), mine = (await book(h.id)).headers.get('location')!, start = toPublic(h).start;
    ms = start - 23 * 3_600_000; expect(await text(await call(`/e/${h.id}`))).toContain('Booking has closed'); expect(t).toBeTruthy(); expect((await call(mine)).status).toBe(200);
    ms = start + 3 * 3_600_000; expect(await text(await call(`/e/${h.id}`))).toContain('has been'); expect((await call(mine, { method: 'POST' })).status).toBe(409);
    ms = start + 31 * 86_400_000; expect((await call(`/e/${h.id}`)).status).toBe(404); expect((await call(mine)).status).toBe(404);
  });
  it('someone booking as it’s cancelled or closed doesn’t get in', async () => {
    const h = await make(), t = await token(h.id); ms += 3000;
    const slow = call(`/e/${h.id}`, { method: 'POST', body: new URLSearchParams({ q_name: 'A', q_email: 'a@example.com', q_many: '1', token: t }) });
    dbs.prepare('UPDATE items SET value = ? WHERE key = ?').run(JSON.stringify({ ...toPublic(h), cancelled: true }), `hp:${h.id}`);
    expect((await slow).status).not.toBe(303); expect(rows('hg:')).toHaveLength(0);
    // The page was opened in time, but booking closed while it was being sent.
    const real = env.RELAY_KV.bump.bind(env.RELAY_KV), k = await make(), u = await token(k.id); ms += 3000;
    env.RELAY_KV.bump = async (a, b) => { dbs.prepare('UPDATE items SET value = ? WHERE key = ?').run(JSON.stringify({ ...toPublic(k), closes: ms - 1 }), `hp:${k.id}`); return real(a, b); };
    expect((await call(`/e/${k.id}`, { method: 'POST', body: new URLSearchParams({ q_name: 'A', q_email: 'a@example.com', q_many: '1', token: u }) })).status).toBe(409); expect(rows('hg:')).toHaveLength(0);
  });
});

describe.skipIf(!sqlite)('in Biscuit', () => {
  it('changes go to the page, and can’t leave people without a place', async () => {
    let h = await make(); await book(h.id, 4);
    h = await saveHappening({ ...h, places: 3, most: 2 }); await expect(publishHappening(h.id, via)).rejects.toThrow(/4 places are booked already/);
    h = await saveHappening({ ...h, places: 4, day: '2027-07-12' }); await publishHappening(h.id, via);
    expect(rows('hg:')[0].expires).toBe(ms + Math.ceil((toPublic(h).end - ms) / 1000) * 1000 + 30 * 86_400_000);
    await expect(saveHappening({ ...h, updatedAt: 'old' })).rejects.toThrow(/Someone else/);
  });
  it('adds someone who rang, if there’s room', async () => {
    const h = await make(), g = { name: 'Val', email: '', phone: '0113 496 0000', note: '', n: 4 };
    await addGuest(h.id, g, via); expect(await guests(h.id)).toMatchObject([{ name: 'Val', n: 4, hand: true, state: 'in' }]);
    await expect(addGuest(h.id, { ...g, n: 2 }, via)).rejects.toThrow(/Only 1 place left/); await expect(addGuest(h.id, { ...g, name: ' ' }, via)).rejects.toThrow(/name/); await expect(addGuest(h.id, { ...g, email: 'x' }, via)).rejects.toThrow(/email/);
  });
  it('keeps ticks from the door, works with no signal, and nothing’s lost if the relay can’t be reached', async () => {
    const h = await make(); await book(h.id); await syncGuests(h.id, via); const [g] = await guests(h.id);
    down = true; await setCame(g.id, true); await syncAllGuests(via); await expect(syncGuests(h.id, via)).rejects.toThrow(/reach your relay/); expect(await guests(h.id)).toMatchObject([{ came: true, state: 'in' }]);
    down = false; await book(h.id); await syncAllGuests(via); expect((await guests(h.id)).map((x) => !!x.came)).toEqual([true, false]);
    const was = (await guests(h.id))[0].updatedAt; expect(await syncGuests(h.id, via)).toBe(0); expect((await guests(h.id))[0].updatedAt).toBe(was);
    // A booking this computer can't open is still a booking.
    dbs.prepare("UPDATE items SET value = replace(value, '\"iv\":\"', '\"iv\":\"AAAA') WHERE key LIKE 'hg:%'").run(); await syncGuests(h.id, via); expect((await guests(h.id)).every((x) => x.state === 'in')).toBe(true);
  });
  it('writes to each person once, with their own link', async () => {
    const h = await make({ places: 5, most: 2 }); await book(h.id, 2); await book(h.id); await addGuest(h.id, { name: 'No Email', email: '', phone: '', note: '', n: 1 }, via);
    const all = await guests(h.id), ids = all.map((g) => g.id), send = (more = '') => writeToGuests(h.id, ids, 'Hi {name}', `{places} {link}${more}`, undefined, via);
    mail.fail.add('p2@example.com'); expect(await send()).toEqual({ sent: 1, already: 0, failed: ['Pat 2'] }); mail.fail.clear();
    const two = await Promise.all([send(), send()]); expect(two[0].sent + two[1].sent).toBe(1); expect(mail.sent.map((m) => m.to)).toEqual([['p1@example.com'], ['p2@example.com']]);
    expect(mail.sent[0]).toMatchObject({ subject: 'Hi Pat', text: `2 places ${await guestLink(h, all[0].id, KEY)}` }); expect((await call(mail.sent[0].text.split(' ')[2])).status).toBe(200);
    // Opened again another day, with the same words: nobody gets it twice.
    expect(await send()).toEqual({ sent: 0, already: 2, failed: [] });
    // The day changed, so the same message says something new.
    const say = () => writeToGuests(h.id, ids, 'A change', 'It’s now {when}', undefined, via);
    expect((await say()).sent).toBe(2); await db.happenings.update(h.id, { from: '11:30' }); expect((await say()).sent).toBe(2); expect((await say()).sent).toBe(0);
    expect((await send('!')).sent).toBe(2);
    await removeGuest(all[0], via); expect((await send('?')).sent).toBe(1);
    await expect(writeToGuests(h.id, ids, ' ', 'x')).rejects.toThrow(/subject/); store.delete('biscuit_relay_settings'); await expect(send('.')).rejects.toThrow(/links/);
  });
  it('stops if the mailbox does', async () => { const h = await make(); for (let i = 0; i < 5; i++) await book(h.id); await syncGuests(h.id, via); mail.fail.add('*'); const r = await writeToGuests(h.id, (await guests(h.id)).map((g) => g.id), 'a', 'b'); expect(r).toMatchObject({ sent: 0, stopped: 'Mailbox full.' }); expect(r.failed).toHaveLength(3); });
  it('cancelling tells every page, and keeps the list', async () => {
    const h = await make(), mine = (await book(h.id)).headers.get('location')!; await syncGuests(h.id, via);
    await expect(deleteHappening(h.id, via)).rejects.toThrow(/Cancel the event first/);
    // Even with a change here that the page couldn't take.
    await saveHappening({ ...(await db.happenings.get(h.id))!, places: 0, day: '' });
    await cancelHappening(h.id, via); expect(await text(await call(`/e/${h.id}`))).toContain('cancelled'); expect(await text(await call(`/e/${h.id}`))).toContain('12 June 2027'); expect(await text(await call(mine))).toContain('This event is cancelled');
    await syncGuests(h.id, via); expect((await guests(h.id))[0].state).toBe('in');
    expect((await saveHappening({ ...(await db.happenings.get(h.id))!, cancelled: false })).cancelled).toBe(true);
    await deleteHappening(h.id, via); expect(rows('h')).toHaveLength(1); expect(rows('hem')).toHaveLength(1); expect(await db.guests.count()).toBe(0); expect((await call(mine)).status).toBe(404);
  });
  it('deleting one that’s over clears the relay as well, and not if it can’t be reached', async () => {
    const h = await make(); await book(h.id); await syncGuests(h.id, via); vi.setSystemTime(Date.parse('2027-06-13T09:00:00Z')); ms = Date.now();
    down = true; await expect(deleteHappening(h.id, via)).rejects.toThrow(/reach your relay/); expect(await db.guests.count()).toBe(1);
    down = false; await deleteHappening(h.id, via); expect(rows('hg:')).toHaveLength(0); expect(await db.guests.count()).toBe(0);
  });
  it('deletes names on time, and keeps the numbers', async () => {
    const h = await make({ keepMonths: 1 }); await book(h.id, 3); await book(h.id); await syncGuests(h.id, via); await setCame((await guests(h.id))[0].id, true);
    expect(await tidyGuests('2027-07-11')).toBe(0); expect(await tidyGuests('2027-07-12')).toBe(2); expect(await db.guests.count()).toBe(0); expect((await db.happenings.get(h.id))!.after).toEqual({ booked: 4, came: 3 }); expect(await tidyGuests('2027-08-12')).toBe(0);
  });
  it('an older relay is told apart from a missing event', async () => {
    const h = await make(); await expect(syncGuests(h.id, (async () => new Response('{"error":"Not found."}', { status: 404 })) as any)).rejects.toThrow(/older version/);
    await call(`/happenings/${h.id}`, { method: 'DELETE', headers: { Authorization: 'Bearer pull' } }); await expect(syncGuests(h.id, via)).rejects.toThrow(/isn’t on the web any more/);
  });
});
