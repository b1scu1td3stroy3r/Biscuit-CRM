// packages/storage/src/helpRelay.ts
//
// The relay's side of help articles (helpArticles.ts). No scripts or cookies.
//
//   GET /help, /help?q=words      every article, or the ones that match
//   GET, POST /help/<id>          an article, and "Did this help?"
//   PUT /articles/site            Biscuit says whose help it is
//   PUT, DELETE /articles/<id>    Biscuit publishes or takes down an article
//   GET /articles                 how often each has been read, and whether it helped
//
// What people search for isn't kept: they type all sorts into a search box.

import { CORS, hasPullToken, hmacHex, json } from './edgeWorkerRelay';
import { addressKey, DAY, FormEnv, html } from './formRelay';
import { cleanArticle, cleanSite, Counts, Listed, MAX_ARTICLES, PublicSite, renderArticle, renderFound, renderHome } from './helpArticles';
import { isOpening, MOST_A_DAY } from './visits';
import { FORM_ID, line, renderMessage } from './webForms';

const MAX_PUT = 64 * 1024;
interface Kept extends Counts { day: string; today: number }
const NONE: Kept = { seen: 0, yes: 0, no: 0, day: '', today: 0 };

/** Answers anything to do with help articles, or null if the request is for something else. */
export async function handleHelpRequest(request: Request, env: FormEnv, now = Date.now()): Promise<Response | null> {
  const url = new URL(request.url), [, area, id = '', extra] = url.pathname.split('/');
  if (area !== 'help' && area !== 'articles') return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const kv = env.RELAY_KV, get = request.method === 'GET' || request.method === 'HEAD';
  const counts = async (a: string): Promise<Kept> => { try { return { ...NONE, ...JSON.parse((await kv.get(`hc:${a}`)) || '{}') }; } catch { return NONE; } };
  const every = async (): Promise<Listed[]> => {
    const { keys } = await kv.list({ prefix: 'ha:', limit: MAX_ARTICLES });
    const all = await Promise.all(keys.map(async ({ name }) => { const v = await kv.get(name); return v ? { ...JSON.parse(v), id: name.slice(3) } as Listed : null; }));
    return all.filter((a): a is Listed => !!a);
  };

  if (area === 'articles') {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (extra !== undefined) return json({ error: 'Not found.' }, 404);
    if (!id && request.method === 'GET') return json({ articles: await Promise.all((await every()).map(async (a) => { const { seen, yes, no } = await counts(a.id); return { id: a.id, seen, yes, no }; })) });
    if (id !== 'site' && !FORM_ID.test(id)) return json({ error: 'Not found.' }, 404);
    if (request.method === 'DELETE' && id !== 'site') { await kv.delete(`ha:${id}`); await kv.delete(`hc:${id}`); return json({ deleted: true }); }
    if (request.method !== 'PUT') return json({ error: 'Method not allowed.' }, 405);
    const text = await request.text();
    if (text.length > MAX_PUT) return json({ error: 'Too large.' }, 413);
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return json({ error: 'Not an article.' }, 400); }
    if (id === 'site') {
      const { site, problems } = cleanSite(raw);
      if (problems.length) return json({ error: problems.join(' ') }, 400);
      await kv.put('hs:site', JSON.stringify(site));
      return json({ published: true });
    }
    const { article, problems } = cleanArticle(raw);
    if (problems.length) return json({ error: problems.join(' ') }, 400);
    if (!(await kv.get(`ha:${id}`)) && (await kv.list({ prefix: 'ha:', limit: MAX_ARTICLES })).keys.length >= MAX_ARTICLES) return json({ error: `A relay can hold ${MAX_ARTICLES} articles. Take one down first.` }, 409);
    await kv.put(`ha:${id}`, JSON.stringify(article));
    return json({ published: true });
  }

  const missing = (more = '') => html(renderMessage('This page isn’t here', 'It may have been moved or taken down.', undefined, false, more), 404, false);
  const saved = await kv.get('hs:site');
  if (!saved || extra !== undefined) return missing();
  const site = JSON.parse(saved) as PublicSite;
  // A link to a form that's been taken down would be a dead end.
  if (site.form && !(await kv.get(`form:${site.form}`))) site.form = '';

  if (!id) {
    if (!get) return json({ error: 'Method not allowed.' }, 405);
    const q = line(url.searchParams.get('q'), 120);
    return html(q ? renderFound(site, await every(), q) : renderHome(site, await every()), 200, false);
  }
  const text = FORM_ID.test(id) ? await kv.get(`ha:${id}`) : null;
  if (!text) return missing('<p><a href="/help">See all our help</a></p>');
  const a: Listed = { ...JSON.parse(text), id };
  if (get) {
    if (isOpening(request)) {
      const day = new Date(now).toISOString().slice(0, 10), c = await counts(id), today = c.day === day ? c.today : 0;
      if (today < MOST_A_DAY) await kv.put(`hc:${id}`, JSON.stringify({ ...c, seen: c.seen + 1, day, today: today + 1 }));
    }
    return html(renderArticle(site, a), 200, false);
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const body = await request.arrayBuffer();
  const said = body.byteLength < 1000 ? new URLSearchParams(new TextDecoder().decode(body)).get('help') : null;
  if (said !== 'yes' && said !== 'no') return html(renderArticle(site, a), 400, false);
  // One answer a day from each address, so nobody can press it all afternoon. The address itself isn't kept.
  const who = (await hmacHex(env.STORAGE_KEY, `helped|${id}|${await addressKey(request, env.STORAGE_KEY)}`)).slice(0, 32);
  if ((await kv.bump(`hv:${who}`, DAY)) === 1) { const c = await counts(id); await kv.put(`hc:${id}`, JSON.stringify({ ...c, [said]: c[said] + 1 })); }
  return html(renderArticle(site, a, { said }), 200, false);
}
