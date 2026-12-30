// Someone whose team keeps its books where they can't open them (inMoney.ts):
// "In Money. Ask Jo" in place of every figure, and nothing they do writes to the books.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { answer, EXAMPLES_WITHOUT_BOOKS, understand } from '../packages/storage/src/ask';
import { TILES } from '../packages/storage/src/dashboards';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { folderOf } from '../packages/storage/src/sync/folders';

const shared = vi.hoisted(() => ({ cloud: null as any, user: '' }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return new MemoryLogStore(shared.cloud, shared.user) as any; } } }));

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
const WITH = { money: { spaceId: 'money', spaceName: 'Money' } }, WITHOUT = { inMoney: { ask: 'Jo' } };
async function computer(user: string, extra: object) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = user; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user, ...extra }));
  const { db } = await import('../packages/storage/src/db');
  const m = {
    db, team: await import('../packages/storage/src/sync/teamSync'), inv: await import('../packages/storage/src/invoiceStore'), invoicing: await import('../packages/storage/src/invoicing'),
    credit: await import('../packages/storage/src/creditNotes'), wait: await import('../packages/storage/src/booksWaiting'), till: await import('../packages/storage/src/tillStore'),
    claims: await import('../packages/storage/src/expenseStore'), backup: await import('../packages/storage/src/driveBackup'), stock: await import('../packages/storage/src/stockStore'),
    tickets: await import('../packages/storage/src/ticketStore'), group: await import('../packages/storage/src/groupFile'), ledger: await import('../packages/storage/src/ledger'), money: await import('../packages/storage/src/inMoney'),
  };
  await db.open();
  return {
    ...m, enter,
    run: async () => { enter(); await m.team.runTeamSyncNow(); const s = m.team.teamSyncStatus(); expect(s.error).toBeNull(); expect(s.conflicts).toEqual([]); return s; },
    sale: async (id: string, net = 100) => { enter(); await db.invoices.put({ ...m.invoicing.newDraft({ customerName: 'June', customerEmail: 'j@j.test', lines: [{ description: 'Work', quantity: 1, unitPrice: net, vatCode: 'standard' }] }), id, contactId: 1 } as any); await m.inv.issueInvoice((await db.invoices.get(id))!, { today: '2026-12-01' }); },
    pay: async (id: string, amount: number) => { enter(); await m.inv.payInvoice(id, { date: '2026-12-05', amount, amountGBP: amount, method: 'Bank transfer', reference: '' } as any); },
    held: async () => { enter(); return Promise.all(m.money.MONEY_TABLES.map((t) => db.table(t).count())); },
  };
}
const words = (space: string) => [...shared.cloud.spaces.get(space).files.values()].map((f: any) => f.body).join('');

beforeEach(() => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { jo: 'write', sam: 'write' }); shared.cloud.createSpace('money', 'Money', { jo: 'write' });
});

describe('what someone without the books does', () => {
  it('works as usual, writes nothing to the books, and Jo can put it all in', async () => {
    const jo = await computer('jo', WITH), sam = await computer('sam', WITHOUT);
    await jo.run(); jo.enter(); await jo.team.shareLedgerWithTeam(true, 'Standard Accrual', 'jo'); await sam.run();
    await sam.sale('i1'); await sam.pay('i1', 120);
    await sam.sale('i2', 50); await sam.inv.voidInvoice('i2');
    await sam.db.contacts.put({ id: 1, name: 'June', company: 'June', email: 'j@j.test', stage: 'Sales' } as any);
    await sam.sale('i3', 200); await sam.pay('i3', 240);
    sam.enter(); const { note } = await sam.credit.raiseCreditNote({ contact: (await sam.db.contacts.get(1))!, parts: [sam.credit.creditPart(30, 'standard')], reason: 'Late', by: 'Sam' });
    expect(note.refundDue).toBe(36);
    await sam.db.expenseClaims.put({ id: 'c1', number: 'EXP-1', employeeName: 'Al', status: 'submitted', createdAt: '2026-12-01', updatedAt: '2026-12-01', lines: [{ id: 'l1', kind: 'receipt', type: 'travel', date: '2026-12-01', description: 'Train', gross: 24, vat: 0 }] } as any);
    await sam.claims.approveClaim('c1', 'Sam');
    expect(await sam.held()).toEqual([0, 0, 0, 0, 0]);
    expect((await sam.db.invoices.get('i1'))!.status).toBe('paid');

    for (let i = 0; i < 2; i++) { await sam.run(); await jo.run(); }
    jo.enter(); const later = Date.now() + 3_600_000, found = (await jo.wait.booksWaiting(later))!.waiting;
    expect(found.map((w) => w.kind).sort()).toEqual(['claim', 'credit', 'payment', 'payment', 'refund', 'sale', 'sale']);
    await jo.wait.putInBooks(found.map((w) => w.key), later);
    const books = jo.ledger.ledgerStatements(await jo.db.journalEntries.toArray());
    expect(books.revenue).toBe(270); // 100 + 200 - 30, and nothing for the void
    for (let i = 0; i < 2; i++) { await jo.run(); await sam.run(); }
    expect(await sam.held()).toEqual([0, 0, 0, 0, 0]);
    expect(words('co')).not.toMatch(/"entityType":"(journalEntry|transaction|bankLine|ledgerSharing)"/);
  });

  it('what’s already on the computer goes nowhere', async () => {
    const sam = await computer('sam', {});
    sam.enter(); await sam.db.table('financialTransactions').put({ id: 'b1', category: 'Rent', description: 'OLDBILL', updatedAt: '2026-12-01' });
    localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: 'sam', ...WITHOUT }));
    await sam.sale('i1'); await sam.run(); await sam.run();
    expect(words('co')).toMatch(/June/); expect(words('co')).not.toMatch(/OLDBILL/);
    const kinds = [...words('co').matchAll(/"entityType":"(\w+)"/g)].map((x) => x[1]);
    expect(kinds.filter((k) => folderOf(k) === 'money')).toEqual([]);
  });

  it('is told who to ask when it can’t be done without the books', async () => {
    const sam = await computer('sam', WITHOUT), ask = /in Money.*Ask Jo\./;
    await expect(sam.stock.approveSupplierInvoice('p1', 'Sam', undefined, 'invoice')).rejects.toThrow(ask);
    await expect(sam.tickets.bookTickets('e1')).rejects.toThrow(ask);
    await expect(sam.group.buildTotals('2026-01-01', '2026-12-31')).rejects.toThrow(ask);
    await expect(sam.team.shareLedgerWithTeam(true, 'Standard Accrual', 'Sam')).rejects.toThrow(/Money.*Ask Jo/);
    await expect(sam.team.shareBankRule({ on: true, owners: {}, name: 'Sam' })).rejects.toThrow(/Money.*Ask Jo/);
    // Anything that isn't expected to try is stopped, rather than leaving half a ledger.
    for (const t of sam.money.MONEY_TABLES) { await expect(sam.db.table(t).add({ id: `x-${t}` })).rejects.toThrow(ask); await expect(sam.db.table(t).bulkPut([{ id: `y-${t}` }])).rejects.toThrow(); }
    expect(await sam.held()).toEqual([0, 0, 0, 0, 0]);
  });

  it('isn’t told that things are missing from books it hasn’t got, even with sync paused', async () => {
    const sam = await computer('sam', { ...WITHOUT, enabled: false });
    await sam.sale('i1'); sam.enter();
    expect(await sam.wait.booksWaiting(Date.now() + 3_600_000)).toBeNull();
    await expect(sam.wait.putInBooks(['x'])).rejects.toThrow(/all of the books/);
  });

  it('restoring a backup from before leaves the books out', async () => {
    const jo = await computer('jo', {});
    await jo.sale('i1'); await jo.pay('i1', 120);
    await jo.db.projectCosts.add({ id: 'p1', name: 'Kitchen', parts: {}, other: [], createdAt: 'x', updatedAt: 'x' });
    jo.enter(); const snap = await jo.backup.buildSnapshot();
    expect((snap.tables.journalEntries as any[]).length).toBeGreaterThan(0);
    expect(snap.tables.projectCosts).toHaveLength(1);
    const sam = await computer('sam', WITHOUT);
    await sam.backup.restoreSnapshot(snap);
    expect([await sam.db.invoices.count(), ...(await sam.held())]).toEqual([1, 0, 0, 0, 0, 0]);
  });
});

describe('who it’s for', () => {
  const at = async (settings: unknown) => { vi.stubGlobal('localStorage', { getItem: () => (settings === undefined ? null : typeof settings === 'string' ? settings : JSON.stringify(settings)) }); return (await import('../packages/storage/src/inMoney')).inMoney(); };
  it('nobody, unless the settings say so', async () => {
    for (const s of [undefined, 'not json', {}, { spaceId: 'co' }, { spaceId: 'co', ...WITH, ...WITHOUT }, { inMoney: { ask: 'Jo' } }]) expect(await at(s)).toBeNull();
  });
  it('still holds while sync is paused, and always names someone', async () => {
    expect(await at({ spaceId: 'co', enabled: false, ...WITHOUT })).toEqual({ ask: 'Jo' });
    expect(await at({ spaceId: 'co', inMoney: { ask: '  ' } })).toEqual({ ask: 'someone who can open it' });
  });
});

describe('figures', () => {
  const today = '2026-12-28', r = { today, startMonth: 4, invoices: [], ledger: [], bills: [], flow: null, booksWith: 'Jo' } as any;
  it('questions about the books say who to ask, and the rest are answered', () => {
    for (const q of ['What did I spend last month?', 'Am I making a profit?', 'What bills do I need to pay?', 'Will I run out of money?', 'What’s in the bank?', 'What do I owe HMRC?', 'How much VAT this quarter?', 'What were my sales last month?', 'What was my biggest cost?']) {
      const a = answer(understand(q, r)!, r);
      expect([q, a.text]).toEqual([q, 'That’s in Money. Ask Jo.']);
      expect(a.rows).toEqual([]);
    }
    expect(answer(understand('Who owes me the most?', r)!, r).text).toMatch(/Nobody owes you/);
    for (const q of EXAMPLES_WITHOUT_BOOKS) expect([q, answer(understand(q, r)!, r).text]).not.toEqual([q, 'That’s in Money. Ask Jo.']);
    expect(answer(understand('What’s in the bank?', { ...r, booksWith: undefined })!, { ...r, booksWith: undefined }).text).not.toMatch(/Money/);
  });
  it('tiles from the books say so, and never show £0', () => {
    const src = readFileSync('packages/storage/src/dashboards.ts', 'utf8');
    for (const id of ['profit', 'bank', 'profit-months']) expect(TILES.find((t) => t.id === id)!.show(r, today)).toEqual({ kind: 'figure', text: 'In Money', note: 'This comes from the books. Ask Jo.' });
    // A new tile that reads the ledger has to do the same.
    const tiles = src.split(/\n {2}\{ id: '/).slice(1).filter((t) => /r\.ledger/.test(t.split('\n];')[0]));
    expect(tiles.map((t) => [t.split("'")[0], /show: fromBooks\(/.test(t)])).toEqual([['profit', true], ['bank', true], ['profit-months', true]]);
  });
});

describe('every screen that reads the books', () => {
  const TABLES = /journalEntries|bankLines|financialTransactions|giftAidClaims|projectCosts/;
  it('knows what to do without them', () => {
    const screens = readdirSync('components').filter((f) => /\.tsx?$/.test(f)).filter((f) => TABLES.test(readFileSync(join('components', f), 'utf8')));
    expect(screens.length).toBeGreaterThan(15);
    expect(screens.filter((f) => !/from '\.\/InMoney'|from '[^']+\/inMoney'/.test(readFileSync(join('components', f), 'utf8'))), 'Say “In Money. Ask Jo” here (components/InMoney.tsx), rather than show £0').toEqual([]);
  });
});
