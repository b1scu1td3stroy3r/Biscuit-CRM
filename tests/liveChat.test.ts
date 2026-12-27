import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatDesk, ChatSocket, GONE_MS, IDLE_MS, MAX_LINES, MAX_OPEN, PER_MINUTE, Who } from '../packages/storage/src/chatRelay';
import { renderChat, widgetScript } from '../packages/storage/src/chatPage';
import { db } from '../packages/storage/src/db';
import { handleRelayRequest, newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest, PER_ADDRESS } from '../packages/storage/src/formRelay';
import { chatState, checkMissed, goAway, goHere, hear, say, waiting } from '../packages/storage/src/liveChat';
import { cleanForm } from '../packages/storage/src/webForms';
import { chatCode, collectEnquiries, newWebForm, publishForm, receive } from '../packages/storage/src/webFormStore';

const KEY = newStorageKey();
class Sock implements ChatSocket {
  got: any[] = []; shut = false; ping: number | null = null; tag = ''; private who: unknown;
  send(d: string) { this.got.push(JSON.parse(d)); }
  close() { this.shut = true; }
  serializeAttachment(v: unknown) { this.who = structuredClone(v); }
  deserializeAttachment() { return this.who; }
  last(t: string) { return this.got.filter((m) => m.t === t).at(-1); }
}
function relay() {
  const m = new Map<string, { v: string; until: number }>(), socks = new Set<Sock>();
  let ms = 1_800_000_000_000, wake: number | null = null;
  const live = (k: string) => { const x = m.get(k); return x && x.until > ms ? x : undefined; };
  const env: FormEnv = {
    SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY,
    RELAY_KV: {
      get: async (k) => live(k)?.v ?? null, delete: async (k) => void m.delete(k),
      put: async (k, v, o) => void m.set(k, { v, until: ms + (o?.expirationTtl ?? 1e12) * 1000 }),
      bump: async (k, ttl) => { const x = live(k), n = Number(x?.v || 0) + 1; m.set(k, { v: String(n), until: x?.until ?? ms + ttl * 1000 }); return n; },
      list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix) && live(k)).sort(); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
    },
  };
  const desk = new ChatDesk(env, { all: (t) => [...socks].filter((s) => s.tag === t && !s.shut), lastPing: (s) => (s as Sock).ping, wakeBy: async (t) => { wake = wake === null ? t : Math.min(wake, t); } }, () => ms);
  const ask = async (path: string, init: RequestInit = {}) => { const r = new Request(`https://relay.test${path}`, init); return (await desk.handle(r)) || (await handleFormRequest(r, env, Math.floor(ms / 1000))) || handleRelayRequest(r, env, Math.floor(ms / 1000)); };
  const call = async (path: string, init?: RequestInit) => (await ask(path, init)) as Response;
  const join = async (path: string, pass: string) => {
    const r = await ask(path, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `biscuit, ${pass}` } });
    if (r instanceof Response) return r.status;
    const s = new Sock();
    s.serializeAttachment((r as { who: Who }).who); s.tag = (r as { tag: string }).tag; socks.add(s);
    await desk.joined(s);
    return s;
  };
  const ticket = async () => (await (await call('/chats/ticket', { method: 'POST', headers: { authorization: 'Bearer pull' } })).json()).ticket as string;
  const agent = async () => (await join('/chats/socket', await ticket())) as Sock;
  const start = async (id: string, o: any = {}) => {
    const token = o.token ?? (await (await call(`/c/${id}`)).text()).match(/"token":"([^"]+)"/)![1];
    ms += o.wait ?? 5000;
    const res = await call(`/c/${id}/start`, { method: 'POST', headers: { 'cf-connecting-ip': o.ip || '192.0.2.1' }, body: JSON.stringify({ name: 'Pat Jones', email: 'pat@example.com', message: 'Do you deliver?', token, ...o.extra }) });
    return { status: res.status, ...(await res.json()) } as any;
  };
  const visitor = (id: string, c: { id: string; secret: string }) => join(`/c/${id}/socket`, `${c.id}.${c.secret}`) as Promise<Sock>;
  const drop = async (s: Sock) => { s.shut = true; await desk.left(s); };
  const count = (p: string) => [...m.keys()].filter((k) => k.startsWith(p) && live(k)).length;
  return { m, env, desk, call, join, ticket, agent, start, visitor, drop, count, wake: () => wake, pass: (x: number, awake: Sock[] = []) => { ms += x; awake.forEach((s) => { s.ping = ms; }); }, now: () => ms };
}
const store = new Map<string, string>();
let r: ReturnType<typeof relay>;
const via = ((u: string, i: any) => r.call(new URL(u).pathname, i)) as unknown as typeof fetch;
const make = (over: object = {}) => publishForm({ ...newWebForm('Oak & Ember'), chat: true, ...over }, via);
const word = (text: string, more: object = {}) => JSON.stringify({ t: 'say', id: crypto.randomUUID(), text, ...more });

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  await Promise.all(db.tables.map((t) => t.clear()));
  r = relay();
});
afterEach(() => { goAway(); vi.unstubAllGlobals(); });

describe('a chat, from hello to enquiry', () => {
  it('passes messages both ways, unreadable on the relay, then becomes one lead with the conversation', async () => {
    const f = await make(), a = await r.agent(), c = await r.start(f.id);
    expect(a.last('chat').chat).toMatchObject({ name: 'Pat Jones', email: 'pat@example.com' });
    const v = await r.visitor(f.id, c);
    expect(v.last('all')).toMatchObject({ here: true, lines: [{ text: 'Do you deliver?' }] });
    await r.desk.said(a, word('We do', { chat: c.id, name: 'Terry' }));
    await r.desk.said(v, word('Lovely'));
    expect(v.last('line').line).toMatchObject({ from: 'them', text: 'Lovely' });
    expect(v.got.filter((m) => m.t === 'line')[0].line).toMatchObject({ from: 'us', name: 'Terry', text: 'We do' });
    expect(JSON.stringify([...r.m.values()])).not.toMatch(/pat@example|deliver|Lovely/);
    await r.desk.said(a, JSON.stringify({ t: 'end', chat: c.id }));
    expect([v.last('ended'), a.last('ended').chat, r.count('ch:')]).toEqual([{ t: 'ended' }, c.id, 0]);
    expect([await collectEnquiries(via), await collectEnquiries(via)]).toEqual([1, 0]);
    expect(await db.contacts.toArray()).toEqual([expect.objectContaining({ name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', marketingConsent: 'unknown' })]);
    expect((await db.enquiries.toArray())[0].chat!.map((l) => [l.from, l.name, l.text])).toEqual([['them', 'Pat Jones', 'Do you deliver?'], ['us', 'Terry', 'We do'], ['them', 'Pat Jones', 'Lovely']]);
  });

  it('keeps messages that arrive together, and only one of a message sent twice', async () => {
    const f = await make(), a = await r.agent(), c = await r.start(f.id), v = await r.visitor(f.id, c);
    const same = word('again');
    await Promise.all([...Array(8)].map((_, i) => r.desk.said(i % 2 ? v : a, word(`m${i}`, { chat: c.id }))));
    await r.desk.said(v, same); await r.desk.said(v, same);
    expect((await r.agent()).last('all').chats[0].lines).toHaveLength(10);
  });

  it('offers chat only while somebody is here, and notices a dead connection', async () => {
    const f = await make(), open = async () => /"open":true/.test(await (await r.call(`/c/${f.id}/widget.js`)).text());
    expect(await open()).toBe(false);
    const a = await r.agent();
    expect(await open()).toBe(true);
    r.pass(120_000, [a]); r.pass(140_000);
    expect(await open()).toBe(true);
    r.pass(20_000);
    expect(await open()).toBe(false);
    r.pass(0, [a]);
    await r.drop(a);
    expect(await open()).toBe(false);
  });

  it('never loses a first message when everybody has just left', async () => {
    const f = await make();
    expect(await r.start(f.id)).toMatchObject({ status: 200, missed: true });
    expect(await collectEnquiries(via)).toBe(1);
    expect((await db.enquiries.toArray())[0].chat![0].text).toBe('Do you deliver?');
  });

  it('tells a visitor when the last person leaves, and when somebody comes back', async () => {
    const f = await make(), a = await r.agent(), b = await r.agent(), v = await r.visitor(f.id, await r.start(f.id));
    await r.drop(a);
    expect(v.last('here').here).toBe(true);
    await r.drop(b);
    expect(v.last('here').here).toBe(false);
    await r.agent();
    expect(v.last('here').here).toBe(true);
  });

  it('survives moving to another page, and ends when they don’t come back', async () => {
    const f = await make(), a = await r.agent(), c = await r.start(f.id), v = await r.visitor(f.id, c);
    await r.drop(v);
    expect(a.last('gone').gone).toBe(true);
    r.pass(GONE_MS - 1000, [a]); await r.desk.tick();
    const back = await r.visitor(f.id, c);
    expect([a.last('gone').gone, back.last('all').lines.length]).toEqual([false, 1]);
    await r.drop(back);
    expect(r.wake()).not.toBeNull();
    r.pass(GONE_MS, [a]); await r.desk.tick();
    expect([r.count('ch:'), r.count('fm:')]).toEqual([0, 1]);
    const late = await r.visitor(f.id, c);
    expect([late.last('ended'), late.shut]).toEqual([{ t: 'ended' }, true]);
  });

  it('ends one that’s gone quiet, or gone on too long', async () => {
    const f = await make(), a = await r.agent(), c = await r.start(f.id);
    await r.visitor(f.id, c);
    r.pass(IDLE_MS, [a]); await r.desk.tick();
    expect(r.count('ch:')).toBe(0);
    const d = await r.start(f.id); await r.visitor(f.id, d);
    for (let i = 1; i < MAX_LINES; i++) await r.desk.said(a, word('x', { chat: d.id }));
    expect([r.count('ch:'), r.count('fm:')]).toEqual([0, 2]);
  });
});

describe('what a stranger can’t do', () => {
  it('connect as the business, reuse its pass, or read someone else’s chat', async () => {
    const f = await make();
    expect((await r.call('/chats/ticket', { method: 'POST', headers: { authorization: 'Bearer no' } })).status).toBe(401);
    expect(await r.join('/chats/socket', 'pull')).toBe(401);
    const t = await r.ticket();
    expect(await r.join('/chats/socket', t)).toBeInstanceOf(Sock);
    expect(await r.join('/chats/socket', t)).toBe(401);
    const old = await r.ticket(); r.pass(61_000);
    expect(await r.join('/chats/socket', old)).toBe(401);
    await r.agent();
    const one = await r.start(f.id), two = await r.start(f.id);
    expect(await r.join(`/c/${f.id}/socket`, `${one.id}.${two.secret}`)).toBe(401);
    const v = await r.visitor(f.id, one);
    // Naming another chat, or claiming to be the business, changes nothing.
    await r.desk.said(v, word('hi', { chat: two.id, name: 'The boss', from: 'us' }));
    const all = (await r.agent()).last('all').chats;
    expect(all.find((c: any) => c.id === two.id).lines).toHaveLength(1);
    expect(all.find((c: any) => c.id === one.id).lines[1]).toMatchObject({ from: 'them', name: 'Pat Jones' });
  });

  it('flood it', async () => {
    const f = await make(), a = await r.agent(), v = await r.visitor(f.id, await r.start(f.id));
    for (let i = 0; i < PER_MINUTE + 5; i++) await r.desk.said(v, word('x'));
    expect([v.last('slow'), v.got.filter((m) => m.t === 'line').length]).toEqual([{ t: 'slow' }, PER_MINUTE]);
    r.pass(61_000, [a]);
    await r.desk.said(v, word('x'));
    expect(v.got.filter((m) => m.t === 'line')).toHaveLength(PER_MINUTE + 1);
    await r.desk.said(v, 'x'.repeat(9000));
    expect(v.shut).toBe(true);
    for (let i = 1; i < PER_ADDRESS; i++) await r.start(f.id);
    expect((await r.start(f.id)).status).toBe(429);
    for (let i = r.count('ch:'); i < MAX_OPEN; i++) await r.start(f.id, { ip: `10.0.0.${i}`, wait: 2000 });
    expect(await r.start(f.id, { ip: '10.1.0.1' })).toMatchObject({ missed: true });
    expect([r.count('ch:'), r.count('fm:')]).toEqual([MAX_OPEN, 1]);
  });

  it('start without the page, twice, with nonsense, or once chat is off', async () => {
    const f = await make(); await r.agent();
    expect((await r.start(f.id, { token: 'x' })).status).toBe(400);
    const swapped = (await r.start(f.id, { wait: 1000 })).token;
    expect((await r.start(f.id, { token: swapped })).id).toBeTruthy();
    expect((await r.start(f.id, { token: swapped })).status).toBe(409);
    for (const extra of [{ email: 'no' }, { name: '' }, { message: ' ' }, { name: { a: 1 } }]) expect((await r.start(f.id, { extra })).status).toBe(400);
    for (const body of ['', 'null', '[]', '7']) expect((await r.call(`/c/${f.id}/start`, { method: 'POST', body })).status).toBe(400);
    expect((await r.start(f.id, { extra: { website: 'x' } })).missed).toBe(true);
    expect([r.count('ch:'), r.count('fm:')]).toEqual([1, 0]);
    await publishForm({ ...f, chat: undefined }, via);
    expect((await r.start(f.id, { ip: '10.0.0.9' })).status).toBe(404);
    expect((await db.webForms.get(f.id))!.chat).toBeUndefined();
  });

  it('put code in the page, the button or the website’s snippet', async () => {
    const x = '</script><script>alert(1)</script>', { form } = cleanForm({ ...newWebForm(x), chat: true, title: x });
    const page = renderChat(form, { id: 'i', open: true, token: x, nonce: 'n', embed: true }), button = widgetScript(form, { id: 'i', open: true, origin: 'https://relay.test' });
    expect(page.match(/<script/g)).toHaveLength(1);
    expect(button).not.toMatch(/<\/?script/);
    expect(() => new Function(button)).not.toThrow();
    expect(() => new Function(page.match(/<script nonce="n">([\s\S]*)<\/script>/)![1])).not.toThrow();
    const f = await make(), res = await r.call(`/c/${f.id}?embed=1`);
    expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'; script-src 'nonce-\w+'.*frame-ancestors \*/);
    expect((await r.call(`/c/${f.id}`)).headers.get('content-security-policy')).toMatch(/frame-ancestors 'none'/);
    expect(chatCode(f)).toBe(`<script src="https://relay.test/c/${f.id}/widget.js" async></script>`);
  });
});

describe('in Biscuit', () => {
  const chat = (over: object = {}) => ({ id: 'c1', form: 'f', name: 'Pat', email: 'p@example.com', startedAt: new Date().toISOString(), gone: false, lines: [{ id: 'l1', from: 'them', name: 'Pat', text: 'Hi', at: new Date().toISOString() }], ...over });

  it('says so when the relay is too old for chat', async () => {
    const old = (async () => new Response('{"published":true}')) as unknown as typeof fetch;
    await expect(publishForm({ ...newWebForm('Oak'), chat: true }, old)).rejects.toThrow(/older version without live chat/);
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
    goHere('Terry');
    await vi.waitFor(() => expect(chatState()).toMatchObject({ status: 'off', problem: expect.stringMatching(/Deploy it again/) }));
  });

  it('shows a reply once, as sending until the relay has it', () => {
    hear(JSON.stringify({ t: 'all', chats: [chat()] }));
    expect(waiting(chatState().chats[0])).toBe(true);
    say('c1', ' Hello ');
    const [l] = chatState().sending.c1;
    for (let i = 0; i < 2; i++) hear(JSON.stringify({ t: 'line', chat: 'c1', line: l }));
    expect([chatState().sending.c1, chatState().chats[0].lines.map((x) => x.text)]).toEqual([[], ['Hi', 'Hello']]);
    expect(waiting(chatState().chats[0])).toBe(false);
  });

  it('switches off someone who isn’t answering', () => {
    hear(JSON.stringify({ t: 'all', chats: [chat()] }));
    checkMissed(Date.now() + 170_000);
    expect(chatState().status).toBe('here');
    checkMissed(Date.now() + 190_000);
    expect(chatState()).toMatchObject({ status: 'off', problem: expect.stringMatching(/nobody answered/) });
  });

  it('checks a conversation again when it’s collected', async () => {
    const e = await receive({ id: 'e1', receivedAt: new Date().toISOString(), body: JSON.stringify({ form: newWebForm('x').id, answers: [{ key: 'name', label: 'Name', value: 'A' }, { key: 'email', label: 'Email', value: 'a@example.com' }], chat: [null, 7, { from: 'us', name: 'x'.repeat(99), text: 'a\u202eb', at: 'bad' }, { from: 'boss', name: 'Forged', text: 'y'.repeat(5000), at: 0 }] }) });
    expect(e!.chat).toEqual([{ id: '0', from: 'us', name: 'x'.repeat(40), text: 'ab', at: '' }, expect.objectContaining({ id: '1', from: 'them', name: 'A', text: 'y'.repeat(1000) })]);
  });
});
