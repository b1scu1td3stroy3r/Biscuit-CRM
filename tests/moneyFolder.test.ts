// Moving a team's books into a folder of their own, with whole computers sharing
// one made-up storage: Jo runs it, Fin does the accounts, Sam sells.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { folderOf, FOLDER_OF } from '../packages/storage/src/sync/folders';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { sayReady } from '../packages/storage/src/sync/lockedDetails';
import { sayMove } from '../packages/storage/src/sync/moneyFolder';

vi.setConfig({ testTimeout: 60_000 });
const shared = vi.hoisted(() => ({ cloud: null as any, user: '', stop: null as null | ((call: string, space: string) => void) }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() {
  return new Proxy(new MemoryLogStore(shared.cloud, shared.user), { get: (s: any, k: string) => (typeof s[k] !== 'function' ? s[k] : async (...a: any[]) => { shared.stop?.(k, a[0]); return s[k](...a); }) }) as any;
} } }));

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
async function computer(user: string, role = 'Sales') {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = user; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const { db } = await import('../packages/storage/src/db'), team = await import('../packages/storage/src/sync/teamSync'), inv = await import('../packages/storage/src/invoiceStore'), invoicing = await import('../packages/storage/src/invoicing'), { inMoney } = await import('../packages/storage/src/inMoney'), { ledgerStatements } = await import('../packages/storage/src/ledger');
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: `${user}@firm.test`, accountId: user, name: user, role }));
  await db.open();
  const bills = db.table('financialTransactions');
  const c = {
    user, db, team, enter, bills, localStorage,
    settings: () => JSON.parse(localStorage.getItem('biscuit_team_sync')!),
    run: async () => { enter(); await team.runTeamSyncNow(); return team.teamSyncStatus(); },
    ok: async () => { const s = await c.run(); expect([user, s.error]).toEqual([user, null]); return s; },
    share: async () => { enter(); await team.shareLedgerWithTeam(true, 'Standard Accrual', user); },
    backedUp: () => { for (const k of ['google']) localStorage.setItem(BACKUP, JSON.stringify({ provider: k, id: 'b', name: 'b', verifiedAt: new Date().toISOString() })); },
    customer: async (name: string) => { enter(); await db.contacts.add({ name, email: `${name}@x.test`, stage: 'Lead', createdAt: '', updatedAt: '' } as any); },
    bill: async (id: string, description: string, more: object = {}) => { enter(); await bills.put({ ...(await bills.get(id)), id, category: 'Rent', type: 'outgoing', description, amount: 10, updatedAt: new Date().toISOString(), ...more }); },
    dropBill: async (id: string) => { enter(); await bills.delete(id); },
    sale: async (id: string) => { enter(); await db.invoices.put({ ...invoicing.newDraft({ customerName: 'June', customerEmail: 'j@j.test', lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatCode: 'standard' }] }), id }); await inv.issueInvoice((await db.invoices.get(id))!, { today: '2026-12-01' }); },
    billsHere: async () => { enter(); return (await bills.toArray()).map((b: any) => `${b.id}:${b.description}`).sort(); },
    sales: async () => { enter(); return ledgerStatements(await db.journalEntries.toArray()).revenue; },
    asks: () => { enter(); return inMoney()?.ask ?? null; },
    move: async (doing?: string[]) => { enter(); c.backedUp(); if (!c.settings().money) await team.makeMoneyFolder('Books'); await team.moveBooks('Jo', (d) => doing?.push(d)); },
    join: async () => { enter(); const at = [...shared.cloud.spaces].find(([, x]: any) => x.name === 'Books')!; shared.cloud.share(at[0], user, 'write'); await team.useMoneyFolder({ id: at[0], name: 'Books', access: 'write' }); },
  };
  return c;
}
type Computer = Awaited<ReturnType<typeof computer>>;
const BACKUP = 'biscuit_last_verified_backup';
const books = () => [...shared.cloud.spaces].find(([, x]: any) => x.name === 'Books')?.[0] as string;
/** Everything the storage holds for a folder: files and summaries. */
const held = (space: string) => [...shared.cloud.spaces.get(space).files.values(), ...(shared.cloud.summaries.get(space)?.values() ?? [])].map((f: any) => f.body).join('\n');
const everyone = async (...cs: Computer[]) => { for (let i = 0; i < 3; i++) for (const c of cs) await c.ok(); };
/** A newcomer reading the whole folder with nothing to go on. */
const newcomer = async (space: string, who = 'jo') => { const e = new SyncEngine(new MemoryLogStore(shared.cloud, who), newSyncState('new-one')); const r = await e.pull(space); expect(r.errors).toEqual({}); expect(r.rejectedBatches).toEqual([]); return e; };
const live = (e: SyncEngine, kind: string) => e.list(kind).map((r) => (r.data as any).description ?? r.id).sort();

let jo: Computer, fin: Computer, sam: Computer;
beforeEach(async () => {
  shared.cloud = new MemoryCloud(); shared.stop = null;
  shared.cloud.createSpace('co', 'Company', { jo: 'write', fin: 'write', sam: 'write', vic: 'read', new: 'write' });
  jo = await computer('jo', 'MD'); fin = await computer('fin', 'Finance'); sam = await computer('sam');
  await jo.ok(); await jo.share(); await jo.customer('Pat'); await jo.bill('b1', 'SECRETrent'); await fin.ok(); await fin.bill('b2', 'SECRETpower'); await jo.sale('i1'); await sam.ok(); await sam.sale('i2');
  await everyone(jo, fin, sam);
});

describe('moving the books', () => {
  it('leaves customers and sales with everyone, and the books only with people who can open Money', async () => {
    expect(await sam.billsHere()).toHaveLength(2); // as it is today
    const doing: string[] = [];
    await jo.move(doing);
    expect(doing).toEqual(['Getting everyone’s latest changes', 'Telling the team it’s starting', 'Copying the books', 'Reading them back', 'Taking them out of the folder everyone can open', 'Cleaning this computer’s old files']);
    expect([await jo.billsHere(), await jo.sales(), jo.asks()]).toEqual([['b1:SECRETrent', 'b2:SECRETpower'], 200, null]);
    await everyone(fin, sam, jo);
    for (const c of [fin, sam]) { expect([c.asks(), await c.billsHere(), await c.db.journalEntries.count(), await c.db.invoices.count(), await c.db.contacts.count()]).toEqual(['Jo', [], 0, 2, 1]); }
    // Not a word in any file, and nobody new gets one.
    expect(held('co')).not.toMatch(/SECRET|"debitAccount"/);
    const e = await newcomer('co');
    expect(e.list().filter((r) => FOLDER_OF.get(r.entityType) === 'money')).toEqual([]);
    expect([e.list('contact').length, e.list('invoice').length]).toEqual([1, 2]);
    expect(jo.team.teamSyncStatus().move).toMatchObject({ state: 'moved', left: [] });

    await fin.join();
    expect([await fin.billsHere(), await fin.sales(), fin.asks()]).toEqual([['b1:SECRETrent', 'b2:SECRETpower'], 200, null]);
    // And it's all still the same books afterwards.
    await fin.bill('b1', 'SECRETrent2'); await jo.dropBill('b2'); await everyone(fin, jo, sam);
    for (const c of [jo, fin]) expect([await c.billsHere(), await c.sales()]).toEqual([['b1:SECRETrent2'], 200]);
    expect(held('co')).not.toMatch(/SECRET/);
    expect((await jo.db.journalEntries.toArray()).some((x) => x.undoes)).toBe(false);
  });

  it('won’t start until it’s safe to', async () => {
    jo.enter();
    expect(await jo.team.beforeMoving()).toEqual([expect.stringMatching(/Back up first/)]);
    jo.backedUp(); expect(await jo.team.beforeMoving()).toEqual([]);
    // Somebody still on the version before this one.
    const old = new SyncEngine(new MemoryLogStore(shared.cloud, 'new'), newSyncState('old-laptop')); old.put('co', 'contact', 'x', { name: 'X' }); old.put('co', 'deviceCan', 'can-old-laptop', { locks: 2 }); await old.push();
    await jo.ok(); jo.enter();
    expect(await jo.team.beforeMoving()).toEqual([expect.stringMatching(/open Biscuit again.*new/)]);
    await jo.team.makeMoneyFolder('Books');
    await expect(jo.team.moveBooks('Jo')).rejects.toThrow(/open Biscuit again/);
    expect(live(await newcomer('co'), 'transaction')).toHaveLength(2); // nothing's changed
    expect(await sam.billsHere()).toHaveLength(2);
  });
  it('needs the accounts shared, and the person who set the bank rule', async () => {
    await fin.run(); fin.enter(); await fin.team.shareBankRule({ on: true, owners: {}, name: 'Fin' });
    await jo.ok(); jo.enter(); jo.backedUp();
    expect(await jo.team.beforeMoving()).toEqual([expect.stringMatching(/Fin set the rule/)]);
    await jo.team.shareLedgerWithTeam(false, 'Standard Accrual', 'Jo');
    expect((await jo.team.beforeMoving())[0]).toMatch(/Share the accounts first/);
  });
});

describe('somebody who was away', () => {
  it('has what they did carried across, and a real disagreement is asked about', async () => {
    await sam.bill('b3', 'SECRETaway'); await sam.sale('i3'); await fin.bill('b1', 'SECRETfins');
    await jo.move(); await jo.bill('b1', 'SECRETjos'); await jo.ok();
    await sam.ok(); await fin.ok();
    expect([sam.asks(), await sam.billsHere(), fin.asks()]).toEqual(['Jo', [], 'Jo']);
    expect(held('co')).toMatch(/SECRETaway/); // on its way
    await jo.ok(); await jo.ok();
    expect(await jo.billsHere()).toContain('b3:SECRETaway'); expect(await jo.sales()).toBe(300);
    const [clash] = jo.team.teamSyncStatus().conflicts;
    expect([clash, ...clash.conflicts].map((v) => (v.data as any).description).sort()).toEqual(['SECRETfins', 'SECRETjos']);
    jo.enter(); await jo.team.resolveConflict(clash.id, [clash, ...clash.conflicts].find((v) => (v.data as any).description === 'SECRETfins')!.version);
    await everyone(sam, fin, jo);
    expect(held('co')).not.toMatch(/SECRET/);
    expect(await jo.billsHere()).toContain('b1:SECRETfins');
  });
  it('doesn’t bring back what was deleted while they were gone', async () => {
    await jo.dropBill('b2'); await jo.ok();
    await jo.move(); await jo.ok();
    await fin.ok(); await fin.join(); await everyone(fin, jo);
    for (const c of [jo, fin]) expect(await c.billsHere()).toEqual(['b1:SECRETrent']);
  });
  it('doesn’t bring it back even if the file that said so had to be put back', async () => {
    await jo.dropBill('b2'); await jo.ok(); await jo.move();
    const files = shared.cloud.spaces.get('co').files; // the deletion's file is lost, before Fin has read it
    for (const [k, v] of [...files]) if (/"op":"delete"/.test(v.body) && !/"moved"/.test(v.body)) files.delete(k);
    let late = 0; const real = Date.now, spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + late);
    for (let i = 0; i < 4; i++) { await jo.ok(); late += 5 * 60_000; }
    await fin.ok(); await fin.join(); await everyone(fin, jo); spy.mockRestore();
    for (const c of [jo, fin]) expect(await c.billsHere()).toEqual(['b1:SECRETrent']);
  });
  it('stays with everyone until Money has really got it', async () => {
    await sam.bill('b3', 'SECRETaway'); await jo.move(); await sam.ok();
    shared.cloud.share(books(), 'jo', 'read'); await jo.run(); await jo.run();
    expect(live(await newcomer('co'), 'transaction')).toEqual(['SECRETaway']);
    shared.cloud.share(books(), 'jo', 'write');
    const real = MemoryLogStore.prototype.appendBatch, no = vi.spyOn(MemoryLogStore.prototype, 'appendBatch').mockImplementation(function (this: any, s: string, b: any) { return s === books() ? Promise.resolve({ ok: false, error: { kind: 'provider_outage', message: 'down' } } as any) : real.call(this, s, b); });
    await jo.run(); await jo.run();
    expect(live(await newcomer('co'), 'transaction')).toEqual(['SECRETaway']);
    no.mockRestore(); await everyone(jo, sam);
    expect([await jo.billsHere(), live(await newcomer('co'), 'transaction')]).toEqual([expect.arrayContaining(['b3:SECRETaway']), []]);
  });
  it('someone new joins with books of their own, which stay theirs', async () => {
    await jo.move();
    const nat = await computer('new'); await nat.bill('n1', 'SECRETnats'); await nat.customer('Lee');
    await nat.ok(); await everyone(nat, jo, sam);
    expect(nat.asks()).toBe('Jo'); expect(held('co') + held(books())).not.toMatch(/SECRETnats/);
    expect(await nat.billsHere()).toEqual(['n1:SECRETnats']); // still there, only not shown
    expect(await sam.db.contacts.count()).toBe(2);
  });
  it('someone who can only view stops seeing them too', async () => {
    const vic = await computer('vic'); await vic.run(); expect(await vic.billsHere()).toHaveLength(2);
    await jo.move(); await vic.run(); await vic.run();
    expect([vic.asks(), await vic.billsHere()]).toEqual(['Jo', []]);
  });
});

describe('stopping part way', () => {
  it('at any point, nothing’s lost, and pressing it again finishes the job', async () => {
    let calls = 0; const count: string[] = [];
    // How many times it touches the storage to write, from start to finish.
    const WRITES = /^(appendBatch|dropBatch|createSpace)$/;
    shared.stop = (k) => { if (WRITES.test(k)) { calls++; count.push(k); } };
    await jo.move(); shared.stop = null;
    expect(calls).toBeGreaterThan(6);
    for (let at = 1; at <= calls; at++) {
      shared.cloud = new MemoryCloud();
      shared.cloud.createSpace('co', 'Company', { jo: 'write', fin: 'write', sam: 'write' });
      const a = await computer('jo', 'MD'), b = await computer('sam');
      await a.ok(); await a.share(); await a.bill('b1', 'SECRETrent'); await a.sale('i1'); await b.ok(); await b.bill('b2', 'SECRETpower'); await everyone(a, b);
      let n = 0;
      shared.stop = (k) => { if (WRITES.test(k) && ++n >= at) throw new TypeError('Failed to fetch'); };
      await a.move().catch(() => {});
      shared.stop = null;
      // Whatever a colleague sees meanwhile, everything's in one folder or both.
      await b.ok();
      const all = [...live(await newcomer('co'), 'transaction'), ...(books() ? live(await newcomer(books()), 'transaction') : [])];
      expect([at, new Set(all)]).toEqual([at, new Set(['SECRETrent', 'SECRETpower'])]);
      await a.move().catch(async (e) => { throw new Error(`stopped at ${at}, then: ${e.message}`); });
      let late = 0; const real = Date.now, spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + late);
      for (let i = 0; i < 4; i++) { await b.ok(); await a.ok(); late += 5 * 60_000; }
      spy.mockRestore();
      expect([at, await a.billsHere(), await a.sales(), await b.billsHere(), b.asks()]).toEqual([at, ['b1:SECRETrent', 'b2:SECRETpower'], 100, [], 'Jo']);
      expect([at, /SECRET/.test(held('co'))]).toEqual([at, false]);
      expect([at, live(await newcomer(books()), 'transaction')]).toEqual([at, ['SECRETpower', 'SECRETrent']]);
    }
  }, 300_000);

  it('takes nothing out if Money doesn’t have it all', async () => {
    jo.enter(); jo.backedUp(); await jo.team.makeMoneyFolder('Books');
    // The storage loses a file between writing and reading back.
    let copied = false;
    shared.stop = (k, s) => { if (s === books() && k === 'appendBatch') copied = true; if (copied && k === 'getSpace' && s === books()) { const f = shared.cloud.spaces.get(s).files; for (const [key, v] of [...f]) if (/SECRETrent/.test(v.body)) f.delete(key); } };
    await expect(jo.team.moveBooks('Jo')).rejects.toThrow(/nothing’s been taken out of “Company”/);
    shared.stop = null;
    expect(live(await newcomer('co'), 'transaction')).toEqual(['SECRETpower', 'SECRETrent']);
  });
  it('while it’s going on, nobody else sends or takes anything about money', async () => {
    jo.enter(); jo.backedUp(); await jo.team.makeMoneyFolder('Books');
    shared.stop = (k, s) => { if (s === books() && k === 'appendBatch') throw new TypeError('Failed to fetch'); };
    await jo.team.moveBooks('Jo').catch(() => {}); shared.stop = null;
    await sam.ok(); // he hears it's started
    await sam.bill('b9', 'SECRETlate'); await sam.customer('Zed'); await sam.ok();
    expect(held('co')).not.toMatch(/SECRETlate/); expect(await sam.billsHere()).toHaveLength(3);
    await jo.move(); await everyone(sam, jo);
    expect(await jo.billsHere()).toContain('b9:SECRETlate'); expect(await jo.db.contacts.count()).toBe(2);
  });
});

describe('Money itself', () => {
  it('is only ever opened because someone chose it, and only if it’s the books', async () => {
    await jo.move(); await fin.ok();
    expect(held('co')).not.toContain(books()); // Everyone never says where it is
    expect(fin.settings().money).toBeUndefined();
    shared.cloud.createSpace('trap', 'Books 2', { fin: 'write', sam: 'write' }); fin.enter();
    await expect(fin.team.useMoneyFolder({ id: 'trap', name: 'Books 2', access: 'write' })).rejects.toThrow(/doesn’t have a team’s books/);
    await expect(fin.team.useMoneyFolder({ id: 'co', name: 'Company', access: 'write' })).rejects.toThrow(/folder everyone uses/);
    await expect(fin.team.useMoneyFolder({ id: books(), name: 'Books', access: 'write' })).rejects.toThrow(/no longer open|unshared/);
    shared.cloud.share(books(), 'fin', 'write');
    expect(await fin.team.lookAtMoney({ id: books(), name: 'Books', access: 'write' })).toEqual({ madeBy: 'jo' });
  });
  it('choosing the space again sends nothing about money, whoever does it', async () => {
    await jo.move(); await everyone(sam, fin, jo); await fin.join();
    for (const c of [fin, jo, sam]) {
      c.enter(); c.team.saveTeamSyncSettings(null);
      await c.bill(`mine-${c.user}`, 'SECRETalone');
      c.team.saveTeamSyncSettings({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: c.user });
      await c.ok(); await c.ok();
      expect([c.user, c.asks(), /SECRET/.test(held('co'))]).toEqual([c.user, 'Jo', false]);
    }
    await jo.join(); await fin.join(); await everyone(jo, fin);
    expect(await jo.billsHere()).toEqual(await fin.billsHere()); expect(await jo.sales()).toBe(200);
  });
  it('keeps wages where they were, and asks for bank details to be confirmed again', async () => {
    const old = new SyncEngine(new MemoryLogStore(shared.cloud, 'fin'), newSyncState('fins-other')); old.put('co', 'transaction', 'w1', { id: 'w1', category: 'Payroll', description: 'SECRETwages' }); old.put('co', 'bankVote', 'v1', { supplier: 'acme', sortCode: '010203', accountNumber: '12345678', act: 'entered', name: 'Fin', at: '2026-12-01' }); old.put('co', 'deviceCan', 'can-fins-other', { locks: 2, folders: 1 }); await old.push();
    await jo.ok(); await jo.move(); await everyone(sam, fin, jo);
    expect(held(books())).not.toMatch(/SECRETwages|bankVote/);
    old.put('co', 'transaction', 'w2', { id: 'w2', category: 'Payroll', description: 'SECRETwages2' }); await old.push(); await jo.ok(); await jo.ok();
    expect(held(books())).not.toMatch(/SECRETwages/); expect((await newcomer('co')).list('transaction')).toEqual([]);
    expect(jo.team.teamSyncStatus().move!.left).toEqual([{ who: 'fin', mine: false }]); // that computer's never been opened since
  });
});

/** Somebody with Sam's access, writing straight to the shared folder. */
async function asSam(what: (e: SyncEngine) => void) {
  const e = new SyncEngine(new MemoryLogStore(shared.cloud, 'sam'), newSyncState(`forger-${Math.random().toString(36).slice(2)}`));
  await e.pull('co'); sayReady(e, 'co'); what(e); expect((await e.push()).errors).toEqual({});
}
const note = (state: 'moving' | 'moved') => (e: SyncEngine) => sayMove(e, 'co', { state, ask: 'Sam', at: new Date().toISOString() });

describe('a note that isn’t true', () => {
  const same = async () => { for (const c of [jo, fin]) expect([c.user, await c.billsHere(), await c.sales(), c.asks()]).toEqual([c.user, ['b1:SECRETrent', 'b2:SECRETpower'], 200, null]); };

  it('that the books have moved takes nobody’s away, says who wrote it, and work goes on', async () => {
    await asSam(note('moved')); await everyone(jo, fin, sam); await same();
    for (const c of [jo, fin, sam]) expect([c.team.teamSyncStatus().move, c.team.teamSyncStatus().moveDoubt]).toEqual([null, { by: 'sam', joined: false }]);
    await jo.bill('b4', 'SECRETnew'); await jo.sale('i4'); await everyone(jo, fin, sam);
    expect([await fin.billsHere(), await fin.sales()]).toEqual([['b1:SECRETrent', 'b2:SECRETpower', 'b4:SECRETnew'], 300]);
    // Something this computer changed at that moment doesn't make it look true.
    await asSam(note('moved')); await fin.bill('b1', 'SECRETrent'); await fin.ok(); expect(fin.asks()).toBeNull();
  });
  it('isn’t believed because the accounts were unshared, or most of the books deleted', async () => {
    await asSam((e) => { e.takeOut('ledger-sharing'); note('moved')(e); }); await everyone(jo, fin);
    for (const c of [jo, fin]) expect([c.asks(), (await c.billsHere()).length, await c.sales()]).toEqual([null, 2, 200]);
    await asSam((e) => { for (const r of e.list().filter((x) => FOLDER_OF.get(x.entityType) === 'money' && (x.data as any).description !== 'SECRETrent')) e.takeOut(r.id); }); await jo.ok();
    expect([jo.asks(), await jo.billsHere()]).toEqual([null, ['b1:SECRETrent']]);
  });
  it('can be cleared, and doesn’t stop a real move', async () => {
    await asSam(note('moved')); await jo.ok(); jo.enter(); await jo.team.clearMove();
    expect(jo.team.teamSyncStatus().moveDoubt).toBeNull(); await everyone(fin, sam); await same();
    expect(fin.team.teamSyncStatus().moveDoubt).toBeNull();
    await asSam(note('moved')); await everyone(jo, fin, sam);
    await jo.move(); await everyone(fin, sam, jo);
    for (const c of [fin, sam]) expect([c.asks(), await c.billsHere()]).toEqual(['Jo', []]);
    expect(await jo.billsHere()).toHaveLength(2); expect(held('co')).not.toMatch(/SECRET/);
    jo.enter(); await expect(jo.team.clearMove()).rejects.toThrow(/really have moved/); sam.enter(); await expect(sam.team.clearMove()).rejects.toThrow(/really have moved/);
  });
  it('that they’ve started moving can be called off', async () => {
    await asSam(note('moving')); await jo.ok(); await jo.bill('b9', 'SECRETheld'); await everyone(jo, fin);
    expect([jo.team.teamSyncStatus().move, held('co').includes('SECRETheld')]).toEqual([expect.objectContaining({ state: 'moving', by: 'sam' }), false]);
    jo.enter(); await jo.team.clearMove(); await everyone(jo, fin);
    expect([await fin.billsHere(), fin.asks()]).toEqual([['b1:SECRETrent', 'b2:SECRETpower', 'b9:SECRETheld'], null]);
  });
  it('makes a newcomer wait, with their own books kept to themselves', async () => {
    await asSam(note('moved')); const nat = await computer('new'); await nat.bill('n1', 'SECRETnats');
    for (let i = 0; i < 3; i++) await nat.ok();
    expect([nat.asks(), await nat.billsHere(), held('co').includes('SECRETnats'), nat.team.teamSyncStatus().moveDoubt]).toEqual([null, ['n1:SECRETnats'], false, { by: 'sam', joined: true }]);
    await jo.ok(); jo.enter(); await jo.team.clearMove(); await nat.ok(); await nat.ok();
    expect(await nat.billsHere()).toEqual(['b1:SECRETrent', 'b2:SECRETpower', 'n1:SECRETnats']);
  });
  it('a newcomer who joins half way through a real move keeps theirs too', async () => {
    jo.enter(); jo.backedUp(); await jo.team.makeMoneyFolder('Books');
    shared.stop = (k, s) => { if (s === books() && k === 'appendBatch') throw new TypeError('Failed to fetch'); };
    await jo.team.moveBooks('Jo').catch(() => {}); shared.stop = null;
    const nat = await computer('new'); await nat.bill('n1', 'SECRETnats'); await nat.ok(); await nat.ok();
    await jo.move(); await everyone(nat, jo, nat);
    expect([nat.asks(), await nat.billsHere(), (held('co') + held(books())).includes('SECRETnats')]).toEqual(['Jo', ['n1:SECRETnats'], false]);
  });
  it('a computer that did put its books away can have them back', async () => {
    // As the version before this one left them.
    await jo.move(); await everyone(sam, fin, jo); fin.enter();
    await expect(fin.team.bringBooksBack()).rejects.toThrow(/aren’t in the folder/); expect(fin.team.teamSyncStatus().putAway).toBe(false);
  });
  it('and they’re all there', async () => {
    await asSam(note('moved')); await fin.ok(); fin.enter();
    const key = 'team:google:drive:co', row: any = await fin.db.table('syncState').get(key);
    await fin.db.table('syncState').put({ ...row, value: { ...row.value, split: true } });
    fin.localStorage.setItem('biscuit_team_sync', JSON.stringify({ ...fin.settings(), inMoney: { ask: 'Sam' } }));
    for (const t of ['financialTransactions', 'journalEntries', 'bankLines']) for (const r of await fin.db.table(t).toArray()) { delete row.value.meta.known[r.syncId]; await fin.db.table(t).delete(r.id); }
    await fin.db.table('syncState').put({ ...row, value: { ...row.value, split: true } });
    await fin.ok(); expect([fin.asks(), await fin.billsHere(), fin.team.teamSyncStatus().putAway]).toEqual(['Sam', [], true]);
    fin.enter(); await fin.team.bringBooksBack(); await everyone(jo, fin, sam); await same();
  });
  it('called off part way, a real move can be carried on', async () => {
    jo.enter(); jo.backedUp(); await jo.team.makeMoneyFolder('Books');
    let n = 0; shared.stop = (k, s) => { if (s === books() && k === 'appendBatch' && ++n === 2) throw new TypeError('Failed to fetch'); };
    await jo.team.moveBooks('Jo').catch(() => {}); shared.stop = null;
    await fin.ok(); fin.enter(); await fin.team.clearMove(); await jo.ok(); expect(jo.team.teamSyncStatus().move).toBeNull();
    expect(await fin.billsHere()).toHaveLength(2);
    await jo.move(); await everyone(fin, sam, jo);
    expect([await jo.billsHere(), fin.asks(), await fin.billsHere(), /SECRET/.test(held('co'))]).toEqual([['b1:SECRETrent', 'b2:SECRETpower'], 'Jo', [], false]);
  });
  it('called off while it’s running, it says so and takes nothing out', async () => {
    jo.enter(); jo.backedUp(); await jo.team.makeMoneyFolder('Books');
    let off: Promise<void> | undefined;
    await expect(jo.team.moveBooks('Jo', (d) => { if (d === 'Copying the books') off = asSam((e) => e.takeOut('money-folder')); })).rejects.toThrow(/called the move off/);
    await off; expect(live(await newcomer('co'), 'transaction')).toEqual(['SECRETpower', 'SECRETrent']);
    await jo.move(); await everyone(fin, jo); expect([fin.asks(), await jo.billsHere()]).toEqual(['Jo', ['b1:SECRETrent', 'b2:SECRETpower']]);
  });
  it('something that hadn’t gone when it really happened doesn’t cast doubt on it', async () => {
    shared.stop = (k) => { if (k === 'appendBatch') throw new TypeError('Failed to fetch'); };
    await fin.bill('b3', 'SECRETstuck'); await fin.run(); shared.stop = null;
    await jo.move(); await fin.ok();
    expect([fin.asks(), fin.team.teamSyncStatus().moveDoubt, await fin.billsHere()]).toEqual(['Jo', null, []]);
    await everyone(jo, fin); expect([await jo.billsHere(), held('co').includes('SECRET')]).toEqual([['b1:SECRETrent', 'b2:SECRETpower', 'b3:SECRETstuck'], false]);
  });
  it('after a real move, rubbing the note out doesn’t bring anyone’s books into the open', async () => {
    await jo.move(); await everyone(fin, sam, jo);
    for (const change of [(e: SyncEngine) => e.takeOut('money-folder'), note('moving')]) {
      await asSam(change); await everyone(jo, sam, fin);
      expect([jo.team.teamSyncStatus().move, sam.asks()]).toEqual([expect.objectContaining({ state: 'moved', ask: 'Jo', by: 'jo' }), 'Jo']);
    }
    const nat = await computer('new'); await nat.bill('n1', 'SECRETnats'); await nat.ok(); await nat.ok();
    expect([nat.asks(), held('co').includes('SECRET')]).toEqual(['Jo', false]);
  });
});

describe('random work', () => {
  const seeds = Number(process.env.MONEY_SEEDS || 6), from = Number(process.env.MONEY_FROM || 1);
  it.each(Array.from({ length: seeds }, (_, i) => i + from))('run %i: the same books for everyone in Money, and not a word for anyone else', async (seed) => {
    let x = seed * 7919; const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
    const all = [jo, fin, sam]; let made = 0, moved = false;
    for (let step = 0; step < 40; step++) {
      const c = all[rnd(3)], op = rnd(8);
      if (seed % 2 && rnd(6) === 0 && !moved) { await asSam(note('moved')); for (const d of all) expect([seed, step, d.asks()]).toEqual([seed, step, null]); }
      if (step === 12 + rnd(6) || (step === 20 && !moved)) { if (!moved) { for (const d of all) await d.run(); if (!(await jo.run()).conflicts.length) { await jo.move(); moved = true; } } }
      else if (c.asks()) { if (op === 0 && c === fin) await fin.join(); else if (op < 3) await c.sale(`s${seed}-${++made}`); else await c.run(); }
      else if (op < 2) await c.bill(`r${++made}`, `SECRET${made}`);
      else if (op === 2) { const b = (await c.billsHere())[0]; if (b) await c.bill(b.split(':')[0], `SECRETchanged${++made}`); }
      else if (op === 3) { const b = (await c.billsHere())[0]; if (b) await c.dropBill(b.split(':')[0]); }
      else if (op === 4) await c.sale(`s${seed}-${++made}`);
      else await c.run();
    }
    if (!moved) { for (const d of all) await d.run(); for (let i = 0; i < 9; i++) { const k = (await jo.run()).conflicts[0]; if (!k) break; jo.enter(); await jo.team.resolveConflict(k.id, k.version); } await jo.move(); }
    for (const c of all) await c.run();
    if (fin.asks()) await fin.join();
    for (let i = 0; i < 12; i++) { for (const c of all) await c.run(); const k = jo.team.teamSyncStatus().conflicts[0]; if (!k) break; jo.enter(); await jo.team.resolveConflict(k.id, k.version); }
    await everyone(...all);
    expect(await fin.billsHere()).toEqual(await jo.billsHere());
    expect(await fin.db.journalEntries.count()).toBe(await jo.db.journalEntries.count());
    expect([await sam.billsHere(), await sam.db.journalEntries.count(), sam.asks()]).toEqual([[], 0, 'Jo']);
    expect(held('co')).not.toMatch(/SECRET|"debitAccount"/);
    const e = await newcomer(books()); expect(e.list('transaction')).toHaveLength((await jo.billsHere()).length);
    const n = await newcomer('co'); jo.enter(); expect(n.list('invoice')).toHaveLength(await jo.db.invoices.count());
    expect([...held('co').matchAll(/"entityType":"(\w+)","id":"[^"]+","op":"put"/g)].map((m) => m[1]).filter((k) => folderOf(k) === 'money')).toEqual([]);
  });
});
