// packages/storage/src/website.ts
//
// The business's own website: what's in it, a draft to start from, and what has
// to be right before it goes out. Pages are made in websitePages.ts and saved
// in websiteStore.ts. No database here.

import { GAP } from './courses';
import { webLink } from '../../../lib/webLink';

export type Style = 'clean' | 'bold' | 'warm';
export type Font = 'plain' | 'classic' | 'friendly';
export type Legal = 'company' | 'sole' | 'partners' | 'other';
export type Kind = 'trade' | 'shop' | 'care' | 'food' | 'office' | 'club';
/** What the law asks a business to show. It goes at the foot of every page. */
export interface Details { legal: Legal; name: string; owner: string; companyNumber: string; place: string; office: string; address: string; email: string; phone: string; vat: string; charity: string; /** They've been told it'll be public. */ addressOk: boolean }
export interface Site { id: 'site'; name: string; tagline: string; style: Style; font: Font; colour: string; logo?: string; /** Its web address, once it has one. */ url: string; details: Details; /** People the MD lets publish, besides the MD. */ publishers: number[]; updatedAt: string }
/** What was in it when it was last downloaded: each file's fingerprint. */
export interface Last { id: 'last'; at: string; by: string; files: Record<string, string> }
export type SiteRow = Site | Last;

export type Block =
  | { id: string; kind: 'words'; text: string }
  | { id: string; kind: 'pics'; pics: string[] }
  | { id: string; kind: 'services'; title: string; vat: '' | 'inc' | 'plus'; items: { name: string; text: string; price: string }[] }
  | { id: string; kind: 'hours'; title: string; items: { day: string; hours: string }[] }
  | { id: string; kind: 'questions'; title: string; items: { q: string; a: string }[] }
  | { id: string; kind: 'quotes'; title: string; items: { text: string; who: string; agreed: boolean }[] }
  | { id: string; kind: 'button'; text: string; to: string }
  | { id: string; kind: 'place'; title: string; address: string };
export type BlockKind = Block['kind'];
export interface WebPage { id: string; /** Empty for the home page. */ slug: string; title: string; heading: string; intro: string; /** For search engines. */ about: string; hero?: string; menu: boolean; draft: boolean; order: number; blocks: Block[]; /** It came from a ready-made one, so [brackets] are for them to fill in. */ starter?: boolean; /** Addresses it had when it was on the web. */ was?: string[]; updatedAt: string }
export interface WebPic { id: string; data: string; alt: string; at: string }

export const MAX_PAGES = 60, MAX_BLOCKS = 40, MAX_FILES = 900, MAX_TEXT = 20_000;
export const BLOCKS: Record<BlockKind, string> = { words: 'Words', pics: 'Pictures', services: 'Services or prices', hours: 'Opening hours', questions: 'Questions and answers', quotes: 'What customers said', button: 'A button', place: 'Where you are' };
export const KINDS: Record<Kind, string> = { trade: 'Trades and home services', shop: 'A shop', care: 'Hair, beauty or health', food: 'Food and drink', office: 'Advice or professional services', club: 'A charity or club' };

export const isHome = (p: Pick<WebPage, 'slug'>) => p.slug === '';
export const slugOf = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f’']/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
const TAKEN = new Set(['pics', '404', 'index', 'style']);
export const byOrder = (a: WebPage, b: WebPage) => Number(isHome(b)) - Number(isHome(a)) || a.order - b.order || a.id.localeCompare(b.id);
export const live = (pages: WebPage[]) => pages.filter((p) => !p.draft).sort(byOrder);

export function newBlock(kind: BlockKind, id: string): Block {
  switch (kind) {
    case 'words': return { id, kind, text: '' };
    case 'pics': return { id, kind, pics: [] };
    case 'services': return { id, kind, title: '', vat: '', items: [{ name: '', text: '', price: '' }] };
    case 'hours': return { id, kind, title: 'Opening hours', items: ['Monday to Friday', 'Saturday', 'Sunday'].map((day) => ({ day, hours: '' })) };
    case 'questions': return { id, kind, title: 'Questions people ask', items: [{ q: '', a: '' }] };
    case 'quotes': return { id, kind, title: 'What customers say', items: [{ text: '', who: '', agreed: false }] };
    case 'button': return { id, kind, text: '', to: '' };
    case 'place': return { id, kind, title: 'Where we are', address: '' };
  }
}

// ------------------------------------------------------------------ colours

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) => `#${c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a: string, b: string, part: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v * (1 - part) + y[i] * part)); };
const light = (c: string) => { const [r, g, b] = rgb(c).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** Black or white, whichever is easier to read on it. One of them always is. */
export const inkOn = (c: string) => (contrast(c, '#ffffff') >= 4.5 ? '#ffffff' : '#000000');
/** Their colour, made darker until it can be read as words on this background. */
export function readable(c: string, on: string): string { let out = c; for (let i = 0; i < 20 && contrast(out, on) < 4.5; i++) out = mix(out, '#000000', 0.12); return out; }
export const goodColour = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

// -------------------------------------------------------------------- links

/** A button goes to one of their own pages, a website, a phone number or an email address. Undefined if it can't be used. */
export function target(to: string, pages: WebPage[]): { page: WebPage } | { url: string } | undefined {
  const t = to.trim();
  if (t.startsWith('page:')) { const page = pages.find((p) => p.id === t.slice(5)); return page && !page.draft ? { page } : undefined; }
  if (/^\+?[\d\s()-]{6,20}$/.test(t)) return { url: `tel:${t.replace(/[^\d+]/g, '')}` };
  if (/^[^\s@<>"'?&:/]+@[^\s@<>"'?&:/]+\.[a-z]{2,}$/i.test(t)) return { url: `mailto:${t}` };
  const url = webLink(t);
  return url ? { url } : undefined;
}

// ------------------------------------------------------- the parts to fill in

/** Every piece of writing on a page. Not its links, pictures or IDs. */
const SKIP = new Set(['id', 'kind', 'to', 'pics', 'hero', 'slug', 'vat', 'was', 'updatedAt']);
function each<T>(v: T, f: (s: string) => string): T {
  if (typeof v === 'string') return f(v) as T;
  if (Array.isArray(v)) return v.map((x) => each(x, f)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SKIP.has(k) ? x : each(x, f)])) as T;
  return v;
}
export function gapsIn(pages: WebPage[]): string[] {
  const out = new Set<string>();
  for (const p of pages) if (p.starter) each(p, (s) => { for (const m of s.matchAll(GAP)) out.add(m[1]); return s; });
  return [...out];
}
export const fillPage = (p: WebPage, answers: Record<string, string>): WebPage => (p.starter ? each(p, (s) => s.replace(GAP, (whole, name: string) => answers[name]?.trim().replace(/[[\]]/g, '') || whole)) : p);

// ------------------------------------------------------------- before it goes

export interface Problem { page?: string; text: string }
const NAMED: Record<Legal, string> = { company: '', sole: 'your own name, because a sole trader has to give it', partners: 'the partners’ names', other: '' };
export function detailProblems(d: Details): string[] {
  const out: string[] = [], need = (v: string, what: string) => { if (!v.trim()) out.push(`Add ${what}.`); };
  need(d.name, d.legal === 'company' ? 'the company’s registered name' : 'your business name');
  if (NAMED[d.legal]) need(d.owner, NAMED[d.legal]);
  if (d.legal === 'company') {
    if (!/^([a-z]{2}\d{6}|\d{8})$/i.test(d.companyNumber.trim())) out.push('Add your company number. It’s 8 characters, on your certificate and at Companies House.');
    need(d.place, 'where the company is registered');
    need(d.office, 'your registered office address');
  }
  need(d.address, 'an address for your business');
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(d.email.trim())) out.push('Add an email address people can write to.');
  if ((d.address.trim() || d.office.trim()) && !d.addressOk) out.push('Say you’re happy for your address to be public.');
  return out;
}

/** `must` stops it going out. `could` is advice. */
export function checkSite(site: Site, all: WebPage[], pics: WebPic[]): { must: Problem[]; could: Problem[] } {
  const must: Problem[] = [], could: Problem[] = [], pages = live(all), known = new Map(pics.map((p) => [p.id, p]));
  if (!site.name.trim()) must.push({ text: 'Give the website a name.' });
  if (site.url.trim() && !webLink(site.url)) must.push({ text: 'The web address has to start with https://.' });
  if (site.logo && !known.has(site.logo)) must.push({ text: 'Your logo hasn’t reached this computer yet.' });
  must.push(...detailProblems(site.details).map((text) => ({ text })));
  if (pages.filter(isHome).length !== 1) must.push({ text: 'There has to be one home page, and it can’t be a draft.' });
  if (pages.length > MAX_PAGES) must.push({ text: `A website can have ${MAX_PAGES} pages.` });
  const left = gapsIn(pages);
  if (left.length) must.push({ text: `Fill in ${left.length === 1 ? 'the part' : `the ${left.length} parts`} still in [square brackets].` });
  const linked = new Set(pages.flatMap((p) => p.blocks.flatMap((b) => (b.kind === 'button' && b.to.startsWith('page:') ? [b.to.slice(5)] : []))));
  const seen = new Set<string>(), titles = new Set<string>();
  for (const p of pages) {
    const say = (list: Problem[], text: string) => list.push({ page: p.id, text });
    if (!p.title.trim()) say(must, 'It needs a title.');
    if (!isHome(p) && (slugOf(p.slug) !== p.slug || TAKEN.has(p.slug))) say(must, 'Its address can’t be used. Try another.');
    if (seen.has(p.slug)) say(must, 'Another page has the same address.');
    seen.add(p.slug);
    if (p.title.trim() && titles.has(p.title.trim().toLowerCase())) say(could, 'Another page has the same title.');
    titles.add(p.title.trim().toLowerCase());
    for (const id of [p.hero, ...p.blocks.flatMap((b) => (b.kind === 'pics' ? b.pics : []))]) if (id) { const x = known.get(id); if (!x) say(must, 'One of its pictures hasn’t reached this computer yet.'); else if (!x.alt.trim()) say(must, 'Say what’s in each picture, for people who can’t see it.'); }
    if (!p.blocks.length && !p.intro.trim()) say(must, 'There’s nothing on it yet.');
    for (const b of p.blocks) for (const x of blockProblems(b, all, !!site.details.vat.trim())) say(must, x);
    if (!p.about.trim()) say(could, 'Add a line about it for search engines.');
    if (!isHome(p) && !p.menu && !linked.has(p.id) && p.slug !== 'privacy') say(could, 'Nothing leads to it. Put it in the menu, or add a button to it somewhere.');
  }
  if (!pages.some((p) => p.slug === 'privacy')) could.push({ text: 'There’s no privacy page. If you take people’s details, you need to tell them what you do with them.' });
  if (pages.filter((p) => p.menu).length > 7) could.push({ text: 'More than 7 things in the menu is a lot on a phone.' });
  if (!site.url.trim()) could.push({ text: 'Once you know its web address, add it and download again. It helps search engines.' });
  return { must, could };
}
export function blockProblems(b: Block, pages: WebPage[], vat: boolean): string[] {
  const name = `“${('title' in b && b.title.trim()) || BLOCKS[b.kind]}”`, empty = `${name} is empty. Fill it in or take it out.`;
  switch (b.kind) {
    case 'words': return b.text.trim() ? (b.text.length > MAX_TEXT ? [`${name} is too long. Split it up.`] : []) : [empty];
    case 'pics': return b.pics.length ? [] : [empty];
    case 'button': return [...(b.text.trim() ? [] : ['Say what a button is for.']), ...(target(b.to, pages) ? [] : [`The button ${b.text.trim() ? `“${b.text.trim()}” ` : ''}doesn’t go anywhere that works.`])];
    case 'place': return b.address.trim() ? [] : [empty];
    case 'hours': return b.items.some((i) => i.day.trim() && i.hours.trim()) ? (b.items.some((i) => !i.day.trim() !== !i.hours.trim()) ? [`${name} has a day with no hours. Put “Closed” if you are.`] : []) : [empty];
    case 'questions': return b.items.some((i) => i.q.trim()) ? (b.items.some((i) => !i.q.trim() !== !i.a.trim()) ? [`${name} has a question or an answer missing.`] : []) : [empty];
    case 'services': return b.items.some((i) => i.name.trim()) ? [...(b.items.some((i) => !i.name.trim() && (i.text.trim() || i.price.trim())) ? [`${name} has one with no name.`] : []), ...(vat && !b.vat && b.items.some((i) => /\d/.test(i.price)) ? [`Say whether the prices in ${name} include VAT.`] : [])] : [empty];
    case 'quotes': { const said = b.items.filter((i) => i.text.trim()); return said.length ? (said.some((i) => !i.agreed) ? [`Tick that each person in ${name} agreed to it.`] : []) : [empty]; }
  }
}

// --------------------------------------------------------------- publishing

/** The MD, and whoever they've chosen. */
export const canPublish = (site: Pick<Site, 'publishers'>, me: { id?: number; department: string }) => me.department === 'MD' || (me.id !== undefined && site.publishers.includes(me.id));

export interface Changes { added: string[]; changed: string[]; gone: string[] }
export function changesSince(last: Last | undefined, now: Record<string, string>): Changes {
  const was = last?.files ?? {};
  return { added: Object.keys(now).filter((k) => !(k in was)), changed: Object.keys(now).filter((k) => k in was && was[k] !== now[k]), gone: Object.keys(was).filter((k) => !(k in now)) };
}
/** What a file is, in words. */
export function fileName(path: string, pages: WebPage[]): string {
  const page = path.match(/^(?:(.+)\/)?index\.html$/);
  if (page) { const slug = page[1] ?? '', p = pages.find((x) => x.slug === slug); return p ? p.title || 'A page with no title' : `The page at /${slug}`; }
  if (path.startsWith('pics/')) return 'A picture';
  return path === 'style.css' ? 'How it looks' : 'Behind-the-scenes files';
}

// ----------------------------------------------------------- a draft to start

const START: Record<Kind, { page: string; what: string; prices: boolean }> = {
  trade: { page: 'What we do', what: 'a job you do', prices: false }, shop: { page: 'What we sell', what: 'a kind of thing you sell', prices: false }, care: { page: 'Treatments and prices', what: 'a treatment', prices: true },
  food: { page: 'Menu', what: 'a dish or drink', prices: true }, office: { page: 'Services', what: 'a service', prices: false }, club: { page: 'What we do', what: 'something you run', prices: false },
};
/** Nothing here claims anything about the business: what only they know is left for them to say. */
export function starterPages(kind: Kind, d: Pick<Details, 'address' | 'email' | 'phone'>, id: () => string, at: string): WebPage[] {
  const k = START[kind], contact = id(), what = id();
  const page = (x: Partial<WebPage> & Pick<WebPage, 'title' | 'slug' | 'blocks'>, order: number): WebPage => ({ id: id(), heading: x.title, intro: '', about: '', menu: true, draft: false, order, starter: true, updatedAt: at, ...x });
  const items = ['first', 'second', 'third'].map((n) => ({ name: `[${k.what}: the ${n}]`, text: `[a line about the ${n} one]`, price: k.prices ? `[price of the ${n} one]` : '' }));
  const reach: Block[] = [d.phone, d.email].filter((x) => target(x, [])).map((to) => ({ id: id(), kind: 'button', text: `${to.includes('@') ? 'Email' : 'Call'} ${to}`, to }));
  if (!reach.length) reach.push({ id: id(), kind: 'words', text: '[how people can reach you]' });
  return [
    page({ title: 'Home', slug: '', heading: '[what you do, and where]', intro: '[who you help, in a sentence or two]', about: '[what you do, and where]', blocks: [{ id: id(), kind: 'words', text: '## Why people choose us\n[what customers tell you they like, in your own words]' }, { id: id(), kind: 'button', text: 'Get in touch', to: `page:${contact}` }] }, 0),
    page({ id: what, title: k.page, slug: slugOf(k.page), about: `[who you help, in a sentence or two]`, blocks: [{ id: id(), kind: 'services', title: '', vat: '', items }, { id: id(), kind: 'button', text: 'Ask us about it', to: `page:${contact}` }] }, 1),
    page({ title: 'About', slug: 'about', heading: 'About us', about: '[how you started, in a sentence]', blocks: [{ id: id(), kind: 'words', text: '[how you started, in a sentence]\n\n[who works there, and what they’re good at]' }] }, 2),
    page({ id: contact, title: 'Contact', slug: 'contact', heading: 'Get in touch', about: 'How to reach us, and when we’re open.', blocks: [...reach, { id: id(), kind: 'hours', title: 'Opening hours', items: [{ day: 'Monday to Friday', hours: '[your hours in the week]' }, { day: 'Saturday', hours: '[your hours on Saturday, or Closed]' }, { day: 'Sunday', hours: '[your hours on Sunday, or Closed]' }] }] }, 3),
    page({ title: 'Privacy', slug: 'privacy', heading: 'Your information', about: 'What we do with your information.', menu: false, blocks: [{ id: id(), kind: 'words', text: PRIVACY }] }, 4),
  ];
}
const PRIVACY = `This page says what we do with your information. How to reach us is at the foot of every page.

## When you look at this website
It sets no cookies and doesn't track you. The company that hosts it for us, [who hosts your website, such as Cloudflare], handles each visit, so it sees your internet address.

## When you get in touch
We keep what you tell us, such as your name, phone number, email address and what you asked about. We use it to answer you, and to do the work if you go ahead.

We're allowed to because [why you can use it, such as: you asked us for a quote, or we have a contract with you].

## Who else sees it
[who you share it with, such as your email provider and your accountant]

We don't sell it.

## How long we keep it
[how long you keep enquiries, and how long you keep customer records]

## What you can ask us to do
You can ask for a copy of what we hold about you, or ask us to correct it, delete it or stop using it. Get in touch and we'll answer within a month.

If you're not happy with how we've used it, please tell us. You can also complain to the Information Commissioner's Office at https://ico.org.uk/make-a-complaint/.`;
