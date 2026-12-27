// packages/storage/src/calls.ts
//
// Calls between colleagues: voice, camera and screen, straight from one
// browser to another (WebRTC, always encrypted). Biscuit's servers aren't involved.
//
// Two browsers have to swap a description of themselves first. Those go the
// way messages do, through the business's storage (sealed, in a private channel),
// and through the relay as well if there is one, which is quicker. To keep it to
// two trips, whoever joins sends offers to everyone already there in one go, and
// each of them answers.
//
// Everyone sends their sound and picture to everyone else, so there's a limit on
// how many can be in one.

import { cleanRef } from './messages';
import type { Ref } from './workBoards';

export const MAX_IN_CALL = 6;
/** Someone in a call says so this often, and a call nobody's spoken for in this long is over. */
export const ALIVE_MS = 120_000, OVER_MS = 300_000;
export const RING_MS = 90_000, GIVE_UP_MS = 90_000, ALONE_MS = 600_000;
const DAY = 86_400_000;

export interface StoredSignal { id: string; channelId: string; at: string; kid?: string; box?: string; s?: Signal }
export interface Signal {
  call: string;
  /** This visit to the call, not the person: someone can be in it on two computers. */
  from: string;
  by: Ref;
  kind: 'join' | 'offer' | 'answer' | 'alive' | 'leave';
  to?: string;
  sdp?: string;
  /** With a join: an offer for each person already there. */
  offers?: Record<string, string>;
  /** With alive: everyone they're connected to. */
  with?: string[];
  /** With leave: everyone who told them they were going. A tab that's closed can't always say so itself. */
  gone?: string[];
}
const ID = /^[0-9a-f-]{36}$/, MAX_SDP = 50_000;
const ids = (l: unknown[], max: number) => l.filter((x): x is string => typeof x === 'string' && ID.test(x)).slice(0, max);
export function cleanSignal(v: any): Signal | null {
  const by = cleanRef(v?.by);
  if (!by || !ID.test(v.call) || !ID.test(v.from) || !['join', 'offer', 'answer', 'alive', 'leave'].includes(v.kind)) return null;
  const sdp = (x: unknown): x is string => typeof x === 'string' && x.length <= MAX_SDP && x.startsWith('v=0');
  const offers: Record<string, string> = {};
  if (v.kind === 'join' && v.offers && typeof v.offers === 'object') for (const [k, x] of Object.entries(v.offers).slice(0, MAX_IN_CALL)) if (ID.test(k) && sdp(x)) offers[k] = x;
  if ((v.kind === 'offer' || v.kind === 'answer') && (!sdp(v.sdp) || !ID.test(v.to))) return null;
  return { call: v.call, from: v.from, by, kind: v.kind, ...(ID.test(v.to) ? { to: v.to } : {}), ...(sdp(v.sdp) ? { sdp: v.sdp } : {}), ...(Object.keys(offers).length ? { offers } : {}), ...(Array.isArray(v.with) ? { with: ids(v.with, MAX_IN_CALL) } : {}), ...(Array.isArray(v.gone) ? { gone: ids(v.gone, 20) } : {}) };
}
export interface Heard { id: string; room: string; at: string; s: Signal }

export interface OnCall { call: string; room: string; startedAt: string; people: { peer: string; by: Ref; at: string }[] }
/** Calls going on now, from what's been heard. */
export function callsNow(heard: Heard[], now = Date.now()): OnCall[] {
  const calls = new Map<string, Heard[]>();
  for (const h of heard) if (Date.parse(h.at) > now - DAY && Date.parse(h.at) < now + 600_000) { const k = `${h.room} ${h.s.call}`; const l = calls.get(k); if (l) l.push(h); else calls.set(k, [h]); }
  const out: OnCall[] = [];
  for (const list of calls.values()) {
    list.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    const people = new Map<string, { peer: string; by: Ref; at: string }>(), left = new Set<string>();
    for (const { s, at } of list) {
      if (s.kind === 'leave') { for (const p of [s.from, ...(s.gone ?? [])]) { left.add(p); people.delete(p); } continue; }
      if (s.kind === 'join' && !left.has(s.from)) people.set(s.from, { peer: s.from, by: s.by, at });
      // One of them speaks for the ones they're connected to, so a long call doesn't fill the folder.
      for (const p of [s.from, ...(s.with ?? [])]) { const was = people.get(p); if (was) was.at = at; }
    }
    const here = [...people.values()].filter((p) => Date.parse(p.at) > now - OVER_MS);
    if (here.length) out.push({ call: list[0].s.call, room: list[0].room, startedAt: list[0].at, people: here });
  }
  return out;
}

// ---------------------------------------------------------------- the call itself

/** What's sent over each line: a microphone, a camera and a screen, always in this order. */
export const LINES = ['mic', 'camera', 'screen'] as const;
export type Line = (typeof LINES)[number];

export interface Person {
  peer: string;
  by: Ref;
  state: 'connecting' | 'here' | 'failed';
  /** What they've told us is on. Until they have, we don't know. */
  on: Record<Line, boolean>;
  streams: Partial<Record<Line, MediaStream>>;
}
interface Link extends Person { pc: RTCPeerConnection; chat?: RTCDataChannel; offered: boolean; since: number; tries: number }

export interface Wires {
  /** Makes a connection. Given, so it can be tested without a browser. */
  connect(): RTCPeerConnection;
  stream(track: MediaStreamTrack): MediaStream;
  send(s: Signal): void;
  changed(): void;
  now?(): number;
  /** How long to look for ways through before sending what's been found. */
  gatherMs?: number;
}

export class Call {
  readonly peer = crypto.randomUUID();
  private links = new Map<string, Link>();
  private tracks: Partial<Record<Line, MediaStreamTrack>> = {};
  private over = false;
  private saidAlive = 0;
  private gone: string[] = [];
  private aloneSince: number;
  /** One at a time, or two signals about the same person could trip over each other. */
  private queue: Promise<unknown> = Promise.resolve();
  private heard = new Set<string>();
  /** What came before this person had finished joining. Acting on it then would reach the same people twice. */
  private early: Heard[] | null = [];
  private now: () => number;

  constructor(readonly id: string, readonly room: string, readonly me: Ref, private w: Wires) { this.now = w.now ?? Date.now; this.aloneSince = this.now(); }

  get people(): Person[] { return [...this.links.values()]; }
  get done() { return this.over; }
  private inTurn<T>(f: () => Promise<T>): Promise<T | undefined> {
    const next = this.queue.then(() => (this.over ? undefined : f()), () => (this.over ? undefined : f()));
    this.queue = next.catch((e) => console.warn('Call:', e));
    return next.catch(() => undefined);
  }
  private say(s: Omit<Signal, 'call' | 'from' | 'by'>) { this.w.send({ call: this.id, from: this.peer, by: this.me, ...s }); }

  private link(peer: string, by: Ref): Link {
    this.links.get(peer)?.pc.close();
    const pc = this.w.connect();
    const l: Link = { peer, by, pc, state: 'connecting', on: { mic: false, camera: false, screen: false }, streams: {}, offered: false, since: this.now(), tries: this.links.get(peer)?.tries ?? 0 };
    this.links.set(peer, l);
    const current = () => this.links.get(peer) === l;
    pc.ontrack = (e) => { const line = LINES[pc.getTransceivers().indexOf(e.transceiver)]; if (line && current()) { l.streams[line] = this.w.stream(e.track); this.w.changed(); } };
    pc.onconnectionstatechange = () => {
      if (!current() || this.over) return;
      if (pc.connectionState === 'connected') l.state = 'here';
      if (pc.connectionState === 'closed') return;
      if (pc.connectionState === 'failed') this.again(l);
      this.w.changed();
    };
    // Agreed in advance, so it opens without another trip.
    const chat = pc.createDataChannel('biscuit', { negotiated: true, id: 0 });
    l.chat = chat;
    chat.onopen = () => { l.state = 'here'; this.tellOn(l); this.w.changed(); };
    chat.onmessage = (e) => {
      if (!current()) return;
      let m: any; try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m?.t === 'bye') { this.gone = [...this.gone, peer].slice(-20); this.drop(peer); }
      if (m?.t === 'on') { l.on = { mic: m.mic === true, camera: m.camera === true, screen: m.screen === true }; this.w.changed(); }
    };
    return l;
  }
  private drop(peer: string) {
    const l = this.links.get(peer);
    if (!l) return;
    this.links.delete(peer); l.pc.close();
    if (!this.links.size) this.aloneSince = this.now();
    this.w.changed();
  }
  /** Tried once more, by one side only. After that a person's told why. */
  private again(l: Link) {
    if (l.tries >= 1) { l.state = 'failed'; return; }
    l.tries++; l.state = 'connecting'; l.since = this.now();
    if (this.peer < l.peer) void this.inTurn(async () => { if (this.links.get(l.peer) === l) this.say({ kind: 'offer', to: l.peer, sdp: await this.offer(l.peer, l.by) }); });
  }
  private tellOn(l: Link) { if (l.chat?.readyState === 'open') try { l.chat.send(JSON.stringify({ t: 'on', ...Object.fromEntries(LINES.map((x) => [x, !!this.tracks[x]?.enabled])) })); } catch {} }

  /** Everything found so far, sent in one piece: each extra message could take ten seconds. */
  private async found(pc: RTCPeerConnection): Promise<string> {
    if (pc.iceGatheringState !== 'complete') await new Promise<void>((ok) => {
      const t = setTimeout(ok, this.w.gatherMs ?? 2500);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
    });
    return pc.localDescription!.sdp;
  }
  private async offer(peer: string, by: Ref): Promise<string> {
    const l = this.link(peer, by);
    l.offered = true;
    for (const line of LINES) { const t = l.pc.addTransceiver(line === 'mic' ? 'audio' : 'video', { direction: 'sendrecv' }); if (this.tracks[line]) await t.sender.replaceTrack(this.tracks[line]!); }
    await l.pc.setLocalDescription(await l.pc.createOffer());
    return this.found(l.pc);
  }
  private async answer(peer: string, by: Ref, sdp: string): Promise<void> {
    const l = this.link(peer, by);
    await l.pc.setRemoteDescription({ type: 'offer', sdp });
    const all = l.pc.getTransceivers();
    for (const [i, line] of LINES.entries()) if (all[i]) { all[i].direction = 'sendrecv'; if (this.tracks[line]) await all[i].sender.replaceTrack(this.tracks[line]!); }
    await l.pc.setLocalDescription(await l.pc.createAnswer());
    this.say({ kind: 'answer', to: peer, sdp: await this.found(l.pc) });
  }

  /** Joins, with an offer for each person who's already there. */
  join(here: OnCall['people']): Promise<void> {
    return this.inTurn(async () => {
      const others = here.filter((p) => p.peer !== this.peer).slice(0, MAX_IN_CALL - 1);
      const offers = Object.fromEntries(await Promise.all(others.map(async (p) => [p.peer, await this.offer(p.peer, p.by)] as const)));
      this.saidAlive = this.now();
      this.say({ kind: 'join', ...(others.length ? { offers } : {}) });
      const early = this.early ?? []; this.early = null;
      early.forEach((h) => this.hear(h));
      this.w.changed();
    }) as Promise<void>;
  }

  hear(h: Heard): void {
    if (this.over || h.room !== this.room || h.s.call !== this.id || h.s.from === this.peer || this.heard.has(h.id)) return;
    if (this.early) { this.early.push(h); return; }
    this.heard.add(h.id);
    void this.inTurn(async () => {
      const s = h.s, l = this.links.get(s.from);
      if (s.kind === 'leave') return this.drop(s.from);
      if (s.kind === 'answer') {
        if (s.to === this.peer && l?.offered && l.pc.signalingState === 'have-local-offer') await l.pc.setRemoteDescription({ type: 'answer', sdp: s.sdp! });
        return;
      }
      const offered = s.kind === 'join' ? s.offers?.[this.peer] : s.kind === 'offer' && s.to === this.peer ? s.sdp : undefined;
      if (offered) { if (l || this.links.size < MAX_IN_CALL - 1) await this.answer(s.from, s.by, offered); return; }
      // Both joined without seeing each other. One of them makes the first move.
      if (s.kind === 'join' && !l && this.peer < s.from && this.links.size < MAX_IN_CALL - 1 && Date.parse(h.at) > this.now() - OVER_MS) this.say({ kind: 'offer', to: s.from, sdp: await this.offer(s.from, s.by) });
    });
  }

  /** Swaps what's being sent, without setting anything up again. */
  async put(line: Line, track: MediaStreamTrack | null): Promise<void> {
    if (track) this.tracks[line] = track; else delete this.tracks[line];
    for (const l of this.links.values()) { await l.pc.getTransceivers()[LINES.indexOf(line)]?.sender.replaceTrack(track).catch(() => {}); this.tellOn(l); }
    this.w.changed();
  }
  mute(muted: boolean) { if (this.tracks.mic) this.tracks.mic.enabled = !muted; this.links.forEach((l) => this.tellOn(l)); this.w.changed(); }

  /** Every few seconds: says who's still here, and gives up on what isn't going to work. Returns why it ended, if it did. */
  tick(): 'alone' | null {
    if (this.over) return null;
    const t = this.now(), here = this.people.filter((p) => p.state === 'here').map((p) => p.peer);
    for (const l of this.links.values()) if (l.state === 'connecting' && t - l.since > GIVE_UP_MS) { l.state = 'failed'; this.w.changed(); }
    // One speaks for everybody.
    if (t - this.saidAlive > ALIVE_MS && here.every((p) => this.peer < p)) { this.saidAlive = t; this.say({ kind: 'alive', with: here }); }
    if (!this.links.size && t - this.aloneSince > ALONE_MS) { this.leave(); return 'alone'; }
    return null;
  }
  leave(): void {
    if (this.over) return;
    this.over = true;
    for (const l of this.links.values()) { try { l.chat?.send('{"t":"bye"}'); } catch {} const pc = l.pc; setTimeout(() => pc.close(), 300); }
    this.links.clear();
    this.say({ kind: 'leave', ...(this.gone.length ? { gone: this.gone } : {}) });
    this.w.changed();
  }
}
