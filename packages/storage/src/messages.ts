// packages/storage/src/messages.ts
//
// Messages between colleagues: channels, threads, mentions, reactions, and
// links to the records they're about. Each message is its own record and only
// its writer changes it, so two people talking at once can't clash.
//
// An open channel can be read by everyone in the team's shared space. In a
// private channel or a direct message the words, names and links are encrypted
// (sync/privateChannels.ts), so the shared folder never holds them readable.
//
// Nothing here touches the database, so it can be tested on its own.

import type { Ref } from './workBoards';

export const GENERAL = 'general';
export const MAX_MESSAGE = 4000;
export const LINK_KINDS = ['customer', 'invoice', 'quote', 'job', 'ticket', 'purchase'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export const LINK_NAME: Record<LinkKind, string> = { customer: 'Customer', invoice: 'Invoice', quote: 'Quote', job: 'Job', ticket: 'Ticket', purchase: 'Purchase order' };
/** A record a message is about. `id` is its sync ID, which is the same on every computer. */
export interface RecordLink { kind: LinkKind; id: string; name: string }

export interface ChatChannel { id: string; name: string; about?: string; createdBy: Ref; createdAt: string; closed?: boolean }

/** What a message says. In a private channel this is what's encrypted. */
export interface Said { by: Ref; text: string; replyTo?: string; to?: Ref[]; links?: RecordLink[]; editedAt?: string }
/** A message as it's stored: readable in an open channel, sealed in a private one. */
export interface StoredMessage extends Partial<Said> {
  id: string;
  channelId: string;
  at: string;
  kid?: string;
  box?: string;
  /** The account the storage says wrote it, and which version that's about. Kept on this computer. */
  author?: string;
  authorOf?: string;
  /** When it reached this computer, so one sent offline yesterday still counts as new. */
  gotAt?: string;
}
export interface StoredReaction { id: string; channelId: string; messageId: string; at: string; by?: Ref; kind?: string; kid?: string; box?: string }

export interface Message extends Said { id: string; room: string; at: string; author?: string; gotAt?: string }
export interface Reaction { id: string; room: string; messageId: string; by: Ref; kind: string }

/** A channel as one person sees it. A private one has the people in it, and whose it is. */
export interface Room { id: string; channelId: string; name: string; about?: string; kind: 'open' | 'private' | 'direct'; closed?: boolean; members?: Ref[]; mine?: boolean; removed?: boolean }

export const DECISION = 'decision';
export const EMOJI = ['👍', '✅', '👀', '🎉', '❤️', '😂'];
const KINDS = new Set([DECISION, ...EMOJI]);

// ---- checking what a colleague's computer sent ----

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const when = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
export const cleanRef = (v: any): Ref | null => (v && typeof v === 'object' && typeof v.id === 'string' && typeof v.name === 'string' ? { id: v.id.slice(0, 80), name: v.name.slice(0, 200) } : null);
const refs = (v: unknown): Ref[] => (Array.isArray(v) ? v.slice(0, 200).map(cleanRef).filter((r): r is Ref => !!r) : []);
const cleanLink = (v: any): RecordLink | null => { const r = cleanRef(v); return r && LINK_KINDS.includes(v.kind) ? { kind: v.kind, ...r } : null; };

export function cleanSaid(v: any): Said | null {
  if (!v || typeof v !== 'object' || typeof v.text !== 'string') return null;
  const to = refs(v.to), links = (Array.isArray(v.links) ? v.links.slice(0, 10) : []).map(cleanLink).filter((l: RecordLink | null): l is RecordLink => !!l);
  return {
    by: cleanRef(v.by) ?? { id: '', name: 'Someone' }, text: text(v.text, MAX_MESSAGE),
    ...(typeof v.replyTo === 'string' ? { replyTo: v.replyTo } : {}), ...(to.length ? { to } : {}), ...(links.length ? { links } : {}), ...(when(v.editedAt) ? { editedAt: v.editedAt } : {}),
  };
}
export const cleanStored = (v: any): StoredMessage | null => (v && typeof v === 'object' && typeof v.id === 'string' && typeof v.channelId === 'string' && when(v.at) ? v : null);
export function cleanChannel(v: any): ChatChannel | null {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !text(v.name, 80).trim() || v.id === GENERAL) return null;
  return { id: v.id, name: text(v.name, 80).trim(), about: text(v.about, 300) || undefined, createdBy: cleanRef(v.createdBy) ?? { id: '', name: 'Someone' }, createdAt: when(v.createdAt) ? v.createdAt : '', closed: v.closed === true || undefined };
}
export function cleanReaction(v: any): { by: Ref; kind: string } | null {
  const by = cleanRef(v?.by);
  return by && KINDS.has(v.kind) ? { by, kind: v.kind } : null;
}

// ---- reading ----

const inOrder = (a: { at: string; id: string }, b: { at: string; id: string }) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id);

export interface Thread { message: Message; replies: Message[]; /** It answers something that's since been deleted. */ orphan?: boolean }
/** A channel's messages, oldest first, each with its replies. */
export function threads(messages: Message[], room: string): Thread[] {
  const here = messages.filter((m) => m.room === room).sort(inOrder);
  const top = new Map(here.filter((m) => !m.replyTo).map((m) => [m.id, { message: m, replies: [] } as Thread]));
  const lost: Thread[] = [];
  for (const m of here) if (m.replyTo) { const t = top.get(m.replyTo); if (t) t.replies.push(m); else lost.push({ message: m, replies: [], orphan: true }); }
  return [...top.values(), ...lost].sort((a, b) => inOrder(a.message, b.message));
}

/** Everything said about a record: the messages linked to it and the replies to them, oldest first. */
export function about(messages: Message[], kind: LinkKind, id: string): Message[] {
  const roots = new Set<string>(), direct = messages.filter((m) => m.links?.some((l) => l.kind === kind && l.id === id));
  for (const m of direct) if (!m.replyTo) roots.add(`${m.room} ${m.id}`);
  const ids = new Set(direct);
  return messages.filter((m) => ids.has(m) || (m.replyTo && roots.has(`${m.room} ${m.replyTo}`))).sort(inOrder);
}

/** When each channel was last looked at. `since` is when Messages was first opened here, so old ones don't all count as new. */
export interface Seen { since: string; rooms: Record<string, string>; ids: string[] }
export type Tell = 'all' | 'mentions' | 'none';

const arrived = (m: Message) => (m.gotAt && m.gotAt > m.at ? m.gotAt : m.at);
export const isUnread = (m: Message, seen: Seen, mine: (r: Ref) => boolean) => !mine(m.by) && m.at >= seen.since && arrived(m) > (seen.rooms[m.room] ?? seen.since);
export function unreadIn(messages: Message[], room: string, seen: Seen, mine: (r: Ref) => boolean): number {
  return messages.reduce((n, m) => n + (m.room === room && isUnread(m, seen, mine) ? 1 : 0), 0);
}

export type ForMe = { message: Message; why: 'mention' | 'direct' | 'reply' };
/** What's waiting for this person: mentions, direct messages, and replies in threads they're part of. Newest first. */
export function forMe(messages: Message[], rooms: Room[], seen: Seen, mine: (r: Ref) => boolean): ForMe[] {
  const kind = new Map(rooms.map((r) => [r.id, r]));
  const done = new Set(seen.ids);
  const partOf = new Set<string>();
  for (const m of messages) if (mine(m.by) || m.to?.some(mine)) partOf.add(`${m.room} ${m.replyTo ?? m.id}`);
  const out: ForMe[] = [];
  for (const m of messages) {
    if (mine(m.by) || m.at < seen.since || done.has(m.id) || !kind.has(m.room)) continue;
    const reason = m.to?.some(mine) ? 'mention' : kind.get(m.room)!.kind === 'direct' ? 'direct' : m.replyTo && partOf.has(`${m.room} ${m.replyTo}`) ? 'reply' : null;
    // A direct message has been dealt with once the conversation has been opened.
    if (reason && (reason !== 'direct' || isUnread(m, seen, mine))) out.push({ message: m, why: reason });
  }
  return out.sort((a, b) => inOrder(b.message, a.message));
}

export interface Search { words: string; room?: string; by?: string; kind?: LinkKind; from?: string; to?: string }
const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
/** Messages with every word in them: what was said, who said it, or the record it's about. Newest first. */
export function search(messages: Message[], q: Search): Message[] {
  const words = fold(q.words).split(/\s+/).filter(Boolean);
  if (!words.length && !q.by && !q.kind && !q.from && !q.to) return [];
  return messages.filter((m) => {
    if ((q.room && m.room !== q.room) || (q.by && m.by.id !== q.by) || (q.kind && !m.links?.some((l) => l.kind === q.kind))) return false;
    const day = m.at.slice(0, 10);
    if ((q.from && day < q.from) || (q.to && day > q.to)) return false;
    const all = fold([m.text, m.by.name, ...(m.links ?? []).map((l) => l.name)].join(' '));
    return words.every((w) => all.includes(w));
  }).sort((a, b) => inOrder(b, a));
}

export interface CatchUp { count: number; people: string[]; decisions: Message[]; questions: Message[]; records: RecordLink[] }
/**
 * What happened in some messages, without AI: what was marked as decided, the
 * questions nobody has answered or reacted to, and the records that came up.
 */
export function catchUp(messages: Message[], reactions: Reaction[], everything: Message[] = messages): CatchUp {
  const at = (m: { room: string }, id: string) => `${m.room} ${id}`;
  const decided = new Set(reactions.filter((r) => r.kind === DECISION).map((r) => at(r, r.messageId)));
  const answered = new Set<string>();
  const asker = new Map(everything.map((m) => [at(m, m.id), m.by.id]));
  for (const m of everything) if (m.replyTo && asker.get(at(m, m.replyTo)) !== m.by.id) answered.add(at(m, m.replyTo));
  for (const r of reactions) if (r.kind !== '👀' && asker.get(at(r, r.messageId)) !== r.by.id) answered.add(at(r, r.messageId));
  const records = new Map<string, RecordLink>();
  for (const m of messages) for (const l of m.links ?? []) records.set(`${l.kind} ${l.id}`, l);
  const sorted = [...messages].sort(inOrder);
  return {
    count: messages.length, people: [...new Set(sorted.map((m) => m.by.name))],
    decisions: sorted.filter((m) => decided.has(at(m, m.id))),
    questions: sorted.filter((m) => /\?\s*$/m.test(m.text) && !m.replyTo && !answered.has(at(m, m.id))),
    records: [...records.values()],
  };
}

/** A task's title from a message: its first line, without the names it was sent to. */
export function taskTitle(m: Pick<Message, 'text' | 'to'>): string {
  let line = m.text.split('\n').find((l) => l.trim())?.trim() ?? '';
  for (const p of m.to ?? []) line = line.replace(`@${p.name}`, '').trim();
  line = line.replace(/^[,:\s]+/, '');
  return line.length > 120 ? `${line.slice(0, 117).trimEnd()}…` : line || 'From a message';
}
