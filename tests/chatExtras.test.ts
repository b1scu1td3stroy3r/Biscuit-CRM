import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { saveIdentity } from '../packages/storage/src/identity';
import { cleanFileName, cleanSaid, FileRef, GENERAL, inShort, isBot, search } from '../packages/storage/src/messages';
import { addChannel, addPrivateChannel, deleteMessage, editMessage, loadChat, react, roomFor, sayAs, sendMessage, TEAM_KEY } from '../packages/storage/src/messageStore';
import { addFile, canPlay, dropFiles, fetchFile, isPicture, openFile, safeType, sealFile, sendFiles } from '../packages/storage/src/chatFiles';
import { addPart, asText, between, bothChanges, cleanPart, inOrder, keepBoth, makeDoc, movePart, removePart, savePart } from '../packages/storage/src/chatDocs';
import { allowed, Asked, readCommand, reply } from '../packages/storage/src/chatCommands';
import { CHAT_RULES, ChatRule, cleanRule, hits, lastDue, loadRules, ruleProblem, runChatRules, saveChatRule, says, switchChatRule, World } from '../packages/storage/src/chatRules';
import { Bot, BOT_KEYS, cleanShared, passCommands, receivePost, removeBot, saveBot } from '../packages/storage/src/chatBots';
import { DEVICE_SETTINGS, EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { newRoom, sealFor } from '../packages/storage/src/sync/privateChannels';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { fail, ok } from '../packages/storage/src/contract/types';

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
const person = (id: number, name: string, x: Partial<EmployeeProfile> = {}): EmployeeProfile => ({ id, name, email: `${name.split(' ')[0].toLowerCase()}@firm.test`, role: 'Staff', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...x });
const boss = person(1, 'Mia Boss', { tier: 'Director', department: 'MD' }), sam = person(2, 'Sam Smith');
const as = (p: EmployeeProfile) => saveIdentity({ provider: 'google', email: p.email!, name: p.name, personal: false, role: p.department, roleSource: 'chosen' });
beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...boss }, { ...sam }]); as(boss); await db.settings.put({ key: TEAM_KEY, value: { account: boss.email, computers: [] }, updatedAt: '' } as any); });
const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const words = async () => (await loadChat())!.messages.sort((a, b) => a.at.localeCompare(b.at)).map((m) => m.text);

describe('files', () => {
  const shared = () => { const files = new Map<string, string>(); let down = false; return { files, set down(v: boolean) { down = v; }, place: { spaceId: 'co', store: { putFile: async (_: string, id: string, b: string) => (down ? fail<void>('provider_outage', 'Offline') : (files.set(id, b), ok(undefined))), getFile: async (_: string, id: string) => (files.has(id) ? ok(files.get(id)!) : fail<string>('not_found', 'x')), dropFile: async (_: string, id: string) => (down ? fail<void>('provider_outage', 'Offline') : (files.delete(id), ok(undefined))) } } }; };
  it('go up encrypted, come down whole, and wait if there’s no connection', async () => {
    const big = new Uint8Array(100_003).map((_, i) => i * 7), s = shared();
    const f = await addFile({ name: 'plan.pdf', type: 'application/pdf', bytes: big.buffer as ArrayBuffer });
    s.down = true;
    expect([await sendFiles(s.place), (await db.chatFiles.get(f.id))!.state, (await db.chatFiles.get(f.id))!.problem]).toEqual([0, 'waiting', 'Offline']);
    s.down = false;
    expect([await sendFiles(s.place), await sendFiles(s.place), (await db.chatFiles.get(f.id))!.state]).toEqual([1, 0, 'sent']);
    await db.chatFiles.clear(); // as on a colleague's computer
    expect(new Uint8Array(await fetchFile(f, s.place))).toEqual(big);
    expect((await db.chatFiles.get(f.id))!.state).toBe('here');
  });
  it('swapped or changed ones don’t open', async () => {
    const a = await addFile({ name: 'a', type: '', bytes: bytes('real invoice') }), body = await sealFile(a.id, a.key, bytes('real invoice'));
    await expect(openFile(crypto.randomUUID(), a.key, body)).rejects.toThrow('changed');
    await expect(openFile(a.id, a.key, body.slice(0, -4) + 'AAAA')).rejects.toThrow('changed');
    await expect(openFile(a.id, a.key, '<html>')).rejects.toThrow('damaged');
    expect(new TextDecoder().decode(await openFile(a.id, a.key, body))).toBe('real invoice');
  });
  it('can’t run as a page or hide what they are', () => {
    const f = (type: string, kind: FileRef['kind'] = 'file') => ({ id: '', name: '', size: 1, key: '', type, kind });
    for (const t of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/javascript']) for (const k of ['file', 'video'] as const) expect([safeType(f(t, k)), isPicture(f(t, k)), canPlay(f(t, k))]).toEqual(['application/octet-stream', false, false]);
    expect(safeType(f('video/webm', 'video'))).toBe('video/webm');
    expect(cleanFileName('../../etc/pass\u202Efdp.exe')).toBe('_.._etc_pass_fdp.exe');
    expect([cleanFileName('...'), cleanFileName('a/b\\c:d')]).toEqual(['file', 'a_b_c_d']);
    const good = { id: crypto.randomUUID(), key: 'a'.repeat(43), kind: 'file', name: 'x', type: 'text/plain', size: 3 };
    expect(cleanSaid({ text: '', by: {}, files: [good, { ...good, id: '../x' }, { ...good, key: 'short' }, { ...good, kind: 'exe' }, null] })!.files).toHaveLength(1);
  });
  it('are kept through an edit, and go when the message does', async () => {
    const f = await addFile({ name: 'a.txt', type: 'text/plain', bytes: bytes('x') }), s = shared();
    const m = await sendMessage(boss, GENERAL, '', { files: [f] });
    await sendFiles(s.place);
    await editMessage(boss, m, 'Now with words'); await editMessage(boss, m, '');
    expect((await loadChat())!.messages[0].files).toEqual([f]);
    await deleteMessage(boss, m); await sendFiles(s.place);
    expect([s.files.size, await db.chatFiles.count()]).toEqual([0, 0]);
  });
  it('too big or empty ones are refused', async () => {
    await expect(addFile({ name: 'v.mp4', type: '', bytes: new ArrayBuffer(21 * 1048576) })).rejects.toThrow('21 MB');
    await expect(addFile({ name: 'e', type: '', bytes: new ArrayBuffer(0) })).rejects.toThrow('empty');
  });
  it('deleting one before it’s gone never leaves it behind', async () => {
    const f = await addFile({ name: 'a', type: '', bytes: bytes('x') }), s = shared();
    const slow = { ...s.place, store: { ...s.place.store, putFile: async (a: string, id: string, b: string) => { await dropFiles([f]); return s.place.store.putFile(a, id, b); } } };
    await sendFiles(slow); await sendFiles(s.place);
    expect(s.files.size).toBe(0);
  });
});

describe('documents', () => {
  const parts = async (id: string) => (await loadChat())!.parts.filter((p) => p.docId === id).sort(inOrder).map((p) => p.text);
  it('there’s always room between two parts', () => {
    let list = [between()];
    for (let i = 0; i < 300; i++) { const at = (i * 7919) % (list.length + 1); const k = between(list[at - 1], list[at]); expect(k > (list[at - 1] ?? '') && (!list[at] || k < list[at]), `${list[at - 1]} < ${k} < ${list[at]}`).toBe(true); list.splice(at, 0, k); }
    let a = '', b = 'i'; for (let i = 0; i < 80; i++) b = between(a, b); // always at the top
    expect(b.length).toBeLessThan(40);
  });
  it('parts can be added, moved, changed and taken out', async () => {
    const by = { id: 'a', name: 'A' }, room = await roomFor(GENERAL), id = await makeDoc(by, room, 'Plan', 'blank');
    const [first] = await db.chatParts.toArray();
    await savePart(by, undefined, { id: first.id, kind: 'text', text: 'one' }, '');
    const two = await addPart(by, room, id, first.id, 'todo', 'two'), three = await addPart(by, room, id, first.id, 'bullet', 'between');
    expect(await parts(id)).toEqual(['one', 'between', 'two']);
    await movePart(id, two, -1); await movePart(id, two, -1); await movePart(id, two, -1);
    expect(await parts(id)).toEqual(['two', 'one', 'between']);
    await movePart(id, two, 1); await removePart(three);
    expect(await parts(id)).toEqual(['one', 'two']);
    expect(asText('Plan', (await loadChat())!.parts.sort(inOrder))).toBe('Plan\n\none\n[ ] two');
    await expect(savePart(by, undefined, { id: three, kind: 'text', text: 'x' }, '')).rejects.toThrow('deleted');
  });
  it('nothing’s lost when two people change one part', async () => {
    expect(bothChanges('a', 'a\nmine', 'a\ntheirs')).toBe('a\nmine\ntheirs');
    expect([bothChanges('a', 'a', 'b'), bothChanges('a', 'b', 'a'), bothChanges('a', 'b', 'b')]).toEqual(['b', 'b', 'b']);
    const by = { id: 'a', name: 'A' }, id = await makeDoc(by, await roomFor(GENERAL), 'P'), [p] = await db.chatParts.toArray();
    await savePart(by, undefined, { id: p.id, kind: 'text', text: 'Sam’s words' }, ''); // arrives while Mia's typing
    expect(await savePart(by, undefined, { id: p.id, kind: 'text', text: 'Mia’s words' }, '')).toBe('Mia’s words\nSam’s words');
    expect(await parts(id)).toEqual(['Mia’s words\nSam’s words']);
  });
  it('in a private channel are sealed, title and all', async () => {
    const r = await addPrivateChannel(boss, 'HR', [sam]), room = await roomFor(r), id = await makeDoc({ id: 'a', name: 'A' }, room, 'Dismissal notes', 'meeting'), p = (await db.chatParts.toArray()).sort(inOrder)[1];
    await savePart({ id: 'a', name: 'A' }, room.secret, { id: p.id, kind: 'text', text: 'Zed to go' }, '');
    const kept = JSON.stringify([await db.chatDocs.toArray(), await db.chatParts.toArray()]);
    for (const w of ['Dismissal', 'Zed to go', 'Who was there']) expect(kept).not.toContain(w);
    expect((await loadChat())!.docs[0].title).toBe('Dismissal notes');
    expect(await parts(id)).toContain('Zed to go');
    await db.chatRooms.clear(); // someone without the key
    expect([(await loadChat())!.docs, (await loadChat())!.parts]).toEqual([[], []]);
  });
  it.each([false, true])('changed on two computers while apart, both versions are kept once (private: %s)', async (secret) => {
    const cloud = new MemoryCloud(); cloud.createSpace('co', 'C', { a: 'write', b: 'write' });
    const pc = (u: string) => new SyncEngine(new MemoryLogStore(cloud, u), newSyncState(`${u}-pc`, u)), a = pc('a'), b = pc('b'), rooms = secret ? [newRoom('a', 'private', 'P', [])] : [];
    const base = { id: 'p1', docId: 'd', channelId: rooms[0]?.channelId ?? GENERAL, order: 'i' };
    const part = async (text: string) => ({ ...base, ...(secret ? await sealFor(rooms[0], 'part', base, { kind: 'text', text }) : { kind: 'text', text }) });
    a.put('co', 'chatPart', 'p1', await part('start')); await a.sync('co'); await b.sync('co');
    a.put('co', 'chatPart', 'p1', await part('start\nfrom A')); b.put('co', 'chatPart', 'p1', await part('start\nfrom B'));
    for (let i = 0; i < 4; i++) for (const e of [a, b]) { await e.sync('co'); if (await keepBoth(e, 'co', rooms)) await e.push(); }
    const { openWith } = await import('../packages/storage/src/sync/privateChannels');
    const said = await Promise.all([a, b].map(async (e) => { const d = e.get('p1')!.data as any; return (cleanPart(d, secret ? await openWith(rooms[0], 'part', d) : d))!.text.split('\n').sort(); }));
    expect(said).toEqual([['from A', 'from B', 'start'], ['from A', 'from B', 'start']]);
    expect([a.conflicts(), b.conflicts()]).toEqual([[], []]);
    const n = cloud.spaces.get('co')!.files.size; await a.sync('co'); await keepBoth(a, 'co', rooms); await b.sync('co'); await keepBoth(b, 'co', rooms);
    expect(cloud.spaces.get('co')!.files.size).toBe(n); // settled
  });
  it('a part changed by one person and deleted by another comes back', async () => {
    const cloud = new MemoryCloud(); cloud.createSpace('co', 'C', { a: 'write', b: 'write' });
    const pc = (u: string) => new SyncEngine(new MemoryLogStore(cloud, u), newSyncState(`${u}-pc`, u)), a = pc('a'), b = pc('b'), d = (text: string) => ({ id: 'p1', docId: 'd', channelId: GENERAL, order: 'i', kind: 'text', text });
    a.put('co', 'chatPart', 'p1', d('x')); await a.sync('co'); await b.sync('co');
    a.put('co', 'chatPart', 'p1', d('x, with an hour’s work')); b.remove('co', 'chatPart', 'p1');
    for (let i = 0; i < 4; i++) for (const e of [a, b]) { await e.sync('co'); if (await keepBoth(e, 'co', [])) await e.push(); }
    for (const e of [a, b]) expect([e.get('p1')!.deleted, (e.get('p1')!.data as any).text]).toEqual([false, 'x, with an hour’s work']);
  });
});

describe('commands', () => {
  const inv = (n: number, customerName: string, unitPrice: number, dueDate: string, x = {}) => ({ id: `i${n}`, number: `INV-${n}`, customerName, dueDate, currency: 'GBP', fxRate: 1, status: 'sent', lines: [{ description: '', quantity: 1, unitPrice, vatCode: 'zero' }], payments: [], ...x });
  const a = (x: Partial<Asked> = {}): Asked => ({ kinds: ['customer', 'invoice', 'job', 'ticket'], money: true, today: '2026-12-28', leave: [{ employeeName: 'Sam', startDate: '2026-12-27', endDate: '2026-12-29', status: 'Approved', leaveType: 'Sick Leave', reason: 'Flu' }, { employeeName: 'Zed', startDate: '2026-12-28', endDate: '2026-12-28', status: 'Pending' }] as any, stock: [{ name: 'Oak shelf', sku: 'OAK', onHand: 10, reserved: 7, reorderPoint: 5 }], rows: { invoice: [inv(1, 'Acme', 100, '2026-12-01'), inv(2, 'Bell & Co', 50, '2027-01-30'), inv(3, 'Acme', 25, '2027-02-01', { status: 'paid' })], customer: [{ name: 'Jo', company: 'Acme', phone: '01632 960000' }], job: [{ date: '2026-12-28', startTime: '09:00', title: 'Fit shelves', customerName: 'Acme', employeeName: 'Sam', status: 'booked' }, { date: '2026-12-28', startTime: '08:00', title: 'No', customerName: 'x', status: 'cancelled' }] }, ...x });
  it('answers from the records', () => {
    expect(reply('/owed', a())).toMatchObject({ title: '£150.00 owed, £100.00 of it late', lines: ['Acme: £100.00', 'Bell & Co: £50.00'] });
    expect(reply('/owed acme', a())!.lines).toEqual(['INV-1: £100.00 owed, 27 days late']);
    expect(reply('/stock oak', a())!.lines).toEqual(['Oak shelf: 3 free, 7 set aside (running low)']);
    expect(reply('/jobs', a())).toMatchObject({ title: '1 job today', lines: ['09:00 Sam: Fit shelves, Acme'] });
    expect(reply('/jobs tomorrow', a())!.title).toBe('No jobs tomorrow.');
    expect(reply('/invoice inv-2', a())!.found).toHaveLength(1);
    expect(reply('/task ring Acme', a())!.task).toBe('ring Acme');
    expect(reply('/invoice', a())!.title).toContain('INV-0042');
  });
  it('says who’s off, never why', () => { const r = reply('/off', a())!; expect(r.lines).toEqual(['Sam, back after Tuesday 29 December']); expect(JSON.stringify(r)).not.toMatch(/Sick|Flu/); });
  it('only for records on that person’s screens', () => {
    const staff = a({ kinds: ['customer'], money: false, stock: null });
    expect(allowed(staff).map((c) => c.word)).toEqual(['customer', 'off', 'task', 'help']);
    for (const t of ['/owed', '/invoice 1', '/stock oak', '/jobs']) { const r = reply(t, staff)!; expect(r.title).toContain('don’t have'); expect(JSON.stringify(r)).not.toMatch(/£|Acme|free/); }
  });
  it('leaves ordinary writing alone', () => { for (const t of ['/usr/bin', '//owed', 'the /owed one', '/', '/owedx', '/deploy now']) expect(readCommand(t), t).toBeNull(); });
});

describe('automations', () => {
  const T = (h: number, m = 0, d = 28) => new Date(2026, 11, d, h, m);
  const rule = async (when: ChatRule['when'], then: ChatRule['then'], now = T(8)) => { const id = await saveChatRule({ when, then }); await switchChatRule(id, true, (await loadChat())!.rooms, now); return id; };
  const post = (text: string, room = GENERAL) => ({ kind: 'post' as const, room, text });
  const invoice = (n: number, status = 'paid') => ({ id: `i${n}`, number: `INV-${n}`, customerName: 'Acme', status, currency: 'GBP', fxRate: 1, lines: [], payments: status === 'paid' ? [{ id: 'p', date: '2026-12-28', amount: 0, amountGBP: 0, method: '' }] : [], reminders: [], termsDays: 30, createdAt: '', updatedAt: '' }) as any;
  it('says once when something happens, with a link, and only for new things', async () => {
    await db.invoices.add(invoice(1));
    await rule({ kind: 'happens', event: 'invoice.paid' }, post('{{customer}} paid {{number}}{{nonsense}}'));
    expect(await runChatRules(T(9))).toBe(0);
    await db.invoices.add(invoice(2));
    expect([await runChatRules(T(9)), await runChatRules(T(9)), await words()]).toEqual([1, 0, ['Acme paid INV-2']]);
    const m = (await loadChat())!.messages[0];
    expect([isBot(m.by), m.links?.[0].kind]).toEqual([true, 'invoice']);
  });
  it('doing it again after a crash changes nothing', async () => {
    const id = await rule({ kind: 'happens', event: 'invoice.paid' }, post('Paid {{number}}'));
    await db.invoices.add(invoice(1)); await runChatRules(T(9));
    const all = await loadRules(); await db.settings.put({ key: CHAT_RULES, value: all.map((r) => ({ ...r, seen: [] })), updatedAt: '' } as any); // as if it stopped before saving
    await runChatRules(T(9));
    expect(await words()).toEqual(['Paid INV-1']);
    expect((await loadRules()).find((r) => r.id === id)!.enabled).toBe(true);
  });
  it('an import is one message, not a flood', async () => {
    await rule({ kind: 'happens', event: 'invoice.paid' }, post('Paid {{number}}'));
    await db.invoices.bulkAdd(Array.from({ length: 40 }, (_, i) => invoice(i))); await runChatRules(T(9)); await runChatRules(T(10));
    expect(await words()).toEqual([expect.stringContaining('40 at once')]);
  });
  it('watches for words and decisions, and never answers itself or a bot', async () => {
    const ch = await addChannel(boss, 'Support');
    await rule({ kind: 'says', room: ch, words: 'refund, money back' }, post('Refund rules are pinned. A refund needs a manager.', ch), new Date(Date.now() - 1000));
    await rule({ kind: 'decided', room: ch }, { kind: 'task', title: 'Do: {{message}}', who: null, dueIn: 2 }, new Date(Date.now() - 1000));
    const m = await sendMessage(sam, ch, 'She wants a refund!'); await sendMessage(sam, ch, 'It was refunded'); await sendMessage(sam, GENERAL, 'refund');
    await sayAs({ id: 'x', name: 'Bot' }, ch, 'refund', 'bot-1');
    const c = (await loadChat())!; await react(boss, c, c.messages.find((x) => x.id === m)!, 'decision');
    expect([await runChatRules(), await runChatRules(), await runChatRules()]).toEqual([2, 0, 0]);
    const said = (await loadChat())!.messages.filter((x) => x.by.name === 'Biscuit CRM');
    expect(said.map((x) => x.replyTo)).toEqual([m]);
    expect((await db.tasks.toArray()).map((t) => [t.title, t.assignee])).toEqual([['Do: She wants a refund!', 'Mia Boss']]);
    expect([says('Money-back please', 'money back'), says('refunds', 'refund'), says('Café?', 'cafe'), says('x', ' , ')]).toEqual([true, false, true, false]);
  });
  it('at a set time: once, late if Biscuit was closed, not at all if it’s old news', async () => {
    const id = await rule({ kind: 'time', unit: 'day', on: 0, at: '09:00' }, post('What’s everyone on today?'));
    expect([await runChatRules(T(8, 59)), await runChatRules(T(11)), await runChatRules(T(12))]).toEqual([0, 1, 0]);
    expect(await runChatRules(T(23, 0, 29))).toBe(0); // 14 hours late
    expect(await runChatRules(T(9, 1, 30))).toBe(1);
    expect((await loadRules()).find((r) => r.id === id)!.log).toHaveLength(2);
    const at = (w: any, d: Date) => { const x = lastDue({ kind: 'time', at: '09:00', on: 0, ...w }, d); return `${x.getMonth() + 1}-${x.getDate()}`; };
    expect([at({ unit: 'weekday' }, new Date(2026, 11, 27, 12)), at({ unit: 'week', on: 1 }, new Date(2026, 11, 27)), at({ unit: 'month', on: 31 }, new Date(2027, 1, 28, 10)), at({ unit: 'month', on: 31 }, new Date(2027, 1, 28, 8))]).toEqual(['12-25', '12-21', '2-28', '1-31']);
  });
  it('stock running low counts again after a top-up', async () => {
    const w = (onHand: number) => hits('stock.low', { stock: [{ sku: 'A', name: 'Oak', onHand, reserved: 0, reorderPoint: 5 }] } as unknown as World, '2026-12-28').length;
    expect([w(3), w(20), w(5)]).toEqual([1, 0, 1]);
    await db.inventory.add({ sku: 'A', name: 'Oak', onHand: 9, reserved: 0, reorderPoint: 5 } as any);
    await rule({ kind: 'happens', event: 'stock.low' }, post('{{name}}: {{left}} left'));
    for (const [n, d] of [[3, 28], [20, 28], [2, 29]] as const) { await db.inventory.toCollection().modify({ onHand: n }); await runChatRules(T(9, 0, d)); }
    expect(await words()).toEqual(['Oak: 3 left', 'Oak: 2 left']);
  });
  it('stops, and says why, if its channel closes', async () => {
    const ch = await addChannel(boss, 'Gone'), id = await rule({ kind: 'happens', event: 'invoice.paid' }, post('x', ch));
    await db.chatChannels.update(ch, { closed: true }); await runChatRules(T(9));
    expect((await loadRules()).find((r) => r.id === id)).toMatchObject({ enabled: false, log: [{ bad: true }] });
    expect(ruleProblem({ when: { kind: 'says', room: GENERAL, words: ' ' }, then: post('x') }, [{ id: GENERAL }])).toContain('word');
    for (const bad of [null, {}, { id: 'a', when: { kind: 'time', unit: 'day', on: 0, at: '25:00' }, then: post('x') }, { id: 'a', when: { kind: 'happens', event: 'nope' }, then: post('x') }]) expect(cleanRule(bad)).toBeNull();
  });
  it('can post in a private channel without giving it away', async () => {
    const r = await addPrivateChannel(boss, 'Directors', [sam]);
    await rule({ kind: 'happens', event: 'invoice.paid' }, post('Paid by {{customer}}', r)); await db.invoices.add(invoice(1)); await runChatRules(T(9));
    expect([await words(), JSON.stringify(await db.chatMessages.toArray()).includes('Acme')]).toEqual([['Paid by Acme'], false]);
  });
});

describe('bots', () => {
  const by = { id: 'a', name: 'A' }, ev = (id: string, body: object) => ({ id, source: 'bot', receivedAt: '2026-12-28T10:00:00.000Z', body: JSON.stringify(body) });
  it('say something once, as themselves', async () => {
    const id = await saveBot(by, { name: 'Website', room: GENERAL });
    for (let i = 0; i < 2; i++) await receivePost(ev('e1', { bot: id, turn: 1, text: 'New order' }));
    const [m, ...more] = (await loadChat())!.messages;
    expect([m.text, m.by, more.length, ((await db.chatMessages.toArray())[0] as any).syncId]).toEqual(['New order', { id: `bot:${id}`, name: 'Website' }, 0, 'bot-e1']);
    // An old token, a bot that's been removed, and one that never was.
    await receivePost(ev('e2', { bot: id, turn: 2, text: 'x' })); await removeBot(id); await receivePost(ev('e3', { bot: id, turn: 1, text: 'x' })); await receivePost(ev('e4', { bot: 'nope', turn: 1, text: 'x' }));
    expect(await db.chatMessages.count()).toBe(1);
  });
  it('can’t be put in a private channel, or answer Biscuit’s own commands', async () => {
    const r = await addPrivateChannel(boss, 'HR', []);
    await expect(saveBot(by, { name: 'B', room: r })).rejects.toThrow('whole team');
    await expect(saveBot(by, { name: 'B', room: GENERAL, command: 'owed', url: 'https://a.example' })).rejects.toThrow('already answers');
    await expect(saveBot(by, { name: 'B', room: GENERAL, command: 'x y', url: 'https://a.example' })).rejects.toThrow('one word');
    await expect(saveBot(by, { name: 'B', room: GENERAL, command: 'go', url: 'http://192.168.0.1' })).rejects.toThrow('https');
    for (const bad of [null, { id: 'relay', kind: 'relay', url: 'http://evil', key: 'a'.repeat(64) }, { id: 'relay', kind: 'relay', url: 'https://a.example/path', key: 'a'.repeat(64) }, { id: 'x', kind: 'bot', name: 'x', room: 'y' }]) expect(cleanShared(bad)).toBeNull();
  });
  it('commands go once, signed, from the computer that looks after the bot', async () => {
    store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.example.workers.dev', pullToken: 'p', storageKey: 'k' }));
    const id = await saveBot(by, { name: 'Deployer', room: GENERAL, command: '/Deploy', url: 'https://hooks.example/x' });
    const m = await sendMessage(sam, GENERAL, '/deploy the site'); await sendMessage(sam, GENERAL, 'please /deploy'); await sendMessage(sam, GENERAL, '/deployment'); await sayAs({ id: 'x', name: 'x' }, GENERAL, '/deploy loop', 'bot-z');
    const sent: any[] = []; let status = 500;
    const f = (async (u: string, o: any) => { sent.push([u, JSON.parse(o.body)]); return new Response(JSON.stringify({ status })); }) as any;
    const go = async () => passCommands((await loadChat())!.messages, () => 'General', f);
    expect(await go()).toBe(0); status = 200;
    expect([await go(), await go(), sent.length]).toEqual([1, 0, 2]);
    expect(sent[1][0]).toBe('https://relay.example.workers.dev/out');
    expect(JSON.parse(sent[1][1].body)).toMatchObject({ event: 'message.command', data: { command: 'deploy', text: 'the site', message_id: m, channel: 'General', from: 'Sam Smith' } });
    expect(sent[1][1].signature).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(JSON.stringify(await db.chatShared.toArray())).not.toMatch(/hooks\.example|whsec/); // colleagues never get the address or secret
    // Its answer goes underneath.
    await receivePost(ev('r1', { bot: id, turn: 1, text: 'Done', reply_to: m }));
    expect((await loadChat())!.messages.find((x) => x.text === 'Done')!.replyTo).toBe(m);
    const other = await sendMessage(sam, await addChannel(boss, 'Elsewhere'), 'Not its channel');
    await receivePost(ev('r2', { bot: id, turn: 1, text: 'Stray', reply_to: other }));
    const stray = (await loadChat())!.messages.find((x) => x.text === 'Stray')!; expect([stray.room, stray.replyTo]).toEqual([GENERAL, undefined]);
    await db.chatShared.update(id, { host: 'another computer' } as Partial<Bot> as any); await sendMessage(sam, GENERAL, '/deploy again');
    expect(await go()).toBe(0);
  });
  it('managers can clear up after them; others can’t', async () => {
    await sayAs({ id: 'x', name: 'x' }, GENERAL, 'spam', 'bot-1');
    await expect(deleteMessage(sam, 'bot-1')).rejects.toThrow('whoever wrote');
    await expect(editMessage(boss, 'bot-1', 'nicer')).rejects.toThrow('whoever wrote');
    await deleteMessage(boss, 'bot-1');
    expect(await db.chatMessages.count()).toBe(0);
  });
  it('keys, files and the relay’s key stay out of backups', () => {
    for (const t of ['chatFiles', 'chatSignals', 'chatShared']) expect(EXCLUDED_TABLES.has(t), t).toBe(true);
    expect(DEVICE_SETTINGS.has(BOT_KEYS)).toBe(true);
    const shared = SYNCED_TABLES.map((s) => s.table);
    expect([shared.includes('chatFiles'), shared.includes('chatRooms'), ...['chatDocs', 'chatParts', 'chatSignals', 'chatShared'].map((t) => shared.includes(t))]).toEqual([false, false, true, true, true, true]);
  });
});

describe('messages without words', () => {
  it('say what they are in lists, and documents are found by what’s in them', () => {
    const m = (x: object) => ({ id: 'a', room: 'general', at: '2026-12-27T10:00:00.000Z', by: { id: 'p', name: 'Mia' }, text: '', ...x }) as any;
    expect([m({ call: 'x' }), m({ doc: 'd' }), m({ files: [{ name: 'van.png', kind: 'file' }] }), m({ files: [{ kind: 'voice' }] }), m({ files: [{}, {}] }), m({ text: 'Hi', doc: 'd' })].map(inShort)).toEqual(['Started a call', 'Made a document', 'Sent van.png', 'Sent a voice clip', 'Sent 2 files', 'Hi']);
    expect(search([m({ doc: 'd' }), m({ id: 'b' })], { words: 'boiler' }, new Map([['d', 'Site meeting Boiler room']])).map((x) => x.id)).toEqual(['a']);
  });
});
