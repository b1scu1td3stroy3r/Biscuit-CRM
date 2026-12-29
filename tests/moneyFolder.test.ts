// Moving a team's books into a folder of their own, with whole computers sharing
// one made-up storage: Jo runs it, Fin does the accounts, Sam sells.
import { sayReady } from '../packages/storage/src/sync/lockedDetails';
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { folderOf, FOLDER_OF } from '../packages/storage/src/sync/folders';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

vi.setConfig({ testTimeout: 60_000 });
const shared = vi.hoisted(() => ({ cloud: null as any, user: '', stop: null as null | ((call: string, space: string) => unknown) }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() {
  return new Proxy(new MemoryLogStore(shared.cloud, shared.user), { get: (s: any, k: string) => (typeof s[k] !== 'function' ? s[k] : async (...a: any[]) => { const no = shared.stop?.(k, a[0]); if (no) return no; return s[k](...a); }) }) as any;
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
    expect([fin.asks(), (await fin.billsHere()).length, fin.settings().inMoney.kept]).toEqual(['Jo', 2, true]); // hidden, until whoever does the accounts says so
    fin.enter(); await fin.team.dropKept(); await fin.ok();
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
    expect(await jo.team.beforeMoving()).toEqual([expect.stringMatching(/open Biscuit CRM again.*new/)]);
    await jo.team.makeMoneyFolder('Books');
    await expect(jo.team.moveBooks('Jo')).rejects.toThrow(/open Biscuit CRM again/);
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
    expect([sam.asks(), (await sam.billsHere()).length]).toEqual([null, 3]); // nothing's dropped while there's any of it here
    expect(held('co')).toMatch(/SECRETaway/); // on its way
    await jo.ok(); await jo.ok(); await everyone(sam, fin, sam, fin);
    expect([sam.asks(), await sam.billsHere(), fin.asks()]).toEqual(['Jo', [], 'Jo']);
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

describe('a note that isn’t true', () => {
  const NOTE = { ask: 'Sam', at: '2026-12-28T12:00:00Z' };
  const forge = async (state: string, empty = false) => { const e = await newcomer('co', 'sam'); if (empty) for (const r of e.list()) if (MONEY_KINDS.has(r.entityType)) e.takeOut(r.id); e.put('co', 'moneyFolder', 'money-folder', { ...NOTE, state }); sayReady(e, 'co'); await e.push(); };
  const MONEY_KINDS = new Set(['transaction', 'journalEntry', 'bankLine', 'giftAidClaim', 'ledgerSharing', 'bankRule', 'bankVote']);
  const rounds = async (n = 3) => { for (let i = 0; i < n; i++) await everyone(jo, fin, sam); };
  const all = async (c: Computer) => [c.asks(), await c.billsHere(), await c.sales(), c.team.teamSyncStatus().error];

  it('costs nobody their books, and a director can put it right', async () => {
    const was = await Promise.all([await all(jo), await all(fin), await all(sam)]);
    await forge('moved'); await rounds();
    expect([await all(jo), await all(fin), await all(sam)]).toEqual(was);
    expect(jo.team.teamSyncStatus().move).toMatchObject({ doubt: true, by: 'sam' });
    await jo.bill('b9', 'SECRETmeanwhile'); await jo.dropBill('b1'); await rounds();
    expect(held('co')).not.toContain('SECRETmeanwhile'); // it could be true, so nothing more is sent
    fin.enter(); await expect(fin.team.stopMove()).rejects.toThrow('Only a director');
    jo.enter(); await jo.team.stopMove(); await rounds();
    for (const c of [jo, fin, sam]) { const h = await c.billsHere(); expect([h.length, h.some((b) => b.includes('SECRETmeanwhile')), h.some((b) => b.startsWith('b1:')), await c.sales(), c.asks()]).toEqual([2, true, false, was[0][2], null]); }
    await fin.bill('b8', 'SECRETafter'); await rounds(); expect(await jo.billsHere()).toHaveLength(3);
  });
  it('even from somebody who emptied the folder as well', async () => {
    const was = [await jo.billsHere(), await jo.sales()];
    await forge('moved', true); await rounds();
    for (const c of [jo, fin]) { expect([c.asks(), await c.billsHere(), await c.sales()]).toEqual(['Sam', ...was]); expect(c.settings().inMoney.kept).toBe(true); } // hidden, and all there
    expect(await sam.billsHere()).toEqual([]);
    jo.enter(); await jo.team.stopMove(); await rounds();
    for (const c of [jo, fin, sam]) expect([c.asks(), await c.billsHere(), await c.sales()]).toEqual([null, ...was]);
    await fin.bill('b8', 'SECRETafter'); await rounds(); expect(await sam.billsHere()).toHaveLength(3);
    await jo.move(); await rounds(); await fin.join(); await rounds(); // and it can still be done properly
    expect([jo.asks(), fin.asks(), await sam.billsHere(), (await fin.billsHere()).length]).toEqual([null, null, [], 3]);
    expect(held('co')).not.toMatch(/SECRET/);
  });
  it('what’s sold while a true one settles reaches the books too', async () => {
    await sam.bill('b3', 'SECRETaway'); await jo.move(); await sam.run(); expect(sam.team.teamSyncStatus().move?.doubt).toBe(true);
    await sam.sale('i9'); await rounds(6);
    expect([await jo.sales(), sam.asks(), await sam.db.journalEntries.count()]).toEqual([300, 'Jo', 0]); expect(held('co')).not.toMatch(/SECRET|"debitAccount"/);
  });
  it('is forgotten properly: files are cleaned again, and what was deleted since doesn’t come back', async () => {
    await forge('moved', true); await rounds(4); jo.enter(); await jo.team.stopMove(); await rounds();
    const clean = () => newcomer('co').then((e) => e.list('deviceCan').filter((r) => (r.data as any).clean && r.id !== 'can-new-one').length);
    expect(await clean()).toBe(0);
    await jo.move(); await rounds(4); expect(fin.settings().inMoney.kept).toBe(true); await jo.dropBill('b2'); await jo.ok();
    await fin.join(); await rounds(); for (const c of [jo, fin]) expect(await c.billsHere()).toEqual(['b1:SECRETrent']);
    expect(fin.settings().inMoney).toBeUndefined(); expect(await clean()).toBe(3);
  });
  it('that says it’s started can be stopped', async () => {
    await forge('moving'); await rounds(); await jo.bill('b9', 'SECRETnine'); await rounds();
    expect(await fin.billsHere()).toHaveLength(2); jo.enter(); await jo.team.stopMove(); await rounds();
    for (const c of [jo, fin, sam]) expect(await c.billsHere()).toHaveLength(3);
  });
  it('that says it’s off, once they’ve really moved, brings nothing back', async () => {
    await jo.move(); await rounds(); await fin.join(); await rounds();
    const e = await newcomer('co', 'sam'); e.remove('co', 'moneyFolder', 'money-folder'); await e.push();
    await fin.bill('b9', 'SECRETnine'); await rounds(4);
    expect(held('co')).not.toMatch(/SECRET/); expect([sam.asks(), await sam.billsHere(), (await jo.billsHere()).length]).toEqual([expect.any(String), [], 3]);
    jo.enter(); await expect(jo.team.stopMove()).rejects.toThrow('can’t be stopped');
  });
  it('a real move that stopped can be called off by any director, with what was done meanwhile', async () => {
    shared.stop = (k, s) => { if (s === books() && k === 'getSpace' && jo.settings()?.money) throw new TypeError('Failed to fetch'); };
    await jo.move().catch(() => {}); shared.stop = null; await rounds();
    expect(jo.team.teamSyncStatus().move?.state).toBe('moving');
    await jo.bill('b2', 'SECRETedited'); await jo.bill('b9', 'SECRETnine'); await jo.run();
    const boss = await computer('boss', 'MD'); shared.cloud.share('co', 'boss', 'write'); await boss.run(); await boss.run();
    boss.enter(); await boss.team.stopMove(); await everyone(boss, jo, fin, sam, boss, jo, fin, sam, boss);
    for (const c of [boss, jo, fin, sam]) { const h = await c.billsHere(); expect([c.user, h.length, h.some((b) => b.includes('SECRETedited')), c.asks()]).toEqual([c.user, 3, true, null]); }
    await jo.move(); await rounds(); expect([(await jo.billsHere()).length, await sam.billsHere(), /SECRET/.test(held('co'))]).toEqual([3, [], false]);
  });
  it('the books’ own folder can’t be used as the one for everyone', async () => {
    await jo.move(); const id = books(); shared.cloud.share(id, 'fin', 'write'); fin.enter();
    fin.localStorage.setItem('biscuit_team_sync', JSON.stringify({ ...fin.settings(), spaceId: id, spaceName: 'Books', inMoney: undefined }));
    const before = held(id); expect((await fin.run()).error).toMatch(/only has a team’s books in it/); expect(held(id)).toBe(before);
    const e = await newcomer('co', 'sam'); e.put('co', 'booksOnly', 'books-only', { on: true }); await e.push(); // and it can't be used to keep people out
    const c = await computer('late', 'Sales'); shared.cloud.share('co', 'late', 'write'); await c.ok();
  });
});

describe('somebody who joins the team at a bad moment', () => {
  const leaks = () => /SECRETnats/.test(held('co') + (books() ? held(books()) : ''));
  const nats = async () => { const nat = await computer('new'); await nat.bill('n1', 'SECRETnats'); await nat.sale('n-i1'); await nat.customer('Lee'); return nat; };
  /** Jo's move stops once everyone's been told. */
  const halfWay = async () => {
    jo.enter(); jo.backedUp(); await jo.team.makeMoneyFolder('Books');
    shared.stop = (k, s) => { if (s === books() && k === 'appendBatch') throw new TypeError('Failed to fetch'); };
    await jo.team.moveBooks('Jo').catch(() => {}); shared.stop = null;
  };

  it('while the books are moving, keeps their own to themselves for good', async () => {
    await halfWay(); const nat = await nats();
    for (let i = 0; i < 3; i++) await nat.ok();
    expect([leaks(), nat.asks()]).toEqual([false, null]);
    await jo.move(); await everyone(nat, jo, sam, nat);
    expect([leaks(), nat.asks(), await nat.billsHere()]).toEqual([false, 'Jo', ['n1:SECRETnats']]);
    expect(await sam.db.contacts.count()).toBe(2); // the rest of what they brought is shared, as ever
    await everyone(nat, jo); expect([leaks(), await jo.billsHere()]).toEqual([false, ['b1:SECRETrent', 'b2:SECRETpower']]);
  });
  it('and is cut off at any point, the same', async () => {
    await jo.move();
    for (let at = 1; at <= 4; at++) {
      const nat = await nats(); let n = 0;
      shared.stop = (k, s) => { if (s === 'co' && k === 'appendBatch' && ++n <= at) throw new TypeError('Failed to fetch'); };
      for (let i = 0; i <= at; i++) await nat.run();
      shared.stop = null; await nat.ok(); await nat.ok();
      expect([at, leaks(), nat.asks(), await nat.billsHere()]).toEqual([at, false, 'Jo', ['n1:SECRETnats']]);
    }
  });
  it('and the move’s called off, joins like anyone else', async () => {
    await halfWay(); const nat = await nats(); await nat.ok();
    jo.enter(); await jo.team.stopMove(); await everyone(jo, nat, jo, nat);
    expect([nat.asks(), await nat.billsHere(), await jo.billsHere()]).toEqual([null, ['b1:SECRETrent', 'b2:SECRETpower', 'n1:SECRETnats'], ['b1:SECRETrent', 'b2:SECRETpower', 'n1:SECRETnats']]);
  });
});

describe('joining Money', () => {
  it('shows no figures until all the books are here, even if it’s cut off part way', async () => {
    await jo.move(); await everyone(sam, fin, jo);
    const seen: unknown[] = [], look = async () => { const m = (await import('../packages/storage/src/inMoney')); return m.inMoney(); };
    fin.enter();
    shared.stop = (k, s) => { if (s === books() && fin.settings()?.money) throw new TypeError('Failed to fetch'); };
    await fin.join().catch(() => {}); expect(await look()).toMatchObject({ arriving: true });
    shared.stop = null;
    fin.enter(); fin.bills.hook('creating', () => { seen.push(JSON.parse(localStorage.getItem('biscuit_team_sync')!).arriving); });
    await fin.run();
    expect(seen.length).toBeGreaterThan(0); expect(seen.every(Boolean)).toBe(true); // hidden for as long as they were landing
    expect([await look(), await fin.billsHere(), await fin.sales()]).toEqual([null, await jo.billsHere(), await jo.sales()]);
    await fin.bill('b9', 'SECRETafter'); await everyone(fin, jo); expect(await jo.billsHere()).toHaveLength(3);
  });
});

describe('joining Money, cut off', () => {
  it.each(['drops', 'answers with an error'])('wherever the storage %s, it never says the books are here when they aren’t', async (how) => {
    await jo.move(); await everyone(sam, fin, jo); await fin.join(); await fin.bill('b7', 'SECRETseven'); await everyone(fin, jo, fin);
    const all = (await jo.billsHere()).length; let cut = 0;
    for (let at = 1; at < 40; at++) {
      const c = await computer(`new${at}`, 'Finance'); shared.cloud.share('co', `new${at}`, 'write'); await c.run(); await c.run();
      let n = 0, stopped = false;
      shared.stop = (_, s) => { if (s === books() && c.settings()?.money && ++n >= at) { stopped = true; if (how === 'drops') throw new TypeError('Failed to fetch'); return { ok: false, error: { kind: 'retryable', message: 'Busy (503)' } }; } };
      await c.join().catch(() => {}); shared.stop = null; c.enter();
      if (c.asks() === null) expect((await c.billsHere()).length).toBe(all);
      if (!stopped) { expect(c.asks()).toBeNull(); break; }
      cut++; await c.run(); await c.run();
      expect([c.asks(), (await c.billsHere()).length]).toEqual([null, all]);
    }
    expect(cut).toBeGreaterThan(2);
  });
  it('someone who can only look sees them too', async () => {
    await jo.move(); await everyone(sam, fin, jo);
    const real = shared.cloud.share.bind(shared.cloud); shared.cloud.share = (s: string, w: string, a: any) => real(s, w, s === books() ? 'read' : a);
    await fin.join(); await fin.run(); expect([fin.asks(), (await fin.billsHere()).length]).toEqual([null, 2]);
  });
});

describe('taken out of Money', () => {
  const HOUR = 3_600_000;
  let late = 0, clock: any;
  beforeEach(async () => { late = 0; const real = Date.now; clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + late); const D = Date; vi.stubGlobal('Date', class extends D { constructor(...a: any[]) { super(...((a.length ? a : [D.now()]) as [])); } }); await jo.move(); await everyone(sam, fin, jo); await fin.join(); await everyone(jo, fin); });
  afterEach(() => { clock.mockRestore(); vi.stubGlobal('Date', Object.getPrototypeOf(Date)); });
  const out = (who = 'fin') => shared.cloud.share(books(), who, null);
  const later = async (hours: number, ...cs: Computer[]) => { late += hours * HOUR; for (let i = 0; i < 2; i++) for (const c of cs) await c.run(); };
  const states = async (c: Computer) => { c.enter(); return (await c.db.syncState.toArray()).filter((r) => r.key.includes(books())).length; };

  it('hides the books at once, removes them the next day, and gives them back if they’re let in again', async () => {
    out(); const s = await fin.run();
    await expect(fin.bills.add({ id: 'sneaky' })).rejects.toThrow(/in Money.*Ask Jo/);
    expect([fin.asks(), s.error, s.stopped, (await fin.billsHere()).length]).toEqual(['Jo', null, null, 2]);
    await fin.customer('Kim'); await fin.sale('f1'); await later(2, fin, jo);
    expect([(await jo.db.contacts.count()), (await fin.billsHere()).length, await fin.db.journalEntries.count() > 0]).toEqual([2, 2, true]); // the rest carries on
    await later(26, jo, fin);
    expect([await fin.billsHere(), await fin.db.journalEntries.count(), await states(fin), fin.asks(), fin.settings().money]).toEqual([[], 0, 0, 'Jo', undefined]);
    expect(await fin.db.invoices.count()).toBe(3);
    await fin.join(); await everyone(fin, jo);
    expect([await fin.billsHere(), await fin.sales(), fin.asks()]).toEqual([await jo.billsHere(), await jo.sales(), null]);
    expect(await jo.billsHere()).toHaveLength(2);
  });
  it('the person who made the folder can be taken out too', async () => {
    out('jo'); await jo.run();
    expect(jo.asks()).toBeTruthy(); await expect(jo.bills.add({ id: 'sneaky' })).rejects.toThrow(/in Money/);
    await later(26, fin, jo);
    expect([(await jo.billsHere()).length, (await fin.billsHere()).length]).toEqual([0, 2]);
  });
  it('let back in before then, it’s as if nothing happened', async () => {
    out(); await fin.run(); await fin.run(); expect(fin.asks()).toBe('Jo');
    shared.cloud.share(books(), 'fin', 'write'); await jo.bill('b3', 'SECRETnew'); await jo.run(); await fin.ok();
    expect([fin.asks(), await fin.billsHere(), fin.settings().lost]).toEqual([null, await jo.billsHere(), undefined]);
    await later(48, jo, fin); expect(await fin.billsHere()).toHaveLength(3);
  });
  it('if the folder’s been deleted, nobody’s copy is ever removed', async () => {
    const id = books(); shared.cloud.spaces.get(id).members.clear();
    for (let day = 0; day < 20; day++) await later(24, jo, fin);
    for (const c of [jo, fin]) expect([c.asks(), (await c.billsHere()).length]).toEqual(['Jo', 2]);
  });
  it('a colleague whose clock is fast doesn’t count as having opened it since', async () => {
    const { timeToRemove } = await import('../packages/storage/src/sync/moneyFolder'), day = 24 * HOUR, t = Date.parse('2027-01-10T09:00:00Z'), at = (ms: number) => new Date(t + ms).toISOString();
    const lost = { since: at(0), ask: 'Jo', saw: { jo: at(5 * HOUR) } }, ask = (open: string, now: number, unsent = 0) => timeToRemove(lost, [{ deviceId: 'jo', at: open }, { deviceId: 'me', at: at(day) }], 'me', unsent, t + now);
    expect([ask(at(5 * HOUR), 2 * day), ask(at(25 * HOUR), 2 * day), ask(at(25 * HOUR), day - 1), ask(at(25 * HOUR), 2 * day, 1), ask(at(25 * HOUR), 9 * day, 1), ask(at(-HOUR), 9 * day)]).toEqual([false, true, false, false, true, false]);
    expect(timeToRemove({ ...lost, since: 'rubbish' }, [{ deviceId: 'jo', at: at(day) }], 'me', 0, t + 9 * day)).toBe(false);
  });
  it('no connection, a sign-in that’s run out, or only being able to look isn’t being taken out', async () => {
    shared.stop = (k, s) => { if (s === books()) throw new TypeError('Failed to fetch'); };
    await fin.run(); expect(fin.asks()).toBeNull(); shared.stop = null;
    const real = MemoryLogStore.prototype.getSpace, no = vi.spyOn(MemoryLogStore.prototype, 'getSpace').mockImplementation(function (this: any, s: string) { return s === books() ? Promise.resolve({ ok: false, error: { kind: 'permission_denied', message: 'Opening the space (401)' } } as any) : real.call(this, s); });
    await fin.run(); expect(fin.asks()).toBeNull(); no.mockRestore();
    shared.cloud.share(books(), 'fin', 'read'); await fin.bill('b4', 'SECRETlook'); await fin.run(); await fin.run();
    expect([fin.asks(), (await fin.billsHere()).length]).toEqual([null, 3]);
  });
  it('says what never reached anyone, and keeps it for longer', async () => {
    await fin.bill('b5', 'SECRETunsent', { counterparty: 'Acme', grossAmount: 12.5 }); out(); await fin.run();
    fin.enter(); expect(await fin.team.unsentBooks()).toEqual(['Transaction: Acme, 12.50']);
    await later(50, jo, fin); expect((await fin.billsHere()).length).toBe(3);
    await later(24 * 7, jo, fin); expect(await fin.billsHere()).toEqual([]);
    expect(await jo.billsHere()).toHaveLength(2);
  });
  it('closing Biscuit half way through deletes nothing for anyone', async () => {
    out(); await fin.run(); await later(26, jo);
    fin.enter(); const del = vi.spyOn(fin.bills as any, 'delete').mockImplementationOnce(async function (this: any, k: any) { await fin.db.transaction('rw', fin.bills, async () => { await fin.bills.where('id').equals(k).delete(); }); throw new Error('closed'); });
    await fin.run(); del.mockRestore();
    expect((await fin.billsHere()).length).toBe(1);
    shared.cloud.share(books(), 'fin', 'write'); await fin.run(); await fin.run(); await jo.run();
    expect(await jo.billsHere()).toHaveLength(2); expect(await fin.billsHere()).toEqual(await jo.billsHere());
  });
  it('takes the team’s bank details for suppliers too, and leaves ones that were only here', async () => {
    const KEY = 'biscuit_crm_supplier_bank_details', bank = { sortCode: '010203', accountNumber: '12345678' };
    const has = async (c: Computer) => { c.enter(); return Object.keys(JSON.parse((await c.db.localDocs.get(KEY))?.value || '{}')).sort(); };
    jo.enter(); await jo.db.localDocs.put({ key: KEY, value: JSON.stringify({ acme: bank }), updatedAt: '' } as any); await jo.team.shareBankRule({ on: true, owners: {}, name: 'Jo' }); await jo.team.shareBankVote({ supplier: 'Acme', seen: bank, act: 'entered', name: 'Jo' });
    fin.enter(); await fin.db.localDocs.put({ key: KEY, value: JSON.stringify({ mine: bank }), updatedAt: '' } as any); await fin.ok(); await fin.ok();
    expect(await has(fin)).toEqual(['acme', 'mine']);
    out(); await fin.run(); await later(26, jo, fin);
    expect([await has(fin), await fin.billsHere()]).toEqual([['mine'], []]);
  });
});

describe('random work', () => {
  const seeds = Number(process.env.MONEY_SEEDS || 6), from = Number(process.env.MONEY_FROM || 1);
  it.each(Array.from({ length: seeds }, (_, i) => i + from))('run %i: the same books for everyone in Money, and not a word for anyone else', async (seed) => {
    let x = seed * 7919; const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
    const all = [jo, fin, sam]; let made = 0, moved = false;
    for (let step = 0; step < 40; step++) {
      const c = all[rnd(3)], op = rnd(8);
      if (step === 12 + rnd(6) || (step === 20 && !moved)) { if (!moved) { for (const d of all) await d.run(); if (!(await jo.run()).conflicts.length) { await jo.move(); moved = true; } } }
      else if (c.asks()) { if (op === 0 && c === fin) await fin.join(); else if (op < 3) await c.sale(`s${seed}-${++made}`); else await c.run(); }
      else if (op < 2) await c.bill(`r${++made}`, `SECRET${made}`);
      else if (op === 2) { const b = (await c.billsHere())[0]; if (b) await c.bill(b.split(':')[0], `SECRETchanged${++made}`); }
      else if (op === 3) { const b = (await c.billsHere())[0]; if (b) await c.dropBill(b.split(':')[0]); }
      else if (op === 4) await c.sale(`s${seed}-${++made}`);
      else await c.run();
    }
    if (!moved) { for (const d of all) await d.run(); for (let i = 0; i < 9; i++) { const k = (await jo.run()).conflicts[0]; if (!k) break; jo.enter(); await jo.team.resolveConflict(k.id, k.version); } await jo.move(); }
    let rounds = 0; do { for (const c of all) await c.run(); } while (!(sam.asks() && (fin.asks() || fin.settings().money)) && ++rounds < 8);
    expect(rounds).toBeLessThan(6);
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
