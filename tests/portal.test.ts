import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCustomerRequest, handlePortalRequest, PORTAL_COOKIE, ROUTES, type RouteName } from '../packages/storage/src/portal';
import { formToken, linkAddress, lockCopy, newAccessLink, newPortalId, newPortalSecret, openCopy, relockForDevice, secretCheck } from '../packages/storage/src/portalKeys';
import { MAX_ACCESS, PortalStore, type PortalStorage } from '../packages/storage/src/portalStore';

// Real SQLite, which Node has built in from version 22.
const sqlite = (() => { try { return createRequire(import.meta.url)('node:sqlite'); } catch { return null; } })();
const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789', DAY = 86_400_000;

describe.skipIf(!sqlite)('the customer portal', () => {
  let time: number;
  let objects: Map<string, { store: PortalStore; dump: () => any[]; alarm: number | null; tables: () => number }>;

  /** Stands in for Durable Objects: one database for each customer, made the first time it's asked for. */
  function objectFor(customer: string) {
    let o = objects.get(customer);
    if (!o) {
      let db = new sqlite.DatabaseSync(':memory:');
      const storage: PortalStorage = {
        sql: { exec: (q, ...v) => { const out = db.prepare(q).all(...v); return { toArray: () => out }; } },
        getAlarm: async () => o!.alarm, setAlarm: async (at) => { o!.alarm = at; },
        deleteAll: async () => { db = new sqlite.DatabaseSync(':memory:'); o!.alarm = null; },
      };
      const tables = () => db.prepare("SELECT COUNT(*) n FROM sqlite_master").get().n;
      o = { store: new PortalStore(storage, () => time), alarm: null, tables, dump: () => (tables() ? db.prepare('SELECT * FROM access').all() : []) };
      objects.set(customer, o);
    }
    return o;
  }
  const call = (path: string, init: { method?: string; cookie?: string; origin?: string | null; token?: string; body?: string } = {}) => {
    const headers: Record<string, string> = {};
    const origin = init.origin === undefined && init.method === 'POST' ? HOST : init.origin;
    if (origin) headers.origin = origin;
    if (init.cookie) headers.cookie = `${PORTAL_COOKIE}=${init.cookie}`;
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    return handlePortalRequest(new Request(HOST + path, { method: init.method, headers, body: init.body }), { PUBLISH_TOKEN: TOKEN }, (c, r) => handleCustomerRequest(r, objectFor(c).store));
  };
  const biscuit = (method: string, path: string, body?: unknown) => call(`/api/customers/${path}`, { method, token: TOKEN, body: body === undefined ? undefined : JSON.stringify(body) });

  interface Person { customer: string; name: string; id: string; publicKey: string; link: string; linkSecret: string; cookie: string }
  const copyFor = (name: string) => ({ business: { name: 'Acme Plumbing', phone: '01925 000000', email: 'office@acme.test' }, customer: name, updated: time });
  async function invite(name: string, customer = newPortalId()): Promise<Person> {
    const made = await newAccessLink(customer);
    expect((await biscuit('PUT', `${customer}/access/${made.id}`, made.forPortal)).status).toBe(200);
    expect((await biscuit('PUT', `${customer}/access/${made.id}/copy`, await lockCopy(customer, made.id, made.publicKey, copyFor(name)))).status).toBe(200);
    return { customer, name, id: made.id, publicKey: made.publicKey, link: linkAddress('', customer, made.secret), linkSecret: made.secret, cookie: '' };
  }
  const cookieFrom = (r: Response) => /^__Host-portal=([^;]+)/.exec(r.headers.get('set-cookie') || '')?.[1] || '';
  async function signIn(p: Person) { p.cookie = cookieFrom(await call(p.link, { method: 'POST' })); expect(p.cookie).not.toBe(''); return p; }
  const secretOf = (p: Person) => p.cookie.split('.')[1];
  const nonce = (html: string) => html.replace(/nonce="[^"]+"/g, '');
  const text = async (r: Response) => nonce(await r.text());

  let pat: Person, sam: Person;
  beforeEach(async () => {
    time = 1_800_000_000_000; objects = new Map();
    pat = await signIn(await invite('Pat Marker-Patel'));
    sam = await signIn(await invite('Sam Marker-Jones'));
  });

  it('shows each customer their own page, on the device that used the link', async () => {
    for (const [mine, other] of [[pat, sam], [sam, pat]]) {
      const r = await call('/', { cookie: mine.cookie }), html = await r.text();
      expect(r.status).toBe(200);
      expect([html.includes(mine.name), html.includes(other.name), html.includes('Acme Plumbing')]).toEqual([true, false, true]);
    }
  });

  // One entry for each route: everything that must not work there. `Record` makes a missing one a type error, and the first test catches it too.
  type Attack = () => Promise<Response>;
  const get = (cookie?: string): Attack => () => call('/', { cookie });
  const out = (cookie: string | undefined, token: string, origin?: string | null): Attack => () => call('/sign-out', { method: 'POST', cookie, origin, body: new URLSearchParams({ token }).toString() });
  const swaps = () => ({
    'no cookie': undefined, 'nonsense': 'x.y', 'the other customer’s ID': `${sam.customer}.${secretOf(pat)}`, 'the other way round': `${pat.customer}.${secretOf(sam)}`,
    'an ID nobody has': `${newPortalId()}.${secretOf(pat)}`, 'a guessed secret': `${pat.customer}.${newPortalSecret()}`, 'the used link’s secret': `${pat.customer}.${pat.linkSecret}`,
    'the access ID': `${pat.customer}.${pat.id}`, 'something extra': `${pat.cookie}.${sam.customer}`,
  });
  const badTokens = [undefined, 'x', TOKEN.slice(0, -1), `${TOKEN}x`];
  const api = (method: string, path: () => string): Attack[] => badTokens.map((token) => () => call(`/api/customers/${path()}`, { method, token, body: method === 'PUT' ? '{}' : undefined }));
  const ATTACKS: Record<RouteName, () => Promise<Attack[]>> = {
    home: async () => Object.values(swaps()).map(get),
    signOut: async () => [
      ...(await Promise.all(Object.values(swaps()).map(async (c) => out(c, await formToken(secretOf(pat), 'sign-out'))))),
      out(pat.cookie, await formToken(secretOf(sam), 'sign-out')), out(pat.cookie, ''), out(pat.cookie, await formToken(secretOf(pat), 'other')),
      ...[null, 'null', 'https://relay.test', 'https://evil.portal.test', 'http://portal.test', 'https://portal.test:444'].map((o) => out(pat.cookie, 'x', o)),
      ...(await Promise.all([null, 'null', 'https://relay.test'].map(async (o) => out(pat.cookie, await formToken(secretOf(pat), 'sign-out'), o)))),
    ],
    link: async () => [`/in/${pat.customer}.${pat.linkSecret}`, `/in/${sam.customer}.${pat.linkSecret}`, `/in/${pat.cookie}`, `/in/${newPortalId()}.${newPortalSecret()}`, '/in/x'].map((p) => () => call(p, { cookie: pat.cookie })),
    useLink: async () => {
      const fresh = await invite('Pat Marker-Patel', pat.customer);
      return [
        ...[pat.link, `/in/${sam.customer}.${fresh.linkSecret}`, `/in/${sam.cookie}`, `/in/${newPortalId()}.${newPortalSecret()}`].map((p) => () => call(p, { method: 'POST' })),
        ...[null, 'null', 'https://relay.test'].map((origin) => () => call(fresh.link, { method: 'POST', origin })),
      ];
    },
    list: async () => api('GET', () => pat.customer),
    removeCustomer: async () => api('DELETE', () => pat.customer),
    addLink: async () => api('PUT', () => `${pat.customer}/access/${newPortalId()}`),
    removeAccess: async () => api('DELETE', () => `${pat.customer}/access/${pat.id}`),
    setCopy: async () => api('PUT', () => `${pat.customer}/access/${pat.id}/copy`),
  };

  it('has attacks for every route', () => expect(Object.keys(ATTACKS).sort()).toEqual(Object.keys(ROUTES).sort()));

  for (const name of Object.keys(ROUTES) as RouteName[]) {
    it(`gives nothing away and changes nothing: ${name}`, async () => {
      const attacks = await ATTACKS[name]();
      expect(attacks.length).toBeGreaterThan(2);
      const before = JSON.stringify([objectFor(pat.customer).dump(), objectFor(sam.customer).dump()]);
      for (const attack of attacks) {
        const r = await attack(), body = await r.text();
        expect([r.status >= 400, /Marker|Acme/.test(body), r.headers.get('set-cookie')], `${name}: ${r.status}`).toEqual([true, false, null]);
      }
      expect(JSON.stringify([objectFor(pat.customer).dump(), objectFor(sam.customer).dump()])).toBe(before);
      for (const [id, o] of objects) if (id !== pat.customer && id !== sam.customer) expect([o.tables(), o.alarm], 'an unknown ID left something behind').toEqual([0, null]);
    });
  }

  it('gives the same answer whether something is wrong, removed, run out or never existed', async () => {
    const answers = [];
    for (const cookie of Object.values(swaps())) answers.push(await call('/', { cookie }));
    await biscuit('DELETE', `${pat.customer}/access/${pat.id}`);
    answers.push(await call('/', { cookie: pat.cookie }));
    time += 31 * DAY;
    answers.push(await call('/', { cookie: sam.cookie }));
    expect(new Set(await Promise.all(answers.map(async (r) => `${r.status}${await text(r)}`))).size).toBe(1);

    const link = await invite('Pat'), gone = await invite('Pat');
    await biscuit('DELETE', `${gone.customer}/access/${gone.id}`);
    const dead = [await call(pat.link), await call(gone.link), await call(gone.link, { method: 'POST' }), await call('/in/nonsense')];
    time += 7 * DAY;
    dead.push(await call(link.link), await call(link.link, { method: 'POST' }));
    expect(new Set(await Promise.all(dead.map(async (r) => `${r.status}${await text(r)}`))).size).toBe(1);
  });

  it('lets a scanner open the link, then works once, even pressed twice at the same moment', async () => {
    const p = await invite('Pat');
    for (let i = 0; i < 3; i++) expect((await call(p.link, { method: i ? 'GET' : 'HEAD' })).status).toBe(200);
    const both = await Promise.all([1, 2, 3].map(() => call(p.link, { method: 'POST' })));
    expect(both.map((r) => r.status).sort()).toEqual([303, 404, 404]);
    expect(both.filter((r) => r.headers.get('set-cookie')).length).toBe(1);
    const won = both.find((r) => r.status === 303)!;
    expect(won.headers.get('location')).toBe('/');
    expect(won.headers.get('set-cookie')).toMatch(/^__Host-portal=[\w-]{22}\.[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=7776000$/);
    expect((await call('/', { cookie: cookieFrom(won) })).status).toBe(200);
  });

  it('refuses a link removed while it’s being used', async () => {
    const p = await invite('Pat');
    const [used] = await Promise.all([call(p.link, { method: 'POST' }), objectFor(p.customer).store.remove(p.id)]);
    expect([used.status, used.headers.get('set-cookie')]).toEqual([404, null]);
  });

  it('signs a device out 30 days after its last visit, and 90 days after signing in', async () => {
    time += 29 * DAY;
    expect((await call('/', { cookie: pat.cookie })).status).toBe(200);
    time += 29 * DAY;
    expect((await call('/', { cookie: pat.cookie })).status).toBe(200); // the first visit counted
    expect((await call('/', { cookie: sam.cookie })).status).toBe(403);
    time += 29 * DAY;
    expect((await call('/', { cookie: pat.cookie })).status).toBe(200);
    time += 3 * DAY + 1;
    expect((await call('/', { cookie: pat.cookie })).status).toBe(403);
  });

  it('signs out for good, and only that device', async () => {
    const second = await signIn(await invite(pat.name, pat.customer));
    const r = await out(pat.cookie, await formToken(secretOf(pat), 'sign-out'))();
    expect([r.status, r.headers.get('set-cookie')]).toEqual([200, `${PORTAL_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`]);
    expect([(await call('/', { cookie: pat.cookie })).status, (await call('/', { cookie: second.cookie })).status]).toEqual([403, 200]);
  });

  it('tells Biscuit which links and devices there are, with nothing that opens one', async () => {
    time += 5 * DAY;
    const r = await biscuit('GET', pat.customer), said = await r.text();
    expect(JSON.parse(said)).toEqual({ access: [{ id: pat.id, made: time - 5 * DAY, entered: time - 5 * DAY, seen: time - 5 * DAY, copied: time - 5 * DAY }] });
    for (const s of [secretOf(pat), pat.linkSecret]) expect(said).not.toContain(s);
  });

  it('holds 5 links and devices at most, and won’t write over one', async () => {
    for (let i = 1; i < MAX_ACCESS; i++) await invite(pat.name, pat.customer);
    const extra = await newAccessLink(pat.customer);
    expect((await biscuit('PUT', `${pat.customer}/access/${extra.id}`, extra.forPortal)).status).toBe(409);
    const cuckoo = await newAccessLink(sam.customer);
    expect((await biscuit('PUT', `${sam.customer}/access/${sam.id}`, cuckoo.forPortal)).status).toBe(409);
    expect((await call('/', { cookie: sam.cookie })).status).toBe(200);
    time += 8 * DAY; // the unused ones run out and make room
    expect((await biscuit('PUT', `${pat.customer}/access/${extra.id}`, extra.forPortal)).status).toBe(200);
  });

  it('refuses anything from Biscuit that isn’t the right shape', async () => {
    const { forPortal } = await newAccessLink(pat.customer), copy = await lockCopy(pat.customer, pat.id, pat.publicKey, {});
    for (const bad of [{}, null, [], { ...forPortal, check: 'x' }, { ...forPortal, key: {} }, { ...forPortal, key: copy }, { ...forPortal, pad: 'x'.repeat(5000) }]) expect((await biscuit('PUT', `${pat.customer}/access/${newPortalId()}`, bad)).status).toBeGreaterThanOrEqual(400);
    for (const bad of [{}, null, { ...copy, from: undefined }, { ...copy, iv: 5 }, { ...copy, data: '<b>' }, { ...copy, data: 'x'.repeat(600_000) }]) expect((await biscuit('PUT', `${pat.customer}/access/${pat.id}/copy`, bad)).status).toBeGreaterThanOrEqual(400);
    expect((await biscuit('PUT', `${pat.customer}/access/${newPortalId()}/copy`, copy)).status).toBe(404);
    expect((await call('/', { cookie: pat.cookie })).status).toBe(200);
  });

  it('shows a device added with the publishing token alone nothing at all', async () => {
    // The thief can add a way in, but Biscuit never locks a copy for it, and the copies there aren't readable with it.
    const thief = await newAccessLink(pat.customer);
    await biscuit('PUT', `${pat.customer}/access/${thief.id}`, thief.forPortal);
    const cookie = cookieFrom(await call(linkAddress('', pat.customer, thief.secret), { method: 'POST' }));
    const row = objectFor(pat.customer).dump().find((r) => r.id === pat.id);
    for (const copy of [null, JSON.parse(row.copy)]) { // and with Pat's locked copy put against it
      if (copy) expect((await biscuit('PUT', `${pat.customer}/access/${thief.id}/copy`, copy)).status).toBe(200);
      const r = await call('/', { cookie });
      expect([r.status, /Marker|Acme/.test(await r.text())]).toEqual([200, false]);
    }
  });

  it('can’t be tricked into opening one customer’s copy for another', async () => {
    const copy = JSON.parse(objectFor(pat.customer).dump()[0].copy);
    await biscuit('PUT', `${sam.customer}/access/${sam.id}/copy`, copy);
    expect(await (await call('/', { cookie: sam.cookie })).text()).not.toMatch(/Marker|Acme/);
    // Even locked for Sam's own key, a copy made for another customer or link won't open.
    for (const [customer, id] of [[pat.customer, sam.id], [sam.customer, pat.id]]) {
      await biscuit('PUT', `${sam.customer}/access/${sam.id}/copy`, await lockCopy(customer, id, sam.publicKey, copyFor(pat.name)));
      expect(await (await call('/', { cookie: sam.cookie })).text()).not.toMatch(/Marker|Acme/);
    }
  });

  it('stores nothing readable, and no secret', async () => {
    await invite('Jo Marker-Smith', pat.customer); // an unused link as well
    const all = JSON.stringify([...objects.values()].map((o) => o.dump()));
    expect(all.length).toBeGreaterThan(1000);
    for (const s of ['Marker', 'Acme', 'acme', '01925', secretOf(pat), secretOf(sam), pat.linkSecret]) expect(all, s).not.toContain(s);
    const row = objectFor(pat.customer).dump()[0], key = JSON.parse(row.key), copy = JSON.parse(row.copy);
    expect(await openCopy(pat.customer, pat.id, key, secretOf(pat), copy)).toMatchObject({ customer: pat.name });
    for (const wrong of [pat.linkSecret, secretOf(sam), row.secret]) await expect(openCopy(pat.customer, pat.id, key, wrong, copy)).rejects.toThrow();
  });

  it('deletes a copy after 30 days without a refresh, and leaves nothing once everything has run out', async () => {
    time += 29 * DAY; await call('/', { cookie: pat.cookie });
    time += 2 * DAY;
    expect(await (await call('/', { cookie: pat.cookie })).text()).not.toMatch(/Marker/);
    const o = objectFor(pat.customer), unused = await invite(pat.name, pat.customer);
    time += 7 * DAY;
    expect(o.dump().map((r) => r.id)).toContain(unused.id);
    await o.store.sweep();
    expect([o.dump().length, o.dump()[0].copy, o.alarm]).toEqual([1, null, time + DAY]);
    time += 60 * DAY;
    await o.store.sweep();
    expect([o.tables(), o.alarm]).toEqual([0, null]);
  });

  it('empties a customer’s storage when they’re removed, and leaves the others', async () => {
    expect((await biscuit('DELETE', pat.customer)).status).toBe(200);
    expect([objectFor(pat.customer).tables(), objectFor(pat.customer).alarm]).toEqual([0, null]);
    expect([(await call('/', { cookie: pat.cookie })).status, (await call('/', { cookie: sam.cookie })).status]).toEqual([403, 200]);
    await biscuit('DELETE', `${sam.customer}/access/${sam.id}`); // the last one takes the rest with it
    expect(objectFor(sam.customer).tables()).toBe(0);
  });

  it('escapes everything, runs no scripts, and says so on every page', async () => {
    const nasty = '"><script>alert(1)</script><img src=x onerror=alert(1)>\'';
    await biscuit('PUT', `${pat.customer}/access/${pat.id}/copy`, await lockCopy(pat.customer, pat.id, pat.publicKey, { business: { name: nasty, phone: nasty, email: nasty }, customer: nasty, updated: 'soon' }));
    const fresh = await invite('Pat');
    const home = await call('/', { cookie: pat.cookie });
    const hostile = async (r: Response) => { const html = (await r.text()).toLowerCase(); return ['<script', '<img'].filter((tag) => html.includes(tag)); };
    expect(await home.clone().text()).toContain('&quot;&gt;&lt;script&gt;');
    for (const r of [home, await call('/'), await call('/nowhere'), await call(fresh.link), await call('/in/x'), await call('/sign-out', { method: 'POST', cookie: pat.cookie }), await call('/sign-out', { method: 'POST', cookie: pat.cookie, origin: null })]) {
      const h = r.headers, csp = h.get('content-security-policy')!;
      expect(csp).toMatch(/^default-src 'none'; style-src 'nonce-[\w-]{43}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$/);
      expect([h.get('cache-control'), h.get('referrer-policy'), h.get('x-content-type-options'), h.get('x-robots-tag'), h.get('access-control-allow-origin')]).toEqual(['no-store', 'same-origin', 'nosniff', 'noindex, nofollow', null]);
      expect(await hostile(r)).toEqual([]);
    }
  });

  it('won’t start without a proper token, or over http, and answers nothing it doesn’t know', async () => {
    const send = async () => { throw new Error('reached a customer'); };
    for (const PUBLISH_TOKEN of ['', 'short', undefined as any]) expect((await handlePortalRequest(new Request(`${HOST}/`), { PUBLISH_TOKEN }, send)).status).toBe(503);
    expect((await handlePortalRequest(new Request('http://portal.test/', { headers: { cookie: `${PORTAL_COOKIE}=${pat.cookie}` } }), { PUBLISH_TOKEN: TOKEN }, send)).status).toBe(400);
    for (const [method, path] of [['PUT', '/'], ['GET', '/sign-out'], ['DELETE', pat.link], ['GET', '//'], ['GET', '/api'], ['GET', `/api/customers/${pat.customer}/access/${pat.id}`]]) expect((await call(path, { method, cookie: pat.cookie, token: TOKEN })).status, `${method} ${path}`).toBe(404);
    expect((await biscuit('GET', 'x')).status).toBe(404);
  });

  it('keeps a link’s secret, a device’s and its forms apart', async () => {
    const s = newPortalSecret();
    expect(new Set([s, await secretCheck(s, 'link'), await secretCheck(s, 'device'), await formToken(s, 'sign-out'), await formToken(s, 'other')]).size).toBe(5);
    const made = await newAccessLink(pat.customer);
    await expect(relockForDevice(sam.customer, made.id, made.forPortal.key, made.secret, s)).rejects.toThrow();
    await expect(relockForDevice(pat.customer, made.id, made.forPortal.key, s, s)).rejects.toThrow();
  });
});
