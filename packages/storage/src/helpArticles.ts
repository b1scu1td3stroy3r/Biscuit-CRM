// packages/storage/src/helpArticles.ts
//
// Help articles: answers a business writes once, for customers to find
// themselves. What an article is, how it's searched, and the pages people see.
// Used by the relay, which serves the pages to anyone, and by Biscuit for the
// preview and for suggesting answers to tickets, so it's kept free of the
// database.

import { locale } from './country';
import { esc, FORM_ID, line, long, shell } from './webForms';

export interface PublicArticle { title: string; topic: string; body: string; updated: string }
export interface HelpArticle extends PublicArticle {
  id: string;
  /** When it was last put on the web. Empty if it isn't there. */
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
}
export interface PublicSite {
  business: string;
  intro: string;
  colour: string;
  /** The website form people get if they're still stuck. */
  form: string;
}
export interface HelpSite extends PublicSite { id: 'site'; updatedAt: string }
export interface Listed extends PublicArticle { id: string }
export interface Counts { seen: number; yes: number; no: number }

export const MAX_ARTICLES = 100, MAX_BODY = 10_000;

export function cleanArticle(raw: unknown): { article: PublicArticle; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const article = { title: line(r.title, 140), topic: line(r.topic, 60), body: long(r.body, MAX_BODY), updated: /^\d{4}-\d{2}-\d{2}$/.test(String(r.updated)) ? String(r.updated) : '' };
  const problems: string[] = [];
  if (!article.title) problems.push('Give the article a title. The question a customer would ask works well.');
  if (!article.body) problems.push('Write the answer.');
  if (typeof r.body === 'string' && r.body.trim().length > MAX_BODY) problems.push(`The answer is too long. Keep it under ${MAX_BODY.toLocaleString(locale())} characters, or make two articles.`);
  return { article, problems };
}
export function cleanSite(raw: unknown): { site: PublicSite; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const site = { business: line(r.business, 120), intro: line(r.intro, 300), colour: /^#[0-9a-f]{6}$/i.test(String(r.colour)) ? String(r.colour) : '#1f2937', form: FORM_ID.test(String(r.form)) ? String(r.form) : '' };
  return { site, problems: site.business ? [] : ['Add your business name, so people know whose help this is.'] };
}

// ---------------------------------------------------------------- finding one

const COMMON = new Set('a an and are as at be been but by can cannot could did do does for from get had has have how i if in is it its me my not of on or our so that the their them there they this to us was we were what when where which who why will with would you your please hello hi thanks thank'.split(' '));
/** Endings come off, so "deliveries" finds "delivery" and "refunded" finds "refund". */
const stem = (w: string) => (w.length > 4 ? w.replace(/ies$/, 'y').replace(/(ing|ed|es|s)$/, '') : w.replace(/s$/, ''));
const words = (s: string) => (s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f’']/g, '').match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1 && !COMMON.has(w)).map(stem).filter(Boolean);

/** The articles that match best. For a search every word has to be there. For a ticket, which says a lot else, the title has to share something. */
export function findArticles<T extends PublicArticle>(all: T[], text: string, o: { every: boolean; most: number }): T[] {
  const want = [...new Set(words(text.slice(0, 2000)))].slice(0, 60);
  if (!want.length) return [];
  return all.map((a) => {
    const title = words(a.title), topic = words(a.topic), body = words(a.body);
    let score = 0, missing = 0, inTitle = 0;
    for (const w of want) {
      const has = (l: string[]) => l.some((x) => x === w || (w.length > 2 && x.startsWith(w)));
      const n = (has(title) ? 6 : 0) + (has(topic) ? 3 : 0) + (has(body) ? 1 : 0);
      if (has(title)) inTitle++;
      if (!n) missing++;
      score += n;
    }
    return { a, score: o.every ? (missing ? 0 : score) : inTitle ? score : 0 };
  }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score || x.a.title.localeCompare(y.a.title)).slice(0, o.most).map((x) => x.a);
}

/**
 * For a short question no title matches, such as "what's the deposit": the articles
 * that say one of its words, if only one or two do. A word more of them use, such as
 * "day", says little about what was asked. These are only ever offered.
 */
function inTheWords<T extends PublicArticle>(all: T[], want: Set<string>): T[] {
  if (want.size > 4) return [];
  const bodies = all.map((a) => new Set(words(a.body))), found = new Set<T>();
  for (const w of want) {
    if (w.length < 4) continue;
    const has = all.filter((_, i) => bodies[i].has(w));
    if (has.length <= 2) has.forEach((a) => found.add(a));
  }
  return [...found].slice(0, 3);
}

/**
 * The one article that answers a question, if it's clear which, and otherwise the
 * nearest few. It matches words, not meaning, so it's only sure when most of the
 * title was asked for, most of what was asked is in the title, and nothing else comes as close.
 */
export function pickAnswer<T extends PublicArticle>(all: T[], text: string): { sure: T | null; maybe: T[] } {
  const want = new Set(words(text.slice(0, 1000))), maybe = findArticles(all, text, { every: false, most: 3 });
  if (!maybe.length) return { sure: null, maybe: inTheWords(all, want) };
  const close = all.map((a) => { const t = [...new Set(words(a.title))], hit = t.filter((w) => want.has(w)).length; return { a, hit, share: t.length ? hit / t.length : 0 }; }).sort((x, y) => y.hit - x.hit || y.share - x.share);
  const [top, next] = close;
  const sure = (top.hit >= 2 || (top.hit === 1 && top.share === 1 && want.size === 1)) && top.share >= 0.6 && top.hit / want.size >= 0.5 && !(next && next.hit === top.hit && next.share === top.share);
  return { sure: sure ? top.a : null, maybe };
}

/** The start of an article as plain words, stopping at the end of a line or sentence. */
export function plainStart(body: string, most: number): { text: string; whole: boolean } {
  const all = body.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^#{1,3}\s+/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  if (all.length <= most) return { text: all, whole: true };
  const cut = all.slice(0, most), at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. ') + 1, cut.lastIndexOf('? ') + 1);
  return { text: at > most / 3 ? cut.slice(0, at).trim() : `${cut.slice(0, cut.lastIndexOf(' ')).trim()}…`, whole: false };
}

// ---------------------------------------------------------------- the pages

/** Bold and links, on text that's already safe to show. */
const inline = (safe: string) => safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\bhttps:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" rel="noopener noreferrer nofollow">${u}</a>`);

/** Plain writing into a page: blank lines between paragraphs, "## " for a heading, "- " or "1. " for a list, ** for bold. */
export function renderBody(text: string): string {
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null, para: string[] = [];
  const endPara = () => { if (para.length) out.push(`<p>${para.join('<br>')}</p>`); para = []; };
  const endList = () => { if (list) out.push(`</${list}>`); list = null; };
  for (const raw of text.split('\n')) {
    const l = raw.trim(), item = l.match(/^(?:([-*•])|\d{1,2}[.)])\s+(.+)$/), head = l.match(/^#{1,3}\s+(.+)$/);
    if (item) {
      const kind = item[1] ? 'ul' : 'ol';
      endPara();
      if (list !== kind) { endList(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline(esc(item[2]))}</li>`);
    } else if (head) { endPara(); endList(); out.push(`<h2>${inline(esc(head[1]))}</h2>`); }
    else if (!l) { endPara(); endList(); }
    else { endList(); para.push(inline(esc(l))); }
  }
  endPara(); endList();
  return out.join('');
}

const CSS = '<style>h2{font-size:1.2rem;margin:1.5rem 0 .5rem}.f{display:flex;gap:.5rem;margin:0 0 1.5rem}.f input{flex:1;min-width:0}.f button,.v button{margin:0;padding:.6rem 1.1rem}.v{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;border-top:1px solid #d1d5db;margin-top:1.5rem;padding-top:1rem}.g{list-style:none;padding:0;margin:0}.g li{padding:.45rem 0}li{overflow-wrap:anywhere}p{overflow-wrap:anywhere}a{color:#1d4ed8}</style>';
const search = (q = '') => `<form class="f" method="get" action="/help" role="search"><input name="q" type="search" value="${esc(q)}" maxlength="120" aria-label="Search for help" placeholder="What do you need help with?"><button type="submit">Search</button></form>`;
const links = (l: Listed[]) => `<ul class="g">${l.map((a) => `<li><a href="/help/${a.id}">${esc(a.title)}</a></li>`).join('')}</ul>`;
const stuck = (s: PublicSite) => (s.form ? `<p>Still stuck? <a href="/f/${s.form}?from=help-pages">Send us a message</a>.</p>` : '');
const page = (s: PublicSite, title: string, body: string) => shell(`${title} | ${s.business}`, s.colour, false, `${CSS}${body}`);

export function renderHome(s: PublicSite, all: Listed[]): string {
  const topics = new Map<string, Listed[]>();
  for (const a of [...all].sort((x, y) => x.title.localeCompare(y.title))) { const t = a.topic || 'Other questions'; topics.set(t, [...(topics.get(t) || []), a]); }
  const named = [...topics].sort(([a], [b]) => Number(a === 'Other questions') - Number(b === 'Other questions') || a.localeCompare(b));
  return page(s, 'Help', `<h1>${esc(s.business)} help</h1>${s.intro ? `<p>${esc(s.intro)}</p>` : ''}${search()}<div class="card">${named.map(([t, l]) => `${named.length > 1 || t !== 'Other questions' ? `<h2>${esc(t)}</h2>` : ''}${links(l)}`).join('') || '<p>There’s nothing here yet.</p>'}${stuck(s)}</div>`);
}
export function renderFound(s: PublicSite, all: Listed[], q: string): string {
  const found = findArticles(all, q, { every: true, most: 20 });
  // Nothing with every word: the nearest, and say so.
  const near = found.length ? [] : findArticles(all, q, { every: false, most: 5 });
  return page(s, 'Search', `<h1>${esc(s.business)} help</h1>${search(q)}<div class="card">${found.length ? links(found) : `<p>Nothing matches “${esc(q)}”.</p>${near.length ? `<p>These might help:</p>${links(near)}` : ''}`}<p><a href="/help">See everything</a></p>${stuck(s)}</div>`);
}
/** `said` is after they've pressed Yes or No. */
export function renderArticle(s: PublicSite, a: Listed, o: { said?: 'yes' | 'no'; preview?: boolean } = {}): string {
  const when = a.updated ? `<small>Updated ${new Date(`${a.updated}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</small>` : '';
  const vote = o.said ? `<div class="v" role="status">${o.said === 'yes' ? 'Good to hear. Thanks for telling us.' : 'Sorry about that. Thanks for telling us.'}</div>` : `<form class="v" method="post"><span>Did this help?</span><button name="help" value="yes"${o.preview ? ' type="button"' : ''}>Yes</button><button name="help" value="no"${o.preview ? ' type="button"' : ''}>No</button></form>`;
  return page(s, a.title, `<p><a href="/help">${esc(s.business)} help</a></p><div class="card"><h1>${esc(a.title)}</h1>${renderBody(a.body)}${when}${vote}${stuck(s)}</div>`);
}
