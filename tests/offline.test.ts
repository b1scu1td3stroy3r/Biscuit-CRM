import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { askedFor, copies, keepCopy, PREFIX, readList } from '../lib/offline';
import { OFFLINE_POLICY, proxy } from '../proxy';

const hash = (s: string) => createHash('sha256').update(s).digest('hex'), S = '/_next/static/chunks/';
class Box { m = new Map<string, Response>(); key = (k: any) => (typeof k === 'string' ? k : new URL(k.url).pathname); async match(k: any) { return this.m.get(this.key(k))?.clone(); } async put(k: any, r: Response) { this.m.set(this.key(k), r); } }
class Boxes { m = new Map<string, Box>(); async open(n: string) { if (!this.m.has(n)) this.m.set(n, new Box()); return this.m.get(n)!; } async keys() { return [...this.m.keys()]; } async delete(n: string) { return this.m.delete(n); } }
let boxes: Boxes, site: Record<string, string>, asked: { url: string; o: RequestInit }[], down: boolean, at: number, before: ((url: string, o: RequestInit) => Response | void) | null;
const list = () => { const files = Object.fromEntries(Object.entries(site).filter(([p]) => p !== '/').map(([p, b]) => [p, hash(b)])); return { id: hash(JSON.stringify(files)).slice(0, 20), files }; };
const fetcher = (async (u: any, o: RequestInit = {}) => {
  const url = typeof u === 'string' ? u : new URL(u.url).pathname; asked.push({ url, o });
  if (down) throw new TypeError('Failed to fetch');
  const r = before?.(url, o); if (r) return r;
  if (url === '/offline-files.json') return new Response(JSON.stringify(list()));
  return url in site ? new Response(site[url], { headers: url === '/' ? { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': 'nonce' } : {} }) : new Response('', { status: 404 });
}) as typeof fetch;
const keep = () => keepCopy({ caches: boxes as any, fetch: fetcher, now: () => ++at });
const version = (n: number) => ({ '/': `<script src="${S}main${n}.js"></script><link href="${S}same.css">`, [`${S}main${n}.js`]: `main ${n}`, [`${S}lazy${n}.js`]: `lazy ${n}`, [`${S}same.css`]: 'same' });
beforeEach(() => { boxes = new Boxes(); site = version(1); asked = []; down = false; at = 0; before = null; });
const whole = async () => (await copies(boxes as any)).map((c) => c.name);

describe('saving a copy', () => {
  it('has every file, the screens nobody’s opened included, and is asked for without cookies', async () => {
    expect(await keep()).toBe(3);
    const b = await boxes.open(PREFIX + list().id);
    expect(await (await b.match(`${S}lazy1.js`))!.text()).toBe('lazy 1');
    expect((await b.match('/'))!.headers.get('content-security-policy')).toBe('nonce');
    expect(asked.every((a) => a.o.credentials === 'omit' && a.o.redirect === 'error')).toBe(true);
  });
  it('fetches only what’s new, and keeps the one before for a page still open', async () => {
    await keep(); const one = list().id; site = version(2); expect(await keep()).toBe(2); const two = list().id; site = version(3); await keep();
    expect(await whole()).toEqual([PREFIX + list().id, PREFIX + two]); expect(await boxes.keys()).not.toContain(PREFIX + one);
    expect(await keep()).toBe(0);
  });
  it('puts right a file that’s been changed or damaged', async () => {
    await keep(); const b = await boxes.open(PREFIX + list().id);
    await b.put(`${S}main1.js`, new Response('steal everything')); await b.put('/', new Response('<script src="https://evil.test/x.js">'));
    expect(await keep()).toBe(1);
    expect([await (await b.match(`${S}main1.js`))!.text(), await (await b.match('/'))!.text()]).toEqual(['main 1', site['/']]);
    // Nor is one carried over from an older copy.
    await b.put(`${S}same.css`, new Response('bad')); site = version(2); await keep();
    expect(await (await (await boxes.open(PREFIX + list().id)).match(`${S}same.css`))!.text()).toBe('same');
  });
  it('asks again past what the browser remembered, and gives up if it’s still wrong', async () => {
    before = (url, o) => (url.endsWith('lazy1.js') && o.cache !== 'reload' ? new Response('stale') : undefined); await keep(); expect(await whole()).toHaveLength(1);
    boxes = new Boxes(); before = (url) => (url.endsWith('lazy1.js') ? new Response('wrong') : undefined); await expect(keep()).rejects.toThrow(/isn’t what/); expect(await whole()).toEqual([]);
  });
  it('is never used half done, and the last whole one stays', async () => {
    await keep(); const one = await whole(); site = version(2);
    before = (url) => (url.endsWith('lazy2.js') ? new Response('', { status: 500 }) : undefined); await expect(keep()).rejects.toThrow(/500/); expect(await whole()).toEqual(one);
    // The site changed after the list was read.
    before = (url) => (url === '/' ? new Response(version(9)['/'], { headers: { 'content-type': 'text/html' } }) : undefined); await expect(keep()).rejects.toThrow(/updated while/); expect(await whole()).toEqual(one);
    before = (url) => (url === '/' ? new Response('{}', { headers: { 'content-type': 'application/json' } }) : undefined); await expect(keep()).rejects.toThrow(/wasn’t the page/); expect(await whole()).toEqual(one);
    before = null; await keep(); expect(await whole()).toHaveLength(2);
  });
  it('only takes a list of its own files', () => {
    const id = 'a'.repeat(20), h = 'b'.repeat(64);
    expect(readList({ id, files: { [`${S}a-b_c.js`]: h } }).id).toBe(id);
    for (const files of [{}, { '/api/auth/google/token': h }, { 'https://evil.test/_next/static/x.js': h }, { '/_next/static/../../api/x': h }, { [`${S}a.js`]: 'short' }]) expect(() => readList({ id, files })).toThrow();
    for (const bad of [null, 5, { id: 'x', files: { [`${S}a.js`]: h } }]) expect(() => readList(bad)).toThrow();
    expect(askedFor(`<a href="/_next/static/a.js"><script>x("\\"/_next/static/b.css\\",/_next/static/a.js?dpl=1")`)).toEqual(['/_next/static/a.js', '/_next/static/b.css']);
  });
});

describe('opening', () => {
  type Ev = { request: any; answer?: Promise<Response>; respondWith: (p: Promise<Response>) => void };
  const worker = () => { const on: Record<string, (e: any) => void> = {}; runInNewContext(readFileSync('public/sw.js', 'utf8'), { self: { addEventListener: (n: string, f: any) => { on[n] = f; }, location: { origin: 'https://b.test' }, skipWaiting() {}, clients: { claim() {} } }, caches: boxes, fetch: fetcher, URL, Promise, Number, setTimeout: (f: any, _t: number, v: any) => setTimeout(f, 30, v), clearTimeout }); return on; };
  const go = async (path: string, o: object = {}) => { const e: Ev = { request: { url: `https://b.test${path}`, method: 'GET', mode: 'navigate', ...o }, respondWith(p) { this.answer = p; } }; worker().fetch(e); return e.answer ? (await e.answer).text() : 'left alone'; };
  it('is the live one when it can be, and the saved one when it can’t', async () => {
    await keep(); site['/'] = 'newer'; expect(await go('/')).toBe('newer');
    down = true; expect(await go('/?google=connected')).toBe(version(1)['/']); expect(await go(`${S}lazy1.js`, { mode: 'cors' })).toBe('lazy 1');
    down = false; before = () => new Response('broken', { status: 503 }); expect(await go('/')).toBe(version(1)['/']);
    before = () => new Promise(() => {}) as any; expect(await go('/')).toBe(version(1)['/']);
  });
  it('gives a page left open over an update its own files', async () => {
    await keep(); site = version(2); await keep(); expect(await go(`${S}lazy1.js`, { mode: 'cors' })).toBe('lazy 1');
  });
  it('never touches records, sign-in, other sites or other pages', async () => {
    await keep(); down = true;
    for (const [p, o] of [['/api/auth/google/token', { mode: 'cors' }], ['/', { method: 'POST' }], ['/', { mode: 'cors' }], ['/privacy', {}], ['/ocr/7/worker.min.js', { mode: 'cors' }], ['/', { url: 'https://www.googleapis.com/', mode: 'cors' }], ['/', { url: `https://evil.test${S}main1.js`, mode: 'cors' }]] as const) expect(await go(p, o)).toBe('left alone');
  });
  it('uses nothing until a whole one’s been saved', async () => {
    await (await boxes.open(`${PREFIX}half`)).put('/', new Response('half')); down = true; await expect(go('/')).rejects.toThrow(/fetch/);
  });
  it('uses the newest whole one', async () => { await keep(); site = version(2); await keep(); down = true; expect(await go('/')).toBe(version(2)['/']); });
});

it('lets the part that stays in the browser reach only this site, and never be out of date', () => {
  const r = proxy(new NextRequest('https://b.test/sw.js'));
  expect([r.headers.get('Content-Security-Policy'), r.headers.get('Cache-Control'), r.headers.get('X-Content-Type-Options')]).toEqual([OFFLINE_POLICY, 'no-cache', 'nosniff']);
  expect(OFFLINE_POLICY).not.toMatch(/http|script|\*/);
});
