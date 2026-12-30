// Details everyone sees but only some can change, with whole computers syncing through one shared space: Jo and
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
  const pics = await import('../packages/storage/src/boardPicStore'), backup = await import('../packages/storage/src/driveBackup'), panels = await import('../packages/storage/src/boardApps'), kept = await import('../packages/storage/src/keptStore'), own = await import('../packages/storage/src/ownFieldStore'), setup = await import('../packages/storage/src/approvals');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: name }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail(name), accountId: account, name, role: name === 'Jo' ? 'MD' : 'Sales' }));
  const d = {
    name, db, enter, localStorage, store, team, wb, apps, pa, rules, br, forms, time, talk, pics, backup, panels, kept, own, setup,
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
    for (const n of TEAM) await jo.db.employees.add({ name: n, email: mail(n), department: n === 'Rae' ? 'MD' : 'Sales', tier: n === 'Sam' ? 'Associate' : n === 'Eve' ? 'Associate' : 'Director', status: 'Active' } as any);
    await jo.db.contacts.add({ accountNumber: 'A1', name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', updatedAt: '2026-12-01T09:00:00.000Z' } as any);
  });
  await settle(jo, sam, rae);
});
const person = async (d: Device, n: string) => (await d.db.employees.toArray()).find((p) => p.name === n)!;
const FIELD = 'oabcdefghij12';
/** Two items and a customer everybody has, and Jo's group with Sam in it. */
async function start() {
  await jo.on(async () => {
    for (const [sku, unitPrice] of [['A', 10], ['B', 20]] as const) await jo.db.inventory.add({ sku, name: `Item ${sku}`, category: 'G', binLocation: '', onHand: 1, reserved: 0, availableToSell: 1, status: 'Healthy', unitPrice, updatedAt: '2026-12-01' } as any);
    await jo.db.contacts.toCollection().modify({ creditLimit: 500, customFields: { [FIELD]: 'Gold' } });
    await jo.setup.saveStructure({ ...(await jo.setup.loadStructure()), ownFields: [{ id: FIELD, on: 'customer', label: 'Tier', type: 'text' }] });
  });
  const g = await jo.group('Pricing', 'Sam'); await settle(jo, sam, rae);
  return g;
}
const item = async (d: Device, sku = 'A') => (await d.on(() => d.db.inventory.toArray())).find((i) => i.sku === sku)! as any;
const price = async (d: Device, sku = 'A') => (await item(d, sku)).unitPrice;
const set = (d: Device, v: any, sku = 'A') => d.on(async () => { await d.db.inventory.update((await d.db.inventory.where('sku').equals(sku).first())!.id!, v); });
const undone = (d: Device) => d.on(() => d.kept.loadUndone());
const only = async (detail = 'price') => { const g = await start(); await jo.on(() => jo.kept.keepDetail(detail, g)); await settle(jo, sam, rae); return g; };
const prices = async () => Promise.all([jo, sam, rae].map((d) => price(d)));
/** A Biscuit that doesn't play by the rules: it writes straight to the shared record. */
async function rogue(as: string, sku: string, change: any) {
  const e = await attacker(mail(as)), r = e.list('stockItem').find((x) => (x.data as any).sku === sku)!;
  e.put('co', 'stockItem', r.id, { ...r.data, ...change }); await e.sync('co'); return { e, rec: r.id };
}

describe('changing something only some people can', () => {
  it('counts from anybody in the group, and everyone sees it', async () => {
    await only();
    expect(await prices()).toEqual([10, 10, 10]);
    await set(sam, { unitPrice: 12 }); await settle(sam, jo, rae); expect(await prices()).toEqual([12, 12, 12]);
    await set(jo, { unitPrice: 13, name: 'Renamed' }); await settle(jo, sam, rae); expect(await prices()).toEqual([13, 13, 13]);
    expect([(await item(rae)).name, await undone(jo), await undone(sam), await undone(rae)]).toEqual(['Renamed', [], [], []]);
    const by = await rae.on(() => rae.kept.keptBy()); expect([by.price.may, by.price.who]).toEqual([false, ['Jo', 'Sam']]);
    expect((await sam.on(() => sam.kept.keptBy())).price.may).toBe(true);
    // Then it goes quiet.
    const n = records().length; await settle(jo, sam, rae); expect(records().length).toBe(n);
  });
  it('is put back for anyone else, who’s told, and the rest of what they did is kept', async () => {
    await only(); await set(rae, { unitPrice: 5, name: 'Raes name' }); await settle(rae, jo, sam);
    expect(await prices()).toEqual([10, 10, 10]); expect((await item(jo)).name).toBe('Raes name');
    expect((await undone(rae)).map((u) => [u.name, u.label, u.tried, u.back])).toEqual([['Raes name', 'Selling price (stock)', 5, 10]]);
    // The wrong price never left.
    expect(records().filter((c: any) => c.entityType === 'stockItem').some((c: any) => c.data?.unitPrice === 5)).toBe(false);
  });
  it('a price somebody clears comes back too', async () => {
    await only(); await rogue('Rae', 'A', { unitPrice: undefined }); await settle(jo, sam, rae); expect(await prices()).toEqual([10, 10, 10]);
  });
  it('the last of two changes made apart counts, and nobody’s asked to choose', async () => {
    await only(); await set(jo, { unitPrice: 14 }); await new Promise((r) => setTimeout(r, 20)); await sam.sync(); await set(sam, { unitPrice: 15 }); await jo.sync(); await settle(sam, jo, rae);
    expect(await prices()).toEqual([15, 15, 15]);
  });
  it('something new can have one from anybody, but someone in the group has to agree it', async () => {
    await only();
    await rae.on(() => rae.db.inventory.add({ sku: 'N', name: 'New', category: 'G', binLocation: '', onHand: 0, reserved: 0, availableToSell: 0, status: 'Healthy', unitPrice: 7, updatedAt: '2026-12-02' } as any));
    await sam.on(() => sam.db.inventory.add({ sku: 'S', name: 'Sams', category: 'G', binLocation: '', onHand: 0, reserved: 0, availableToSell: 0, status: 'Healthy', unitPrice: 8, updatedAt: '2026-12-02' } as any));
    await settle(rae, sam, jo);
    for (const d of [jo, sam, rae]) expect((await d.on(() => d.kept.notAgreed())).map((w) => [w.name, w.v])).toEqual([['New', 7]]);
    const w = await rae.on(() => rae.kept.notAgreed()); await rae.on(async () => { await expect(rae.kept.agreeTo(w, true)).rejects.toThrow(/Only Jo and Sam can change/); });
    await jo.on(async () => jo.kept.agreeTo(await jo.kept.notAgreed(), true)); await settle(jo, sam, rae);
    for (const d of [jo, sam, rae]) { expect(await d.on(() => d.kept.notAgreed())).toEqual([]); expect(await price(d, 'N')).toBe(7); }
    await set(rae, { unitPrice: 1 }, 'N'); await settle(rae, jo); expect(await price(jo, 'N')).toBe(7);
  });
  it('one that isn’t agreed can be cleared, and one that’s changed since is left to look at', async () => {
    await only(); await rae.on(() => rae.db.inventory.add({ sku: 'N', name: 'New', category: 'G', binLocation: '', onHand: 0, reserved: 0, availableToSell: 0, status: 'Healthy', unitPrice: 7, updatedAt: '2026-12-02' } as any)); await settle(rae, jo);
    const w = await jo.on(() => jo.kept.notAgreed());
    await jo.on(() => jo.kept.agreeTo([{ ...w[0], v: 6 }], true)); expect((await jo.on(() => jo.kept.notAgreed())).length).toBe(1);
    await jo.on(() => jo.kept.agreeTo(w, false)); await settle(jo, rae); expect([await price(jo, 'N'), await price(rae, 'N')]).toEqual([undefined, undefined]);
  });
  it('an empty one can only be filled in by the group', async () => {
    await start(); await set(jo, { tillPrice: undefined }); await jo.on(async () => jo.kept.keepDetail('till', (await jo.store.groupList())[0].id)); await settle(jo, sam, rae);
    await set(rae, { tillPrice: 3 }); await settle(rae, jo); expect([(await item(jo)).tillPrice, (await item(rae)).tillPrice]).toEqual([undefined, undefined]);
    await set(sam, { tillPrice: 4 }); await settle(sam, jo, rae); expect([(await item(jo)).tillPrice, (await item(rae)).tillPrice]).toEqual([4, 4]);
  });
  it('works for credit limits and a business’s own fields', async () => {
    const g = await start(); await jo.on(async () => { await jo.kept.keepDetail('credit', g); await jo.kept.keepDetail(`own:${FIELD}`, g); }); await settle(jo, sam, rae);
    const c = async (d: Device) => { const x = (await d.on(() => d.db.contacts.toArray()))[0] as any; return [x.creditLimit, x.customFields?.[FIELD]]; };
    await rae.on(async () => { const x = (await rae.db.contacts.toArray())[0]; await expect(rae.own.saveOwn('customer', x.id!, { [FIELD]: 'Silver' })).rejects.toThrow(/Only Jo and Sam can change “Tier”/); await rae.own.saveOwn('customer', x.id!, { [FIELD]: 'Gold' }); await rae.db.contacts.update(x.id!, { creditLimit: 0, customFields: {} } as any); });
    await settle(rae, jo, sam); expect([await c(jo), await c(rae)]).toEqual([[500, 'Gold'], [500, 'Gold']]);
    await sam.on(async () => { const x = (await sam.db.contacts.toArray())[0]; await sam.own.saveOwn('customer', x.id!, { [FIELD]: 'Silver' }); await sam.db.contacts.update(x.id!, { creditLimit: 0 } as any); });
    await settle(sam, jo, rae); expect((await c(rae))[1]).toBe('Silver'); expect((await c(rae))[0] || 0).toBe(0);
  });
});

describe('who’s in the group', () => {
  it('someone taken out can’t change it any more, but what they’d agreed stays', async () => {
    const g = await only(); await set(sam, { unitPrice: 12 }); await settle(sam, jo, rae);
    await jo.on(async () => jo.store.takeOutOfGroup(g, await jo.wb.refTo('person', (await person(jo, 'Sam')).id!))); await settle(jo, sam, rae);
    expect(await prices()).toEqual([12, 12, 12]);
    await set(sam, { unitPrice: 1 }); await settle(sam, jo, rae); expect(await prices()).toEqual([12, 12, 12]);
    // A new computer goes by what's in the shared space, so it has to be there from somebody who still counts.
    const fresh = await device('Rae'); await settle(fresh); expect(await price(fresh)).toBe(12); expect(await fresh.on(() => fresh.kept.notAgreed())).toEqual([]);
  });
  it('someone added can', async () => {
    const g = await only(); await jo.on(async () => jo.store.addToGroup(g, await person(jo, 'Rae'))); await settle(jo, rae, sam);
    await set(rae, { unitPrice: 11 }); await settle(rae, jo, sam); expect(await prices()).toEqual([11, 11, 11]);
  });
  it('everyone can again once it’s undone, and nothing’s left behind', async () => {
    await only(); await rae.on(async () => { await expect(rae.kept.letEveryone('price')).rejects.toThrow(/Only whoever set this up/); });
    await jo.on(() => jo.kept.letEveryone('price')); await settle(jo, sam, rae);
    await set(rae, { unitPrice: 5 }); await settle(rae, jo, sam); expect(await prices()).toEqual([5, 5, 5]);
    for (const d of [jo, sam, rae]) expect((await item(d)).kept).toBeUndefined();
    expect((await attacker()).list('keptValue')).toEqual([]);
  });
  it('can’t be set up where it would do harm', async () => {
    const g = await start();
    await sam.on(async () => { await expect(sam.kept.keepDetail('price', g)).rejects.toThrow(/one of your own groups/); });
    await jo.on(async () => {
      await expect(jo.kept.keepDetail('nonsense', g)).rejects.toThrow(/Choose which/);
      await expect(jo.kept.keepDetail('own:ozzzzzzzzzz1', g)).rejects.toThrow(/no longer exists/);
      const t = (await jo.db.settings.get('biscuit_chat_team'))!; await jo.db.settings.put({ ...t, value: { ...(t.value as any), computers: [] } } as any);
      // Without this check its own prices would be taken for somebody else's, and emptied.
      await expect(jo.kept.keepDetail('price', g)).rejects.toThrow(/hasn’t heard of this computer/); await jo.db.settings.put(t);
      await jo.kept.keepDetail(`own:${FIELD}`, g); await expect(jo.store.lockDetail(`own:${FIELD}`, g)).rejects.toThrow(/Only some people can change that/);
    });
  });
});

describe('someone trying to get round it', () => {
  it('writing straight to the shared record doesn’t last, even seen first by someone who’s allowed', async () => {
    await only(); await rogue('Rae', 'A', { unitPrice: 1, name: 'Kept name' });
    await jo.sync(); expect(await price(jo)).toBe(10);
    await settle(jo, sam, rae); expect(await prices()).toEqual([10, 10, 10]);
    const e = await attacker(); expect([(e.list('stockItem').find((x) => (x.data as any).sku === 'A')!.data as any).unitPrice, (await item(sam)).name]).toEqual([10, 'Kept name']);
    expect(await undone(jo)).toEqual([]);
  });
  it('writing an agreed value of their own does nothing', async () => {
    await only(); const { e, rec } = await rogue('Rae', 'A', {}), fps = Object.fromEntries(e.list('chatKey').map((r) => [(r.data as any).person.name, r.id.replace('chatkey-', '')])), rule = e.list('keepRule')[0].data as any;
    const n = (fp: string) => `${String(Date.now() + 9e6).padStart(15, '0')}-${fp}`, val = (by: string) => ({ detail: 'price', rec, by, cid: rule.cid, v: 1, n: n(by) });
    e.put('co', 'keptValue', `kept-price-${rec}-${fps.Rae}`, val(fps.Rae)); e.put('co', 'keptValue', `kept-price-${rec}-${fps.Jo}`, val(fps.Jo)); e.put('co', 'keptValue', `kept-price-${rec}-odd`, val(fps.Sam));
    e.put('co', 'keepRule', `keeprule-${rule.cid}`, { ...rule, e: 99, who: [fps.Rae] }); await e.sync('co');
    await settle(jo, sam, rae, jo); expect(await prices()).toEqual([10, 10, 10]);
    const fresh = await device('Rae'); await settle(jo, fresh); expect(await price(fresh)).toBe(10);
  });
  it('nor does deleting everybody’s', async () => {
    await only(); const e = await attacker(mail('Rae')); for (const t of ['keptValue', 'keepRule']) for (const r of e.list(t)) e.remove('co', t, r.id); await e.sync('co');
    await rogue('Rae', 'A', { unitPrice: 1 }); await settle(jo, sam, rae); expect(await prices()).toEqual([10, 10, 10]);
    const again = await attacker(); expect([again.list('keepRule').length, again.list('keptValue').length]).toEqual([1, 2]);
  });
  it('saying it’s theirs now only asks', async () => {
    await only(); const g = await sam.group('Mine', 'Eve'); await sam.on(() => sam.kept.keepDetail('price', g)); await settle(sam, jo, rae);
    const v = await rae.on(() => rae.kept.loadKeepView()); expect(v.claims.map((c) => c.owner)).toEqual([mail('Sam')]); expect(v.by.price.who).toEqual(['Jo', 'Sam']);
    await rae.on(() => rae.kept.ignoreKeep(v.claims[0])); expect((await rae.on(() => rae.kept.loadKeepView())).claims).toEqual([]);
    const w = await jo.on(() => jo.kept.loadKeepView()); await jo.on(() => jo.kept.acceptKeep(w.claims[0])); await settle(jo, sam);
    await set(jo, { unitPrice: 2 }); await settle(jo, sam); expect([await price(jo), await price(sam)]).toEqual([10, 10]);
  });
  it('adding the same item again with another price doesn’t touch the first', async () => {
    await only(); const e = await attacker(mail('Rae')), a = e.list('stockItem').find((x) => (x.data as any).sku === 'A')!;
    e.put('co', 'stockItem', crypto.randomUUID(), { ...a.data, unitPrice: 1, updatedAt: '2030-01-01' }); await e.sync('co'); await settle(jo, sam, jo);
    expect(await price(jo)).toBe(10); expect((await attacker()).list('keptValue').filter((r) => (r.data as any).v === 1)).toEqual([]);
  });
});
describe('the smaller things', () => {
  const fpOf = async (n: string) => (await jo.on(async () => (await jo.db.settings.get('biscuit_chat_team'))!.value as any)).computers.find((c: any) => c.person.name === n).fp;
  it('two people changing something else as well as the price are still asked', async () => {
    await only(); await set(jo, { unitPrice: 14, name: 'Jos' }); await sam.sync(); await set(sam, { unitPrice: 15, name: 'Sams' });
    // Neither's seen the other's: both go out, then both come in.
    const quiet = async (d: Device) => { d.enter(); await d.team.runTeamSyncNow(); return d.team.teamSyncStatus().conflicts; };
    await quiet(jo); await quiet(sam); const c = [...await quiet(jo), ...await quiet(sam)];
    expect(c.length).toBeGreaterThan(0); expect(await price(jo)).toBe(15); expect(await price(sam)).toBe(15);
  });
  it('a change counts even after one dated in the future', async () => {
    await only(); const s = await attacker(mail('Sam')), by = await fpOf('Sam'), rec = s.list('stockItem').find((x) => (x.data as any).sku === 'A')!.id, cid = (s.list('keepRule')[0].data as any).cid;
    s.put('co', 'keptValue', `kept-price-${rec}-${by}`, { detail: 'price', rec, by, cid, v: 11, n: `${String(Date.now() + 9e8).padStart(15, '0')}-${by}` }); await s.sync('co'); await settle(jo, rae); expect(await price(rae)).toBe(11);
    await set(jo, { unitPrice: 12 }); await settle(jo, rae); expect([await price(jo), await price(rae)]).toEqual([12, 12]);
  });
  it('an agreed value for another group, or under the wrong name, is ignored', async () => {
    await only(); const s = await attacker(mail('Sam')), by = await fpOf('Sam'), rec = s.list('stockItem').find((x) => (x.data as any).sku === 'A')!.id, cid = (s.list('keepRule')[0].data as any).cid, d = { detail: 'price', rec, by, v: 1, n: `${String(Date.now() + 9e8).padStart(15, '0')}-${by}` };
    s.put('co', 'keptValue', `kept-price-${rec}-${by}`, { ...d, cid: 'another' }); s.put('co', 'keptValue', 'kept-elsewhere', { ...d, cid }); await s.sync('co'); await settle(jo, rae); expect(await price(rae)).toBe(10);
  });
  it('who’s allowed is said again if somebody else writes it, even word for word', async () => {
    await only(); const e = await attacker(), r = e.list('keepRule')[0]; e.put('co', 'keepRule', r.id, r.data); await e.sync('co'); await settle(jo, rae);
    const after = await attacker(); expect(after.authorOf(after.get(r.id)!).toLowerCase()).toBe(mail('Jo')); expect((await rae.on(() => rae.kept.keptBy())).price.who).toEqual(['Jo', 'Sam']);
  });
  it('one that’s locked is left to the lock', async () => {
    const g = await start(), d = `own:${FIELD}`; await jo.on(() => jo.kept.keepDetail(d, g));
    await jo.on(() => jo.db.settings.put({ key: 'biscuit_locks', value: { rules: [{ owner: 'x', cid: 'c1', e: 1, details: [d], name: '', v: '1' }], pins: { [d]: 'x' }, ignored: [] }, updatedAt: '' } as any));
    expect((await jo.on(() => jo.kept.keptBy()))[d]).toBeUndefined();
    await jo.on(async () => { await expect(jo.kept.keepDetail(d, g)).rejects.toThrow(/Only some people can see that/); });
  });
  it('going back to an older agreed value takes more than losing the newer one', async () => {
    await only(); await set(sam, { unitPrice: 12 }); await settle(sam, jo, rae);
    const e = await attacker(mail('Rae')), by = await fpOf('Sam'), rec = e.list('stockItem').find((x) => (x.data as any).sku === 'A')!; e.remove('co', 'keptValue', `kept-price-${rec.id}-${by}`); e.put('co', 'stockItem', rec.id, { ...rec.data, name: 'Moved', unitPrice: 10 }); await e.sync('co');
    await rae.sync(); expect([(await item(rae)).name, await price(rae)]).toEqual(['Moved', 12]);
  });
  it('no credit limit is the same as one of nothing', async () => {
    const g = await start(); await jo.on(() => jo.db.contacts.toCollection().modify({ creditLimit: undefined })); await settle(jo, rae); await jo.on(() => jo.kept.keepDetail('credit', g)); await settle(jo, rae);
    await rae.on(() => rae.db.contacts.toCollection().modify({ creditLimit: 0 })); await settle(rae); expect(await undone(rae)).toEqual([]);
  });
});
it('a backup brings back what was agreed then, and gives way to what’s been agreed since', async () => {
  await only(); const snap = await rae.on(() => rae.backup.buildSnapshot()); await set(jo, { unitPrice: 18 }); await settle(jo, rae);
  await rae.on(() => rae.backup.restoreSnapshot(snap)); await settle(rae, jo); expect([await price(rae), await price(jo)]).toEqual([18, 18]);
});
