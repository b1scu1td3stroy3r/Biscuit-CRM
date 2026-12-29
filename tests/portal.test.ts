import { beforeEach, describe, expect, it } from 'vitest';
import { handleCustomerRequest, handlePortalRequest, PORTAL_COOKIE, ROUTES, type RouteName } from '../packages/storage/src/portal';
import { chatFileId, formToken, itemRef, linkAddress, lockCopy, lockFile, openPortalFile, portalFileId, newAccessLink, newPortalId, newPortalSecret, newReplyKeys, openCopy, openReply, relockForDevice, secretCheck } from '../packages/storage/src/portalKeys';
import { FILES_A_DAY, INBOX, MAX_ACCESS, MAX_PORTAL_FILE, SENDS_A_DAY, TALKS_A_DAY } from '../packages/storage/src/portalStore';
import { portalObjects, sqlite } from './portalObjects';

const GOOD = '1234566'; // its digits add up
const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789', DAY = 86_400_000;

describe.skipIf(!sqlite)('the customer portal', () => {
  let time: number;
  let objects: ReturnType<typeof portalObjects>;
  const objectFor = (customer: string) => objects.of(customer);
  const call = (path: string, init: { method?: string; cookie?: string; origin?: string | null; token?: string; body?: string | Uint8Array<ArrayBuffer> | FormData } = {}) => {
    const headers: Record<string, string> = {};
    const origin = init.origin === undefined && init.method === 'POST' ? HOST : init.origin;
    if (origin) headers.origin = origin;
    if (init.cookie) headers.cookie = `${PORTAL_COOKIE}=${init.cookie}`;
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    return handlePortalRequest(new Request(HOST + path, { method: init.method, headers, body: init.body }), { PUBLISH_TOKEN: TOKEN }, (c, r) => handleCustomerRequest(r, objectFor(c)));
  };
  const biscuit = (method: string, path: string, body?: unknown) => call(`/api/customers/${path}`, { method, token: TOKEN, body: body === undefined ? undefined : JSON.stringify(body) });

  const biscuitFile = (customer: string, id: string, body: Uint8Array<ArrayBuffer>) => call(`/api/customers/${customer}/files/${id}`, { method: 'PUT', token: TOKEN, body });
  interface Person { customer: string; name: string; id: string; publicKey: string; link: string; linkSecret: string; cookie: string; replyKey: string; ref: string; deal: string; item: { id: string; ref: string }; file: string; fileKey: string }
  const quote = (ref: string, over = {}) => ({ number: `Q-Marker-${ref.slice(0, 4)}`, version: 1, accepted: false, validUntil: '2027-12-31', lines: [{ what: 'Tap', qty: 1, each: 10, off: 0, net: 10 }], net: 10, vat: 2, total: 12, deposit: 0, notes: '', terms: '', ref, ...over });
  const contract = (ref: string, over = {}) => ({ id: 'c1', title: 'Marker agreement', version: 2, ours: 'Acme Plumbing', party: 'Marker Ltd', text: '# Work\nMarker words', facts: [['Worth', '£1']], print: 'a'.repeat(64), who: 'Pat', by: '2027-12-31', asked: '', code: true, oursSigned: null, signed: null, ref, ...over });
  /** £10 each, or £9 for 10 or more, and VAT. */
  const shelf = (id: string, over = {}) => ({ id, name: `Marker shelf ${id.slice(0, 4)}`, prices: [[1, 10], [10, 9]] as [number, number][], vat: 'standard', stock: 'in', ...over });
  const shopOf = async (customer: string, items: ReturnType<typeof shelf>[]) => ({ to: '1 Marker Street', delivery: 'Marker vans on Fridays', items: await Promise.all(items.map(async (i) => ({ ...i, ref: await itemRef(customer, i) }))) });
  const copyFor = (name: string, reply = '', quotes: object[] = [], contracts: object[] = [], more: object = {}) => ({ ...more, reply, quotes, contracts, business: { name: 'Acme Plumbing', phone: '01925 000000', email: 'office@acme.test' }, customer: name, updated: Date.now() });
  async function invite(name: string, customer = newPortalId()): Promise<Person> {
    const made = await newAccessLink(customer), reply = await newReplyKeys(), ref = newPortalId(), deal = newPortalSecret(), file = newPortalId(), fileKey = newPortalSecret(), shop = await shopOf(customer, [shelf(newPortalId()), shelf(newPortalId(), { vat: 'zero', prices: [[1, 6.5]] })]);
    const talk = [{ at: time, who: 'Jo Marker', us: true, text: `Marker hello to ${name}`, about: [], files: [{ id: file, name: 'Marker plan.pdf', type: 'application/pdf', size: 6, key: fileKey }] }];
    expect((await biscuit('PUT', `${customer}/access/${made.id}`, made.forPortal)).status).toBe(200);
    expect((await biscuit('PUT', `${customer}/access/${made.id}/copy`, await lockCopy(customer, made.id, made.publicKey, copyFor(name, reply.publicKey, [quote(ref)], [contract(deal)], { shop, talk })))).status).toBe(200);
    expect((await biscuitFile(customer, file, await lockFile(customer, file, fileKey, new TextEncoder().encode(`Marker file for ${name}`).buffer as ArrayBuffer))).status).toBe(200);
    return { customer, name, id: made.id, publicKey: made.publicKey, link: linkAddress('', customer, made.secret), linkSecret: made.secret, cookie: '', replyKey: reply.privateKey, ref, deal, item: shop.items[0], file, fileKey };
  }
  const cookieFrom = (r: Response) => /^__Host-portal=([^;]+)/.exec(r.headers.get('set-cookie') || '')?.[1] || '';
  async function signIn(p: Person) { p.cookie = cookieFrom(await call(p.link, { method: 'POST' })); expect(p.cookie).not.toBe(''); return p; }
  const secretOf = (p: Person) => p.cookie.split('.')[1];
  const nonce = (html: string) => html.replace(/nonce="[^"]+"/g, '');
  const text = async (r: Response) => nonce(await r.text());

  /** Sends one of the page's forms. The token is the page's own unless a test says otherwise. */
  const post = async (p: Person, path: string, fields: Record<string, string>, turn = 0) => call(path, { method: 'POST', cookie: p.cookie, body: new URLSearchParams({ token: await formToken(secretOf(p), `send|${turn}`), ...fields }).toString() });
  /** The conversation's form, which can have a file with it. */
  const say = async (p: Person, fields: Record<string, string | File>, turn = 0, init: Parameters<typeof call>[1] = {}) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ token: await formToken(secretOf(p), `send|${turn}`), ...fields })) form.append(k, v);
    return call('/talk', { method: 'POST', cookie: p.cookie, body: form, ...init });
  };
  const waiting = async (p: Person) => (await (await biscuit('GET', `${p.customer}/sends`)).json()).sends;
  const talks = async (p: Person) => (await (await biscuit('GET', `${p.customer}/talks`)).json()).sends;

  let pat: Person, sam: Person;
  beforeEach(async () => {
    time = 1_800_000_000_000; objects = portalObjects(() => time);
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
  /** For the forms that send something: the wrong person, the wrong page, and the wrong place. */
  const sending = async (path: string, good: Record<string, string>): Promise<Attack[]> => {
    const token = await formToken(secretOf(pat), 'send|0'), form = (cookie: string | undefined, fields: Record<string, string>, origin?: string | null): Attack => () => call(path, { method: 'POST', cookie, origin, body: new URLSearchParams(fields).toString() });
    return [
      ...Object.values(swaps()).map((c) => form(c, { token, ...good })),
      ...['', 'x', await formToken(secretOf(sam), 'send|0'), await formToken(secretOf(pat), 'send|1'), await formToken(secretOf(pat), 'sign-out')].map((t) => form(pat.cookie, { token: t, ...good })),
      ...[null, 'null', 'https://relay.test', 'http://portal.test'].map((o) => form(pat.cookie, { token, ...good }, o)),
      form(pat.cookie, { token, ...good, pad: 'x'.repeat(20_000) }),
    ];
  };
  const ATTACKS: Record<RouteName, () => Promise<Attack[]>> = {
    answer: async () => [
      ...(await sending('/answer', { quote: pat.ref, say: 'yes', name: 'Pat' })),
      ...[{ quote: sam.ref }, { quote: newPortalId() }, { quote: '' }, { say: 'maybe' }, { say: '' }, { name: '' }, { name: ' \u200b ' }, { quote: pat.deal }].map((bad) => () => post(pat, '/answer', { quote: pat.ref, say: 'yes', name: 'Pat', ...bad })),
    ],
    sign: async () => [
      ...(await sending('/sign', { contract: pat.deal, say: 'yes', name: 'Pat', agree: 'on', code: GOOD })),
      ...[{ contract: sam.deal }, { contract: newPortalSecret() }, { contract: '' }, { contract: pat.ref }, { say: 'maybe' }, { say: '' }, { name: '' }, { name: 'P' }, { name: 'Paweł' }, { name: ' \u200b\u202e ' }, { agree: '' }, { agree: 'yes' },
        { code: '' }, { code: '1234567' }, { code: GOOD.slice(1) }, { code: `${GOOD}0` }, { code: 'abcdefg' }, { say: 'no' }, { say: 'no', text: ' \n' }, { say: 'no', text: 'x'.repeat(2001) }]
        .map((bad) => () => post(pat, '/sign', { contract: pat.deal, say: 'yes', name: 'Pat', agree: 'on', code: GOOD, ...bad })),
    ],
    checkOrder: async () => {
      const n = `n.${pat.item.id}`;
      return [
        ...(await sending('/order/check', { [n]: '2' })),
        ...['0', '', '-1', '1.5', '1e3', '10000', '1e9', 'two', '+2', '0x2', '٢', '2 2', '1,000'].map((v) => () => post(pat, '/order/check', { [n]: v })),
        ...[sam.item.id, sam.item.ref, pat.item.ref, newPortalId(), '', '__proto__'].map((id) => () => post(pat, '/order/check', { [`n.${id}`]: '1' })),
        () => post(pat, '/order/check', {}), () => post(pat, '/order/check', { [n]: '1', note: 'x'.repeat(1001) }),
        async () => call('/order/check', { method: 'POST', cookie: pat.cookie, body: `token=${await formToken(secretOf(pat), 'send|0')}&${n}=1&${n}=2` }),
        async () => post(pat, '/order/check', Object.fromEntries(Array.from({ length: 51 }, () => [`n.${newPortalId()}`, '1']))),
      ];
    },
    sendOrder: async () => {
      const i = (n: string, id = pat.item.id, ref = pat.item.ref) => `${id}.${ref}.${n}`;
      return [
        ...(await sending('/order', { i: i('2') })),
        ...['0', '', '-1', '1.5', '1e3', '10000', '1e9', 'two', '02', ' 2'].map((v) => () => post(pat, '/order', { i: i(v) })),
        ...[i('1', sam.item.id, sam.item.ref), i('1', sam.item.id), i('1', newPortalId()), i('1', ''), '', 'x', `${i('1')}.1`, `${pat.item.id}.1`].map((v) => () => post(pat, '/order', { i: v })),
        () => post(pat, '/order', {}), () => post(pat, '/order', { [`n.${pat.item.id}`]: '1' }), () => post(pat, '/order', { i: i('1'), note: 'x'.repeat(1001) }),
        async () => call('/order', { method: 'POST', cookie: pat.cookie, body: `token=${await formToken(secretOf(pat), 'send|0')}&i=${i('1')}&i=${i('2')}` }),
      ];
    },
    orders: async () => api('GET', () => `${pat.customer}/orders`),
    doneOrder: async () => api('DELETE', () => `${pat.customer}/orders/${newPortalId()}`),
    message: async () => [...(await sending('/message', { text: 'Hello' })), ...['', '  \n ', 'x'.repeat(2001)].map((text) => () => post(pat, '/message', { text }))],
    talk: async () => [
      ...Object.values(swaps()).map((cookie) => async () => say(pat, { text: 'Hello', token: await formToken(secretOf(pat), 'send|0') }, 0, { cookie })),
      ...['', 'x', await formToken(secretOf(sam), 'send|0'), await formToken(secretOf(pat), 'send|1'), await formToken(secretOf(pat), 'sign-out')].map((token) => () => say(pat, { text: 'Hello', token })),
      ...[null, 'null', 'https://relay.test', 'http://portal.test'].map((origin) => () => say(pat, { text: 'Hello' }, 0, { origin })),
      ...['', ' \n ', 'x'.repeat(2001)].map((text) => () => say(pat, { text })),
      () => say(pat, { text: 'Hello', file: new File([new Uint8Array(MAX_PORTAL_FILE + 1)], 'big.bin') }), () => say(pat, { text: 'Hello', file: new File([new Uint8Array(MAX_PORTAL_FILE + 100_000)], 'bigger.bin') }),
      () => post(pat, '/talk', { text: 'Not that kind of form' }), async () => call('/talk', { method: 'POST', cookie: pat.cookie, body: 'nonsense' }),
    ],
    file: async () => [
      ...Object.values(swaps()).map((cookie) => () => call(`/file/${pat.file}`, { cookie })),
      ...[sam.file, newPortalId(), 'x', '..%2f..', pat.customer, `${pat.file}x`].map((id) => () => call(`/file/${id}`, { cookie: pat.cookie })),
      () => call(`/file/${pat.file}`, { token: TOKEN }), () => call(`/file/${pat.file}`, { method: 'PUT', cookie: pat.cookie, token: TOKEN }),
    ],
    files: async () => api('GET', () => `${pat.customer}/files`),
    getFile: async () => api('GET', () => `${pat.customer}/files/${pat.file}`),
    putFile: async () => [...api('PUT', () => `${pat.customer}/files/${newPortalId()}`), () => biscuitFile(pat.customer, 'x', new Uint8Array(50)), () => biscuitFile(pat.customer, newPortalId(), new Uint8Array(28)), () => biscuitFile(pat.customer, newPortalId(), new Uint8Array(MAX_PORTAL_FILE + 29)), () => biscuitFile(newPortalId(), newPortalId(), new Uint8Array(50))],
    dropFile: async () => api('DELETE', () => `${pat.customer}/files/${pat.file}`),
    newLink: async () => ['PUT', 'DELETE', 'PATCH'].map((method) => () => call('/new-link', { method, cookie: pat.cookie, token: TOKEN })),
    askLink: async () => [
      ...[null, 'null', 'https://relay.test'].map((origin) => () => call('/new-link', { method: 'POST', origin, body: 'email=pat%40example.com' })),
      ...['', 'pat', 'a@b', '<b>@example.com', `${'x'.repeat(250)}@example.com`].map((email) => () => call('/new-link', { method: 'POST', body: new URLSearchParams({ email }).toString() })),
    ],
    sends: async () => api('GET', () => `${pat.customer}/sends`),
    talks: async () => api('GET', () => `${pat.customer}/talks`),
    doneTalk: async () => api('DELETE', () => `${pat.customer}/talks/${newPortalId()}`),
    doneSend: async () => api('DELETE', () => `${pat.customer}/sends/${newPortalId()}`),
    forgetAnswer: async () => api('DELETE', () => `${pat.customer}/answers/${pat.ref}`),
    inbox: async () => badTokens.map((token) => () => call('/api/inbox', { token })),
    doneInbox: async () => badTokens.map((token) => () => call(`/api/inbox/${newPortalId()}`, { method: 'DELETE', token })),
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
      const before = objectFor(pat.customer).everything() + objectFor(sam.customer).everything();
      for (const attack of attacks) {
        const r = await attack(), body = await r.text();
        expect([r.status >= 400, /Marker|Acme/.test(body), r.headers.get('set-cookie')], `${name}: ${r.status}`).toEqual([true, false, null]);
      }
      expect(objectFor(pat.customer).everything() + objectFor(sam.customer).everything()).toBe(before);
      for (const [id, o] of objects.all) if (id !== pat.customer && id !== sam.customer) expect([o.tables(), o.alarm], 'an unknown ID left something behind').toEqual([0, null]);
    });
  }

  it('gives each side’s files only to the other, and only to save', async () => {
    const mine = await call(`/file/${pat.file}`, { cookie: pat.cookie });
    expect([await mine.text(), mine.headers.get('content-type'), mine.headers.get('content-security-policy')]).toEqual(['Marker file for Pat Marker-Patel', 'application/octet-stream', "default-src 'none'; sandbox"]);
    expect(mine.headers.get('content-disposition')).toBe(`attachment; filename="Marker plan.pdf"; filename*=UTF-8''Marker%20plan.pdf`);
    // Even someone holding Sam's copy of Pat's file can't open it as Sam's: it's locked for Pat.
    expect((await biscuitFile(sam.customer, pat.file, new Uint8Array(await (await biscuit('GET', `${pat.customer}/files/${pat.file}`)).arrayBuffer()))).status).toBe(200);
    expect((await call(`/file/${pat.file}`, { cookie: sam.cookie })).status).toBe(404);
    // One of theirs, with an awkward name.
    const r = await say(pat, { text: 'Here’s the leak', file: new File(['Marker photo'], 'a\r\nSet-Cookie: x="1.html', { type: 'text/html' }) });
    expect([r.status, r.headers.get('location')]).toEqual([303, '/']);
    expect(await waiting(pat)).toEqual([]); // where an older Biscuit looks
    const [sent] = await talks(pat), body: any = await openReply(pat.customer, pat.id, sent.id, pat.replyKey, sent.body);
    expect(body).toMatchObject({ kind: 'talk', text: 'Here’s the leak', at: expect.any(Number) });
    expect(body.file.name).not.toMatch(/[\r\n]/);
    const held = new Uint8Array(await (await biscuit('GET', `${pat.customer}/files/${body.file.id}`)).arrayBuffer());
    expect(new TextDecoder().decode(await openPortalFile(pat.customer, body.file.id, body.file.key, held))).toBe('Marker photo');
    await expect(openPortalFile(sam.customer, body.file.id, body.file.key, held)).rejects.toThrow();
    // It isn't listed with the business's own, and they can't fetch it back.
    expect((await (await biscuit('GET', `${pat.customer}/files`)).json()).files).toEqual([pat.file]);
    expect((await call(`/file/${body.file.id}`, { cookie: pat.cookie })).status).toBe(404);
    expect(objectFor(pat.customer).everything()).not.toMatch(/Marker|leak|html/);
    expect(chatFileId(portalFileId('0189f0aa-1234-4abc-8def-0123456789ab'))).toBe('0189f0aa-1234-4abc-8def-0123456789ab');
  });

  it('takes a conversation’s form once, within limits, and clears up after itself', async () => {
    const both = await Promise.all([say(pat, { text: 'One' }), say(pat, { text: 'One' })]);
    expect(both.map((r) => r.status).sort()).toEqual([303, 409]);
    for (let n = 1; n < TALKS_A_DAY; n++) expect((await say(pat, { text: 'x' }, n)).status).toBe(303);
    expect((await say(pat, { text: 'x' }, TALKS_A_DAY)).status).toBe(429);
    for (let n = 0; n < FILES_A_DAY; n++) expect((await say(sam, { text: '', file: new File(['x'], 'x.txt') }, n)).status).toBe(303);
    expect((await say(sam, { text: '', file: new File(['x'], 'x.txt') }, FILES_A_DAY)).status).toBe(429);
    expect((await say(sam, { text: 'Words still go' }, FILES_A_DAY)).status).toBe(303);
    const count = () => new Set(JSON.parse(objectFor(sam.customer).everything()).flat().filter((r: any) => r.part === 0).map((r: any) => r.id)).size;
    expect(count()).toBe(FILES_A_DAY + 1);
    expect((await talks(sam)).length).toBe(FILES_A_DAY + 1);
    // Not collected for 30 days: theirs go. Everything goes with the last link.
    time += 29 * DAY; await call('/', { cookie: sam.cookie }); time += 2 * DAY; await objectFor(sam.customer).store.sweep();
    expect([count(), (await talks(sam)).length]).toEqual([1, 0]);
    await biscuit('DELETE', `${sam.customer}/access/${sam.id}`);
    expect(objectFor(sam.customer).tables()).toBe(0);
  });

  it('refuses a conversation that isn’t open', async () => {
    const reply = await newReplyKeys();
    await biscuit('PUT', `${pat.customer}/access/${pat.id}/copy`, await lockCopy(pat.customer, pat.id, pat.publicKey, copyFor(pat.name, reply.publicKey)));
    expect((await say(pat, { text: 'Hello?' })).status).toBe(403);
    expect((await call(`/file/${pat.file}`, { cookie: pat.cookie })).status).toBe(404);
    const html = await text(await call('/', { cookie: pat.cookie }));
    expect([html.includes('action="/talk"'), html.includes('action="/message"')]).toEqual([false, true]);
    await biscuit('PUT', `${pat.customer}/access/${pat.id}/copy`, await lockCopy(pat.customer, pat.id, pat.publicKey, { ...copyFor(pat.name, reply.publicKey), supplier: true }));
    expect((await post(pat, '/message', { text: 'Lost words' })).status).toBe(403);
  });

  it('passes on a yes once, locked, saying exactly what was shown', async () => {
    const both = await Promise.all([1, 2, 3].map(() => post(pat, '/answer', { quote: pat.ref, say: 'yes', name: '  Pat\u202e\n Jones ' })));
    expect(both.map((r) => r.status).sort()).toEqual([303, 409, 409]);
    expect(both.every((r) => !r.headers.has('x-biscuit-rang'))).toBe(true);
    const [send, ...rest] = await waiting(pat);
    expect(rest).toEqual([]);
    expect(JSON.stringify(send)).not.toMatch(/Jones|Marker/);
    expect(await openReply(pat.customer, pat.id, send.id, pat.replyKey, send.body)).toEqual({ kind: 'yes', name: 'Pat Jones', quote: { ref: pat.ref, number: `Q-Marker-${pat.ref.slice(0, 4)}`, version: 1, total: 12 }, at: expect.any(Number) });
    await expect(openReply(pat.customer, pat.id, newPortalId(), pat.replyKey, send.body)).rejects.toThrow(); // can't be passed off as another
    await expect(openReply(pat.customer, pat.id, send.id, sam.replyKey, send.body)).rejects.toThrow();
    // The page says so, and a second answer with a fresh form does nothing.
    const html = await (await call('/', { cookie: pat.cookie })).text();
    expect([html.includes('You said yes to this'), html.includes('action="/answer"')]).toEqual([true, false]);
    expect((await post(pat, '/answer', { quote: pat.ref, say: 'no' }, 1)).status).toBe(303);
    expect((await waiting(pat)).length).toBe(1);
    // Biscuit can let them answer again.
    await biscuit('DELETE', `${pat.customer}/answers/${pat.ref}`);
    expect(await (await call('/', { cookie: pat.cookie })).text()).toContain('action="/answer"');
    // It rang once, for the right customer, and says nothing about it but its ID.
    const items = (await (await call('/api/inbox', { token: TOKEN })).json()).items;
    expect(items.map((i: any) => [i.kind, i.body])).toEqual([['ring', pat.customer]]);
  });

  it('passes on a signature once, locked, and says when', async () => {
    expect((await (await call('/', { cookie: pat.cookie })).text()).includes('action="/sign"')).toBe(true);
    const good = { contract: pat.deal, say: 'yes', name: '  Pat\u202e\n O’Neil ', agree: 'on', code: '123 45-66' };
    expect((await Promise.all([1, 2, 3].map(() => post(pat, '/sign', good)))).map((r) => r.status).sort()).toEqual([303, 409, 409]);
    const [send, ...rest] = await waiting(pat); expect(rest).toEqual([]); expect(JSON.stringify(send)).not.toMatch(/Neil|Marker|1234566/);
    expect(await openReply(pat.customer, pat.id, send.id, pat.replyKey, send.body)).toEqual({ kind: 'signed', name: 'Pat O’Neil', code: '1234566', contract: { ref: pat.deal, id: 'c1', title: 'Marker agreement', version: 2 }, at: expect.any(Number) });
    const html = await (await call('/', { cookie: pat.cookie })).text();
    expect([html.includes('You signed this on 15 January 2027'), html.includes('AAAA-AAAA-AAAA-AAAA'), html.includes('action="/sign"')]).toEqual([true, true, false]);
    expect((await post(pat, '/sign', { ...good, say: 'no', text: 'Wait' }, 1)).status).toBe(303); expect((await waiting(pat)).length).toBe(1); // one answer each
    await biscuit('DELETE', `${pat.customer}/answers/${pat.deal}`); expect(await (await call('/', { cookie: pat.cookie })).text()).toContain('action="/sign"');
  });
  it('gives the same answer whatever the code, so it can’t be guessed', async () => {
    const answers: [number, string | null, string][] = [];
    for (const code of [GOOD, '7654320', '0000000']) { const p = await signIn(await invite('Pat')); const r = await post(p, '/sign', { contract: p.deal, say: 'yes', name: 'Pat', agree: 'on', code }); answers.push([r.status, r.headers.get('location'), (await (await call('/', { cookie: p.cookie })).text()).match(/class="said">[^.]*/)![0]]); }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1); expect(answers[0][0]).toBe(303);
  });
  it('takes no signature on one that has run out, is signed already, or came in any way wrong', async () => {
    for (const [over, shown] of [[{ by: '2020-01-01' }, true], [{ signed: { name: 'Pat', at: 1 } }, true], [{ ref: '' }, true], [{ text: 'x'.repeat(60_001) }, false], [{ text: 'a\u202eb' }, false], [{ text: 'a\u200bb' }, false], [{ title: '' }, false], [{ facts: [['a']] }, false], [{ facts: 'x' }, false], [{ version: '2' }, false], [{ print: 'x' }, false], [{ code: 'no' }, false], [{ by: 'soon' }, false], [{ oursSigned: { name: 'x' } }, false]] as [object, boolean][]) {
      const p = await signIn(await invite('Pat')), copy = copyFor('Pat', (await newReplyKeys()).publicKey, [], [contract(p.deal, over)]);
      await biscuit('PUT', `${p.customer}/access/${p.id}/copy`, await lockCopy(p.customer, p.id, p.publicKey, copy)); const html = await (await call('/', { cookie: p.cookie })).text();
      expect([html.includes('Marker agreement') || html.includes('Marker words'), html.includes('action="/sign"')], JSON.stringify(over).slice(0, 60)).toEqual([shown, false]);
      expect([(await post(p, '/sign', { contract: p.deal, say: 'yes', name: 'Pat', agree: 'on', code: GOOD })).status, await waiting(p)]).toEqual([409, []]);
    }
  });

  it('takes no answer to a quote that has run out, been accepted, or can’t all be shown', async () => {
    for (const over of [{ validUntil: '2020-01-01' }, { accepted: true }, { lines: [] }, { ref: '' }]) {
      const p = await signIn(await invite('Pat')), copy = copyFor('Pat', (await newReplyKeys()).publicKey, [quote(p.ref, over)]);
      await biscuit('PUT', `${p.customer}/access/${p.id}/copy`, await lockCopy(p.customer, p.id, p.publicKey, copy));
      expect(await (await call('/', { cookie: p.cookie })).text()).not.toContain('action="/answer"');
      expect([(await post(p, '/answer', { quote: p.ref, say: 'yes', name: 'Pat' })).status, await waiting(p)]).toEqual([409, []]);
    }
  });

  it('takes 20 a day from a customer, on all their devices together', async () => {
    const second = await signIn(await invite(pat.name, pat.customer));
    for (let i = 0; i < SENDS_A_DAY; i++) expect((await post(i % 2 ? pat : second, '/message', { text: `m${i}` }, Math.floor(i / 2))).status).toBe(303);
    const n = SENDS_A_DAY / 2, before = objectFor(pat.customer).everything();
    expect([(await post(pat, '/message', { text: 'x' }, n)).status, (await post(second, '/message', { text: 'x' }, n)).status, (await post(sam, '/message', { text: 'x' })).status]).toEqual([429, 429, 303]);
    expect(objectFor(pat.customer).everything()).toBe(before);
    time += DAY;
    expect((await post(pat, '/message', { text: 'x' }, n)).status).toBe(303);
  });

  it('keeps what a customer said if they sign out, and drops it if Biscuit removes them', async () => {
    await post(pat, '/message', { text: 'hi' }); await post(sam, '/message', { text: 'hi' });
    await out(pat.cookie, await formToken(secretOf(pat), 'sign-out'))();
    await biscuit('DELETE', `${sam.customer}/access/${sam.id}`);
    const kept = await waiting(pat);
    expect([kept.length, await waiting(sam), objectFor(sam.customer).tables()]).toEqual([1, [], 0]);
    await biscuit('DELETE', `${pat.customer}/sends/${kept[0].id}`);
    expect(objectFor(pat.customer).tables()).toBe(0); // the last of it
  });

  it('refuses something sent while the device is being removed', async () => {
    // At the last moment: after every check on the way in, just before it's saved.
    await invite(pat.name, pat.customer); // so there's still something here once it's gone
    const { store } = objectFor(pat.customer), send = store.send.bind(store);
    store.send = (s) => { void store.remove(pat.id); return send(s); };
    const r = await post(pat, '/message', { text: 'hi' });
    expect([r.status, await waiting(pat)]).toEqual([409, []]);
  });

  it('gives everyone who asks for a link the same answer, and only so many times', async () => {
    const ask = (email: string, ip = '203.0.113.5') => handlePortalRequest(new Request(`${HOST}/new-link`, { method: 'POST', headers: { origin: HOST, 'cf-connecting-ip': ip }, body: new URLSearchParams({ email }) }), { PUBLISH_TOKEN: TOKEN }, (c, r) => handleCustomerRequest(r, objectFor(c)));
    const answers = await Promise.all(['pat@example.com', 'nobody@example.com', 'x@y.test'].map(async (e) => { const r = await ask(e); return `${r.status}${await text(r)}`; }));
    expect(new Set(answers).size).toBe(1);
    await ask('a@b.test'); await ask('a@b.test');
    const box = objectFor(INBOX), before = box.everything();
    expect([(await ask('a@b.test')).status, box.everything() === before]).toEqual([429, true]);
    // Not readable in storage: neither what was typed nor who from.
    for (const s of ['example.com', '203.0.113', TOKEN]) expect(before).not.toContain(s);
    // One person has billions of IPv6 addresses, so those count by network.
    for (let i = 0; i < 5; i++) await ask('v6@b.test', `2001:db8:1:2:${i}::1`);
    expect([(await ask('v6@b.test', '2001:db8:1:2:ffff::9')).status, (await ask('v6@b.test', '2001:db8:1:3::1')).status]).toEqual([429, 200]);
    // A flood from everywhere fills up at 100, and still looks the same.
    for (let i = 0; i < 100; i++) await ask('f@b.test', `198.51.100.${i}`);
    expect([box.inbox.items().length, (await ask('z@b.test', '192.0.2.1')).status]).toEqual([100, 200]);
    time += 11 * 60_000; expect((await ask('a@b.test')).status).toBe(200);
    time += 31 * DAY; await box.inbox.sweep(); expect([box.tables(), box.alarm]).toEqual([0, null]);
  });

  it('answers nobody outside about its own workings', async () => {
    for (const path of ['/~ring', '//~ring', '/%7Ering']) expect((await call(path, { method: 'POST', body: pat.customer, cookie: pat.cookie })).status).toBe(404);
    expect((await call('/api/customers/inbox/sends', { token: TOKEN })).status).toBe(404);
    expect(objectFor(INBOX).tables()).toBe(0);
  });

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
    expect(JSON.parse(said)).toEqual({ access: [{ id: pat.id, made: time - 5 * DAY, entered: time - 5 * DAY, seen: time - 5 * DAY, copied: time - 5 * DAY }], can: ['sign', 'order', 'talk', 'place'] });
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
    await post(pat, '/message', { text: 'Marker message' }); await post(pat, '/answer', { quote: pat.ref, say: 'yes', name: 'Marker name' }, 1);
    await call('/new-link', { method: 'POST', body: 'email=marker%40acme.test' });
    const all = [...objects.all.values()].map((o) => o.everything()).join();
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
