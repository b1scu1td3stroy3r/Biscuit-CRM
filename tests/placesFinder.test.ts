import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/places/route';
import { findNear, cleanPlaces, contactsIn, KINDS, knownPlaces, mapQuery, Place, readNear, readSpots, readWhere, searchKinds } from '../packages/storage/src/placesFinder';
import { addPlaces, fillContact } from '../packages/storage/src/companyFinderStore';
import { db } from '../packages/storage/src/db';

const el = (id: number, tags: object, p: object = {}) => ({ type: 'node', id, lat: 53.39, lon: -2.59, tags: { name: `Café ${id}`, amenity: 'cafe', ...tags }, ...p });
const one = (id: number, tags: object = {}): Place => cleanPlaces({ elements: [el(id, tags)] }).found[0];
const req = (q: string, ip = '203.0.113.50') => new Request(`https://b.example/api/places?${q}`, { headers: { 'sec-fetch-site': 'same-origin', 'x-forwarded-for': ip } });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('what and where', () => {
  it.each([['plumber', 'Plumbers and heating'], ['Plumbing', 'Plumbers and heating'], ['café', 'Cafés'], ['garage', 'Garages'], ['solicitors', 'Solicitors'], ['hairdresser', 'Hairdressers and barbers'], ['pub', 'Pubs and bars'], ['roofer', 'Roofers and scaffolders'], ['scaffolding', 'Roofers and scaffolders'], ['b&b', 'Hotels and guest houses'], ['dentist', 'Dentists'], ['electrician', 'Electricians'], ['accountants', 'Accountants'], ['vet', 'Vets'], ['builders', 'Builders']])('%s', (typed, label) => { expect(searchKinds(typed).map((k) => k.label)).toContain(label); });
  it('has one of each, with nothing that could change the question', () => { expect(new Set(KINDS.map((k) => k.id)).size).toBe(KINDS.length); for (const k of KINDS) for (const [key, v] of k.tags) { expect(key).toMatch(/^[a-z]+$/); expect(v).toMatch(/^[a-z_|]+$/); } expect(searchKinds('')).toEqual([]); expect(searchKinds('zzz')).toEqual([]); });
  it('reads a town or a postcode, and nothing else', () => {
    expect(readWhere(' wa1 ')).toEqual({ in: 'outcodes', q: 'WA1' });
    expect(readWhere('WA1 1AA')).toEqual({ in: 'postcodes', q: 'WA11AA' });
    expect(readWhere('St. Helens')).toEqual({ in: 'places', q: 'St. Helens' });
    for (const w of ['', 'x', '../admin', 'a?b=c', 'WA1/../x', 'a'.repeat(90), '12']) expect(readWhere(w), w).toBeNull();
  });
  it('asks which, when towns share a name, biggest first', () => {
    const p = (name: string, county: string, type = 'Town') => ({ name_1: name, county_unitary: county, local_type: type, latitude: 52, longitude: -1 });
    expect(readSpots({ result: [p('Newport', 'Essex', 'Village'), p('Newport', 'Isle of Wight'), p('Newport', 'Newport', 'City'), p('Newport Pagnell', 'Milton Keynes'), p('Newport', 'Isle of Wight'), p('Newport Road', 'x', 'Section Of Named Road')] }, 'newport').map((s) => s.label)).toEqual(['Newport, Newport', 'Newport, Isle of Wight', 'Newport, Essex']);
    expect(readSpots({ result: { outcode: 'WA1', latitude: 53.4, longitude: -2.6 } }, 'wa1')).toEqual([{ label: 'WA1', lat: 53.4, lon: -2.6 }]);
    expect(readSpots({ result: { outcode: 'JE2', latitude: null, longitude: null } }, 'je2')).toEqual([]);
    expect(readSpots(null, 'x')).toEqual([]);
  });
  it('only asks the map what it checked', () => {
    const read = (q: string) => readNear(new URLSearchParams(q));
    const n = read('kinds=caf-s,garages&lat=53.39&lon=-2.59&miles=2') ?? read(`kinds=${searchKinds('cafe')[0].id},garages&lat=53.39&lon=-2.59&miles=2`)!;
    expect(mapQuery(n)).toContain('nwr["shop"~"^(coffee|tea|car_repair|tyres|car_parts|motorcycle_repair)$"]["name"](around:3219,53.39000,-2.59000);');
    // The box has to hold the whole circle, at the top of Shetland too.
    for (const lat of [49.9, 53.39, 60.8]) for (const miles of [1, 10]) {
      const [s, w, no, e] = /\[bbox:([^\]]+)\]/.exec(mapQuery({ kinds: ['garages'], lat, lon: -1, miles }))![1].split(',').map(Number), km = miles * 1.60934, wide = 111.32 * Math.cos((lat * Math.PI) / 180);
      for (const d of [lat - s, no - lat]) { expect(d * 111.2).toBeGreaterThan(km); expect(d * 111.2).toBeLessThan(km * 1.12); }
      for (const d of [-1 - w, e + 1]) { expect(d * wide).toBeGreaterThan(km); expect(d * wide).toBeLessThan(km * 1.12); }
    }
    for (const q of ['kinds=garages&lat=53&lon=-2&miles=50', 'kinds=nope&lat=53&lon=-2&miles=2', 'kinds=constructor&lat=53&lon=-2&miles=2', 'kinds=garages&lat=0&lon=0&miles=2', 'kinds=garages&lat=53);out;&lon=-2&miles=2', 'kinds=garages&miles=2', `kinds=${KINDS.slice(0, 7).map((k) => k.id)}&lat=53&lon=-2&miles=2`]) expect(read(q), q).toBeNull();
  });
});

describe('what comes back', () => {
  it('keeps what’s safe to show, the ones you can reach first', () => {
    const r = cleanPlaces({ elements: [el(1, { name: 'Zed' }), el(2, { phone: '+44 1925 000001; +44 1925 000002', website: 'javascript:alert(1)', email: 'HI@Zed.example' }), el(3, { 'contact:website': 'cafe.example', 'addr:housenumber': '1', 'addr:street': 'High St', 'addr:city': 'Warrington', 'addr:postcode': 'wa1 1aa', brand: 'Big' }), el(4, { name: '' }), { type: 'x', id: 1, tags: { name: 'x' } }, null, el(5, { phone: 'ask inside', email: 'a@b' })] });
    expect(r.found.map((p) => p.id)).toEqual(['node/2', 'node/3', 'node/5', 'node/1']);
    expect(r.found[0]).toMatchObject({ kind: 'Cafés', phone: '+44 1925 000001', email: 'hi@zed.example', website: '' });
    expect(r.found[1]).toMatchObject({ website: 'https://cafe.example/', address: '1 High St\nWarrington\nWA1 1AA', chain: true });
    expect(r.found[2]).toMatchObject({ phone: '', email: '' });
    expect(cleanPlaces({ elements: [el(1, { name: 'Same' }), el(2, { name: 'Same' }, { type: 'way', lat: undefined, lon: undefined, center: { lat: 53.39, lon: -2.59 } })] }).found).toHaveLength(1);
    expect(cleanPlaces('x')).toEqual({ found: [], full: false });
  });
  it('knows customers by phone, email, website or name, but not a namesake elsewhere or another branch', () => {
    const k = knownPlaces([{ id: 1, name: 'a', phone: '01925 000001' }, { id: 2, name: 'b', website: 'http://www.two.example/about' }, { id: 3, company: 'The Oak Ltd', billingAddress: '1 Road\nWA1 1AA' }, { id: 4, name: 'd', website: 'https://www.facebook.com/dcafe' }, { id: 5, name: 'gone', phone: '01925 000005', isDeleted: true }] as any);
    expect(k(one(1, { phone: '+44 1925 000001' }))?.id).toBe(1);
    expect(k(one(1, { website: 'https://two.example' }))?.id).toBe(2);
    expect(k(one(1, { website: 'https://two.example', brand: 'Two' }))).toBeUndefined();
    expect(k(one(1, { name: 'Oak' }))?.id).toBe(3);
    expect(k(one(1, { name: 'Oak', 'addr:postcode': 'M1 1AA' }))).toBeUndefined();
    expect(k(one(1, { website: 'https://www.facebook.com/other' }))).toBeUndefined();
    expect(k(one(1, { phone: '01925 000005' }))).toBeUndefined();
  });
  it('finds phone numbers and emails in a pasted page', () => {
    const r = contactsIn('Call us: 01925 000 001 or +44 (0)7700 900123. Email Info@Shop.example, info@shop.example or logo@2x.png. Company No. 01234567, VAT GB 123 4567 89, 12/10/2026, 0800 000 0001');
    expect(r).toEqual({ phones: ['01925 000 001', '+44 (0)7700 900123', '0800 000 0001'], emails: ['info@shop.example'] });
    const t = performance.now(); contactsIn('0 '.repeat(25_000)); contactsIn('a@'.repeat(25_000)); contactsIn('a.'.repeat(25_000)); expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('Biscuit CRM’s server', () => {
  it('asks the two services and nobody else, and says who it is', async () => {
    const calls: [string, any][] = [];
    vi.stubGlobal('fetch', async (u: string, o: any) => { calls.push([u, o]); return Response.json(u.includes('postcodes') ? { result: { outcode: 'WA1', latitude: 53.4, longitude: -2.6 } } : { elements: [el(1, { phone: '01925 000001' })] }); });
    expect((await (await GET(req('where=WA1'))).json()).spots).toHaveLength(1);
    expect((await (await GET(req('kinds=garages&lat=53.4&lon=-2.6&miles=2'))).json()).found).toHaveLength(1);
    expect(calls.map(([u]) => u)).toEqual(['https://api.postcodes.io/outcodes/WA1', 'https://overpass.private.coffee/api/interpreter']);
    expect(calls[1][1].headers['User-Agent']).toContain('BiscuitCRM');
    expect((await GET(req('where=https://evil.example'))).status).toBe(400);
    expect(calls).toHaveLength(2);
  });
  it('never passes off half an answer as the whole one', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ remark: 'runtime error: Query timed out in "query" at line 1 after 21 seconds.', elements: [] }));
    const r = await GET(req('kinds=garages&lat=53.4&lon=-2.6&miles=10', '203.0.113.51'));
    expect([r.status, (await r.json()).error]).toEqual([502, expect.stringMatching(/smaller distance/)]);
  });
  it('asks for little when a search is small, and more only if that ran out', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (_u: string, o: any) => { const q = o.body.get('data'); asked.push(/^\[out:json\]\[timeout:(\d+)\]\[maxsize:(\d+)\]/.exec(q)!.slice(1).join()); return Response.json(asked.length === 1 ? { remark: 'runtime error: Query run out of memory', elements: [] } : { elements: [el(1, {})] }); });
    expect((await (await GET(req('kinds=electricians&lat=53.4&lon=-2.6&miles=5', '203.0.113.60'))).json()).found).toHaveLength(1);
    expect(asked).toEqual(['8,16777216', '18,67108864']);
    asked.length = 1; await GET(req('kinds=garages,restaurants&lat=53.4&lon=-2.6&miles=10', '203.0.113.60')); expect(asked[1]).toBe('18,67108864');
  });
  it('asks the spare when the first is busy, broken or silent, but not one of your own', async () => {
    const near = 'kinds=electricians&lat=53.4&lon=-2.6&miles=5'; let asked: string[] = [];
    const first = (f: (o: any) => any) => { asked = []; vi.stubGlobal('fetch', async (u: string, o: any) => { asked.push(new URL(u).host); return asked.length === 1 ? f(o) : Response.json({ elements: [el(1, {})] }); }); };
    for (const f of [() => new Response('', { status: 504, headers: { 'retry-after': '10' } }), () => new Response('', { status: 500 }), () => { throw new Error('gone'); }]) {
      first(f); expect((await (await GET(req(near, '203.0.113.70'))).json()).found).toHaveLength(1); expect(asked).toEqual(['overpass.private.coffee', 'ovp.dresel.systems']);
    }
    vi.useFakeTimers();
    try {
      const at: number[] = [], silent = (big = '') => { vi.stubGlobal('fetch', (u: string, o: any) => { at.push(Date.now()); return new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('late')))); }); return GET(req(big || near, '203.0.113.71')); };
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; });
      let r = silent(); await vi.advanceTimersByTimeAsync(28_000); expect((await (await r).json()).wait).toBe(10); expect(at[1] - at[0]).toBe(8000);
      r = silent('kinds=garages,restaurants&lat=53.4&lon=-2.6&miles=10'); await vi.advanceTimersByTimeAsync(28_000); expect([(await r).status, (await (await r).json()).error]).toEqual([504, expect.stringMatching(/smaller distance/)]);
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
    vi.stubEnv('OVERPASS_URL', 'https://map.example/api'); first(() => new Response('', { status: 504 })); expect((await GET(req(near, '203.0.113.70'))).status).toBe(503); expect(asked).toEqual(['map.example']);
  });
  it('says how long to wait when the map is busy', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 504, headers: { 'retry-after': '10' } }));
    const r = await GET(req('kinds=electricians&lat=53.4&lon=-2.6&miles=5', '203.0.113.61')); expect(r.status).toBe(503); expect(await r.json()).toMatchObject({ wait: 10 });
    vi.stubGlobal('fetch', async () => new Response('', { status: 429, headers: { 'retry-after': '99999' } })); expect((await (await GET(req('kinds=electricians&lat=53.4&lon=-2.6&miles=5', '203.0.113.61'))).json()).wait).toBe(30);
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 })); expect((await (await GET(req('kinds=electricians&lat=53.4&lon=-2.6&miles=5', '203.0.113.61'))).json()).wait).toBeUndefined();
  });
  it('waits and asks again, for two minutes at most, and stops if you start another search', async () => {
    const n = { kinds: ['electricians'], lat: 53.4, lon: -2.6, miles: 5 }, no = () => Response.json({ error: 'busy', wait: 10 }, { status: 503 });
    let c = 0; const waited: number[] = [], o = { onWait: (s: number) => waited.push(s), wait: async () => {} };
    expect((await findNear(n, (async () => (++c < 3 ? no() : Response.json({ found: [], full: false }))) as any, o)).full).toBe(false); expect([c, waited]).toEqual([3, [10, 20]]);
    c = 0; await expect(findNear(n, (async () => { c++; return no(); }) as any, o)).rejects.toThrow(/two minutes/); expect(c).toBe(6);
    c = 0; const stop = new AbortController(); await expect(findNear(n, (async () => { c++; return no(); }) as any, { signal: stop.signal, wait: async () => stop.abort() })).rejects.toThrow(); expect(c).toBe(1);
    c = 0; await expect(findNear(n, (async () => { c++; return Response.json({ error: 'too much' }, { status: 502 }); }) as any, o)).rejects.toThrow('too much'); expect(c).toBe(1);
  });
  it('asks no more than four things at once, and limits each visitor', async () => {
    let go = () => {}; const wait = new Promise<void>((r) => { go = r; });
    vi.stubGlobal('fetch', async () => { await wait; return Response.json({ elements: [] }); });
    const all = Array.from({ length: 6 }, () => GET(req('kinds=garages&lat=53.4&lon=-2.6&miles=1', '203.0.113.52')));
    await new Promise((r) => setTimeout(r, 20)); go();
    expect((await Promise.all(all)).map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 503, 503]);
    let last = 200; for (let i = 0; i < 25; i++) last = (await GET(req('where=..', '203.0.113.53'))).status;
    expect(last).toBe(429);
  });
});

describe('adding them', () => {
  beforeEach(async () => { await Promise.all([db.contacts.clear(), db.outbox.clear(), db.settings.clear()]); });
  it('keeps their details, and doesn’t claim to know what they are', async () => {
    const p = one(1, { name: 'Oak Café', phone: '01925 000001', website: 'https://oak.example' }), r = await addPlaces([p, p], { name: 'Ann' }, false);
    expect(r).toMatchObject({ added: 1, already: 1 });
    const c = (await db.contacts.get(r.ids[0]))!;
    expect(c).toMatchObject({ company: 'Oak Café', phone: '01925 000001', website: 'https://oak.example/', crn: '', stage: 'Prospect', leadSource: 'Local search', marketingConsent: 'unknown' });
    expect(c.internalNotes).toMatch(/OpenStreetMap.*Not known whether/);
  });
  it('fills in only what’s missing, and only what can be read', async () => {
    const id = (await db.contacts.add({ accountNumber: 'A', name: 'x', email: '', phone: '01925 000009', stage: 'Lead' } as any)) as number;
    await fillContact(id, { phone: '01925 000001', email: 'a@b.example', website: 'b.example' });
    expect(await db.contacts.get(id)).toMatchObject({ phone: '01925 000009', email: 'a@b.example', website: 'https://b.example/' });
    await expect(fillContact(id, { website: 'javascript:alert(1)' })).rejects.toThrow(/web address/);
    await expect(fillContact(id, { email: 'nope' })).rejects.toThrow(/can’t be read/);
  });
});
