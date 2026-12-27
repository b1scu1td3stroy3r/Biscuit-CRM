import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { DEVICE_SETTINGS, EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';
import { saveIdentity } from '../packages/storage/src/identity';
import { about, catchUp, cleanChannel, cleanSaid, cleanStored, DECISION, forMe, GENERAL, Message, Reaction, Room, search, Seen, taskTitle, threads, unreadIn } from '../packages/storage/src/messages';
import { addChannel, addPrivateChannel, addToRoom, closeChannel, deleteMessage, directWith, editMessage, followChat, linkTo, loadChat, makeTask, markRead, peopleIn, react, sendMessage, standing, startSeen, takeOut, TEAM_KEY, writtenBySomeoneElse } from '../packages/storage/src/messageStore';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, outgoingData, recordLocalChanges } from '../packages/storage/src/sync/tableBridge';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };

const person = (id: number, name: string, x: Partial<EmployeeProfile> = {}): EmployeeProfile => ({ id, name, email: `${name.split(' ')[0].toLowerCase()}@firm.test`, role: 'Staff', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...x });
const boss = person(1, 'Mia Boss', { tier: 'Director', department: 'MD' }), sam = person(2, 'Sam Smith'), zed = person(3, 'Zed Ali');
const as = (p: EmployeeProfile) => saveIdentity({ provider: 'google', email: p.email!, name: p.name, personal: false, role: p.department, roleSource: 'chosen' });
beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, sam, zed].map((p) => ({ ...p }))); as(boss); });

describe('open channels', () => {
  it('messages, replies, mentions and reactions', async () => {
    const id = await addChannel(boss, '#Sales', 'Leads and orders');
    await expect(addChannel(sam, 'sales')).rejects.toThrow('already');
    await expect(addChannel(sam, 'General')).rejects.toThrow('already');
    const m = await sendMessage(boss, id, 'Can we do 50 by Friday, @Sam Smith?');
    await sendMessage(sam, id, 'Yes', { replyTo: m });
    const c = (await loadChat())!;
    expect(c.rooms.map((r) => r.name)).toEqual(['General', 'Sales']);
    const [t] = threads(c.messages, id);
    expect([t.message.to?.map((p) => p.name), t.replies.map((r) => r.text)]).toEqual([['Sam Smith'], ['Yes']]);
    await react(boss, c, t.message, '👍');
    let now = (await loadChat())!;
    expect(now.reactions.map((r) => [r.kind, r.by.name])).toEqual([['👍', 'Mia Boss']]);
    await react(boss, now, t.message, '👍'); // again takes it back
    now = (await loadChat())!;
    expect(now.reactions).toEqual([]);
  });
  it('only whoever wrote it can change or delete it', async () => {
    const m = await sendMessage(sam, GENERAL, 'Hello @Zed Ali');
    await expect(editMessage(boss, m, 'x')).rejects.toThrow('whoever wrote');
    await expect(deleteMessage(boss, m)).rejects.toThrow('whoever wrote');
    await editMessage(sam, m, 'Hello all');
    const [e] = (await loadChat())!.messages;
    expect([e.text, e.to, !!e.editedAt]).toEqual(['Hello all', undefined, true]);
    const r = await sendMessage(boss, GENERAL, 'Hi', { replyTo: m });
    await deleteMessage(sam, m);
    expect(threads((await loadChat())!.messages, GENERAL)).toMatchObject([{ message: { id: r }, orphan: true }]); // the answer isn't lost
  });
  it('closed ones can be read, not written in, and only some can close them', async () => {
    const id = await addChannel(boss, 'Old');
    await expect(closeChannel(sam, id, true)).rejects.toThrow('manager');
    await closeChannel(boss, id, true);
    await expect(sendMessage(boss, id, 'x')).rejects.toThrow('closed');
    expect(await addChannel(boss, 'Old')).not.toBe(id);
  });
  it('an answer comes after what it answers, whatever the clocks say', async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString(), by = { id: 'x', name: 'Fast clock' };
    await db.chatMessages.bulkAdd([{ id: 'q', channelId: GENERAL, at: at(60_000), by, text: 'Question' }, { id: 'odd', channelId: GENERAL, at: at(86_400_000), by, text: 'From tomorrow' }]);
    for (const t of ['one', 'two', 'three']) await sendMessage(boss, GENERAL, t);
    expect(threads((await loadChat())!.messages, GENERAL).map((t) => t.message.text)).toEqual(['Question', 'one', 'two', 'three', 'From tomorrow']);
  });
  it('refuses empty and enormous messages', async () => {
    await expect(sendMessage(boss, GENERAL, '  ')).rejects.toThrow('Write something');
    await expect(sendMessage(boss, GENERAL, 'x'.repeat(4001))).rejects.toThrow('4,000');
  });
  it('odd ones from a colleague’s computer can’t crash a screen', async () => {
    for (const bad of [null, 'x', {}, { text: 4 }]) expect(cleanSaid(bad)).toBeNull();
    for (const bad of [null, { id: 'a', channelId: 'b', at: 'later' }, { id: 1, channelId: 'b', at: '2026-01-01' }]) expect(cleanStored(bad)).toBeNull();
    for (const bad of [null, { id: 'general', name: 'Mine now' }, { id: 'x', name: {} }]) expect(cleanChannel(bad)).toBeNull();
    expect(cleanSaid({ text: 'a', by: 7, to: [null, { id: 1 }], links: [{ kind: 'nope', id: 'a', name: 'b' }, { kind: 'job', id: 'j', name: 'J' }] })).toEqual({ by: { id: '', name: 'Someone' }, text: 'a', links: [{ kind: 'job', id: 'j', name: 'J' }] });
    await db.chatMessages.bulkAdd([{ id: 'x', channelId: GENERAL, at: '2026-01-01', text: {} }, { id: 'y', channelId: GENERAL, at: '2026-01-01', kid: 'nope', box: 'zz' }] as any);
    await db.chatReactions.add({ id: 'r', messageId: 'x', channelId: GENERAL, at: '', kind: '<b>', by: { id: 'a', name: 'A' } } as any);
    expect(await loadChat()).toMatchObject({ messages: [], reactions: [] });
  });
});

describe('messages about records', () => {
  it('show on the record, with their replies', async () => {
    const id = (await db.contacts.add({ name: 'Jo', company: 'Acme', stage: 'Lead', updatedAt: '' } as any)) as number;
    const l = await linkTo('customer', id);
    expect(await linkTo('customer', id)).toEqual(l);
    const m = await sendMessage(boss, GENERAL, 'They want 50 more', { links: [l] });
    await sendMessage(sam, GENERAL, 'We have 30', { replyTo: m });
    await sendMessage(sam, GENERAL, 'Something else');
    expect(about((await loadChat())!.messages, 'customer', l.id).map((x) => x.text)).toEqual(['They want 50 more', 'We have 30']);
    await expect(linkTo('job', 'gone')).rejects.toThrow('no longer exists');
  });
  it('become a task', async () => {
    expect(taskTitle({ text: '@Sam Smith, ring Acme about Friday\nmore', to: [{ id: '2', name: 'Sam Smith' }] })).toBe('ring Acme about Friday');
    const id = await makeTask('Ring Acme', 'Sam Smith', '2027-01-05');
    expect(await db.tasks.get(id)).toMatchObject({ title: 'Ring Acme', assignee: 'Sam Smith', dueDate: '2027-01-05', status: 'Backlog' });
    await expect(makeTask('x', '', 'soon')).rejects.toThrow('due');
  });
});

describe('reading', () => {
  const ref = (n: string) => ({ id: n, name: n }), mine = (r: { id: string }) => r.id === 'me';
  const m = (id: string, by: string, at: string, x: Partial<Message> = {}): Message => ({ id, room: 'r', by: ref(by), at: `2026-12-${at}T10:00:00.000Z`, text: id, ...x });
  const rooms = [{ id: 'r', channelId: 'r', name: 'R', kind: 'open' }, { id: 'd', channelId: 'd', name: 'D', kind: 'direct' }] as Room[];
  const seen = (x: Partial<Seen> = {}): Seen => ({ since: '2026-12-10T00:00:00.000Z', rooms: {}, ids: [], ...x });
  it('counts what’s new, including one sent offline before the last visit', () => {
    const all = [m('old', 'a', '01'), m('mine', 'me', '12'), m('a', 'a', '12'), m('late', 'a', '13', { gotAt: '2026-12-20T00:00:00.000Z' })];
    expect(unreadIn(all, 'r', seen(), mine)).toBe(2);
    expect(unreadIn(all, 'r', seen({ rooms: { r: '2026-12-15T00:00:00.000Z' } }), mine)).toBe(1);
    expect(unreadIn(all, 'r', seen({ rooms: { r: '2026-12-21T00:00:00.000Z' } }), mine)).toBe(0);
  });
  it('gathers mentions, direct messages and replies to you', () => {
    const all = [m('q', 'me', '11'), m('reply', 'a', '12', { replyTo: 'q' }), m('at', 'a', '13', { to: [ref('me')] }), m('dm', 'a', '14', { room: 'd' }), m('chat', 'a', '15'), m('other', 'b', '16', { replyTo: 'chat' })];
    expect(forMe(all, rooms, seen(), mine).map((x) => [x.message.id, x.why])).toEqual([['dm', 'direct'], ['at', 'mention'], ['reply', 'reply']]);
    expect(forMe(all, rooms, seen({ ids: ['at'], rooms: { d: '2026-12-20T00:00:00.000Z' } }), mine).map((x) => x.message.id)).toEqual(['reply']);
  });
  it('finds words, people, records and dates', () => {
    const all = [m('Café order for Friday', 'a', '12'), m('b', 'Zoë', '13', { links: [{ kind: 'invoice', id: 'i', name: 'INV-7, Acme' }] })];
    const ids = (q: any) => search(all, q).map((x) => x.id);
    expect([ids({ words: 'friday cafe' }), ids({ words: 'zoe' }), ids({ words: 'inv-7' }), ids({ words: '', kind: 'invoice' }), ids({ words: '' }), ids({ words: 'friday', from: '2026-12-13' })]).toEqual([['Café order for Friday'], ['b'], ['b'], ['b'], [], []]);
  });
  it('catches you up', () => {
    const link = { kind: 'job' as const, id: 'j', name: 'J-1' };
    const all = [m('1', 'a', '12', { text: 'Friday or Monday?' }), m('2', 'b', '13', { replyTo: '1', text: 'Friday' }), m('3', 'a', '14', { text: 'Who has the keys?', links: [link] }), m('4', 'a', '15', { replyTo: '3', text: 'Anyone?' })];
    const re = (messageId: string, kind: string, by = 'b'): Reaction => ({ id: `${messageId}${kind}`, room: 'r', messageId, by: ref(by), kind });
    const c = catchUp(all, [re('2', DECISION), re('3', '👀')]);
    expect([c.decisions.map((x) => x.id), c.questions.map((x) => x.id), c.records, c.people]).toEqual([['2'], ['3'], [link], ['a', 'b']]);
    expect(catchUp(all, [re('3', '👍')]).questions).toEqual([]);
  });
});

describe('private ones', () => {
  const account = (a: string) => db.settings.put({ key: TEAM_KEY, value: { account: a, computers: [] }, updatedAt: '' } as any);
  it('need team sync first', async () => { await expect(directWith(boss, sam)).rejects.toThrow('team sync'); });
  it('are stored sealed: words, names, links and reactions', async () => {
    await account(boss.email!);
    const id = await addPrivateChannel(boss, 'Pay review', [sam]);
    const m = await sendMessage(boss, id, 'Sam Smith gets £500, @Zed Ali');
    await react(boss, (await loadChat())!, (await loadChat())!.messages[0], '🎉');
    const c = (await loadChat())!;
    expect([c.messages[0].text, c.messages[0].room, c.messages[0].to, c.reactions[0].kind]).toEqual(['Sam Smith gets £500, @Zed Ali', id, undefined, '🎉']); // Zed isn't in it, so he isn't told
    const kept = JSON.stringify([await db.chatMessages.toArray(), await db.chatReactions.toArray(), await db.chatChannels.toArray()]);
    for (const w of ['£500', 'Mia', 'Pay review', '🎉']) expect(kept).not.toContain(w);
    await editMessage(boss, m, 'Later');
    expect((await loadChat())!.messages[0]).toMatchObject({ text: 'Later' });
    expect(peopleIn(c.rooms.find((r) => r.id === id)!, c.people).map((p) => p.name)).toEqual(['Mia Boss', 'Sam Smith']);
  });
  it('one conversation each, and the owner decides who’s in a channel', async () => {
    await account(boss.email!);
    expect(await directWith(boss, sam)).toBe(await directWith(boss, sam));
    expect((await loadChat())!.rooms.find((r) => r.kind === 'direct')!.name).toBe('Sam Smith');
    const id = await addPrivateChannel(boss, 'P', [sam]);
    await addToRoom(id, zed); await addToRoom(id, zed);
    const r = (await db.chatRooms.get(id))!, before = r.kid;
    expect(r.members.map((x) => x.account)).toEqual(['mia@firm.test', 'sam@firm.test', 'zed@firm.test']);
    await expect(takeOut(id, r.members[0])).rejects.toThrow('You made');
    await takeOut(id, r.members[1]);
    expect((await db.chatRooms.get(id))!.kid).not.toBe(before);
    await account('zed@firm.test');
    await expect(takeOut(id, r.members[2])).rejects.toThrow('Only whoever made');
  });
  it('keys and what’s been read stay out of backups', () => {
    expect(EXCLUDED_TABLES.has('chatRooms')).toBe(true);
    for (const k of ['biscuit_chat_key', 'biscuit_chat_checked', TEAM_KEY, 'biscuit_chat_seen', 'biscuit_chat_tell']) expect(DEVICE_SETTINGS.has(k), k).toBe(true);
  });
  it('the reading list is kept', async () => {
    await startSeen(); const s = (await loadChat())!.seen;
    await markRead(GENERAL, ['a']); await startSeen();
    expect((await loadChat())!.seen).toMatchObject({ since: s.since, ids: ['a'], rooms: { [GENERAL]: expect.any(String) } });
  });
});

describe('through team sync', () => {
  const specs = SYNCED_TABLES.filter((s) => ['chatChannels', 'chatMessages', 'chatReactions'].includes(s.table));
  const table = (name: string): LocalTable => ({ all: () => db.table(name).toArray(), add: (r) => db.table(name).add(r), update: async (k, c) => void (await db.table(name).update(k as any, c)), remove: async (k) => void (await db.table(name).delete(k as any)) });
  it('shares the three tables, and nothing about this computer', () => {
    expect(specs.map((s) => [s.table, ENTITY_LABELS[s.entityType]])).toEqual([['chatChannels', 'Channel'], ['chatMessages', 'Message'], ['chatReactions', 'Reaction']]);
    expect(outgoingData(specs[1], { id: '1', text: 'x', author: 'a', authorOf: 'v', gotAt: 't' })).toEqual({ id: '1', text: 'x' });
  });
  it('one browser, then the other: a private message arrives, and a borrowed name shows', async () => {
    const cloud = new MemoryCloud();
    cloud.createSpace('co', 'Company', { [boss.email!]: 'write', [sam.email!]: 'write' });
    await db.employees.toCollection().modify((p: any) => { p.syncId = `S${p.id}`; });
    // The database is one browser at a time, so each person's is put away and brought back.
    type Kept = { engine: SyncEngine; meta: BridgeMeta; rows: Record<string, any[]> };
    const mem = await import('../packages/storage/src/sync/privateChannels'), messageStore = await import('../packages/storage/src/messageStore');
    const keys = { [boss.name]: await mem.makeChatKey(), [sam.name]: await mem.makeChatKey() };
    void messageStore;
    const pcs: Record<string, Kept> = Object.fromEntries([boss, sam].map((p) => [p.name, { engine: new SyncEngine(new MemoryLogStore(cloud, p.email!), newSyncState(`${p.id}-pc`, p.name)), meta: { known: {} }, rows: {} }]));
    const TABLES = ['chatChannels', 'chatMessages', 'chatReactions', 'chatRooms', 'settings'];
    const on = async (p: EmployeeProfile, f: () => Promise<void>) => {
      as(p); const pc = pcs[p.name];
      for (const t of TABLES) { await db.table(t).clear(); await db.table(t).bulkPut(pc.rows[t] ?? []); }
      await f();
      for (const s of specs) await recordLocalChanges(pc.engine, table(s.table), s, 'co', pc.meta);
      await pc.engine.sync('co');
      for (const s of specs) await applyRemoteChanges(pc.engine, table(s.table), s, 'co', pc.meta);
      const people = await db.employees.toArray();
      const r = await mem.followPrivate(pc.engine, 'co', { me: { id: `S${p.id}`, name: p.name }, key: keys[p.name], rooms: await db.chatRooms.toArray(), checked: new Set(), same: (a, b) => a.id === b.id, writes: true });
      await db.chatRooms.bulkPut(r.rooms); await db.settings.put({ key: TEAM_KEY, value: r.team, updatedAt: '' } as any);
      if (r.changed) await pc.engine.push();
      void people;
      for (const t of TABLES) pc.rows[t] = await db.table(t).toArray();
    };
    const idle = async () => {};
    for (let i = 0; i < 2; i++) { await on(boss, idle); await on(sam, idle); }
    let id = '';
    await on(boss, async () => { id = await directWith(boss, sam); await sendMessage(boss, id, 'Between us'); await sendMessage(boss, GENERAL, 'Morning all'); });
    await on(sam, idle); await on(sam, idle);
    const c = (await loadChat())!;
    expect(c.messages.map((m) => m.text).sort()).toEqual(['Between us', 'Morning all']);
    expect(c.rooms.find((r) => r.kind === 'direct')!.name).toBe('Mia Boss');
    expect(standing(c, c.rooms.find((r) => r.kind === 'direct')!).map((s) => s.ready.length)).toEqual([1, 1]);
    // Sam writes one as Mia. The storage knows better.
    await on(sam, async () => { await db.chatMessages.add({ id: 'fake', channelId: GENERAL, at: '2030-01-01T00:00:00Z', by: { id: 'S1', name: boss.name }, text: 'Pay Sam double' }); });
    await on(boss, idle);
    as(boss); (await import('../packages/storage/src/messageStore')).chatKey().catch(() => {});
    await followChat(pcs[boss.name].engine, 'co', false);
    const said = (await loadChat())!, fake = said.messages.find((m) => m.id === 'fake')!, real = said.messages.find((m) => m.text === 'Morning all')!;
    expect([writtenBySomeoneElse(fake, said.people), writtenBySomeoneElse(real, said.people)]).toEqual(['sam@firm.test', null]);
    expect(fake.gotAt).toBeTruthy();
  });
});
