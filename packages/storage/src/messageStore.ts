// packages/storage/src/messageStore.ts
//
// Saves messages (messages.ts), opens private ones with this computer's keys,
// and follows them through team sync. Private messages are stored here sealed
// too, so a backup doesn't hold them readable.

import { locale } from './country';
import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { BOT, FileRef, isBot, cleanChannel, cleanReaction, cleanSaid, cleanStored, ChatChannel, DECISION, GENERAL, isOutsider, LinkKind, MAX_MESSAGE, Message, Reaction, RecordLink, Room, Said, Seen, StoredMessage, StoredReaction, taskTitle, Tell } from './messages';
import { cleanShared, Bot, Shared } from './chatBots';
import { cleanDoc, cleanPart, Doc, keepBoth, Part, StoredDoc, StoredPart } from './chatDocs';
import { cleanSignal, Heard, StoredSignal } from './calls';
import { dropFiles } from './chatFiles';
import { rank } from './progression';
import { findSelf } from './selfProfile';
import { loadIdentity } from './identity';
import { findRef, refTo } from './workBoardStore';
import { mentioned } from './workComments';
import type { Ref } from './workBoards';
import type { SyncEngine } from './sync/engine';
import { belongs, ChatKey, Computer, followPrivate, makeChatKey, Member, newRoom, openWith, PrivateRoom, Sealed, sealFor, Team, withMember, withoutMember } from './sync/privateChannels';

/** This computer's private-message key, who's been checked, and what's been read. None of it means anything elsewhere, so it's left out of backups. */
export const CHAT_KEY_SETTING = 'biscuit_chat_key', CHECKED_KEY = 'biscuit_chat_checked', TEAM_KEY = 'biscuit_chat_team', SEEN_KEY = 'biscuit_chat_seen', TELL_KEY = 'biscuit_chat_tell';
const now = () => new Date().toISOString();
const put = (key: string, value: unknown) => db.settings.put({ key, value, updatedAt: now() } as any);
const setting = async (key: string) => (await db.settings.get(key))?.value as any;

// ---- who's who ----

/** The signed-in person's own entry on the team list. */
export function whoAmI(people: EmployeeProfile[]): EmployeeProfile | undefined {
  const who = loadIdentity();
  return who ? findSelf(people, who.name, who.email) : undefined;
}
export const isMine = (me: EmployeeProfile) => (r: Ref) => !!findRef([me], r);
export const samePerson = (people: EmployeeProfile[]) => (a: Ref, b: Ref) => a.id === b.id || (findRef(people, a) !== undefined && findRef(people, a)?.id === findRef(people, b)?.id);
export async function meRef(me: EmployeeProfile): Promise<Ref> {
  if (me.id == null) throw new Error('Add yourself to the team list first.');
  return refTo('person', me.id);
}

/** Someone's entry as it is now, with a sync ID, so what a screen is holding can't be out of date. */
async function current(p: EmployeeProfile): Promise<EmployeeProfile> {
  await meRef(p);
  return (await db.employees.get(p.id!))!;
}

// ---- everything, as this person sees it ----

export interface Raw { docs: StoredDoc[]; parts: StoredPart[]; signals: StoredSignal[]; shared: Shared[]; people: EmployeeProfile[]; channels: unknown[]; messages: unknown[]; reactions: unknown[]; rooms: PrivateRoom[]; seen: Seen | null; tell: Record<string, Tell>; team: Team | null; checked: string[] }
/** Reads the tables in one go. Kept apart from opening the messages, so a live query sees every change. */
export async function readRaw(): Promise<Raw> {
  const [people, channels, messages, reactions, rooms, seen, tell, team, checked, docs, parts, signals, shared] = await Promise.all([
    db.employees.toArray(), db.chatChannels.toArray(), db.chatMessages.toArray(), db.chatReactions.toArray(), db.chatRooms.toArray(),
    db.settings.get(SEEN_KEY), db.settings.get(TELL_KEY), db.settings.get(TEAM_KEY), db.settings.get(CHECKED_KEY),
    db.chatDocs.toArray(), db.chatParts.toArray(), db.chatSignals.toArray(), db.chatShared.toArray()]);
  return { docs, parts, signals, shared: shared.map(cleanShared).filter((x): x is Shared => !!x), people, channels, messages, reactions, rooms, seen: (seen?.value as Seen) ?? null, tell: (tell?.value as Raw['tell']) ?? {}, team: (team?.value as Team) ?? null, checked: Array.isArray(checked?.value) ? checked!.value as string[] : [] };
}

export interface Chat { docs: Doc[]; parts: Part[]; signals: Heard[]; bots: Bot[]; me: EmployeeProfile; people: EmployeeProfile[]; rooms: Room[]; private: PrivateRoom[]; messages: Message[]; reactions: Reaction[]; seen: Seen; tell: Record<string, Tell>; team: Team | null; checked: string[] }

// Opened messages, so each is only decrypted once while Biscuit is open.
const opened = new Map<string, unknown>();
async function open(room: PrivateRoom, what: Sealed, r: { id: string; channelId: string; kid?: string; box?: string }) {
  const key = `${r.id} ${r.box}`;
  if (!opened.has(key)) opened.set(key, await openWith(room, what, r));
  return opened.get(key);
}

export function roomName(r: Pick<PrivateRoom, 'kind' | 'name' | 'members'>, me: EmployeeProfile, people: EmployeeProfile[]): string {
  if (r.kind === 'private') return r.name;
  const others = r.members.filter((m) => !isMine(me)(m)).map((m) => findRef(people, m)?.name ?? m.name);
  return others.join(', ') || 'Just you';
}

export async function openChat(raw: Raw): Promise<Chat | null> {
  const me = whoAmI(raw.people);
  if (!me) return null;
  const channels = raw.channels.map(cleanChannel).filter((c): c is ChatChannel => !!c);
  const rooms: Room[] = [
    { id: GENERAL, channelId: GENERAL, name: 'General', about: 'For the whole team', kind: 'open' },
    ...channels.sort((a, b) => a.name.localeCompare(b.name)).map((c): Room => ({ id: c.id, channelId: c.id, name: c.name, about: c.about, kind: 'open', closed: c.closed, ...(c.outside ? { outside: c.outside } : {}), mine: isMine(me)(c.createdBy) })),
    ...raw.rooms.map((r): Room => ({ id: r.id, channelId: r.channelId, name: roomName(r, me, raw.people), kind: r.kind, members: r.members, mine: r.owner === raw.team?.account, removed: r.removed })).sort((a, b) => a.name.localeCompare(b.name)),
  ];
  const openRooms = new Set(rooms.filter((r) => r.kind === 'open').map((r) => r.id));
  const byKey = new Map(raw.rooms.flatMap((r) => Object.keys(r.keys).map((kid) => [kid, r] as const)));
  const messages: Message[] = [], reactions: Reaction[] = [];
  for (const x of raw.messages) {
    const m = cleanStored(x);
    if (!m) continue;
    const room = m.kid ? byKey.get(m.kid) : undefined;
    if (m.kid ? !room || room.channelId !== m.channelId : !openRooms.has(m.channelId)) continue;
    const said = cleanSaid(room ? await open(room, 'message', m) : m);
    if (said) messages.push({ ...said, id: m.id, at: m.at, room: room?.id ?? m.channelId, author: typeof m.author === 'string' ? m.author : undefined, gotAt: m.gotAt });
  }
  for (const x of raw.reactions as StoredReaction[]) {
    if (!x || typeof x.id !== 'string' || typeof x.messageId !== 'string') continue;
    const room = x.kid ? byKey.get(x.kid) : undefined;
    if (x.kid && !room) continue;
    const r = cleanReaction(room ? await open(room, 'reaction', x) : x);
    if (r) reactions.push({ ...r, id: x.id, messageId: x.messageId, room: room?.id ?? x.channelId });
  }
  // The same for everything else that can be in a private channel.
  const plain = async (x: { id: string; channelId: string; kid?: string; box?: string }, what: Sealed) => {
    if (!x || typeof x.id !== 'string' || typeof x.channelId !== 'string') return null;
    const room = x.kid ? byKey.get(x.kid) : undefined;
    if (x.kid ? !room || room.channelId !== x.channelId : !openRooms.has(x.channelId)) return null;
    return { room: room?.id ?? x.channelId, said: room ? await open(room, what, x) : x as any };
  };
  const docs: Doc[] = [], parts: Part[] = [], signals: Heard[] = [];
  for (const x of raw.docs) { const p = await plain(x, 'doc'), d = p && cleanDoc(x, p.said, p.room); if (d) docs.push(d); }
  const inDocs = new Set(docs.map((d) => d.id));
  for (const x of raw.parts) { const p = inDocs.has(x?.docId) && await plain(x, 'part'), d = p && cleanPart(x, p.said); if (d) parts.push(d); }
  for (const x of raw.signals) { const p = await plain(x, 'signal'), s = p && cleanSignal(p.said?.s); if (s && typeof x.at === 'string') signals.push({ id: x.id, room: p.room, at: x.at, s }); }
  const seen = raw.seen && typeof raw.seen.since === 'string' ? raw.seen : { since: now(), rooms: {}, ids: [] };
  return { docs, parts, signals, bots: raw.shared.filter((x): x is Bot => x.kind === 'bot'), me, people: raw.people, rooms, private: raw.rooms, messages, reactions, seen, tell: raw.tell, team: raw.team, checked: raw.checked };
}
export const loadChat = async () => openChat(await readRaw());

// ---- saying things ----

export async function roomFor(id: string): Promise<{ channelId: string; secret?: PrivateRoom; outside?: boolean }> {
  if (id === GENERAL) return { channelId: GENERAL };
  const secret = await db.chatRooms.get(id);
  if (secret) {
    if (secret.removed) throw new Error('You’re no longer in that channel.');
    return { channelId: secret.channelId, secret };
  }
  const c = cleanChannel(await db.chatChannels.get(id));
  if (!c) throw new Error('That channel no longer exists.');
  if (c.closed) throw new Error('That channel is closed.');
  return { channelId: c.id, ...(c.outside ? { outside: true } : {}) };
}
const problem = (text: string) => (!text ? 'Write something first.' : text.length > MAX_MESSAGE ? `Messages can be up to ${MAX_MESSAGE.toLocaleString(locale())} characters.` : null);

/** Everyone who can be pointed out in a room: the team, or whoever's in a private channel. */
export function peopleIn(room: Pick<Room, 'members'>, people: EmployeeProfile[]): EmployeeProfile[] {
  const here = people.filter((p) => p.status !== 'Dormant');
  return room.members ? here.filter((p) => room.members!.some((m) => findRef([p], m))) : here;
}

async function saidBy(me: EmployeeProfile, text: string, secret: PrivateRoom | undefined): Promise<Pick<Said, 'by' | 'text' | 'to'>> {
  const people = await db.employees.toArray();
  const to = mentioned(text, peopleIn({ members: secret?.members }, people).filter((p) => p.id !== me.id));
  const refs = await Promise.all(to.map((p) => refTo('person', p.id!)));
  return { by: await meRef(me), text, ...(refs.length ? { to: refs } : {}) };
}

/**
 * When a message is written: after everything already in the channel here, even if
 * this computer's clock is behind a colleague's, so an answer never shows above its
 * question. A clock that's more than a few minutes ahead is ignored.
 */
async function nextTime(channelId: string): Promise<string> {
  const t = Date.now(), last = await db.chatMessages.where('[channelId+at]').between([channelId, ''], [channelId, new Date(t + 300_000).toISOString()], true, true).last();
  return new Date(Math.max(t, last ? Date.parse(last.at) + 1 : 0)).toISOString();
}

export async function sendMessage(me: EmployeeProfile, room: string, raw: string, o: { replyTo?: string; links?: RecordLink[]; files?: FileRef[]; call?: string; doc?: string } = {}): Promise<string> {
  const text = raw.trim(), wrong = !text && (o.files?.length || o.call || o.doc) ? null : problem(text);
  if (wrong) throw new Error(wrong);
  const { channelId, secret, outside } = await roomFor(room);
  // They'd see it, or see half of it.
  if (outside && (o.call || o.doc || o.replyTo)) throw new Error('That can’t be done in a channel you share with a customer or supplier.');
  const said: Said = { ...(await saidBy(me, text, secret)), ...(o.replyTo ? { replyTo: o.replyTo } : {}), ...(o.links?.length ? { links: o.links.slice(0, 10) } : {}), ...(o.files?.length ? { files: o.files } : {}), ...(o.call ? { call: o.call } : {}), ...(o.doc ? { doc: o.doc } : {}) };
  const base = { id: newRecordId(), channelId, at: await nextTime(channelId) };
  await db.chatMessages.add(secret ? { ...base, ...(await sealFor(secret, 'message', base, said)) } : { ...base, ...said });
  return base.id;
}

/** Something said by a bot or an automation. The ID is worked out from what set it off, so it's only ever said once, whichever computers saw it. */
export async function sayAs(bot: { id: string; name: string }, room: string, raw: string, id: string, o: { replyTo?: string; links?: RecordLink[]; at?: string } = {}): Promise<boolean> {
  const { channelId, secret, outside } = await roomFor(room), text = raw.trim().slice(0, MAX_MESSAGE);
  if (outside) throw new Error('Automations and bots can’t write to customers or suppliers.');
  if (!text || (await db.chatMessages.get(id))) return false;
  const base = { id, channelId, at: o.at ?? await nextTime(channelId) }, said: Said = { by: { id: `${BOT}${bot.id}`, name: bot.name }, text, ...(o.replyTo ? { replyTo: o.replyTo } : {}), ...(o.links?.length ? { links: o.links } : {}) };
  const row = { ...base, ...(secret ? await sealFor(secret, 'message', base, said) : said), syncId: id };
  try { await db.chatMessages.add(row); return true; } catch (e: any) { if (e?.name === 'ConstraintError') return false; throw e; }
}

/** Something a customer or supplier wrote on their page. The ID is what the portal called it, so two computers collecting it save one. */
export async function sayFromOutside(from: Ref, channelId: string, raw: string, id: string, at: string, files: FileRef[] = []): Promise<boolean> {
  const text = raw.trim().slice(0, MAX_MESSAGE), { outside } = await roomFor(channelId);
  if (!outside || !isOutsider(from)) throw new Error('That channel isn’t shared with them.');
  if ((!text && !files.length) || (await db.chatMessages.get(id))) return false;
  // `at` is the portal's own clock, so it's the same on whichever computer collects it. `gotAt` makes it count as new here.
  try { await db.chatMessages.add({ id, channelId, at, by: from, text, ...(files.length ? { files } : {}), syncId: id, gotAt: now() } as any); return true; } catch (e: any) { if (e?.name === 'ConstraintError') return false; throw e; }
}

export const canManage = (me: EmployeeProfile) => rank(me.tier) >= 1 || me.department === 'MD' || me.department === 'IT';
async function mineOnly(me: EmployeeProfile, id: string, what: string) {
  const row = cleanStored(await db.chatMessages.get(id));
  if (!row) throw new Error('That message has been deleted.');
  const secret = row.kid ? (await db.chatRooms.toArray()).find((r) => Object.hasOwn(r.keys, row.kid!)) : undefined;
  if (row.kid && !secret) throw new Error('This computer can’t open that message.');
  const said = cleanSaid(secret ? await openWith(secret, 'message', row) : row);
  const now = await current(me);
  // No colleague wrote a bot's messages or a customer's, so anyone who manages people can clear them up.
  const tidying = what === 'delete' && !!said && (isBot(said.by) || isOutsider(said.by)) && canManage(now);
  if (!said || (!isMine(now)(said.by) && !tidying)) throw new Error(`Only whoever wrote a message can ${what} it.`);
  return { row, secret, said };
}

export async function editMessage(me: EmployeeProfile, id: string, raw: string): Promise<void> {
  const text = raw.trim();
  const { row, secret, said } = await mineOnly(me, id, 'change');
  const wrong = !text && said.files?.length ? null : problem(text);
  if (wrong) throw new Error(wrong);
  if (secret?.removed) throw new Error('You’re no longer in that channel.');
  const next: Said = { ...said, to: undefined, ...(await saidBy(me, text, secret)), editedAt: now() };
  await db.chatMessages.update(id, secret ? await sealFor(secret, 'message', row, next) : { ...next });
}
export async function deleteMessage(me: EmployeeProfile, id: string): Promise<void> {
  const { said } = await mineOnly(me, id, 'delete');
  await dropFiles(said.files ?? []);
  await db.transaction('rw', db.chatMessages, db.chatReactions, async () => {
    await db.chatMessages.delete(id);
    await db.chatReactions.where('messageId').equals(id).delete();
  });
}

/** Adds this person's reaction, or takes it back. Marking something as decided is one too. */
export async function react(me: EmployeeProfile, chat: Chat, m: Message, kind: string): Promise<void> {
  const own = isMine(await current(me));
  const mine = chat.reactions.filter((r) => r.messageId === m.id && r.room === m.room && r.kind === kind && own(r.by));
  if (mine.length) return db.chatReactions.bulkDelete(mine.map((r) => r.id));
  const { channelId, secret } = await roomFor(m.room);
  const said = { by: await meRef(me), kind }, base = { id: newRecordId(), channelId, messageId: m.id, at: now() };
  await db.chatReactions.add(secret ? { ...base, ...(await sealFor(secret, 'reaction', base, said)) } : { ...base, ...said });
}
export const isDecision = (chat: Pick<Chat, 'reactions'>, m: Message) => chat.reactions.some((r) => r.kind === DECISION && r.messageId === m.id && r.room === m.room);

/** A task on the Tasks screen from a message. A private message's words only go in once someone chooses to. */
export async function makeTask(title: string, assignee: string, dueDate: string, from?: string): Promise<string> {
  const t = title.trim();
  if (!t) throw new Error('Give the task a name.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new Error('Choose when it’s due.');
  // Named after the message it came from, so Catch up doesn't suggest it again.
  const named = from && `msg-${from}`, id = named && !(await db.tasks.get(named)) ? named : newRecordId();
  await db.tasks.put({ id, projectId: 'operations', title: t.slice(0, 200), assignee, status: 'Backlog', startDate: new Date().toLocaleDateString('sv-SE'), dueDate, priority: 'Medium', progress: 0, dependencies: [], durationDays: 1 });
  return id;
}
export { taskTitle };

// ---- channels ----

export async function addChannel(me: EmployeeProfile, raw: string, about = ''): Promise<string> {
  const name = raw.trim().replace(/^#+/, '').trim();
  if (!name) throw new Error('Give the channel a name.');
  if (name.length > 80) throw new Error('Names can be up to 80 characters.');
  const by = await meRef(me);
  return db.transaction('rw', db.chatChannels, async () => {
    const all = (await db.chatChannels.toArray()).map(cleanChannel);
    if (name.toLowerCase() === 'general' || all.some((c) => c && !c.closed && c.name.toLowerCase() === name.toLowerCase())) throw new Error('There’s already a channel with that name.');
    const id = newRecordId();
    await db.chatChannels.add({ id, name, ...(about.trim() ? { about: about.trim().slice(0, 300) } : {}), createdBy: by, createdAt: now() });
    return id;
  });
}
/** Whoever made it, or anyone who manages people. */
export const canClose = (r: Room, me: EmployeeProfile) => r.kind === 'open' && r.id !== GENERAL && (!!r.mine || rank(me.tier) >= 1 || me.department === 'MD');
export async function closeChannel(me: EmployeeProfile, id: string, closed: boolean): Promise<void> {
  const c = cleanChannel(await db.chatChannels.get(id));
  if (!c) throw new Error('That channel no longer exists.');
  if (!canClose({ id, channelId: id, name: c.name, kind: 'open', mine: isMine(await current(me))(c.createdBy) }, me)) throw new Error('Only whoever made a channel, or a manager, can close it.');
  await db.chatChannels.update(id, { closed: closed || undefined });
}

export async function teamAccount(): Promise<string> {
  const t = (await setting(TEAM_KEY)) as Team | undefined;
  if (!t?.account) throw new Error('Private messages need team sync, and it hasn’t finished its first sync yet. Try again in a minute.');
  return t.account;
}
/** The account goes with them only where the storage has accounts, so later changes to the team list can't let someone in. */
export async function member(p: EmployeeProfile, owner: string): Promise<Member> {
  const email = p.email?.trim().toLowerCase();
  return { ...(await refTo('person', p.id!)), ...(owner.includes('@') && email ? { account: email } : {}) };
}
export async function self(me: EmployeeProfile, owner: string): Promise<Member> { return { ...(await meRef(me)), ...(owner.includes('@') ? { account: owner } : {}) }; }

export async function addPrivateChannel(me: EmployeeProfile, raw: string, people: EmployeeProfile[]): Promise<string> {
  const name = raw.trim();
  if (!name) throw new Error('Give the channel a name.');
  if (name.length > 80) throw new Error('Names can be up to 80 characters.');
  const owner = await teamAccount();
  const room = newRoom(owner, 'private', name, [await self(me, owner), ...(await Promise.all(people.filter((p) => p.id !== me.id).map((p) => member(p, owner))))]);
  await db.chatRooms.put(room);
  return room.id;
}
/** The conversation with one person, made if there isn't one. */
export async function directWith(me: EmployeeProfile, other: EmployeeProfile): Promise<string> {
  [me, other] = await Promise.all([current(me), current(other)]);
  const had = (await db.chatRooms.toArray()).filter((r) => r.kind === 'direct' && !r.removed && r.members.length === 2 && r.members.some((m) => findRef([other], m)) && r.members.some((m) => findRef([me], m))).sort((a, b) => a.channelId.localeCompare(b.channelId))[0];
  if (had) return had.id;
  const owner = await teamAccount();
  const room = newRoom(owner, 'direct', '', [await self(me, owner), await member(other, owner)]);
  await db.chatRooms.put(room);
  return room.id;
}
async function ownRoom(id: string): Promise<PrivateRoom> {
  const r = await db.chatRooms.get(id);
  if (!r || r.kind !== 'private') throw new Error('That channel no longer exists.');
  if (r.owner !== (await teamAccount())) throw new Error('Only whoever made a private channel can change who’s in it.');
  return r;
}
export async function addToRoom(id: string, p: EmployeeProfile): Promise<void> {
  const r = await ownRoom(id);
  p = await current(p);
  if (r.members.some((m) => findRef([p], m))) return;
  await db.chatRooms.put(withMember(r, await member(p, r.owner)));
}
export async function takeOut(id: string, who: Ref): Promise<void> {
  const r = await ownRoom(id);
  if (r.members[0]?.id === who.id) throw new Error('You made this channel, so you can’t leave it.');
  await db.chatRooms.put(withoutMember(r, (m) => m.id === who.id));
}
/** The owner has compared a code with a colleague, so that computer is theirs. */
export async function confirmComputer(fp: string): Promise<void> {
  const was = await setting(CHECKED_KEY);
  await put(CHECKED_KEY, [...new Set([...(Array.isArray(was) ? was : []), fp])]);
}
/** Where each member stands: which of their computers can open the channel, and which are waiting for their code to be checked. */
export function standing(chat: Chat, room: Room): { member: Member; ready: Computer[]; waiting: Computer[] }[] {
  const checked = new Set(chat.checked), same = samePerson(chat.people);
  const r = chat.private.find((x) => x.id === room.id);
  return (r?.members ?? []).map((m) => {
    const theirs = (chat.team?.computers ?? []).filter((c) => (m.account && c.account === m.account) || same(c.person, m));
    const ready = theirs.filter((c) => belongs(c, m, checked, same) || (isMine(chat.me)(m) && c.account === chat.team?.account));
    return { member: m, ready, waiting: theirs.filter((c) => !ready.includes(c)) };
  });
}

// ---- what's been read, and what to be told about ----

export async function startSeen(): Promise<void> { if (!(await setting(SEEN_KEY))) await put(SEEN_KEY, { since: now(), rooms: {}, ids: [] } satisfies Seen); }
/** Remembers a channel was looked at, and which mentions and replies were seen. */
export async function markRead(room: string | null, ids: string[] = []): Promise<void> {
  await db.transaction('rw', db.settings, db.chatMessages, async () => {
    const was: Seen = (await setting(SEEN_KEY)) ?? { since: now(), rooms: {}, ids: [] };
    let all = [...new Set([...was.ids, ...ids])];
    // Forget deleted ones now and then, so the list can't grow for ever.
    if (all.length > 2000) { const live = new Set(await db.chatMessages.toCollection().primaryKeys()); all = all.filter((id) => live.has(id)).slice(-2000); }
    await put(SEEN_KEY, { ...was, ids: all, rooms: room ? { ...was.rooms, [room]: now() } : was.rooms });
  });
}
export async function setTell(room: string, how: Tell): Promise<void> {
  await db.transaction('rw', db.settings, async () => { await put(TELL_KEY, { ...((await setting(TELL_KEY)) ?? {}), [room]: how }); });
}

// ---- records ----

const TABLES: Record<LinkKind, string> = { customer: 'contacts', invoice: 'invoices', quote: 'quotes', job: 'jobs', ticket: 'customerTickets', purchase: 'purchaseOrders', order: 'dispatchOrders', approval: 'approvals' };
export const nameOf = (kind: LinkKind, r: any): string => {
  switch (kind) {
    case 'customer': return r.company || r.name || 'Customer';
    case 'invoice': return `${r.number || 'Draft invoice'}, ${r.customerName || 'no customer'}`;
    case 'quote': return `${r.number}, ${r.customerName}`;
    case 'job': return `${r.number}, ${r.title}`;
    case 'ticket': return `${r.ticketNumber}, ${r.company || r.customerName}`;
    case 'purchase': return `${r.poNumber}, ${r.vendorName}`;
    case 'order': return `${r.orderNumber}, ${r.customer}`;
    case 'approval': return r.title || 'Approval';
  }
};
/** A link to a record, giving it a sync ID if it hasn't got one yet. */
export async function linkTo(kind: LinkKind, id: number | string): Promise<RecordLink> {
  const t = db.table(TABLES[kind]);
  return db.transaction('rw', t, async () => {
    const row = await t.get(id);
    if (!row || row.isDeleted) throw new Error('That record no longer exists.');
    if (!row.syncId) { row.syncId = newRecordId(); await t.update(id, { syncId: row.syncId }); }
    return { kind, id: row.syncId, name: String(nameOf(kind, row)).slice(0, 200) };
  });
}
/** The sync IDs messages may know a record by. */
export async function idsOf(kind: LinkKind, id: number | string): Promise<string[]> {
  const row = await db.table(TABLES[kind]).get(id);
  return [row?.syncId, ...(Array.isArray(row?.syncAliases) ? row.syncAliases : [])].filter((x) => typeof x === 'string' && x);
}
export type Rows = Partial<Record<LinkKind, any[]>>;
export async function loadRecords(kinds: LinkKind[]): Promise<Rows> {
  const all = await Promise.all(kinds.map(async (k) => [k, (await db.table(TABLES[k]).toArray()).filter((r: any) => !r.isDeleted)] as const));
  return Object.fromEntries(all);
}
export const findRecord = (rows: Rows, l: RecordLink): any => rows[l.kind]?.find((r) => r.syncId === l.id || (Array.isArray(r.syncAliases) && r.syncAliases.includes(l.id)));

// ---- team sync ----

let key: Promise<ChatKey> | null = null;
/** This browser's key, made once. If it can't be kept, there isn't one: a new key every visit would lock people out of their own messages. */
export function chatKey(): Promise<ChatKey> {
  key ??= (async () => {
    const saved = (await setting(CHAT_KEY_SETTING)) as ChatKey | undefined;
    if (saved?.privateKey instanceof CryptoKey && saved.fp && saved.jwk) return saved;
    const made = await makeChatKey();
    await put(CHAT_KEY_SETTING, made);
    return made;
  })();
  key.catch(() => { key = null; });
  return key;
}

/** Runs with each team sync, once colleagues' changes are in. True if there's something new to send. */
export async function followChat(engine: SyncEngine, spaceId: string, writes: boolean): Promise<boolean> {
  const people = await db.employees.toArray(), me = whoAmI(people);
  if (!me || me.id == null) return false;
  const before = await db.chatRooms.toArray();
  const checked = await setting(CHECKED_KEY);
  const r = await followPrivate(engine, spaceId, { me: await meRef(me), key: await chatKey(), rooms: before, checked: new Set(Array.isArray(checked) ? checked : []), same: samePerson(people), writes });
  await db.transaction('rw', db.chatRooms, async () => {
    for (const room of r.rooms) {
      const had = await db.chatRooms.get(room.id);
      if (!had || room.epoch > had.epoch) await db.chatRooms.put(room); // someone may have changed it meanwhile
    }
  });
  const team = JSON.stringify(r.team);
  if (team !== JSON.stringify(await setting(TEAM_KEY))) await put(TEAM_KEY, r.team);
  await stampAuthors(engine);
  return (await keepBoth(engine, spaceId, await db.chatRooms.toArray())) || r.changed;
}

/** Notes which account really wrote each message, and when it got here. */
async function stampAuthors(engine: SyncEngine): Promise<void> {
  const rows = (await db.chatMessages.toArray()) as (StoredMessage & { syncId?: string; syncVersion?: string; synced?: boolean })[];
  const at = now();
  for (const m of rows) {
    if (!m.syncId || !m.syncVersion || m.authorOf === m.syncVersion) continue;
    const r = engine.get(m.syncId), author = r ? engine.authorOf(r).toLowerCase() : '';
    if (!author) continue;
    await db.chatMessages.update(m.id, { author, authorOf: m.syncVersion, ...(m.synced && !m.gotAt ? { gotAt: at } : {}) });
  }
}

/** The account a message came from, if it isn't the one of the person it says wrote it. */
export function writtenBySomeoneElse(m: Message, people: EmployeeProfile[]): string | null {
  const email = findRef(people, m.by)?.email?.trim().toLowerCase();
  return m.author?.includes('@') && email && m.author !== email ? m.author : null;
}
