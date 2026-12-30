// Private apps, with whole computers syncing through one shared space: Jo and
// Sam in the group, Rae outside it, and Eve trying to break it.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';

const shared = vi.hoisted(() => ({ cloud: null as any, user: '' }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return new MemoryLogStore(shared.cloud, shared.user) as any; } } }));
vi.setConfig({ testTimeout: 60_000 });

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
const TEAM = ['Jo', 'Sam', 'Rae', 'Eve'], mail = (n: string) => `${n.toLowerCase()}@firm.test`;

async function device(name: string, account = mail(name)) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = account; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const team = await import('../packages/storage/src/sync/teamSync'), store = await import('../packages/storage/src/lockStore'), { db } = await import('../packages/storage/src/db');
  const wb = await import('../packages/storage/src/workBoardStore'), apps = await import('../packages/storage/src/ownAppStore'), pa = await import('../packages/storage/src/privateAppStore'), rules = await import('../packages/storage/src/privateApps');
  const br = await import('../packages/storage/src/boardRules'), forms = await import('../packages/storage/src/teamFormStore'), time = await import('../packages/storage/src/timeTracking'), talk = await import('../packages/storage/src/workComments');
  const pics = await import('../packages/storage/src/boardPicStore'), backup = await import('../packages/storage/src/driveBackup'), panels = await import('../packages/storage/src/boardApps');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: name }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail(name), accountId: account, name, role: name === 'Jo' ? 'MD' : 'Sales' }));
  const d = {
    name, db, enter, localStorage, store, team, wb, apps, pa, rules, br, forms, time, talk, pics, backup, panels,
    sync: async () => { enter(); await team.runTeamSyncNow(); const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); return s; },
    on: async <T>(f: (me: any) => Promise<T>) => { enter(); return f((await db.employees.toArray()).find((p) => p.name === name)); },
    group: async (n: string, ...people: string[]) => { enter(); const all = await db.employees.toArray(); return store.makeGroup(n, all.filter((p) => people.includes(p.name))); },
    boards: () => d.on((me) => wb.loadWorkBoards(me)), list: () => d.on((me) => apps.loadApps(me)),
    items: async (board: string) => (await d.boards()).find((b) => b.board.name === board)?.items ?? null,
    item: async (n: string) => (await d.boards()).flatMap((b) => b.items).find((i) => i.name === n)!,
    everything: async () => { enter(); return JSON.stringify(await Promise.all(db.tables.filter((t) => t.name !== 'syncState').map((t) => t.toArray()))); },
  };
  return d;
}
type Device = Awaited<ReturnType<typeof device>>;
const settle = async (...ds: Device[]) => { for (let i = 0; i < 4; i++) for (const d of ds) await d.sync(); };
/** Everything in the shared folder, as anyone in the team could read it. */
const folder = () => JSON.stringify([...shared.cloud.spaces.get('co').files.values()]);
const records = () => [...shared.cloud.spaces.get('co').files.values()].flatMap((f: any) => (typeof f.body === 'string' ? JSON.parse(f.body) : f.body ?? f.batch ?? f).changes ?? []);
/** Someone writing straight to the folder, without Biscuit. */
async function attacker(as = mail('Eve')) {
  const e = new SyncEngine(new MemoryLogStore(shared.cloud, as), newSyncState(`eve-${Math.random().toString(36).slice(2)}`, as));
  await e.sync('co');
  return e;
}

const SCOPE = (g: string) => `locked:${g}`;

let jo: Device, sam: Device, rae: Device;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', Object.fromEntries([...TEAM, 'New'].map((n) => [mail(n), 'write' as const])));
  jo = await device('Jo'); sam = await device('Sam'); rae = await device('Rae');
  await jo.on(async () => {
    // Rae is a director, so anything that lets directors see everything would show here.
    for (const n of TEAM) await jo.db.employees.add({ name: n, email: mail(n), department: n === 'Rae' ? 'MD' : 'Sales', tier: n === 'Sam' ? 'Associate' : 'Director', status: 'Active' } as any);
    await jo.db.contacts.add({ accountNumber: 'A1', name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', updatedAt: '2026-12-01T09:00:00.000Z' } as any);
  });
  await settle(jo, sam, rae);
});
/** A private app of Jo's, with a word to look for in every part of it. */
async function make() {
  const g = await jo.group('Heads', 'Sam');
  await settle(jo, sam, rae);
  const app = await jo.on(async (me) => {
    await jo.rules.knowGroups();
    const a = await jo.apps.saveApp(me, { name: 'PRIVATEMARKAPP', about: 'PRIVATEMARKABOUT', icon: 'key', scope: SCOPE(g), boards: [{ name: 'PRIVATEMARKCASES', template: 'blank' }, { name: 'PRIVATEMARKPEOPLE', template: 'blank' }] });
    const [b, b2] = a.boards, was = (await jo.wb.loadWorkBoards(me)).find((x) => x.board.id === b)!.board;
    await jo.wb.saveWorkBoard(me, { name: 'PRIVATEMARKCASES', scope: SCOPE(g), fields: [...was.fields, { id: 'txt', name: 'PRIVATEMARKCOLUMN', type: 'text' }, { id: 'num', name: 'Cost', type: 'money' }, { id: 'pic', name: 'Photos', type: 'photo' }, { id: 'cus', name: 'Customer', type: 'customer' }, { id: 'lnk', name: 'Person', type: 'item', boardId: b2 }] }, b);
    const p = await jo.wb.addItem(me, b2, 'PRIVATEMARKPERSON'), pat = (await jo.db.contacts.toArray())[0];
    const photo = await jo.pics.addPic(`data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, ...Buffer.from('PRIVATEMARKPHOTO')]).toString('base64')}`);
    const i = await jo.wb.addItem(me, b, 'PRIVATEMARKITEM', { txt: 'PRIVATEMARKVALUE', num: 5, pic: [photo], cus: await jo.wb.refTo('customer', pat.id!), lnk: { id: p.id, name: p.name } });
    await jo.talk.addComment(me, i.id, 'PRIVATEMARKCOMMENT @Sam');
    return a;
  });
  await settle(jo, sam, rae);
  return { g, app };
}
// Long on purpose: what's encrypted looks random, and a four-letter word turns up in it by chance.
const nothing = async (d: Device) => { expect(await d.everything()).not.toContain('PRIVATEMARK'); };
const change = (d: Device, item: string, field: string, value: unknown) => d.on(async (me) => { const i = (await d.wb.loadWorkBoards(me)).flatMap((b) => b.items).find((x) => x.name === item)!; await d.wb.setItem(me, i.id, { field, value }); });

const files = new Map<string, any>();
const place = () => ({ spaceId: 'co', store: { putFile: async (_s: string, id: string, b: any) => { files.set(id, b); return { ok: true }; }, getFile: async (_s: string, id: string) => ({ ok: true, value: files.get(id) }), dropFile: async (_s: string, id: string) => { files.delete(id); return { ok: true }; } } }) as any;

describe('who has it', () => {
  it('everyone in the group has all of it, and nobody else has a word', async () => {
    const { app } = await make();
    const [a] = await sam.list();
    expect([a.name, a.boards, a.scope]).toEqual(['PRIVATEMARKAPP', app.boards, app.scope]);
    expect((await sam.items('PRIVATEMARKCASES'))![0].values).toMatchObject({ txt: 'PRIVATEMARKVALUE', num: 5, cus: { name: 'Pat Jones' }, lnk: { name: 'PRIVATEMARKPERSON' } });
    expect((await sam.on(() => sam.db.workComments.toArray())).map((c) => c.text)).toEqual(['PRIVATEMARKCOMMENT @Sam']);
    await nothing(rae);
    expect(await rae.list()).toEqual([]);
    expect(folder()).not.toContain('PRIVATEMARK');
    // Neither what kind of record it is, nor what it points at.
    const sealed = records().filter((c: any) => c.entityType === 'sealedRow');
    expect(sealed.length).toBeGreaterThan(5);
    for (const c of sealed) expect(Object.keys(c.data).sort()).toEqual(['box', 'by', 'cid', 'kid', 'rec']);
    expect(records().filter((c: any) => ['workApp', 'workBoard', 'workItem', 'workComment'].includes(c.entityType))).toEqual([]);
  });
  it('sizes go up in steps, so a short item and a longer one look the same', async () => {
    const { app } = await make();
    await jo.on(async (me) => { await jo.wb.addItem(me, app.boards[1], 'a'); await jo.wb.addItem(me, app.boards[1], 'a much longer name than that one'); });
    const before = records().length; await jo.sync();
    expect(new Set(records().slice(before).filter((c: any) => c.entityType === 'sealedRow').map((c: any) => c.data.box.length)).size).toBe(1);
  });
  it('the number somebody has on one computer isn’t used on another', async () => {
    await sam.on(async () => { await sam.db.employees.toCollection().modify(() => {}); });
    const { app } = await make(), a = await sam.on(() => sam.db.workApps.get(app.id)), who = await sam.on(() => sam.db.employees.get((a as any).createdById));
    expect(who!.name).toBe('Jo');
  });
  it('photos can be opened by the group', async () => {
    await make();
    await jo.on(async () => { await jo.pics.sendPics(place()); });
    const i = await sam.item('PRIVATEMARKITEM');
    expect(Buffer.from((await sam.on(() => sam.pics.fetchPic((i.values.pic as any)[0], place()))).split(',')[1], 'base64').toString('latin1')).toContain('PRIVATEMARKPHOTO');
    expect(folder()).not.toContain('PRIVATEMARK');
  });
});

describe('working in it together', () => {
  it('changes, new items and deletions go both ways', async () => {
    const { app } = await make();
    await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAM');
    await sam.on((me) => sam.wb.addItem(me, app.boards[0], 'PRIVATEMARKSECOND'));
    await settle(sam, jo, rae);
    expect((await jo.items('PRIVATEMARKCASES'))!.map((i) => [i.name, i.values.txt])).toEqual(expect.arrayContaining([['PRIVATEMARKITEM', 'PRIVATEMARKSAM'], ['PRIVATEMARKSECOND', undefined]]));
    await jo.on(async (me) => jo.wb.deleteItem(me, (await jo.wb.loadWorkBoards(me)).flatMap((b) => b.items).find((i) => i.name === 'PRIVATEMARKITEM')!.id));
    await settle(jo, sam, rae);
    expect((await sam.items('PRIVATEMARKCASES'))!.map((i) => i.name)).toEqual(['PRIVATEMARKSECOND']);
    expect(await sam.on(() => sam.db.workComments.count())).toBe(0);
    await nothing(rae);
  });
  it('says nothing more once everybody has it', async () => {
    await make();
    const n = records().length;
    await settle(jo, sam, rae);
    expect(records().length).toBe(n);
  });
  it('two changes at once: the later shows, with the other to choose from', async () => {
    await make();
    await change(jo, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKJO'); await new Promise((r) => setTimeout(r, 15)); await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAM');
    await settle(jo, sam, rae);
    for (const d of [jo, sam]) {
      const i = await d.item('PRIVATEMARKITEM'), c = await d.on(() => d.pa.clashOn(i.id));
      expect([i.values.txt, c!.who, (c!.other as any).values.txt]).toEqual(['PRIVATEMARKSAM', d === jo ? 'You' : 'Jo', 'PRIVATEMARKJO']);
    }
    // Working on it meanwhile doesn't lose the question.
    await change(sam, 'PRIVATEMARKITEM', 'num', 9); await settle(sam, jo);
    const i = await jo.item('PRIVATEMARKITEM');
    expect([i.values.num, (await jo.on(() => jo.pa.clashOn(i.id)))!.who]).toEqual([9, 'You']);
    await jo.on(() => jo.pa.settleClash(i.id, 'other')); await settle(jo, sam, rae);
    for (const d of [jo, sam]) expect([(await d.item('PRIVATEMARKITEM')).values.txt, await d.on(() => d.pa.clashOn(i.id))]).toEqual(['PRIVATEMARKJO', null]);
    await nothing(rae);
  });
  it('keeping what’s showing settles it for everyone too', async () => {
    await make();
    await change(jo, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKJO'); await new Promise((r) => setTimeout(r, 15)); await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAM');
    await settle(jo, sam);
    const i = await jo.item('PRIVATEMARKITEM');
    await jo.on(() => jo.pa.settleClash(i.id, 'this')); await settle(jo, sam);
    for (const d of [jo, sam]) expect([(await d.item('PRIVATEMARKITEM')).values.txt, await d.on(() => d.pa.clashOn(i.id))]).toEqual(['PRIVATEMARKSAM', null]);
  });
  it('a change made without knowing about a deletion isn’t lost', async () => {
    await make();
    await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAM'); await new Promise((r) => setTimeout(r, 15));
    const id = (await jo.item('PRIVATEMARKITEM')).id;
    await jo.on((me) => jo.wb.deleteItem(me, id));
    await settle(jo, sam, jo);
    for (const d of [jo, sam]) expect((await d.item('PRIVATEMARKITEM'))?.values.txt).toBe('PRIVATEMARKSAM');
    await sam.on((me) => sam.wb.deleteItem(me, id)); await settle(sam, jo);
    for (const d of [jo, sam]) expect(await d.item('PRIVATEMARKITEM')).toBeUndefined();
  });
  it('the same change made twice isn’t a question', async () => {
    await make();
    await change(jo, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAME'); await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAME');
    await settle(jo, sam);
    const i = await jo.item('PRIVATEMARKITEM');
    expect(await jo.on(() => jo.pa.clashOn(i.id))).toBeNull();
  });
});

describe('joining and leaving', () => {
  it('someone added gets everything, and someone taken out loses it and gets nothing new', async () => {
    const { g } = await make();
    await jo.on(async () => jo.store.addToGroup(g, (await jo.db.employees.toArray()).find((p) => p.name === 'Rae')!));
    await settle(jo, sam, rae);
    expect((await rae.items('PRIVATEMARKCASES'))!.map((i) => i.name)).toEqual(['PRIVATEMARKITEM']);
    await rae.on(async (me) => { const b = (await rae.wb.loadWorkBoards(me)).find((x) => x.board.name === 'PRIVATEMARKCASES')!.board; const r = rae.br.newRule(b.id, { kind: 'added' }, [{ id: '1', kind: 'choose', field: b.fields[0].id, option: b.fields[0].options![1].id } as any]); await rae.br.saveRule(r as any); await rae.br.switchRule(me, r.id, true); await rae.wb.addItem(me, b.id, 'PRIVATEMARKRULE'); await rae.br.runBoardRules(me); });
    await settle(rae, jo, sam);
    await jo.on(async () => { const p = (await jo.db.employees.toArray()).find((x) => x.name === 'Rae')!; await jo.store.takeOutOfGroup(g, await jo.wb.refTo('person', p.id!)); });
    await settle(jo, sam, rae);
    const left = await rae.on(async () => JSON.stringify(await Promise.all(rae.db.tables.filter((t) => t.name !== 'syncState' && t.name !== 'settings').map((t) => t.toArray()))) + JSON.stringify((await rae.db.settings.toArray()).filter((s) => s.key !== 'biscuit_lock_groups')));
    expect(left).not.toContain('PRIVATEMARK');
    await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKAFTER'); await settle(sam, jo, rae);
    expect((await jo.item('PRIVATEMARKITEM')).values.txt).toBe('PRIVATEMARKAFTER');
    await nothing(rae);
    expect(await rae.on(async (me) => { await rae.rules.knowGroups(); return rae.rules.inGroup(SCOPE(g), me); })).toBe(false);
    // The old key opens nothing that counts now.
    const old = await rae.on(async () => (await rae.store.groupList())[0]), kid = (await jo.on(async () => (await jo.store.groupList())[0])).kid;
    expect(Object.keys(old.keys)).not.toContain(kid);
    const live = (await attacker(mail('Rae'))).list('sealedRow').map((r) => (r.data as any).kid);
    expect(live.filter((k) => k === kid).length).toBeGreaterThan(4);
  });
  it('someone taken out can’t change anything with the key they had', async () => {
    const { g } = await make();
    const { sealFor } = await import('../packages/storage/src/sync/privateChannels'), old = await sam.on(async () => (await sam.store.groupList())[0]), fp = await sam.on(async () => (await (await import('../packages/storage/src/messageStore')).chatKey()).fp).catch(() => '');
    await jo.on(async () => { const p = (await jo.db.employees.toArray()).find((x) => x.name === 'Sam')!; await jo.store.takeOutOfGroup(g, await jo.wb.refTo('person', p.id!)); });
    await settle(jo, sam);
    const e = await attacker(mail('Sam')), i = await jo.item('PRIVATEMARKITEM'), by = (e.list('chatKey').find((r) => (r.data as any).person.name === 'Sam')!.id).replace('chatkey-', '');
    e.put('co', 'sealedRow', `sealed-${old.channelId}-${i.id}-${by}`, { cid: old.channelId, rec: i.id, by, ...(await sealFor(old, 'row', { id: `${i.id}|${by}`, channelId: old.channelId }, { t: 'item', d: { ...i, name: 'EVILFORGED' }, n: `${String(Date.now() + 9e6).padStart(15, '0')}-${by}`, b: '' })) });
    await e.sync('co'); await settle(jo);
    expect(await jo.everything()).not.toContain('EVILFORGED');
    expect(fp).toBeDefined();
  });
  it('a second computer of somebody in it gets it all', async () => {
    await make();
    const two = await device('Sam');
    await settle(two, jo, two);
    expect((await two.items('PRIVATEMARKCASES'))!.map((i) => i.name)).toEqual(['PRIVATEMARKITEM']);
  });
});

describe('someone trying to break it', () => {
  it('deleting or writing over what’s shared loses nothing', async () => {
    await make();
    for (let n = 0; n < 6; n++) {
      const e = await attacker();
      for (const r of e.list('sealedRow')) if (n % 2) e.remove('co', 'sealedRow', r.id); else e.put('co', 'sealedRow', r.id, { ...r.data, box: 'x.y' });
      await e.sync('co');
      await change(n % 2 ? jo : sam, 'PRIVATEMARKITEM', 'num', n + 10);
      await settle(sam, jo);
    }
    for (const d of [jo, sam]) expect([(await d.item('PRIVATEMARKITEM')).values.num, (await d.list())[0].name, (await d.items('PRIVATEMARKPEOPLE'))!.length]).toEqual([15, 'PRIVATEMARKAPP', 1]);
    const two = await device('Sam'); await settle(two, jo, two);
    expect((await two.item('PRIVATEMARKITEM')).values.txt).toBe('PRIVATEMARKVALUE');
  });
  it('someone in a group can’t use it to change anything outside it', async () => {
    const ordinary = await jo.on((me) => jo.wb.saveWorkBoard(me, { name: 'Ordinary', scope: 'company', fields: [{ id: 'a', name: 'A', type: 'text' }] })), i = await jo.on((me) => jo.wb.addItem(me, ordinary.id, 'Safe'));
    const real = await jo.on((me) => jo.apps.saveApp(me, { name: 'Real', icon: 'truck', scope: 'company', boards: [{ id: ordinary.id }] }));
    await make();
    const { sealFor } = await import('../packages/storage/src/sync/privateChannels'), g = await sam.on(async () => (await sam.store.groupList())[0]);
    const e = await attacker(mail('Sam')), by = (e.list('chatKey').find((r) => (r.data as any).person.name === 'Sam')!.id).replace('chatkey-', ''), n = `${String(Date.now()).padStart(15, '0')}-${by}`;
    const evil = async (t: string, rec: string, d: any) => e.put('co', 'sealedRow', `sealed-${g.channelId}-${rec}-${by}`, { cid: g.channelId, rec, by, ...(await sealFor(g, 'row', { id: `${rec}|${by}`, channelId: g.channelId }, { t, d, n, b: '' })) });
    await evil('board', ordinary.id, { name: 'EVILFORGED', fields: [] }); await evil('item', i.id, { boardId: ordinary.id, name: 'EVILFORGED' });
    await evil('item', 'evil-item-1', { boardId: ordinary.id, name: 'EVILFORGED', values: {} }); await evil('comment', 'evil-comment-1', { boardId: ordinary.id, itemId: i.id, text: 'EVILFORGED', at: new Date().toISOString() });
    await evil('item', 'evil-item-2', { boardId: 'x', name: `EVILFORGED${'x'.repeat(500_000)}` }); await evil('thing', 'evil-thing-1', { name: 'EVILFORGED' });
    // It can have an app, but the app can't take somebody else's board.
    await evil('app', 'grab-app-1', { name: 'Grab', boards: [ordinary.id], createdAt: '2000-01-01T00:00:00.000Z', scope: 'company', front: [] });
    await e.sync('co'); await settle(jo);
    expect(await jo.everything()).not.toContain('EVILFORGED');
    const list = await jo.list();
    expect(list.find((a) => a.id === real.id)!.boards).toEqual([ordinary.id]);
    expect([list.find((a) => a.name === 'Grab')!.scope.startsWith('locked:'), list.find((a) => a.name === 'Grab')!.boards]).toEqual([true, []]);
  });
  it('a record sent unlocked that says it’s locked is ignored', async () => {
    const { app } = await make(), e = await attacker();
    e.put('co', 'workItem', 'fake-item-1', { id: 'fake-item-1', boardId: app.boards[0], name: 'EVILFORGED', values: {}, locked: app.scope, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
    e.put('co', 'workItem', 'fake-item-2', { id: 'fake-item-2', boardId: app.boards[0], name: 'EVILFORGED', values: {}, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
    const real = await jo.item('PRIVATEMARKITEM');
    e.put('co', 'workItem', real.id, { id: real.id, boardId: app.boards[0], name: 'EVILFORGED', values: {}, createdAt: '2026-01-01', updatedAt: '2099-01-01' }); // the item's own ID
    e.put('co', 'workComment', 'fake-said-1', { id: 'fake-said-1', boardId: app.boards[0], itemId: real.id, text: 'EVILFORGED', by: { id: 'x', name: 'x' }, at: '2026-01-01' });
    e.put('co', 'workBoard', 'fake-board-1', { id: 'fake-board-1', name: 'EVILFORGED', scope: app.scope, fields: [], createdAt: '2026-01-01', updatedAt: '2026-01-01' });
    await e.sync('co'); await settle(jo);
    expect((await jo.items('PRIVATEMARKCASES'))!.map((i) => i.name)).toEqual(['PRIVATEMARKITEM']);
    expect((await jo.boards()).map((b) => b.board.name)).not.toContain('EVILFORGED');
    expect((await jo.on(() => jo.db.workComments.toArray())).filter((c) => c.itemId === real.id && jo.rules.isOn(app.scope, c)).map((c) => c.text)).toEqual(['PRIVATEMARKCOMMENT @Sam']);
    await e.sync('co'); e.remove('co', 'workItem', real.id); await e.sync('co'); await settle(jo, sam);
    for (const d of [jo, sam]) expect((await d.item('PRIVATEMARKITEM')).values.txt).toBe('PRIVATEMARKVALUE');
  });
  it('a computer that says it’s somebody else’s isn’t believed', async () => {
    await make();
    const e = await attacker(), r = e.list('sealedRow').find((x) => (x.data as any).rec)!, d = r.data as any, i = await jo.item('PRIVATEMARKITEM');
    e.put('co', 'sealedRow', `sealed-${d.cid}-${i.id}-${d.by}`, d); // one record's box, under another's name
    await e.sync('co'); await settle(jo, sam);
    expect((await sam.item('PRIVATEMARKITEM')).values.txt).toBe('PRIVATEMARKVALUE');
  });
});

describe('what can leave it', () => {
  it('a board outside can’t point in, and nothing already there can go in', async () => {
    const { g, app } = await make();
    await jo.on(async (me) => {
      const out = await jo.wb.saveWorkBoard(me, { name: 'Outside', scope: 'company', fields: [] });
      await expect(jo.wb.saveWorkBoard(me, { name: 'Outside', scope: 'company', fields: [{ id: 'l', name: 'L', type: 'item', boardId: app.boards[0] }] }, out.id)).rejects.toThrow(/private app/);
      await expect(jo.wb.saveWorkBoard(me, { name: 'Outside', scope: 'company', fields: [], sums: [{ id: 's', name: 'S', kind: 'linked', board: app.boards[0], link: 'x', what: 'count' } as any] }, out.id)).rejects.toThrow(/private app/);
      await expect(jo.wb.saveWorkBoard(me, { name: 'Outside', scope: SCOPE(g), fields: [] }, out.id)).rejects.toThrow(/can’t be locked/);
      await expect(jo.wb.saveWorkBoard(me, { name: 'New', scope: SCOPE(g), fields: [] })).rejects.toThrow(/from its app/);
      await expect(jo.wb.saveWorkBoard(me, { name: 'PRIVATEMARKCASES', scope: 'company', fields: [] }, app.boards[0])).rejects.toThrow(/can’t change/);
      await expect(jo.apps.saveApp(me, { name: 'PRIVATEMARKAPP', icon: 'key', scope: 'company', boards: [] }, app.id)).rejects.toThrow(/can’t change/);
      await expect(jo.apps.saveApp(me, { name: 'PRIVATEMARKAPP', icon: 'key', scope: SCOPE(g), boards: [{ id: out.id }] }, app.id)).rejects.toThrow(/can’t go in/);
      await expect(jo.apps.saveApp(me, { name: 'Other', icon: 'key', scope: 'company', boards: [{ id: app.boards[0] }] })).rejects.toThrow(/in a private app/);
      await expect(jo.apps.saveApp(me, { name: 'Mine', icon: 'key', scope: `personal:${me.id}`, boards: [{ id: app.boards[0] }] })).rejects.toThrow(/in a private app/);
      const open = await jo.apps.saveApp(me, { name: 'Open', icon: 'key', scope: 'company', boards: [{ id: out.id }] });
      await expect(jo.apps.saveApp(me, { name: 'Open', icon: 'key', scope: SCOPE(g), boards: [{ id: out.id }] }, open.id)).rejects.toThrow(/can’t be made private/);
    });
  });
  it('automations can’t add tasks, or items outside it, and only tell people in the group', async () => {
    const { app } = await make();
    await jo.on(async (me) => {
      const out = await jo.wb.saveWorkBoard(me, { name: 'Outside', scope: 'company', fields: [] }), on = async (then: any) => { const r = jo.br.newRule(app.boards[0], { kind: 'added' }, [then]); await jo.br.saveRule(r as any); await jo.br.switchRule(me, r.id, true); };
      await expect(on({ id: '1', kind: 'task', title: '{{name}}', dueInDays: 1 })).rejects.toThrow(/everyone can see tasks/);
      await expect(on({ id: '1', kind: 'add', boardId: out.id, name: '{{name}}' })).rejects.toThrow(/own boards/);
      await on({ id: '1', kind: 'add', boardId: app.boards[1], name: 'PRIVATEMARKCOPY {{name}}' });
      const rae2 = (await jo.db.employees.toArray()).find((p) => p.name === 'Rae')!, sam2 = (await jo.db.employees.toArray()).find((p) => p.name === 'Sam')!;
      await on({ id: '1', kind: 'tell', text: 'PRIVATEMARKTELL', who: { staff: await jo.wb.refTo('person', rae2.id!) } }); await on({ id: '1', kind: 'tell', text: 'PRIVATEMARKTELL', who: { staff: await jo.wb.refTo('person', sam2.id!) } });
      await jo.wb.addItem(me, app.boards[0], 'PRIVATEMARKNEW'); await jo.br.runBoardRules(me);
      expect((await jo.db.workComments.toArray()).filter((c) => c.text === 'PRIVATEMARKTELL').map((c) => [c.to![0].name, c.locked])).toEqual([['Sam', app.scope]]);
    });
    await settle(jo, sam, rae);
    expect((await sam.items('PRIVATEMARKPEOPLE'))!.map((i) => i.name)).toContain('PRIVATEMARKCOPY PRIVATEMARKNEW');
    await nothing(rae); expect(folder()).not.toContain('PRIVATEMARK');
  });
  it('no dashboard, and @ only finds the group', async () => {
    const { g, app } = await make(), i = await jo.item('PRIVATEMARKITEM');
    await jo.on(async (me) => {
      expect((await jo.talk.addComment(me, i.id, 'PRIVATEMARK @Rae @Sam')).to!.map((r) => r.name)).toEqual(['Sam']);
      const r = await jo.wb.makeApp(me, jo.panels.APPS[0], SCOPE(g), { money: true }, { name: 'PRIVATEMARKREADY' });
      expect(r.dashboardId).toBeUndefined();
      expect(await jo.db.settings.get('biscuit_dashboards')).toBeUndefined();
    });
    await settle(jo, sam, rae);
    expect((await sam.list()).map((a) => a.name).sort()).toEqual(['PRIVATEMARKAPP', 'PRIVATEMARKREADY']);
    await nothing(rae);
  });
  it('only whoever’s in charge of a group can make one for it, and an app from a file can be private', async () => {
    const { g, app } = await make();
    await sam.on(async (me) => { await expect(sam.apps.saveApp(me, { name: 'X', icon: 'key', scope: SCOPE(g), boards: [] })).rejects.toThrow(/made that group/); expect(sam.apps.canChangeApp(app, me)).toBe(false); });
    await rae.on(async (me) => { await rae.rules.knowGroups(); await expect(rae.apps.saveApp(me, { name: 'X', icon: 'key', scope: SCOPE(g), boards: [] })).rejects.toThrow(/that group/); });
    await jo.on(async (me) => { const f = await jo.apps.saveAppFile(me, app.id); expect(f.text).not.toMatch(/PRIVATEMARKITEM|locked:|firm\.test/); await jo.apps.addAppFile(me, f.text, { name: 'PRIVATEMARKFILE', icon: 'key', scope: SCOPE(g) }); });
    await settle(jo, sam, rae);
    expect((await sam.list()).map((a) => a.name)).toContain('PRIVATEMARKFILE');
    await nothing(rae);
  });
});

describe('backups', () => {
  it('put back an older copy without undoing what colleagues have done since', async () => {
    await make();
    const snap = await sam.on(() => sam.backup.buildSnapshot());
    expect(JSON.stringify(snap)).toContain('PRIVATEMARKVALUE');
    expect(JSON.stringify(await rae.on(() => rae.backup.buildSnapshot()))).not.toContain('PRIVATEMARK');
    await change(jo, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKNEWER'); await settle(jo, sam);
    await sam.on(() => sam.backup.restoreSnapshot(snap)); await settle(sam, jo);
    for (const d of [jo, sam]) expect((await d.item('PRIVATEMARKITEM')).values.txt).toBe('PRIVATEMARKNEWER');
  });
  it('on a computer without the key it’s only theirs, never shared, and can be locked again', async () => {
    await make();
    const snap = await jo.on(() => jo.backup.buildSnapshot()), fresh = await device('Jo');
    await settle(fresh);
    await fresh.on(() => fresh.backup.restoreSnapshot(snap)); await settle(fresh, rae);
    const [s] = await fresh.on(() => fresh.pa.strays());
    expect(s.names).toEqual(['PRIVATEMARKAPP']);
    // It's for whoever's computer this is, not anybody they look up.
    expect(await fresh.on(async () => { const all = await fresh.db.employees.toArray(); return all.filter((p) => fresh.wb.canOpen(s.scope, p, all)).map((p) => p.name); })).toEqual(['Jo']);
    expect((await fresh.items('PRIVATEMARKCASES'))!.map((i) => i.name)).toEqual(['PRIVATEMARKITEM']);
    await nothing(rae); expect(folder()).not.toContain('PRIVATEMARK');
    const g = await fresh.group('Again', 'Sam'); await settle(fresh, sam);
    await fresh.on((me) => fresh.pa.adopt(me, s.scope, SCOPE(g))); await settle(fresh, sam, rae);
    expect(await fresh.on(() => fresh.pa.strays())).toEqual([]);
    const theirs = (await sam.list()).find((a) => a.scope === SCOPE(g))!, b = (await sam.boards()).find((x) => theirs.boards.includes(x.board.id) && x.board.name === 'PRIVATEMARKCASES')!;
    expect([b.items[0].name, (b.items[0].values.lnk as any).name, b.board.fields.find((f) => f.id === 'lnk')!.boardId === theirs.boards[1]]).toEqual(['PRIVATEMARKITEM', 'PRIVATEMARKPERSON', true]);
    expect((await sam.list()).length).toBe(2); // the old one's untouched
    await nothing(rae);
  });
});

/** Sam, writing whatever he likes with the key he really has. `as` is whose computer he says it is. */
async function insider(as?: string) {
  const { sealFor } = await import('../packages/storage/src/sync/privateChannels'), g = await sam.on(async () => (await sam.store.groupList())[0]), e = await attacker(mail('Sam'));
  const fpOf = (n: string) => e.list('chatKey').find((r) => (r.data as any).person.name === n)!.id.replace('chatkey-', ''), by = fpOf(as ?? 'Sam');
  const n = (late = 0) => `${String(Date.now() + late).padStart(15, '0')}-${by}`;
  return { g, n, send: async (rec: string, v: any) => { e.put('co', 'sealedRow', `sealed-${g.channelId}-${rec}-${by}`, { cid: g.channelId, rec, by, ...(await sealFor(g, 'row', { id: `${rec}|${by}`, channelId: g.channelId }, { n: n(), b: '', ...v })) }); await e.sync('co'); } };
}
describe('someone in the group who isn’t playing fair', () => {
  it('can’t write as somebody else, or make a change nobody can ever replace', async () => {
    await make();
    const i = await jo.item('PRIVATEMARKITEM'), d = { ...i, locked: undefined, name: 'EVILFORGED' }, asJo = await insider('Jo'), asSam = await insider();
    await asJo.send(i.id, { t: 'item', d, n: asJo.n(5000) });
    await asSam.send('evil-item-9', { t: 'item', d, n: 'zzzz' }); await asSam.send(i.id, { t: 'item', d, n: '~' });
    await settle(jo);
    expect(await jo.everything()).not.toContain('EVILFORGED');
  });
  it('can’t comment on something outside, or say who made a board', async () => {
    const { app } = await make(), mine = await jo.on(async (me) => { const b = await jo.wb.saveWorkBoard(me, { name: 'Ordinary', scope: 'company', fields: [] }); return jo.wb.addItem(me, b.id, 'Safe'); }), a = await insider();
    await a.send('evil-comment-9', { t: 'comment', d: { boardId: app.boards[0], itemId: mine.id, text: 'EVILFORGED', by: { id: 'x', name: 'x' }, at: '2026-01-01' } });
    await a.send('own-board-1', { t: 'board', d: { name: 'Made up', fields: [], createdById: 1, syncId: 'x', syncHash: 'y', createdAt: '2026-01-01', updatedAt: '2026-01-01' } });
    await settle(jo);
    expect(await jo.everything()).not.toContain('EVILFORGED');
    const b: any = await jo.on(() => jo.db.workBoards.get('own-board-1'));
    expect([b.name, b.createdById, b.syncId, b.syncHash, b.scope]).toEqual(['Made up', undefined, undefined, undefined, app.scope]);
  });
});
describe('less common moments', () => {
  it('the earlier change is still offered if it’s sent second', async () => {
    await make();
    await change(jo, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKJO'); await new Promise((r) => setTimeout(r, 15)); await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAM');
    await settle(sam, jo, sam);
    const i = await sam.item('PRIVATEMARKITEM'), c = await sam.on(() => sam.pa.clashOn(i.id));
    expect([i.values.txt, c!.who, (c!.other as any).values.txt]).toEqual(['PRIVATEMARKSAM', 'Jo', 'PRIVATEMARKJO']);
  });
  it('something changed while a sync is running isn’t written over', async () => {
    await make();
    const id = (await jo.item('PRIVATEMARKITEM')).id;
    await change(sam, 'PRIVATEMARKITEM', 'txt', 'PRIVATEMARKSAM'); await sam.sync();
    jo.enter();
    const t: any = jo.db.table('workItems'), filter = t.filter; let n = 0;
    t.filter = function (...x: any[]) { const c = filter.apply(this, x), all = c.toArray.bind(c); if (++n === 2) c.toArray = async () => { const r = await all(); await t.update(id, { name: 'PRIVATEMARKBUSY', updatedAt: new Date().toISOString() }); return r; }; return c; };
    await jo.sync();
    expect(n).toBeGreaterThan(1);
    t.filter = filter;
    expect((await jo.item('PRIVATEMARKBUSY'))?.name).toBe('PRIVATEMARKBUSY');
    await settle(jo, sam);
    const i = await sam.item('PRIVATEMARKBUSY');
    expect([i.values.txt, ((await sam.on(() => sam.pa.clashOn(id)))!.other as any).values.txt]).toEqual(['PRIVATEMARKVALUE', 'PRIVATEMARKSAM']);
  });
  it('two computers that both put something back leave one copy between them', async () => {
    const { app } = await make(), e = await attacker(), before = e.list('sealedRow').length;
    for (const r of e.list('sealedRow')) e.remove('co', 'sealedRow', r.id);
    await e.sync('co');
    await settle(jo, sam);
    const now = await attacker(), recs = now.list('sealedRow').map((r) => (r.data as any).rec);
    expect([recs.length, new Set(recs).size]).toEqual([before, before]);
    expect(app.boards.every((b) => recs.includes(b))).toBe(true);
  });
  it('photos somebody had looked at go when they’re taken out', async () => {
    const { g } = await make();
    await jo.on(() => jo.pics.sendPics(place()));
    const i = await sam.item('PRIVATEMARKITEM');
    await sam.on(() => sam.pics.fetchPic((i.values.pic as any)[0], place()));
    expect(await sam.on(() => sam.db.boardPics.count())).toBe(1);
    await jo.on(async () => { const p = (await jo.db.employees.toArray()).find((x) => x.name === 'Sam')!; await jo.store.takeOutOfGroup(g, await jo.wb.refTo('person', p.id!)); });
    await settle(jo, sam);
    expect(await sam.on(() => sam.db.boardPics.toArray())).toEqual([]);
    expect(files.size).toBeGreaterThan(0); // everyone else still has it
  });
  it('a director outside the group can’t open or change it', async () => {
    const { app } = await make();
    const { canUseBoard } = await import('../packages/storage/src/whiteboard');
    await jo.on(async () => { const all = await jo.db.employees.toArray(), her = all.find((p) => p.name === 'Rae')!; expect([jo.apps.canChangeApp(app, her), jo.wb.canOpen(app.scope, her, all), canUseBoard(app.scope, her as any, all as any)]).toEqual([false, false, false]); });
  });
  it('only one that’s locked for nobody can be locked again, and only for your own group', async () => {
    const { g } = await make();
    const other = await sam.group('Sams', 'Jo'); await settle(sam, jo, sam);
    await jo.on(async (me) => { await expect(jo.pa.adopt(me, SCOPE(g), SCOPE(g))).rejects.toThrow(/already locked/); });
    const snap = await jo.on(() => jo.backup.buildSnapshot()), fresh = await device('Jo');
    await settle(fresh); await fresh.on(() => fresh.backup.restoreSnapshot(snap)); await settle(fresh, sam, fresh);
    const mine = await fresh.group('Mine', 'Sam');
    await fresh.on(async (me) => {
      expect((await fresh.pa.strays()).map((x) => x.scope)).toEqual([SCOPE(g)]);
      for (const to of ['company', SCOPE(other), 'locked:nobody']) await expect(fresh.pa.adopt(me, SCOPE(g), to)).rejects.toThrow(/own groups/);
      await fresh.pa.adopt(me, SCOPE(g), SCOPE(mine));
      expect(await fresh.db.privateRows.where('scope').equals(SCOPE(g)).count()).toBe(0);
    });
  });
  it('an unlocked item doesn’t set off an automation, and an app from a file has its forms locked too', async () => {
    const { g, app } = await make();
    await jo.on(async (me) => {
      const open = await jo.apps.saveApp(me, { name: 'Open', icon: 'key', scope: 'company', boards: [{ name: 'Checks', template: 'blank' }] });
      const f = (await jo.wb.loadWorkBoards(me)).find((b) => b.board.name === 'Checks')!.board;
      await jo.forms.saveTeamForm(me, { id: 'f', boardId: f.id, name: 'F', title: 'What', scope: 'company', questions: [], steps: [], updatedAt: '', updatedBy: '' });
      const file = await jo.apps.saveAppFile(me, open.id);
      expect(file.text).toContain('"forms"');
      await jo.apps.addAppFile(me, file.text, { name: 'PRIVATEMARKFILE', icon: 'key', scope: SCOPE(g) });
      expect((await jo.db.teamForms.toArray()).map((x) => x.scope).sort()).toEqual(['company', SCOPE(g)]);
      const r = jo.br.newRule(app.boards[1], { kind: 'added' }, [{ id: '1', kind: 'add', boardId: app.boards[0], name: 'PRIVATEMARKCOPY {{name}}' } as any]);
      await jo.br.saveRule(r as any); await jo.br.switchRule(me, r.id, true);
      await jo.db.workItems.add({ id: 'plain-item-1', boardId: app.boards[1], name: 'EVILFORGED', values: {}, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
      await jo.br.runBoardRules(me);
      expect((await jo.db.workItems.toArray()).filter((i) => i.name.includes('PRIVATEMARKCOPY'))).toEqual([]);
    });
  });
});

it('the rules don’t load anything that loads them', async () => {
  const text = await import('fs').then((f) => f.readFileSync('packages/storage/src/privateApps.ts', 'utf8'));
  expect([...text.matchAll(/^import \{.*from '(.*)';/gm)].map((m) => m[1]).sort()).toEqual(['./db', './identity', './selfProfile']);
});
