// A team with the books in a folder of their own: what happens when somebody can't
// open it, it can't be reached, or one folder arrives without the other. Nothing in
// Biscuit makes a second folder yet (docs/folders-plan.md, step 3).
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail } from '../packages/storage/src/contract/types';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

type Stop = (call: string, space: string) => unknown;
const shared = vi.hoisted(() => ({ cloud: null as any, user: '', stop: null as any, asked: [] as string[] }));
const watched = () => class { constructor() {
  return new Proxy(new MemoryLogStore(shared.cloud, shared.user), { get: (s: any, k: string) => (typeof s[k] !== 'function' ? s[k] : async (...a: any[]) => { shared.asked.push(`${k} ${a[0]}`); return shared.stop?.(k, a[0]) ?? s[k](...a); }) }) as any;
} };
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: watched() }));
vi.mock('../packages/storage/src/ownStorage', async (real) => ({ ...(await real() as object), webDavSyncStore: () => new (watched())() }));
const stop = (f: Stop | null) => { shared.stop = f; };

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
const MONEY = { money: { spaceId: 'money', spaceName: 'Money' } };
async function computer(user: string, two = true, provider = 'google') {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = user; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const { db } = await import('../packages/storage/src/db'), team = await import('../packages/storage/src/sync/teamSync'), inv = await import('../packages/storage/src/invoiceStore'), invoicing = await import('../packages/storage/src/invoicing');
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider, spaceId: 'co', spaceName: 'Company', actor: user, ...(two ? MONEY : {}) }));
  await db.open();
  const bills = db.table('financialTransactions');
  return {
    db, team, enter, bills,
    run: async () => { enter(); await team.runTeamSyncNow(); return team.teamSyncStatus(); },
    share: async () => { enter(); await team.shareLedgerWithTeam(true, 'Standard Accrual', user); },
    customer: async (name: string) => { enter(); await db.contacts.add({ name, email: `${name}@x.test`, stage: 'Lead', createdAt: '', updatedAt: '' } as any); },
    bill: async (id: string, note = '') => { enter(); await bills.put({ id, category: 'Rent', description: note, amount: 10, updatedAt: new Date().toISOString() }); },
    sale: async (id: string) => { enter(); await db.invoices.put({ ...invoicing.newDraft({ customerName: 'June', customerEmail: 'j@j.test', lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatCode: 'standard' }] }), id }); await inv.issueInvoice((await db.invoices.get(id))!, { today: '2026-12-01' }); },
    pay: async (id: string) => { enter(); await inv.payInvoice(id, { date: '2026-12-05', amount: 120, amountGBP: 120, method: 'Bank transfer', reference: '' } as any); },
    people: async () => { enter(); return (await db.contacts.toArray()).map((c) => c.name).sort(); },
    owed: async () => { enter(); return (await bills.toArray()).map((b: any) => b.id).sort(); },
    saved: async () => { enter(); return (await db.syncState.where('key').startsWith('team:').toArray()).map((r) => [r.key, r.value as any] as const); },
  };
}
const body = (space: string) => [...shared.cloud.spaces.get(space).files.values()].map((f: any) => f.body).join('');

beforeEach(() => {
  shared.cloud = new MemoryCloud(); shared.asked = []; stop(null);
  shared.cloud.createSpace('co', 'Company', { jo: 'write', ann: 'write', sam: 'write' });
  shared.cloud.createSpace('money', 'Money', { jo: 'write', ann: 'write' });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('one folder', () => {
  it('is all a team has, and nothing asks for another', async () => {
    const jo = await computer('jo', false);
    await jo.customer('Pat'); await jo.bill('b1', 'RENT');
    expect(await jo.run()).toMatchObject({ error: null });
    expect(new Set(shared.asked.map((a) => a.split(' ')[1]))).toEqual(new Set(['co']));
    expect((await jo.saved()).map(([k]) => k)).toEqual(['team:google:drive:co']);
    expect(body('co')).toMatch(/RENT/);
  });
});

describe('two folders', () => {
  it('each have an engine, a position and a computer number of their own', async () => {
    const jo = await computer('jo');
    await jo.customer('Pat'); await jo.bill('b1', 'RENT'); await jo.run();
    const all = await jo.saved(), [co, money] = all.map(([, v]) => v);
    expect(all.map(([k]) => k)).toEqual(['team:google:drive:co', 'team:google:drive:money']);
    expect(co.engine.deviceId).not.toBe(money.engine.deviceId);
    expect([JSON.stringify(co).includes('RENT'), JSON.stringify(money).includes('Pat')]).toEqual([false, false]);
    expect([body('co').includes('RENT'), body('money').includes('Pat'), body('money').includes('RENT')]).toEqual([false, false, true]);
  });

  it('gives someone without Money the customers and sales, and not a word from the books', async () => {
    const jo = await computer('jo'), ann = await computer('ann'), sam = await computer('sam', false);
    await jo.run(); await jo.share(); await jo.customer('Pat'); await jo.sale('i1'); await jo.pay('i1'); await jo.bill('b1', 'SECRET');
    for (let i = 0; i < 3; i++) for (const c of [jo, ann, sam]) expect((await c.run()).error).toBeNull();
    expect([await sam.people(), await sam.owed(), await sam.db.journalEntries.count(), await sam.db.invoices.count()]).toEqual([['Pat'], [], 0, 1]);
    expect(JSON.stringify(await sam.saved())).not.toMatch(/SECRET|journalEntry|ledgerSharing/);
    expect(await ann.owed()).toEqual(['b1']);
    ann.enter(); expect(await ann.db.journalEntries.count()).toBeGreaterThan(0);
  });

  it('settles a clash in whichever folder it’s in', async () => {
    const jo = await computer('jo'), ann = await computer('ann');
    await jo.customer('Pat'); await jo.bill('b1', 'first'); await jo.run(); await ann.run();
    await jo.bill('b1', 'mine'); await ann.bill('b1', 'hers');
    await jo.run(); const [clash] = (await ann.run()).conflicts;
    expect(clash.entityType).toBe('transaction');
    await ann.team.resolveConflict(clash.id, [clash, ...clash.conflicts].find((v) => (v.data as any).description === 'mine')!.version);
    expect(ann.team.teamSyncStatus()).toMatchObject({ error: null, conflicts: [] });
    expect((await jo.run()).conflicts).toEqual([]);
    for (const c of [jo, ann]) { c.enter(); expect(((await c.bills.get('b1')) as any).description).toBe('mine'); }
  });

  it('keeps what an interrupted download got from both', async () => {
    const jo = await computer('jo');
    for (const [space, type] of [['co', 'contact'], ['money', 'transaction']]) {
      const e = new SyncEngine(new MemoryLogStore(shared.cloud, 'ann'), newSyncState(`dev-${space}`, 'ann'));
      for (let i = 0; i < 150; i++) { e.put(space, type, `${space}-${i}`, type === 'contact' ? { name: `C${i}`, email: `c${i}@x.test` } : { category: 'Rent', description: `${i}` }); await e.push(); }
    }
    let n = 0;
    stop((k, s) => { if (k === 'readBatch' && s === 'money' && ++n > 120) throw new TypeError('Failed to fetch'); return undefined; });
    await jo.run();
    const kept = async () => { const all = await jo.db.syncState.where('key').startsWith('got|').toArray(); return ['co', 'money'].map((s) => all.filter((r) => r.key.includes(`|${s}|`)).length); };
    expect((await kept()).map((x) => x >= 100)).toEqual([true, true]);
    stop(null); shared.asked = [];
    expect((await jo.run()).error).toBeNull();
    expect(shared.asked.filter((a) => a.startsWith('readBatch')).length).toBeLessThan(150);
    expect([(await jo.people()).length, (await jo.owed()).length, await kept()]).toEqual([150, 150, [0, 0]]);
  });
});

describe('Money can’t be opened', () => {
  it('everything else carries on, it’s named, and what’s changed goes when it’s back', async () => {
    const jo = await computer('jo'), ann = await computer('ann');
    await jo.run(); await ann.run();
    shared.cloud.share('money', 'jo', null);
    await jo.customer('Pat'); await jo.bill('b1');
    const s = await jo.run();
    expect(s.error).toMatch(/“Money”/); expect(s.error).not.toMatch(/“Company”/);
    await ann.run();
    expect([await ann.people(), await ann.owed()]).toEqual([['Pat'], []]);
    shared.cloud.share('money', 'jo', 'write');
    expect((await jo.run()).error).toBeNull(); await ann.run();
    expect(await ann.owed()).toEqual(['b1']);
  });

  it('the first time, nothing’s noted as sent, and it’s all sent once it can be', async () => {
    const jo = await computer('jo'), ann = await computer('ann');
    shared.cloud.share('money', 'jo', null);
    await jo.customer('Pat'); await jo.bill('b1'); await jo.run(); await jo.run();
    expect((await jo.saved())[1][1].engine.outbox.money ?? []).toEqual([]);
    shared.cloud.share('money', 'jo', 'write'); await jo.run(); await ann.run();
    expect([await ann.people(), await ann.owed()]).toEqual([['Pat'], ['b1']]);
  });

  it('a server that has lost only Money still shares the rest', async () => {
    const jo = await computer('jo', true, 'webdav'), ann = await computer('ann', true, 'webdav');
    await jo.run(); await ann.run();
    stop((k, s) => (s === 'money' ? fail('retryable', 'gone') : undefined));
    await jo.customer('Pat'); await jo.bill('b1');
    expect((await jo.run()).error).toMatch(/Money/);
    stop(null); await ann.run();
    expect([await ann.people(), await ann.owed()]).toEqual([['Pat'], []]);
    await jo.run(); await ann.run();
    expect(await ann.owed()).toEqual(['b1']);
  });

  it('isn’t asked once the storage has said to slow down, and it’s said once', async () => {
    const jo = await computer('jo'); await jo.run();
    stop((k, s) => (k === 'listBatches' && s === 'co' ? fail('quota', 'Too many (429)', { retryAfterMs: 1000 }) : undefined)); shared.asked = [];
    const s = await jo.run();
    expect(shared.asked.filter((a) => a.endsWith(' money'))).toEqual([]);
    expect(s.error!.match(/slow down/g)).toHaveLength(1);
  });
});

describe('the books, when the rest hasn’t arrived', () => {
  it('a payment isn’t taken out because its invoice is still on its way', async () => {
    const jo = await computer('jo'), ann = await computer('ann');
    await jo.run(); await jo.share(); await jo.sale('i1'); await jo.run(); await ann.run(); await ann.run();
    await jo.pay('i1'); await jo.run();
    stop((k, s) => (k === 'readBatch' && s === 'co' ? fail('provider_outage', 'down') : undefined));
    for (let i = 0; i < 3; i++) await ann.run();
    ann.enter(); const there = await ann.db.journalEntries.toArray();
    expect(there.filter((e) => e.source?.startsWith('pay:')).length).toBeGreaterThan(0);
    expect(there.filter((e) => e.undoes)).toEqual([]);
    stop(null); await ann.run(); await jo.run(); await ann.run();
    for (const c of [jo, ann]) { c.enter(); expect((await c.db.journalEntries.toArray()).filter((e) => e.undoes)).toEqual([]); }
  });
});

describe('a kind of record from a newer Biscuit', () => {
  it('doesn’t stop anything here, even if two people changed it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const jo = await computer('jo', false);
    const newer = (id: string) => new SyncEngine(new MemoryLogStore(shared.cloud, 'ann'), newSyncState(id, 'ann')), a = newer('n1'), b = newer('n2');
    a.put('co', 'somethingNew', 'x', { v: 1, updatedAt: '1' }); b.put('co', 'somethingNew', 'x', { v: 1, updatedAt: '2' }); await a.push(); await b.push();
    await jo.customer('Pat'); await jo.run(); await jo.customer('Sue');
    expect(await jo.run()).toMatchObject({ error: null });
    // One of this computer's files goes missing, so it has to look through everything it holds.
    const files = shared.cloud.spaces.get('co').files, mine = [...files].find(([, f]: any) => f.body.includes('Pat'))!; files.delete(mine[0]);
    const real = Date.now, late = vi.spyOn(Date, 'now');
    for (const minutes of [0, 5, 10]) { late.mockImplementation(() => real() + minutes * 60_000); expect((await jo.run()).error).toBeNull(); }
    expect(body('co')).toMatch(/Pat/);
    expect(warn).not.toHaveBeenCalled();
  });
});
