// What things cost, kept to a group: Jo and Sam are in it, Rae isn't, and Eve is trying to find out.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { costsOn, fillFromStock, withCosts, withoutCosts } from '../packages/storage/src/costs';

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
  const team = await import('../packages/storage/src/sync/teamSync'), store = await import('../packages/storage/src/lockStore'), own = await import('../packages/storage/src/ownFieldStore'), locks = await import('../packages/storage/src/locks');
  const costs = await import('../packages/storage/src/costStore'), quotes = await import('../packages/storage/src/quoteStore'), stock = await import('../packages/storage/src/stockStore'), making = await import('../packages/storage/src/makingStore');
  const { db } = await import('../packages/storage/src/db'), backup = await import('../packages/storage/src/driveBackup'), approvals = await import('../packages/storage/src/approvals');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: name }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail(name), accountId: account, name, role: name === 'Jo' ? 'MD' : 'Sales' }));
  const d = {
    name, costs, quotes, stock, making, db, enter, localStorage, store, own, locks, backup, approvals, team,
    sync: async () => { enter(); await team.runTeamSyncNow(); const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); return s; },
    on: async <T>(f: () => Promise<T>) => { enter(); return f(); },
    pat: async () => { enter(); return (await db.contacts.toArray()).find((c) => c.name === 'Pat Jones') as any; },
    sees: async (detail: string) => { const p = await d.pat(); return (await store.lockedOn('customer', p.id)).find((x) => x.lock.detail === detail); },
    save: async (detail: string, v: any) => { const p = await d.pat(); await store.saveLocked('customer', p.id, detail, v); },
    group: async (name: string, ...people: string[]) => { enter(); const all = await db.employees.toArray(); return store.makeGroup(name, all.filter((p) => people.includes(p.name))); },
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


let jo: Device, sam: Device, rae: Device;
const at = '2026-12-01T09:00:00.000Z';
/** Every one is a number that can't turn up by chance. */
const MARKS = { stock: 7713.01, quote: 7713.02, rate: 7713.03, material: 7713.04, recipeRate: 7713.05, recipeOther: 7713.06, outside: 7713.07, was: 7713.08, made: 7713.09, used: 7713.1, poEach: 7713.11, poTotal: 7713.12, invoiced: 7713.13, invoiceVat: 7713.14, theirs: 7713.15, theirTotal: 7713.16, sought: 7713.17 };
const TABLES = ['inventory', 'quotes', 'jobs', 'recipes', 'makes', 'purchaseOrders', 'vendorQuotes', 'approvals'] as const;
const seed = (d: Device) => d.on(async () => {
  await d.db.inventory.add({ sku: 'OAK', name: 'Oak shelf', category: 'S', binLocation: '', onHand: 9, reserved: 0, availableToSell: 9, status: 'Healthy', unitPrice: 9000, unitCost: MARKS.stock, updatedAt: at } as any);
  await d.db.quotes.add({ id: 'q1', number: 'Q-1', version: 1, customerName: 'Pat', customerEmail: '', lines: [{ description: 'Oak shelf', sku: 'OAK', quantity: 2, unitPrice: 9000, discountPct: 0, vatCode: 'standard', unitCost: MARKS.quote }, { description: 'Fitting', quantity: 1, unitPrice: 50, discountPct: 0, vatCode: 'standard' }], validUntil: '2099-01-01', depositPct: 0, orderType: 'on_account', status: 'draft', createdBy: 'Jo', createdAt: at, updatedAt: at } as any);
  await d.db.jobs.add({ id: 'j1', number: 'J-1', title: 'Fit it', customerName: 'Pat', address: 'x', date: '2026-12-30', startTime: '09:00', plannedMinutes: 60, minutes: 0, status: 'booked', pricing: 'fixed', fixedPrice: 100, costRate: MARKS.rate, materials: [{ id: 'm1', description: 'Oak', quantity: 1, unitPrice: 0, unitCost: MARKS.material }], createdAt: at, updatedAt: at } as any);
  await d.db.recipes.add({ id: 'r1', sku: 'KIT', name: 'Kit', makes: 1, parts: [], steps: [], rate: MARKS.recipeRate, other: MARKS.recipeOther, outside: { vendor: 'Elm', costEach: MARKS.outside, days: 2 }, updatedAt: at } as any);
  await d.db.makes.add({ id: 'k1', number: 'M-1', sku: 'KIT', name: 'Kit', quantity: 1, makes: 1, parts: [], steps: [], status: 'done', finishes: [{ at, good: 1, scrap: 0, minutes: 5, was: MARKS.was, cost: MARKS.made, used: [{ sku: 'OAK', name: 'Oak', qty: 1, held: 0, cost: MARKS.used }] }], createdAt: at, updatedAt: at } as any);
  await d.db.table('purchaseOrders').add({ id: 'p1', poNumber: 'PO-1', vendorName: 'Elm', item: 'Oak shelf', sku: 'OAK', description: '1 x', quantity: 1, unitPrice: MARKS.poEach, amount: MARKS.poTotal, status: 'Sent', createdAt: '2026-12-01', lines: [{ sku: 'OAK', name: 'Oak shelf', quantity: 1, unitCost: MARKS.poEach, receivedQty: 0 }], supplierInvoice: { number: '1', date: '2026-12-01', vat: MARKS.invoiceVat, lines: [{ sku: 'OAK', name: 'Oak shelf', quantity: 1, unitCost: MARKS.invoiced }], match: { ok: false, problems: [`Price £${MARKS.invoiced} is above £${MARKS.poEach}`], lines: [], invoiceNet: MARKS.invoiced, receivedValue: 0 } } });
  await d.db.table('vendorQuotes').add({ id: 'v1', quoteRef: 'T1', vendorName: 'Elm', item: 'Oak', quantity: 1, unitPrice: MARKS.theirs, totalAmount: MARKS.theirTotal, leadTimeDays: 1, validUntil: '2099-01-01', status: 'Received', createdAt: '2026-12-01' });
  await d.db.approvals.add({ id: 'a1', kind: 'purchase_order', ref: 'p1', title: 'PO-1', amount: MARKS.sought, reasons: [], needRank: 1, requestedBy: 'Jo', approverIds: [], status: 'approved', createdAt: at } as any);
});
const leaks = (text: string) => Object.entries(MARKS).filter(([, n]) => text.includes(String(n))).map(([k]) => k);
/** The records as a new colleague would first receive them. */
const shared1 = async () => { const e = await attacker(mail('New')); return JSON.stringify(e.list().filter((r) => r.entityType !== 'lockedValue').map((r) => [r.data, r.conflicts])); };
const rows = (d: Device) => d.on(async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await d.db.table(t).toArray()).map((r: any) => costsOn(TYPE[t], r))]))));
const TYPE: Record<string, string> = { inventory: 'stockItem', quotes: 'quote', jobs: 'job', recipes: 'recipe', makes: 'make', purchaseOrders: 'purchaseOrder', vendorQuotes: 'vendorQuote', approvals: 'approval' };
const oak = (d: Device) => d.on(async () => (await d.db.inventory.toArray()).find((i) => i.sku === 'OAK')!);
const lock = async () => { const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail('cost', g); await settle(jo, sam, rae); return g; };

beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', Object.fromEntries([...TEAM, 'New'].map((n) => [mail(n), 'write' as const])));
  jo = await device('Jo'); sam = await device('Sam'); rae = await device('Rae');
  await jo.on(async () => { for (const n of TEAM) await jo.db.employees.add({ name: n, email: mail(n), department: n === 'Jo' ? 'MD' : 'Sales', tier: n === 'Rae' ? 'Director' : 'Manager', status: 'Active' } as any); });
  await seed(jo); await settle(jo, sam, rae);
});

describe('what things cost', () => {
  it('goes from every copy of it, for everyone outside the group, and stays for everyone in it', async () => {
    const before = await rows(jo);
    expect(leaks(await rae.everything())).toHaveLength(Object.keys(MARKS).length);
    await lock();
    expect(leaks(await rae.everything())).toEqual([]);
    expect(leaks(await shared1())).toEqual([]);
    expect(await rows(jo)).toEqual(before);
    expect(await rows(sam)).toEqual(before);
    expect((await oak(rae)).unitPrice).toBe(9000); // what customers pay is still there
  });

  it('settles down: nothing is sent when nothing has changed', async () => {
    await lock(); const was = records().length; await settle(jo, sam, rae); expect(records().length).toBe(was);
  });

  it('a change by one person in the group reaches the other, and never the folder', async () => {
    await lock();
    await sam.on(async () => sam.db.inventory.update((await oak(sam)).id!, { unitCost: 8881.23 }));
    await sam.on(async () => { const q = (await sam.db.quotes.get('q1'))!; await sam.db.quotes.put({ ...q, lines: q.lines.map((l, i) => (i ? { ...l, unitCost: 8881.24 } : l)) }); });
    await settle(sam, jo, rae);
    expect((await oak(jo)).unitCost).toBe(8881.23);
    expect((await jo.on(() => jo.db.quotes.get('q1')))!.lines[1].unitCost).toBe(8881.24);
    for (const n of ['8881.23', '8881.24']) { expect(folder()).not.toContain(n); expect(await rae.everything()).not.toContain(n); }
  });

  it('someone outside the group changing the same records loses nothing', async () => {
    await lock();
    for (let i = 0; i < 12; i++) {
      await rae.on(async () => {
        const q = (await rae.db.quotes.get('q1'))!;
        await rae.db.quotes.put({ ...q, notes: `n${i}`, lines: [{ ...q.lines[0], quantity: i + 1 }, ...q.lines.slice(1, 2), { description: `Extra ${i}`, quantity: 1, unitPrice: 1, discountPct: 0, vatCode: 'standard' }] as any, updatedAt: new Date().toISOString() });
        await rae.db.inventory.update((await oak(rae)).id!, { binLocation: `B${i}` });
      });
      await rae.sync(); if (i % 4 === 0) await jo.sync();
    }
    await settle(rae, jo, sam);
    for (const d of [jo, sam]) {
      const q = (await d.on(() => d.db.quotes.get('q1')))!;
      expect([q.notes, q.lines[0].quantity, q.lines[0].unitCost, q.lines[2].description]).toEqual(['n11', 12, MARKS.quote, 'Extra 11']);
      expect((await oak(d))).toMatchObject({ binLocation: 'B11', unitCost: MARKS.stock });
    }
  });

  it('a new computer in the group gets them, and one outside never does', async () => {
    await lock();
    const phone = await device('Sam'), other = await device('Rae'); await settle(phone, other, jo, phone);
    expect(await rows(phone)).toEqual(await rows(jo));
    expect(leaks(await other.everything())).toEqual([]);
  });

  it('go when someone’s taken out, and come back with them', async () => {
    const g = await lock(), all = await rows(jo);
    const p = (await jo.on(() => jo.store.loadLockView())).groups[0].members.find((m) => m.name === 'Sam')!;
    await jo.on(() => jo.store.takeOutOfGroup(g, p)); await settle(jo, sam);
    expect(leaks(await sam.everything())).toEqual([]);
    const s = (await jo.on(() => jo.db.employees.toArray())).find((e) => e.name === 'Sam')!;
    await jo.on(() => jo.store.addToGroup(g, s)); await settle(jo, sam);
    expect(await rows(sam)).toEqual(all);
  });

  it('unlocking gives them back to everyone', async () => {
    const before = await rows(jo); await lock();
    await jo.on(() => jo.store.unlockDetail('cost')); await settle(jo, sam, rae);
    for (const d of [jo, sam, rae]) { expect(await rows(d)).toEqual(before); expect(await d.on(() => d.db.lockedValues.count())).toBe(0); }
    const was = records().length; await settle(jo, sam, rae); expect(records().length).toBe(was);
  });

  it('a cost put back in the open by someone else reaches nobody', async () => {
    await lock();
    const eve = await attacker(), i = eve.list('stockItem')[0]; eve.put('co', 'stockItem', i.id, { ...i.data, unitCost: 6666.6 }); await eve.push();
    await rae.sync(); expect(await rae.everything()).not.toContain('6666.6');
    await settle(jo, sam, rae);
    for (const d of [jo, sam]) expect((await oak(d)).unitCost).toBe(MARKS.stock);
    expect(await shared1()).not.toContain('6666.6');
  });

  it('can’t be locked while someone’s on yesterday’s version, which doesn’t know about costs', async () => {
    const old = await attacker(mail('Rae')); old.put('co', 'deviceCan', `can-${old.deviceId}`, { locks: 1 }); await old.push(); await settle(jo);
    await expect(jo.store.lockDetail('cost', await jo.group('Costs', 'Sam'))).rejects.toThrow('isn’t up to date');
  });

  it('a backup has them for someone in the group, and not for anyone else', async () => {
    await lock();
    expect(leaks(JSON.stringify(await jo.on(() => jo.backup.buildSnapshot())))).toHaveLength(Object.keys(MARKS).length);
    expect(leaks(JSON.stringify(await rae.on(() => rae.backup.buildSnapshot())))).toEqual([]);
  });
});

describe('without a fuss', () => {
  it('only the owner’s computer sends the records again, when it’s locked and when it’s unlocked', async () => {
    const seen = new Set(records().map((c: any) => c.mutationId)), since = (type: string) => new Set(records().filter((c: any) => !seen.has(c.mutationId) && c.entityType === type).map((c: any) => c.version.slice(23)));
    await lock();
    for (const t of ['stockItem', 'quote', 'purchaseOrder']) expect(since(t).size, t).toBe(1);
    for (const c of records()) seen.add(c.mutationId);
    await jo.on(() => jo.store.unlockDetail('cost')); await settle(jo, sam, rae);
    for (const t of ['stockItem', 'quote', 'purchaseOrder']) expect(since(t).size, t).toBe(1);
  });

  it('an edit made while a colleague’s was arriving isn’t written over', async () => {
    await lock();
    await sam.on(async () => {
      const i = await oak(sam), v = (await sam.db.lockedValues.get(`cost|${(i as any).syncId}`))!;
      await sam.db.lockedValues.put({ ...v, v: JSON.stringify([['unitCost', 0, 1]]), n: `${String(Date.now() + 5).padStart(15, '0')}-${v.n.slice(16)}` });
      await sam.db.inventory.update(i.id!, { unitCost: 3333 });
    });
    await settle(sam, jo);
    for (const d of [jo, sam]) expect((await oak(d)).unitCost).toBe(3333);
  });

  it('a new quote and what it costs go in the same file, so nobody has one without the other', async () => {
    await lock();
    await jo.on(async () => { const q = (await jo.db.quotes.get('q1'))! as any; const { syncId, syncHash, syncVersion, costN, costH, ...rest } = q; await jo.db.quotes.add({ ...rest, id: 'q2', number: 'Q-2' }); });
    await jo.sync();
    const files = [...shared.cloud.spaces.get('co').files.values()].map((f: any) => JSON.parse(f.body).changes);
    const file = files.find((f: any[]) => f.some((c) => c.data?.number === 'Q-2'))!, id = file.find((c: any) => c.data?.number === 'Q-2').id;
    expect(file.some((c: any) => c.entityType === 'lockedValue' && c.data.rec === id)).toBe(true);
  });

  it('asking for an order to be approved doesn’t say what it’s over', async () => {
    await lock();
    const r = await jo.on(async () => { const m = (await jo.db.employees.toArray()).find((e) => e.name === 'Eve')!; return jo.approvals.requestApproval('purchase_order', 'p9', 'PO-9', 5, { rank: 3, reasons: ['Purchase order over £1,000 needs a director'] }, m); });
    expect(r!.reasons).toEqual(['Its value needs approving']);
  });
});

describe('working without seeing them', () => {
  const rules = (d: Device) => d.on(async () => d.approvals.saveStructure({ ...(await d.approvals.loadStructure()), rules: [{ kind: 'quote_margin', threshold: 90, rank: 1 }] }));
  const me = (d: Device) => d.on(async () => (await d.db.employees.toArray()).find((e) => e.name === d.name)!);
  const write = (d: Device) => d.on(async () => {
    const q = await d.quotes.newQuote(await me(d), { name: 'Pat', email: 'pat@example.com' });
    return d.quotes.submitQuote({ ...q, lines: [{ description: 'Oak shelf', sku: 'OAK', quantity: 1, unitPrice: 9000, discountPct: 0, vatCode: 'standard' }] } as any, await me(d));
  });

  it('a quote whose margin can’t be checked waits for someone who can see it, however senior its writer', async () => {
    await rules(jo); await settle(jo, sam, rae); await lock();
    const { quote, waitingFor } = await write(rae); // Rae is a director, so would usually approve her own
    expect(quote.status).toBe('awaiting_approval'); expect(waitingFor).toContain('Jo');
    await settle(rae, jo, sam);
    const r = (await rae.on(() => rae.db.approvals.toArray())).find((x) => x.ref === quote.id)!;
    expect(r).toMatchObject({ needsCosts: true, status: 'pending' });
    const { decideApproval, pendingFor } = jo.approvals;
    await jo.on(async () => { expect((await pendingFor(await me(jo))).map((x) => x.ref)).toContain(quote.id); });
    await jo.on(async () => decideApproval(r.id, await me(jo), true)); await settle(jo, rae);
    expect((await rae.on(() => rae.db.quotes.get(quote.id)))!.status).toBe('approved');
    // What it cost was filled in where it can be seen.
    expect((await jo.on(() => jo.db.quotes.get(quote.id)))!.lines[0].unitCost).toBe(MARKS.stock);
    expect(leaks(await rae.everything())).toEqual([]);
  });

  it('a manager who can’t see the margin can’t approve it', async () => {
    await rules(jo); await settle(jo, sam, rae);
    const g = await jo.group('Costs'); await jo.store.lockDetail('cost', g); await settle(jo, sam, rae);
    const { quote } = await write(sam); await settle(sam, rae);
    const r = (await rae.on(() => rae.db.approvals.toArray())).find((x) => x.ref === quote.id)!;
    await rae.on(async () => { expect(await rae.approvals.pendingFor(await me(rae))).toEqual([]); await expect(rae.approvals.decideApproval(r.id, await me(rae), true)).rejects.toThrow('Ask Jo'); });
  });

  it('a request doesn’t say what the margin was', async () => {
    await rules(jo); await settle(jo, sam, rae); await lock();
    const { quote } = await jo.on(async () => { const m = await me(jo); return jo.quotes.submitQuote({ ...(await jo.quotes.newQuote(m, { name: 'Pat', email: '' })), lines: [{ description: 'Oak shelf', sku: 'OAK', quantity: 1, unitPrice: 9000, discountPct: 0, vatCode: 'standard', unitCost: MARKS.stock }] } as any, m); });
    expect(quote.approval!.reasons).toEqual(['Its margin needs approving']);
  });

  it('a delivery booked in by someone who can’t see the price still updates what the item cost', async () => {
    await jo.on(async () => { const p = await jo.db.table('purchaseOrders').get('p1'); await jo.db.table('purchaseOrders').put({ ...p, lines: [{ ...p.lines[0], unitCost: 5551.11 }] }); });
    await settle(jo, sam, rae); await lock();
    await rae.on(() => rae.stock.receiveGoods('p1', [{ index: 0, qty: 1 }], { by: 'Rae' }));
    await settle(rae, jo, sam);
    for (const d of [jo, sam]) expect((await oak(d)).unitCost).toBe(5551.11);
    expect((await oak(rae)).unitCost).toBeUndefined();
    // A later change isn't undone by the same delivery.
    await sam.on(async () => sam.db.inventory.update((await oak(sam)).id!, { unitCost: 4000 })); await settle(sam, jo);
    expect((await oak(jo)).unitCost).toBe(4000);
    await rae.on(() => expect(rae.stock.recordSupplierInvoice('p1', { number: '2', date: '2026-12-02', lines: [], vat: 0 })).rejects.toThrow('can see what things cost'));
  });

  it('an order they start has no price, not £0, until someone who can see it adds one', async () => {
    await lock();
    await rae.on(() => rae.making.draftOrders([{ sku: 'OAK', name: 'Oak shelf', qty: 2, vendor: 'Elm' }], () => 'PO-2'));
    const mine = await rae.on(async () => (await rae.db.table('purchaseOrders').toArray()).find((p: any) => p.poNumber === 'PO-2'));
    expect([mine.amount, mine.unitPrice, mine.lines[0].unitCost]).toEqual([undefined, undefined, undefined]);
    await settle(rae, jo, sam);
    const theirs = await jo.on(async () => (await jo.db.table('purchaseOrders').toArray()).find((p: any) => p.poNumber === 'PO-2'));
    expect(theirs).toMatchObject({ amount: 2 * MARKS.stock, unitPrice: MARKS.stock });
    expect(leaks(await rae.everything())).toEqual([]);
  });

  it('says who to ask', async () => {
    await lock();
    expect(await rae.on(() => rae.costs.costKeeper())).toMatchObject({ name: 'Jo' });
    expect([await rae.on(() => rae.costs.seesCosts()), await sam.on(() => sam.costs.seesCosts())]).toEqual([false, true]);
  });
});

describe('taking costs off and putting them back', () => {
  const q = { lines: [{ description: 'A', unitCost: 1 }, { description: 'A', unitCost: 2 }, { description: 'B', unitCost: 3 }] };
  it('gives back exactly what was there', () => { const s = costsOn('quote', q); expect(withCosts('quote', withoutCosts('quote', q), s)).toEqual(q); expect(withoutCosts('quote', { a: 1 } as any)).toEqual({ a: 1 }); });
  it('follows lines that have moved, been taken out or renamed', () => {
    const s = costsOn('quote', q), on = (...d: string[]) => withCosts('quote', { lines: d.map((description) => ({ description })) } as any, s).lines.map((l: any) => l.unitCost);
    expect(on('B', 'A', 'A')).toEqual([3, 1, 2]);
    expect(on('A', 'B')).toEqual([1, 3]);
    expect(on('A', 'A', 'B renamed')).toEqual([1, 2, 3]);
    expect(on('New', 'A', 'A', 'B')).toEqual([undefined, 1, 2, 3]); // never another line's
  });
  it('ignores anything odd in a sealed list', () => { for (const bad of ['{', '[[1,2,3]]', '[["unitCost",0,"x"]]', '[["unitCost",0,{"a":1}]]', null]) expect(withCosts('stockItem', { sku: 'A' } as any, bad)).toEqual({ sku: 'A' }); });
  it('only fills in what’s blank and known', () => {
    const c = (s: string) => ({ OAK: 2, PIN: 1 })[s];
    expect(fillFromStock('quote', { status: 'draft', lines: [{ sku: 'OAK' }, { sku: 'OAK', unitCost: 9 }, { sku: 'NO' }, { bundle: { parts: [{ sku: 'OAK', quantity: 2 }, { sku: 'PIN', quantity: 3 }] } }] }, c).lines.map((l: any) => l.unitCost)).toEqual([2, 9, undefined, 7]);
    const lost = { status: 'declined', lines: [{ sku: 'OAK' }] }; expect(fillFromStock('quote', lost, c)).toBe(lost);
  });
});
