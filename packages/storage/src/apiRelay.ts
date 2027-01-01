// packages/storage/src/apiRelay.ts
//
// The relay's side of the API (docs/api.md). Another program asks here, with a
// key of its own; Biscuit collects the question, answers it (apiDesk.ts), and
// the answer goes back. No records are kept on the relay: only questions and
// answers on their way, encrypted.
//
//   ANY    /api/v1/<what>[/<id>[/notes]]   another program, with its key
//   GET    /api/v1/requests/<id>           the answer, if Biscuit wasn't quick enough
//   PUT, DELETE /apikeys/<id>              Biscuit adds or removes a key, with the pull token
//   GET    /apirequests?keys=<ids>         Biscuit collects questions
//   PUT    /apirequests/<id>               Biscuit answers one

import { CORS, hasPullToken, json, newEventId, openEvent, RelayEnv, SealedEvent, sealEvent, timingSafeEqualStr } from './edgeWorkerRelay';
import type { FormEnv } from './formRelay';

export const API_SCOPES = ['customers:read', 'customers:write', 'quotes:read', 'invoices:read', 'stock:read', 'tasks:write'] as const;
export type ApiScope = (typeof API_SCOPES)[number];
export const KEY_ID = /^[a-z0-9]{12}$/, REQUEST_ID = /^[0-9a-z]{13}-[0-9a-f-]{36}$/;
const TOKEN = /^bk_([a-z0-9]{12})_([0-9a-f]{64})$/;
export const API_PER_MINUTE = 60, API_PER_DAY = 5000;
const MAX_ASK = 16 * 1024, MAX_ANSWER = 400 * 1024, MAX_WAITING = 50, WAIT_MS = 20_000, LOOK_MS = 400;
/** A question waits a day for Biscuit to be opened. An answer waits an hour to be read. */
const ASK_SECONDS = 86_400, ANSWER_SECONDS = 3600;

/** What each address needs, and nothing else gets in. */
export function apiRoute(method: string, path: string): ApiScope | null {
  const m = /^(customers|quotes|invoices|stock|tasks)(?:\/([\w.-]{1,80}))?(\/notes)?$/.exec(path);
  if (!m) return null;
  const [, what, id, notes] = m;
  if (notes) return what === 'customers' && id && method === 'POST' ? 'customers:write' : null;
  if (method === 'GET') return what === 'tasks' ? null : (`${what}:read` as ApiScope);
  if (what === 'customers') return (method === 'POST' && !id) || (method === 'PATCH' && id) ? 'customers:write' : null;
  return what === 'tasks' && method === 'POST' && !id ? 'tasks:write' : null;
}
export const sha256Hex = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');

export interface ApiAsk { id: string; key: string; method: string; path: string; query: Record<string, string>; body?: unknown; once?: string }
export interface ApiAnswer { status: number; body: unknown }
interface SavedKey { hash: string; scopes: ApiScope[] }

const wrong = (status: number, code: string, message: string) => json({ error: { code, message } }, status);
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Answers it, or null if it's about something else. */
export async function handleApiRequest(request: Request, env: FormEnv | (Pick<RelayEnv, 'PULL_TOKEN' | 'STORAGE_KEY' | 'SIGNING_SECRET'> & { RELAY_KV: FormEnv['RELAY_KV'] }), now: () => number = Date.now, wait = pause): Promise<Response | null> {
  const url = new URL(request.url), [, area, ...rest] = url.pathname.split('/'), kv = env.RELAY_KV;
  if (!['api', 'apikeys', 'apirequests'].includes(area)) return null;
  if (!env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);

  if (area !== 'api') {
    const [id = '', extra] = rest;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (extra !== undefined) return json({ error: 'Not found.' }, 404);
    if (area === 'apikeys') {
      if (!KEY_ID.test(id)) return json({ error: 'Not found.' }, 404);
      if (request.method === 'DELETE') {
        await kv.delete(`ak:${id}`);
        // What it asked goes too, or it could fill the queue for everyone else until tomorrow.
        for (const { name } of (await kv.list({ prefix: 'aq:', limit: 200 })).keys) if (JSON.parse((await kv.get(name)) || 'null')?.key === id) await kv.delete(name);
        return json({ deleted: true });
      }
      if (request.method !== 'PUT') return json({ error: 'PUT or DELETE required.' }, 405);
      const k: any = await request.json().catch(() => null);
      if (!/^[0-9a-f]{64}$/.test(k?.hash) || !Array.isArray(k.scopes) || !k.scopes.every((s: any) => API_SCOPES.includes(s))) return json({ error: 'Not a key.' }, 400);
      await kv.put(`ak:${id}`, JSON.stringify({ hash: k.hash, scopes: k.scopes }));
      return json({ saved: true });
    }
    if (!id && request.method === 'GET') {
      const mine = new Set((url.searchParams.get('keys') || '').split(',')), events: SealedEvent[] = [];
      for (const { name } of (await kv.list({ prefix: 'aq:', limit: 200 })).keys) { const v = JSON.parse((await kv.get(name)) || 'null'); if (v && mine.has(v.key) && events.length < 20) events.push(v.sealed); }
      return json({ events });
    }
    if (request.method === 'PUT' && REQUEST_ID.test(id)) {
      const raw = await request.text(), a = raw.length > MAX_ANSWER ? null : JSON.parse(raw || 'null'), q = JSON.parse((await kv.get(`aq:${id}`)) || 'null');
      if (!a || !Number.isInteger(a.status) || a.status < 200 || a.status > 599) return json({ error: 'Not an answer.' }, 400);
      if (q) { await kv.put(`ar:${id}`, JSON.stringify({ key: q.key, sealed: await sealEvent(env.STORAGE_KEY, { id, source: 'api', receivedAt: new Date(now()).toISOString(), body: raw }) }), { expirationTtl: ANSWER_SECONDS }); await kv.delete(`aq:${id}`); }
      return json({ saved: !!q });
    }
    return json({ error: 'Not found.' }, 404);
  }

  // Another program, from here on. Browsers aren't let in: a key in a web page is a key anyone can read.
  if (request.method === 'OPTIONS') return new Response(null, { status: 403 });
  const token = TOKEN.exec((request.headers.get('authorization') || '').replace(/^Bearer /, '')), key = token && (JSON.parse((await kv.get(`ak:${token[1]}`)) || 'null') as SavedKey | null);
  // The same work whether or not there's such a key.
  if (!timingSafeEqualStr(await sha256Hex(token?.[2] ?? ''), key?.hash ?? '0'.repeat(64)) || !token || !key) return wrong(401, 'unauthorised', 'Send a key from Biscuit CRM as "Authorization: Bearer bk_…".');
  if (rest[0] !== 'v1') return wrong(404, 'not_found', 'Addresses start with /api/v1/.');
  if ((await kv.bump(`am:${token[1]}`, 60)) > API_PER_MINUTE || (await kv.bump(`ad:${token[1]}`, 86_400)) > API_PER_DAY) return wrong(429, 'too_many', `Up to ${API_PER_MINUTE} a minute and ${API_PER_DAY.toLocaleString('en-GB')} a day.`);
  const path = rest.slice(1).join('/');

  const reply = async (id: string): Promise<Response | null> => {
    const v = JSON.parse((await kv.get(`ar:${id}`)) || 'null');
    if (!v || v.key !== token[1]) return null;
    const a = JSON.parse((await openEvent(env.STORAGE_KEY, v.sealed)).body) as ApiAnswer;
    return json(a.body, a.status);
  };
  const later = (id: string) => { const r = json({ request_id: id, status: 'waiting', url: `${url.origin}/api/v1/requests/${id}`, message: 'Biscuit CRM isn’t open on the computer that answers. Ask at this address later.' }, 202); r.headers.set('Retry-After', '60'); return r; };
  const old = /^requests\/([\w-]+)$/.exec(path);
  if (old) {
    if (request.method !== 'GET') return wrong(405, 'wrong_method', 'GET this address.');
    if (!REQUEST_ID.test(old[1])) return wrong(404, 'not_found', 'There’s no such request.');
    const got = await reply(old[1]);
    if (got) return got;
    const q = JSON.parse((await kv.get(`aq:${old[1]}`)) || 'null');
    return q?.key === token[1] ? later(old[1]) : wrong(404, 'not_found', 'There’s no such request, or its answer has gone. Answers are kept for an hour.');
  }

  const scope = apiRoute(request.method, path);
  if (!scope) return wrong(404, 'not_found', 'There’s nothing at that address for that method. See docs/api.md.');
  if (!key.scopes.includes(scope)) return wrong(403, 'not_allowed', `This key isn’t allowed to do that. It needs ${scope}.`);
  let body: unknown;
  if (request.method !== 'GET') {
    const raw = Number(request.headers.get('content-length') || 0) > MAX_ASK ? null : await request.text();
    if (raw === null || raw.length > MAX_ASK) return wrong(413, 'too_large', 'The most is 16 KB.');
    try { body = JSON.parse(raw); } catch { body = null; }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return wrong(400, 'bad_json', 'Send a JSON object.');
  }
  const once = request.headers.get('idempotency-key') || undefined;
  if (once && !/^[\w-]{8,100}$/.test(once)) return wrong(400, 'bad_key', 'An Idempotency-Key is 8 to 100 letters, numbers, dashes or underscores.');
  if ((await kv.list({ prefix: 'aq:', limit: MAX_WAITING })).keys.length >= MAX_WAITING) return wrong(503, 'too_many_waiting', 'Too many requests are waiting for Biscuit CRM. Either it’s busy, or it isn’t open on the computer that answers. Try again in a minute.');
  const id = newEventId(now()), ask: ApiAsk = { id, key: token[1], method: request.method, path, query: Object.fromEntries([...url.searchParams].slice(0, 10).map(([k, v]) => [k.slice(0, 40), v.slice(0, 200)])), ...(body ? { body } : {}), ...(once ? { once } : {}) };
  await kv.put(`aq:${id}`, JSON.stringify({ key: token[1], sealed: await sealEvent(env.STORAGE_KEY, { id, source: 'api', receivedAt: new Date(now()).toISOString(), body: JSON.stringify(ask) }) }), { expirationTtl: ASK_SECONDS });
  for (let waited = 0; waited < WAIT_MS; waited += LOOK_MS) { await wait(LOOK_MS); const got = await reply(id); if (got) return got; }
  return later(id);
}
