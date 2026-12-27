import { beforeEach, describe, expect, it } from 'vitest';
import { actionPoints, dayIn } from '../packages/storage/src/actionPoints';
import { addFile } from '../packages/storage/src/chatFiles';
import { keepBoth } from '../packages/storage/src/chatDocs';
import { clearOld, daysFor, loadKeep, runOut, saveKeep } from '../packages/storage/src/chatKeep';
import { cleanShared } from '../packages/storage/src/chatBots';
import { loadRules, runChatRules, saveChatRule, switchChatRule } from '../packages/storage/src/chatRules';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { Everything, findAll } from '../packages/storage/src/findAll';
import { saveIdentity } from '../packages/storage/src/identity';
import { GENERAL, Message } from '../packages/storage/src/messages';
import { addChannel, addPrivateChannel, linkTo, loadChat, makeTask, react, sendMessage } from '../packages/storage/src/messageStore';
import { describe as stands } from '../packages/storage/src/recordNow';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
const person = (id: number, name: string, x: Partial<EmployeeProfile> = {}): EmployeeProfile => ({ id, syncId: `p${id}`, name, email: `${name.split(' ')[0].toLowerCase()}@firm.test`, role: 'Staff', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...x }) as any;
const boss = person(1, 'Mia Boss', { tier: 'Director', department: 'MD' }), sam = person(2, 'Sam Smith');
const as = (p: EmployeeProfile) => saveIdentity({ provider: 'google', email: p.email!, name: p.name, personal: false, role: p.department, roleSource: 'chosen' });
const by = { id: 'p1', name: 'Mia Boss' };
beforeEach(async () => { store.clear(); for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, sam].map((p) => ({ ...p }))); as(boss); });
const words = async () => [...(await loadChat())!.messages].sort((a, b) => a.at.localeCompare(b.at)).map((m) => m.text);

describe('automations on any of the team’s computers', () => {
  const invoice = (n: number) => ({ id: `i${n}`, number: `INV-${n}`, customerName: 'Acme', status: 'paid', currency: 'GBP', fxRate: 1, lines: [], payments: [{ id: 'p', date: '2026-12-28', amount: 0, amountGBP: 0, method: '' }], issueDate: '2026-12-01', dueDate: '2026-12-15', termsDays: 14 }) as any;
  const MIN = 60_000, start = Date.now(), at = (m: number) => new Date(start + m * MIN);
  /** Which computer this is, by the ID it knows itself by. What each remembers is kept apart. */
  const memory = new Map<string, any>();
  let me = '';
  const on = async (name: string) => {
    const key = [...store.keys()].find((k) => /device/i.test(k));
    if (me) memory.set(me, { id: key && store.get(key), key, rules: await db.settings.get('biscuit_chat_rules') });
    me = name; const was = memory.get(name);
    if (key) store.delete(key);
    if (was?.id) store.set(was.key, was.id);
    if (was?.rules) await db.settings.put(was.rules); else await db.settings.delete('biscuit_chat_rules');
  };
  beforeEach(() => { memory.clear(); me = ''; });
  const paid = async () => { const id = await saveChatRule({ when: { kind: 'happens', event: 'invoice.paid' }, then: { kind: 'post', room: GENERAL, text: 'Paid {{number}}' } }, by); await switchChatRule(id, true, (await loadChat())!.rooms, at(0)); return id; };

  it('another takes over if the first is closed, and never says it twice', async () => {
    await on('first'); await paid(); await runChatRules(at(1), () => true);
    await on('second'); as(sam);
    await runChatRules(at(2), () => true); // sees it for the first time
    await db.invoices.add(invoice(1));
    expect([await runChatRules(at(3), () => true), await runChatRules(at(5), () => true), await words()]).toEqual([0, 0, []]); // giving the first one a chance
    expect([await runChatRules(at(12), () => true), await words()]).toEqual([1, ['Paid INV-1']]);
    expect((await loadRules())[0].log[0].text).toContain('as the first computer was closed');
    await on('first'); as(boss);
    expect([await runChatRules(at(14), () => true), await runChatRules(at(16), () => true), await words()]).toEqual([0, 0, ['Paid INV-1']]);
    // With the first one open, it goes straight away and the other does nothing.
    await db.invoices.add(invoice(2)); expect(await runChatRules(at(18), () => true)).toBe(1);
    await on('second'); for (const m of [20, 24, 32]) expect(await runChatRules(at(m), () => true)).toBe(0);
    expect(await words()).toEqual(['Paid INV-1', 'Paid INV-2']);
  });
  it('a stand-in waits until team sync has caught up, and leaves what’s from before to the first', async () => {
    await on('first'); await paid(); await db.invoices.add(invoice(1));
    await on('second');
    for (const m of [2, 10, 20]) expect(await runChatRules(at(m), () => true)).toBe(0); // already there when it arrived
    await db.invoices.add(invoice(2));
    for (const m of [22, 40]) expect(await runChatRules(at(m), () => false)).toBe(0);
    await on('first'); await runChatRules(at(41), () => true);
    expect((await words()).sort()).toEqual(['Paid INV-1', 'Paid INV-2']);
  });
  it('a task it makes is for whoever set it up, whichever computer makes it', async () => {
    await on('first');
    const id = await saveChatRule({ when: { kind: 'says', room: GENERAL, words: 'refund' }, then: { kind: 'task', title: 'Look at {{message}}', who: null, dueIn: 1 } }, by); await switchChatRule(id, true, (await loadChat())!.rooms, new Date(Date.now() - 5000));
    await on('second'); as(sam); await runChatRules(at(2), () => true);
    await sendMessage(sam, GENERAL, 'a refund please');
    await runChatRules(at(4), () => true); expect(await runChatRules(at(14), () => true)).toBe(1);
    expect((await db.tasks.toArray()).map((t) => [t.title, t.assignee])).toEqual([['Look at a refund please', 'Mia Boss']]);
    // Finished and deleted, it isn't made again by a computer that comes along later.
    await db.tasks.clear(); await on('third'); for (const m of [16, 18, 30]) await runChatRules(at(m), () => true);
    expect(await db.tasks.count()).toBe(0);
  });
  it('at a set time, once', async () => {
    const T = (h: number, m = 0) => new Date(2027, 0, 4, h, m);
    await on('first'); const id = await saveChatRule({ when: { kind: 'time', unit: 'day', on: 0, at: '09:00' }, then: { kind: 'post', room: GENERAL, text: 'Morning' } }, by); await switchChatRule(id, true, (await loadChat())!.rooms, T(7));
    await on('second'); await runChatRules(T(8), () => true);
    expect([await runChatRules(T(9, 1), () => true), await runChatRules(T(9, 3), () => true), await runChatRules(T(9, 12), () => true), await runChatRules(T(9, 30), () => true)]).toEqual([0, 0, 1, 0]);
    await on('first'); expect(await runChatRules(T(10), () => true)).toBe(0);
    expect(await words()).toEqual(['Morning']);
  });
  it('one that uses a private channel never leaves this computer', async () => {
    await db.settings.put({ key: 'biscuit_chat_team', value: { account: 'mia@firm.test', computers: [] }, updatedAt: '' } as any);
    const secret = await addPrivateChannel(boss, 'Redundancies', [sam]);
    await saveChatRule({ when: { kind: 'says', room: secret, words: 'SECRETWORD' }, then: { kind: 'task', title: 'x task', who: null, dueIn: 1 } }, by);
    const open = await saveChatRule({ when: { kind: 'says', room: GENERAL, words: 'hello' }, then: { kind: 'post', room: GENERAL, text: 'hi' } }, by);
    expect(JSON.stringify(await db.chatShared.toArray())).not.toContain('SECRETWORD');
    expect((await loadRules()).map((r) => !!r.team)).toEqual([false, true]);
    // Changing an open one to use it takes the shared copy away.
    await saveChatRule({ id: open, when: { kind: 'says', room: GENERAL, words: 'hello' }, then: { kind: 'post', room: secret, text: 'SECRETWORD' } }, by);
    expect([await db.chatShared.count(), (await loadRules()).length]).toEqual([0, 2]);
  });
  it('two computers doing the same thing at once settles by itself', async () => {
    const cloud = new MemoryCloud(); cloud.createSpace('s', 'Team', { a: 'write', b: 'write' });
    const make = (u: string) => new SyncEngine(new MemoryLogStore(cloud, u), newSyncState(`${u}-pc`, u));
    const a = make('a'), b = make('b');
    for (const [e, at] of [[a, '2026-12-28T09:00:00.000Z'], [b, '2026-12-28T09:00:05.000Z']] as const) { e.put('s', 'chatMessage', 'auto-1', { id: 'auto-1', channelId: GENERAL, at, by: { id: 'bot:biscuit', name: 'Biscuit' }, text: 'Paid INV-1' }); }
    await a.sync(); await b.sync(); await a.sync();
    expect(a.conflicts().length + b.conflicts().length).toBeGreaterThan(0);
    for (let i = 0; i < 2; i++) for (const e of [a, b]) { await keepBoth(e, 's', []); await e.sync(); }
    expect([a.conflicts().length, b.conflicts().length, a.get('auto-1')!.data.at === b.get('auto-1')!.data.at]).toEqual([0, 0, true]);
  });
});

describe('how long messages are kept', () => {
  const DAY = 86_400_000;
  it('clears old ones for everyone, with their files and reactions, and leaves the rest', async () => {
    const hr = await addChannel(boss, 'HR'), f = await addFile({ name: 'x.txt', type: 'text/plain', bytes: new Uint8Array([1]).buffer });
    const old = await sendMessage(sam, GENERAL, 'old', { files: [f] }), mid = await sendMessage(sam, GENERAL, 'middling'), hrMid = await sendMessage(sam, hr, 'hr middling');
    await sendMessage(sam, GENERAL, 'new');
    const c = (await loadChat())!; await react(boss, c, c.messages.find((m) => m.id === old)!, '👍');
    const ago = (d: number) => ({ at: new Date(Date.now() - d * DAY).toISOString() });
    await db.chatMessages.update(old, ago(400)); await db.chatMessages.update(mid, ago(100)); await db.chatMessages.update(hrMid, ago(100));
    expect(await clearOld(Date.now(), () => true, true)).toBe(0); // nothing's set
    await saveKeep(by, 365); await saveKeep(by, 90, hr);
    expect((await runOut(await loadKeep())).map((x) => x.id).sort()).toEqual([old, hrMid].sort());
    expect(await clearOld(Date.now(), () => false, true)).toBe(0); // not until team sync has caught up
    expect(await clearOld(Date.now(), () => true, true)).toBe(2);
    expect((await words()).sort()).toEqual(['middling', 'new']);
    expect([await db.chatReactions.count(), (await db.chatFiles.get(f.id))!.state]).toEqual([0, 'drop']);
    await saveKeep(by, undefined, hr); expect(daysFor(await loadKeep(), hr)).toBe(365);
  });
  it('a private channel is only cleared by someone who can open it', async () => {
    await db.chatMessages.add({ id: 'x', channelId: 'secret', at: '2020-01-01T00:00:00.000Z', kid: 'k', box: 'b' } as any); await saveKeep(by, 30);
    expect([await clearOld(Date.now(), () => true, true), await db.chatMessages.count()]).toEqual([0, 1]);
  });
  it('a colleague’s altered setting can’t wipe everything', () => {
    for (const days of [1, -5, 0.001, '30', null]) expect((cleanShared({ id: 'keep', kind: 'keep', days, rooms: { general: days } }) as any)).toMatchObject({ days: 0, rooms: {} });
  });
});

describe('things people said they’d do', () => {
  const at = '2026-12-28T10:00:00'; // a Monday
  const m = (text: string, x: Partial<Message> = {}): Message => ({ id: text.slice(0, 20), room: 'r', at, by: { id: 'p1', name: 'Mia' }, text, ...x });
  const got = (text: string, x: Partial<Message> = {}) => { const [a] = actionPoints([m(text, x)], new Set()); return a ? [a.title, a.who?.name ?? null, a.due] : null; };
  it('finds them, who for, and by when', () => {
    const samRef = { id: 'p2', name: 'Sam Smith' };
    expect(got('I’ll send the quote over by Friday.')).toEqual(['Send the quote over by Friday', 'Mia', '2027-01-01']);
    expect(got('OK, I will ring them tomorrow')).toEqual(['Ring them tomorrow', 'Mia', '2026-12-29']);
    expect(got('@Sam Smith can you order more brackets please?', { to: [samRef] })).toEqual(['Order more brackets please', 'Sam Smith', null]);
    expect(got('That’s great. We need to chase Hughes about INV-3 on 5 January')).toEqual(['Chase Hughes about INV-3 on 5 January', null, '2027-01-05']);
    expect(got('Action: book the van in')).toEqual(['Book the van in', null, null]);
  });
  it('leaves ordinary talk alone', () => {
    for (const t of ['I’ll let you know', 'I will be there at 3', 'I can see why', 'Can you?', 'They paid yesterday', 'I’ll see you Friday', 'Shall we need more?', 'please', 'I’d say we should be fine']) expect(got(t), t).toBeNull();
    expect(got('I’ll send it over', { by: { id: 'bot:x', name: 'Bot' } })).toBeNull();
    expect(got('Can you send me the invoice?', { by: { id: 'out:c1', name: 'Pat' } })).toBeNull();
  });
  it('asking a customer for something isn’t a job for the team', () => {
    const ask = [m('Can you do Friday?'), m('I’ll bring the van round')];
    expect([actionPoints(ask, new Set()).length, actionPoints(ask, new Set(), undefined, () => true).map((a) => a.title)]).toEqual([2, ['Bring the van round']]);
  });
  it('doesn’t suggest one that’s been made', async () => {
    const id = await sendMessage(boss, GENERAL, 'I’ll order the brackets'), ms = (await loadChat())!.messages;
    expect(actionPoints(ms, new Set())).toHaveLength(1);
    await makeTask('Order the brackets', 'Mia Boss', '2027-01-01', id); await makeTask('And another', 'Mia Boss', '2027-01-01', id);
    expect([await db.tasks.count(), actionPoints(ms, new Set((await db.tasks.toCollection().primaryKeys()) as string[]))]).toEqual([2, []]);
  });
  it('knows what day words mean', () => {
    const d = new Date(at);
    expect(['today', 'monday', 'next week', 'by the end of the week', '31 June', '3rd of Feb', 'soon'].map((w) => dayIn(w, d))).toEqual(['2026-12-28', '2027-01-04', '2027-01-04', '2027-01-01', null, '2027-02-03', null]);
  });
});

describe('orders and approvals on messages', () => {
  it('show how they stand, and link', async () => {
    await db.table('dispatchOrders').add({ id: 'o1', orderNumber: 'SO-1', customer: 'Hughes', status: 'Ready for Picking', items: [{ quantity: 50, reservedQty: 30 }] });
    await db.approvals.add({ id: 'a1', title: 'Q-9, Hughes', status: 'pending', kind: 'quote', amount: 5000 } as any);
    expect([(await linkTo('order', 'o1')).name, (await linkTo('approval', 'a1')).name]).toEqual(['SO-1, Hughes', 'Q-9, Hughes']);
    expect(stands('order', await db.table('dispatchOrders').get('o1'), false)).toBe('Ready for Picking, 30 of 50 reserved, 20 waiting for stock');
    expect([stands('approval', { status: 'pending', amount: 5000 }, true), stands('approval', { status: 'declined', decidedBy: 'Mia', note: 'Too low' }, true)]).toEqual(['Waiting for an answer', 'Declined by Mia: Too low']);
  });
});

describe('one search for everything', () => {
  const all: Everything = {
    money: false, rows: { customer: [{ id: 1, name: 'Zoë Hughes', company: 'Hughes Ltd', phone: '01925 1' }], invoice: [{ id: 'i1', number: 'INV-3', customerName: 'Hughes Ltd', status: 'sent', lines: [{ description: 'Boiler service' }], dueDate: '2099-01-01' }] },
    tasks: [{ id: 't1', title: 'Ring Hughes', assignee: 'Sam' }], pages: [{ id: 'p1', title: 'Boiler safety', text: 'Always check the flue' }], files: [{ id: 'f1', title: 'Gas certificate', about: 'Hughes Ltd' }],
    messages: [{ id: 'm1', room: 'general', at: '2026-12-28T10:00:00.000Z', by: { id: 'x', name: 'Sam' }, text: 'Hughes rang' }], rooms: [{ id: 'general', name: 'General' }], chatDocs: [{ id: 'd1', room: 'general', title: 'Site notes', text: 'The boiler at Hughes leaks' }],
  };
  it('finds records, tasks, pages, files, documents and messages', () => {
    expect(findAll('hughes', all).map((f) => f.type)).toEqual(['record', 'record', 'task', 'file', 'chatDoc', 'message']);
    expect(findAll('zoe', all).map((f) => f.name)).toEqual(['Hughes Ltd']);
    expect(findAll('boiler', all).map((f) => [f.type, f.about])).toEqual([['record', 'Invoice, Not paid yet, due 1 January 2099'], ['page', 'Handbook'], ['chatDoc', 'Document in General: The boiler at Hughes leaks']]);
    expect([findAll('x', all), findAll('', all), findAll('hughes nothing', all)]).toEqual([[], [], []]);
  });
  it('only looks through what it’s given', () => expect(findAll('inv-3', { ...all, rows: { customer: all.rows.customer } })).toEqual([]));
});
