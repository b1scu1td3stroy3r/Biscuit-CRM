// packages/storage/src/subscriptionRelay.ts
//
// The relay's side of subscriptions sold to people (subscriptions.ts). No scripts.
//
//   GET, POST /m/<id>/<ref>       a customer's own page: subscribe, then manage or end it
//   PUT, DELETE /subscriptions/<id>   Biscuit offers one, or takes back an offer
//   GET /subscriptions            Biscuit asks what's happened
//
// Subscribing and ending are kept here for good, not queued like an enquiry:
// somebody's cancellation can't be allowed to run out before Biscuit is next open.

import { CORS, hasPullToken, json } from './edgeWorkerRelay';
import { FormEnv, html } from './formRelay';
import { cleanSub, cleanTold, PublicSub, refOpens, renderEnded, renderJoin, renderManage, SubState, ukDay } from './subscriptions';
import { FORM_ID, renderMessage } from './webForms';

export const MAX_SUBS = 1000;
const MAX_POST = 16 * 1024;

export async function handleSubscriptionRequest(request: Request, env: FormEnv, now = Date.now()): Promise<Response | null> {
  const [, area, id = '', ref = '', extra] = new URL(request.url).pathname.split('/');
  if (area !== 'm' && area !== 'subscriptions') return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const kv = env.RELAY_KV, at = new Date(now).toISOString();
  const read = async <T>(key: string): Promise<T | undefined> => { const v = await kv.get(key); return v ? JSON.parse(v) : undefined; };
  const state = async (x: string): Promise<SubState> => ({ id: x, joined: await read(`subj:${x}`), ended: await read(`sube:${x}`), told: (await read<SubState['told']>(`subt:${x}`)) ?? null });

  if (area === 'subscriptions') {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (ref) return json({ error: 'Not found.' }, 404);
    if (!id && request.method === 'GET') {
      const out: SubState[] = [];
      let cursor: string | undefined;
      do {
        const page = await kv.list({ prefix: 'subj:', limit: 500, cursor });
        for (const { name } of page.keys) out.push(await state(name.slice(5)));
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return json({ subscriptions: out });
    }
    if (!FORM_ID.test(id)) return json({ error: 'Not found.' }, 404);
    // Once they've subscribed, what they agreed to and what they've done stay as they are.
    const joined = !!(await kv.get(`subj:${id}`));
    if (request.method === 'DELETE') {
      if (joined) return json({ error: 'They’ve subscribed, so it can’t be taken back. End it instead.' }, 409);
      await kv.delete(`sub:${id}`);
      return json({ deleted: true });
    }
    if (request.method !== 'PUT') return json({ error: 'Method not allowed.' }, 405);
    const text = await request.text();
    if (text.length > MAX_POST) return json({ error: 'Too large.' }, 413);
    let raw: any;
    try { raw = JSON.parse(text); } catch { return json({ error: 'Not a subscription.' }, 400); }
    // Ended by the business, or by a call or email it was told about.
    if (raw?.ended === true) {
      const s = await state(id);
      if (s.joined && !s.ended) {
        // It counts from the day they said so, not the day it was written down.
        const said = typeof raw.at === 'string' ? Date.parse(raw.at) : NaN;
        const ok = said <= now && ukDay(said) >= ukDay(s.joined.at);
        await kv.put(`sube:${id}`, JSON.stringify({ at: ok ? new Date(said).toISOString() : at, how: raw.how === 'us' ? 'us' : 'told' }));
      }
      return json({ ended: joined });
    }
    // Which emails have gone, and when: their time to change their mind depends on it.
    if (joined && raw?.told && typeof raw.told === 'object') { await kv.put(`subt:${id}`, JSON.stringify(cleanTold(raw.told))); return json({ noted: true }); }
    if (joined) return json({ error: 'They’ve already subscribed to this.' }, 409);
    const { sub, problems } = cleanSub(raw);
    if (problems.length) return json({ error: problems.join(' ') }, 400);
    if (!(await kv.get(`sub:${id}`)) && (await kv.list({ prefix: 'sub:', limit: MAX_SUBS })).keys.length >= MAX_SUBS) return json({ error: `A relay can hold ${MAX_SUBS} subscriptions.` }, 409);
    await kv.put(`sub:${id}`, JSON.stringify(sub));
    return json({ offered: true });
  }

  const say = (title: string, words: string, status: number) => html(renderMessage(title, words), status, false);
  const sub = extra === undefined && (await refOpens(env.STORAGE_KEY, id, ref)) ? await read<PublicSub>(`sub:${id}`) : undefined;
  if (!sub) return say('This link doesn’t work', 'Check you have all of it, or get in touch with whoever sent it. If you want to end a subscription, any clear message to them is enough.', 404);
  const s = await state(id), today = ukDay(now), show = (body: string, status = 200) => html(body, status, false);
  const page = (x: SubState) => (x.ended ? renderEnded(sub, ukDay(x.joined!.at), ukDay(x.ended.at), x.ended.how === 'us', x.told ?? {}) : x.joined ? renderManage(sub, ukDay(x.joined.at), today, x.told ?? {}) : renderJoin(sub));
  if (request.method === 'GET' || request.method === 'HEAD') return show(page(s));
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (Number(request.headers.get('content-length') || 0) > MAX_POST) return say('That was too long', 'Please go back and try again.', 413);
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_POST) return say('That was too long', 'Please go back and try again.', 413);
  const sent = new URLSearchParams(new TextDecoder().decode(body)), act = sent.get('do');
  // Pressing twice, or going back and pressing again, changes nothing.
  if (act === 'join' && !s.joined) { s.joined = { at, early: sent.get('early') === 'yes' }; await kv.put(`subj:${id}`, JSON.stringify(s.joined)); }
  else if (act === 'end' && s.joined && !s.ended) { s.ended = { at }; await kv.put(`sube:${id}`, JSON.stringify(s.ended)); }
  return show(page(s));
}
