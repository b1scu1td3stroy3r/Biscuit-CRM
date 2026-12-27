import { describe, expect, it } from 'vitest';
import { ALIVE_MS, ALONE_MS, Call, callsNow, cleanSignal, GIVE_UP_MS, Heard, MAX_IN_CALL, OVER_MS, Signal } from '../packages/storage/src/calls';

const id = () => crypto.randomUUID();
/** Just enough of a browser's connection: two are joined once an offer and its answer have been swapped. */
const offers = new Map<string, FakePC>();
let blocked = false;
class FakePC extends EventTarget {
  connectionState = 'new'; signalingState = 'stable'; iceGatheringState = 'complete'; localDescription: any = null; ontrack: any; onconnectionstatechange: any;
  tx: any[] = []; other?: FakePC; chat: any;
  addTransceiver(kind: string) { const t = { kind, direction: 'sendrecv', sender: { track: null as any, replaceTrack: async (x: any) => { t.sender.track = x; } } }; this.tx.push(t); return t; }
  getTransceivers() { return this.tx; }
  createDataChannel() { const me = this; this.chat = { readyState: 'connecting', send(d: string) { me.other?.chat.onmessage?.({ data: d }); } }; return this.chat; }
  async createOffer() { return { type: 'offer', sdp: `v=0 offer ${id()}` }; }
  async createAnswer() { return { type: 'answer', sdp: `v=0 answer ${id()}` }; }
  async setLocalDescription(d: any) { this.localDescription = d; offers.set(d.sdp, this); this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable'; }
  async setRemoteDescription(d: any) {
    this.other = offers.get(d.sdp);
    if (d.type === 'offer') { this.tx = this.other!.tx.map((x: any) => { const t: any = { kind: x.kind, direction: 'recvonly', sender: { track: null, replaceTrack: async (y: any) => { t.sender.track = y; } } }; return t; }); return; }
    this.signalingState = 'stable';
    if (blocked) { for (const p of [this, this.other!]) { p.connectionState = 'failed'; p.onconnectionstatechange?.(); } return; }
    this.other!.other = this;
    for (const p of [this, this.other!]) { p.connectionState = 'connected'; p.chat.readyState = 'open'; p.onconnectionstatechange?.(); p.chat.onopen?.(); }
  }
  close() { this.connectionState = 'closed'; }
}
/** A room where signals arrive when they're delivered, like files in a shared folder. */
function room() {
  let clock = Date.parse('2026-12-28T10:00:00Z');
  const all: Heard[] = [], calls: Call[] = [], pcs: FakePC[] = [];
  const add = (name: string, call: string) => {
    const c: Call = new Call(call, 'r', { id: name, name }, { connect: () => { const p = new FakePC(); pcs.push(p); return p as any; }, stream: (t) => t as any, send: (s: Signal) => all.push({ id: id(), room: 'r', at: new Date(clock).toISOString(), s: cleanSignal(JSON.parse(JSON.stringify(s)))! }), changed: () => {}, now: () => clock });
    calls.push(c); return c;
  };
  const rest = () => new Promise((r) => setTimeout(r, 5));
  return { add, all, pcs, now: () => clock, pass: (ms: number) => { clock += ms; }, on: () => callsNow(all, clock)[0]?.people ?? [], deliver: async (to = calls) => { for (let i = 0; i < 5; i++) { for (const c of to) for (const h of [...all]) c.hear(h); await rest(); } } };
}
const names = (c: Call) => c.people.filter((p) => p.state === 'here').map((p) => p.by.name).sort();

describe('calls', () => {
  it('connect in two trips, whoever joins', async () => {
    const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call), c = r.add('Zed', call);
    await a.join([]); await b.join(r.on()); await r.deliver([a, b]);
    expect([names(a), names(b)]).toEqual([['Sam'], ['Mia']]);
    expect(r.all.map((h) => h.s.kind)).toEqual(['join', 'join', 'answer']);
    await c.join(r.on()); await r.deliver();
    expect([names(a), names(b), names(c)]).toEqual([['Sam', 'Zed'], ['Mia', 'Zed'], ['Mia', 'Sam']]);
    expect(r.all).toHaveLength(6);
  });
  it('two people joining at once, neither seeing the other, still meet', async () => {
    const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call);
    await a.join([]); await b.join([]); await r.deliver();
    expect([names(a), names(b), a.people.length, b.people.length]).toEqual([['Sam'], ['Mia'], 1, 1]);
  });
  it('hearing the same thing twice, or out of order, changes nothing', async () => {
    const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call);
    await a.join([]); await b.join(r.on()); await r.deliver(); const n = r.all.length, pcs = r.pcs.length;
    for (const c of [a, b]) for (const h of [...r.all].reverse()) c.hear(h);
    await r.deliver();
    expect([r.all.length, r.pcs.length, names(a)]).toEqual([n, pcs, ['Sam']]);
  });
  it('microphone, camera and screen each go down their own line, and say when they’re on', async () => {
    const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call), mic: any = { enabled: true }, cam: any = { enabled: true };
    await a.put('mic', mic); await a.join([]); await b.join(r.on()); await r.deliver();
    await a.put('camera', cam);
    expect(b.people[0].on).toEqual({ mic: true, camera: true, screen: false });
    a.mute(true); expect(b.people[0].on.mic).toBe(false);
    await a.put('camera', null); expect(b.people[0].on.camera).toBe(false);
    const pc = r.pcs.find((p) => p.tx[0]?.sender.track === mic)!;
    expect(pc.tx.map((t) => t.direction)).toEqual(['sendrecv', 'sendrecv', 'sendrecv']);
    expect(pc.tx[1].sender.track).toBeNull();
  });
  it('hanging up tells the others at once, and nothing after brings them back', async () => {
    const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call);
    await a.join([]); await b.join(r.on()); await r.deliver();
    b.leave();
    expect([a.people.length, b.done]).toEqual([0, true]);
    await r.deliver(); expect(a.people.length).toBe(0);
    expect(r.on().map((p) => p.by.name)).toEqual(['Mia']);
  });
  it('a blocked network is tried twice, then said plainly', async () => {
    blocked = true;
    try {
      const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call);
      await a.join([]); await b.join(r.on()); await r.deliver(); await r.deliver();
      r.pass(GIVE_UP_MS + 1); a.tick(); b.tick();
      expect([a.people[0].state, b.people[0].state]).toEqual(['failed', 'failed']);
      expect(r.all.filter((h) => h.s.kind === 'offer')).toHaveLength(1);
    } finally { blocked = false; }
  });
  it('someone who never answers is given up on, and a call with nobody in it ends', async () => {
    const r = room(), call = id(), a = r.add('Mia', call);
    await a.join([{ peer: id(), by: { id: 'g', name: 'Ghost' }, at: '' }]); await r.deliver();
    r.pass(GIVE_UP_MS + 1); a.tick(); expect(a.people[0].state).toBe('failed');
    const b = r.add('Sam', id()); await b.join([]); r.pass(ALONE_MS + 1);
    expect([b.tick(), b.done]).toEqual(['alone', true]);
  });
  it('one person speaks for everyone, so the call shows as going on, and stops when they’ve gone', async () => {
    const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call);
    await a.join([]); await b.join(r.on()); await r.deliver();
    r.pass(ALIVE_MS + 1); a.tick(); b.tick();
    expect(r.all.filter((h) => h.s.kind === 'alive')).toHaveLength(1);
    r.pass(OVER_MS - 1000); expect(r.on()).toHaveLength(2);
    r.pass(2000); expect(r.on()).toHaveLength(0); // both browsers crashed
  });
  it('what’s heard while joining waits its turn', async () => {
    // Several times, as whoever's ID comes first is the one who'd act too soon.
    for (let n = 0; n < 12; n++) {
      const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call);
      await a.join([]); for (const h of r.all) b.hear(h); // before Sam's in
      await new Promise((ok) => setTimeout(ok, 5)); expect([b.people.length, r.all.length]).toEqual([0, 1]);
      await b.join(r.on()); await r.deliver();
      expect([names(a), names(b), r.all.length]).toEqual([['Sam'], ['Mia'], 3]);
    }
  });
  it('someone whose tab closed is out once the others have left', async () => {
    const r = room(), call = id(), a = r.add('Mia', call), b = r.add('Sam', call);
    await a.join([]); await b.join(r.on()); await r.deliver();
    b.leave(); r.all.splice(r.all.findIndex((h) => h.s.from === b.peer && h.s.kind === 'leave'), 1); // never got saved
    await r.deliver([a]); expect(r.on()).toHaveLength(2);
    a.leave(); expect(callsNow(r.all, r.now())).toEqual([]);
  });
  it('is full at six', async () => {
    const r = room(), call = id(), all = Array.from({ length: MAX_IN_CALL + 1 }, (_, i) => r.add(`P${i}`, call));
    for (const c of all) { await c.join(r.on()); await r.deliver(); }
    for (const c of all) expect(c.people.length).toBeLessThanOrEqual(MAX_IN_CALL - 1);
  });
  it('another call, another room or nonsense is ignored', async () => {
    const r = room(), call = id(), a = r.add('Mia', call); await a.join([]);
    const s = { call, from: id(), by: { id: 'x', name: 'X' }, kind: 'offer', to: a.peer, sdp: 'v=0 x' } as Signal, h = (x: Partial<Heard>, y: Partial<Signal> = {}): Heard => ({ id: id(), room: 'r', at: new Date(r.now()).toISOString(), s: { ...s, ...y }, ...x });
    a.hear(h({ room: 'other' })); a.hear(h({}, { call: id() })); a.hear(h({}, { to: id() }));
    await r.deliver(); expect(a.people).toEqual([]);
    for (const bad of [null, {}, { ...s, sdp: 'javascript:' }, { ...s, sdp: `v=0${'x'.repeat(60_000)}` }, { ...s, to: 'me' }, { ...s, kind: 'eval' }, { ...s, by: 4 }]) expect(cleanSignal(bad)).toBeNull();
    expect(cleanSignal({ ...s, kind: 'join', offers: { __proto__: 'v=0', nope: 'v=0', [a.peer]: 'v=0 ok' } })!.offers).toEqual({ [a.peer]: 'v=0 ok' });
    expect(callsNow([h({ at: new Date(r.now() + 9e8).toISOString() }, { kind: 'join' })], r.now())).toEqual([]);
  });
});
