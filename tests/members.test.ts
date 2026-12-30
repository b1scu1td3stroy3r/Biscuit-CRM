import { beforeEach, describe, expect, it } from 'vitest';
import { cleanCourse, coursePrint, fileId, lessonOpens, MAX_COURSE_FILE, MAX_FILES } from '../packages/storage/src/memberCourse';
import { handleMembersRequest, MEMBERS_COOKIE, QUESTIONS_EACH, ROUTES, runCommand, type Command, type MembersDesk, type RouteName } from '../packages/storage/src/members';
import { MAX_COURSES, MAX_GRANTS, MEMBER_KEEP, FileStore, MemberStore, filesOf, SHELF, ShelfStore } from '../packages/storage/src/membersStore';
import { saleRef } from '../packages/storage/src/courseSale';
import { signPayload } from '../packages/storage/src/edgeWorkerRelay';
import { formToken, linkAddress, newPortalId, newPortalSecret, openAsk, secretCheck } from '../packages/storage/src/portalKeys';
import { ASKS_EACH, DEVICE_IDLE, DEVICE_LIFE, INBOX, InboxStore, LINK_LIFE, MAX_ACCESS, type PortalStorage } from '../packages/storage/src/portalStore';
import { sqlite } from './portalObjects';

const WHSEC = 'whsec_for_tests_0123456789';
const HOST = 'https://members.test', TOKEN = 'publishing-token-for-tests-0123456789', DAY = 86_400_000;

/** Through JSON, as it is between a Worker and its storage. A file goes as it is. */
const wire = (r: unknown) => (r instanceof Uint8Array ? r : JSON.parse(JSON.stringify(r ?? null)));
describe.skipIf(!sqlite)('the members’ area', () => {
  let time: number;
  /** Stands in for Durable Objects: one database for each name, made the first time it's asked for. */
  let objects: Map<string, MembersDesk & { everything: () => string; tables: () => number; alarm: number | null }>;
  let asked: [string, Command['do']][], broken: boolean;
  const of = (name: string) => {
    let o = objects.get(name);
    if (!o) {
      let db = new sqlite.DatabaseSync(':memory:');
      const storage: PortalStorage = {
        sql: { exec: (q, ...v) => { const out = db.prepare(q).all(...v); return { toArray: () => out }; } },
        getAlarm: async () => o!.alarm, setAlarm: async (at) => { o!.alarm = at; },
        deleteAll: async () => { db = new sqlite.DatabaseSync(':memory:'); o!.alarm = null; },
      };
      const names = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
      o = { member: new MemberStore(storage, () => time), shelf: new ShelfStore(storage), files: new FileStore(storage), inbox: new InboxStore(storage, () => time), alarm: null, tables: () => names().length, everything: () => JSON.stringify(names().map((t: any) => db.prepare(`SELECT * FROM ${t.name}`).all())) };
      objects.set(name, o);
    }
    return o;
  };
  const call = (path: string, init: { method?: string; cookie?: string; origin?: string | null; token?: string; body?: string | Uint8Array<ArrayBuffer> } = {}) => {
    const headers: Record<string, string> = {}, origin = init.origin === undefined && init.method === 'POST' ? HOST : init.origin;
    if (origin) headers.origin = origin;
    if (init.cookie) headers.cookie = `${MEMBERS_COOKIE}=${init.cookie}`;
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    // Through JSON both ways, as it is between a Worker and its storage.
    return handleMembersRequest(new Request(HOST + path, { method: init.method, headers, body: init.body }), { PUBLISH_TOKEN: TOKEN, STRIPE_WEBHOOK_SECRET: WHSEC }, async (name, c, bytes) => {
      asked.push([name, c.do]);
      if (broken) throw new Error('over the limit');
      return wire(await runCommand(JSON.parse(JSON.stringify(c)), of(name), bytes));
    });
  };
  const biscuit = (method: string, path: string, body?: unknown) => call(`/api/${path}`, { method, token: TOKEN, body: body === undefined ? undefined : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) });

  interface Person { id: string; access: string; link: string; linkSecret: string; cookie: string }
  const secretOf = (p: Person) => p.cookie.split('.')[1];
  async function invite(id = newPortalId()): Promise<Person> {
    const access = newPortalId(), linkSecret = newPortalSecret();
    expect((await biscuit('PUT', `members/${id}/access/${access}`, { check: await secretCheck(linkSecret, 'link') })).status).toBe(200);
    return { id, access, linkSecret, link: linkAddress('', id, linkSecret), cookie: '' };
  }
  async function signIn(p: Person) {
    p.cookie = /^__Host-members=([^;]+)/.exec((await call(p.link, { method: 'POST' })).headers.get('set-cookie') || '')?.[1] || '';
    expect(p.cookie).not.toBe('');
    return p;
  }
  interface Course { id: string; lessons: string[]; name: string }
  const words = (name: string, lessons: string[], over = {}) => ({ business: 'Acme Marker', title: `${name} marker course`, about: `About ${name} marker`, inOrder: false, lessons: lessons.map((id, i) => ({ id, title: `${name} marker lesson ${i + 1}`, body: `Marker words ${name} ${i + 1}` })), ...over });
  async function publish(name: string, over = {}): Promise<Course> {
    const c = { id: newPortalId(), name, lessons: [newPortalId(), newPortalId(), newPortalId()] };
    expect((await biscuit('PUT', `courses/${c.id}`, words(name, c.lessons, over))).status).toBe(200);
    return c;
  }
  const grant = async (p: Person, c: Course, until: number | null = null) => expect((await biscuit('PUT', `members/${p.id}/courses/${c.id}`, { until })).status).toBe(200);
  const finish = async (p: Person, c: Course, lesson: string, o: { token?: string; origin?: string | null; cookie?: string } = {}) =>
    call(`/c/${c.id}/${lesson}`, { method: 'POST', cookie: 'cookie' in o ? o.cookie : p.cookie, origin: o.origin, body: new URLSearchParams({ token: o.token ?? (await formToken(secretOf(p), `finish|${c.id}|${lesson}`)) }).toString() });
  const doneBy = async (p: Person) => Object.fromEntries((await (await biscuit('GET', `members/${p.id}`)).json()).courses.map((g: any) => [g.course, g.done]));

  /** Pat has bought plumbing. Sam has bought tiling. Plastering is published, and neither has it. */
  let pat: Person, sam: Person, plumbing: Course, tiling: Course, plastering: Course;
  beforeEach(async () => {
    time = 1_800_000_000_000; objects = new Map(); asked = []; broken = false;
    [plumbing, tiling, plastering] = [await publish('Plumbing'), await publish('Tiling'), await publish('Plastering')];
    pat = await signIn(await invite()); sam = await signIn(await invite());
    await grant(pat, plumbing); await grant(sam, tiling);
  });

  it('lets somebody in, through a course, and shows only what’s theirs', async () => {
    const home = await (await call('/', { cookie: pat.cookie })).text();
    expect([home.includes('Plumbing marker course'), home.includes('Tiling'), home.includes('Plastering'), home.includes('0 of 3')]).toEqual([true, false, false, true]);
    const r = await call(`/c/${plumbing.id}/${plumbing.lessons[0]}`, { cookie: pat.cookie }), html = await r.text();
    expect([r.status, html.includes('Marker words Plumbing 1'), html.includes('Marker words Plumbing 2')]).toEqual([200, true, false]);
    expect(html).toContain(`value="${await formToken(secretOf(pat), `finish|${plumbing.id}|${plumbing.lessons[0]}`)}"`);
    const f = await finish(pat, plumbing, plumbing.lessons[0]);
    expect([f.status, f.headers.get('location')]).toEqual([303, `/c/${plumbing.id}`]);
    await finish(pat, plumbing, plumbing.lessons[0]);
    expect(await (await call(`/c/${plumbing.id}`, { cookie: pat.cookie })).text()).toContain('1 of 3 lessons done');
    expect([await doneBy(pat), await doneBy(sam)]).toEqual([{ [plumbing.id]: [plumbing.lessons[0]] }, { [tiling.id]: [] }]);
  });

  type Attack = () => Promise<Response>;
  const swaps = () => ({
    'no cookie': undefined, 'nonsense': 'x.y', 'the other’s ID': `${sam.id}.${secretOf(pat)}`, 'the other way round': `${pat.id}.${secretOf(sam)}`, 'an ID nobody has': `${newPortalId()}.${secretOf(pat)}`,
    'a guessed secret': `${pat.id}.${newPortalSecret()}`, 'the used link’s secret': `${pat.id}.${pat.linkSecret}`, 'the access ID': `${pat.id}.${pat.access}`, 'something extra': `${pat.cookie}.${sam.id}`,
    'the shelf': `${SHELF}.${secretOf(pat)}`, 'the inbox': `${INBOX}.${secretOf(pat)}`,
  });
  /** Somebody who had the course, and doesn't any more: taken away or refunded, run out, or their device removed. */
  const exes = async () => {
    const [ended, out, removed, idle] = await Promise.all([0, 1, 2, 3].map(async () => signIn(await invite())));
    for (const p of [ended, removed, idle]) await grant(p, plumbing);
    await grant(out, plumbing, time); // the last moment has passed
    await biscuit('DELETE', `members/${ended.id}/courses/${plumbing.id}`);
    await biscuit('DELETE', `members/${removed.id}/access/${removed.access}`);
    await biscuit('DELETE', `members/${idle.id}`);
    return [ended, out, removed, idle].map((p) => p.cookie);
  };
  const badTokens = [undefined, 'x', TOKEN.slice(0, -1), `${TOKEN}x`];
  const api = (method: string, path: string, body?: object): Attack[] => badTokens.map((token) => () => call(`/api/${path}`, { method, token, cookie: pat.cookie, body: method === 'PUT' ? JSON.stringify(body ?? {}) : undefined }));
  const badIds = (method: string, path: (id: string) => string, body?: object): Attack[] => ['x', SHELF, INBOX, '..%2f..', `${pat.id}x`, '__proto__'].map((id) => () => biscuit(method, path(id), body));
  const origins = [null, 'null', 'https://relay.test', 'https://evil.members.test', 'http://members.test', 'https://members.test:444'];
  /** Every way into a course, or a lesson, that mustn't work. */
  const into = async (path: (c: string, l: string) => string): Promise<Attack[]> => {
    const l = plumbing.lessons[0], get = (p: string, cookie?: string): Attack => () => call(p, { cookie });
    return [
      ...[...Object.values(swaps()), sam.cookie, ...(await exes())].map((c) => get(path(plumbing.id, l), c)),
      ...[[plastering.id, plastering.lessons[0]], [tiling.id, tiling.lessons[0]], [newPortalId(), l], ['x', l], [SHELF, l], ['..%2f..', l], [`${plumbing.id}%00`, l], [`${plumbing.id}' OR '1'='1`, l]].map(([c, x]) => get(path(c, x), pat.cookie)),
      () => call(path(plumbing.id, l), { token: TOKEN }), () => call(path(plumbing.id, l), { method: 'PUT', cookie: pat.cookie, token: TOKEN }), get(`${path(plumbing.id, l)}/`, pat.cookie), get(`/${path(plumbing.id, l)}`, pat.cookie),
    ];
  };
  // A course that's for sale is public, so nothing in this one says it's secret, apart from what's in the lessons.
  const SALE = { price: 2000, currency: 'gbp', days: 30, vat: true, seller: { address: '1 High Street', email: 'shop@example.com', phone: '' }, privacyUrl: '', pay: 'https://buy.stripe.com/test_abcdef123456' };
  async function onSale(over = {}) {
    const id = newPortalId(), course = cleanCourse({ business: 'The Shop', title: 'Knots', about: 'How to tie them.', inOrder: false, sale: { ...SALE, ...over }, lessons: [{ id: newPortalId(), title: 'One', body: 'Marker words' }] }).course;
    expect((await biscuit('PUT', `courses/${id}`, course)).status).toBe(200);
    return { id, form: { name: 'Lee', email: 'lee@example.com', home: '1', start: '1', shown: await saleRef(course as any) } };
  }
  async function order() {
    const { id: course, form } = await onSale(), r = await call(`/buy/${course}`, { method: 'POST', body: new URLSearchParams(form).toString() }), cookie = /^__Host-members=([^;]+)/.exec(r.headers.get('set-cookie') || '')![1], id = r.headers.get('location')!.slice(5), member = cookie.split('.')[0];
    return { id, course, cookie, member, ref: member + id };
  }
  const stripeSays = (o: { ref: string; course: string }, over = {}) => ({ type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000), data: { object: { id: `cs_test_${newPortalId().replace(/[-_]/g, 'a')}`, payment_status: 'paid', payment_intent: 'pi_abcdefgh12', amount_total: 2000, currency: 'gbp', client_reference_id: o.ref, metadata: { course: o.course }, ...over } } });
  const handle = (r: Request) => handleMembersRequest(r, { PUBLISH_TOKEN: TOKEN, STRIPE_WEBHOOK_SECRET: WHSEC }, async (name, c, bytes) => { asked.push([name, c.do]); return wire(await runCommand(JSON.parse(JSON.stringify(c)), of(name), bytes)); });
  const paidFor = async (o: { ref: string; course: string }) => { const body = JSON.stringify(stripeSays(o)); return (await (await handle(new Request(`${HOST}/stripe`, { method: 'POST', body, headers: { 'stripe-signature': await signPayload(WHSEC, body) } }))).json()).settled; };
  const bytesOf = (s: string) => new TextEncoder().encode(s), JPEG = new Uint8Array([0xff, 0xd8, 0xff, ...bytesOf('Marker picture')]);
  /** A course with everything in it: a picture, a file and a question in the first lesson, and another file in the second, which has to wait. */
  async function rich(name = 'Rich') {
    const id = newPortalId(), lessons = [newPortalId(), newPortalId()], file = bytesOf(`Marker file ${name}`), later = bytesOf(`Marker later ${name}`), pic = await fileId(JPEG), one = await fileId(file), two = await fileId(later);
    for (const [f, b] of [[pic, JPEG], [one, file], [two, later]] as const) expect((await biscuit('PUT', `courses/${id}/files/${f}`, b)).status).toBe(200);
    const course = { ...words(name, lessons, { inOrder: true, certificate: true }), lessons: [{ id: lessons[0], title: 'One marker', body: 'Marker words', pic: { id: pic, alt: 'A <marker> dial' }, files: [{ id: one, name: 'Guide é.pdf', size: file.length }], check: { q: 'Marker question?', options: ['Left', 'MARKER-RIGHT', ''], answer: 1, why: 'MARKER-WHY' } }, { id: lessons[1], title: 'Two marker', body: 'Marker words', files: [{ id: two, name: 'b.txt', size: later.length }] }] };
    expect((await biscuit('PUT', `courses/${id}`, course)).status).toBe(200);
    return { id, name, lessons, pic, one, two, course };
  }
  const answer = async (p: Person, c: { id: string; lessons: string[] }, n: string, lesson = c.lessons[0]) => call(`/c/${c.id}/${lesson}`, { method: 'POST', cookie: p.cookie, body: new URLSearchParams({ token: await formToken(secretOf(p), `finish|${c.id}|${lesson}`), answer: n }).toString() });
  const ATTACKS: Record<RouteName, () => Promise<Attack[]>> = {
    home: async () => [...Object.values(swaps()), (await exes())[2], (await exes())[3]].map((cookie) => () => call('/', { cookie })),
    course: () => into((c) => `/c/${c}`),
    lesson: async () => [
      ...(await into((c, l) => `/c/${c}/${l}`)),
      // A lesson of a course they haven't got, asked for through the one they have.
      ...[plastering.lessons[0], tiling.lessons[0], newPortalId(), 'x', plumbing.id].map((l) => () => call(`/c/${plumbing.id}/${l}`, { cookie: pat.cookie })),
    ],
    finish: async () => {
      const l = plumbing.lessons[0], mine = await formToken(secretOf(pat), `finish|${plumbing.id}|${l}`);
      return [
        ...[...Object.values(swaps()), sam.cookie, ...(await exes())].map((cookie) => () => finish(pat, plumbing, l, { cookie, token: mine })),
        ...['', 'x', await formToken(secretOf(sam), `finish|${plumbing.id}|${l}`), await formToken(secretOf(pat), 'sign-out'), await formToken(secretOf(pat), `finish|${plumbing.id}|${plumbing.lessons[1]}`)].map((token) => () => finish(pat, plumbing, l, { token })),
        ...origins.map((origin) => () => finish(pat, plumbing, l, { origin })),
        () => finish(pat, plastering, plastering.lessons[0]), () => finish(pat, plumbing, plastering.lessons[0]), () => finish(pat, plumbing, newPortalId()),
        () => call(`/c/${plumbing.id}/${l}`, { method: 'POST', cookie: pat.cookie, body: `token=${mine}&pad=${'x'.repeat(5000)}` }),
      ];
    },
    signOut: async () => {
      const t = await formToken(secretOf(pat), 'sign-out'), out = (cookie: string | undefined, token: string, origin?: string | null): Attack => () => call('/sign-out', { method: 'POST', cookie, origin, body: new URLSearchParams({ token }).toString() });
      return [...Object.values(swaps()).map((c) => out(c, t)), out(pat.cookie, ''), out(pat.cookie, await formToken(secretOf(sam), 'sign-out')), ...origins.map((o) => out(pat.cookie, t, o))];
    },
    newLink: async () => ['PUT', 'DELETE', 'PATCH'].map((method) => () => call('/new-link', { method, cookie: pat.cookie, token: TOKEN })),
    askLink: async () => [...origins.map((origin) => () => call('/new-link', { method: 'POST', origin, body: 'email=pat%40example.com' })), ...['', 'pat', 'a@b', '<b>@example.com', `${'x'.repeat(250)}@example.com`].map((email) => () => call('/new-link', { method: 'POST', body: new URLSearchParams({ email }).toString() }))],
    link: async () => [`/in/${pat.id}.${pat.linkSecret}`, `/in/${sam.id}.${pat.linkSecret}`, `/in/${pat.cookie}`, `/in/${newPortalId()}.${newPortalSecret()}`, '/in/x', `/in/${SHELF}.${newPortalSecret()}`].map((p) => () => call(p, { cookie: pat.cookie })),
    useLink: async () => {
      const fresh = await invite(pat.id);
      return [...[pat.link, `/in/${sam.id}.${fresh.linkSecret}`, `/in/${sam.cookie}`, `/in/${newPortalId()}.${newPortalSecret()}`, '/in/x'].map((p) => () => call(p, { method: 'POST' })), ...origins.map((origin) => () => call(fresh.link, { method: 'POST', origin }))];
    },
    buy: async () => [plastering.id, plumbing.id, newPortalId(), 'x', SHELF, '..%2f..'].map((id) => () => call(`/buy/${id}`, { cookie: pat.cookie })),
    order: async () => {
      const { id, form } = await onSale(), send = (over: Record<string, string>, o: { origin?: string | null; to?: string } = {}): Attack => () => call(`/buy/${o.to ?? id}`, { method: 'POST', origin: o.origin, body: new URLSearchParams({ ...form, ...over }).toString() });
      return [...origins.map((origin) => send({}, { origin })), ...[plastering.id, newPortalId(), 'x'].map((to) => send({}, { to })), send({ name: '' }), send({ name: 'x'.repeat(101) }), send({ email: 'pat' }), send({ home: '' }), send({ start: '' }), send({ shown: '' }), send({ shown: newPortalId() }), send({ pad: 'x'.repeat(5000) })];
    },
    bought: async () => ['PUT', 'DELETE', 'PATCH'].map((method) => () => call('/bought', { method, cookie: pat.cookie })),
    pay: async () => {
      const mine = await order(), other = await order();
      return [...[...Object.values(swaps()), pat.cookie, other.cookie].map((cookie) => () => call(`/pay/${mine.id}`, { cookie })), ...[newPortalId(), 'x', other.id, plumbing.id].map((id) => () => call(`/pay/${id}`, { cookie: mine.cookie }))];
    },
    askBack: async () => {
      const mine = await order(), other = await order(), unpaid = await order(), late = await order();
      for (const o of [mine, other, late]) expect(await paidFor(o)).toBe('in');
      const at = (o: { id: string; cookie: string }, x: { cookie?: string; token?: string; origin?: string | null } = {}): Attack => async () => call(`/refund/${o.id}`, { method: 'POST', cookie: 'cookie' in x ? x.cookie : mine.cookie, origin: x.origin, body: new URLSearchParams({ token: x.token ?? (await formToken(mine.cookie.split('.')[1], `refund|${o.id}`)) }).toString() });
      return [...[...Object.values(swaps()), other.cookie, pat.cookie].map((cookie) => at(mine, { cookie })), ...['', 'x', await formToken(mine.cookie.split('.')[1], 'sign-out')].map((token) => at(mine, { token })), ...origins.map((origin) => at(mine, { origin })), at(other), at({ id: newPortalId(), cookie: '' }),
        at(unpaid, { cookie: unpaid.cookie, token: await formToken(unpaid.cookie.split('.')[1], `refund|${unpaid.id}`) })];
    },
    stripe: async () => {
      const o = await order(), body = JSON.stringify(stripeSays(o)), now = Math.floor(Date.now() / 1000), send = (b: string, sig?: string): Attack => () => handle(new Request(`${HOST}/stripe`, { method: 'POST', body: b, headers: sig ? { 'stripe-signature': sig } : {} }));
      return [send(body), send(body, 'x'), send(body, await signPayload('whsec_someone_elses_0123', body)), send(body, 't=1,v1='), send(body, await signPayload(WHSEC, body, now - 3600)), send(body.replace('2000', '1'), await signPayload(WHSEC, body)), send(body, `t=${now},v1=${TOKEN}`), send('x'.repeat(300_000), await signPayload(WHSEC, 'x')), send('{', await signPayload(WHSEC, '{')), () => call('/stripe', { method: 'POST', cookie: pat.cookie, token: TOKEN, body })];
    },
    ready: async () => api('GET', 'stripe'),
    tellPaid: async () => { const o = await order(), paid = { id: 'cs_test_abcdefgh1', pi: '', amount: 2000, currency: 'gbp', at: 1 }, ok = { ref: o.ref, course: o.course, paid }; return [...api('PUT', 'paid', ok), ...[null, {}, { ...ok, course: 'x' }, { ...ok, paid: { ...paid, amount: -1 } }, { ...ok, paid: { ...paid, amount: 1.5 } }, { ...ok, paid: { ...paid, id: 'x' } }, { ...ok, paid: { ...paid, currency: 'gbp; ' } }].map((b) => () => biscuit('PUT', 'paid', b))]; },
    markOrder: async () => { const o = await order(); await paidFor(o); const path = `members/${o.member}/orders/${o.id}`; return [...api('PUT', path, { mark: 'taken' }), ...badIds('PUT', (id) => `members/${id}/orders/${o.id}`, { mark: 'taken' }), ...['who', 'session', 'paid', '', null, 'taken = 1, who'].map((mark) => () => biscuit('PUT', path, { mark }))]; },
    sales: async () => api('GET', 'sales'),
    doneSale: async () => [...api('DELETE', `sales/${newPortalId()}`), ...badIds('DELETE', (id) => `sales/${id}`)],
    file: async () => {
      const c = await rich(), other = await rich('Other'), at = (l: string, f: string, course = c.id) => `/c/${course}/${l}/f/${f}`, get = (p: string, cookie: string | undefined = pat.cookie): Attack => () => call(p, { cookie });
      await grant(pat, c as any);
      return [...[...Object.values(swaps()), sam.cookie, ...(await exes())].map((k): Attack => () => call(at(c.lessons[0], c.one), { cookie: k })),
        // One in another lesson, in a lesson that isn't open yet, in a course they haven't got, or through the one they have.
        get(at(c.lessons[0], c.two)), get(at(c.lessons[1], c.two)), get(at(other.lessons[0], other.one, other.id)), get(at(c.lessons[0], other.one)), get(at(other.lessons[0], other.one)), get(at(plumbing.lessons[0], c.one, plumbing.id)), get(at(c.lessons[0], newPortalId())), get(at(c.lessons[0], 'x')), get(at(c.lessons[0], '..%2f..')), get(`/files/${c.one}`), () => call(at(c.lessons[0], c.one), { token: TOKEN })];
    },
    question: async () => {
      const l = plumbing.lessons[0], mine = await formToken(secretOf(pat), `ask|${plumbing.id}|${l}`), send = (o: { cookie?: string; token?: string; origin?: string | null; to?: string; text?: string } = {}): Attack => () => call(o.to ?? `/ask/${plumbing.id}/${l}`, { method: 'POST', cookie: 'cookie' in o ? o.cookie : pat.cookie, origin: o.origin, body: new URLSearchParams({ token: o.token ?? mine, text: o.text ?? 'Hello' }).toString() });
      return [...[...Object.values(swaps()), sam.cookie, ...(await exes())].map((cookie) => send({ cookie })), ...['', 'x', await formToken(secretOf(pat), `finish|${plumbing.id}|${l}`), await formToken(secretOf(pat), `ask|${plumbing.id}|${plumbing.lessons[1]}`)].map((token) => send({ token })), ...origins.map((origin) => send({ origin })), send({ to: `/ask/${plastering.id}/${plastering.lessons[0]}` }), send({ to: `/ask/${plumbing.id}/${plastering.lessons[0]}` }), send({ text: '  ' }), send({ text: 'x'.repeat(30_000) })];
    },
    certificate: async () => { const c = await rich(); await grant(pat, c as any); return [...(await into((x) => `/certificate/${x}`)), () => call(`/certificate/${c.id}`, { cookie: pat.cookie })]; },
    makeCertificate: async () => {
      const c = await rich(); await grant(pat, c as any);
      const send = (id: string, cookie: string | undefined, origin?: string | null): Attack => () => call(`/certificate/${id}`, { method: 'POST', cookie, origin, body: 'name=Pat' });
      return [send(c.id, pat.cookie), send(plumbing.id, pat.cookie), send(plastering.id, pat.cookie), send(newPortalId(), pat.cookie), send(c.id, sam.cookie), ...Object.values(swaps()).map((k) => send(c.id, k)), ...origins.map((o) => send(c.id, pat.cookie, o))];
    },
    files: async () => [...api('GET', `courses/${plumbing.id}/files`), ...badIds('GET', (id) => `courses/${id}/files`)],
    putFile: async () => { const b = bytesOf('Marker'), id = await fileId(b), path = `courses/${plumbing.id}/files/${id}`; return [...api('PUT', path), ...badIds('PUT', (x) => `courses/${x}/files/${id}`), ...badIds('PUT', (x) => `courses/${plumbing.id}/files/${x}`), () => biscuit('PUT', path, bytesOf('Something else')), () => biscuit('PUT', path, new Uint8Array(0)), () => biscuit('PUT', path, new Uint8Array(MAX_COURSE_FILE + 1))]; },
    dropFile: async () => { const c = await rich(); return [...api('DELETE', `courses/${c.id}/files/${c.one}`), ...badIds('DELETE', (x) => `courses/${x}/files/${c.one}`)]; },
    questions: async () => api('GET', 'questions'),
    doneQuestion: async () => [...api('DELETE', `questions/${newPortalId()}`), ...badIds('DELETE', (id) => `questions/${id}`)],
    courses: async () => api('GET', 'courses'),
    putCourse: async () => [...api('PUT', `courses/${plumbing.id}`, words('Forged', [newPortalId()])), ...badIds('PUT', (id) => `courses/${id}`, words('Forged', [newPortalId()])), () => biscuit('PUT', `courses/${plumbing.id}`, {}), () => call(`/api/courses/${plumbing.id}`, { method: 'PUT', token: TOKEN, body: '{' }), () => call(`/api/courses/${plumbing.id}`, { method: 'PUT', token: TOKEN, body: 'x'.repeat(2 * 1024 * 1024 + 1) })],
    dropCourse: async () => [...api('DELETE', `courses/${plumbing.id}`), ...badIds('DELETE', (id) => `courses/${id}`)],
    member: async () => [...api('GET', `members/${pat.id}`), ...badIds('GET', (id) => `members/${id}`)],
    removeMember: async () => [...api('DELETE', `members/${pat.id}`), ...badIds('DELETE', (id) => `members/${id}`)],
    addLink: async () => {
      const check = await secretCheck(newPortalSecret(), 'link'), path = `members/${pat.id}/access/${newPortalId()}`;
      return [...api('PUT', path, { check }), ...badIds('PUT', (id) => `members/${id}/access/${newPortalId()}`, { check }), ...[{}, { check: 'x' }, { check: null }, null].map((b) => () => biscuit('PUT', path, b)), () => biscuit('PUT', `members/${pat.id}/access/${pat.access}`, { check })];
    },
    removeAccess: async () => [...api('DELETE', `members/${pat.id}/access/${pat.access}`), ...badIds('DELETE', (id) => `members/${pat.id}/access/${id}`)],
    grant: async () => {
      const path = `members/${pat.id}/courses/${plastering.id}`;
      return [...api('PUT', path, { until: null }), ...badIds('PUT', (id) => `members/${id}/courses/${plastering.id}`, { until: null }), ...[{}, { until: 0 }, { until: -1 }, { until: '2099-01-01' }, { until: 1.5 }, { until: true }, null].map((b) => () => biscuit('PUT', path, b))];
    },
    endGrant: async () => [...api('DELETE', `members/${pat.id}/courses/${plumbing.id}`), ...badIds('DELETE', (id) => `members/${pat.id}/courses/${id}`)],
    inbox: async () => api('GET', 'inbox'),
    doneInbox: async () => [...api('DELETE', `inbox/${newPortalId()}`), ...badIds('DELETE', (id) => `inbox/${id}`)],
  };
  it('never puts an answer in a page until they’ve got it right, and marks it itself', async () => {
    const c = await rich(); await grant(pat, c as any);
    const page = async () => (await call(`/c/${c.id}/${c.lessons[0]}`, { cookie: pat.cookie })).text(), told = (h: string) => /MARKER-WHY|You got this right|data-|answer="?1|correct/i.test(h);
    const before = await page(); expect([before.includes('MARKER-RIGHT'), before.includes('Marker question?'), told(before)]).toEqual([true, true, false]);
    for (const n of ['0', '2', '9', '', 'x', '1x', '-1', '01']) { const r = await answer(pat, c, n), h = await r.text(); expect([r.status, told(h), h.includes('Not quite')], n).toEqual([400, false, true]); }
    expect((await doneBy(pat))[c.id]).toEqual([]);
    expect((await call(`/c/${c.id}/${c.lessons[1]}`, { cookie: pat.cookie })).status).toBe(403);
    const r = await answer(pat, c, '1'); expect([r.status, r.headers.get('location')]).toEqual([303, `/c/${c.id}/${c.lessons[0]}`]);
    const after = await page(); expect([after.includes('MARKER-WHY'), after.includes('<b>MARKER-RIGHT</b>')]).toEqual([true, true]);
  });
  it('shows a picture and hands over a file, and nothing that isn’t what it says', async () => {
    const c = await rich(); await grant(pat, c as any);
    const at = (f: string, l = c.lessons[0]) => call(`/c/${c.id}/${l}/f/${f}`, { cookie: pat.cookie }), pic = await at(c.pic), file = await at(c.one), lesson = await call(`/c/${c.id}/${c.lessons[0]}`, { cookie: pat.cookie }), html = await lesson.text();
    expect([pic.status, pic.headers.get('content-type'), new Uint8Array(await pic.arrayBuffer())]).toEqual([200, 'image/jpeg', JPEG]);
    expect([await file.text(), file.headers.get('content-type'), file.headers.get('content-disposition'), file.headers.get('x-content-type-options')]).toEqual(['Marker file Rich', 'application/octet-stream', `attachment; filename="Guide _.pdf"; filename*=UTF-8''Guide%20%C3%A9.pdf`, 'nosniff']);
    expect([html.includes('alt="A &lt;marker&gt; dial"'), lesson.headers.get('content-security-policy')!.includes("img-src 'self'"), (await call(`/c/${plumbing.id}/${plumbing.lessons[0]}`, { cookie: pat.cookie })).headers.get('content-security-policy')!.includes('img-src')]).toEqual([true, true, false]);
    // A "picture" that's really a web page is only ever downloaded.
    const evil = bytesOf('<script>alert(1)</script>'), id = await fileId(evil); await biscuit('PUT', `courses/${c.id}/files/${id}`, evil);
    expect((await biscuit('PUT', `courses/${c.id}`, { ...c.course, lessons: [{ ...c.course.lessons[0], pic: { id, alt: 'x' } }] })).status).toBe(200);
    const bad = await at(id); expect([bad.headers.get('content-type'), bad.headers.get('content-disposition')!.startsWith('attachment')]).toEqual(['application/octet-stream', true]);
    await answer(pat, c, '1'); await biscuit('DELETE', `members/${pat.id}/courses/${c.id}`); expect((await at(id)).status).toBe(404);
  });
  it('won’t publish a course whose files aren’t there, and takes them away with it', async () => {
    const c = await rich(); await biscuit('DELETE', `courses/${c.id}/files/${c.one}`);
    expect((await biscuit('PUT', `courses/${c.id}`, c.course)).status).toBe(409);
    await biscuit('DELETE', `courses/${c.id}`); expect(of(filesOf(c.id)).tables()).toBe(0);
    const big = new Uint8Array(MAX_COURSE_FILE).fill(7), id = await fileId(big); expect((await biscuit('PUT', `courses/${c.id}/files/${id}`, big)).status).toBe(200);
    expect(of(filesOf(c.id)).files.get(id)).toEqual(big);
    for (let i = 0; i < MAX_FILES * 2 - 1; i++) of(filesOf(c.id)).files.put(`f${i}`, bytesOf('x'), MAX_FILES * 2);
    const more = bytesOf('one more'); expect((await biscuit('PUT', `courses/${c.id}/files/${await fileId(more)}`, more)).status).toBe(409);
  });
  it('sends a question locked, to the business and nobody else, and slows down a flood', async () => {
    const l = plumbing.lessons[0], send = async (text: string) => (await call(`/ask/${plumbing.id}/${l}`, { method: 'POST', cookie: pat.cookie, body: new URLSearchParams({ token: await formToken(secretOf(pat), `ask|${plumbing.id}|${l}`), text }).toString() })).status;
    expect(await send('SECRET-QUESTION')).toBe(200); expect(of(INBOX).everything()).not.toContain('SECRET-QUESTION');
    const [i] = (await (await biscuit('GET', 'questions')).json()).items, x = JSON.parse(i.body); expect([x.member, x.course, x.lesson, ((await openAsk(TOKEN, i.id, x.text)) as any).text]).toEqual([pat.id, plumbing.id, l, 'SECRET-QUESTION']);
    const got: number[] = []; for (let n = 0; n < QUESTIONS_EACH; n++) got.push(await send('again')); expect(got).toEqual([...Array(QUESTIONS_EACH - 1).fill(200), 429]);
    // Each list has only its own, so an older Biscuit can't collect a question as something else and throw it away.
    expect([(await (await biscuit('GET', 'inbox')).json()).items, (await (await biscuit('GET', 'sales')).json()).items]).toEqual([[], []]);
  });
  it('makes a certificate from what’s typed, once every lesson’s done, and keeps no name', async () => {
    const c = await rich(); await grant(pat, c as any);
    await answer(pat, c, '1'); await finish(pat, c as any, c.lessons[1]);
    expect(await (await call(`/c/${c.id}`, { cookie: pat.cookie })).text()).toContain(`/certificate/${c.id}`);
    const make = (name: string) => call(`/certificate/${c.id}`, { method: 'POST', cookie: pat.cookie, body: new URLSearchParams({ name }).toString() }), r = await make('<b>Zebedee</b> Quill'), h = await r.text();
    expect([r.status, h.includes('&lt;b&gt;Zebedee&lt;/b&gt; Quill'), h.includes('isn’t a qualification'), (await make(' ')).status]).toEqual([200, true, true, 400]);
    expect([...objects.values()].map((o) => o.everything()).join()).not.toContain('Zebedee');
    // Finished or not, there isn't one unless the business wants there to be.
    await biscuit('PUT', `courses/${c.id}`, { ...c.course, certificate: 'yes' });
    expect([(await make('Pat')).status, (await call(`/certificate/${c.id}`, { cookie: pat.cookie })).status, (await (await call(`/c/${c.id}`, { cookie: pat.cookie })).text()).includes('certificate')]).toEqual([404, 404, false]);
  });
  it('has attacks for every address', () => expect(Object.keys(ATTACKS).sort()).toEqual(Object.keys(ROUTES).sort()));

  for (const name of Object.keys(ROUTES) as RouteName[]) {
    it(`gives nothing away and changes nothing: ${name}`, async () => {
      const attacks = await ATTACKS[name]();
      expect(attacks.length).toBeGreaterThan(2);
      const known = new Set(objects.keys()), all = () => [...known].map((k) => of(k).everything()).join('\n'), before = all();
      asked = [];
      for (const [i, attack] of attacks.entries()) {
        const r = await attack(), body = await r.text();
        expect([r.status >= 400 && r.status < 500, /marker|Marker|Acme/.test(body), r.headers.get('set-cookie')], `${name} ${i}: ${r.status}`).toEqual([true, false, null]);
      }
      expect(all()).toBe(before);
      // Nobody who's turned away gets as far as the words of a lesson, or a file. (Whether a file's in a lesson they can open takes looking at the lesson.)
      expect(asked.filter(([, c]) => c === 'fileGet' || (c === 'shelfLesson' && name !== 'file'))).toEqual([]);
      for (const [id, o] of objects) if (!known.has(id)) expect([o.tables(), o.alarm], 'an unknown ID left something behind').toEqual([0, null]);
    });
  }

  it('gives one answer whether it’s not bought, run out, taken away or never there, and one to anybody not signed in', async () => {
    const read = async (path: string, cookie?: string) => { const r = await call(path, { cookie }); return `${r.status} ${(await r.text()).replace(/nonce="[^"]+"/g, '')}`; };
    const [ended, out] = await exes(), at = (c: string) => `/c/${c}/${plumbing.lessons[0]}`;
    const inside = await Promise.all([[at(plastering.id), pat.cookie], [at(newPortalId()), pat.cookie], [at('x'), pat.cookie], [at(plumbing.id), ended], [at(plumbing.id), out], [`/c/${plastering.id}`, pat.cookie]].map(([p, c]) => read(p, c)));
    const outside = await Promise.all([at(plumbing.id), at(newPortalId()), at('x'), '/'].map((p) => read(p)));
    expect([new Set(inside).size, new Set(outside).size]).toEqual([1, 1]);
  });
  it('asks their own storage before the course is looked for, and doesn’t look if it’s no', async () => {
    asked = [];
    await call(`/c/${plastering.id}/${plastering.lessons[0]}`, { cookie: pat.cookie });
    expect(asked).toEqual([[pat.id, 'may']]);
    asked = [];
    await call(`/c/${plumbing.id}/${plumbing.lessons[0]}`, { cookie: pat.cookie });
    expect(asked).toEqual([[pat.id, 'may'], [SHELF, 'shelfAbout'], [SHELF, 'shelfLesson']]);
  });
  it('lets nobody in when the storage can’t answer', async () => {
    broken = true;
    for (const r of [await call('/', { cookie: pat.cookie }), await call(`/c/${plumbing.id}/${plumbing.lessons[0]}`, { cookie: pat.cookie }), await call(pat.link, { method: 'POST' }), await biscuit('GET', `members/${pat.id}`)]) expect([r.status, r.headers.get('set-cookie'), /marker/i.test(await r.text())]).toEqual([503, null, false]);
  });

  it('ends on time, even with the page open, and picks up where they were if it’s given back', async () => {
    const until = time + DAY;
    await grant(pat, plumbing, until);
    await finish(pat, plumbing, plumbing.lessons[0]);
    time = until - 1;
    expect((await call(`/c/${plumbing.id}`, { cookie: pat.cookie })).status).toBe(200);
    time = until;
    expect([(await call(`/c/${plumbing.id}`, { cookie: pat.cookie })).status, (await finish(pat, plumbing, plumbing.lessons[1])).status]).toEqual([404, 404]);
    expect(await (await call('/', { cookie: pat.cookie })).text()).toContain('nothing for you to open');
    // Ending what's already run out doesn't move the date.
    time += DAY; await biscuit('DELETE', `members/${pat.id}/courses/${plumbing.id}`);
    expect((await (await biscuit('GET', `members/${pat.id}`)).json()).courses).toEqual([{ course: plumbing.id, until, done: [plumbing.lessons[0]] }]);
    await grant(pat, plumbing);
    expect(await (await call(`/c/${plumbing.id}`, { cookie: pat.cookie })).text()).toContain('1 of 3');
  });
  it('says when it ends on the business’s own clock', async () => {
    const c = await publish('Abroad', { place: { country: 'NZ', zone: 'Pacific/Auckland' } }), until = Date.parse('2027-03-01T12:30:00Z');
    await grant(pat, c, until); await grant(pat, plumbing, until);
    const html = await (await call('/', { cookie: pat.cookie })).text();
    expect([html.includes('until 2 March 2027'), html.includes('until 1 March 2027')]).toEqual([true, true]);
  });
  it('checks again at the moment a lesson’s marked, in case it ended on the way', () => {
    const m = of(pat.id).member;
    return secretCheck(secretOf(pat), 'device').then((check) => {
      expect(m.markDone(check, plastering.id, 'a', ['a'])).toBe(false);
      m.end(plumbing.id);
      expect(m.markDone(check, plumbing.id, 'a', ['a'])).toBe(false);
      expect(m.grants()[0].done).toEqual([]);
    });
  });
  // Something in front of each of these would stop it as well. They have to hold by themselves.
  it('has inner locks that hold without the outer ones', async () => {
    const shelf = of(SHELF).shelf, fresh = await invite(pat.id), link = await secretCheck(fresh.linkSecret, 'link'), m = of(pat.id).member;
    expect([shelf.lesson(plumbing.id, plastering.lessons[0]), shelf.lesson(plastering.id, plastering.lessons[0])?.id]).toEqual([null, plastering.lessons[0]]);
    expect([m.device(link), m.mine(link), m.may(link, plumbing.id), m.link(link)]).toEqual([null, null, 'signed out', fresh.access]);
    expect(m.link(await secretCheck(secretOf(pat), 'device'))).toBeNull();
  });
  it('keeps lessons in order if the business wants', async () => {
    const c = await publish('Ordered', { inOrder: true });
    await grant(pat, c);
    const status = async (i: number) => { const r = await call(`/c/${c.id}/${c.lessons[i]}`, { cookie: pat.cookie }); return [r.status, (await r.text()).includes('Marker words')]; };
    expect([await status(0), await status(1), (await finish(pat, c, c.lessons[1])).status]).toEqual([[200, true], [403, false], 403]);
    await finish(pat, c, c.lessons[0]);
    expect([await status(0), await status(1), await status(2)]).toEqual([[200, true], [200, true], [403, false]]);
    expect(lessonOpens({ inOrder: false, lessons: [{ id: 'a', title: '' }] }, [], 'b')).toBe(false);
  });

  it('lets a link in once, and not after 7 days', async () => {
    const p = await invite(pat.id);
    for (let i = 0; i < 3; i++) expect((await call(p.link)).status).toBe(200); // scanners
    const both = await Promise.all([1, 2, 3].map(() => call(p.link, { method: 'POST' })));
    expect(both.map((r) => r.status).sort()).toEqual([303, 404, 404]);
    expect(both.find((r) => r.status === 303)!.headers.get('set-cookie')).toMatch(/^__Host-members=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    const late = await invite(); time += LINK_LIFE;
    expect([(await call(late.link)).status, (await call(late.link, { method: 'POST' })).status]).toEqual([404, 404]);
  });
  it('signs a device out after 30 days away and 90 at most, and on request', async () => {
    const at = async () => (await call('/', { cookie: pat.cookie })).status;
    for (let d = 0; d < 80; d += 20) { time += 20 * DAY; expect(await at()).toBe(200); }
    time += DEVICE_LIFE - 80 * DAY; expect(await at()).toBe(403);
    time -= DEVICE_LIFE; sam = await signIn(await invite(sam.id));
    time += DEVICE_IDLE; expect((await call('/', { cookie: sam.cookie })).status).toBe(403);
    const jo = await signIn(await invite()), r = await call('/sign-out', { method: 'POST', cookie: jo.cookie, body: new URLSearchParams({ token: await formToken(secretOf(jo), 'sign-out') }).toString() });
    expect([r.status, r.headers.get('set-cookie')!.includes('Max-Age=0'), (await call('/', { cookie: jo.cookie })).status]).toEqual([200, true, 403]);
  });
  it('holds so many devices, courses and grants', async () => {
    const id = newPortalId();
    for (let i = 0; i < MAX_ACCESS; i++) await invite(id);
    expect((await biscuit('PUT', `members/${id}/access/${newPortalId()}`, { check: await secretCheck(newPortalSecret(), 'link') })).status).toBe(409);
    for (let i = 0; i < MAX_GRANTS; i++) expect((await biscuit('PUT', `members/${id}/courses/${newPortalId()}`, { until: null })).status).toBe(200);
    expect((await biscuit('PUT', `members/${id}/courses/${newPortalId()}`, { until: null })).status).toBe(409);
    for (let i = 3; i < MAX_COURSES; i++) await publish('More');
    expect([(await biscuit('PUT', `courses/${newPortalId()}`, words('Extra', [newPortalId()]))).status, (await biscuit('PUT', `courses/${plumbing.id}`, words('Changed', plumbing.lessons))).status]).toEqual([409, 200]);
  });
  it('forgets somebody 90 days after they can’t open anything', async () => {
    await biscuit('DELETE', `members/${pat.id}/courses/${plumbing.id}`);
    time += MEMBER_KEEP - 1; await of(pat.id).member.sweep(); await of(sam.id).member.sweep();
    expect(of(pat.id).tables()).toBeGreaterThan(0);
    time += 1; await of(pat.id).member.sweep(); await of(sam.id).member.sweep();
    expect([of(pat.id).tables(), of(pat.id).alarm, of(sam.id).tables() > 0]).toEqual([0, null, true]); // Sam's is for good
  });
  it('changes a course for everyone at once, takes it down, and says if it isn’t what was published', async () => {
    await finish(pat, plumbing, plumbing.lessons[0]); await finish(pat, plumbing, plumbing.lessons[1]);
    const next = words('New', [plumbing.lessons[1], newPortalId()]), r = await (await biscuit('PUT', `courses/${plumbing.id}`, next)).json();
    expect((await (await biscuit('GET', 'courses')).json()).courses.find((c: any) => c.id === plumbing.id)).toEqual({ id: plumbing.id, print: r.print });
    expect(r.print).toBe(await coursePrint(cleanCourse(next).course));
    const html = await (await call(`/c/${plumbing.id}`, { cookie: pat.cookie })).text();
    expect([html.includes('1 of 2'), html.includes('Plumbing marker')]).toEqual([true, false]);
    expect((await call(`/c/${plumbing.id}/${plumbing.lessons[0]}`, { cookie: pat.cookie })).status).toBe(404);
    await biscuit('DELETE', `courses/${plumbing.id}`);
    expect([(await call(`/c/${plumbing.id}`, { cookie: pat.cookie })).status, of(SHELF).everything().includes('New marker')]).toEqual([404, false]);
  });

  it('takes requests for a link quietly, locked, and not too many', async () => {
    const ask = (email: string) => call('/new-link', { method: 'POST', body: new URLSearchParams({ email }).toString() });
    const said = await Promise.all(['pat@example.com', 'nobody@example.com'].map(async (e) => (await (await ask(e)).text()).replace(/nonce="[^"]+"/g, '')));
    expect([said[0] === said[1], of(INBOX).everything().includes('example')]).toEqual([true, false]);
    const { items } = await (await biscuit('GET', 'inbox')).json();
    expect(((await openAsk(TOKEN, items[0].id, JSON.parse(items[0].body))) as any).email).toMatch(/@example\.com$/);
    for (let i = 2; i < ASKS_EACH; i++) await ask('x@example.com');
    expect((await ask('x@example.com')).status).toBe(429);
    await biscuit('DELETE', `inbox/${items[0].id}`);
    expect((await (await biscuit('GET', 'inbox')).json()).items).toHaveLength(ASKS_EACH - 1);
  });
  it('keeps nothing about who somebody is, and nothing that opens anything', () => {
    const kept = of(pat.id).everything();
    for (const secret of [secretOf(pat), pat.linkSecret, TOKEN]) expect(kept).not.toContain(secret);
    expect(kept).not.toMatch(/@|marker/i);
  });
  it('can’t be made to run anything, and only publishes the fields it knows', async () => {
    const x = '"><script>alert(1)</script><img src=x onerror=alert(1)>', id = newPortalId();
    const c = { id: newPortalId(), lessons: [id], name: 'x' };
    await biscuit('PUT', `courses/${c.id}`, { business: x, title: x, about: x, notes: 'SECRET-NOTE', price: 10, lessons: [{ id, title: x, body: `${x}\n**${x}** https://a.test/"onclick=x`, link: `https://video.test/${x}`, answer: 'SECRET-ANSWER', draft: 'SECRET-DRAFT' }] });
    await grant(pat, c);
    for (const p of ['/', `/c/${c.id}`, `/c/${c.id}/${id}`]) {
      const r = await call(p, { cookie: pat.cookie }), html = await r.text();
      expect([/<script|<img|<[^>]*\sonclick=/i.test(html), r.headers.get('content-security-policy')!.includes("default-src 'none'"), r.headers.get('content-security-policy')!.includes('script'), r.headers.get('cache-control')]).toEqual([false, true, false, 'no-store']);
    }
    expect(of(SHELF).everything()).not.toContain('SECRET');
  });
  it('says what’s wrong with a course', () => {
    const l = (o = {}) => ({ id: newPortalId(), title: 'One', body: 'Words', ...o }), says = (o: object) => cleanCourse({ business: 'Acme', title: 'Course', lessons: [l()], ...o }).problems.join(' ');
    const same = l();
    expect(says({})).toBe('');
    for (const [o, why] of [[{ business: '' }, /business name/], [{ title: ' ' }, /title/], [{ lessons: [] }, /Add a lesson/], [{ lessons: [same, same] }, /mixed up/], [{ lessons: [l({ id: 'x' })] }, /proper ID/], [{ lessons: [l({ body: '' })] }, /nothing in it/], [{ lessons: [l({ link: 'javascript:alert(1)' })] }, /https/], [{ lessons: [l({ body: 'x'.repeat(10_001) })] }, /too long/], [{ lessons: Array.from({ length: 31 }, () => l()) }, /can have 30/]] as const) expect(says(o)).toMatch(why);
    expect(says({ lessons: [l({ body: '', link: 'https://video.test/a' })] })).toBe('');
  });
  it('isn’t open without a proper token or https', async () => {
    const at = (url: string, token: string) => handleMembersRequest(new Request(url), { PUBLISH_TOKEN: token }, async () => { throw new Error('asked'); });
    expect([(await at(`${HOST}/`, 'short')).status, (await at(`${HOST}/`, '')).status, (await at('http://members.test/', TOKEN)).status]).toEqual([503, 503, 400]);
  });
});
