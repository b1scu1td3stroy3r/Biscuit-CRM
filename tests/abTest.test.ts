import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { handleRelayRequest, newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { cleanForm, FormTest, versionB, WebForm } from '../packages/storage/src/webForms';
import { collectEnquiries, endTest, loadOpenings, newWebForm, publishForm } from '../packages/storage/src/webFormStore';
import { cleanOpenings, newTest, testResult } from '../packages/storage/src/abTest';

const NOW = 1_800_000_000;
const KEY = newStorageKey();
function relay() {
  const m = new Map<string, { v: string; until: number }>();
  let time = NOW;
  const live = (k: string) => { const x = m.get(k); return x && x.until > time ? x : undefined; };
  const env: FormEnv = {
    SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY,
    RELAY_KV: {
      get: async (k) => live(k)?.v ?? null, delete: async (k) => void m.delete(k),
      put: async (k, v, o) => void m.set(k, { v, until: time + (o?.expirationTtl ?? 1e12) }),
      bump: async (k, ttl) => { const x = live(k); const n = Number(x?.v || 0) + 1; m.set(k, { v: String(n), until: x?.until ?? time + ttl }); return n; },
      list: async ({ prefix, limit = 1000, cursor }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix) && live(k) && k > (cursor || '')).sort(); const page = all.slice(0, limit); return { keys: page.map((name) => ({ name })), list_complete: all.length <= limit, cursor: all.length > limit ? page.at(-1) : undefined }; },
    },
  };
  const call = async (path: string, init: RequestInit = {}) => { const r = new Request(`https://relay.test${path}`, init); return (await handleFormRequest(r, env, time)) || handleRelayRequest(r, env, time); };
  const page = async (id: string, q = '', dest = 'document') => { const t = await (await call(`/f/${id}${q}`, { headers: { 'sec-fetch-dest': dest } })).text(); const v = (n: string) => t.match(new RegExp(`name="${n}" value="([^"]*)"`))?.[1] || ''; return { t, token: v('token'), version: v('version') }; };
  /** Opens it until it's given that side. */
  const get = async (id: string, side: 'a' | 'b') => { for (let i = 0; i < 200; i++) { const p = await page(id); if (p.version.endsWith(side)) return p; } throw new Error('never'); };
  let who = 0;
  const send = async (id: string, p: { token: string; version?: string }, extra: object = {}) => { time += 5; who++; return call(`/f/${id}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': `192.0.2.${who}` }, body: new URLSearchParams({ q_name: 'Pat', q_email: `p${who}@example.com`, q_message: 'Hello there', token: p.token, version: p.version || '', ...extra } as any) }); };
  return { m, call, page, get, send, pass: (s: number) => { time += s; } };
}
const store = new Map<string, string>();
let r: ReturnType<typeof relay>;
const viaRelay = ((u: string, i: any) => r.call(new URL(u).pathname, i)) as unknown as typeof fetch;
const make = (over: object = {}) => publishForm({ ...newWebForm('Oak & Ember'), ...over }, viaRelay);

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  await Promise.all(db.tables.map((t) => t.clear()));
  r = relay();
});
afterEach(() => vi.unstubAllGlobals());


const tried = (over: Partial<FormTest> = {}, form: Partial<WebForm> = {}) => { const f = { ...newWebForm('Oak & Ember'), title: 'Get in touch', ...form }; return publishForm({ ...f, test: { ...newTest(f), title: 'Get a free quote', ...over } }, viaRelay); };

describe('on the relay', () => {
  it('shows each to about half, and counts only real openings', async () => {
    const f = await tried();
    let b = 0;
    for (let i = 0; i < 400; i++) { const p = await r.page(f.id); if (p.version.endsWith('b')) { b++; expect(p.t).toContain('Get a free quote'); } else expect(p.t).toContain('Get in touch'); }
    expect(b).toBeGreaterThan(140); expect(b).toBeLessThan(260);
    // A program, or someone sent on from the chat button, gets the usual page and isn't part of it.
    for (const p of [await r.page(f.id, '', ''), await r.page(f.id, '?away=1')]) { expect(p.version).toBe(''); expect(p.t).not.toContain('Get a free quote'); }
    expect(await loadOpenings(viaRelay)).toEqual([{ form: f.id, id: f.test!.id, a: 400 - b, b }]);
  });

  it('knows which one someone had when they write, and nobody can claim the other', async () => {
    const f = await tried();
    const [a, b] = [await r.get(f.id, 'a'), await r.get(f.id, 'b')];
    expect((await r.send(f.id, a)).status).toBe(200);
    expect((await r.send(f.id, b)).status).toBe(200);
    const again = await r.get(f.id, 'a');
    expect((await r.send(f.id, { token: again.token, version: b.version })).status).toBe(400);
    expect((await r.send(f.id, { token: again.token, version: '' })).status).toBe(400);
    await collectEnquiries(viaRelay);
    expect((await db.enquiries.toArray()).map((e) => e.version?.slice(-1)).sort()).toEqual(['a', 'b']);
  });

  it('doesn’t ask for a question its version left out, and keeps the version when something’s wrong', async () => {
    const f = await tried({ hide: ['message'] });
    const b = await r.get(f.id, 'b');
    expect(b.t).not.toContain('q_message');
    const bad = await (await r.send(f.id, b, { q_email: 'nope', q_message: '' })).text();
    expect(bad).toContain('Get a free quote'); expect(bad).toContain(`value="${b.version}"`); expect(bad).not.toContain('q_message');
    const fixed = bad.match(/name="token" value="([^"]+)"/)![1];
    expect((await r.send(f.id, { token: fixed, version: b.version }, { q_message: '' })).status).toBe(200);
    expect((await r.send(f.id, await r.get(f.id, 'a'), { q_message: '' })).status).toBe(400);
  });

  it('takes someone’s message if the test ended while they were writing, without counting it', async () => {
    const f = await tried(), b = await r.get(f.id, 'b');
    await publishForm({ ...f, test: undefined }, viaRelay);
    expect((await r.send(f.id, b)).status).toBe(200);
    await collectEnquiries(viaRelay);
    expect((await db.enquiries.toArray())[0].version).toBeUndefined();
    expect((await r.page(f.id)).version).toBe('');
  });

  it('only tries it inside a website if something there is different', async () => {
    const same = await tried(), other = await tried({ button: 'Get my quote' });
    const seen = async (id: string) => { const s = new Set<string>(); for (let i = 0; i < 40; i++) s.add((await r.page(id, '?embed=1', 'iframe')).version.slice(-1)); return [...s].sort(); };
    expect(await seen(same.id)).toEqual(['']);
    expect(await seen(other.id)).toEqual(['a', 'b']);
  });

  it('starts counting again when either version changes, and not when it doesn’t', async () => {
    const f = await tried();
    expect((await publishForm({ ...f, thanks: 'Ta' }, viaRelay)).test!.id).toBe(f.test!.id);
    expect((await publishForm({ ...f, title: 'Hello' }, viaRelay)).test!.id).not.toBe(f.test!.id);
    expect((await publishForm({ ...f, test: { ...f.test!, intro: 'New' } }, viaRelay)).test!.id).not.toBe(f.test!.id);
  });

  it('says so if the relay is too old to do it', async () => {
    const old = (async () => new Response(JSON.stringify({ published: true, chat: false, booking: false }))) as unknown as typeof fetch;
    const f = newWebForm('x');
    await expect(publishForm({ ...f, test: { ...newTest(f), title: 'B' } }, old)).rejects.toThrow(/older version without A\/B tests/);
  });
});

describe('version B', () => {
  it('has to be different, and complete', () => {
    const f = newWebForm('Oak'), p = (t: Partial<FormTest>) => cleanForm({ ...f, test: { ...newTest(f), ...t } }).problems.join(' ');
    expect(p({})).toMatch(/same as version A/);
    expect(p({ title: 'New' })).toBe('');
    expect(p({ title: '' })).toBe('Version B: Give the form a heading.');
    expect(p({ hide: ['email', 'phone'] })).toMatch(/^Version B: Ask for an email/);
    expect(p({ hide: ['name'] })).toMatch(/Version B: Ask for a name/);
    expect(cleanForm({ ...f, test: 'x' }).form.test).toBeUndefined();
  });
});

describe('which is better', () => {
  const run = (a: [number, number], b: [number, number]) => testResult({ a: a[0], b: b[0] }, 'f', '12345678', [...Array(a[1]).keys()].map((i) => ({ id: `a${i}`, formId: 'f', version: '12345678a', status: 'new' as const })).concat([...Array(b[1]).keys()].map((i) => ({ id: `b${i}`, formId: 'f', version: '12345678b', status: 'new' as const }))));
  it('waits for enough, then is only sure when the gap is big', () => {
    expect(run([99, 30], [400, 2]).verdict).toBe('early');
    expect(run([300, 5], [300, 14]).verdict).toBe('early');
    expect(run([500, 25], [500, 60])).toMatchObject({ verdict: 'b', a: { rate: 5 }, b: { rate: 12 } });
    expect(run([500, 60], [500, 25]).verdict).toBe('a');
    // The usual test would call this one, but it's the sort of gap that comes and goes.
    const close = run([500, 25], [500, 42]);
    expect(close.verdict).toBe('close'); expect(close.more).toBeGreaterThan(300);
    expect(run([500, 25], [500, 25])).toEqual(expect.not.objectContaining({ more: expect.anything() }));
    expect(run([3100, 155], [3100, 160]).verdict).toBe('same');
    expect(run([100, 100], [100, 100]).verdict).toBe('close');
  });
  it('counts a person once, and leaves out spam and other tests', () => {
    const e = (o: object) => ({ id: 'x', formId: 'f', version: '12345678a', status: 'new', ...o }) as any;
    const got = testResult({ a: 50, b: 50 }, 'f', '12345678', [e({ id: '1', contactId: 7 }), e({ id: '2', contactId: 7 }), e({ id: '3', status: 'spam' }), e({ id: '4', version: '87654321a' }), e({ id: '5', formId: 'g' }), e({ id: '6', version: undefined })]);
    expect([got.a.enquiries, got.b.enquiries]).toEqual([1, 0]);
  });
  it('two identical pages looked at every day rarely get a winner', () => {
    let seed = 7; const roll = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let wrong = 0;
    for (let t = 0; t < 300; t++) {
      const n = [0, 0], got = [0, 0];
      for (let i = 1; i <= 3000; i++) { const s = roll() < 0.5 ? 0 : 1; n[s]++; if (roll() < 0.05) got[s]++; if (i % 60 === 0) { const v = run([n[0], got[0]], [n[1], got[1]]).verdict; if (v === 'a' || v === 'b') { wrong++; break; } } }
    }
    expect(wrong / 300).toBeLessThan(0.06);
  });
  it('ignores nonsense from a relay', () => {
    expect(cleanOpenings([null, { form: 'x', id: '12345678', a: 1, b: 1 }, { form: '0190aaaa-0000-7000-8000-000000000000', id: '12345678', a: -1, b: 0 }])).toEqual([]);
    expect(cleanOpenings(undefined)).toEqual([]);
  });
});

describe('ending it', () => {
  it('gives everyone the one you keep, and remembers how it went', async () => {
    const f = await tried({ hide: ['message'] });
    await r.send(f.id, await r.get(f.id, 'b')); await collectEnquiries(viaRelay);
    const o = await loadOpenings(viaRelay);
    await endTest(f.id, 'b', o, viaRelay);
    const now = (await db.webForms.get(f.id))!;
    expect(now).toMatchObject({ title: 'Get a free quote', pastTests: [{ kept: 'b', b: { opened: o[0].b, enquiries: 1 }, was: { a: 'Get in touch', b: 'Get a free quote' } }] });
    expect(now.test).toBeUndefined();
    expect(now.fields.some((x) => x.key === 'message')).toBe(false);
    const p = await r.page(f.id);
    expect(p.t).toContain('Get a free quote'); expect(p.version).toBe('');
    await expect(endTest(f.id, 'a', o, viaRelay)).rejects.toThrow(/already finished/);
  });
  it('won’t put other changes live by surprise', async () => {
    const f = await tried();
    await db.webForms.put({ ...f, intro: 'Half-written', updatedAt: '2999-01-01' });
    await expect(endTest(f.id, 'a', [], viaRelay)).rejects.toThrow(/aren’t published/);
  });
  it('version B of a form without a test is just the form', () => { expect(versionB(newWebForm('x')).title).toBe('Get in touch'); });
});
