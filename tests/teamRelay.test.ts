import { describe, expect, it } from 'vitest';
import type { ChatSocket } from '../packages/storage/src/chatRelay';
import { newStorageKey, openEvent } from '../packages/storage/src/edgeWorkerRelay';
import { BOT_PER_MINUTE, botToken, TeamDesk, TeamEnv, teamKey } from '../packages/storage/src/teamRelay';

const URL_ = 'https://relay.example';
class Socket implements ChatSocket { sent: any[] = []; closed = 0; private a: unknown = { role: 'team', since: 0 }; send(d: string) { this.sent.push(JSON.parse(d)); } close(c = 1000) { this.closed = c; } serializeAttachment(v: unknown) { this.a = v; } deserializeAttachment() { return this.a; } }
function relay(x: Partial<TeamEnv> = {}, send?: typeof fetch) {
  const kv = new Map<string, string>(), sockets: Socket[] = [];
  let t = Date.parse('2026-12-28T10:00:00Z');
  const RELAY_KV: TeamEnv['RELAY_KV'] = { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k), list: async ({ prefix, limit = 1000 }) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((name) => ({ name })), list_complete: true }), bump: async (k) => { const n = Number(kv.get(k) ?? 0) + 1; kv.set(k, String(n)); return n; } };
  const env: TeamEnv = { RELAY_KV, SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: newStorageKey(), ...x }, desk = new TeamDesk(env, { all: () => sockets }, () => t, send);
  const ask = async (path: string, o: { method?: string; token?: string; body?: string; ws?: string } = {}) => (await desk.handle(new Request(`${URL_}${path}`, { method: o.method ?? 'GET', headers: { ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}), ...(o.ws !== undefined ? { upgrade: 'websocket', 'sec-websocket-protocol': o.ws } : {}) }, body: o.body })))!;
  return { env, desk, kv, sockets, ask, pass: (ms: number) => { t += ms; } };
}
const status = (r: any) => (r instanceof Response ? r.status : 'in');

describe('the team’s relay', () => {
  it('the team’s key only comes to someone with the pull token, and opens nothing else', async () => {
    const r = relay();
    expect([status(await r.ask('/team/key')), status(await r.ask('/team/key', { token: 'wrong' }))]).toEqual([401, 401]);
    const { key, calls } = await ((await r.ask('/team/key', { token: 'pull' })) as Response).json();
    expect([key, calls]).toEqual([await teamKey(r.env.STORAGE_KEY), false]);
    expect(status(await r.ask('/botposts', { token: key }))).toBe(401);
    expect(await r.desk.handle(new Request(`${URL_}/events`, { headers: { Authorization: `Bearer ${key}` } }))).toBeNull(); // left to the rest of the relay, which wants the pull token
    expect(r.env.STORAGE_KEY.includes(key)).toBe(false);
  });
  it('a pass works once, for a minute', async () => {
    const r = relay(), key = await teamKey(r.env.STORAGE_KEY), pass = async () => (await ((await r.ask('/team/ticket', { method: 'POST', token: key })) as Response).json()).ticket;
    expect(status(await r.ask('/team/ticket', { method: 'POST', token: 'pull' }))).toBe(401);
    const one = await pass();
    expect([status(await r.ask('/team/socket', { ws: `biscuit, ${one}` })), status(await r.ask('/team/socket', { ws: `biscuit, ${one}` }))]).toEqual(['in', 401]);
    const two = await pass(); r.pass(61_000);
    expect([status(await r.ask('/team/socket', { ws: `biscuit, ${two}` })), status(await r.ask('/team/socket', { ws: 'biscuit' })), status(await r.ask('/team/socket', { ws: `other, ${await pass()}` }))]).toEqual([401, 401, 404]);
  });
  it('rings everyone else, passes calls on, and keeps nothing', () => {
    const r = relay(), [a, b, c] = [new Socket(), new Socket(), new Socket()]; r.sockets.push(a, b, c);
    r.desk.said(a, '{"t":"bell","text":"secret"}'); r.desk.said(a, '{"t":"call","d":"sealed","x":1}');
    expect([a.sent, b.sent, c.sent]).toEqual([[], [{ t: 'bell' }, { t: 'call', d: 'sealed' }], [{ t: 'bell' }, { t: 'call', d: 'sealed' }]]);
    for (const junk of ['x', 'null', '{"t":"key"}', '{"t":"call","d":4}', 5]) r.desk.said(b, junk);
    r.desk.said(b, `"${'x'.repeat(60_001)}"`);
    expect([a.sent, b.closed, r.kv.size]).toEqual([[], 1009, 0]);
  });
  it('one noisy connection is cut off, not everyone', () => {
    const r = relay(), a = new Socket(), b = new Socket(); r.sockets.push(a, b);
    for (let i = 0; i < 500; i++) r.desk.said(a, '{"t":"bell"}');
    expect(b.sent.length).toBe(240);
    r.pass(60_001); r.desk.said(a, '{"t":"bell"}'); expect(b.sent.length).toBe(241);
  });
  it('bots need their own token, and what they say is kept sealed until it’s collected', async () => {
    const r = relay(), id = crypto.randomUUID(), token = await botToken(r.env.STORAGE_KEY, id), ws = new Socket(); r.sockets.push(ws);
    const post = (body: unknown, t = token, at = `/bot/${id}`) => r.ask(at, { method: 'POST', token: t, body: typeof body === 'string' ? body : JSON.stringify(body) }).then(status);
    expect([await post({ text: 'New order' }), await post({ text: 'x' }, 'pull'), await post({ text: 'x' }, await teamKey(r.env.STORAGE_KEY)), await post({ text: 'x' }, token, `/bot/${crypto.randomUUID()}`), await post({ text: 'x' }, token, `/bot/${id}?v=2`), await post({ text: 'x' }, await botToken(r.env.STORAGE_KEY, id, 2), `/bot/${id}?v=2`)]).toEqual([202, 401, 401, 401, 401, 202]);
    expect([await post('nope'), await post({ text: ' ' }), await post({ text: 'x'.repeat(4001) }), await post({ text: 'x', reply_to: '../..' }), await post('x'.repeat(20_000))]).toEqual([400, 400, 400, 400, 413]);
    expect(ws.sent).toEqual([{ t: 'bell' }, { t: 'bell' }]);
    expect([...r.kv.values()].join()).not.toContain('New order');
    const { events } = await ((await r.ask('/botposts', { token: 'pull' })) as Response).json();
    expect(JSON.parse((await openEvent(r.env.STORAGE_KEY, events[0])).body)).toEqual({ bot: id, turn: 1, text: 'New order' });
    expect([status(await r.ask(`/botposts/${events[0].id}`, { method: 'DELETE' })), status(await r.ask(`/botposts/${events[0].id}`, { method: 'DELETE', token: 'pull' }))]).toEqual([401, 200]);
    let last = 0; for (let i = 0; i < BOT_PER_MINUTE; i++) last = await post({ text: 'again' }) as number;
    expect(last).toBe(429);
  });
  it('call passes come from Cloudflare, and its key is never given out', async () => {
    const asked: any[] = [], key = async (r: ReturnType<typeof relay>) => teamKey(r.env.STORAGE_KEY);
    const with_ = relay({ TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'top-secret' }, (async (u: string, o: any) => { asked.push([u, o.headers.Authorization]); return Response.json({ iceServers: [{ urls: ['turn:t'], username: 'u', credential: 'c' }] }, { status: 201 }); }) as any);
    expect(status(await with_.ask('/team/turn', { method: 'POST' }))).toBe(401);
    const got = await ((await with_.ask('/team/turn', { method: 'POST', token: await key(with_) })) as Response).text();
    expect([asked, got.includes('top-secret'), JSON.parse(got).iceServers[0].username]).toEqual([[['https://rtc.live.cloudflare.com/v1/turn/keys/kid/credentials/generate-ice-servers', 'Bearer top-secret']], false, 'u']);
    const none = relay(); expect(await ((await none.ask('/team/turn', { method: 'POST', token: await key(none) })) as Response).json()).toEqual({ iceServers: null });
    const bad = relay({ TURN_KEY_ID: 'k', TURN_KEY_API_TOKEN: 't' }, (async () => new Response('', { status: 403 })) as any); expect(status(await bad.ask('/team/turn', { method: 'POST', token: await key(bad) }))).toBe(502);
  });
  it('leaves everything else to the rest of the relay', async () => { const r = relay(); for (const p of ['/', '/events', '/c/x', '/team/a/b', '/teams', '/bots/x']) expect(await r.desk.handle(new Request(URL_ + p)), p).toBeNull(); });
});
