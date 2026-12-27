// packages/storage/src/outRelay.ts
//
// The relay's side of webhooks (webhooks.ts): passes one signed message on to
// the address the business chose, and says how it went. Nothing is stored.
//
//   POST /out   { url, event, id, signature, body }, with PULL_TOKEN
//
// Biscuit's own pages can't send to other sites, on purpose, so a script that
// got into a page couldn't either. The relay belongs to the business.

import { CORS, hasPullToken, json, RelayEnv } from './edgeWorkerRelay';

export const EVENT_NAME = /^[a-z]{2,20}\.[a-z]{2,20}$/;
const MAX_OUT = 64 * 1024;
const WAIT_MS = 10_000;

/** Why messages can't go to an address, or null. Checked in Biscuit and again by the relay. */
export function addressProblem(typed: string, relayHost = ''): string | null {
  let u: URL;
  try { u = new URL(String(typed).trim()); } catch { return 'That isn’t a web address.'; }
  if (u.protocol !== 'https:') return 'The address must start with https://, so nobody can read messages on the way.';
  if (u.username || u.password) return 'Leave out the username and password.';
  if (u.port) return 'The address can’t have a port number.';
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[') || /\.(local|localhost|internal|lan|home|arpa)$/.test(host)) return 'Use a public web address, not one on your own network.';
  if (relayHost && host === relayHost.toLowerCase()) return 'That’s your relay’s own address. Use the one the other app gave you.';
  if (u.href.length > 2000) return 'That address is too long.';
  return null;
}

/** Answers /out, or null if the request is for something else. */
export async function handleOutRequest(request: Request, env: Pick<RelayEnv, 'PULL_TOKEN'>, send: typeof fetch = (u, o) => fetch(u, o)): Promise<Response | null> {
  const here = new URL(request.url);
  if (here.pathname !== '/out') return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (!env.PULL_TOKEN) return json({ error: 'Relay is not configured.' }, 503);
  if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
  if (request.method !== 'POST') return json({ error: 'POST required.' }, 405);
  if (Number(request.headers.get('content-length') || 0) > MAX_OUT) return json({ error: 'Too large.' }, 413);
  const text = await request.text();
  if (text.length > MAX_OUT) return json({ error: 'Too large.' }, 413);
  let m: any;
  try { m = JSON.parse(text); } catch { m = null; }
  if (typeof m?.url !== 'string' || typeof m.body !== 'string' || !EVENT_NAME.test(m.event) || !/^[0-9a-f-]{36}$/.test(m.id) || !/^t=\d{1,12},v1=[0-9a-f]{64}$/.test(m.signature)) return json({ error: 'Not a message.' }, 400);
  const problem = addressProblem(m.url, here.hostname);
  if (problem) return json({ error: problem }, 400);
  try {
    const res = await send(m.url, {
      method: 'POST', body: m.body,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Biscuit-Webhook/1', 'Biscuit-Event': m.event, 'Biscuit-Delivery': m.id, 'Biscuit-Signature': m.signature },
      // A redirect could send it somewhere the business never chose.
      redirect: 'manual', signal: AbortSignal.timeout(WAIT_MS),
    });
    // Their answer isn't passed back: only how it went.
    await res.body?.cancel().catch(() => {});
    return json({ status: res.status });
  } catch (e) {
    return json({ status: 0, reason: (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'unreachable' });
  }
}
