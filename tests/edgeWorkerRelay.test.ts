import { describe, expect, it } from 'vitest';
import {
  handleRelayRequest,
  MAX_BODY_BYTES,
  newStorageKey,
  openEvent,
  parseSignatureHeader,
  pullRelayEvents,
  RelayEnv,
  RelayKV,
  sealEvent,
  signPayload,
  verifySignature,
} from '../packages/storage/src/edgeWorkerRelay';

const NOW = 1_798_000_000;
const SECRET = 'whsec_test_secret';

function fakeKV(): RelayKV & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(k) { return store.get(k) ?? null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
    async list({ prefix, limit = 1000, cursor }) {
      const all = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = all.slice(start, start + limit);
      const done = start + limit >= all.length;
      return { keys: page.map((name) => ({ name })), list_complete: done, cursor: done ? undefined : String(start + limit) };
    },
  };
}

function env(): RelayEnv & { RELAY_KV: ReturnType<typeof fakeKV> } {
  return { RELAY_KV: fakeKV(), SIGNING_SECRET: SECRET, PULL_TOKEN: 'pull-token-123', STORAGE_KEY: newStorageKey() };
}

async function post(e: RelayEnv, body: string, header: string | null, headerName = 'Biscuit-Signature', path = '/in/stripe', now = NOW) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (header) headers[headerName] = header;
  return handleRelayRequest(new Request(`https://relay.test${path}`, { method: 'POST', headers, body }), e, now);
}

describe('signatures', () => {
  it('parses t= and every v1= signature, ignoring other schemes', () => {
    const sig = 'a'.repeat(64);
    expect(parseSignatureHeader(`t=${NOW},v1=${sig},v0=old,v1=${'b'.repeat(64)}`)).toEqual({ timestamp: NOW, signatures: [sig, 'b'.repeat(64)] });
    expect(parseSignatureHeader('t=abc,v1=xyz')).toBeNull();
    expect(parseSignatureHeader(null)).toBeNull();
  });

  it('accepts a fresh signature and rejects a tampered body, wrong secret or old timestamp', async () => {
    const body = '{"type":"payment_intent.succeeded"}';
    const header = await signPayload(SECRET, body, NOW);
    expect((await verifySignature(SECRET, body, header, NOW)).ok).toBe(true);
    expect(await verifySignature(SECRET, body + ' ', header, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verifySignature('other', body, header, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verifySignature(SECRET, body, header, NOW + 301)).toEqual({ ok: false, reason: 'expired' });
    expect(await verifySignature(SECRET, body, null, NOW)).toEqual({ ok: false, reason: 'missing' });
  });

  it('matches Stripe’s documented signing scheme', async () => {
    // Stripe: HMAC-SHA256 of "<t>.<payload>" with the endpoint secret, hex encoded, as v1.
    const { createHmac } = await import('crypto');
    const body = '{"id":"evt_1"}';
    const expected = createHmac('sha256', SECRET).update(`${NOW}.${body}`).digest('hex');
    expect(await signPayload(SECRET, body, NOW)).toBe(`t=${NOW},v1=${expected}`);
  });
});

describe('relay worker', () => {
  it('refuses unsigned, badly signed, stale and replayed events, and stores nothing for them', async () => {
    const e = env();
    const body = '{"hello":"world"}';
    expect((await post(e, body, null)).status).toBe(401);
    expect((await post(e, body, `t=${NOW},v1=${'0'.repeat(64)}`)).status).toBe(401);
    expect((await post(e, body, await signPayload(SECRET, body, NOW - 600))).status).toBe(401);
    expect([...e.RELAY_KV.store.keys()].filter((k) => k.startsWith('ev:'))).toHaveLength(0);

    const good = await signPayload(SECRET, body, NOW);
    expect((await post(e, body, good)).status).toBe(202);
    expect((await post(e, body, good)).status).toBe(409);
    expect([...e.RELAY_KV.store.keys()].filter((k) => k.startsWith('ev:'))).toHaveLength(1);
  });

  it('accepts Stripe’s header name and stores the event encrypted', async () => {
    const e = env();
    const body = '{"type":"invoice.paid","customer_email":"jo@example.com"}';
    const res = await post(e, body, await signPayload(SECRET, body, NOW), 'Stripe-Signature');
    expect(res.status).toBe(202);
    const [key] = [...e.RELAY_KV.store.keys()].filter((k) => k.startsWith('ev:'));
    const stored = e.RELAY_KV.store.get(key)!;
    expect(stored).not.toContain('jo@example.com');
    expect(stored).not.toContain('invoice.paid');
    const event = await openEvent(e.STORAGE_KEY, JSON.parse(stored));
    expect(event).toMatchObject({ source: 'stripe', body });
  });

  it('refuses oversized bodies, bad paths and wrong methods', async () => {
    const e = env();
    const big = 'x'.repeat(MAX_BODY_BYTES + 1);
    expect((await post(e, big, await signPayload(SECRET, big, NOW))).status).toBe(413);
    expect((await post(e, '{}', await signPayload(SECRET, '{}', NOW), 'Biscuit-Signature', '/in/../admin')).status).toBe(404);
    const get = await handleRelayRequest(new Request('https://relay.test/in/stripe'), e, NOW);
    expect(get.status).toBe(405);
  });

  it('accepts a secret link from senders that cannot sign, only when configured', async () => {
    const token = 'T'.repeat(40);
    const off = env();
    expect((await post(off, '{"from":"07700900123"}', null, 'x', `/in/phone/${token}`)).status).toBe(401);
    const on = { ...env(), INBOUND_TOKEN: token };
    expect((await post(on, '{"from":"07700900123"}', null, 'x', `/in/phone/${'U'.repeat(40)}`)).status).toBe(401);
    const res = await handleRelayRequest(new Request(`https://relay.test/in/phone/${token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'From=%2B447700900123' }), on, NOW);
    expect(res.status).toBe(202);
    const [key] = [...on.RELAY_KV.store.keys()].filter((k) => k.startsWith('ev:'));
    const event = await openEvent(on.STORAGE_KEY, JSON.parse(on.RELAY_KV.store.get(key)!));
    expect(event).toMatchObject({ source: 'phone', body: 'From=%2B447700900123', contentType: 'application/x-www-form-urlencoded' });
    const short = { ...env(), INBOUND_TOKEN: 'short' };
    expect((await post(short, '{}', null, 'x', '/in/phone/short')).status).toBe(404);
  });

  it('refuses to run without its secrets', async () => {
    const e = { ...env(), SIGNING_SECRET: '' };
    expect((await post(e, '{}', await signPayload(SECRET, '{}', NOW))).status).toBe(503);
  });

  it('only hands events to the holder of the pull token', async () => {
    const e = env();
    const list = (auth?: string) => handleRelayRequest(new Request('https://relay.test/events', { headers: auth ? { authorization: auth } : {} }), e, NOW);
    expect((await list()).status).toBe(401);
    expect((await list('Bearer wrong-token-12')).status).toBe(401);
    expect((await list('Bearer pull-token-123')).status).toBe(200);
  });

  it('lets a browser on another address collect events, and says so for every answer it reads', async () => {
    const e = env();
    const ask = (path: string, method: string, headers = {}) => handleRelayRequest(new Request(`https://relay.test${path}`, { method, headers }), e, NOW);
    const pre = await ask('/events/abc', 'OPTIONS', { 'Access-Control-Request-Headers': 'authorization' });
    expect([pre.status, pre.headers.get('access-control-allow-headers'), pre.headers.get('access-control-allow-methods')]).toEqual([204, 'Authorization', 'GET, DELETE']);
    for (const auth of ['Bearer pull-token-123', 'Bearer wrong']) expect((await ask('/events', 'GET', { authorization: auth })).headers.get('access-control-allow-origin')).toBe('*');
    expect((await ask('/u?c=x', 'OPTIONS')).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('rejects a sealed event moved under another ID', async () => {
    const key = newStorageKey();
    const a = await sealEvent(key, { id: 'a', source: 's', receivedAt: '', body: '1' });
    await expect(openEvent(key, { ...a, id: 'b' })).rejects.toThrow();
    await expect(openEvent(newStorageKey(), a)).rejects.toThrow();
  });
});

describe('Biscuit pulling events', () => {
  it('decrypts events oldest first, acknowledges each after handling, and pages through them', async () => {
    const e = env();
    for (let i = 0; i < 55; i++) {
      const body = JSON.stringify({ n: i });
      await post(e, body, await signPayload(SECRET, body, NOW + i), 'Biscuit-Signature', '/in/phone', NOW + i);
    }
    const relayFetch = (async (url: string, init?: RequestInit) => handleRelayRequest(new Request(url, init), e, NOW)) as typeof fetch;
    const seen: number[] = [];
    const handled = await pullRelayEvents({ url: 'https://relay.test', pullToken: 'pull-token-123', storageKey: e.STORAGE_KEY }, (ev) => { seen.push(JSON.parse(ev.body).n); }, relayFetch);
    expect(handled).toBe(55);
    expect(seen).toEqual([...Array(55).keys()]);
    expect([...e.RELAY_KV.store.keys()].filter((k) => k.startsWith('ev:'))).toHaveLength(0);
  });

  it('leaves an event on the relay if handling it fails', async () => {
    const e = env();
    const body = '{"n":1}';
    await post(e, body, await signPayload(SECRET, body, NOW));
    const relayFetch = (async (url: string, init?: RequestInit) => handleRelayRequest(new Request(url, init), e, NOW)) as typeof fetch;
    await expect(pullRelayEvents({ url: 'https://relay.test', pullToken: 'pull-token-123', storageKey: e.STORAGE_KEY }, () => { throw new Error('boom'); }, relayFetch)).rejects.toThrow('boom');
    expect([...e.RELAY_KV.store.keys()].filter((k) => k.startsWith('ev:'))).toHaveLength(1);
  });

  it('will not send the pull token over plain http', async () => {
    await expect(pullRelayEvents({ url: 'http://relay.test', pullToken: 't', storageKey: newStorageKey() }, () => {})).rejects.toThrow('https');
  });
});
