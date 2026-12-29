// packages/storage/src/teamRelay.ts
//
// The relay's side of Messages. It's optional: Messages work through the
// business's own storage without it, just more slowly.
//
//   GET  /team/key            the team's key, for a Biscuit with the pull token
//   POST /team/ticket         a one-use pass, with the team's key
//   GET  /team/socket         a colleague's connection, with that pass
//   POST /team/turn           short-lived passes for a call relay, if one's set up
//   POST /bot/<id>            another program says something, with that bot's token
//   GET, DELETE /botposts     Biscuit collects them, with the pull token
//
// The team's key is shared with everybody in the space, so it opens nothing
// but this: it can't read enquiries, calls or anything else on the relay.
//
// Nothing colleagues say to each other comes through here. A message rings a
// bell ("there's something new") and the message itself goes through the
// storage as always. Call set-up is passed on and not kept, sealed for calls in
// private channels. Only what bots post is held, encrypted, until it's collected.

import type { ChatSocket, Connections, Who } from './chatRelay';
import { CORS, EVENT_TTL_SECONDS, hasPullToken, hmacHex, json, newEventId, RelayEnv, RelayKV, sealEvent, SealedEvent, timingSafeEqualStr } from './edgeWorkerRelay';

export interface TeamEnv extends Omit<RelayEnv, 'RELAY_KV'> {
  RELAY_KV: RelayKV & { bump(key: string, ttlSeconds: number): Promise<number> };
  /** Optional: a Cloudflare Realtime TURN key, for calls between networks that block direct ones. */
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}
export interface TeamWho { role: 'team'; since: number; from?: number; said?: number }

export const BOT_ID = /^[0-9a-f-]{36}$/;
const TICKET_SECONDS = 60, MAX_TEAM = 100, PER_MINUTE = 240, MAX_SIGNAL = 60_000, MAX_POST = 16_384;
export const BOT_PER_MINUTE = 30, BOT_PER_DAY = 1000, TURN_PER_DAY = 500, TURN_SECONDS = 12 * 3600;

export const teamKey = (storageKey: string) => hmacHex(storageKey, 'team-key|1');
/** `turn` goes up to change a bot's token without changing the bot. */
export const botToken = (storageKey: string, id: string, turn = 1) => hmacHex(storageKey, `bot|${id}|${turn}`);

const allow = (methods: string) => new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': methods, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
const bearer = (r: Request) => (r.headers.get('authorization') || '').replace(/^Bearer /, '');

export class TeamDesk {
  constructor(private env: TeamEnv, private sockets: Pick<Connections, 'all'>, private now: () => number = Date.now, private send: typeof fetch = (u, o) => fetch(u, o)) {}

  private ring(except?: ChatSocket) { for (const ws of this.sockets.all('team')) if (ws !== except) try { ws.send('{"t":"bell"}'); } catch {} }

  async handle(request: Request): Promise<Response | { who: TeamWho; tag: string } | null> {
    const url = new URL(request.url), [, area, what = '', extra] = url.pathname.split('/'), now = Math.floor(this.now() / 1000), kv = this.env.RELAY_KV;
    if (!['team', 'bot', 'botposts'].includes(area) || extra !== undefined) return null;
    if (!this.env.SIGNING_SECRET || !this.env.PULL_TOKEN || !this.env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
    if (area === 'botposts') return this.posts(request, what);
    if (area === 'bot') return this.post(request, what, url);

    if (what === 'key') {
      if (request.method === 'OPTIONS') return allow('GET');
      if (!hasPullToken(request, this.env)) return json({ error: 'Unauthorised.' }, 401);
      return json({ key: await teamKey(this.env.STORAGE_KEY), calls: !!(this.env.TURN_KEY_ID && this.env.TURN_KEY_API_TOKEN) });
    }
    if (what === 'ticket' || what === 'turn') {
      if (request.method === 'OPTIONS') return allow('POST');
      if (!timingSafeEqualStr(bearer(request), await teamKey(this.env.STORAGE_KEY))) return json({ error: 'Unauthorised.' }, 401);
      if (request.method !== 'POST') return json({ error: 'POST required.' }, 405);
      if (what === 'turn') return this.turn();
      const part = `${now}.${crypto.randomUUID()}`;
      return json({ ticket: `${part}.${await hmacHex(this.env.STORAGE_KEY, `team-ticket|${part}`)}` });
    }
    const wants = (request.headers.get('sec-websocket-protocol') || '').split(',').map((s) => s.trim());
    if (what === 'socket' && request.headers.get('upgrade')?.toLowerCase() === 'websocket' && wants[0] === 'biscuit') {
      const m = (wants[1] || '').match(/^((\d{10})\.[0-9a-f-]{36})\.([0-9a-f]{64})$/);
      if (!m || !timingSafeEqualStr(m[3], await hmacHex(this.env.STORAGE_KEY, `team-ticket|${m[1]}`)) || Math.abs(now - Number(m[2])) > TICKET_SECONDS || (await kv.bump(`tkt:${m[3]}`, TICKET_SECONDS * 3)) > 1) return json({ error: 'Unauthorised.' }, 401);
      if (this.sockets.all('team').length >= MAX_TEAM) return json({ error: 'Too many connections.' }, 429);
      return { who: { role: 'team', since: this.now() }, tag: 'team' };
    }
    return json({ error: 'Not found.' }, 404);
  }

  /** Passes a bell or a sealed call signal to everyone else. Never waits, so nothing can come between reading and sending. */
  said(ws: ChatSocket, data: unknown): void {
    if (typeof data !== 'string' || data.length > MAX_SIGNAL) return ws.close(1009, 'Too long');
    const who = ws.deserializeAttachment() as TeamWho, t = this.now();
    const from = who.from && t - who.from < 60_000 ? who.from : t, said = from === who.from ? (who.said || 0) + 1 : 1;
    ws.serializeAttachment({ ...who, from, said });
    if (said > PER_MINUTE) return;
    let m: any;
    try { m = JSON.parse(data); } catch { return; }
    if (m?.t === 'bell') return this.ring(ws);
    if (m?.t !== 'call' || typeof m.d !== 'string') return;
    for (const other of this.sockets.all('team')) if (other !== ws) try { other.send(JSON.stringify({ t: 'call', d: m.d })); } catch {}
  }

  private async turn(): Promise<Response> {
    const { TURN_KEY_ID: id, TURN_KEY_API_TOKEN: token } = this.env;
    if (!id || !token) return json({ iceServers: null });
    if ((await this.env.RELAY_KV.bump('turn-day', 86_400)) > TURN_PER_DAY) return json({ error: 'Too many today.' }, 429);
    try {
      const res = await this.send(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: TURN_SECONDS }), signal: AbortSignal.timeout(8000) });
      if (!res.ok) return json({ error: `Cloudflare refused the TURN key (${res.status}).` }, 502);
      return json({ iceServers: ((await res.json()) as { iceServers?: unknown }).iceServers ?? null });
    } catch { return json({ error: 'Cloudflare couldn’t be reached.' }, 502); }
  }

  private async post(request: Request, id: string, url: URL): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'POST required.' }, 405);
    const kv = this.env.RELAY_KV, turn = Number(url.searchParams.get('v') || 1);
    if (!BOT_ID.test(id) || !Number.isInteger(turn) || turn < 1 || turn > 9999 || !timingSafeEqualStr(bearer(request), await botToken(this.env.STORAGE_KEY, id, turn))) return json({ error: 'Unauthorised.' }, 401);
    if (Number(request.headers.get('content-length') || 0) > MAX_POST) return json({ error: 'Too large.' }, 413);
    const raw = await request.text();
    if (raw.length > MAX_POST) return json({ error: 'Too large.' }, 413);
    let m: any;
    try { m = JSON.parse(raw); } catch {}
    if (typeof m?.text !== 'string' || !m.text.trim()) return json({ error: 'Send JSON with "text".' }, 400);
    if (m.text.length > 4000) return json({ error: 'The most is 4,000 characters.' }, 400);
    if (m.reply_to !== undefined && (typeof m.reply_to !== 'string' || !/^[\w-]{1,80}$/.test(m.reply_to))) return json({ error: '"reply_to" should be a message_id Biscuit CRM sent you.' }, 400);
    if ((await kv.bump(`botm:${id}`, 60)) > BOT_PER_MINUTE || (await kv.bump(`botd:${id}`, 86_400)) > BOT_PER_DAY) return json({ error: 'Too many. Wait a while.' }, 429);
    const at = new Date(this.now()).toISOString(), eid = newEventId(this.now());
    // Which token it used goes with it, so Biscuit can drop ones from a token that's been changed.
    const event = { id: eid, source: 'bot', receivedAt: at, body: JSON.stringify({ bot: id, turn, text: m.text, ...(m.reply_to ? { reply_to: m.reply_to } : {}) }) };
    await kv.put(`bt:${eid}`, JSON.stringify(await sealEvent(this.env.STORAGE_KEY, event)), { expirationTtl: EVENT_TTL_SECONDS });
    this.ring();
    return json({ received: true, id: eid }, 202);
  }

  private async posts(request: Request, id: string): Promise<Response> {
    if (request.method === 'OPTIONS') return allow('GET, DELETE');
    if (!hasPullToken(request, this.env)) return json({ error: 'Unauthorised.' }, 401);
    const kv = this.env.RELAY_KV;
    if (!id && request.method === 'GET') {
      const events: SealedEvent[] = [];
      for (const k of (await kv.list({ prefix: 'bt:', limit: 50 })).keys) { const v = await kv.get(k.name); if (v) events.push(JSON.parse(v)); }
      return json({ events });
    }
    if (request.method === 'DELETE' && /^[0-9a-z]{13}-[0-9a-f-]{36}$/.test(id)) { await kv.delete(`bt:${id}`); return json({ deleted: true }); }
    return json({ error: 'Not found.' }, 404);
  }
}
export const isTeam = (w: Who | TeamWho | null): w is TeamWho => w?.role === 'team';
