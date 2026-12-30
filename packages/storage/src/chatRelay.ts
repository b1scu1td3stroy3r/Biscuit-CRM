// packages/storage/src/chatRelay.ts
//
// The relay's side of live chat. Visitors and Biscuit each hold a connection
// open to the relay, which passes messages between them.
//
//   GET /c/<form>/widget.js     the button for the business's website
//   GET /c/<form>               the chat itself
//   POST /c/<form>/start        a visitor starts one
//   GET /c/<form>/socket        the visitor's connection
//   POST /chats/ticket          Biscuit asks for a one-use pass, with the pull token
//   GET /chats/socket           Biscuit's connection, with that pass
//
// Somebody is "here" only while a Biscuit that's said so is connected. With
// nobody here, visitors get the enquiry form (formRelay.ts) instead.
//
// If the business wants it, its help articles answer first (chatAnswers.ts), and
// then chat's open even with nobody here. The first word from a person stops that.
//
// A chat is kept encrypted while it's going on, so a reload or a dropped
// connection loses nothing. When it ends it joins the enquiries, and Biscuit
// collects it like any other, once.

import { CORS, EVENT_TTL_SECONDS, hasPullToken, hmacHex, json, newEventId, openEvent, sealEvent, timingSafeEqualStr } from './edgeWorkerRelay';
import { addressKey, DAY, FormEnv, newToken, PER_ADDRESS, PER_ADDRESS_SECONDS, PER_FORM_DAY, TOKEN_MAX_SECONDS, tokenState } from './formRelay';
import { renderChat, widgetScript } from './chatPage';
import { AUTO_NAME, autoReply, AutoReply, handover } from './chatAnswers';
import { Listed, MAX_ARTICLES } from './helpArticles';
import { ChatLine, checkAnswers, FORM_ID, line, lineText, long, PublicForm, STANDARD_FIELDS, Submission } from './webForms';

export const MAX_OPEN = 30, MAX_LINES = 200, MAX_TEXT = 1000, PER_MINUTE = 20;
export const GONE_MS = 5 * 60_000, IDLE_MS = 30 * 60_000, TICK_MS = 2 * 60_000;
/** Browsers slow a hidden tab's timers to once a minute, so allow two missed pings. */
export const ALIVE_MS = 150_000;
const TICKET_SECONDS = 60, MAX_SOCKETS = 4, MAX_AGENTS = 50;
export const CHAT_ID = /^[0-9a-z]{13}-[0-9a-f-]{36}$/;
const LINE_ID = /^[0-9a-f-]{36}$/;

/** A Cloudflare WebSocket, as far as this needs one. */
export interface ChatSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
export interface Connections {
  /** Every open connection with this tag. */
  all(tag: string): ChatSocket[];
  /** When it last said it was still there, in ms, or null if it never has. */
  lastPing(ws: ChatSocket): number | null;
  /** Ask to be woken by this time, or sooner. */
  wakeBy(ms: number): Promise<void>;
}

export interface Who { role: 'agent' | 'visitor'; chat?: string; since: number; from?: number; said?: number }
export interface Chat { id: string; form: string; name: string; email: string; startedAt: string; lines: ChatLine[]; lastAt: number; goneAt?: number; /** Automatic replies are still on. */ auto?: boolean; solved?: boolean }
/** What Biscuit is sent about each chat. */
export type AgentChat = Pick<Chat, 'id' | 'form' | 'name' | 'email' | 'startedAt' | 'lines'> & { gone: boolean };

const forAgent = ({ id, form, name, email, startedAt, lines, goneAt }: Chat): AgentChat => ({ id, form, name, email, startedAt, lines, gone: !!goneAt });
const tell = (ws: ChatSocket, m: unknown) => { try { ws.send(JSON.stringify(m)); } catch {} };

export class ChatDesk {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private env: FormEnv, private sockets: Connections, private now: () => number = Date.now) {}

  /** One change at a time: two messages arriving together mustn't each save a copy without the other. */
  private inTurn<T>(f: () => Promise<T>): Promise<T> {
    const next = this.queue.then(f, f);
    this.queue = next.catch(() => {});
    return next;
  }

  private secret(id: string) { return hmacHex(this.env.STORAGE_KEY, `chat|${id}`); }
  private async load(id: string): Promise<Chat | null> {
    const v = await this.env.RELAY_KV.get(`ch:${id}`);
    return v ? JSON.parse((await openEvent(this.env.STORAGE_KEY, JSON.parse(v))).body) : null;
  }
  private async save(c: Chat): Promise<void> {
    const sealed = await sealEvent(this.env.STORAGE_KEY, { id: c.id, source: 'chat', receivedAt: c.startedAt, body: JSON.stringify(c) });
    await this.env.RELAY_KV.put(`ch:${c.id}`, JSON.stringify(sealed), { expirationTtl: EVENT_TTL_SECONDS });
  }
  private async open(): Promise<Chat[]> {
    const { keys } = await this.env.RELAY_KV.list({ prefix: 'ch:', limit: MAX_OPEN });
    return (await Promise.all(keys.map((k) => this.load(k.name.slice(3))))).filter((c): c is Chat => !!c);
  }

  /** The business's help articles, if this form answers from them. None without the page they're on, because links would go nowhere. */
  private async articles(form: PublicForm | null, most = MAX_ARTICLES): Promise<Listed[]> {
    const kv = this.env.RELAY_KV;
    if (!form?.chat || !form.answers || !(await kv.get('hs:site'))) return [];
    const { keys } = await kv.list({ prefix: 'ha:', limit: most });
    return (await Promise.all(keys.map(async ({ name }) => { const v = await kv.get(name); return v ? { ...JSON.parse(v), id: name.slice(3) } as Listed : null; }))).filter((a): a is Listed => !!a);
  }
  private async autoFor(c: Chat, asked: string): Promise<AutoReply> {
    const saved = await this.env.RELAY_KV.get(`form:${c.form}`);
    return autoReply(await this.articles(saved ? JSON.parse(saved) : null), asked, c.lines.filter((l) => l.auto).length, this.agents().length > 0);
  }
  /** Adds an automatic reply. One that passes them on is the last. */
  private addAuto(c: Chat, r: AutoReply): ChatLine {
    const l: ChatLine = { id: crypto.randomUUID(), from: 'us', name: AUTO_NAME, at: new Date(this.now()).toISOString(), ...r };
    c.lines.push(l);
    if (r.auto === 'handover') delete c.auto;
    return l;
  }
  private sayLine(c: Chat, l: ChatLine) {
    this.toVisitor(c.id, { t: 'line', line: l, auto: !!c.auto });
    this.toAgents({ t: 'line', chat: c.id, line: l });
  }

  private agents(except?: ChatSocket): ChatSocket[] {
    return this.sockets.all('agent').filter((ws) => ws !== except && this.now() - Math.max(this.sockets.lastPing(ws) || 0, (ws.deserializeAttachment() as Who).since) < ALIVE_MS);
  }
  private toAgents(m: unknown) { this.sockets.all('agent').forEach((ws) => tell(ws, m)); }
  private toVisitor(id: string, m: unknown) { this.sockets.all(`v:${id}`).forEach((ws) => tell(ws, m)); }
  private async sayWhoIsHere(except?: ChatSocket) {
    const here = this.agents(except).length > 0;
    for (const c of await this.open()) this.toVisitor(c.id, { t: 'here', here });
  }

  /** Answers a request, returns who to connect, or null if it isn't about chat. */
  async handle(request: Request): Promise<Response | { who: Who; tag: string } | null> {
    const url = new URL(request.url), now = Math.floor(this.now() / 1000), kv = this.env.RELAY_KV;
    const [, area, id = '', what, extra] = url.pathname.split('/');
    if (!['c', 'chats'].includes(area) || extra !== undefined) return null;
    if (!this.env.SIGNING_SECRET || !this.env.PULL_TOKEN || !this.env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
    const wants = (request.headers.get('sec-websocket-protocol') || '').split(',').map((s) => s.trim());
    const upgrade = request.headers.get('upgrade')?.toLowerCase() === 'websocket' && wants[0] === 'biscuit';

    if (area === 'chats' && what === undefined) {
      if (id === 'ticket') {
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Max-Age': '86400' } });
        if (!hasPullToken(request, this.env)) return json({ error: 'Unauthorised.' }, 401);
        if (request.method !== 'POST') return json({ error: 'POST required.' }, 405);
        // A browser can't send the pull token when it opens a connection, and it shouldn't go in an address.
        const part = `${now}.${crypto.randomUUID()}`;
        return json({ ticket: `${part}.${await hmacHex(this.env.STORAGE_KEY, `chat-ticket|${part}`)}` });
      }
      if (id === 'socket' && upgrade) {
        const m = (wants[1] || '').match(/^((\d{10})\.[0-9a-f-]{36})\.([0-9a-f]{64})$/);
        if (!m || !timingSafeEqualStr(m[3], await hmacHex(this.env.STORAGE_KEY, `chat-ticket|${m[1]}`)) || Math.abs(now - Number(m[2])) > TICKET_SECONDS || (await kv.bump(`tkt:${m[3]}`, TICKET_SECONDS * 3)) > 1) return json({ error: 'Unauthorised.' }, 401);
        if (this.sockets.all('agent').length >= MAX_AGENTS) return json({ error: 'Too many connections.' }, 429);
        return { who: { role: 'agent', since: this.now() }, tag: 'agent' };
      }
      return json({ error: 'Not found.' }, 404);
    }
    if (area !== 'c') return json({ error: 'Not found.' }, 404);

    // A chat that's going on carries on, even if its form has been taken down since.
    if (what === 'socket' && upgrade) {
      const [chat, secret = ''] = (wants[1] || '').split('.');
      if (!CHAT_ID.test(chat) || !timingSafeEqualStr(secret, await this.secret(chat))) return json({ error: 'Unauthorised.' }, 401);
      if (this.sockets.all(`v:${chat}`).length >= MAX_SOCKETS) return json({ error: 'Too many connections.' }, 429);
      return { who: { role: 'visitor', chat, since: this.now() }, tag: `v:${chat}` };
    }

    const saved = FORM_ID.test(id) ? await kv.get(`form:${id}`) : null;
    const form = saved ? (JSON.parse(saved) as PublicForm) : null;
    const here = !!form?.chat && this.agents().length > 0, auto = !here && (await this.articles(form, 1)).length > 0, open = here || auto, get = request.method === 'GET' || request.method === 'HEAD';

    if (what === 'widget.js' && get) {
      return new Response(form ? widgetScript(form, { id, open, auto, origin: url.origin }) : '/* This form isn’t here any more. */', {
        status: form ? 200 : 404,
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' },
      });
    }
    if (what === undefined && get) {
      const embed = url.searchParams.get('embed') === '1';
      // Someone in the middle of a chat may come back here after it's been switched off, so the page decides, not this.
      if (!form) return Response.redirect(`${url.origin}/f/${FORM_ID.test(id) ? id : 'gone'}${embed ? '?embed=1' : ''}`, 302);
      const nonce = crypto.randomUUID().replace(/-/g, ''), ws = url.origin.replace(/^http/, 'ws');
      return new Response(renderChat(form, { id, open, auto, embed, nonce, token: await newToken(this.env.STORAGE_KEY, `chat|${id}`, now) }), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self' ${ws}; form-action 'none'; base-uri 'none'; frame-ancestors ${embed ? '*' : "'none'"}`,
        },
      });
    }
    if (what === 'start' && request.method === 'POST') return form?.chat ? this.start(request, id, form, now) : json({ error: 'Chat isn’t available here any more.' }, 404);
    return json({ error: 'Not found.' }, 404);
  }

  private async start(request: Request, form: string, live: PublicForm, now: number): Promise<Response> {
    const kv = this.env.RELAY_KV, key = this.env.STORAGE_KEY;
    if (Number(request.headers.get('content-length') || 0) > 16_384) return json({ error: 'That message is too long.' }, 413);
    const text = await request.text();
    if (text.length > 16_384) return json({ error: 'That message is too long.' }, 413);
    let sent: any;
    try { sent = JSON.parse(text); } catch {}
    if (!sent || typeof sent !== 'object') return json({ error: 'That didn’t send. Please try again.' }, 400);
    if (sent.website) return json({ missed: true }); // a bot: let it think it worked
    const fields = STANDARD_FIELDS.filter((f) => f.key === 'name' || f.key === 'email');
    const { answers, errors } = checkAnswers({ fields }, (k) => (typeof sent[k] === 'string' ? sent[k] : null));
    const message = long(sent.message, MAX_TEXT);
    if (Object.keys(errors).length || !message) return json({ error: errors.email || (errors.name ? 'Add your name.' : 'Add a message.') }, 400);
    const token = String(sent.token || ''), scope = `chat|${form}`;
    // The page swaps its old pass for a new one, so pressing again works.
    if ((await tokenState(key, scope, token, now)) !== 'ok') return json({ error: 'Please press the button once more.', token: await newToken(key, scope, now) }, 400);
    if ((await kv.bump(await addressKey(request, key), PER_ADDRESS_SECONDS)) > PER_ADDRESS) return json({ error: 'We’ve had several messages from you in a short time. Please wait a few minutes.' }, 429);
    if ((await kv.bump(`ftok:${token.slice(-64)}`, TOKEN_MAX_SECONDS)) > 1) return json({ error: 'Please press the button once more.', token: await newToken(key, scope, now) }, 409);
    if ((await kv.bump(`fday:${form}`, DAY)) > PER_FORM_DAY) return json({ error: 'We can’t take chats right now. Please get in touch another way, or try again tomorrow.' }, 503);

    return this.inTurn(async () => {
      const at = new Date(this.now()).toISOString(), [name, email] = ['name', 'email'].map((k) => answers.find((a) => a.key === k)!.value);
      const c: Chat = { id: newEventId(this.now()), form, name, email, startedAt: at, lastAt: this.now(), goneAt: this.now(), lines: [{ id: crypto.randomUUID(), from: 'them', name, text: message, at }] };
      const full = (await kv.list({ prefix: 'ch:', limit: MAX_OPEN })).keys.length >= MAX_OPEN;
      const auto = !full && (await this.articles(live, 1)).length > 0;
      if (full || (!this.agents().length && !auto)) { await this.toEnquiry(c); return json({ missed: true }); }
      if (auto) { c.auto = true; this.addAuto(c, await this.autoFor(c, message)); }
      await this.save(c);
      await this.sockets.wakeBy(this.now() + TICK_MS);
      this.toAgents({ t: 'chat', chat: { ...forAgent(c), gone: false } });
      return json({ id: c.id, secret: await this.secret(c.id) });
    });
  }

  /** Just connected. The connection already carries who it is. */
  async joined(ws: ChatSocket): Promise<void> {
    const who = ws.deserializeAttachment() as Who;
    return this.inTurn(async () => {
      if (who.role === 'agent') {
        tell(ws, { t: 'all', chats: (await this.open()).map(forAgent) });
        return this.sayWhoIsHere();
      }
      const c = await this.load(who.chat!);
      if (!c) { tell(ws, { t: 'ended' }); return ws.close(1000, 'ended'); }
      if (c.goneAt) { delete c.goneAt; await this.save(c); this.toAgents({ t: 'gone', chat: c.id, gone: false }); }
      tell(ws, { t: 'all', lines: c.lines, here: this.agents().length > 0, auto: !!c.auto });
    });
  }

  async said(ws: ChatSocket, data: unknown): Promise<void> {
    if (typeof data !== 'string' || data.length > 8_000) return ws.close(1009, 'Too long');
    let m: any;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const who = ws.deserializeAttachment() as Who, agent = who.role === 'agent';
    const id = agent ? String(m.chat) : who.chat!;
    if (!CHAT_ID.test(id)) return;
    if (m.t === 'end') return this.inTurn(() => this.end(id));
    // The two buttons under an automatic reply.
    if (!agent && (m.t === 'person' || m.t === 'solved')) return this.inTurn(() => this.pressed(id, m.t));
    const text = long(m.text, MAX_TEXT);
    if (m.t !== 'say' || !text || !LINE_ID.test(String(m.id))) return;
    if (!agent) {
      const from = who.from && this.now() - who.from < 60_000 ? who.from : this.now(), said = from === who.from ? (who.said || 0) + 1 : 1;
      ws.serializeAttachment({ ...who, from, said });
      if (said > PER_MINUTE) return tell(ws, { t: 'slow' });
    }
    return this.inTurn(async () => {
      const c = await this.load(id);
      if (!c) return tell(ws, agent ? { t: 'ended', chat: id } : { t: 'ended' });
      // Sent again after a dropped connection: say it arrived, but don't keep it twice.
      let l = c.lines.find((x) => x.id === m.id);
      const fresh = !l;
      if (!l) {
        if (agent) delete c.auto;
        l = { id: m.id, from: agent ? 'us' : 'them', name: agent ? line(m.name, 40) || 'Us' : c.name, text, at: new Date(this.now()).toISOString() };
        c.lines.push(l);
        c.lastAt = this.now();
        await this.save(c);
      }
      this.sayLine(c, l);
      if (fresh && !agent && c.auto) {
        const r = this.addAuto(c, await this.autoFor(c, text));
        await this.save(c);
        this.sayLine(c, r);
      }
      if (c.lines.length >= MAX_LINES) await this.end(id);
    });
  }

  private async pressed(id: string, what: 'person' | 'solved'): Promise<void> {
    const c = await this.load(id);
    if (!c?.auto) return;
    const l: ChatLine = { id: crypto.randomUUID(), from: 'them', name: c.name, text: what === 'person' ? 'I’d like a person, please.' : 'That answered it, thanks.', at: new Date(this.now()).toISOString() };
    c.lines.push(l);
    c.lastAt = this.now();
    if (what === 'solved') c.solved = true;
    const r = what === 'person' ? this.addAuto(c, handover(this.agents().length > 0)) : null;
    await this.save(c);
    this.sayLine(c, l);
    if (r) this.sayLine(c, r);
    else await this.end(id);
  }

  async left(ws: ChatSocket): Promise<void> {
    const who = ws.deserializeAttachment() as Who | null;
    if (!who) return;
    return this.inTurn(async () => {
      if (who.role === 'agent') return this.sayWhoIsHere(ws);
      if (this.sockets.all(`v:${who.chat}`).some((x) => x !== ws)) return;
      const c = await this.load(who.chat!);
      if (!c) return;
      c.goneAt = this.now();
      await this.save(c);
      await this.sockets.wakeBy(this.now() + TICK_MS);
      this.toAgents({ t: 'gone', chat: c.id, gone: true });
    });
  }

  /** Every couple of minutes while there's a chat: ends the ones that are over. */
  async tick(): Promise<void> {
    return this.inTurn(async () => {
      const now = this.now();
      for (const c of await this.open()) if ((c.goneAt && now - c.goneAt >= GONE_MS) || now - c.lastAt >= IDLE_MS) await this.end(c.id);
      const left = await this.open();
      if (!left.length) return;
      await this.sayWhoIsHere();
      await this.sockets.wakeBy(now + TICK_MS);
    });
  }

  private async toEnquiry(c: Chat): Promise<void> {
    const body: Submission = { form: c.form, answers: [{ key: 'name', label: 'Name', value: c.name }, { key: 'email', label: 'Email', value: c.email }], marketing: '', chat: c.lines.map(({ links: _, ...l }, i) => ({ ...l, text: lineText(c.lines[i]) })), from: 'chat', ...(c.solved ? { solved: true } : {}) };
    // The chat's own ID, so ending it twice is still one enquiry.
    const event = { id: c.id, source: 'chat', receivedAt: c.startedAt, body: JSON.stringify(body) };
    await this.env.RELAY_KV.put(`fm:${c.id}`, JSON.stringify(await sealEvent(this.env.STORAGE_KEY, event)), { expirationTtl: EVENT_TTL_SECONDS });
  }
  private async end(id: string): Promise<void> {
    const c = await this.load(id);
    if (c) { await this.toEnquiry(c); await this.env.RELAY_KV.delete(`ch:${id}`); }
    this.toVisitor(id, { t: 'ended' });
    this.toAgents({ t: 'ended', chat: id });
  }
}
