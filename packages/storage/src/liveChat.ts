// packages/storage/src/liveChat.ts
//
// Biscuit's side of live chat: a connection to the business's relay
// (chatRelay.ts) while somebody has said they're here to answer. Chats live on
// the relay until they end, then come in as enquiries (webFormStore.ts), so
// nothing here is saved.

import type { AgentChat } from './chatRelay';
import { loadRelaySettings } from './relayClient';
import { collectEnquiries } from './webFormStore';
import { type ChatLine, needsPerson } from './webForms';
import { isSample, workspaceIsCurrent } from './workspace';

export type Sending = ChatLine & { chat: string };
export interface ChatState {
  /** Off, or on its way, or visitors can see somebody's here. */
  status: 'off' | 'connecting' | 'here';
  chats: AgentChat[];
  /** Sent, but not confirmed by the relay yet. */
  sending: Sending[];
  problem: string;
}

const PING_MS = 30_000, MISSED_MS = 3 * 60_000;
const HERE = 'biscuit_chat_here';
export const waiting = (c: Pick<AgentChat, 'lines'>) => needsPerson(c.lines);
const unanswered = (c: AgentChat) => waiting(c) && c.lines.every((l) => l.from === 'them' || l.auto);
/** When they began waiting for a person: from the start, or since an automatic reply stopped being enough. */
const since = (c: AgentChat) => { const i = c.lines.map((l) => l.auto === 'answer').lastIndexOf(true); return Date.parse(i < 0 ? c.startedAt : c.lines[i + 1]?.at || c.startedAt); };

let state: ChatState = { status: 'off', chats: [], sending: [], problem: '' };
const listeners = new Set<() => void>();
const set = (p: Partial<ChatState>) => { state = { ...state, ...p }; listeners.forEach((f) => f()); };
export const chatState = () => state;
export const onChat = (f: () => void) => { listeners.add(f); return () => void listeners.delete(f); };

let ws: WebSocket | null = null, name = '', run = 0, pause = 1000;
let ping: ReturnType<typeof setInterval> | undefined, retry: ReturnType<typeof setTimeout> | undefined;
let heard = true;
let onNew: (c: AgentChat, text: string, first: boolean) => void = () => {};

/** Called for a new chat, and for each thing a visitor says. */
export const whenSaid = (f: typeof onNew) => { onNew = f; };
const remember = (on: boolean) => { try { on ? sessionStorage.setItem(HERE, '1') : sessionStorage.removeItem(HERE); } catch {} };
/** Whether this tab was answering chats before it was reloaded. */
export const wasHere = () => { try { return sessionStorage.getItem(HERE) === '1'; } catch { return false; } };

function stop() {
  run++;
  clearInterval(ping); clearTimeout(retry);
  const old = ws;
  ws = null;
  old?.close();
}

export function goAway(problem = ''): void {
  stop();
  remember(false);
  set({ status: 'off', chats: [], sending: [], problem });
}

export function goHere(as: string): void {
  name = as;
  if (state.status !== 'off') return;
  if (isSample()) return set({ problem: 'This is the sample business, so it can’t take real chats.' });
  remember(true);
  pause = 1000;
  set({ status: 'connecting', problem: '' });
  void connect();
}
/** The screen has gone, by locking or signing out. Coming back to it picks up where it was. */
export function stepOut(): void {
  stop();
  set({ status: 'off', chats: [], sending: [] });
}
export const answerAs = (as: string) => { name = as; };

async function connect(): Promise<void> {
  const s = loadRelaySettings(), me = ++run;
  if (!s) return goAway('Connect your relay first.');
  if (!workspaceIsCurrent()) return goAway();
  const base = s.url.replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/chats/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${s.pullToken}` } });
    if (me !== run) return;
    if (res.status === 404) return goAway('Your relay is an older version without live chat. Deploy it again, then try again.');
    if (res.status === 401) return goAway('The relay refused the pull token.');
    if (!res.ok) throw new Error();
    const { ticket } = await res.json();
    if (me !== run) return;
    open(new WebSocket(`${base.replace(/^http/, 'ws')}/chats/socket`, ['biscuit', String(ticket)]), me);
  } catch {
    if (me === run) again();
  }
}

/** Keeps trying: someone who's said they're here shouldn't quietly stop being. */
function again() {
  clearInterval(ping); clearTimeout(retry);
  ws = null;
  set({ status: 'connecting', problem: 'Biscuit CRM can’t reach your relay, so visitors can’t see you’re here. Trying again.' });
  retry = setTimeout(() => void connect(), pause);
  pause = Math.min(pause * 2, 60_000);
}

function open(socket: WebSocket, me: number) {
  ws = socket;
  heard = true;
  socket.onmessage = (e) => { if (me === run) { heard = true; if (e.data !== 'pong') hear(String(e.data)); } };
  socket.onclose = () => { if (me === run) again(); };
  ping = setInterval(() => {
    if (me !== run) return;
    // Nothing back since the last one: the connection is dead, even if the browser hasn't noticed.
    if (!heard) { socket.onclose = null; socket.close(); return again(); }
    heard = false;
    if (socket.readyState === 1) socket.send('ping');
    checkMissed();
  }, PING_MS);
}

/** Nobody has picked up: whoever said they were here isn't, so stop telling visitors they are. */
export function checkMissed(now = Date.now()): void {
  if (state.chats.some((c) => unanswered(c) && now - since(c) > MISSED_MS)) goAway('Someone waited 3 minutes for a chat and nobody answered, so you’ve been switched off. They’ve been told you’ll reply by email.');
}

const post = (l: Sending) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'say', chat: l.chat, id: l.id, text: l.text, name: l.name })); };

export function hear(data: string): void {
  if (!workspaceIsCurrent()) return goAway();
  let m: any;
  try { m = JSON.parse(data); } catch { return; }
  const change = (id: string, f: (c: AgentChat) => AgentChat) => set({ chats: state.chats.map((c) => (c.id === id ? f(c) : c)) });
  if (m.t === 'all') {
    const had = new Set(state.chats.map((c) => c.id));
    const chats: AgentChat[] = m.chats;
    pause = 1000;
    const sending = state.sending.filter((l) => chats.some((c) => c.id === l.chat && !c.lines.some((x) => x.id === l.id)));
    set({ status: 'here', chats, sending, problem: '' });
    sending.forEach(post);
    for (const c of chats) if (!had.has(c.id) && waiting(c)) onNew(c, c.lines[c.lines.length - 1].text, true);
    if ([...had].some((id) => !chats.some((c) => c.id === id))) void collectEnquiries().catch(() => {});
  }
  if (m.t === 'chat' && !state.chats.some((c) => c.id === m.chat.id)) {
    set({ chats: [...state.chats, m.chat] });
    onNew(m.chat, m.chat.lines[0].text, true);
  }
  if (m.t === 'gone') change(m.chat, (c) => ({ ...c, gone: m.gone }));
  if (m.t === 'line') {
    const l: ChatLine = m.line, c = state.chats.find((x) => x.id === m.chat);
    if (!c || c.lines.some((x) => x.id === l.id)) return;
    set({ sending: state.sending.filter((x) => x.id !== l.id) });
    change(m.chat, (x) => ({ ...x, lines: [...x.lines, l] }));
    if (l.from === 'them' || l.auto === 'handover') onNew(c, l.text, l.auto === 'handover');
  }
  if (m.t === 'ended') {
    set({ chats: state.chats.filter((c) => c.id !== m.chat), sending: state.sending.filter((x) => x.chat !== m.chat) });
    void collectEnquiries().catch(() => {}); // it's an enquiry now
  }
}

export function say(chat: string, text: string): void {
  const t = text.trim().slice(0, 1000);
  if (!t) return;
  const l: Sending = { chat, id: crypto.randomUUID(), from: 'us', name, text: t, at: new Date().toISOString() };
  set({ sending: [...state.sending, l] });
  post(l);
}

/** Returns false if there's no connection to end it on. */
export function endChat(chat: string): boolean {
  if (ws?.readyState !== 1) return false;
  ws.send(JSON.stringify({ t: 'end', chat }));
  return true;
}
