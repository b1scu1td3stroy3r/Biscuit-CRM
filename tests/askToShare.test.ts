// The switch that shares the accounts is a shared record, so anyone who can write to
// the folder can set it. Nobody's books go anywhere until a person there says yes.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { sayReady } from '../packages/storage/src/sync/lockedDetails';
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
const held = (space: string) => [...shared.cloud.spaces.get(space).files.values(), ...(shared.cloud.summaries.get(space)?.values() ?? [])].map((f: any) => f.body).join('\n');
const books = () => /"entityType":"(journalEntry|bankLine)"/.test(held('co'));
const everyone = async (...cs: Computer[]) => { for (let i = 0; i < 3; i++) for (const c of cs) await c.ok(); };
/** Sam, writing straight to the folder, and saying he's Jo. */
const forge = async (on = true) => {
  const e = new SyncEngine(new MemoryLogStore(shared.cloud, 'sam'), newSyncState(`forger-${Math.random().toString(36).slice(2)}`));
  await e.pull('co'); sayReady(e, 'co'); e.put('co', 'ledgerSharing', 'ledger-sharing', { on, scheme: 'Standard Accrual', by: 'Jo', at: new Date().toISOString() }); expect((await e.push()).errors).toEqual({});
};
const line = async (c: Computer, id: string) => { c.enter(); await c.db.table('bankLines').add({ date: '2026-12-06', description: `SECRET${id}`, amount: 5, type: 'DEBIT', reconciled: false, fingerprint: id, createdAt: new Date().toISOString() }); };
const ask = (c: Computer) => c.team.teamSyncStatus().ledgerAsk;
const yes = async (c: Computer) => { c.enter(); await c.team.agreeToShareLedger(); };

let jo: Computer, fin: Computer, sam: Computer;
beforeEach(async () => {
  shared.cloud = new MemoryCloud(); shared.stop = null;
  shared.cloud.createSpace('co', 'Company', { jo: 'write', fin: 'write', sam: 'write', new: 'write' });
  jo = await computer('jo', 'MD'); fin = await computer('fin', 'Finance'); sam = await computer('sam');
  await everyone(jo, fin, sam); // a team that doesn't share its accounts
  await jo.sale('i1'); await line(jo, 'jos'); await fin.sale('i2'); await everyone(jo, fin, sam);
  expect(books()).toBe(false);
});

describe('a switch somebody set', () => {
  it('takes nothing from a director or Finance, brings nothing in, and says who the storage says it was', async () => {
    await forge(); await everyone(sam, jo, fin, sam);
    expect(books()).toBe(false);
    expect([ask(jo), ask(fin)]).toEqual([{ name: 'Jo', by: 'sam', entries: 2, lines: 1 }, { name: 'Jo', by: 'sam', entries: 2, lines: 0 }]);
    expect([jo.team.teamSyncStatus().ledger, await jo.sales(), await fin.sales()]).toEqual([null, 100, 100]);
    // Nor what they do next, nor once the tab's been closed and opened.
    await jo.sale('i3'); await line(jo, 'more'); await everyone(jo, fin, sam); expect(books()).toBe(false);
    expect(await sam.db.invoices.count()).toBe(3); // the rest of the team's work goes on
  });
  it('or somebody without either job, if there’s a bank statement on their computer', async () => {
    await line(sam, 'sams'); await forge(); await sam.ok();
    expect([books(), ask(sam)?.lines]).toEqual([false, 1]);
  });
  it('is asked about even if the connection goes part way', async () => {
    await forge(); let n = 0; shared.stop = (k) => { if (k === 'appendBatch' && n++ < 2) throw new TypeError('Failed to fetch'); };
    await jo.sale('i3'); for (let i = 0; i < 3; i++) await jo.run(); shared.stop = null; await jo.ok(); await jo.ok();
    expect([books(), !!ask(jo)]).toEqual([false, true]);
  });
});

describe('answering', () => {
  it('yes sends them, from that computer only, and lasts', async () => {
    jo.enter(); await jo.share(); await everyone(fin, sam, jo);
    expect([ask(jo), await jo.sales(), !!ask(fin)]).toEqual([null, 100, true]); // whoever switches it on has said yes
    await yes(fin); await everyone(jo, fin, sam);
    for (const c of [jo, fin, sam]) expect([c.user, ask(c), await c.sales()]).toEqual([c.user, null, 200]);
    await fin.sale('i3'); await everyone(fin, jo); expect([await jo.sales(), ask(fin)]).toEqual([300, null]);
  });
  it('no switches it off for everyone', async () => {
    await forge(); await everyone(jo, fin, sam); jo.enter(); await jo.team.shareLedgerWithTeam(false, 'Standard Accrual', 'Jo'); await everyone(fin, jo, sam);
    expect([ask(jo), ask(fin), books()]).toEqual([null, null, false]);
    fin.enter(); await expect(fin.team.agreeToShareLedger()).rejects.toThrow(/switched off since/);
  });
  it('is asked again if it’s switched off and on', async () => {
    await jo.share(); await fin.ok(); await yes(fin); await everyone(jo, fin);
    jo.enter(); await jo.team.shareLedgerWithTeam(false, 'Standard Accrual', 'Jo'); await everyone(fin, jo);
    await jo.bill('b1', 'x'); await line(jo, 'after'); await jo.sale('i9'); await everyone(jo, fin); expect(held('co')).not.toContain('SECRETafter');
    await forge(); await everyone(jo, fin);
    expect([!!ask(jo), !!ask(fin), held('co').includes('SECRETafter')]).toEqual([true, true, false]);
  });
  it('isn’t needed from a team that was sharing before there was a question', async () => {
    await jo.share(); await fin.ok(); await yes(fin); await everyone(jo, fin);
    for (const c of [jo, fin]) { c.enter(); const row: any = await c.db.table('syncState').get('team:google:drive:co'); delete row.value.agreed; await c.db.table('syncState').put(row); }
    await fin.sale('i5'); await everyone(jo, fin); expect([ask(jo), ask(fin), await jo.sales()]).toEqual([null, null, 300]);
  });
  it('isn’t needed from somebody new with no books, and is from somebody new who has some', async () => {
    await jo.share();
    const a = await computer('new', 'Finance'); await everyone(a, jo); expect([ask(a), await a.sales()]).toEqual([null, 100]);
    const b = await computer('new', 'MD'); await b.sale('mine'); await line(b, 'mine'); await everyone(b, jo);
    expect([!!ask(b), await jo.sales(), held('co').includes('SECRETmine'), await b.sales()]).toEqual([true, 100, false, 100]);
    const d = await computer('new', 'Finance'); await d.sale('only'); await everyone(d, jo); expect([!!ask(d), await jo.sales()]).toEqual([true, 100]);
  });
  it('comes before moving the books to a folder of their own', async () => {
    await forge(); await jo.ok(); jo.enter(); jo.backedUp();
    expect(await jo.team.beforeMoving()).toEqual([expect.stringMatching(/Answer that first/)]);
    await yes(jo); jo.backedUp(); expect(await jo.team.beforeMoving()).toEqual([]);
  });
});
