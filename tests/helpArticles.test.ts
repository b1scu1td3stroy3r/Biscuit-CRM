import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { cleanArticle, findArticles, MAX_ARTICLES, renderBody } from '../packages/storage/src/helpArticles';
import { handleHelpRequest } from '../packages/storage/src/helpRelay';
import { loadCounts, newArticle, publishArticle, saveSite, siteOr, takeDownArticle } from '../packages/storage/src/helpStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { newWebForm } from '../packages/storage/src/webFormStore';

const KEY = newStorageKey(), PULL = { Authorization: 'Bearer pull' }, SEEN = { 'sec-fetch-dest': 'document' };
let ms = 0;
const m = new Map<string, { v: string; until: number }>(), live = (k: string) => { const x = m.get(k); return x && x.until > ms ? x : undefined; };
const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
  get: async (k) => live(k)?.v ?? null, delete: async (k) => void m.delete(k),
  put: async (k, v, o) => void m.set(k, { v, until: ms + (o?.expirationTtl ?? 1e10) * 1000 }),
  bump: async (k, ttl) => { const x = live(k), n = Number(x?.v || 0) + 1; m.set(k, { v: String(n), until: x?.until ?? ms + ttl * 1000 }); return n; },
  list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix) && live(k)).sort(); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
} };
const call = async (path: string, init: RequestInit = {}) => { const r = new Request(`https://relay.test${path}`, init); return (await handleFormRequest(r, env, Math.floor(ms / 1000))) || (await handleHelpRequest(r, env, ms))!; };
const text = async (path: string, init: RequestInit = {}) => (await call(path, init)).text();
const fetcher = ((u: string, i: RequestInit) => call(new URL(u).pathname, i)) as any;
const vote = (id: string, help: string, ip = '203.0.113.1') => call(`/help/${id}`, { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: `help=${help}` });

beforeEach(async () => {
  ms = Date.parse('2026-12-29T10:00:00Z'); m.clear();
  for (const t of db.tables) await t.clear();
  const kv = new Map<string, string>([['biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY })]]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());
const put = async (title: string, body: string, topic = '') => publishArticle({ ...newArticle(), title, body, topic }, siteOr(await db.helpSite.get('site'), 'Oak & Ember'), fetcher);

describe('finding an article', () => {
  const a = (title: string, body = '', topic = '') => ({ title, body, topic, updated: '' });
  const all = [a('How do I change my delivery address?', 'Tell us before it is sent.', 'Delivery'), a('Can I get a refund?', 'Refunds take 5 days. We refund the card you used.', 'Money'), a('Opening hours', 'We deliver on Saturdays.')];
  const titles = (q: string, every = true) => findArticles(all, q, { every, most: 5 }).map((x) => x.title);
  it('matches whole and part words, and other endings', () => {
    expect(titles('refunded')).toEqual(['Can I get a refund?']);
    expect(titles('deliveries')).toEqual(['How do I change my delivery address?']);
    expect(titles('deliver')[0]).toBe('How do I change my delivery address?');
    expect(titles('addr')).toHaveLength(1);
  });
  it('needs every word of a search, but only some of a ticket', () => {
    expect(titles('refund address')).toEqual([]);
    const ticket = 'Hello, my address has changed since I ordered the oak table. Can you send it to the new one please? Thanks, Ann';
    expect(titles(ticket)).toEqual([]);
    expect(titles(ticket, false)).toEqual(['How do I change my delivery address?']);
  });
  it('finds nothing in words everyone uses', () => { expect([titles('how do I'), titles(''), titles('!!!'), titles('hello can you help', false)]).toEqual([[], [], [], []]); });
});

describe('writing into a page', () => {
  it('makes paragraphs, headings, lists, bold and links', () => {
    expect(renderBody('One\ntwo\n\n## Steps\n1. First\n2) **Second**\n- dot\n\nSee https://example.com/a.')).toBe('<p>One<br>two</p><h2>Steps</h2><ol><li>First</li><li><strong>Second</strong></li></ol><ul><li>dot</li></ul><p>See <a href="https://example.com/a" rel="noopener noreferrer nofollow">https://example.com/a</a>.</p>');
  });
  it('never lets anything written become part of the page', () => {
    const nasty = '<script>x</script>\n## <img src=x onerror=y>\n- "><b>\nhttps://example.com/"onmouseover="x **<i>**\njavascript:alert(1)';
    const out = renderBody(nasty);
    expect(out).not.toMatch(/<(script|img|b|i)\b/);
    // Every attribute is one of ours.
    expect([...out.matchAll(/<(\w+)([^>]*)>/g)].filter(([, , at]) => at.trim()).every(([, tag, at]) => tag === 'a' && /^ href="https:[^"]*" rel="noopener noreferrer nofollow"$/.test(at))).toBe(true);
  });
  it('says what’s missing', () => { expect(cleanArticle({}).problems).toHaveLength(2); expect(cleanArticle({ title: 'x', body: 'y'.repeat(10_001) }).problems[0]).toMatch(/too long/); });
});

describe('on the relay', () => {
  it('shows, finds and takes down articles, with no scripts or cookies', async () => {
    const one = await put('Can I get a refund?', 'Yes, in 30 days.', 'Money'), two = await put('Opening hours', 'Nine to five.');
    const home = await call('/help');
    expect(home.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
    expect(home.headers.get('set-cookie')).toBeNull();
    const h = await home.text();
    expect(h).toContain('Oak &amp; Ember help'); expect(h).not.toContain('<script'); expect(h.indexOf('Money')).toBeLessThan(h.indexOf('Other questions'));
    expect(await text('/help?q=refunds')).toContain(`/help/${one.id}`);
    expect(await text('/help?q=%3Cscript%3Ex')).toContain('Nothing matches “&lt;script&gt;x”');
    expect(await text(`/help/${two.id}`)).toContain('Nine to five.');
    await takeDownArticle(two.id, fetcher);
    expect((await call(`/help/${two.id}`)).status).toBe(404);
    expect(await text('/help')).not.toContain('Opening hours');
    expect((await db.helpArticles.get(two.id))!.publishedAt).toBeUndefined();
  });

  it('keeps saved changes private until they’re published', async () => {
    const a = await put('Refunds', 'Old answer');
    await db.helpArticles.update(a.id, { body: 'New answer' });
    expect(await text(`/help/${a.id}`)).toContain('Old answer');
  });

  it('counts readers, not programs, and takes one answer a day from each address', async () => {
    const a = await put('Refunds', 'Yes');
    await call(`/help/${a.id}`); await call(`/help/${a.id}`, { headers: SEEN }); await call(`/help/${a.id}`, { headers: SEEN });
    await vote(a.id, 'yes'); await vote(a.id, 'no'); await vote(a.id, 'no', '203.0.113.2'); expect((await vote(a.id, 'maybe', '203.0.113.3')).status).toBe(400);
    expect((await loadCounts(fetcher)).get(a.id)).toEqual({ seen: 2, yes: 1, no: 1 });
    expect([...m].map(([k, v]) => k + v.v).join()).not.toContain('203.0');
    ms += 86_400_001; await vote(a.id, 'yes');
    expect((await loadCounts(fetcher)).get(a.id)!.yes).toBe(2);
  });

  it('only sends people to a form that’s there', async () => {
    const a = await put('Refunds', 'Yes'), f = newWebForm('Oak');
    await call(`/forms/${f.id}`, { method: 'PUT', headers: PULL, body: JSON.stringify(f) });
    await saveSite({ ...siteOr(undefined, 'Oak'), form: f.id }, fetcher);
    expect(await text(`/help/${a.id}`)).toContain(`/f/${f.id}?from=help-pages`);
    await call(`/forms/${f.id}`, { method: 'DELETE', headers: PULL });
    expect(await text(`/help/${a.id}`)).not.toContain('Still stuck');
  });

  it('only Biscuit can change them, and there’s a limit', async () => {
    const a = await put('Refunds', 'Yes');
    for (const [p, method] of [['/articles', 'GET'], [`/articles/${a.id}`, 'DELETE'], ['/articles/site', 'PUT']]) expect((await call(p, { method })).status).toBe(401);
    for (let i = 1; i < MAX_ARTICLES; i++) m.set(`ha:x${i}`, { v: '{}', until: Infinity });
    await expect(put('One more', 'x')).rejects.toThrow(/100 articles/);
    await publishArticle({ ...a, body: 'Changed' }, siteOr(undefined, 'Oak'), fetcher); // one that's there can still be changed
  });

  it('says there’s nothing before anything is published, and names an old relay', async () => {
    expect((await call('/help')).status).toBe(404);
    await expect(publishArticle({ ...newArticle(), title: 'x', body: 'y' }, siteOr(undefined, 'Oak'), (async () => new Response('{}', { status: 404 })) as any)).rejects.toThrow(/without help articles/);
    expect(await db.helpArticles.count()).toBe(0);
  });

  it('is shared with the team', () => { for (const t of ['helpArticles', 'helpSite']) expect(SYNCED_TABLES.some((s) => s.table === t)).toBe(true); });
});
