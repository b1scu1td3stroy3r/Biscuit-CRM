// packages/storage/src/websitePages.ts
//
// Turns the website into plain files: pages, one stylesheet and pictures. No
// scripts, no cookies and nothing fetched from anyone else, and each page tells
// the browser so. Only live pages and pictures they use are in it.

import { taxWord, TaxWord, here } from './country';
import { renderBody } from './helpArticles';
import { esc } from './webForms';
import { webLink } from '../../../lib/webLink';
import { Block, contrast, Details, Font, inkOn, isHome, isLink, isNews, jobsNow, live, longDay, mix, newsOf, NOTHING, pathOf, readable, Site, eventsNow, target, WebPage, WebPic, World } from './website';

export interface OutFile { path: string; data: string | Uint8Array<ArrayBuffer> }
const POLICY = "default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'";
const FONTS: Record<Font, [string, string]> = {
  plain: ['system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif', 'inherit'],
  classic: ['Georgia,"Times New Roman",serif', 'inherit'],
  friendly: ['"Trebuchet MS","Segoe UI",Verdana,sans-serif', 'ui-rounded,"Arial Rounded MT Bold","Trebuchet MS",sans-serif'],
};

export function css(s: Pick<Site, 'style' | 'font' | 'colour'>): string {
  const c = s.colour, warm = s.style === 'warm', bold = s.style === 'bold', bg = warm ? '#fdf9f3' : '#ffffff', soft = mix(c, bg, 0.92), ink = '#1c1917', quiet = '#57534e', link = readable(c, soft), rule = warm ? '#e7dccb' : '#e5e5e5', [body, head] = FONTS[s.font];
  const dark = mix(c, '#000000', 0.55), foot = bold ? { b: dark, i: inkOn(dark) } : { b: soft, i: ink };
  const r = warm ? '1.25rem' : bold ? '0' : '.5rem';
  return `*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}body{margin:0;font:1.0625rem/1.65 ${body};color:${ink};background:${bg};overflow-wrap:break-word}
h1,h2,h3{font-family:${head};line-height:1.2;text-wrap:balance}h1{font-size:clamp(2rem,1.4rem + 3vw,${bold ? '4rem' : '3.25rem'});margin:0 0 1rem;letter-spacing:-.02em${bold ? ';font-weight:800' : ''}}h2{font-size:1.6rem;margin:0 0 1rem}h3{font-size:1.15rem;margin:0 0 .35rem}p,ul,ol{margin:0 0 1rem}
a{color:${link}}a:focus-visible,summary:focus-visible{outline:3px solid ${link};outline-offset:3px}img{max-width:100%;height:auto;display:block}
.in{width:min(100% - 2.5rem,68rem);margin-inline:auto}.skip{position:absolute;left:-99rem}.skip:focus{left:1rem;top:1rem;background:#fff;color:#000;padding:.75rem 1rem;z-index:2}
header{border-bottom:1px solid ${rule}}header .in{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 2rem;padding-block:1rem}.brand{font:700 1.25rem ${head === 'inherit' ? body : head};color:${ink};text-decoration:none}.brand img{max-height:3.5rem;width:auto}
nav ul{list-style:none;display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;margin:0;padding:0}nav a{display:block;padding:.6rem 0;color:${ink};text-decoration:none}nav a:hover{text-decoration:underline}nav [aria-current]{font-weight:700;box-shadow:inset 0 -3px ${c}}
.hero{background:${bold ? c : soft};color:${bold ? inkOn(c) : ink}}.hero .in{display:grid;gap:2rem;align-items:center;padding-block:clamp(2.5rem,7vw,${bold ? '7rem' : '5.5rem'})}.hero p{font-size:1.25rem;max-width:38rem;margin:0}.hero img{border-radius:${r};width:100%;max-height:28rem;object-fit:cover}
main section{padding-block:clamp(1.75rem,4vw,3rem)}main section+section{padding-top:0}.words{max-width:42rem}.words h2:not(:first-child){margin-top:2rem}
.grid{display:grid;gap:1.25rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr));margin:0;padding:0;list-style:none}.card{background:${warm ? '#ffffff' : bg};border:1px solid ${rule};border-radius:${r};padding:1.4rem}.card p{margin:0;color:${quiet}}.price{font-weight:700;color:${link}!important;margin-top:.6rem!important}.note{color:${quiet};font-size:.95rem;margin-top:1rem}
.pics img{border-radius:${r};width:100%;height:100%;object-fit:cover;aspect-ratio:4/3}.pics.one{display:block}.pics.one img{aspect-ratio:auto;height:auto}
table{border-collapse:collapse;width:100%;max-width:32rem}th,td{text-align:left;padding:.65rem 0;border-bottom:1px solid ${rule};font-weight:400;vertical-align:top}td{text-align:right}
details{border-bottom:1px solid ${rule};padding:.9rem 0;max-width:42rem}summary{cursor:pointer;font-weight:700}details p{margin:.75rem 0 0}
.card h3 a{color:${ink}}time{color:${quiet};font-size:.95rem}.hero time{display:block;color:inherit;margin-bottom:1rem}
blockquote{margin:0}blockquote p{color:${ink}!important}cite{display:block;margin-top:.75rem;font-style:normal;color:${quiet}}
.btn{display:inline-block;background:${c};color:${inkOn(c)};${contrast(c, bg) < 3 ? `border:2px solid ${readable(c, bg)};` : ''}padding:.85rem 1.6rem;border-radius:${warm ? '99rem' : r};text-decoration:none;font-weight:700}.btn:hover{text-decoration:underline}
footer{background:${foot.b};color:${foot.i};margin-top:2rem;font-size:.95rem}footer .in{padding-block:2.5rem}footer a{color:inherit}footer p{margin:0 0 .5rem}
@media(min-width:48rem){.hero .two{grid-template-columns:1.1fr 1fr}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}`;
}

const lines = (s: string) => s.trim().split(/\n+/).map((l) => esc(l.trim())).join('<br>');
const oneLine = (s: string) => esc(s.trim().split(/\s*\n+\s*/).map((l) => l.replace(/,$/, '')).join(', '));
export function footer(d: Details): string {
  const n = esc(d.name.trim()), out: string[] = [];
  if (d.legal === 'company') out.push(`${n} is a company registered in ${esc(d.place.trim())}, number ${esc(d.companyNumber.trim().toUpperCase())}.`, `Registered office: ${oneLine(d.office)}.`);
  else out.push(d.owner.trim() ? `${n} is run by ${esc(d.owner.trim())}.` : n);
  if (d.charity.trim()) out.push(`Registered charity number ${esc(d.charity.trim())}.`);
  if (d.address.trim() && !(d.legal === 'company' && oneLine(d.address) === oneLine(d.office))) out.push(`Address: ${oneLine(d.address)}.`);
  const phone = target(d.phone, []), mail = target(d.email, []);
  const reach = [mail && 'url' in mail ? `<a href="${esc(mail.url)}">${esc(d.email.trim())}</a>` : '', phone && 'url' in phone ? `<a href="${esc(phone.url)}">${esc(d.phone.trim())}</a>` : esc(d.phone.trim())].filter(Boolean).join(' · ');
  if (reach) out.push(reach);
  if (d.vat.trim()) out.push(`${here().taxNumber ?? 'Tax number'} ${esc(d.vat.trim())}.`);
  return out.map((l) => `<p>${l}</p>`).join('');
}

interface Ctx { site: Site; pages: WebPage[]; world: World; /** From the page to a picture. */ pic: (id: string) => { src: string; alt: string } | undefined; /** From the page to another. */ href: (p: WebPage) => string }
const stamp = (p: WebPage) => (p.day ? `<time datetime="${esc(p.day)}">${longDay(p.day)}</time>` : '');
/** Where all of it is listed. */
const newsPage = (x: Ctx) => live(x.pages, x.world.today).find((p) => !isNews(p) && !isLink(p) && p.blocks.some((b) => b.kind === 'news' && !b.most));
const heading = (t: string) => (t.trim() ? `<h2>${esc(t.trim())}</h2>` : '');
function block(b: Block, x: Ctx): string {
  const img = (id: string) => { const p = x.pic(id); return p ? `<img src="${esc(p.src)}" alt="${esc(p.alt)}" loading="lazy">` : ''; };
  const wrap = (inner: string, cls = '') => (inner ? `<section><div class="in${cls}">${inner}</div></section>` : '');
  switch (b.kind) {
    case 'words': return b.text.trim() ? `<section><div class="in"><div class="words">${renderBody(b.text)}</div></div></section>` : '';
    case 'pics': { const all = b.pics.map(img).filter(Boolean); return wrap(all.length ? `<div class="grid pics${all.length === 1 ? ' one' : ''}">${all.join('')}</div>` : ''); }
    case 'services': { const all = b.items.filter((i) => i.name.trim()), priced = all.some((i) => i.price.trim()); return wrap(all.length ? `${heading(b.title)}<ul class="grid">${all.map((i) => `<li class="card"><h3>${esc(i.name.trim())}</h3>${i.text.trim() ? `<p>${lines(i.text)}</p>` : ''}${i.price.trim() ? `<p class="price">${esc(i.price.trim())}</p>` : ''}</li>`).join('')}</ul>${priced && b.vat ? `<p class="note">${b.vat === 'inc' ? `Prices include ${taxWord()}.` : `${TaxWord()} is added to these prices.`}</p>` : ''}` : ''); }
    case 'hours': { const all = b.items.filter((i) => i.day.trim() && i.hours.trim()); return wrap(all.length ? `${heading(b.title)}<table>${all.map((i) => `<tr><th scope="row">${esc(i.day.trim())}</th><td>${esc(i.hours.trim())}</td></tr>`).join('')}</table>` : ''); }
    case 'questions': { const all = b.items.filter((i) => i.q.trim() && i.a.trim()); return wrap(all.length ? `${heading(b.title)}${all.map((i) => `<details><summary>${esc(i.q.trim())}</summary><p>${lines(i.a)}</p></details>`).join('')}` : ''); }
    // Never without a yes, even if something else let it through.
    case 'quotes': { const all = b.items.filter((i) => i.text.trim() && i.agreed); return wrap(all.length ? `${heading(b.title)}<div class="grid">${all.map((i) => `<blockquote class="card"><p>${lines(i.text)}</p>${i.who.trim() ? `<cite>${esc(i.who.trim())}</cite>` : ''}</blockquote>`).join('')}</div>` : ''); }
    case 'button': { const t = target(b.to, x.pages, x.world); return t && b.text.trim() ? wrap(`<a class="btn" href="${esc('page' in t ? x.href(t.page) : t.url)}"${'url' in t && t.url.startsWith('https:') ? ' rel="noopener noreferrer"' : ''}>${esc(b.text.trim())}</a>`) : ''; }
    case 'place': return b.address.trim() ? wrap(`${heading(b.title)}<p>${lines(b.address)}</p><p><a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(b.address.trim().replace(/\s*\n+\s*/g, ', ').toWellFormed())}" rel="noopener noreferrer">See it on a map</a></p>`) : '';
    case 'news': { const all = newsOf(x.pages, x.world.today).slice(0, b.most || undefined), rest = b.most && newsOf(x.pages, x.world.today).length > all.length ? newsPage(x) : undefined; return wrap(all.length ? `${heading(b.title)}<ul class="grid">${all.map((p) => `<li class="card"><h3><a href="${esc(x.href(p))}">${esc(p.title.trim())}</a></h3>${stamp(p)}${p.intro.trim() ? `<p>${lines(p.intro)}</p>` : ''}</li>`).join('')}</ul>${rest ? `<p class="note"><a href="${esc(x.href(rest))}">All our news</a></p>` : ''}` : ''); }
    case 'jobs': { const all = jobsNow(x.world); return wrap(`${heading(b.title)}${all.length ? `<ul class="grid">${all.map((j) => `<li class="card"><h3><a href="${esc(j.url)}" rel="noopener noreferrer">${esc(j.title)}</a></h3>${j.about ? `<p>${esc(j.about)}</p>` : ''}${j.closes ? `<p>Apply by ${longDay(j.closes)}.</p>` : ''}</li>`).join('')}</ul>` : '<p>We don’t have any jobs going at the moment.</p>'}`); }
    case 'events': { const all = eventsNow(x.world); return wrap(`${heading(b.title)}${all.length ? `<ul class="grid">${all.map((j) => `<li class="card"><h3><a href="${esc(j.url)}" rel="noopener noreferrer">${esc(j.title)}</a></h3><p>${esc(j.when)}</p><p>${esc(j.where)}</p>${j.price ? `<p>${esc(j.price)}</p>` : ''}</li>`).join('')}</ul>` : '<p>There’s nothing coming up at the moment.</p>'}`); }
    // A kind this version doesn't know, from a colleague with a newer one.
    default: return '';
  }
}

function shell(x: Ctx, o: { title: string; about: string; here?: WebPage; head: string; main: string }): string {
  const s = x.site, home = x.pages.find((p) => isHome(p) && !p.draft), menu = live(x.pages, x.world.today).filter((p) => p.menu && !isNews(p)).flatMap((p) => { if (!isLink(p)) return [{ p, href: x.href(p) }]; const t = target(p.to ?? '', x.pages, x.world); return t ? [{ p, href: 'page' in t ? x.href(t.page) : t.url }] : []; }), privacy = live(x.pages).find((p) => !p.kind && p.slug === 'privacy' && !p.menu), logo = s.logo ? x.pic(s.logo) : undefined;
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${o.about.trim() ? `<meta name="description" content="${esc(o.about.trim())}">` : ''}${o.head}</head>
<body><a class="skip" href="#main">Skip to the page</a>
<header><div class="in"><a class="brand" href="${home ? esc(x.href(home)) : '#main'}">${logo ? `<img src="${esc(logo.src)}" alt="${esc(s.name.trim())}">` : esc(s.name.trim())}</a>${menu.length > 1 ? `<nav aria-label="Main"><ul>${menu.map(({ p, href }) => `<li><a href="${esc(href)}"${p === o.here ? ' aria-current="page"' : ''}${href.startsWith('https:') ? ' rel="noopener noreferrer"' : ''}>${esc(p.title.trim())}</a></li>`).join('')}</ul></nav>` : ''}</div></header>
<main id="main">${o.main}</main>
<footer><div class="in">${footer(s.details)}${privacy ? `<p><a href="${esc(x.href(privacy))}">${esc(privacy.title.trim())}</a></p>` : ''}</div></footer></body></html>
`;
}
function body(p: WebPage, x: Ctx): string {
  const hero = p.hero ? x.pic(p.hero) : undefined;
  return `<div class="hero"><div class="in${hero ? ' two' : ''}"><div><h1>${esc((p.heading || p.title).trim())}</h1>${isNews(p) ? stamp(p) : ''}${p.intro.trim() ? `<p>${lines(p.intro)}</p>` : ''}</div>${hero ? `<img src="${esc(hero.src)}" alt="${esc(hero.alt)}">` : ''}</div></div>${p.blocks.map((b) => block(b, x)).join('')}${isNews(p) && newsPage(x) ? `<section><div class="in"><p><a href="${esc(x.href(newsPage(x)!))}">All our news</a></p></div></section>` : ''}`;
}
const aboutOf = (p: WebPage) => p.about.trim() || (isNews(p) ? p.intro.trim().replace(/\s+/g, ' ').slice(0, 160) : '');
const titled = (s: Site, p: WebPage) => (isHome(p) ? [s.name, s.tagline].map((t) => t.trim()).filter(Boolean).join(': ') : `${p.title.trim()} | ${s.name.trim()}`);

/** For looking at in Biscuit: everything in one, and links that don't go anywhere. */
export function preview(site: Site, pages: WebPage[], p: WebPage, pics: WebPic[], world: World = NOTHING): string {
  const known = new Map(pics.map((x) => [x.id, x])), x: Ctx = { site, pages, world, pic: (id) => { const f = known.get(id); return f && safePic(f.data) ? { src: f.data, alt: f.alt } : undefined; }, href: () => '#' };
  return shell(x, { title: titled(site, p), about: aboutOf(p), here: p, head: `<style>${css(site)}</style>`, main: body(p, x) }).replace(/(<a\b[^>]*?) href="[^"]*"/g, '$1');
}

export const safePic = (data: string) => /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(data);
const bytes = (data: string) => Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), (c) => c.charCodeAt(0));
export async function fingerprint(d: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', typeof d === 'string' ? new TextEncoder().encode(d) : d);
  return [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Every file, in the same order and the same each time, so what's changed can be trusted. */
export async function buildSite(site: Site, all: WebPage[], pics: WebPic[], world: World = NOTHING): Promise<OutFile[]> {
  const pages = live(all, world.today).filter((p) => !isLink(p)), news = newsOf(all, world.today), files: OutFile[] = [], named = new Map<string, { file: string; alt: string }>(), base = webLink(site.url)?.replace(/\/?$/, '/');
  const used = new Set([site.logo, ...pages.flatMap((p) => [p.hero, ...p.blocks.flatMap((b) => (b.kind === 'pics' ? b.pics : []))])]);
  const kept = new Set<string>();
  for (const p of pics) {
    if (!used.has(p.id) || !safePic(p.data)) continue;
    const data = bytes(p.data), file = `pics/${await fingerprint(data)}.${p.data.startsWith('data:image/png') ? 'png' : 'jpg'}`;
    named.set(p.id, { file, alt: p.alt.trim() });
    if (!kept.has(file)) { kept.add(file); files.push({ path: file, data }); }
  }
  // `up` is how to get from a page to the top, so it works in a folder too.
  const make = (up: string): Ctx => ({ site, pages: all, world, pic: (id) => { const n = named.get(id); return n && { src: up + n.file, alt: n.alt }; }, href: (p) => up + pathOf(p) || './' });
  const meta = (up: string) => `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="referrer" content="strict-origin-when-cross-origin"><link rel="stylesheet" href="${up}style.css">${base && news.length ? `<link rel="alternate" type="application/rss+xml" title="${esc(site.name.trim())}" href="${up}news/feed.xml">` : ''}`;
  for (const p of pages) {
    const up = '../'.repeat(pathOf(p).split('/').length - 1), x = make(up), about = aboutOf(p), at = base && `${base}${pathOf(p)}`, hero = p.hero && named.get(p.hero);
    const head = `${meta(up)}${at ? `<link rel="canonical" href="${esc(at)}"><meta property="og:title" content="${esc(titled(site, p))}"><meta property="og:type" content="${isNews(p) ? 'article' : 'website'}"><meta property="og:url" content="${esc(at)}">${about ? `<meta property="og:description" content="${esc(about)}">` : ''}${hero ? `<meta property="og:image" content="${esc(base + hero.file)}">` : ''}` : ''}`;
    files.push({ path: `${pathOf(p)}index.html`, data: shell(x, { title: titled(site, p), about, here: p, head, main: body(p, x) }) });
  }
  // Someone may have an old address saved, so it sends them on.
  const taken = new Set(pages.map(pathOf));
  for (const p of pages) for (const old of p.was ?? []) if (/^[a-z0-9-]{1,60}$/.test(old) && !taken.has(pathOf({ ...p, slug: old }))) {
    const was = pathOf({ ...p, slug: old }), to = `../${p.slug}/`;
    taken.add(was);
    files.push({ path: `${was}index.html`, data: `<!doctype html>\n<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title.trim())}</title><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=${to}"></head><body><p>This page has moved to <a href="${to}">${esc(p.title.trim())}</a>.</p></body></html>\n` });
  }
  // Shown at any address, so its links start from the top.
  const root = make('/');
  files.push({ path: '404.html', data: shell(root, { title: `Page not found | ${site.name.trim()}`, about: '', head: `${meta('/')}<meta name="robots" content="noindex">`, main: '<div class="hero"><div class="in"><div><h1>We can’t find that page</h1><p>It may have moved. Try the menu, or go back to <a href="/">the home page</a>.</p></div></div></div>' }) });
  files.push({ path: 'style.css', data: css(site) });
  files.push({ path: '_headers', data: `/*\n  Content-Security-Policy: ${POLICY}; frame-ancestors 'none'\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: camera=(), geolocation=(), microphone=()\n` });
  files.push({ path: 'robots.txt', data: `User-agent: *\nAllow: /\n${base ? `Sitemap: ${base}sitemap.xml\n` : ''}` });
  if (base) files.push({ path: 'sitemap.xml', data: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `<url><loc>${esc(base + pathOf(p))}</loc></url>`).join('\n')}\n</urlset>\n` });
  if (base && news.length) files.push({ path: 'news/feed.xml', data: `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(site.name.trim())}</title><link>${esc(base)}</link><description>${esc(`News from ${site.name.trim()}`)}</description>\n${news.slice(0, 20).map((p) => `<item><title>${esc(p.title.trim())}</title><link>${esc(base + pathOf(p))}</link><guid>${esc(base + pathOf(p))}</guid><pubDate>${new Date(`${p.day}T12:00:00Z`).toUTCString()}</pubDate>${aboutOf(p) ? `<description>${esc(aboutOf(p))}</description>` : ''}</item>`).join('\n')}\n</channel></rss>\n` });
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}
export const fingerprints = async (files: OutFile[]): Promise<Record<string, string>> => Object.fromEntries(await Promise.all(files.map(async (f) => [f.path, await fingerprint(f.data)] as const)));
