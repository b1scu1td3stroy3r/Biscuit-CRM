// packages/storage/src/websiteStore.ts
// Saves the website. Rules in website.ts, files in websitePages.ts.

import { inUK } from './country';
import { db } from './db';
import { newRecordId } from './contract/ids';
import { loadInvoiceSettings } from './invoiceSettings';
import { canPublish, checkSite, Details, fillPage, goodColour, goodDay, isHome, isLink, isNews, Kind, Last, Legal, MAX_FILES, MAX_NEWS, MAX_PAGES, MAX_BLOCKS, newBlock, pathOf, Site, slugOf, starterPages, WebPage, World } from './website';
import { buildSite, fingerprints, safePic } from './websitePages';
import { helpUrl } from './helpStore';
import { priceOf, sayWhen, toPublic, upcoming } from './happenings';
import { firstWords } from './socialPosts';
import { newPost, picsOf, savePost } from './socialPostStore';
import { webLink } from '../../../lib/webLink';
import { zip } from './xlsx';

const now = () => new Date().toISOString();
type Me = { id?: number; department: string; name: string };
export const loadSite = async () => (await db.website.get('site')) as Site | undefined;
export const loadLast = async () => (await db.website.get('last')) as Last | undefined;

/** From what invoices already say. Bank details stay where they are. */
export async function detailsFromInvoices(): Promise<Pick<Details, 'name' | 'address' | 'email' | 'phone' | 'vat' | 'companyNumber'>> {
  const c = (await loadInvoiceSettings()).company;
  return { name: c.name ?? '', address: c.address ?? '', email: c.email ?? '', phone: c.phone ?? '', vat: c.vatNumber ?? '', companyNumber: c.companyNumber ?? '' };
}

export async function startSite(kind: Kind, legal: Legal): Promise<void> {
  const d = await detailsFromInvoices(), at = now();
  await db.transaction('rw', db.website, db.webPages, async () => {
    if (await db.website.get('site')) throw new Error('There’s a website here already.');
    const details: Details = { ...d, legal, owner: '', place: legal === 'company' && inUK() ? 'England and Wales' : '', office: legal === 'company' ? d.address : '', charity: '', addressOk: false };
    await db.website.put({ id: 'site', name: d.name, tagline: '', style: 'clean', font: 'plain', colour: '#1d4ed8', url: '', details, publishers: [], updatedAt: at });
    await db.webPages.bulkPut(starterPages(kind, d, newRecordId, at));
  });
}

const CHANGED = 'Someone else has changed this since you opened it. Copy anything you want to keep, then open it again.';
/** `me` matters only for who can publish: that's the MD's to say. */
export async function saveSite(s: Site, me: Me): Promise<Site> {
  if (!goodColour(s.colour)) throw new Error('Choose a colour.');
  return db.transaction('rw', db.website, async () => {
    const was = (await db.website.get('site')) as Site | undefined;
    if (was && was.updatedAt !== s.updatedAt) throw new Error(CHANGED);
    const next: Site = { ...s, id: 'site', url: s.url.trim(), publishers: me.department === 'MD' ? s.publishers : was?.publishers ?? [], updatedAt: later(was?.updatedAt) };
    await db.website.put(next);
    return next;
  });
}
const later = (was?: string) => new Date(Math.max(Date.now(), (Date.parse(was ?? '') || 0) + 1)).toISOString();

/** Today where they are, not in Greenwich. */
export const todayHere = () => new Date().toLocaleDateString('sv-SE');
export async function newPage(kind?: WebPage['kind']): Promise<WebPage> {
  const all = await db.webPages.toArray();
  return { ...(kind ? { kind } : {}), ...(kind === 'news' ? { day: todayHere() } : {}), ...(kind === 'link' ? { to: '' } : {}), id: newRecordId(), slug: '', title: '', heading: '', intro: '', about: '', menu: kind !== 'news', draft: kind !== 'link', order: Math.max(0, ...all.map((p) => p.order)) + 1, blocks: [], updatedAt: '' };
}
/** The home page keeps its place at the front. Any other gets an address from its title, unless one's given. */
export async function savePage(p: WebPage): Promise<WebPage> {
  if (!p.title.trim()) throw new Error(isLink(p) ? 'Say what it’s called in the menu.' : isNews(p) ? 'Give the news a title.' : 'Give the page a title.');
  if (isNews(p) && !goodDay(p.day)) throw new Error('Give it a date.');
  if (p.blocks.length > MAX_BLOCKS) throw new Error(`A page can have ${MAX_BLOCKS} parts. Split it into two.`);
  return db.transaction('rw', db.webPages, db.website, async () => {
    const all = await db.webPages.toArray(), was = all.find((x) => x.id === p.id), home = !!was && isHome(was);
    if (was ? was.updatedAt !== p.updatedAt : p.updatedAt) throw new Error(CHANGED);
    if (was && was.kind !== p.kind) throw new Error(CHANGED);
    if (!was && all.filter((x) => isNews(x) === isNews(p)).length >= (isNews(p) ? MAX_NEWS : MAX_PAGES)) throw new Error(isNews(p) ? `There’s room for ${MAX_NEWS} pieces of news. Delete some old ones first.` : `A website can have ${MAX_PAGES} pages.`);
    const slug = home || isLink(p) ? '' : slugOf(p.slug || p.title);
    if (!home && !isLink(p) && !slug) throw new Error('Give the page an address, using letters or numbers.');
    if (!isLink(p) && all.some((x) => x.id !== p.id && x.kind === p.kind && x.slug === slug)) throw new Error(`Another page is already at /${pathOf({ kind: p.kind, slug }).replace(/\/$/, '')}.`);
    // It's been on the web at the old address, so that keeps working.
    const out = (await db.website.get('last')) as Last | undefined, at = was && `${pathOf(was)}index.html`, on = at && was.slug !== slug && (out?.files[at] ?? out?.web?.files[at]);
    const old = [...new Set([...(p.was ?? []), ...(on ? [was.slug] : [])])].filter((x) => x !== slug);
    const next: WebPage = { ...p, slug, draft: home ? false : p.draft, was: old.length ? old : undefined, updatedAt: later(was?.updatedAt) };
    await db.webPages.put(next);
    // The first piece of news brings somewhere to list it, unless they've made one.
    if (isNews(p) && !all.some((x) => (!x.kind && x.slug === 'news') || x.blocks.some((b) => b.kind === 'news'))) await db.webPages.put({ id: newRecordId(), slug: 'news', title: 'News', heading: '', intro: '', about: 'The latest from us.', menu: true, draft: false, order: Math.max(0, ...all.map((x) => x.order)) + 1, blocks: [{ ...newBlock('news', newRecordId()), title: '', most: 0 } as WebPage['blocks'][number]], updatedAt: later() });
    return next;
  });
}
export async function deletePage(id: string): Promise<void> {
  await db.transaction('rw', db.webPages, async () => {
    const p = await db.webPages.get(id);
    if (p && isHome(p)) throw new Error('A website needs its home page.');
    await db.webPages.delete(id);
  });
  await tidyPics();
}
export async function movePage(id: string, by: 1 | -1): Promise<void> {
  await db.transaction('rw', db.webPages, async () => {
    const all = (await db.webPages.toArray()).filter((p) => !isHome(p) && !isNews(p)).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)), i = all.findIndex((p) => p.id === id), j = i + by;
    if (i < 0 || j < 0 || j >= all.length) return;
    [all[i], all[j]] = [all[j], all[i]];
    for (const [n, p] of all.entries()) if (p.order !== n + 1) await db.webPages.update(p.id, { order: n + 1, updatedAt: later(p.updatedAt) });
  });
}
export async function fillIn(answers: Record<string, string>): Promise<void> {
  await db.transaction('rw', db.webPages, async () => {
    for (const p of await db.webPages.toArray()) { const next = fillPage(p, answers); if (JSON.stringify(next) !== JSON.stringify(p)) await db.webPages.put({ ...next, updatedAt: later(p.updatedAt) }); }
  });
}

export async function addPic(data: string, alt: string, agreed: boolean): Promise<string> {
  if (!safePic(data) || data.length > 1_500_000) throw new Error('That picture couldn’t be used. Try another.');
  if (!alt.trim()) throw new Error('Say what’s in the picture, for people who can’t see it.');
  if (!agreed) throw new Error('Tick that nobody’s in it, or that they’ve agreed to it being on the web.');
  const id = newRecordId();
  await db.webPics.add({ id, data, alt: alt.trim().slice(0, 300), at: now() });
  return id;
}
/** Takes away pictures nothing uses. Not for a week: a colleague's can arrive before the page it's on, or be on a page they haven't saved. */
export async function tidyPics(): Promise<void> {
  await db.transaction('rw', db.webPics, db.webPages, db.website, async () => {
    const site = (await db.website.get('site')) as Site | undefined;
    const used = new Set([site?.logo, ...(await db.webPages.toArray()).flatMap((p) => [p.hero, ...p.blocks.flatMap((b) => (b.kind === 'pics' ? b.pics : []))])]);
    const old = new Date(Date.now() - 7 * 86_400_000).toISOString();
    for (const { id, at } of await db.webPics.toArray()) if (!used.has(id) && at < old) await db.webPics.delete(id);
  });
}

/** Their other pages that are on the web now. Nothing private: these are open to anyone already. */
async function world(): Promise<World> {
  const forms = (await db.webForms.toArray()).filter((f) => webLink(f.url)), jobs = (await db.vacancies.toArray()).filter((v) => v.status === 'open' && webLink(v.url));
  // Another computer may not be connected to the relay, but it can see where a form lives.
  const base = [...forms, ...jobs].map((x) => x.url!.match(/^(.*)\/f\/[^/]*$/)?.[1]).find(Boolean), help = (await db.helpArticles.toArray()).some((h) => h.publishedAt) ? helpUrl() ?? (base ? `${base}/help` : '') : '';
  const events = (await db.happenings.toArray()).filter((h) => webLink(h.url) && !h.cancelled && upcoming(h, Date.now())).map((h) => { const p = toPublic(h); return { id: h.id, title: h.title, url: h.url!, when: sayWhen(p.start, p.end), where: h.where, price: priceOf(p), start: p.start, last: h.endDay || h.day }; });
  return { events, today: todayHere(), forms: forms.map((f) => ({ id: f.id, name: f.name || f.title, url: f.url!, booking: !!f.booking })), help, jobs: jobs.map((v) => ({ id: v.id, title: v.title, url: v.url!, about: [v.place, v.hours, v.pay].map((x) => x?.trim()).filter(Boolean).join(' · '), closes: v.closes ?? '' })) };
}
export async function readAll() {
  return db.transaction('r', [db.website, db.webPages, db.webPics, db.webForms, db.vacancies, db.helpArticles, db.happenings], async () => ({ site: (await db.website.get('site')) as Site | undefined, last: (await db.website.get('last')) as Last | undefined, pages: await db.webPages.toArray(), pics: await db.webPics.toArray(), world: await world() }));
}
/** What it would be if it went out now. */
export async function prepare() {
  const { site, last, pages, pics, world: w } = await readAll();
  if (!site) throw new Error('There’s no website yet.');
  const files = await buildSite(site, pages, pics, w);
  return { site, last, pages, files, prints: await fingerprints(files), ...checkSite(site, pages, pics, w) };
}

/** A social post as a draft piece of news. Its pictures come only if they've said people in them agreed to the website too. */
export async function newsFromPost(postId: string, agreed: boolean): Promise<{ page: WebPage; left: number }> {
  if (!(await loadSite())) throw new Error('Make your website first, under Marketing → Website.');
  const post = await db.socialPosts.get(postId);
  if (!post) throw new Error('That post isn’t here any more.');
  const text = post.text.trim() || Object.values(post.own).find((t) => t?.trim())?.trim();
  if (!text) throw new Error('There are no words in that post yet.');
  const title = firstWords({ text, own: {}, note: '' }).slice(0, 60).trim(), slugs = new Set((await db.webPages.toArray()).filter(isNews).map((p) => p.slug)), base = slugOf(title) || 'news';
  let slug = base; for (let n = 2; slugs.has(slug); n++) slug = `${base.slice(0, 55)}-${n}`;
  const pics: string[] = []; let left = 0;
  for (const x of await picsOf(postId)) try { if (!agreed) throw 0; pics.push(await addPic(x.data, x.alt, true)); } catch { left++; }
  const words = text === title ? [] : [{ id: newRecordId(), kind: 'words' as const, text }];
  return { page: await savePage({ ...(await newPage('news')), title, slug, intro: words.length ? '' : text, ...(pics.length ? { hero: pics[0] } : {}), blocks: [...words, ...(pics.length > 1 ? [{ id: newRecordId(), kind: 'pics' as const, pics: pics.slice(1) }] : [])], draft: true }), left };
}
/** News as an idea for a social post, with a link to it if the website has an address. */
export async function postFromNews(id: string, by: string): Promise<void> {
  const p = await db.webPages.get(id), site = await loadSite(), base = webLink(site?.url);
  if (!p || !isNews(p)) throw new Error('That news isn’t here any more.');
  await savePost({ ...newPost(by), text: [p.title.trim(), p.intro.trim()].filter(Boolean).join('\n\n'), link: base ? `${base.replace(/\/?$/, '/')}${pathOf(p)}` : '' });
}

/** What can go out. `seen` is what they looked at, so nothing they haven't seen does. */
export async function readyToGo(me: Me, seen: Record<string, string>) {
  const r = await prepare();
  if (!canPublish(r.site, me)) throw new Error('Only the MD, or someone they’ve chosen, can publish the website.');
  if (r.must.length) throw new Error('There are things to put right first.');
  if (r.files.length > MAX_FILES) throw new Error(`That’s ${r.files.length} files, and the most is ${MAX_FILES}. Take out some pictures.`);
  if (JSON.stringify(r.prints) !== JSON.stringify(seen)) throw new Error('The website has changed since you checked it. Look at the changes again.');
  return r;
}
/** The whole site as one ZIP. */
export async function download(me: Me, seen: Record<string, string>): Promise<Uint8Array<ArrayBuffer>> {
  const r = await readyToGo(me, seen), out = zip(r.files.map((f) => [f.path, f.data]));
  await db.website.put({ id: 'last', at: now(), by: me.name, files: r.prints, ...(r.last?.web ? { web: r.last.web } : {}) });
  return out;
}
