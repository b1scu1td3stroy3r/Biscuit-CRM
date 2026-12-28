// Customer and IT tickets, HR requests staying private, and buyers leaving the leads column.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { moveTicket, customersCalled, openTicket, overdue } from '../packages/storage/src/customerTickets';
import { advanceCustomer, stageAfter } from '../packages/storage/src/customerStage';
import { convertToInvoice, convertToOrder } from '../packages/storage/src/quoteStore';
import { dispatchOrder } from '../packages/storage/src/stockStore';
import { nameFor } from '../components/deviceNames';
import { planFollowUp } from '../packages/storage/src/callFollowUp';
import { buildSnapshot } from '../packages/storage/src/driveBackup';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, buildRefIndex, LocalTable, recordLocalChanges, Row } from '../packages/storage/src/sync/tableBridge';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const store = new Map<string, string>();
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  await Promise.all(db.tables.map((t) => t.clear()));
});
afterEach(() => vi.unstubAllGlobals());

describe('customer tickets', () => {
  it('are kept, and say who did what', async () => {
    const t = await openTicket({ customerName: 'Pat', company: 'Harbour Test Bakery', contactId: 4, type: 'Damaged Item', priority: 'High', description: ' Box crushed ' }, 'Cass');
    expect((await buildSnapshot()).tables.customerTickets).toHaveLength(1);
    await moveTicket(t.id, 'Ongoing', 'Cass');
    await expect(moveTicket(t.id, 'Resolved', 'Cass', '  ')).rejects.toThrow('how it was resolved');
    const done = await moveTicket(t.id, 'Resolved', 'Mo', 'Sent a new box');
    expect(done).toMatchObject({ status: 'Resolved', assignedTo: 'Cass', description: 'Box crushed' });
    expect(done.history.map((h) => `${h.by}: ${h.text}`)).toEqual(['Cass: Opened', 'Cass: Moved to Ongoing', 'Mo: Resolved: Sent a new box']);
    const again = await moveTicket(t.id, 'Ongoing', 'Cass');
    expect(again.resolvedAt).toBeUndefined();
    expect(again.history.at(-1)!.text).toBe('Reopened as Ongoing');
  });
  it('need a customer and a reason, and know when they are late', async () => {
    const base = { type: 'General' as const, priority: 'Normal' as const };
    await expect(openTicket({ ...base, customerName: ' ', description: 'x' }, 'Cass')).rejects.toThrow('who the customer is');
    await expect(openTicket({ ...base, customerName: 'Pat', description: ' ' }, 'Cass')).rejects.toThrow('what the customer needs');
    const t = await openTicket({ ...base, customerName: 'Pat', description: 'x' }, 'Cass');
    const at = Date.parse(t.openedAt);
    expect([overdue(t, 60, at + 59 * 60_000), overdue(t, 60, at + 61 * 60_000), overdue({ ...t, status: 'Resolved' }, 60, at + 1e9)]).toEqual([false, true, false]);
  });
});

class Table implements LocalTable {
  rows = new Map<string, Row>();
  constructor(private next = 0) {}
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(row: Row) { const id = row.id ?? this.next++; this.rows.set(String(id), { ...row, id }); return id; }
  async update(key: unknown, c: Row) { this.rows.set(String(key), { ...this.rows.get(String(key)), ...c }); }
  async remove(key: unknown) { this.rows.delete(String(key)); }
}

describe('sharing', () => {
  it('IT and customer tickets reach other computers, pointing at the right people; HR requests never do', async () => {
    const shared = SYNCED_TABLES.map((s) => s.table);
    expect(shared).toEqual(expect.arrayContaining(['itTickets', 'customerTickets']));
    expect(shared).not.toEqual(expect.arrayContaining(['internalTickets']));
    for (const s of SYNCED_TABLES) expect(ENTITY_LABELS[s.entityType], s.table).toBeTruthy();

    const cloud = new MemoryCloud();
    cloud.createSpace('co', 'Company', { priya: 'write', tom: 'write' });
    const it = SYNCED_TABLES.find((s) => s.table === 'itTickets')!, cs = SYNCED_TABLES.find((s) => s.table === 'customerTickets')!;
    const dev = (user: string, start: number, techId: number, contactId: number) => ({
      engine: new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user)), meta: { known: {} } as BridgeMeta,
      it: new Table(start), cs: new Table(), ix: buildRefIndex({ employee: [{ id: techId, syncId: 'emp-tia' }], contact: [{ id: contactId, syncId: 'con-harbour' }] }),
    });
    const priya = dev('priya', 1, 7, 3), tom = dev('tom', 1, 90, 41);
    const cycle = async (d: typeof priya) => {
      await recordLocalChanges(d.engine, d.it, it, 'co', d.meta, d.ix); await recordLocalChanges(d.engine, d.cs, cs, 'co', d.meta, d.ix);
      await d.engine.sync('co');
      await applyRemoteChanges(d.engine, d.it, it, 'co', d.meta, d.ix); await applyRemoteChanges(d.engine, d.cs, cs, 'co', d.meta, d.ix);
    };
    // Both computers have an IT ticket numbered 1 of their own.
    await priya.it.add({ ticketNumber: 'IT-AAAAAA', title: 'No Wi-Fi', assignedTechId: 7 });
    await tom.it.add({ ticketNumber: 'IT-BBBBBB', title: 'Printer' });
    await priya.cs.add({ id: 't1', ticketNumber: 'TKT-CCCCCC', contactId: 3, status: 'New' });
    await cycle(priya); await cycle(tom); await cycle(priya);
    expect((await priya.it.all()).map((t) => t.title).sort()).toEqual(['No Wi-Fi', 'Printer']);
    expect((await tom.it.all()).find((t) => t.title === 'No Wi-Fi')).toMatchObject({ assignedTechId: 90 });
    expect(await tom.cs.all()).toMatchObject([{ id: 't1', contactId: 41, status: 'New' }]);
  });
});

describe('a customer who buys', () => {
  it('only ever moves forward', () => {
    expect((['Prospect', 'Lead', 'Callback', 'Winback', 'Sales', 'Logistics', 'Customer Service'] as const).map((s) => stageAfter(s, 'bought'))).toEqual(['Sales', 'Sales', 'Sales', 'Sales', null, null, null]);
    expect((['Lead', 'Sales', 'Logistics', 'Customer Service'] as const).map((s) => stageAfter(s, 'dispatched'))).toEqual(['Logistics', 'Logistics', null, null]);
  });
  const quote = (id: string, contactId: number) => ({
    id, number: id, version: 1, status: 'accepted', contactId, customerName: 'Harbour', customerEmail: 'p@h.test', orderType: 'one_off', validUntil: '2099-01-01',
    lines: [{ id: 'l1', description: 'Lids', quantity: 2, unitPrice: 3, vatCode: 'standard' }], createdAt: '2026-12-26', updatedAt: '2026-12-26',
  }) as any;
  it('leaves the leads column when their quote becomes an order, and moves on when it goes out', async () => {
    const id = Number(await db.contacts.add({ name: 'Pat', company: 'Harbour', email: 'p@h.test', stage: 'Lead' } as any));
    await db.quotes.put(quote('q1', id));
    await convertToOrder('q1', 'Sam');
    expect((await db.contacts.get(id))!).toMatchObject({ stage: 'Sales', synced: false });
    const order: any = (await db.table('dispatchOrders').toArray())[0];
    await dispatchOrder(order.id, 'Ola');
    expect((await db.contacts.get(id))!.stage).toBe('Logistics');
  });
  it('or when it goes straight to an invoice; a customer already in retention stays put', async () => {
    const lead = Number(await db.contacts.add({ name: 'Pat', email: 'p@h.test', stage: 'Callback' } as any));
    const regular = Number(await db.contacts.add({ name: 'Reg', email: 'r@h.test', stage: 'Customer Service' } as any));
    await db.quotes.bulkPut([quote('q1', lead), quote('q2', regular)]);
    await convertToInvoice('q1'); await convertToInvoice('q2');
    expect([(await db.contacts.get(lead))!.stage, (await db.contacts.get(regular))!.stage]).toEqual(['Sales', 'Customer Service']);
    expect(await advanceCustomer(undefined, 'bought')).toBeNull();
    expect(await advanceCustomer(9999, 'bought')).toBeNull();
  });
});

describe('follow-ups after a call', () => {
  const plan = (today: string, dueOn?: string) => planFollowUp({ name: 'Jo', stage: 'Lead' } as any, 'callback', { today, dueOn, assignee: 'Alex', bankHolidays: new Set(['2026-12-25', '2026-12-28', '2027-01-01']) }).task!.dueDate;
  it('skip bank holidays as well as weekends, but keep a date someone picked', () => {
    expect(plan('2026-12-24')).toBe('2026-12-29'); // Fri 25 holiday, weekend, Mon 28 holiday
    expect(plan('2026-12-31')).toBe('2027-01-04');
    expect(plan('2026-12-29')).toBe('2026-12-30');
    expect(plan('2026-12-24', '2026-12-28')).toBe('2026-12-28');
  });
});

it('a clash names the colleague, with the start of their key as proof', () => {
  const devices = [{ fp: '4EksotJQpCz0', actor: 'Robin' }];
  expect(nameFor('key:4EksotJQpCz0', devices)).toBe('Robin (key 4Eks otJQ)');
  expect(nameFor('key:zzzzyyyyxxxx', devices)).toBe('A colleague (key zzzz yyyy)');
  expect(nameFor('pat@example.test', devices)).toBe('pat@example.test');
  expect(nameFor(undefined, devices)).toBeUndefined();
});
it('a clash on Google or Microsoft names the colleague, and keeps the email as proof', () => {
  const people = [{ name: 'Pat Lee', email: 'Pat@Example.test' }, { name: 'Sam', email: 'sam@example.test' }, { name: 'Sam Two', email: 'sam@example.test' }, { name: 'No email' }];
  expect(nameFor('pat@example.test', [], people)).toBe('Pat Lee (pat@example.test)');
  expect(nameFor('sam@example.test', [], people)).toBe('sam@example.test'); // two people, so it doesn't guess
  expect(nameFor('someone@example.test', [], people)).toBe('someone@example.test');
  expect(nameFor('Terry', [], people)).toBe('Terry');
});

it('knows who a typed name means when it’s exactly theirs, and never guesses between two', () => {
  const c = (id: number, name: string, company = '', o = {}) => ({ id, name, company, email: `${id}@example.test`, accountNumber: `ACC-${id}`, ...o }) as any;
  const all = [c(1, 'Ann Lee', 'Harbour Café'), c(2, 'Bo', 'O’Neill & Sons'), c(3, 'Sam Smith', 'A Ltd'), c(4, 'Sam Smith', 'B Ltd'), c(5, 'Old', 'Gone Ltd', { isDeleted: true })];
  const ids = (t: string) => customersCalled(t, all).map((x) => x.id);
  expect(ids(' harbour  CAFÉ ')).toEqual([1]); expect(ids("o'neill & sons")).toEqual([2]); expect(ids('1@example.test')).toEqual([1]); expect(ids('acc-2')).toEqual([2]);
  expect(ids('Sam Smith')).toEqual([3, 4]); expect(ids('Harbour')).toEqual([]); expect(ids('Gone Ltd')).toEqual([]); expect(ids('  ')).toEqual([]);
});
