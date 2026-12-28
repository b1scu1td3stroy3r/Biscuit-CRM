// packages/storage/src/helpStore.ts
//
// Biscuit's side of help articles: keeping them, and putting them on the
// business's own relay for customers to read.

import { dayHere } from './country';
import { newRecordId } from './contract/ids';
import { db } from './db';
import { cleanArticle, cleanSite, Counts, HelpArticle, HelpSite } from './helpArticles';
import { loadRelaySettings } from './relayClient';
import { askRelay, relayBase } from './webFormStore';
import { FORM_ID } from './webForms';
import { isSample } from './workspace';

const OLD_RELAY = 'Your relay is an older version without help articles. Deploy it again, then publish.';

export const newArticle = (now = new Date().toISOString()): HelpArticle => ({ id: newRecordId(), title: '', topic: '', body: '', updated: '', createdAt: now, updatedAt: now });
export const siteOr = (s: HelpSite | undefined, business: string): HelpSite => s ?? { id: 'site', business, intro: '', colour: '#1f2937', form: '', updatedAt: '' };
const relay = () => {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  return s;
};
/** Where customers go. Null without a relay. */
export const helpUrl = (id = ''): string | null => { const s = loadRelaySettings(); return s ? `${relayBase(s)}/help${id ? `/${id}` : ''}` : null; };

export async function saveArticle(a: HelpArticle, now = new Date().toISOString()): Promise<HelpArticle> {
  if (!a.title.trim()) throw new Error('Give the article a title. The question a customer would ask works well.');
  const saved = { ...a, title: a.title.trim(), topic: a.topic.trim(), updatedAt: now };
  await db.helpArticles.put(saved);
  return saved;
}

/** Saves it and puts it live, with whose help it is, so the first article brings the page with it. */
export async function publishArticle(a: HelpArticle, site: HelpSite, fetchImpl: typeof fetch = fetch, now = new Date().toISOString()): Promise<HelpArticle> {
  const { article, problems } = cleanArticle({ ...a, updated: dayHere(now) }), s = cleanSite(site);
  problems.push(...s.problems);
  if (problems.length) throw new Error(problems.join(' '));
  const to = relay();
  await askRelay(to, '/articles/site', { method: 'PUT', body: JSON.stringify(s.site) }, fetchImpl, OLD_RELAY);
  await askRelay(to, `/articles/${a.id}`, { method: 'PUT', body: JSON.stringify(article) }, fetchImpl, OLD_RELAY);
  const saved: HelpArticle = { ...a, ...article, publishedAt: now, updatedAt: now };
  await db.transaction('rw', db.helpArticles, db.helpSite, async () => { await db.helpArticles.put(saved); if (!(await db.helpSite.get('site'))) await db.helpSite.put({ ...site, ...s.site, updatedAt: now }); });
  return saved;
}

/** Saves the page's details, and updates it if anything's live. */
export async function saveSite(site: HelpSite, fetchImpl: typeof fetch = fetch, now = new Date().toISOString()): Promise<HelpSite> {
  const { site: clean, problems } = cleanSite(site);
  if (problems.length) throw new Error(problems.join(' '));
  if (await db.helpArticles.filter((a) => !!a.publishedAt).count()) await askRelay(relay(), '/articles/site', { method: 'PUT', body: JSON.stringify(clean) }, fetchImpl, OLD_RELAY);
  const saved: HelpSite = { ...clean, id: 'site', updatedAt: now };
  await db.helpSite.put(saved);
  return saved;
}

export async function takeDownArticle(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await askRelay(relay(), `/articles/${id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY);
  await db.helpArticles.update(id, { publishedAt: undefined, updatedAt: new Date().toISOString() });
}

export async function loadCounts(fetchImpl: typeof fetch = fetch): Promise<Map<string, Counts>> {
  const told = await askRelay(relay(), '/articles', { method: 'GET' }, fetchImpl, OLD_RELAY);
  const n = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 0);
  return new Map((Array.isArray(told?.articles) ? told.articles : []).filter((a: any) => FORM_ID.test(String(a?.id))).map((a: any): [string, Counts] => [a.id, { seen: n(a.seen), yes: n(a.yes), no: n(a.no) }]));
}
