// packages/storage/src/edgeWorkerRelay.ts
//
// Webhook relay: a small Cloudflare Worker each business runs on its own
// Cloudflare account (free tier), so services such as Stripe or a phone
// provider have somewhere to send events while Biscuit itself has no server
// database. The worker (workers/webhook-relay) uses this module to:
//
// 1. Accept an event only if it carries a valid HMAC-SHA256 signature over
//    "<timestamp>.<raw body>" made with the shared signing secret, sent as
//    `Biscuit-Signature: t=<unix seconds>,v1=<hex>`. Stripe signs webhooks the
//    same way (`Stripe-Signature`), so Stripe can post straight to the relay.
// 2. Refuse old timestamps (5 minutes) and signatures it has already seen.
// 3. Encrypt the event with AES-GCM before storing it, so the stored queue is
//    unreadable without the storage key.
// 4. Hand events only to a caller with the pull token. Biscuit, in the
//    browser, pulls, decrypts and acknowledges them; acknowledged events are
//    deleted, and anything unclaimed expires after 7 days.
//
// Everything here uses Web Crypto, so the same code runs in the worker, the
// browser and the tests.

export const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;
export const MAX_BODY_BYTES = 64 * 1024;
export const EVENT_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Unsubscribe links without a current signature accepted in a week. */
export const MAX_WAITING_UNSUBSCRIBES = 100;

const enc = new TextEncoder();
const dec = new TextDecoder();

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const toB64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Constant-time comparison of two strings. */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/** `t=1700000000,v1=abc,v1=def` → timestamp and every v1 signature. */
export function parseSignatureHeader(header: string | null): { timestamp: number; signatures: string[] } | null {
  if (!header) return null;
  let timestamp = NaN;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (k === 't') timestamp = Number(v);
    if (k === 'v1' && /^[0-9a-f]{64}$/i.test(v || '')) signatures.push(v.toLowerCase());
  }
  return Number.isInteger(timestamp) && signatures.length ? { timestamp, signatures } : null;
}

/** Makes the header a sender attaches. Used by Biscuit's own senders and the tests. */
export async function signPayload(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)): Promise<string> {
  return `t=${timestamp},v1=${await hmacHex(secret, `${timestamp}.${body}`)}`;
}

export type VerifyResult = { ok: true; timestamp: number; signature: string } | { ok: false; reason: 'missing' | 'malformed' | 'expired' | 'mismatch' };

export async function verifySignature(secret: string, body: string, header: string | null, nowSeconds = Math.floor(Date.now() / 1000)): Promise<VerifyResult> {
  if (!header) return { ok: false, reason: 'missing' };
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { ok: false, reason: 'malformed' };
  if (Math.abs(nowSeconds - parsed.timestamp) > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: 'expired' };
  const expected = await hmacHex(secret, `${parsed.timestamp}.${body}`);
  const match = parsed.signatures.find((s) => timingSafeEqualStr(s, expected));
  return match ? { ok: true, timestamp: parsed.timestamp, signature: match } : { ok: false, reason: 'mismatch' };
}

/** The storage key is 32 random bytes, base64. Generate one with `newStorageKey()`. */
async function aesKey(keyB64: string, usage: KeyUsage[]): Promise<CryptoKey> {
  const raw = fromB64(keyB64);
  if (raw.length !== 32) throw new Error('The relay storage key must be 32 bytes, base64 encoded.');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usage);
}

export function newStorageKey(): string {
  return toB64(crypto.getRandomValues(new Uint8Array(32)));
}

export interface RelayEvent {
  id: string;
  source: string;
  receivedAt: string;
  body: string;
  /** The sender's Content-Type, so form-encoded webhooks can be read. */
  contentType?: string;
}

export interface SealedEvent {
  id: string;
  iv: string;
  data: string;
}

/** Encrypts an event; its ID is bound in as additional data so envelopes can't be swapped. */
export async function sealEvent(keyB64: string, event: RelayEvent): Promise<SealedEvent> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(keyB64, ['encrypt']);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(event.id) }, key, enc.encode(JSON.stringify(event)));
  return { id: event.id, iv: toB64(iv), data: toB64(new Uint8Array(data)) };
}

export async function openEvent(keyB64: string, sealed: SealedEvent): Promise<RelayEvent> {
  const key = await aesKey(keyB64, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv), additionalData: enc.encode(sealed.id) }, key, fromB64(sealed.data));
  const event = JSON.parse(dec.decode(plain)) as RelayEvent;
  if (event.id !== sealed.id) throw new Error('Relay event ID does not match its envelope.');
  return event;
}

/** What the relay needs from its storage (relayStore.ts), so tests can supply a fake. */
export interface RelayKV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export interface RelayEnv {
  RELAY_KV: RelayKV;
  /** Shared with whoever sends events (for Stripe: the endpoint's signing secret, whsec_...). */
  SIGNING_SECRET: string;
  /** Biscuit sends this as a bearer token to pull and acknowledge events. */
  PULL_TOKEN: string;
  /** 32 random bytes, base64. Biscuit needs the same key to read events. */
  STORAGE_KEY: string;
  /**
   * Optional. For phone systems and other senders that cannot sign requests:
   * they post to /in/<source>/<INBOUND_TOKEN> instead. Use a long random value
   * (32+ characters) and treat the full URL as a secret.
   */
  INBOUND_TOKEN?: string;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const page = (inner: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Unsubscribe</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1f2937;line-height:1.5}button{font:inherit;padding:.6rem 1.2rem;border-radius:.5rem;border:0;background:#1f2937;color:#fff;cursor:pointer}</style></head><body>${inner.startsWith('<') ? inner : `<p>${inner}</p>`}</body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'", 'Referrer-Policy': 'no-referrer' } }
  );

/**
 * Biscuit runs in a browser on another address, which refuses to read these
 * answers without this. Any site may ask, because asking gets nothing: the pull
 * token is what opens the queue, and no cookies are involved.
 */
export const CORS = { 'Access-Control-Allow-Origin': '*' };

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS } });

/**
 * Events are stored under ev:<id>. The ID starts with the time and a counter,
 * so a prefix list returns them oldest first even within one millisecond.
 */
let lastMs = 0;
let seq = 0;
export function newEventId(nowMs: number): string {
  nowMs = Math.max(nowMs, lastMs); // never step backwards if the clock does
  if (nowMs === lastMs) seq++;
  else { lastMs = nowMs; seq = 0; }
  return `${nowMs.toString(36).padStart(9, '0')}${seq.toString(36).padStart(4, '0')}-${crypto.randomUUID()}`;
}

/**
 * Lets the relay recognise links this business sent before it writes anything.
 * Made with the storage key, which Biscuit and the relay both already have.
 */
export const unsubscribeSeal = (storageKey: string, campaign: string, email: string, tag: string) => hmacHex(storageKey, `unsubscribe|${campaign}|${email}|${tag}`);

/** Whether the request carries the token only this business's Biscuit has. */
export function hasPullToken(request: Request, env: Pick<RelayEnv, 'PULL_TOKEN'>): boolean {
  const auth = request.headers.get('authorization') || '';
  return auth.startsWith('Bearer ') && timingSafeEqualStr(auth.slice(7), env.PULL_TOKEN);
}

/** The worker's request handler. */
export async function handleRelayRequest(request: Request, env: RelayEnv, nowSeconds = Math.floor(Date.now() / 1000)): Promise<Response> {
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const url = new URL(request.url);

  // The browser's question before it sends the pull token. It never carries the token itself.
  if (request.method === 'OPTIONS' && /^\/events(\/|$)/.test(url.pathname)) {
    return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, DELETE', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Max-Age': '86400' } });
  }

  // Inbound: POST /in/<source>
  const inbound = url.pathname.match(/^\/in\/([a-z0-9-]{1,32})(?:\/([A-Za-z0-9_-]{32,128}))?$/);
  if (inbound) {
    if (request.method !== 'POST') return json({ error: 'POST required.' }, 405);
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_BODY_BYTES) return json({ error: 'Too large.' }, 413);
    const raw = await request.arrayBuffer();
    if (raw.byteLength > MAX_BODY_BYTES) return json({ error: 'Too large.' }, 413);
    const body = dec.decode(raw);

    const urlToken = inbound[2];
    if (urlToken) {
      // Secret-link mode, for senders that cannot sign. Off unless INBOUND_TOKEN is set.
      if (!env.INBOUND_TOKEN || env.INBOUND_TOKEN.length < 32 || !timingSafeEqualStr(urlToken, env.INBOUND_TOKEN)) {
        return json({ error: 'Invalid signature.' }, 401);
      }
    } else {
      const header = request.headers.get('biscuit-signature') || request.headers.get('stripe-signature');
      const check = await verifySignature(env.SIGNING_SECRET, body, header, nowSeconds);
      // The same answer for every failure, so senders can't probe which check failed.
      if (!check.ok) return json({ error: 'Invalid signature.' }, 401);

      const seenKey = `seen:${check.signature}`;
      if (await env.RELAY_KV.get(seenKey)) return json({ error: 'Already received.' }, 409);
      await env.RELAY_KV.put(seenKey, '1', { expirationTtl: SIGNATURE_TOLERANCE_SECONDS * 2 + 60 });
    }

    const contentType = (request.headers.get('content-type') || '').slice(0, 100);
    const event: RelayEvent = { id: newEventId(Math.max(Date.now(), nowSeconds * 1000)), source: inbound[1], receivedAt: new Date(nowSeconds * 1000).toISOString(), body, contentType };
    await env.RELAY_KV.put(`ev:${event.id}`, JSON.stringify(await sealEvent(env.STORAGE_KEY, event)), { expirationTtl: EVENT_TTL_SECONDS });
    return json({ received: true }, 202);
  }

  // Unsubscribe links in campaign emails: /u?c=<campaign>&e=<email>&t=<tag>.
  // Opening the link only shows a confirm button, because email security
  // scanners open links by themselves; the POST (the button, or a mail app's
  // one-click unsubscribe) records it. Biscuit checks the tag when it collects
  // the event, so forged requests are dropped there.
  if (url.pathname === '/u') {
    const c = url.searchParams.get('c') || '';
    const e = (url.searchParams.get('e') || '').toLowerCase();
    const t = url.searchParams.get('t') || '';
    const valid = /^[0-9a-f-]{36}$/.test(c) && /^[0-9a-f]{32}$/.test(t) && e.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(e);
    if (!valid) return page('This unsubscribe link is not complete. Reply to the email asking to unsubscribe instead.', 400);
    if (request.method === 'GET') {
      return page(`<form method="post"><p>Stop marketing emails to <b>${escapeHtml(e)}</b>?</p><button type="submit">Unsubscribe</button></form>`);
    }
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    const seenKey = `unsub:${c}:${t}`;
    if (!(await env.RELAY_KV.get(seenKey))) {
      // Anyone can post here, and each new link costs storage writes, which run out on the free
      // plan and would stop calls and payments arriving. So: links signed by this business are
      // always taken; others (sent before links were signed, or before the storage key was
      // changed) only up to a limit.
      const s = url.searchParams.get('s');
      if (!s || !timingSafeEqualStr(s, await unsubscribeSeal(env.STORAGE_KEY, c, e, t))) {
        const n = Number(await env.RELAY_KV.get('unsub-unsigned')) || 0;
        if (n >= MAX_WAITING_UNSUBSCRIBES) return page('This link could not be used. Reply to the email asking to unsubscribe instead.', 503);
        await env.RELAY_KV.put('unsub-unsigned', String(n + 1), { expirationTtl: EVENT_TTL_SECONDS });
      }
      await env.RELAY_KV.put(seenKey, '1', { expirationTtl: EVENT_TTL_SECONDS });
      const body = new URLSearchParams({ c, e, t }).toString();
      const event: RelayEvent = { id: newEventId(Math.max(Date.now(), nowSeconds * 1000)), source: 'unsubscribe', receivedAt: new Date(nowSeconds * 1000).toISOString(), body, contentType: 'application/x-www-form-urlencoded' };
      await env.RELAY_KV.put(`ev:${event.id}`, JSON.stringify(await sealEvent(env.STORAGE_KEY, event)), { expirationTtl: EVENT_TTL_SECONDS });
    }
    return page('You have been unsubscribed. You will not get marketing emails from this business again.');
  }

  // Biscuit: GET /events, DELETE /events/<id>
  if (url.pathname === '/events' || url.pathname.startsWith('/events/')) {
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);

    if (url.pathname === '/events' && request.method === 'GET') {
      const listed = await env.RELAY_KV.list({ prefix: 'ev:', limit: 50, cursor: url.searchParams.get('cursor') || undefined });
      const events: SealedEvent[] = [];
      for (const k of listed.keys) {
        const v = await env.RELAY_KV.get(k.name);
        if (v) events.push(JSON.parse(v));
      }
      return json({ events, cursor: listed.list_complete ? null : listed.cursor || null });
    }
    const ack = url.pathname.match(/^\/events\/([0-9a-z]{13}-[0-9a-f-]{36})$/);
    if (ack && request.method === 'DELETE') {
      await env.RELAY_KV.delete(`ev:${ack[1]}`);
      return json({ deleted: true });
    }
    return json({ error: 'Not found.' }, 404);
  }

  return json({ error: 'Not found.' }, 404);
}

export interface RelaySettings {
  url: string;
  pullToken: string;
  storageKey: string;
}

/**
 * Browser side: fetch waiting events, decrypt them, hand each to `onEvent`,
 * and acknowledge it (which deletes it from the relay) only after `onEvent`
 * has finished without throwing.
 */
export async function pullRelayEvents(settings: RelaySettings, onEvent: (e: RelayEvent) => Promise<void | 'leave'> | void | 'leave', fetchImpl: typeof fetch = fetch, queue: 'events' | 'submissions' | 'botposts' = 'events'): Promise<number> {
  const base = settings.url.replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) throw new Error('The relay URL must start with https://');
  const headers = { Authorization: `Bearer ${settings.pullToken}` };
  let handled = 0;
  // Handled events are deleted, so each round asks for the oldest batch again
  // rather than following a cursor (which deletions would make skip events).
  for (let round = 0; round < 200; round++) {
    const res = await fetchImpl(`${base}/${queue}`, { headers });
    if (!res.ok) throw new Error(res.status === 401 ? 'The relay refused the pull token.' : `The relay returned ${res.status}.`);
    const page = (await res.json()) as { events: SealedEvent[] };
    if (!page.events.length) break;
    for (const sealed of page.events) {
      const event = await openEvent(settings.storageKey, sealed);
      // Meant for another computer: it's offered again once its lease runs out (formRelay.ts).
      if ((await onEvent(event)) === 'leave') continue;
      const ack = await fetchImpl(`${base}/${queue}/${encodeURIComponent(sealed.id)}`, { method: 'DELETE', headers });
      if (!ack.ok) throw new Error(`The relay did not accept the acknowledgement (${ack.status}).`);
      handled++;
    }
  }
  return handled;
}
