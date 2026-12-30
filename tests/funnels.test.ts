import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { handleFunnelRequest, MAX_FUNNELS } from '../packages/storage/src/funnelRelay';
import { cleanFunnel, Funnel, FunnelStep, MAX_STEPS, renderStep, safeLink } from '../packages/storage/src/funnels';
import { funnelFigures, loadFunnelVisits, newFunnel, publishFunnel, takeDownFunnel } from '../packages/storage/src/funnelStore';
import { collectEnquiries, loadVisits, newWebForm, publishForm, takeDown } from '../packages/storage/src/webFormStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const KEY = newStorageKey(), PAY = 'https://buy.stripe.com/test_1';
function relay() {
  const m = new Map<string, string>();
  const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
    get: async (k) => m.get(k) ?? null, delete: async (k) => void m.delete(k), put: async (k, v) => void m.set(k, v),
    bump: async (k) => { const n = Number(m.get(k) || 0) + 1; m.set(k, String(n)); return n; },
    list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix)); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
  } };
  const at = Math.floor(Date.now() / 1000);
  const call = async (path: string, init: RequestInit = {}, now = at) => { const r = new Request(`https://relay.test${path}`, init); return (await handleFunnelRequest(r, env, now)) || (await handleFormRequest(r, env, now)) || new Response('{}', { status: 404 }); };
  /** As a person's browser opens it. */
  const open = (path: string, headers = {}) => call(path, { headers: { 'sec-fetch-dest': 'document', ...headers } });
  return { m, call, open, at };
}
let r: ReturnType<typeof relay>;
const via = ((u: string, i: any) => r.call(new URL(u).pathname, i)) as unknown as typeof fetch;
const store = new Map<string, string>();
const href = async (res: Response) => ((await res.text()).match(/class="go" href="([^"]+)"/)?.[1] ?? '').replace(/&amp;/g, '&');
const page = (key: string, o = {}): FunnelStep => ({ key, kind: 'page', title: key, words: '', points: [], button: 'Next', ...o }) as FunnelStep;
const pay = (o = {}): FunnelStep => ({ key: 'pay', kind: 'link', title: 'Pay', words: '', points: [], button: 'Pay £20', url: PAY, ...o }) as FunnelStep;
const send = async (path: string, now?: number) => {
  // Everything a browser would send, hidden boxes included.
  const hidden = Object.fromEntries([...(await (await r.call(path)).text()).matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((x) => [x[1], x[2]]));
  return r.call(path, { method: 'POST', body: new URLSearchParams({ q_name: 'Pat', q_email: 'pat@example.com', q_message: 'Hi', ...hidden }) }, now ?? r.at + 5);
};
const setUp = async (steps?: (form: string) => FunnelStep[]) => {
  const form = await publishForm({ ...newWebForm('Oak'), thanks: 'Got it, <b>thanks</b>.' }, via);
  const f = await publishFunnel({ ...newFunnel('Oak'), steps: (steps || ((id) => [page('offer'), { key: 'form', kind: 'form', formId: id }, pay()]))(form.id) }, via);
  return { form, f, go: `/go/${f.id}` };
};
const counts = async () => Object.fromEntries((await loadFunnelVisits(via)).map((v) => [v.form.split('.')[1], v.from]));

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  for (const t of db.tables) await t.clear();
  r = relay();
});
afterEach(() => vi.unstubAllGlobals());

describe('going through one', () => {
  it('leads from an advert to the form to the payment page, counting each, and the enquiry says which', async () => {
    const { form, f, go } = await setUp();
    const two = await href(await r.open(`${go}?from=van-sign`));
    expect(two).toBe(`${go}/form?w=link%3Avan-sign`);
    expect((await r.open(two)).status).toBe(200);
    const sent = await send(two);
    expect([sent.status, sent.headers.get('location')]).toEqual([303, `${go}/pay?w=link%3Avan-sign&sent=1`]);
    const last = await r.open(sent.headers.get('location')!), body = await last.clone().text();
    expect(body).toContain('Got it, &lt;b&gt;thanks&lt;/b&gt;.');
    expect([last.headers.get('set-cookie'), last.headers.get('content-security-policy')]).toEqual([null, expect.stringContaining("default-src 'none'")]);
    const out = await r.open(await href(last));
    expect([out.status, out.headers.get('location'), out.headers.get('referrer-policy')]).toEqual([302, PAY, 'no-referrer']);
    const one = { 'link:van-sign': 1 };
    expect(await counts()).toEqual({ offer: one, form: one, pay: one, out: one });
    // The form's own figures include it too, or it would have more enquiries than openings. The funnel's don't get mixed in.
    expect((await loadVisits(via)).map((v) => [v.form, v.from])).toEqual([[form.id, one]]);
    await collectEnquiries(via);
    expect(await db.enquiries.toArray()).toMatchObject([{ formId: form.id, funnel: f.id, from: 'link:van-sign', name: 'Pat' }]);
  });
  it('ends with the form’s thank-you if that’s the last page, and shows mistakes on the same page', async () => {
    const { go } = await setUp((id) => [page('offer'), { key: 'form', kind: 'form', formId: id }]);
    const bad = await r.call(`${go}/form`, { method: 'POST', body: new URLSearchParams({ q_name: 'Pat' }) });
    expect([bad.status, (await bad.text()).includes('Fill this in.')]).toEqual([400, true]);
    const ok = await send(`${go}/form`);
    expect([ok.status, (await ok.text()).includes('Thank you')]).toEqual([200, true]);
  });
  it('only says it arrived straight after a form, and has no button on a last page that stays', async () => {
    const { go } = await setUp((id) => [page('offer'), { key: 'form', kind: 'form', formId: id }, page('end')]);
    expect(await (await r.open(`${go}/offer?sent=1`)).text()).not.toContain('Got it');
    expect(await href(await r.open(`${go}/end?sent=1`))).toBe('');
  });
  it('doesn’t count programs, previews or a made-up source', async () => {
    const { go } = await setUp();
    await r.call(go);
    await r.open(go, { 'sec-purpose': 'prefetch' });
    expect(await counts()).toEqual({});
    await r.open(`${go}/form?w=<script>`);
    expect(await counts()).toEqual({ form: { direct: 1 } });
  });
  it('shows version A of a form that’s being tried two ways', async () => {
    const base = newWebForm('Oak'), form = await publishForm({ ...base, test: { id: '', title: 'Version B here', intro: '', points: [], button: 'Send', hide: [] } }, via);
    const f = await publishFunnel({ ...newFunnel('Oak'), steps: [page('offer'), { key: 'form', kind: 'form', formId: form.id }] }, via);
    for (let i = 0; i < 20; i++) expect(await (await r.open(`/go/${f.id}/form`)).text()).not.toContain('Version B here');
  });
});

describe('trying to break it', () => {
  it('only ever sends people where the business said', async () => {
    const { go } = await setUp();
    for (const q of ['?url=https://evil.test', '?w=https://evil.test', '?next=//evil.test']) expect((await r.open(`${go}/out${q}`)).headers.get('location')).toBe(PAY);
    const { go: other } = await setUp((id) => [page('offer'), { key: 'form', kind: 'form', formId: id }]);
    for (const p of [`${other}/out`, `${other}/nope`, `${other}/form/x`, '/go/x', '/go', `/go/${newRecordId()}`]) expect([p, (await r.open(p)).status]).toEqual([p, 404]);
    expect((await r.call(go, { method: 'POST' })).status).toBe(405);
    for (const bad of ['javascript:alert(1)', 'http://x.test', 'https://a:b@x.test', '//x.test', 'https://localhost', '']) expect(safeLink(bad)).toBe('');
  });
  it('can’t be made to run anything', () => {
    const x = '"><script>alert(1)</script>';
    const { funnel } = cleanFunnel({ business: x, colour: 'red;}</style>', steps: [pay({ title: x, words: x, points: [x], button: x, url: `https://x.test/${x}` })] });
    expect(renderStep(funnel, funnel.steps[0] as any, `/${x}`, x)).not.toContain('<script');
    expect(funnel.colour).toBe('#1f2937');
  });
  it('needs the pull token, a live form and room', async () => {
    const { f } = await setUp(), put = (id: string, body: unknown, token = 'pull') => r.call(`/funnels/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const id = newRecordId();
    expect([(await put(id, f, 'no')).status, (await put('x', f)).status, (await put(id, {})).status]).toEqual([401, 404, 400]);
    expect((await put(id, { ...f, steps: [page('a'), { key: 'b', kind: 'form', formId: newRecordId() }] })).status).toBe(409);
    for (let i = 1; i < MAX_FUNNELS; i++) expect((await put(newRecordId(), f)).status).toBe(200);
    expect([(await put(id, f)).status, (await put(f.id, f)).status]).toEqual([409, 200]);
  });
});

describe('what makes a funnel', () => {
  const id = newRecordId(), form: FunnelStep = { key: 'f', kind: 'form', formId: id }, says = (steps: unknown[]) => cleanFunnel({ business: 'Oak', steps }).problems.join(' ');
  it('is two to eight pages, with something to do, and anything that leaves last', () => {
    expect(says([page('a'), form])).toBe('');
    expect(says([page('a'), form, page('end', { button: '' })])).toBe('');
    expect(says([form])).toMatch(/at least two/);
    expect(says([page('a'), page('b')])).toMatch(/something for people to do/);
    expect(says([pay(), form])).toMatch(/last one/);
    expect(says([form, { ...form, key: 'g' }])).toMatch(/in twice/);
    expect(says([page('a'), page('a'), form])).toMatch(/same code/);
    expect(says([page('out'), form])).toMatch(/same code/);
    expect(says([page('a', { button: '' }), form])).toMatch(/button/);
    expect(says([page('a'), pay({ url: 'http://x' })])).toMatch(/https/);
    expect(says([...Array(MAX_STEPS)].map((_, i) => page(`p${i}`)).concat(form))).toMatch(/can have 8/);
  });
  it('keeps a form up while a funnel needs it, and says if the relay’s too old', async () => {
    const { form: live, f, go } = await setUp();
    await expect(takeDown(live.id, via)).rejects.toThrow(/page of your funnel/);
    await takeDownFunnel(f.id, via);
    expect((await r.open(go)).status).toBe(404);
    await takeDown(live.id, via);
    await expect(publishFunnel({ ...f, id: newRecordId() }, (async () => new Response('{"error":"Not found."}', { status: 404 })) as any)).rejects.toThrow(/without funnels/);
    expect(await db.funnels.count()).toBe(1);
  });
  it('can’t go live until the first page says something', () => expect(cleanFunnel(newFunnel('Oak')).problems).toEqual(['Page 1 needs a heading.', 'Page 2: choose a form.']));
  it('is shared with the team', () => expect(SYNCED_TABLES.some((s) => s.table === 'funnels')).toBe(true));
});

describe('where people drop out', () => {
  const F = newRecordId(), form = newRecordId(), f = { id: F, steps: [page('offer'), { key: 'form', kind: 'form', formId: form }, pay()] } as Pick<Funnel, 'id' | 'steps'>;
  const v = (key: string, n: number, day = '2026-12-29', funnel = F) => ({ form: `${funnel}.${key}`, day, from: { direct: n - 1, other: 1 } });
  const e = (o = {}) => ({ id: 'e', formId: form, funnel: F, receivedAt: '2026-12-29T10:00:00Z', status: 'new', contactId: 1, ...o }) as any;
  const inv = (o = {}) => ({ id: 'i', contactId: 1, status: 'paid', issueDate: '2026-12-30', payments: [{ amount: 20, amountGBP: 20, method: 'card' }], customerName: 'Pat', ...o }) as any;
  const r0 = { visits: [v('offer', 100), v('form', 40), v('pay', 30), v('out', 24)], enquiries: [e()], contacts: [{ id: 1, name: 'Pat', email: '' }] as any, invoices: [inv()] };
  it('finds the worst page, and never says more than everybody went on', () => {
    expect(funnelFigures(f, r0, null)).toMatchObject({ steps: [{ opened: 100, wentOn: 40 }, { opened: 40, wentOn: 75, enquiries: 1 }, { opened: 30, wentOn: 80 }], out: 24, enquiries: 1, bought: 1, paid: 20, worst: 'offer' });
    expect(funnelFigures(f, { ...r0, visits: [v('offer', 40), v('form', 60)] }, null).steps[0].wentOn).toBe(100);
    expect(funnelFigures(f, { ...r0, visits: [v('offer', 29), v('form', 2)] }, null)).toMatchObject({ steps: [{ wentOn: null }, { wentOn: null }, {}], worst: null });
  });
  it('leaves out spam, other funnels, earlier days and what they bought before', () => {
    const before = { ...r0, visits: [...r0.visits, v('offer', 500, '2026-01-01'), v('offer', 500, '2026-12-29', newRecordId())], enquiries: [e(), e({ id: 'x', status: 'spam', contactId: 2 }), e({ id: 'y', funnel: undefined, contactId: 3 })], invoices: [inv({ issueDate: '2026-12-01' }), inv({ status: 'void' })] };
    expect(funnelFigures(f, before, '2026-12-01')).toMatchObject({ steps: [{ opened: 100 }, {}, {}], enquiries: 1, bought: 0, paid: 0 });
  });
});
