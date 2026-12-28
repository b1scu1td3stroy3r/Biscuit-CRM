import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newPost } from '../packages/storage/src/socialPostStore';
import { blockProblems, checkSite, Details, fileName, goodDay, isHome, jobsNow, live, newsOf, pathOf, Site, target, WebPage, World } from '../packages/storage/src/website';
import { buildSite, preview } from '../packages/storage/src/websitePages';
import { deletePage, download, loadSite, movePage, newPage, newsFromPost, postFromNews, prepare, readAll, savePage, saveSite, startSite, todayHere } from '../packages/storage/src/websiteStore';

const store: Record<string, string> = {};
vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } });
const MD = { id: 1, department: 'MD', name: 'Sam' }, JPG = 'data:image/jpeg;base64,/9j/4AAQ', R = 'https://relay.example';
const D: Details = { legal: 'sole', name: 'Oak', owner: 'Sam Oak', companyNumber: '', place: '', office: '', address: 'Leeds', email: 'hi@oak.example', phone: '', vat: '', charity: '', addressOk: true };
const S = (x: Partial<Site> = {}): Site => ({ id: 'site', name: 'Oak', tagline: '', style: 'clean', font: 'plain', colour: '#1d4ed8', url: '', details: D, publishers: [], updatedAt: 'a', ...x });
const P = (slug: string, x: Partial<WebPage> = {}): WebPage => ({ id: slug || 'home', slug, title: slug || 'Home', heading: '', intro: 'Hello', about: 'About it', menu: true, draft: false, order: 1, blocks: [], updatedAt: 'a', ...x });
const N = (slug: string, day: string, x: Partial<WebPage> = {}) => P(slug, { kind: 'news', day, menu: false, order: 0, id: `n-${slug}`, ...x });
const list = (most: number) => ({ id: `l${most}`, kind: 'news' as const, title: 'Latest', most });
const world = (x: Partial<World> = {}): World => ({ today: '2027-01-10', forms: [{ id: 'f1', name: 'Quote', url: `${R}/f/f1`, booking: true }, { id: 'f2', name: 'Plain', url: `${R}/f/f2`, booking: false }], help: `${R}/help`, jobs: [{ id: 'j1', title: 'Fitter', url: `${R}/f/j1`, about: 'Leeds · Full time', closes: '2027-01-31' }], events: [], ...x });
const text = (files: { path: string; data: any }[], path: string) => String(files.find((f) => f.path === path)?.data);
const says = (l: { text: string }[]) => l.map((x) => x.text).join(' ');
beforeEach(async () => { for (const k of Object.keys(store)) delete store[k]; await Promise.all([db.website, db.webPages, db.webPics, db.settings, db.webForms, db.vacancies, db.helpArticles, db.socialPosts, db.socialPics, db.happenings, db.guests].map((t: any) => t.clear())); });

describe('news', () => {
  const pages = [P('', { blocks: [list(3)] }), P('news', { title: 'News', blocks: [list(0)] }), N('a', '2027-01-01'), N('b', '2027-01-03'), N('c', '2027-01-02'), N('d', '2027-01-04', { title: '<b>D' }), N('later', '2027-02-01', { title: 'EARLY' }), N('dr', '2027-01-01', { title: 'DRAFTED', draft: true })];
  it('comes out newest first, on its own page, and never early', async () => {
    expect(newsOf(pages, '2027-01-10').map((p) => p.slug)).toEqual(['d', 'b', 'c', 'a']);
    const files = await buildSite(S({ url: 'https://oak.example' }), pages, [], world()), home = text(files, 'index.html'), all = text(files, 'news/index.html'), one = text(files, 'news/b/index.html');
    expect([...home.matchAll(/href="news\/(\w)\/"/g)].map((m) => m[1])).toEqual(['d', 'b', 'c']);
    expect(home).toContain('<a href="news/">All our news</a>');
    expect([...all.matchAll(/href="\.\.\/news\/(\w)\/"/g)].map((m) => m[1])).toEqual(['d', 'b', 'c', 'a']);
    expect(all).not.toContain('All our news');
    expect(one).toContain('<time datetime="2027-01-03">3 January 2027</time>'); expect(one).toContain('href="../../news/">All our news'); expect(one).toContain('href="../../style.css"'); expect(one).toContain('content="article"');
    for (const f of files) expect(String(f.data)).not.toMatch(/EARLY|DRAFTED|<b>D/);
    // Never in the menu, even if it says so.
    expect(text(await buildSite(S(), [...pages, N('m', '2027-01-01', { menu: true, title: 'MENUMARK' })], [], world()), 'about/index.html') + text(await buildSite(S(), [P('', { blocks: [] }), P('x'), N('m', '2027-01-01', { menu: true, title: 'MENUMARK' })], [], world()), 'x/index.html')).not.toContain('MENUMARK');
    expect((await buildSite(S(), pages, [], world({ today: '2027-02-01' }))).some((f) => f.path === 'news/later/index.html')).toBe(true);
  });
  it('has a feed, once there’s an address to put in it', async () => {
    const feed = text(await buildSite(S({ url: 'https://oak.example' }), pages, [], world()), 'news/feed.xml');
    expect(feed).toContain('<link>https://oak.example/news/b/</link>'); expect(feed).toContain('Sun, 03 Jan 2027'); expect(feed).toContain('&lt;b&gt;D'); expect(feed.match(/<item>/g)).toHaveLength(4);
    const none = await buildSite(S(), pages, [], world());
    expect(none.some((f) => f.path.endsWith('feed.xml'))).toBe(false); expect(text(none, 'index.html')).not.toContain('rss');
    expect(text(await buildSite(S({ url: 'https://oak.example' }), pages, [], world()), 'sitemap.xml')).toContain('https://oak.example/news/b/');
  });
  it('every link in the files still goes somewhere', async () => {
    for (const url of ['', 'https://oak.example']) { const files = await buildSite(S({ url }), pages, [], world()), have = new Set(files.map((f) => `/${f.path}`)); for (const f of files.filter((x) => x.path.endsWith('.html'))) for (const [, to] of String(f.data).matchAll(/(?:href|src)="([^"]*)"/g)) { if (/^(mailto|tel|https):|^#/.test(to)) continue; const u = new URL(to, `https://x.example/${f.path}`).pathname; expect(have.has(u.endsWith('/') ? `${u}index.html` : u), `${f.path} -> ${to}`).toBe(true); } }
  });
  it('the check knows about dates and where news shows', () => {
    const c = (p: WebPage[]) => checkSite(S(), p, [], world());
    expect(says(c(pages).must)).toBe('');
    expect(says(c(pages).could)).toMatch(/dated 1 February 2027/);
    expect(says(c([P(''), N('a', '2027-01-01')]).could)).toMatch(/Nothing leads to your news/);
    expect(says(c([P('', { blocks: [list(3)] })]).could)).toMatch(/no news yet/);
    expect(says(c([P(''), N('a', '2027-13-01')]).must)).toMatch(/date/);
    expect(says(c(pages).could)).not.toMatch(/Nothing leads to it/);
    expect(says(c([P(''), N('pics', '2027-01-01'), P('pics2'), N('pics2', '2027-01-01')]).must)).toBe('');
    expect(says(c([P(''), N('a', '2027-01-01', { about: '' })]).could)).not.toMatch(/search engines\. .*line|Add a line/);
    for (const d of ['2027-02-30', '', undefined, '1 Jan']) expect(goodDay(d)).toBe(false);
  });
  it('saves with an address of its own, and brings a page to list it', async () => {
    await startSite('trade', 'sole');
    const a = await savePage({ ...(await newPage('news')), title: 'About', draft: false });
    expect(a).toMatchObject({ slug: 'about', kind: 'news', day: todayHere(), menu: false });
    const at = (await db.webPages.toArray()).filter((p) => p.slug === 'news');
    expect(at).toHaveLength(1); expect(at[0]).toMatchObject({ menu: true, blocks: [{ kind: 'news', most: 0 }] });
    await savePage({ ...(await newPage('news')), title: 'Two' });
    expect((await db.webPages.toArray()).filter((p) => p.slug === 'news')).toHaveLength(1);
    await expect(savePage({ ...(await newPage('news')), title: 'About' })).rejects.toThrow(/\/news\/about/);
    await expect(savePage({ ...(await newPage('news')), title: 'x', day: '' })).rejects.toThrow(/date/);
    await expect(savePage({ ...a, kind: undefined })).rejects.toThrow(/changed/);
    // Moving a page never touches the news.
    const about = (await db.webPages.toArray()).find((p) => !p.kind && p.slug === 'about')!;
    await movePage(about.id, -1);
    expect((await db.webPages.get(a.id))!.updatedAt).toBe(a.updatedAt);
    expect((await db.webPages.get(a.id))!.order).toBe(a.order);
    expect((await db.webPages.toArray()).filter((p) => !isHome(p) && !p.kind).map((p) => p.order).sort()).toEqual([1, 2, 3, 4, 5]);
  });
  it('an old address in the news sends people on', async () => {
    await startSite('trade', 'sole');
    for (const p of await db.webPages.toArray()) if (!isHome(p)) await deletePage(p.id); else await savePage({ ...p, starter: undefined, heading: 'Hi', intro: 'Hi', about: 'Hi', blocks: [] });
    await saveSite({ ...(await loadSite())!, name: 'Oak', details: D }, MD);
    const a = await savePage({ ...(await newPage('news')), title: 'Old', intro: 'x', draft: false });
    const r = await prepare(); expect(says(r.must)).toBe(''); await download(MD, r.prints);
    expect((await savePage({ ...a, slug: 'new' })).was).toEqual(['old']);
    expect(text((await prepare()).files, 'news/old/index.html')).toContain('url=../new/');
  });
  it('names files in words', () => { expect(fileName('news/a/index.html', pages)).toBe('News: a'); expect(fileName('news/index.html', pages)).toBe('News'); expect(pathOf(N('a', ''))).toBe('news/a/'); });
});

describe('their pages in Biscuit', () => {
  const pages = [P(''), P('about'), N('soon', '2027-02-01', { id: 'soon' }), P('', { id: 'k', kind: 'link', to: 'form:f1' })];
  it('can be linked to while they’re on the web, and say it came from here', () => {
    const go = (to: string, w = world()) => { const t = target(to, pages, w); return t && 'url' in t ? t.url : t; };
    expect(go('form:f1')).toBe(`${R}/f/f1?from=website`); expect(go('book:f1')).toBe(`${R}/b/f1?from=website`); expect(go('help:')).toBe(`${R}/help`); expect(go('job:j1')).toBe(`${R}/f/j1?from=website`);
    for (const x of ['book:f2', 'form:gone', 'job:gone', 'page:soon', 'page:k']) expect(go(x), x).toBeUndefined();
    expect(go('help:', world({ help: '' }))).toBeUndefined(); expect(go('job:j1', world({ today: '2027-02-01' }))).toBeUndefined(); expect(go('form:f1', world({ forms: [{ id: 'f1', name: '', url: 'javascript:alert(1)/f/x', booking: true }] }))).toBeUndefined();
  });
  it('go in the menu, in their place, and aren’t pages', async () => {
    const all = [P(''), P('', { id: 'k', kind: 'link', title: 'Book <now>', to: 'book:f1', order: 1 }), P('about', { order: 2 })], files = await buildSite(S(), all, [], world());
    expect(files.filter((f) => f.path.endsWith('index.html')).map((f) => f.path)).toEqual(['about/index.html', 'index.html']);
    const nav = text(files, 'index.html').match(/<nav[^]*?<\/nav>/)![0];
    expect([...nav.matchAll(/href="([^"]*)"/g)].map((m) => m[1])).toEqual(['./', `${R}/b/f1?from=website`, 'about/']); expect(nav).toContain('Book &lt;now&gt;');
    expect(says(checkSite(S(), all, [], world()).must)).toBe('');
    const gone = world({ forms: [] });
    expect(says(checkSite(S(), all, [], gone).must)).toMatch(/link in the menu/); expect(text(await buildSite(S(), all, [], gone), 'index.html')).not.toContain('Book');
    expect(blockProblems({ id: '', kind: 'button', text: 'x', to: 'form:f1' }, [], false, gone)[0]).toMatch(/doesn’t go/);
    expect(says(checkSite(S(), [P(''), P('x', { menu: false }), P('', { id: 'k', kind: 'link', to: 'page:x' })], [], world()).could)).not.toMatch(/Nothing leads to it/);
  });
  it('jobs come off when they close, and it says when to download again', async () => {
    const all = [P('', { blocks: [{ id: 'j', kind: 'jobs', title: 'Jobs' }] })];
    expect(text(await buildSite(S(), all, [], world()), 'index.html')).toMatch(/Fitter[^]*Leeds · Full time[^]*Apply by 31 January 2027/);
    expect(text(await buildSite(S(), all, [], world({ today: '2027-02-01' })), 'index.html')).toMatch(/don’t have any jobs/);
    expect(jobsNow(world({ today: '2027-01-31' }))).toHaveLength(1);
    expect(text(await buildSite(S(), all, [], world({ jobs: [{ id: 'x', title: '<i>T', url: `${R}/f/x`, about: '<i>A', closes: '' }] })), 'index.html')).not.toContain('<i>');
    expect(says(checkSite(S(), all, [], world()).could)).toMatch(/“Fitter” closes on 31 January/);
  });
  it('events come off when they’re over', async () => {
    const e = (id: string, start: number, last: string) => ({ id, title: `<i>${id}`, url: `${R}/e/${id}`, when: 'Saturday', where: 'Leeds', start, last }), w = (today: string) => world({ today, events: [e('late', 2, '2027-02-20'), e('soon', 1, '2027-01-20')] }), all = [P('', { blocks: [{ id: 'e', kind: 'events', title: 'Coming up' }] })];
    const h = text(await buildSite(S(), all, [], w('2027-01-20')), 'index.html'); expect([...h.matchAll(/\/e\/(\w+)"/g)].map((m) => m[1])).toEqual(['soon', 'late']); expect(h).not.toContain('<i>');
    expect(text(await buildSite(S(), all, [], w('2027-01-21')), 'index.html')).not.toContain('soon'); expect(text(await buildSite(S(), all, [], w('2027-03-01')), 'index.html')).toContain('nothing coming up');
    expect(says(checkSite(S(), all, [], w('2027-01-20')).could)).toMatch(/is on 20 January 2027. Download/); expect(target('event:soon', all, w('2027-01-20'))).toEqual({ url: `${R}/e/soon` }); expect(target('event:soon', all, w('2027-01-21'))).toBeUndefined();
  });
  it('events: only ones on the web, still to come and not cancelled', async () => {
    const h = (id: string, x: object = {}) => ({ id, title: id, about: 'MARKABOUT', where: 'Leeds', day: '2099-01-02', from: '10:00', endDay: '', to: '11:00', closeHours: 0, url: `${R}/e/${id}`, ...x });
    await db.happenings.bulkPut([h('a'), h('b', { url: undefined }), h('c', { cancelled: true }), h('d', { day: '2020-01-02' })] as any); await db.guests.put({ id: 'g', eventId: 'a', name: 'MARKGUEST' } as any);
    const w = (await readAll()).world; expect(w.events).toMatchObject([{ id: 'a', when: 'Friday 2 January 2099, 10:00 to 11:00', last: '2099-01-02' }]); expect(JSON.stringify(w)).not.toContain('MARK');
  });
  it('are only the ones on the web, and nothing else about them', async () => {
    const f = (id: string, x: object) => ({ id, name: `Form ${id}`, title: 'T', source: 'MARKSOURCE', fields: [], createdAt: '', updatedAt: '', ...x });
    await db.webForms.bulkPut([f('a', { url: `${R}/f/a`, booking: {} }), f('b', {}), f('c', { url: 'http://x.example/f/c' })] as any);
    const v = (id: string, x: object) => ({ id, title: `Job ${id}`, about: 'MARKABOUT', place: 'Leeds', hours: '', pay: '£30k', questions: [], criteria: [{ id: '1', name: 'MARKCRIT' }], status: 'open', createdAt: '', updatedAt: '', ...x });
    await db.vacancies.bulkPut([v('a', { url: `${R}/f/ja` }), v('b', {}), v('c', { url: `${R}/f/jc`, status: 'closed' })] as any);
    const w = (await readAll()).world;
    expect(w.forms.map((x) => [x.id, x.booking])).toEqual([['a', true]]); expect(w.jobs).toEqual([{ id: 'a', title: 'Job a', url: `${R}/f/ja`, about: 'Leeds · £30k', closes: '' }]); expect(JSON.stringify(w)).not.toMatch(/MARK/); expect(w.help).toBe('');
    // No relay on this computer, but the address is known from a form.
    await db.helpArticles.put({ id: 'd', title: '', topic: '', body: '', updated: '', createdAt: '', updatedAt: '' } as any);
    expect((await readAll()).world.help).toBe('');
    await db.helpArticles.put({ id: 'h', title: '', topic: '', body: '', updated: '', createdAt: '', updatedAt: '', publishedAt: '2027' } as any);
    expect((await readAll()).world.help).toBe(`${R}/help`);
  });
  it('a part this version doesn’t know is left out', () => { const p = P('', { blocks: [{ id: 'x', kind: 'future' } as any] }); expect(preview(S(), [p], p, [], world())).not.toContain('undefined'); });
});

describe('news and social posts', () => {
  const post = async (x: object = {}) => { const p = { ...newPost('Sam'), text: 'We’ve finished the stairs!\n\nCome and see.', ...x }; await db.socialPosts.put(p); return p.id; };
  it('a post becomes a draft, with pictures only on a yes', async () => {
    const id = await post(); await db.socialPics.bulkPut([{ id: '1', postId: id, at: 1, data: JPG, alt: 'Stairs' }, { id: '2', postId: id, at: 2, data: JPG, alt: '' }]);
    await expect(newsFromPost(id, true)).rejects.toThrow(/Make your website first/);
    await startSite('trade', 'sole');
    const a = await newsFromPost(id, false); expect(a.page).toMatchObject({ kind: 'news', draft: true, title: 'We’ve finished the stairs!', slug: 'weve-finished-the-stairs' }); expect(a.page.hero).toBeUndefined(); expect(await db.webPics.count()).toBe(0);
    const b = await newsFromPost(id, true); expect(b.left).toBe(1); expect(b.page.slug).toBe('weve-finished-the-stairs-2'); expect((await db.webPics.get(b.page.hero!))!.alt).toBe('Stairs');
    expect((b.page.blocks[0] as any).text).toContain('Come and see.');
    await expect(newsFromPost(await post({ text: ' ' }), false)).rejects.toThrow(/no words/); await expect(newsFromPost('x', false)).rejects.toThrow(/any more/);
  });
  it('news becomes an idea for a post, linked if there’s an address', async () => {
    await startSite('trade', 'sole');
    const n = await savePage({ ...(await newPage('news')), title: 'Open late', intro: 'Until 8.' });
    await postFromNews(n.id, 'Sam'); expect((await db.socialPosts.toArray())[0]).toMatchObject({ text: 'Open late\n\nUntil 8.', link: '', day: '', ready: false });
    await saveSite({ ...(await loadSite())!, url: 'https://oak.example' }, MD); await postFromNews(n.id, 'Sam');
    expect((await db.socialPosts.toArray()).map((p) => p.link).sort()[1]).toBe('https://oak.example/news/open-late/');
    await expect(postFromNews((await db.webPages.toArray()).find(isHome)!.id, 'Sam')).rejects.toThrow(/any more/);
  });
});
it('a link in the menu is never taken for the home page', () => { expect(live([P(''), P('', { id: 'k', kind: 'link' })]).filter(isHome)).toHaveLength(1); });
