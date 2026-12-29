// packages/storage/src/chatBots.ts
//
// The team's link to its relay, and bots: other programs that can say things
// in a channel and be asked things from one.
//
// Everyone in the team gets the relay's address and the team's key through team
// sync, which makes messages arrive in a second or two and calls connect sooner.
// That key opens nothing else on the relay (teamRelay.ts).
//
// A bot posts to the relay with its own token. A Biscuit with the relay's pull
// token collects what it said. When someone writes a bot's command, the computer
// that looks after the bot sends it on, signed, like a webhook.

import { db } from './db';
import { automationDevice } from './automationRunner';
import { newRecordId } from './contract/ids';
import { pullRelayEvents, RelayEvent, RelaySettings } from './edgeWorkerRelay';
import { BOT, cleanChannel, cleanRef, GENERAL, isBot, Message } from './messages';
import { addressProblem } from './outRelay';
import { loadRelaySettings } from './relayClient';
import { botToken } from './teamRelay';
import { onTeamSyncStatus, syncSoon } from './sync/teamSync';
import type { Ref } from './workBoards';
import { isSample, workspaceIsCurrent } from './workspace';

export interface RelayLink { id: 'relay'; kind: 'relay'; url: string; key: string; at: string; by: Ref }
export interface Bot {
  id: string;
  kind: 'bot';
  name: string;
  about?: string;
  /** The open channel it talks in. */
  room: string;
  /** What people type to ask it something, without the slash. */
  command?: string;
  /** Goes up when its token is changed. */
  turn: number;
  /** The computer that passes commands on. */
  host?: string;
  /** Commands from before this aren't passed on. */
  since?: string;
  off?: boolean;
  by: Ref;
  at: string;
}
/** An automation the whole team's computers can run (chatRules.ts). Never one that uses a private channel: its words would be readable here. */
export interface SharedRule { id: string; kind: 'rule'; when: unknown; then: unknown; enabled: boolean; since?: string; /** The computer that switched it on, which goes first. */ host?: string; by: Ref; at: string }
/** How long messages are kept, in days (chatKeep.ts). 0 is for good. */
export interface KeepFor { id: 'keep'; kind: 'keep'; days: number; rooms: Record<string, number>; by: Ref; at: string }
export const KEEP_DAYS = [0, 30, 90, 180, 365, 730, 2190];
export type Shared = RelayLink | Bot | SharedRule | KeepFor;
export const COMMAND = /^[a-z][a-z0-9-]{1,30}$/;

export function cleanShared(v: any): Shared | null {
  const by = cleanRef(v?.by) ?? { id: '', name: 'Someone' };
  if (v?.id === 'relay' && v.kind === 'relay') return typeof v.url === 'string' && /^https:\/\/[\w.-]+$/.test(v.url) && /^[0-9a-f]{64}$/.test(v.key) ? { id: 'relay', kind: 'relay', url: v.url, key: v.key, at: String(v.at), by } : null;
  if (v?.id === 'keep' && v.kind === 'keep') return { id: 'keep', kind: 'keep', days: KEEP_DAYS.includes(v.days) ? v.days : 0, rooms: Object.fromEntries(Object.entries(v.rooms && typeof v.rooms === 'object' ? v.rooms : {}).filter(([k, d]) => k.length <= 100 && KEEP_DAYS.includes(d as number)).slice(0, 500)) as Record<string, number>, by, at: String(v.at) };
  if (v?.kind === 'rule') return typeof v.id === 'string' && /^[0-9a-f-]{36}$/.test(v.id) && v.when && v.then ? { id: v.id, kind: 'rule', when: v.when, then: v.then, enabled: v.enabled === true, since: typeof v.since === 'string' ? v.since : undefined, host: typeof v.host === 'string' ? v.host : undefined, by, at: String(v.at) } : null;
  if (v?.kind !== 'bot' || typeof v.id !== 'string' || !/^[0-9a-f-]{36}$/.test(v.id) || typeof v.name !== 'string' || typeof v.room !== 'string') return null;
  return { id: v.id, kind: 'bot', name: v.name.slice(0, 60), about: typeof v.about === 'string' ? v.about.slice(0, 200) : undefined, room: v.room, command: COMMAND.test(v.command) ? v.command : undefined, turn: Number.isInteger(v.turn) && v.turn > 0 ? v.turn : 1, host: typeof v.host === 'string' ? v.host : undefined, since: typeof v.since === 'string' ? v.since : undefined, off: v.off === true || undefined, by, at: String(v.at) };
}

// ---------------------------------------------------------------- the link

type Hear = (d: string) => void;
let ws: WebSocket | null = null, wanted = '', pause = 1000, run = 0;
let retry: ReturnType<typeof setTimeout> | undefined, ping: ReturnType<typeof setInterval> | undefined;
let heard = true;
const hearing = new Set<Hear>(), watching = new Set<() => void>();
export const linked = () => ws?.readyState === 1;
export const onLink = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };
export const onCallSignal = (f: Hear) => { hearing.add(f); return () => { hearing.delete(f); }; };
const tellAll = () => watching.forEach((f) => f());
export function passSignal(d: string): boolean {
  if (!linked()) return false;
  ws!.send(JSON.stringify({ t: 'call', d }));
  return true;
}

async function connect(l: RelayLink): Promise<void> {
  const me = ++run;
  try {
    const res = await fetch(`${l.url}/team/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${l.key}` } });
    if (me !== run) return;
    // An older relay, or a key that's been changed: asking again every minute won't help, so slow right down.
    if (res.status === 404 || res.status === 401) { pause = 600_000; throw new Error(); }
    if (!res.ok) throw new Error();
    const { ticket } = await res.json();
    if (me !== run) return;
    const s = new WebSocket(`${l.url.replace(/^https/, 'wss')}/team/socket`, ['biscuit', String(ticket)]);
    s.onopen = () => { if (me !== run) return s.close(); ws = s; pause = 1000; heard = true; tellAll(); syncSoon(0); };
    s.onmessage = (e) => {
      if (me !== run) return;
      heard = true;
      if (e.data === 'pong') return;
      let m: any; try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m?.t === 'bell') { syncSoon(150); void collectBots().catch(() => {}); }
      if (m?.t === 'call' && typeof m.d === 'string') hearing.forEach((f) => f(m.d));
    };
    s.onclose = () => { if (me === run) again(l); };
    clearInterval(ping);
    ping = setInterval(() => { if (me !== run) return; if (!heard) { s.onclose = null; s.close(); return again(l); } heard = false; if (s.readyState === 1) s.send('ping'); }, 30_000);
  } catch { if (me === run) again(l); }
}
function again(l: RelayLink) {
  clearInterval(ping); clearTimeout(retry);
  ws = null; tellAll();
  retry = setTimeout(() => void connect(l), pause);
  pause = Math.min(pause * 2, 600_000);
}
function stopLink() { run++; clearInterval(ping); clearTimeout(retry); ws?.close(); ws = null; wanted = ''; tellAll(); }

/** Connects to the team's relay if there is one, and rings the others when something's been sent. Returns how to stop. */
export function startLink(): () => void {
  const look = async () => {
    const l = isSample() || !workspaceIsCurrent() ? null : cleanShared(await db.chatShared.get('relay')) as RelayLink | null;
    const now = l ? `${l.url} ${l.key}` : '';
    if (now === wanted) return;
    stopLink(); wanted = now; pause = 1000;
    if (l) void connect(l);
  };
  void look();
  const timer = setInterval(() => void look(), 20_000);
  let last = '';
  const off = onTeamSyncStatus((s) => { if (s.lastSent && s.lastSent.at !== last) { last = s.lastSent.at; if (linked()) ws!.send('{"t":"bell"}'); } });
  return () => { clearInterval(timer); off(); stopLink(); };
}

/** Gives the whole team the quicker connection. Needs the relay's pull token, so only a computer that's connected to it can. */
export async function shareRelay(by: Ref, f: typeof fetch = (u, o) => fetch(u, o)): Promise<{ calls: boolean }> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first, in Phone → Settings.');
  const url = new URL(s.url).origin;
  let res: Response;
  try { res = await f(`${url}/team/key`, { headers: { Authorization: `Bearer ${s.pullToken}` } }); } catch { throw new Error('Your relay couldn’t be reached.'); }
  if (res.status === 404) throw new Error('Your relay is from before this was added. Deploy it again, then try again.');
  if (!res.ok) throw new Error(res.status === 401 ? 'Your relay refused its token. Connect it again.' : `Your relay had a problem (${res.status}).`);
  const { key, calls } = await res.json();
  const row = cleanShared({ id: 'relay', kind: 'relay', url, key, at: new Date().toISOString(), by });
  if (!row) throw new Error('Your relay’s answer didn’t make sense. Deploy it again.');
  await db.chatShared.put({ ...row, syncId: 'chat-relay' } as any);
  return { calls: !!calls };
}
export const unshareRelay = () => db.chatShared.delete('relay');

/** Passes for the call relay, if the business has one. */
export async function callServers(f: typeof fetch = (u, o) => fetch(u, o)): Promise<{ servers: RTCIceServer[]; relayed: boolean }> {
  const plain = { servers: [{ urls: 'stun:stun.cloudflare.com:3478' }], relayed: false };
  const l = cleanShared(await db.chatShared.get('relay')) as RelayLink | null;
  if (!l) return plain;
  try {
    const res = await f(`${l.url}/team/turn`, { method: 'POST', headers: { Authorization: `Bearer ${l.key}` }, signal: AbortSignal.timeout(6000) });
    const { iceServers } = await res.json();
    const good = (Array.isArray(iceServers) ? iceServers : []).filter((x: any) => [x?.urls].flat().every((u) => typeof u === 'string' && /^(stun|turns?):/.test(u)));
    return good.length ? { servers: good, relayed: good.some((x: any) => x.credential) } : plain;
  } catch { return plain; }
}

// ---------------------------------------------------------------- bots

/** Where commands go, and the secret that signs them. On the computer that looks after the bot, and nowhere else. */
export const BOT_KEYS = 'biscuit_chat_bot_keys';
interface BotKey { url: string; secret: string; seen: string[]; log: { at: string; text: string; bad?: boolean }[]; tries: Record<string, number> }
const keys = async (): Promise<Record<string, BotKey>> => ((await db.settings.get(BOT_KEYS))?.value as Record<string, BotKey>) ?? {};
export const botKey = async (id: string): Promise<BotKey | null> => { const k = await keys(); return Object.hasOwn(k, id) ? k[id] : null; };
const setKey = (id: string, k: BotKey | null) => db.transaction('rw', db.settings, async () => { const { [id]: _was, ...rest } = await keys(); await db.settings.put({ key: BOT_KEYS, value: k ? { ...rest, [id]: k } : rest, updatedAt: new Date().toISOString() } as any); });
const secretFor = () => `whsec_${Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

export const BUILT_IN = ['help', 'invoice', 'owed', 'customer', 'jobs', 'stock', 'ticket', 'off', 'task'];
export async function saveBot(by: Ref, d: { id?: string; name: string; about?: string; room: string; command?: string; url?: string }): Promise<string> {
  const name = d.name.trim().slice(0, 60), command = d.command?.trim().toLowerCase().replace(/^\//, '') || undefined, url = d.url?.trim() || undefined;
  if (!name) throw new Error('Give the bot a name.');
  if (command && !COMMAND.test(command)) throw new Error('A command is one word: letters, numbers and dashes.');
  if (command && BUILT_IN.includes(command)) throw new Error(`Biscuit CRM already answers /${command}. Choose another word.`);
  if (command && !url) throw new Error('Add the address to send commands to.');
  const relay = loadRelaySettings();
  if (url) { const wrong = addressProblem(url, relay ? new URL(relay.url).hostname : ''); if (wrong) throw new Error(wrong); }
  if (d.room !== GENERAL && cleanChannel(await db.chatChannels.get(d.room))?.outside !== undefined) throw new Error('Bots can’t be in a channel you share with a customer or supplier.');
  if (d.room !== GENERAL && !(await db.chatChannels.get(d.room))) throw new Error('Bots can only be in channels the whole team can read.');
  const all = (await db.chatShared.toArray()).map(cleanShared);
  if (command && all.some((b) => b?.kind === 'bot' && b.id !== d.id && b.command === command)) throw new Error('Another bot already answers that.');
  const was = d.id ? all.find((b): b is Bot => b?.kind === 'bot' && b.id === d.id) : undefined, id = was?.id ?? newRecordId(), at = new Date().toISOString();
  const had = await botKey(id);
  if (command) await setKey(id, { seen: [], log: [], tries: {}, ...had, url: url!, secret: had && had.url === url ? had.secret : secretFor() });
  else await setKey(id, null);
  await db.chatShared.put({ ...was, id, kind: 'bot', name, about: d.about?.trim().slice(0, 200) || undefined, room: d.room, command, turn: was?.turn ?? 1, host: command ? automationDevice() : undefined, since: command ? (was?.command === command && was.since) || at : undefined, by: was?.by ?? by, at } as any);
  return id;
}
export async function removeBot(id: string): Promise<void> { await setKey(id, null); await db.chatShared.delete(id); }
/** The old token stops working as soon as colleagues have synced. */
export async function newToken(id: string): Promise<void> { const b = cleanShared(await db.chatShared.get(id)); if (b?.kind === 'bot') await db.chatShared.update(id, { turn: b.turn + 1 } as any); }
/** What another program needs in order to post. Only a computer with the relay's keys can work it out. */
export async function howToPost(b: Bot, s: RelaySettings | null = loadRelaySettings()): Promise<{ url: string; token: string } | null> {
  return s ? { url: `${new URL(s.url).origin}/bot/${b.id}${b.turn > 1 ? `?v=${b.turn}` : ''}`, token: await botToken(s.storageKey, b.id, b.turn) } : null;
}

/** One thing a bot said. It's dropped if the bot's gone, been switched off or had its token changed. */
export async function receivePost(e: RelayEvent): Promise<void> {
  let m: any; try { m = JSON.parse(e.body); } catch { return; }
  const b = cleanShared(await db.chatShared.get(String(m?.bot)));
  if (b?.kind !== 'bot' || b.off || m.turn !== b.turn || typeof m.text !== 'string') return;
  const { sayAs } = await import('./messageStore');
  // A reply goes under the message it answers, if that's in the bot's own channel.
  const to = typeof m.reply_to === 'string' ? await db.chatMessages.get(m.reply_to) : undefined;
  await sayAs(b, b.room, m.text, `bot-${e.id}`, { at: e.receivedAt, ...(to && to.channelId === b.room ? { replyTo: to.replyTo ?? to.id } : {}) }).catch((x) => { if (!/no longer exists|closed|can’t write to customers/.test(String(x?.message))) throw x; });
}
let collecting = false;
export async function collectBots(f: typeof fetch = (u, o) => fetch(u, o)): Promise<number> {
  const s = loadRelaySettings();
  if (!s || collecting || isSample() || !workspaceIsCurrent() || !(await db.chatShared.filter((x) => x.kind === 'bot').count())) return 0;
  collecting = true;
  try { const n = await pullRelayEvents(s, receivePost, f, 'botposts'); if (n) syncSoon(100); return n; } finally { collecting = false; }
}

/** Sends new commands on to the bots this computer looks after. */
export async function passCommands(messages: Message[], channelName: (room: string) => string, f?: typeof fetch): Promise<number> {
  if (isSample() || !workspaceIsCurrent()) return 0;
  const { passOn } = await import('./webhookSender');
  let sent = 0;
  for (const b of (await db.chatShared.toArray()).map(cleanShared)) {
    if (b?.kind !== 'bot' || !b.command || b.off || b.host !== automationDevice()) continue;
    const k = await botKey(b.id);
    if (!k) continue;
    const starts = `/${b.command}`;
    for (const m of messages) {
      const first = m.text.split(/\s/, 1)[0].toLowerCase();
      if (m.room !== b.room || first !== starts || isBot(m.by) || m.at < b.since! || k.seen.includes(m.id)) continue;
      const id = crypto.randomUUID(), body = JSON.stringify({ id, event: 'message.command', created: new Date().toISOString(), data: { command: b.command, text: m.text.slice(starts.length).trim(), message_id: m.id, channel: channelName(m.room), from: m.by.name } });
      const r = await passOn({ url: k.url, secret: k.secret }, id, 'message.command', body, f), ok = r.status >= 200 && r.status < 300;
      const tries = (k.tries[m.id] ?? 0) + 1, over = ok || tries >= 5 || (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429);
      if (over) { k.seen = [...k.seen, m.id].slice(-500); delete k.tries[m.id]; } else k.tries[m.id] = tries;
      k.log = [{ at: new Date().toISOString(), text: ok ? `Sent “${m.text.slice(0, 60)}”` : `${r.why}${over ? '. Given up.' : '. Trying again.'}`, ...(ok ? {} : { bad: true }) }, ...k.log].slice(0, 20);
      await setKey(b.id, k);
      if (ok) sent++;
    }
  }
  return sent;
}
export const botRef = (b: Pick<Bot, 'id' | 'name'>): Ref => ({ id: `${BOT}${b.id}`, name: b.name });
