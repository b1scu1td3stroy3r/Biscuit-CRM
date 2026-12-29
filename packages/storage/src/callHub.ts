// packages/storage/src/callHub.ts
//
// The one call this browser can be in, kept here rather than in a screen so it
// carries on while someone moves around Biscuit. calls.ts does the connecting.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { Call, callsNow, cleanSignal, Heard, Line, OnCall, Person, Signal, StoredSignal } from './calls';
import { callServers, onCallSignal, passSignal } from './chatBots';
import { Chat, roomFor, sendMessage } from './messageStore';
import { openWith, sealFor } from './sync/privateChannels';
import { syncClosely, syncSoon } from './sync/teamSync';
import type { EmployeeProfile } from './db';
import type { Ref } from './workBoards';

export interface Hub {
  call: { id: string; room: string; people: Person[]; startedAt: number } | null;
  mine: Partial<Record<Line, MediaStream>>;
  muted: boolean;
  problem: string;
  /** Joining: the browser may be asking to use the microphone. */
  busy: boolean;
  /** Whether calls can get between networks that block direct ones. */
  relayed: boolean;
  /** Signals that came through the relay, ahead of the storage. */
  quick: Heard[];
}
let hub: Hub = { call: null, mine: {}, muted: false, problem: '', busy: false, relayed: false, quick: [] };
let call: Call | null = null, stops: (() => void)[] = [];
const listeners = new Set<() => void>();
const set = (p: Partial<Hub>) => { hub = { ...hub, ...p }; listeners.forEach((l) => l()); };
export const getHub = () => hub;
export const onHub = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const show = () => { if (call && !call.done) set({ call: { id: call.id, room: call.room, people: call.people, startedAt: hub.call?.startedAt ?? Date.now() } }); };

/** Everything heard, whichever way it came. */
export function allHeard(chat: Chat, h: Hub = hub): Heard[] {
  const had = new Set(chat.signals.map((s) => s.id));
  return [...chat.signals, ...h.quick.filter((q) => !had.has(q.id))];
}
export const goingOn = (chat: Chat, h: Hub = hub): OnCall[] => callsNow(allHeard(chat, h));

async function send(room: string, s: Signal): Promise<void> {
  const { channelId, secret } = await roomFor(room), base = { id: newRecordId(), channelId, at: new Date().toISOString() };
  const row: StoredSignal = secret ? { ...base, ...(await sealFor(secret, 'signal', base, { s })) } : { ...base, s };
  passSignal(JSON.stringify(row));
  // Our own, so calls shown here are right straight away.
  set({ quick: [...hub.quick, { id: row.id, room, at: row.at, s }].slice(-300) });
  await db.chatSignals.add(row);
  syncSoon(0);
}

/** One from the relay. It has to open with this person's keys, like one from the storage. */
async function hearQuick(d: string): Promise<void> {
  let x: any; try { x = JSON.parse(d); } catch { return; }
  if (!x || typeof x.id !== 'string' || typeof x.channelId !== 'string' || typeof x.at !== 'string' || Number.isNaN(Date.parse(x.at)) || hub.quick.some((q) => q.id === x.id)) return;
  let room = x.channelId, plain = x;
  if (x.kid) {
    const r = (await db.chatRooms.toArray()).find((y) => y.channelId === x.channelId && Object.hasOwn(y.keys, x.kid));
    if (!r || r.removed) return;
    plain = await openWith(r, 'signal', x); room = r.id;
  } else if (await db.chatRooms.filter((r) => r.channelId === x.channelId).count()) return; // a private channel's are never sent open
  const s = cleanSignal(plain?.s);
  if (!s) return;
  const h = { id: x.id, room, at: x.at, s };
  set({ quick: [...hub.quick, h].slice(-300) });
  call?.hear(h);
}
export const startCallHub = (): (() => void) => {
  const off = onCallSignal((d) => { void hearQuick(d).catch(() => {}); });
  const bye = () => { call?.leave(); };
  addEventListener('pagehide', bye);
  // Signals mean nothing once a call's over. Everyone clears up their own.
  const tidy = setInterval(() => { void db.chatSignals.filter((s: any) => !s.synced && Date.parse(s.at) < Date.now() - 86_400_000).delete().catch(() => {}); }, 3_600_000);
  return () => { off(); clearInterval(tidy); removeEventListener('pagehide', bye); hangUp(); };
};
/** Passes on what's come through the storage. */
export const hearAll = (chat: Chat) => { if (call) for (const h of chat.signals) call.hear(h); };

const why = (e: any, what: string) => (e?.name === 'NotAllowedError' ? `Your browser won’t let Biscuit CRM use ${what}. Allow it from the icon beside the address, then try again.` : e?.name === 'NotFoundError' ? `This computer doesn’t seem to have ${what === 'the microphone' ? 'a microphone' : 'a camera'}.` : e?.name === 'NotReadableError' ? `Another program is using ${what}.` : `Biscuit CRM couldn’t use ${what}.`);

/** Joins a call, or starts one. Without a microphone people can still listen. */
export async function enter(me: Ref, profile: EmployeeProfile, room: string, on: OnCall | null): Promise<void> {
  if (hub.busy) return;
  if (call) { if (call.room === room && (!on || on.call === call.id)) return; hangUp(); }
  if (typeof RTCPeerConnection === 'undefined') { set({ problem: 'This browser can’t make calls. Use Chrome, Edge, Firefox or Safari.' }); return; }
  set({ busy: true, problem: '' });
  try {
    await roomFor(room);
    const [mic, ice] = await Promise.all([navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((e) => { set({ problem: `${why(e, 'the microphone')} You can still listen.` }); return null; }), callServers()]);
    const c: Call = new Call(on?.call ?? crypto.randomUUID(), room, me, {
      connect: () => new RTCPeerConnection({ iceServers: ice.servers }),
      stream: (t) => new MediaStream([t]),
      send: (s) => { void send(room, s).catch((e) => set({ problem: e?.message || 'That didn’t send.' })); },
      changed: () => { if (call === c) show(); },
    });
    call = c;
    set({ call: { id: c.id, room, people: [], startedAt: Date.now() }, mine: {}, muted: false, relayed: ice.relayed });
    if (mic) { const t = mic.getAudioTracks()[0]; await c.put('mic', t); t.onended = () => { if (call === c) { void c.put('mic', null); set({ problem: 'Your microphone was unplugged.' }); } }; set({ mine: { mic } }); }
    // Set-up goes back and forth, so look often until it's settled.
    let fast: (() => void) | null = syncClosely(3000);
    const timer = setInterval(() => {
      if (call !== c) return;
      const settling = c.people.some((p) => p.state === 'connecting') || !c.people.length;
      if (settling && !fast) fast = syncClosely(3000);
      if (!settling && fast) { fast(); fast = syncClosely(15_000); }
      if (c.tick() === 'alone') { hangUp(); set({ problem: 'Nobody joined, so the call ended.' }); }
    }, 5000);
    stops = [() => clearInterval(timer), () => fast?.()];
    await c.join(on?.people ?? []);
    if (!on) await sendMessage(profile, room, '', { call: c.id });
  } catch (e: any) { hangUp(); set({ problem: e?.message || 'The call couldn’t start.' }); } finally { set({ busy: false }); }
}
export function hangUp(): void {
  stops.forEach((f) => f()); stops = [];
  Object.values(hub.mine).forEach((s) => s?.getTracks().forEach((t) => { t.onended = null; t.stop(); }));
  const c = call; call = null;
  c?.leave();
  set({ call: null, mine: {}, muted: false });
}
export function mute(muted: boolean) { call?.mute(muted); set({ muted }); }
export const clearProblem = () => set({ problem: '' });

/** Turns the camera or screen on or off. */
export async function toggle(line: 'camera' | 'screen'): Promise<void> {
  const c = call;
  if (!c) return;
  const off = async () => { const s = hub.mine[line]; s?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); const { [line]: _gone, ...rest } = hub.mine; set({ mine: rest }); await c.put(line, null); };
  if (hub.mine[line]) return off();
  set({ problem: '' });
  try {
    const s = line === 'camera' ? await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } } }) : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10 } } });
    const t = s.getVideoTracks()[0];
    if (call !== c) return t.stop();
    if (line === 'screen') t.contentHint = 'detail'; // text has to be readable
    t.onended = () => { if (call === c) void off(); }; // the browser's own "stop sharing"
    set({ mine: { ...hub.mine, [line]: s } });
    await c.put(line, t);
  } catch (e: any) { if (!(line === 'screen' && e?.name === 'NotAllowedError')) set({ problem: line === 'camera' ? why(e, 'the camera') : 'Biscuit CRM couldn’t share your screen. Phones can’t do this.' }); }
}
