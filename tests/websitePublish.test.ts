import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { fingerprint } from '../packages/storage/src/websitePages';
import { gapsIn } from '../packages/storage/src/website';
import { addPic, download, fillIn, loadLast, loadSite, newPage, prepare, savePage, saveSite, startSite } from '../packages/storage/src/websiteStore';
import { connectWebsite, forgetWebsiteLink, loadWebsiteLink, lookAtWebsite, updateWebsite } from '../packages/storage/src/websitePublish';

const who = vi.hoisted(() => ({ sample: false, other: null as string | null }));
vi.mock('../packages/storage/src/workspace', async (real) => ({ ...(await real<object>()), isSample: () => who.sample, usedByAnotherCompany: (_: string, same: (v: any) => boolean) => (who.other && same({ url: 'https://biscuit-website.me.workers.dev' }) ? who.other : null) }));
afterEach(() => { who.sample = false; who.other = null; });

const store: Record<string, string> = {};
vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } });
const MD = { id: 1, department: 'MD', name: 'Sam' }, REP = { id: 2, department: 'Sales', name: 'Ali' };
const FOLDER = join(__dirname, '../workers/website'), SOURCE = readFileSync(join(FOLDER, 'src/index.js'), 'utf8'), TOML = readFileSync(join(FOLDER, 'wrangler.toml.example'), 'utf8');
const URL_ = 'https://biscuit-website.me.workers.dev', TOKEN = 'a'.repeat(64), KEY = 'cf-key-MARKER', ACCOUNT = '0123456789abcdef'.repeat(2), NAME = 'biscuit-website';
const load = (code: string) => new Function(code.replace(/export default (site\(\);)\s*$/, 'return $1'))() as { fetch(r: Request, env: any): Promise<Response> };
const noWait = async () => {};

/** Cloudflare, as its guide and TEST 74 describe it, running whatever code it was last sent. */
function cloudflare() {
  const c = {
    env: { PUBLISH_TOKEN: TOKEN, CLOUDFLARE_KEY: KEY, CLOUDFLARE_ACCOUNT: ACCOUNT, WORKER_NAME: NAME } as Record<string, string>, code: SOURCE,
    held: new Map<string, { type: string; body: string }>(), live: {} as Record<string, string>, metas: [] as any[], calls: [] as string[], names: [NAME], kv: 403, list: 200, fail: '' as string, bucket: 2,
    // to the website
    site: (async (url: any, init?: any) => load(c.code).fetch(new Request(url, init), c.env)) as typeof fetch,
    // from the website to Cloudflare
    api: async (url: string, init: any): Promise<Response> => {
      const path = url.replace('https://api.cloudflare.com/client/v4', ''), auth = new Headers(init.headers).get('Authorization'), method = init.method ?? 'GET', base = `/accounts/${ACCOUNT}/workers`;
      c.calls.push(`${method} ${path}`);
      const no = (status: number) => Response.json({ errors: [{ code: 10000, message: 'Authentication error' }], echo: KEY }, { status });
      if (c.fail && path.includes(c.fail)) return no(403);
      if (path === `${base}/assets/upload?base64=true`) {
        if (auth !== 'Bearer up.load.pass') return no(401);
        const form = await new Response(init.body, { headers: { 'Content-Type': new Headers(init.headers).get('Content-Type')! } }).formData();
        for (const [h, f] of form) c.held.set(h, { type: (f as File).type, body: await (f as File).text() });
        const all = Object.values(c.live).every((h) => c.held.has(h)) && Object.values(waiting).every((h) => c.held.has(h));
        return all ? Response.json({ result: { jwt: 'com.plete.pass' } }, { status: 201 }) : Response.json({ result: {} }, { status: 202 });
      }
      if (auth !== `Bearer ${KEY}`) return no(401);
      if (path.endsWith('/storage/kv/namespaces')) return c.kv === 200 ? Response.json({ result: [] }) : no(c.kv);
      if (path === `${base}/scripts`) return c.list === 200 ? Response.json({ result: c.names.map((id) => ({ id })) }) : no(c.list);
      if (path === `${base}/scripts/${NAME}/assets-upload-session`) {
        const m = JSON.parse(init.body).manifest; waiting = Object.fromEntries(Object.entries<any>(m).map(([p, f]) => [p, f.hash]));
        const need = [...new Set(Object.values(waiting))].filter((h) => !c.held.has(h)), buckets: string[][] = [];
        for (let i = 0; i < need.length; i += c.bucket) buckets.push(need.slice(i, i + c.bucket));
        return Response.json({ result: { jwt: need.length ? 'up.load.pass' : 'com.plete.pass', buckets } });
      }
      if (path === `${base}/scripts/${NAME}` && method === 'PUT') {
        const form = init.body as FormData, meta = JSON.parse(await (form.get('metadata') as File).text());
        if (meta.assets.jwt !== 'com.plete.pass') return no(400);
        c.metas.push(meta); c.code = await (form.get(meta.main_module) as File).text(); c.live = waiting;
        c.env = { ...Object.fromEntries(Object.entries(c.env).filter(([k]) => meta.keep_bindings.includes('secret_text') && k !== 'SITE')), ...Object.fromEntries(meta.bindings.map((b: any) => [b.name, b.text])) };
        return Response.json({ result: {} });
      }
      return no(404);
    },
    page: (p: string) => atob(c.held.get(c.live[p])!.body),
  };
  let waiting: Record<string, string> = {};
  vi.stubGlobal('fetch', c.api);
  return c;
}
type CF = ReturnType<typeof cloudflare>;
const ask = (c: CF, path: string, init: RequestInit = {}, token = TOKEN) => c.site(`${URL_}/_publish/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } });
const post = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const F = { hash: 'b'.repeat(32), size: 3 }, OK = { '/index.html': F, '/404.html': F };

async function ready() {
  await startSite('trade', 'sole');
  await fillIn(Object.fromEntries(gapsIn(await db.webPages.toArray()).map((g) => [g, 'Joinery in Leeds'])));
  const s = (await loadSite())!;
  await saveSite({ ...s, name: 'Oak & Co', details: { ...s.details, legal: 'sole', name: 'Oak & Co', owner: 'Sam Oak', address: '1 High Street,\nLeeds', email: 'hi@oak.example', phone: '0113 496 0000', addressOk: true } }, MD);
}
const update = async (c: CF, over = false, who: typeof MD = MD) => updateWebsite(who, (await prepare()).prints, over, undefined, c.site, noWait);
let c: CF;
beforeEach(async () => {
  for (const k of Object.keys(store)) delete store[k];
  await Promise.all([db.website, db.webPages, db.webPics].map((t: any) => t.clear()));
  c = cloudflare();
});

describe('connecting', () => {
  it('keeps the address and token once the key is known to be safe', async () => {
    await connectWebsite(`${URL_}/anything`, ` ${TOKEN} `, c.site);
    expect(loadWebsiteLink()).toEqual({ url: URL_, token: TOKEN });
    forgetWebsiteLink(); expect(loadWebsiteLink()).toBeNull();
  });
  it('refuses a key that can do more, or can’t do this', async () => {
    const tried = async () => connectWebsite(URL_, TOKEN, c.site).then(() => 'connected', (e) => e.message);
    c.names = [NAME, 'biscuit-customer-portal']; expect(await tried()).toMatch(/can do more/);
    c.names = [NAME]; c.kv = 200; expect(await tried()).toMatch(/can do more/);
    c.kv = 500; expect(await tried()).toMatch(/couldn’t be checked. Try again/);
    c.kv = 403; c.names = []; expect(await tried()).toMatch(/run out, or be for something else/);
    c.names = [NAME]; c.list = 401; expect(await tried()).toMatch(/run out.*401: 10000 Authentication error/);
    expect(loadWebsiteLink()).toBeNull();
  });
  it('refuses other addresses, a wrong token and other websites', async () => {
    await expect(connectWebsite('nope', TOKEN, c.site)).rejects.toThrow(/isn’t right/);
    for (const u of ['http://biscuit-website.me.workers.dev', 'https://oak.example', 'https://workers.dev.evil.example']) await expect(connectWebsite(u, TOKEN, c.site), u).rejects.toThrow(/workers\.dev/);
    await expect(connectWebsite(URL_, 'wrong', c.site)).rejects.toThrow(/refused the publishing token/);
    await expect(connectWebsite(URL_, ' ', c.site)).rejects.toThrow(/Paste/);
    await expect(connectWebsite(URL_, TOKEN, async () => new Response('<h1>hi', { status: 404 }))).rejects.toThrow(/isn’t set up/);
    await expect(connectWebsite(URL_, TOKEN, async () => Response.json({ biscuit: 'portal' }))).rejects.toThrow(/isn’t set up/);
  });
});

it('a second company can’t use the first one’s, and the sample business uses none', async () => {
  who.other = 'Alpha'; await expect(connectWebsite(URL_, TOKEN, c.site)).rejects.toThrow(/Alpha already uses/);
  who.other = null; who.sample = true; await expect(connectWebsite(URL_, TOKEN, c.site)).rejects.toThrow(/sample business/);
  expect([c.calls, loadWebsiteLink()]).toEqual([[], null]);
});

describe('Update my website', () => {
  beforeEach(async () => { await ready(); await connectWebsite(URL_, TOKEN, c.site); });

  it('puts up exactly what the ZIP would have, with its own safety settings', async () => {
    await addPic('data:image/png;base64,iVBORw0K', 'Logo', true).then(async (logo) => saveSite({ ...(await loadSite())!, logo }, MD));
    const { files } = await prepare(), r = await update(c);
    expect(r).toEqual({ sent: files.length - 1, live: true });
    expect(Object.keys(c.live).sort()).toEqual(files.filter((f) => f.path !== '_headers').map((f) => `/${f.path}`).sort());
    for (const f of files) if (typeof f.data === 'string' && f.path !== '_headers') expect(new TextDecoder().decode(Uint8Array.from(c.page(`/${f.path}`), (x) => x.charCodeAt(0))), f.path).toBe(f.data);
    expect(c.metas[0].assets.config).toEqual({ not_found_handling: '404-page', run_worker_first: ['/_publish/*'], _headers: files.find((f) => f.path === '_headers')!.data });
    expect(c.metas[0]).toMatchObject({ keep_bindings: ['secret_text'], observability: { enabled: false } });
    expect(c.held.get(c.live['/index.html'])!.type).toMatch(/^text\/html/);
    expect(c.held.get(Object.entries(c.live).find(([p]) => p.endsWith('.png'))![1])!.type).toBe('image/png');
    expect(await lookAtWebsite(c.site)).toBe('ours');
  });
  it('sends only what’s changed the next time, and still works after many', async () => {
    await update(c);
    for (let i = 0; i < 3; i++) {
      const home = (await db.webPages.toArray()).find((p) => !p.kind && p.slug === '')!;
      await savePage({ ...home, intro: `Version ${i}` });
      expect(await update(c)).toEqual({ sent: 1, live: true });
      expect(c.page('/index.html')).toContain(`Version ${i}`);
    }
    // The code it's running is still the code we ship, and it still has its secrets.
    const code = (s: string) => s.slice(s.indexOf('const site = ')).trim();
    expect(code(c.code)).toBe(code(SOURCE));
    expect(c.env).toMatchObject({ PUBLISH_TOKEN: TOKEN, CLOUDFLARE_KEY: KEY, WORKER_NAME: NAME });
  });
  it('does nothing twice, and picks up after an answer that was lost', async () => {
    await update(c);
    const n = c.calls.length;
    expect(await update(c)).toEqual({ sent: 0, live: true }); expect(c.calls.length).toBe(n);
    await savePage({ ...(await newPage()), title: 'Extra', intro: 'New', draft: false });
    const lost = (async (u: any, i: any) => { const r = await c.site(u, i); if (String(u).endsWith('/finish')) throw new Error('gone'); return r; }) as typeof fetch;
    await expect(updateWebsite(MD, (await prepare()).prints, false, undefined, lost, noWait)).rejects.toThrow(/couldn’t reach/);
    expect((await loadLast())!.web!.files['extra/index.html']).toBeUndefined();
    expect(await update(c)).toEqual({ sent: 0, live: true });
    expect((await loadLast())!.web!.files['extra/index.html']).toBeTruthy();
  });
  it('changes nothing for visitors if it fails part way', async () => {
    await update(c);
    const live = { ...c.live };
    await savePage({ ...(await newPage()), title: 'Extra', intro: 'New', draft: false });
    for (const step of ['assets-upload-session', 'assets/upload']) {
      c.fail = step;
      const e = await update(c).catch((x) => x.message);
      expect(e).toMatch(/refused the website’s key.*10000 Authentication error/); expect(e).not.toContain(KEY);
      expect(c.live).toEqual(live);
    }
  });
  it('won’t write over somebody else’s without being told to', async () => {
    await update(c);
    const mine = (await loadLast())!;
    c.env.SITE = 'c'.repeat(32);
    await savePage({ ...(await newPage()), title: 'Extra', intro: 'New', draft: false });
    expect(await lookAtWebsite(c.site)).toBe('other');
    const n = c.metas.length;
    await expect(update(c)).rejects.toMatchObject({ status: 409 });
    expect([c.metas.length, (await loadLast())!.web]).toEqual([n, mine.web]);
    expect((await update(c, true)).live).toBe(true);
    expect(await lookAtWebsite(c.site)).toBe('ours');
  });
  it('fills an empty one, but not if a colleague got there first', async () => {
    await update(c);
    await savePage({ ...(await newPage()), title: 'Extra', intro: 'New', draft: false });
    c.env.SITE = ''; // deployed again from the folder
    expect(await lookAtWebsite(c.site)).toBe('empty');
    const race = (async (u: any, i: any) => { if (String(u).endsWith('/start')) c.env.SITE = 'd'.repeat(32); return c.site(u, i); }) as typeof fetch;
    await expect(updateWebsite(MD, (await prepare()).prints, false, undefined, race, noWait)).rejects.toMatchObject({ status: 409 });
    c.env.SITE = ''; expect((await update(c)).live).toBe(true);
  });
  it('is only for the people allowed, for what they’ve seen, when it’s all right', async () => {
    const { prints } = await prepare(), n = c.calls.length;
    await expect(update(c, false, REP)).rejects.toThrow(/Only the MD/);
    await savePage({ ...(await newPage()), title: 'Extra', intro: 'New', draft: false });
    await expect(updateWebsite(MD, prints, false, undefined, c.site, noWait)).rejects.toThrow(/changed since/);
    const s = (await loadSite())!; await saveSite({ ...s, details: { ...s.details, addressOk: false } }, MD);
    await expect(update(c)).rejects.toThrow(/put right/);
    expect(c.calls.length).toBe(n);
  });
  it('a download doesn’t change what it thinks is on the web, and the other way round', async () => {
    await download(MD, (await prepare()).prints);
    const zip = (await loadLast())!; await update(c);
    const both = (await loadLast())!; expect(both).toMatchObject({ at: zip.at, files: zip.files });
    await savePage({ ...(await newPage()), title: 'Extra', intro: 'New', draft: false });
    await download(MD, (await prepare()).prints);
    expect((await loadLast())!.web).toEqual(both.web); expect((await loadLast())!.files['extra/index.html']).toBeTruthy();
  });
  it('a page that moves still sends people on, if it was only ever put up with the button', async () => {
    await savePage({ ...(await newPage()), title: 'Extra', intro: 'New', draft: false }); await update(c);
    const p = (await db.webPages.toArray()).find((x) => x.slug === 'extra')!;
    await savePage({ ...p, slug: 'more' }); await update(c);
    expect(c.page('/extra/index.html')).toContain('../more/');
  });
  it('knows its own update when the answer was lost, even if something’s changed since', async () => {
    await update(c);
    await savePage({ ...(await db.webPages.toArray()).find((p) => p.slug === 'about')!, title: 'Two' } as any);
    const lost = (async (url: any, init: any) => { const a = await c.site(url, init); if (String(url).endsWith('/finish')) throw new TypeError('Failed to fetch'); return a; }) as typeof fetch;
    await expect(updateWebsite(MD, (await prepare()).prints, false, undefined, lost, noWait)).rejects.toThrow('couldn’t reach');
    await savePage({ ...(await db.webPages.toArray()).find((p) => p.slug === 'about')!, title: 'Three' } as any);
    expect(await lookAtWebsite(c.site)).toBe('ours');
    expect((await update(c)).live).toBe(true); expect(await lookAtWebsite(c.site)).toBe('ours');
    expect(JSON.parse(store.biscuit_website_settings)).toEqual({ url: URL_, token: TOKEN });
  });
  it('but one that never went live doesn’t hide a colleague’s', async () => {
    await update(c);
    await savePage({ ...(await db.webPages.toArray()).find((p) => p.slug === 'about')!, title: 'Two' } as any);
    const cut = (async (url: any, init: any) => { if (String(url).endsWith('/finish')) throw new TypeError('Failed to fetch'); return c.site(url, init); }) as typeof fetch;
    await expect(updateWebsite(MD, (await prepare()).prints, false, undefined, cut, noWait)).rejects.toThrow('couldn’t reach');
    expect(await lookAtWebsite(c.site)).toBe('ours'); // the old one's still there
    c.env.SITE = 'f'.repeat(32);
    expect(await lookAtWebsite(c.site)).toBe('other'); await expect(update(c)).rejects.toMatchObject({ status: 409 });
  });
  it('sends files again if there’s no answer, and gives up with a reason if there still isn’t', async () => {
    const { prints } = await prepare(), said: string[] = [];
    let quiet = 1, tries = 0;
    const slow = ((url: any, init: any) => {
      if (!String(url).endsWith('/_publish/files')) return c.site(url, init);
      tries++; if (quiet-- <= 0) return c.site(url, init);
      return new Promise((_, no) => init.signal.addEventListener('abort', () => no(new DOMException('', 'AbortError'))));
    }) as typeof fetch;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const wait = async <T,>(p: Promise<T>) => { let over = false; const q = p.finally(() => { over = true; }); q.catch(() => {}); while (!over) { await new Promise((r) => setImmediate(r)); await vi.advanceTimersByTimeAsync(5_000); } return q; };
      expect((await wait(updateWebsite(MD, prints, false, (t) => said.push(t), slow, noWait))).live).toBe(true);
      expect(said.filter((t) => t.includes('sending them again'))).toHaveLength(1); expect(tries).toBeGreaterThan(1);
      c.held.clear(); c.env.SITE = ''; c.live = {}; quiet = 99; tries = 0;
      await expect(wait(updateWebsite(MD, prints, false, () => {}, slow, noWait))).rejects.toThrow('didn’t answer in time');
      expect([tries, c.env.SITE]).toEqual([2, '']);
    } finally { vi.useRealTimers(); }
  });
  it('stops if Cloudflare never says it has everything', async () => {
    const short = (async (u: any, i: any) => (String(u).endsWith('/files') ? Response.json({ pass: null }) : c.site(u, i))) as typeof fetch;
    await expect(updateWebsite(MD, (await prepare()).prints, false, undefined, short, noWait)).rejects.toThrow(/didn’t get every file/);
    expect(c.metas).toEqual([]);
  });
  it('keeps the same words as two kinds of file apart', async () => {
    let asked: any; const see = (async (u: any, i: any) => { if (String(u).endsWith('/start')) asked = JSON.parse(i.body).files; return c.site(u, i); }) as typeof fetch;
    await updateWebsite(MD, (await prepare()).prints, false, undefined, see, noWait);
    const robots = (await prepare()).files.find((f) => f.path === 'robots.txt')!;
    expect(asked['/robots.txt'].hash).toBe(await fingerprint(btoa(robots.data as string) + 'txt'));
  });
  it('says so if the old one is still showing', async () => {
    const slow = (async (u: any, i: any) => (String(u).endsWith('/site') ? Response.json({ site: '' }) : c.site(u, i))) as typeof fetch;
    expect((await updateWebsite(MD, (await prepare()).prints, false, undefined, slow, noWait)).live).toBe(false);
    expect((await loadLast())!.web).toBeTruthy();
  });
});

describe('someone with the publishing token, or without it', () => {
  it('gets nowhere without it, and Cloudflare is never asked', async () => {
    for (const t of ['', 'wrong', TOKEN.slice(1), `${TOKEN}a`]) for (const [p, i] of [['site', {}], ['site?check', {}], ['start', post({ files: OK, was: '' })], ['files', post({})], ['finish', post({})]] as const) expect((await ask(c, p, i, t)).status, `${p} ${t}`).toBe(401);
    expect(c.calls).toEqual([]);
  });
  it('can’t send code, odd names, hidden files or a site with no home page', async () => {
    const bad = ['/_headers', '/_redirects', '/_worker.js', '/app.js', '/a.svg', '/a.htm', '/../x.html', '/a//b.html', '/a/../b.html', '/.well-known/x.txt', '/A.html', '/_publish/x.html', 'x.html', '/x.html?y', '/x.html\n', '/%2e.html', `/${'a'.repeat(200)}.html`, '/__proto__'];
    for (const p of bad) expect((await ask(c, 'start', post({ files: { ...OK, [p]: F }, was: '' }))).status, p).toBe(400);
    for (const f of [{ ...F, hash: 'x' }, { ...F, hash: `${F.hash}\n` }, { ...F, size: -1 }, { ...F, size: 1.5 }, { ...F, size: 6_000_000 }, null, 'x']) expect((await ask(c, 'start', post({ files: { ...OK, '/a.html': f }, was: '' }))).status).toBe(400);
    for (const files of [null, [], {}, { '/index.html': F }, { '/404.html': F }, Object.fromEntries([...Object.entries(OK), ...Array.from({ length: 999 }, (_, i) => [`/p${i}.html`, F])])]) expect((await ask(c, 'start', post({ files, was: '' }))).status).toBe(400);
    expect((await ask(c, 'start', { method: 'POST', body: 'not json' })).status).toBe(400);
    expect(c.calls).toEqual([]);
    expect((await ask(c, 'start', post({ files: OK, was: '' }))).status).toBe(200);
  });
  it('can’t change the safety settings, the code or the secrets by asking', async () => {
    c.held.set(F.hash, { type: 'text/html', body: '' }); await ask(c, 'start', post({ files: OK, was: '' }));
    const r = await ask(c, 'finish', post({ pass: 'com.plete.pass', print: 'e'.repeat(32), main_module: 'x.js', bindings: [{ name: 'PUBLISH_TOKEN' }], assets: { config: { _headers: '' } }, code: 'evil' }));
    expect(r.status).toBe(200);
    expect(c.metas[0].bindings).toEqual([{ type: 'plain_text', name: 'SITE', text: 'e'.repeat(32) }]);
    expect(c.metas[0].assets.config._headers).toContain("default-src 'none'"); expect(c.code).not.toContain('evil'); expect(c.env.PUBLISH_TOKEN).toBe(TOKEN);
  });
  it('can’t slip anything into what goes to Cloudflare', async () => {
    for (const pass of ['x', 'a.b.c\r\nX: y', '../..', 'a.b.c d', '', undefined]) { expect((await ask(c, 'finish', post({ pass, print: F.hash }))).status).toBe(400); }
    expect((await ask(c, 'finish', post({ pass: 'a.b.c', print: 'nope' }))).status).toBe(400);
    expect((await ask(c, 'files', { method: 'POST', headers: { 'X-Upload': 'a b', 'Content-Type': 'multipart/form-data; boundary=x' }, body: 'x' })).status).toBe(400);
    expect((await ask(c, 'files', { method: 'POST', headers: { 'X-Upload': 'a.b.c', 'Content-Type': 'text/html' }, body: 'x' })).status).toBe(400);
    expect(c.calls).toEqual([]);
  });
  it('is never told the key, and other addresses run nothing', async () => {
    c.fail = 'scripts';
    for (const [p, i] of [['site?check', {}], ['start', post({ files: OK, was: '' })], ['finish', post({ pass: 'a.b.c', print: F.hash })], ['nope', {}]] as const) { const t = await (await ask(c, p, i)).text(); expect(t).not.toContain(KEY); expect(t).not.toContain(ACCOUNT); }
    for (const p of ['/', '/_publish', '/about/', '/_publishx/site']) expect((await c.site(URL_ + p, { headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(404);
    expect((await c.site(`${URL_}/`)).status).toBe(404);
    expect((await ask(c, 'site', { method: 'DELETE' })).status).toBe(404);
  });
  it('says it isn’t set up until every secret is there', async () => {
    for (const k of Object.keys(c.env)) { const had = c.env[k]; c.env[k] = ''; expect((await ask(c, 'site')).status, k).toBe(503); c.env[k] = had; }
    expect((await ask(c, 'site')).status).toBe(200);
  });
  it('a browser may ask from Biscuit', async () => {
    const r = await c.site(`${URL_}/_publish/start`, { method: 'OPTIONS' });
    expect([r.status, r.headers.get('Access-Control-Allow-Origin'), r.headers.get('Access-Control-Allow-Headers')]).toEqual([204, '*', 'authorization, content-type, x-upload']);
    expect((await ask(c, 'site', {}, 'wrong')).headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
});

it('the settings file sends the code as it’s written, runs it only to publish, and keeps logs off', () => {
  expect(TOML).toMatch(/^no_bundle = true$/m); expect(TOML).toMatch(/^preview_urls = false$/m); expect(TOML).toMatch(/^run_worker_first = \["\/_publish\/\*"\]$/m); expect(TOML).toMatch(/\[observability\]\nenabled = false/);
  expect(SOURCE).not.toMatch(/^import /m);
  const date = (s: string) => s.match(/2026-\d\d-\d\d/)![0]; expect(date(SOURCE)).toBe(date(TOML));
});
