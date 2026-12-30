// packages/storage/src/sync/privateChannels.ts
//
// Private channels and direct messages in a space that everyone can open.
//
// The shared folder decides who can read a file, and everyone in the team can
// read all of them, so hiding a channel on screen would protect nothing.
// Instead each computer has its own key pair. A channel has a random AES-256
// key, and whoever made the channel locks a copy of it for each computer of
// each person in it. Everyone else sees that something was sent, never what.
//
//   chatKey    a computer's public key, and who says they use it
//   chatGrant  a channel's name, people and keys, locked for one computer
//   lockGrant  the same for a group of people who can see locked details (lockedDetails.ts)
//
// Who wrote a record is what the storage says (engine.authorOf), never what
// the record says. So:
//   - a person's computer is trusted if it writes from the account the channel's
//     owner saw when adding them. On a folder or your own server there are no
//     accounts, so the owner checks a code with them instead.
//   - a channel belongs to the account that made it. A grant from anyone else is
//     a different channel, so nobody can slip in a key of their own.

import { newRecordId } from '../contract/ids';
import type { SyncEngine } from './engine';
import { b64u, fingerprint, unb64u } from './signing';
import type { Ref } from '../workBoards';

export const CHAT_KEY = 'chatKey';
export const CHAT_GRANT = 'chatGrant';
export const LOCK_GRANT = 'lockGrant';
/** Kept apart, so a group for locked details is never taken for a channel, or the other way round. */
const SORTS = { chat: { type: CHAT_GRANT, id: 'chatgrant', label: 'grant' }, lock: { type: LOCK_GRANT, id: 'lockgrant', label: 'lockgrant' } } as const;
export type Sort = keyof typeof SORTS;
/** Never shown as a clash: the newest counts, and only one computer ever writes each. */
export const CHAT_TYPES = new Set([CHAT_KEY, CHAT_GRANT, 'chatMessage', 'chatReaction', 'chatChannel', 'chatDoc', 'chatPart', 'chatSignal', 'chatShared']);

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const bytes = (b: Uint8Array) => b as BufferSource;

/** This computer's key. The private half can't be copied out of the browser. */
export interface ChatKey { fp: string; jwk: JsonWebKey; privateKey: CryptoKey }
export async function makeChatKey(): Promise<ChatKey> {
  const pair = (await subtle().generateKey(ECDH, false, ['deriveBits'])) as CryptoKeyPair;
  const raw = await subtle().exportKey('jwk', pair.publicKey);
  const jwk: JsonWebKey = { kty: raw.kty, crv: raw.crv, x: raw.x, y: raw.y };
  return { jwk, fp: await fingerprint(jwk), privateKey: pair.privateKey };
}

/** Four groups of five digits, to read out and compare. */
export function keyCode(fp: string): string {
  const b = unb64u(fp);
  return [0, 1, 2, 3].map((i) => String(((b[i * 3] << 16) | (b[i * 3 + 1] << 8) | b[i * 3 + 2]) % 100_000).padStart(5, '0')).join(' ');
}

// ---------------------------------------------------------------- sealing

const imported = new Map<string, Promise<CryptoKey>>(); // getting a key ready takes longer than using it
const aes = (raw: string) => { let k = imported.get(raw); if (!k) imported.set(raw, (k = subtle().importKey('raw', bytes(unb64u(raw)), 'AES-GCM', false, ['encrypt', 'decrypt']))); return k; };
/** `pad` rounds the length up in steps of this many bytes, so the size says little about what's inside. Spaces after JSON mean nothing. */
async function seal(key: CryptoKey, value: unknown, label: string, pad = 0): Promise<string> {
  let plain = te.encode(JSON.stringify(value));
  if (pad) { const full = new Uint8Array(plain.length <= 256 ? 256 : Math.ceil(plain.length / pad) * pad).fill(32); full.set(plain); plain = full; }
  const iv = random(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: bytes(te.encode(label)) }, key, bytes(plain)));
  return `${b64u(iv)}.${b64u(ct)}`;
}
async function unseal(key: CryptoKey, box: unknown, label: string): Promise<any> {
  try {
    const [iv, ct] = String(box).split('.');
    return JSON.parse(td.decode(await subtle().decrypt({ name: 'AES-GCM', iv: bytes(unb64u(iv)), additionalData: bytes(te.encode(label)) }, key, bytes(unb64u(ct)))));
  } catch { return null; }
}

/** The key two computers share, worked out from one's private half and the other's public half. */
async function between(mine: Pick<ChatKey, 'privateKey'>, theirs: JsonWebKey): Promise<CryptoKey> {
  const pub = await subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: theirs.x, y: theirs.y }, ECDH, false, []);
  const secret = await subtle().deriveBits({ name: 'ECDH', public: pub }, mine.privateKey, 256);
  const base = await subtle().importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode('biscuit-channel-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export type Sealed = 'message' | 'reaction' | 'doc' | 'part' | 'signal' | 'locked' | 'row';
/** There can be thousands of rows, so they go up in smaller steps. */
const PAD: Partial<Record<Sealed, number>> = { locked: 2048, row: 512 };
const label = (what: string, r: { id: string; channelId: string }, kid: string) => `${what}|${r.channelId}|${r.id}|${kid}`;
export async function sealFor(room: Pick<PrivateRoom, 'keys' | 'kid'>, what: Sealed, r: { id: string; channelId: string }, value: unknown): Promise<{ kid: string; box: string }> {
  const raw = room.keys[room.kid];
  if (!raw) throw new Error('This computer doesn’t have the key to that channel.');
  return { kid: room.kid, box: await seal(await aes(raw), value, label(what, r, room.kid), PAD[what]) };
}
export async function openWith(room: Pick<PrivateRoom, 'keys'>, what: Sealed, r: { id: string; channelId: string; kid?: string; box?: string }): Promise<any> {
  const raw = r.kid && Object.hasOwn(room.keys, r.kid) ? room.keys[r.kid] : '';
  return raw ? unseal(await aes(raw), r.box, label(what, r, r.kid!)) : null;
}

// ------------------------------------------------- to people, from outside

/** Something locked for a few computers by one that can't open it afterwards. Nothing in it says whose they are. */
export interface Dropped { x: string; y: string; keys: string[]; box: string }
/**
 * Locks something for these computers. The key pair is made for this one thing,
 * and its private half isn't kept, so not even the computer that sent it can open it.
 */
export async function sealTo(to: Pick<Computer, 'jwk'>[], id: string, value: unknown): Promise<Dropped> {
  const pair = (await subtle().generateKey(ECDH, false, ['deriveBits'])) as CryptoKeyPair, pub = await subtle().exportKey('jwk', pair.publicKey), raw = b64u(random(32));
  // Not the shared cache of keys: this one's to be forgotten.
  const ready = (k: string) => subtle().importKey('raw', bytes(unb64u(k)), 'AES-GCM', false, ['encrypt']);
  const keys = await Promise.all(to.map(async (c) => seal(await between({ privateKey: pair.privateKey }, c.jwk), raw, `outsidekey|${id}`)));
  // Made up to a round number with ones nobody can open, so the count doesn't say how many people it's for.
  while (keys.length % 8) keys.push(await seal(await ready(b64u(random(32))), raw, 'nobody'));
  return { x: pub.x!, y: pub.y!, keys: keys.sort(), box: await seal(await ready(raw), value, `outside|${id}`, 2048) };
}
/** Null if it isn't for this computer, or somebody's changed it. */
export async function openDropped(mine: Pick<ChatKey, 'privateKey'>, id: string, d: any): Promise<any> {
  if (typeof d?.x !== 'string' || typeof d.y !== 'string' || typeof d.box !== 'string' || !Array.isArray(d.keys) || d.keys.length > 400) return null;
  try {
    const key = await between(mine, { x: d.x, y: d.y });
    for (const k of d.keys) {
      const raw = await unseal(key, k, `outsidekey|${id}`);
      if (typeof raw === 'string' && /^[\w-]{43}$/.test(raw)) return unseal(await subtle().importKey('raw', bytes(unb64u(raw)), 'AES-GCM', false, ['decrypt']), d.box, `outside|${id}`);
    }
  } catch { /* not a real key */ }
  return null;
}

// ---------------------------------------------------------------- channels

/** `account` is the one the owner saw when they added this person, so changing the team list later lets nobody in. */
export interface Member extends Ref { account?: string }
export interface PrivateRoom {
  /** Owner and channel together, so somebody else's channel with the same ID is never mistaken for this one. */
  id: string;
  channelId: string;
  /** The account that made it, as the storage names it. */
  owner: string;
  kind: 'private' | 'direct';
  name: string;
  members: Member[];
  /** The key for new messages, and every key so far. */
  kid: string;
  keys: Record<string, string>;
  /** Goes up with every change, so an old grant can't undo a newer one. */
  epoch: number;
  /** This person was taken out. They keep what they already had. */
  removed?: boolean;
}
const newKey = () => ({ kid: newRecordId(), raw: b64u(random(32)) });
export const roomId = (owner: string, channelId: string) => `${owner}|${channelId}`;

export function newRoom(owner: string, kind: PrivateRoom['kind'], name: string, members: Member[]): PrivateRoom {
  const channelId = newRecordId(), k = newKey();
  return { id: roomId(owner, channelId), channelId, owner, kind, name, members, kid: k.kid, keys: { [k.kid]: k.raw }, epoch: 1 };
}
/** Someone new gets every key, so they can read what's been said. */
export const withMember = (r: PrivateRoom, m: Member): PrivateRoom => ({ ...r, members: [...r.members, m], epoch: r.epoch + 1 });
/** A new key from here on, which the person leaving never gets. */
export function withoutMember(r: PrivateRoom, gone: (m: Member) => boolean): PrivateRoom {
  const k = newKey();
  return { ...r, members: r.members.filter((m) => !gone(m)), kid: k.kid, keys: { ...r.keys, [k.kid]: k.raw }, epoch: r.epoch + 1 };
}

/** One colleague's computer. */
export interface Computer { fp: string; jwk: JsonWebKey; person: Ref; account: string; code: string }

export interface Team { account: string; computers: Computer[] }
const isAccount = (a: string) => a.includes('@');

async function computersIn(engine: SyncEngine, spaceId: string): Promise<Computer[]> {
  const out: Computer[] = [];
  for (const r of engine.list(CHAT_KEY)) {
    const d = r.data as any;
    if (r.spaceId !== spaceId || typeof d.x !== 'string' || typeof d.y !== 'string' || typeof d.person?.id !== 'string' || typeof d.person?.name !== 'string') continue;
    const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', x: d.x, y: d.y }, fp = await fingerprint(jwk), account = engine.authorOf(r).toLowerCase();
    if (r.id !== `chatkey-${fp}` || !account || account === 'unknown') continue;
    out.push({ fp, jwk, person: { id: d.person.id.slice(0, 80), name: d.person.name.slice(0, 200) }, account, code: keyCode(fp) });
  }
  return out;
}

/** Whether a computer is this member's: by account where the storage has them, otherwise because the owner checked its code. */
export function belongs(c: Computer, m: Member, checked: Set<string>, same: (a: Ref, b: Ref) => boolean): boolean {
  if (m.account && isAccount(c.account)) return c.account === m.account.toLowerCase();
  return checked.has(c.fp) && same(c.person, m);
}

const grantLabel = (sort: Sort, g: { cid: string; to: string; from: string; epoch: number }) => `${SORTS[sort].label}|${g.cid}|${g.to}|${g.from}|${g.epoch}`;

function cleanGrant(d: any): Pick<PrivateRoom, 'kind' | 'name' | 'members' | 'kid' | 'keys'> | 'removed' | null {
  if (d?.removed === true) return 'removed';
  if (!d || !['private', 'direct'].includes(d.kind) || typeof d.name !== 'string' || !Array.isArray(d.members) || typeof d.kid !== 'string' || !d.keys || typeof d.keys !== 'object') return null;
  const keys: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.keys)) if (/^[\w-]{1,80}$/.test(k) && k !== '__proto__' && typeof v === 'string' && /^[\w-]{43}$/.test(v)) keys[k] = v;
  if (!Object.hasOwn(keys, d.kid)) return null;
  const members = d.members.filter((m: any) => typeof m?.id === 'string' && typeof m.name === 'string').map((m: any): Member => ({ id: m.id, name: m.name.slice(0, 200), ...(typeof m.account === 'string' ? { account: m.account } : {}) }));
  return { kind: d.kind, name: d.name.slice(0, 80), members, kid: d.kid, keys };
}

export interface Follow { me: Ref; key: ChatKey; rooms: PrivateRoom[]; checked: Set<string>; same: (a: Ref, b: Ref) => boolean; /** This account can write to the space. */ writes: boolean }

/**
 * One run: publishes this computer's key, opens what's been locked for it, and
 * locks this person's own channels for everyone in them, including computers
 * they've started using since. Returns the channels, and whether anything needs sending.
 */
export async function followPrivate(engine: SyncEngine, spaceId: string, f: Follow, sort: Sort = 'chat'): Promise<{ rooms: PrivateRoom[]; team: Team; changed: boolean }> {
  const grantId = (channelId: string, fp: string) => `${SORTS[sort].id}-${channelId}-${fp}`;
  let changed = false;
  const mineId = `chatkey-${f.key.fp}`, account = engine.authorOf({ spaceId, version: null }).toLowerCase();
  const published = engine.get(mineId), said = published?.data as any;
  const intact = published && !published.deleted && said?.x === f.key.jwk.x && said?.y === f.key.jwk.y && said?.person?.id === f.me.id && (!account || engine.authorOf(published).toLowerCase() === account);
  if (f.writes && !intact) { engine.put(spaceId, CHAT_KEY, mineId, { person: { id: f.me.id, name: f.me.name }, x: f.key.jwk.x, y: f.key.jwk.y }); changed = true; }

  const computers = await computersIn(engine, spaceId);
  const byFp = new Map(computers.map((c) => [c.fp, c]));
  const rooms = new Map(f.rooms.map((r) => [r.id, r]));

  const grants = engine.list(SORTS[sort].type).filter((r) => r.spaceId === spaceId);
  for (const r of grants) {
    const d = r.data as any;
    if (d.to !== f.key.fp || typeof d.cid !== 'string' || !Number.isInteger(d.epoch) || r.id !== grantId(d.cid, f.key.fp)) continue;
    const from = byFp.get(d.from), owner = engine.authorOf(r).toLowerCase();
    // The key it was locked with has to belong to the account that wrote it.
    if (!from || !owner || from.account !== owner) continue;
    const id = roomId(owner, d.cid), had = rooms.get(id);
    if (had && had.epoch >= d.epoch) continue;
    const got = cleanGrant(await unseal(await between(f.key, from.jwk), d.box, grantLabel(sort, { cid: d.cid, to: d.to, from: d.from, epoch: d.epoch })));
    if (!got) continue;
    if (got === 'removed') { if (had) rooms.set(id, { ...had, epoch: d.epoch, removed: true }); continue; }
    rooms.set(id, { id, channelId: d.cid, owner, epoch: d.epoch, ...got, keys: { ...had?.keys, ...got.keys } });
  }

  if (f.writes && account) for (const room of rooms.values()) {
    if (room.owner !== account || room.removed) continue;
    const theirs = grants.filter((g) => (g.data as any).cid === room.channelId && engine.authorOf(g).toLowerCase() === account);
    const already = new Map(theirs.map((g) => [(g.data as any).to as string, (g.data as any).epoch as number]));
    const grant = async (c: Computer, value: unknown) => {
      const head = { cid: room.channelId, to: c.fp, from: f.key.fp, epoch: room.epoch };
      engine.put(spaceId, SORTS[sort].type, grantId(room.channelId, c.fp), { ...head, box: await seal(await between(f.key, c.jwk), value, grantLabel(sort, head)) });
      changed = true;
    };
    const inside = computers.filter((c) => c.fp === f.key.fp || room.members.some((m) => belongs(c, m, f.checked, f.same)));
    for (const c of inside) if ((already.get(c.fp) ?? 0) < room.epoch) await grant(c, { kind: room.kind, name: room.name, members: room.members, kid: room.kid, keys: room.keys });
    for (const [fp, epoch] of already) if (epoch < room.epoch && !inside.some((c) => c.fp === fp) && byFp.has(fp)) await grant(byFp.get(fp)!, { removed: true });
  }
  return { rooms: [...rooms.values()], team: { account, computers }, changed };
}
