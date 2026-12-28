import 'fake-indexeddb/auto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { Block, BLOCKS, blockProblems, canPublish, changesSince, checkSite, contrast, Details, detailProblems, fileName, fillPage, gapsIn, inkOn, KINDS, Kind, mix, newBlock, readable, Site, slugOf, starterPages, target, WebPage } from '../packages/storage/src/website';
import { buildSite, css, fingerprints, footer, preview, safePic } from '../packages/storage/src/websitePages';
import { addPic, deletePage, download, fillIn, loadLast, loadSite, movePage, newPage, prepare, readAll, savePage, saveSite, startSite, tidyPics } from '../packages/storage/src/websiteStore';

const store: Record<string, string> = {};
vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } });
const MD = { id: 1, department: 'MD', name: 'Sam' }, REP = { id: 2, department: 'Sales', name: 'Ali' };
const JPG = 'data:image/jpeg;base64,/9j/4AAQ', PNG = 'data:image/png;base64,iVBORw0K';
const D: Details = { legal: 'sole', name: 'Oak & Co', owner: 'Sam Oak', companyNumber: '', place: '', office: '', address: '1 High Street,\nLeeds', email: 'hi@oak.example', phone: '0113 496 0000', vat: '', charity: '', addressOk: true };
const S = (x: Partial<Site> = {}): Site => ({ id: 'site', name: 'Oak & Co', tagline: 'Joinery', style: 'clean', font: 'plain', colour: '#1d4ed8', url: '', details: D, publishers: [], updatedAt: 'a', ...x });
const P = (slug: string, x: Partial<WebPage> = {}): WebPage => ({ id: slug || 'home', slug, title: slug || 'Home', heading: '', intro: 'Hello', about: 'About it', menu: true, draft: false, order: 1, blocks: [], updatedAt: 'a', ...x });
const text = (files: { path: string; data: string | Uint8Array }[], path: string) => String(files.find((f) => f.path === path)!.data);
const musts = (site: Site, pages: WebPage[], pics: any[] = []) => checkSite(site, pages, pics).must.map((m) => m.text).join(' ');
beforeEach(async () => { await Promise.all([db.website, db.webPages, db.webPics, db.settings, db.contacts, db.inventory].map((t: any) => t.clear())); });
/** A website that's ready to go. */
async function ready() {
  await startSite('trade', 'sole');
  await fillIn(Object.fromEntries(gapsIn(await db.webPages.toArray()).map((g) => [g, 'Joinery in Leeds'])));
  await saveSite({ ...(await loadSite())!, name: 'Oak & Co', details: D }, MD);
}

describe('the files', () => {
  it('leave out drafts, unused pictures and everything else in Biscuit', async () => {
    await ready();
    await db.contacts.add({ name: 'MARKER customer', company: 'MARKER', email: 'MARKER@x.example', status: 'Lead' } as any);
    await db.inventory.put({ sku: 'MARKER', name: 'MARKER', unitCost: 1 } as any);
    await savePage({ ...(await newPage()), title: 'MARKER draft', intro: 'MARKER' });
    const id = await addPic(JPG, 'MARKER picture', true);
    const { files } = await prepare();
    expect(files.some((f) => /MARKER/i.test(typeof f.data === 'string' ? f.data : '') || /marker|pics/.test(f.path))).toBe(false);
    expect(id).toBeTruthy();
  });
  it('turn code in any box into words', async () => {
    const X = '<script>alert(1)</script>"\'><img src=x onerror=alert(1)>', blocks: Block[] = [
      { id: '1', kind: 'words', text: `${X}\n\n## ${X}\n- **${X}**\nhttps://a.example/"onclick="x` }, { id: '2', kind: 'services', title: X, vat: 'inc', items: [{ name: X, text: X, price: X }] }, { id: '3', kind: 'hours', title: X, items: [{ day: X, hours: X }] },
      { id: '4', kind: 'questions', title: X, items: [{ q: X, a: X }] }, { id: '5', kind: 'quotes', title: X, items: [{ text: X, who: X, agreed: true }] }, { id: '6', kind: 'button', text: X, to: 'https://a.example/"><script>' }, { id: '7', kind: 'place', title: X, address: X }, { id: '8', kind: 'pics', pics: ['p'] }];
    const site = S({ name: X, tagline: X, logo: 'p', url: 'https://oak.example', details: { ...D, legal: 'company', name: X, owner: X, place: X, office: X, address: X, vat: X, charity: X, companyNumber: X, phone: X, email: X } });
    const pages = [P('', { title: X, heading: X, intro: X, about: X, hero: 'p', blocks }), P('about', { title: X, was: ['old'] })], pics = [{ id: 'p', data: JPG, alt: X, at: '' }];
    const files = await buildSite(site, pages, pics);
    for (const h of [...files.filter((f) => /html|xml/.test(f.path)).map((f) => String(f.data)), preview(site, pages, pages[0], pics)]) { const bare = h.replace(/"[^"]*"/g, '""'); expect(bare).not.toMatch(/<script|javascript:/i); expect(bare).not.toMatch(/<[a-z][^>]*\son[a-z]+=/i); }
  });
  it('every link in them goes somewhere', async () => {
    await ready();
    const s = (await loadSite())!, { pages } = await readAll();
    for (const url of ['', 'https://oak.example']) {
      const files = await buildSite({ ...s, url }, pages, []), have = new Set(files.map((f) => `/${f.path}`));
      let n = 0;
      for (const f of files.filter((x) => x.path.endsWith('.html'))) for (const [, to] of String(f.data).matchAll(/(?:href|src)="([^"]*)"/g)) {
        if (/^(mailto|tel|https):|^#/.test(to)) continue;
        const u = new URL(to, `https://x.example/${f.path}`).pathname; n++;
        expect(have.has(u.endsWith('/') ? `${u}index.html` : u), `${f.path} -> ${to}`).toBe(true);
      }
      expect(n).toBeGreaterThan(30);
    }
  });
  it('are the same each time, and only what changed is different', async () => {
    const pics = [{ id: 'b', data: PNG, alt: 'B', at: '' }, { id: 'a', data: JPG, alt: 'A', at: '' }], pages = [P('', { hero: 'a' }), P('about', { blocks: [{ id: 'x', kind: 'pics', pics: ['b'] }] })];
    const order = async (p: typeof pics) => (await buildSite(S(), pages, p)).map((f) => f.path);
    expect(await order([...pics].reverse())).toEqual(await order(pics));
    // The same photo twice is one file.
    expect((await order([...pics, { ...pics[1], id: 'c' }])).filter((x) => x.startsWith('pics/'))).toHaveLength(2);
    expect((await buildSite(S({ logo: 'c' }), pages, [...pics, { ...pics[1], id: 'c' }])).filter((x) => x.path.startsWith('pics/'))).toHaveLength(2);
    const one = await fingerprints(await buildSite(S(), pages, pics)), two = await fingerprints(await buildSite(S(), [...pages].reverse(), [...pics].reverse()));
    expect(two).toEqual(one);
    const now = await fingerprints(await buildSite(S(), [pages[0], { ...pages[1], intro: 'New' }], pics)), c = changesSince({ id: 'last', at: '', by: '', files: one }, now);
    expect(c).toEqual({ added: [], changed: ['about/index.html'], gone: [] });
    expect(fileName('about/index.html', pages)).toBe('about');
    expect(['_headers', 'style.css', 'pics/a.jpg', 'gone/index.html'].map((f) => fileName(f, pages))).toEqual(['Behind-the-scenes files', 'How it looks', 'A picture', 'The page at /gone']);
    expect(changesSince({ id: 'last', at: '', by: '', files: one }, {}).gone.length).toBe(Object.keys(one).length);
  });
  it('run nothing, and say so in the page as well as the settings file', async () => {
    const files = await buildSite(S(), [P('')], []);
    for (const f of ['index.html', '404.html', '_headers']) { expect(text(files, f)).toContain("default-src 'none'"); expect(text(files, f)).not.toMatch(/script-src|unsafe/); }
    expect(text(files, 'index.html')).not.toMatch(/https?:/);
    expect(css(S())).not.toMatch(/url\(|@import/);
  });
  it('“not found” works at any address', async () => {
    for (const [, to] of text(await buildSite(S(), [P(''), P('about')], []), '404.html').matchAll(/(?:href|src)="([^"]*)"/g)) expect(to).toMatch(/^(\/|#|mailto:|tel:)/);
  });
  it('send old addresses on, unless another page is there now', async () => {
    const files = await buildSite(S(), [P(''), P('new', { was: ['old', 'about', '../x'] }), P('about')], []);
    expect(text(files, 'old/index.html')).toContain('url=../new/');
    expect(text(files, 'about/index.html')).not.toContain('refresh');
    expect(files.some((f) => f.path.includes('..'))).toBe(false);
    expect(files.filter((f) => f.path === 'about/index.html')).toHaveLength(1);
  });
  it('the ZIP opens elsewhere, with the same bytes', async () => {
    await ready();
    const pic = await addPic(JPG, 'A door', true), home = (await db.webPages.toArray()).find((p) => !p.slug)!;
    await savePage({ ...home, hero: pic });
    const { prints, files } = await prepare(), dir = mkdtempSync(join(tmpdir(), 'web')), zip = await download(MD, prints);
    writeFileSync(join(dir, 'a.zip'), zip);
    execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;z.extractall(sys.argv[2])', join(dir, 'a.zip'), join(dir, 'out')]);
    for (const f of files) expect(readFileSync(join(dir, 'out', f.path)).equals(Buffer.from(f.data as any))).toBe(true);
    expect(readdirSync(join(dir, 'out'))).toContain('index.html');
    expect(await loadLast()).toMatchObject({ by: 'Sam', files: prints });
  });
});

describe('colours can always be read', () => {
  it('whatever they choose', () => {
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      const c = mix('#000000', `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`, 1);
      expect(contrast(c, inkOn(c))).toBeGreaterThanOrEqual(4.5);
      for (const style of ['clean', 'warm', 'bold'] as const) { const bg = style === 'warm' ? '#fdf9f3' : '#ffffff', soft = mix(c, bg, 0.92), link = css({ style, font: 'plain', colour: c }).match(/a\{color:(#[0-9a-f]{6})/)![1]; expect(contrast(link, soft)).toBeGreaterThanOrEqual(4.5); expect(contrast(link, bg)).toBeGreaterThanOrEqual(4.5); expect(contrast('#57534e', bg)).toBeGreaterThanOrEqual(4.5); }
    }
    expect(readable('#000000', '#ffffff')).toBe('#000000');
  });
});

describe('what the law asks for', () => {
  it('has to be there first', () => {
    expect(detailProblems(D)).toEqual([]);
    for (const k of ['name', 'owner', 'address', 'email'] as const) expect(detailProblems({ ...D, [k]: ' ' }).length, k).toBeGreaterThan(0);
    expect(detailProblems({ ...D, addressOk: false })).toEqual([expect.stringMatching(/public/)]);
    const co: Details = { ...D, legal: 'company', owner: '', companyNumber: '01234567', place: 'England and Wales', office: '2 Mill Lane' };
    expect(detailProblems(co)).toEqual([]);
    for (const x of [{ companyNumber: '1234' }, { place: '' }, { office: '' }]) expect(detailProblems({ ...co, ...x })).toHaveLength(1);
    expect(detailProblems({ ...co, companyNumber: 'sc123456' })).toEqual([]);
    expect(detailProblems({ ...D, legal: 'partners', owner: '' })).toHaveLength(1);
    expect(detailProblems({ ...D, legal: 'other', owner: '' })).toEqual([]);
  });
  it('is at the foot of every page', async () => {
    const co: Details = { ...D, legal: 'company', name: 'Oak Ltd', companyNumber: 'sc123456', place: 'Scotland', office: '2 Mill Lane\nLeith', vat: 'GB123456789', charity: '55' };
    const f = footer(co);
    for (const x of ['Oak Ltd is a company registered in Scotland, number SC123456', 'Registered office: 2 Mill Lane, Leith.', 'Address: 1 High Street, Leeds.', 'mailto:hi@oak.example', 'tel:01134960000', 'VAT number GB123456789', 'charity number 55']) expect(f).toContain(x);
    expect(footer({ ...co, office: co.address })).not.toContain('Address:');
    expect(footer({ ...D, owner: '<b>' })).not.toContain('<b>');
    expect(footer(D)).toContain('Oak &amp; Co is run by Sam Oak.');
    for (const x of (await buildSite(S(), [P(''), P('about')], [])).filter((y) => y.path.endsWith('.html'))) expect(String(x.data)).toContain('is run by Sam Oak');
  });
});

describe('the check', () => {
  it('stops what would be broken or wrong', () => {
    const ok = [P(''), P('about')];
    expect(musts(S(), ok)).toBe('');
    expect(musts(S({ name: ' ' }), ok)).toMatch(/name/);
    expect(musts(S({ url: 'http://x.example' }), ok)).toMatch(/https/);
    expect(musts(S({ logo: 'gone' }), ok)).toMatch(/logo/);
    expect(musts(S(), [P('about')])).toMatch(/one home page/);
    expect(musts(S(), [P(''), P('', { id: 'two' })])).toMatch(/one home page.*same address/);
    expect(musts(S(), [P(''), P('about', { title: '' })])).toMatch(/title/);
    for (const slug of ['pics', 'A b', '404']) expect(musts(S(), [P(''), P(slug)])).toMatch(/address can’t/);
    expect(musts(S(), [P('', { hero: 'x' })])).toMatch(/hasn’t reached/);
    expect(musts(S(), [P('', { hero: 'x' })], [{ id: 'x', data: JPG, alt: ' ' }])).toMatch(/can’t see it/);
    expect(musts(S(), [P('', { intro: '' })])).toMatch(/nothing on it/);
    expect(musts(S(), [P('', { intro: '[who]', starter: true })])).toMatch(/square brackets/);
    expect(musts(S(), [P('', { intro: '[who]' })])).toBe('');
    expect(musts(S(), [P(''), P('about', { draft: true, title: '', slug: 'pics' })])).toBe('');
  });
  it('gives advice that doesn’t stop it', () => {
    const could = (s: Site, p: WebPage[]) => checkSite(s, p, []).could.map((x) => x.text).join(' ');
    expect(could(S(), [P(''), P('x', { menu: false })])).toMatch(/Nothing leads to it.*privacy page.*web address/);
    expect(could(S({ url: 'https://a.example' }), [P('', { blocks: [{ id: '1', kind: 'button', text: 'x', to: 'page:x' }] }), P('x', { menu: false }), P('privacy')])).toBe('');
  });
  it('looks inside every part', () => {
    for (const k of Object.keys(BLOCKS) as (keyof typeof BLOCKS)[]) if (k !== 'news' && k !== 'jobs' && k !== 'events') expect(blockProblems(newBlock(k, 'x'), [], false).length, k).toBeGreaterThan(0);
    const bad = (b: Block, vat = false) => blockProblems(b, [], vat).join(' ');
    expect(bad({ id: '', kind: 'quotes', title: '', items: [{ text: 'Good', who: 'Jo', agreed: false }] })).toMatch(/agreed/);
    const priced: Block = { id: '', kind: 'services', title: '', vat: '', items: [{ name: 'Door', text: '', price: '£50' }] };
    expect(bad(priced)).toBe(''); expect(bad(priced, true)).toMatch(/VAT/); expect(bad({ ...priced, vat: 'inc' }, true)).toBe('');
    expect(bad({ id: '', kind: 'services', title: '', vat: '', items: [{ name: 'a', text: '', price: '' }, { name: '', text: 'b', price: '' }] })).toMatch(/no name/);
    expect(bad({ id: '', kind: 'hours', title: '', items: [{ day: 'Mon', hours: '9' }, { day: 'Tue', hours: '' }] })).toMatch(/no hours/);
    expect(bad({ id: '', kind: 'questions', title: '', items: [{ q: 'a', a: '' }] })).toMatch(/missing/);
    expect(bad({ id: '', kind: 'words', text: 'x'.repeat(20_001) })).toMatch(/too long/);
  });
  it('a quote nobody agreed to never goes out, even if the check is missed', async () => {
    const f = await buildSite(S(), [P('', { blocks: [{ id: '1', kind: 'quotes', title: 'Said', items: [{ text: 'SECRET', who: 'Jo', agreed: false }] }] })], []);
    expect(text(f, 'index.html')).not.toMatch(/SECRET|Said/);
  });
  it('buttons go only to safe places', () => {
    const pages = [P('a'), P('b', { draft: true })];
    expect(target('page:a', pages)).toEqual({ page: pages[0] });
    for (const x of ['page:b', 'page:z', 'javascript:alert(1)', 'http://a.example', 'a.example', '', 'https://a:b@c.example', 'x@y.example?bcc=z@q.example', '123']) expect(target(x, pages), x).toBeUndefined();
    expect(target('0113 (496) 0000', [])).toEqual({ url: 'tel:01134960000' });
    expect(target('hi@oak.example', [])).toEqual({ url: 'mailto:hi@oak.example' });
  });
  it('pictures are only ever pictures', () => {
    expect(safePic(JPG) && safePic(PNG)).toBe(true);
    for (const x of ['data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA', `${JPG}"><script>`, 'https://a.example/x.jpg']) expect(safePic(x)).toBe(false);
  });
});

describe('drafts to start from', () => {
  it.each(Object.keys(KINDS) as Kind[])('%s: nothing is claimed for them, and it’s ready once filled in', (kind) => {
    let n = 0;
    const pages = starterPages(kind, { address: '', email: '', phone: '' }, () => `i${n++}`, 'a');
    expect(musts(S(), pages)).toMatch(/square brackets/);
    const full = pages.map((p) => fillPage(p, Object.fromEntries(gapsIn(pages).map((g) => [g, 'Done']))));
    expect(gapsIn(full)).toEqual([]);
    expect(fillPage(P('a', { intro: '[x1]' }), { x1: 'no' }).intro).toBe('[x1]');
    expect(musts(S(), full)).toBe('');
    expect(pages.every((p) => p.slug === '' || slugOf(p.slug) === p.slug)).toBe(true);
  });
  it('fills every place at once, and an empty answer leaves it', async () => {
    await startSite('trade', 'sole');
    await fillIn({ 'what you do, and where': 'Joinery [in] Leeds', 'who you help, in a sentence or two': ' ' });
    const all = await db.webPages.toArray();
    expect(all.find((p) => !p.slug)).toMatchObject({ heading: 'Joinery in Leeds', about: 'Joinery in Leeds', intro: '[who you help, in a sentence or two]' });
    const c = starterPages('trade', { address: '', email: 'hi@oak.example', phone: '0113 496 0000' }, () => 'i', 'a').find((p) => p.slug === 'contact')!;
    expect(c.blocks.filter((b) => b.kind === 'button').map((b: any) => b.text)).toEqual(['Call 0113 496 0000', 'Email hi@oak.example']);
    await expect(startSite('shop', 'sole')).rejects.toThrow(/already/);
  });
  it('takes invoice details, and never the bank’s', async () => {
    await db.settings.put({ key: 'biscuit_invoice_settings', value: { company: { name: 'Oak', address: 'Leeds', email: 'hi@oak.example', sortCode: '00-11-22', accountNumber: '99887766', bankName: 'MYBANK' } } } as any);
    await startSite('office', 'company');
    const all = JSON.stringify(await readAll());
    expect(all).toContain('Leeds'); expect(all).not.toMatch(/00-11-22|99887766|MYBANK/);
  });
});

describe('saving', () => {
  it('only the MD says who can publish, and only they can', async () => {
    await ready();
    const { prints } = await prepare();
    await expect(download(REP, prints)).rejects.toThrow(/Only the MD/);
    await saveSite({ ...(await loadSite())!, publishers: [2] }, REP);
    expect((await loadSite())!.publishers).toEqual([]);
    await saveSite({ ...(await loadSite())!, publishers: [2] }, MD);
    expect((await download(REP, prints)).length).toBeGreaterThan(1000);
    expect(canPublish({ publishers: [] }, { department: 'Sales' })).toBe(false);
  });
  it('nothing goes out that wasn’t looked at, or isn’t right', async () => {
    await ready();
    const { prints } = await prepare(), home = (await db.webPages.toArray()).find((p) => !p.slug)!;
    await savePage({ ...home, intro: 'Changed' });
    await expect(download(MD, prints)).rejects.toThrow(/changed since/);
    await saveSite({ ...(await loadSite())!, details: { ...D, addressOk: false } }, MD);
    await expect(download(MD, (await prepare()).prints)).rejects.toThrow(/put right/);
    expect(await loadLast()).toBeUndefined();
  });
  it('two people changing the same thing: the second is told', async () => {
    await ready();
    const s = (await loadSite())!, p = (await db.webPages.toArray())[0];
    const r = await Promise.allSettled([saveSite({ ...s, name: 'A' }, MD), saveSite({ ...s, name: 'B' }, MD), savePage({ ...p, intro: 'A' }), savePage({ ...p, intro: 'B' })]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'rejected']);
    await expect(saveSite({ ...(await loadSite())!, colour: 'red;}' }, MD)).rejects.toThrow(/colour/);
  });
  it('gives pages an address, once each, and the home page keeps its own', async () => {
    await ready();
    const p = await savePage({ ...(await newPage()), title: 'Café & Tea’s', intro: 'Hi', draft: false });
    expect(p.slug).toBe('cafe-and-teas');
    await expect(savePage({ ...(await newPage()), title: 'Cafe and teas' })).rejects.toThrow(/already at/);
    await expect(savePage({ ...(await newPage()), title: '???' })).rejects.toThrow(/letters or numbers/);
    await expect(savePage({ ...(await newPage()), title: ' ' })).rejects.toThrow(/title/);
    const home = (await db.webPages.toArray()).find((x) => !x.slug)!;
    expect(await savePage({ ...home, slug: 'moved', draft: true })).toMatchObject({ slug: '', draft: false });
    await expect(deletePage(home.id)).rejects.toThrow(/home page/);
    // Moved before it was ever out: nothing to send on. After: there is.
    const q = await savePage({ ...p, slug: 'tea' });
    expect(q.was).toBeUndefined();
    await download(MD, (await prepare()).prints);
    const m = await savePage({ ...q, slug: 'drinks' });
    expect(m.was).toEqual(['tea']);
    expect((await savePage({ ...m, slug: 'tea' })).was).toBeUndefined();
  });
  it('moves pages in the menu, never past the home page', async () => {
    await ready();
    const names = async () => (await db.webPages.toArray()).sort((a, b) => a.order - b.order).map((p) => p.slug), id = (await db.webPages.toArray()).find((p) => p.slug === 'about')!.id;
    await movePage(id, -1); expect(await names()).toEqual(['', 'about', 'what-we-do', 'contact', 'privacy']);
    await movePage(id, -1); expect((await names())[1]).toBe('about');
  });
  it('pictures need words and a yes, and aren’t cleared up for a week', async () => {
    await expect(addPic('data:image/svg+xml;base64,AAAA', 'x', true)).rejects.toThrow(/couldn’t/);
    await expect(addPic(JPG, ' ', true)).rejects.toThrow(/what’s in/);
    await expect(addPic(JPG, 'x', false)).rejects.toThrow(/agreed/);
    await ready();
    const [used, fresh, old] = [await addPic(JPG, 'a', true), await addPic(JPG, 'b', true), await addPic(JPG, 'c', true)];
    await db.webPics.update(old, { at: '2020-01-01' }); await db.webPics.update(used, { at: '2020-01-01' });
    await savePage({ ...(await db.webPages.toArray())[0], hero: used });
    await tidyPics();
    expect((await db.webPics.toArray()).map((p) => p.id).sort()).toEqual([used, fresh].sort());
  });
  it('is shared with the team', () => { for (const t of ['website', 'webPages', 'webPics']) expect(SYNCED_TABLES.some((x) => x.table === t)).toBe(true); });
});
