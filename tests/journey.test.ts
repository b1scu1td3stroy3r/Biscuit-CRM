import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { nextPONumber } from '../packages/storage/src/purchaseNumbers';
import { convertToOrder, invoiceOrder, ordersToInvoice, saveDraft } from '../packages/storage/src/quoteStore';
import { approveSupplierInvoice, recordSupplierInvoice } from '../packages/storage/src/stockStore';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row, shareMissing, TableSpec } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const store = new Map<string, string>();
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  await Promise.all(db.tables.map((t) => t.clear()));
});
afterEach(() => vi.unstubAllGlobals());

class Table implements LocalTable {
  rows = new Map<string, Row>();
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(row: Row) { this.rows.set(row.id, { ...row }); return row.id; }
  async update(key: unknown, changes: Row) { this.rows.set(key as string, { ...this.rows.get(key as string), ...changes }); }
  async remove(key: unknown) { this.rows.delete(key as string); }
}
const PO: TableSpec = { entityType: 'purchaseOrder', table: 'purchaseOrders', key: 'text' };

describe('moving to a different shared space', () => {
  const cloud = () => {
    const c = new MemoryCloud();
    c.createSpace('old', 'Old', { priya: 'write', tom: 'write' });
    c.createSpace('new', 'New', { priya: 'write', tom: 'write' });
    return c;
  };
  const run = async (c: MemoryCloud, user: string, table: Table, space: string, engine = new SyncEngine(new MemoryLogStore(c, user), newSyncState(`${user}-${space}`, user)), meta: BridgeMeta = { known: {} }) => {
    await recordLocalChanges(engine, table, PO, space, meta);
    await engine.sync(space);
    const missing = await shareMissing(engine, table, PO, space, meta);
    await engine.push();
    await applyRemoteChanges(engine, table, PO, space, meta);
    return { missing, engine, meta };
  };

  it('sends what was already shared in the old one, once', async () => {
    const c = cloud(), priya = new Table(), tom = new Table();
    await priya.add({ id: 'po1', item: 'Boxes' });
    await run(c, 'priya', priya, 'old');
    const first = await run(c, 'priya', priya, 'new');
    expect(first.missing).toBe(1);
    await run(c, 'tom', tom, 'new');
    expect((await tom.all()).map((r) => r.item)).toEqual(['Boxes']);
    expect((await run(c, 'priya', priya, 'new', first.engine, first.meta)).missing).toBe(0);
  });

  it('two people moving together end up with one copy and nothing to settle', async () => {
    const c = cloud(), priya = new Table(), tom = new Table();
    await priya.add({ id: 'po1', item: 'Boxes' });
    await run(c, 'priya', priya, 'old');
    await run(c, 'tom', tom, 'old');
    const p = await run(c, 'priya', priya, 'new'), t = await run(c, 'tom', tom, 'new');
    await run(c, 'priya', priya, 'new', p.engine, p.meta);
    await run(c, 'tom', tom, 'new', t.engine, t.meta);
    for (const [e, tb] of [[p.engine, priya], [t.engine, tom]] as const) {
      expect(e.conflicts()).toEqual([]);
      expect(await tb.all()).toHaveLength(1);
    }
  });

  it('does not bring back something the space has since deleted', async () => {
    const c = cloud(), priya = new Table(), tom = new Table();
    await priya.add({ id: 'po1', item: 'Boxes' });
    const p = await run(c, 'priya', priya, 'old');
    await run(c, 'tom', tom, 'old');
    await priya.remove('po1');
    await run(c, 'priya', priya, 'old', p.engine, p.meta);
    // Tom's browser lost its sync state (a restored backup, say) but still has the record.
    const t = await run(c, 'tom', tom, 'old', new SyncEngine(new MemoryLogStore(c, 'tom'), newSyncState('tom-again', 'tom')));
    expect(t.missing).toBe(0);
    expect(await tom.all()).toHaveLength(0);
  });
});

describe('customer links and numbers', () => {
  it('orders and credit notes share who the customer is, not this device’s number for them', () => {
    for (const t of ['dispatchOrders', 'creditNotes']) expect(SYNCED_TABLES.find((s) => s.table === t)?.refs).toHaveProperty('contactId');
  });
  it('with team sync on, two devices can’t give out the same quote or order number', async () => {
    const year = new Date().getFullYear();
    expect(nextPONumber([{ poNumber: `PO-${year}-0004` }])).toBe(`PO-${year}-0005`);
    const numbers = [];
    for (const code of ['AAA', 'BBB']) {
      store.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 's', spaceName: 'S' }));
      store.set('biscuit_invoice_series', code);
      await db.quotes.clear();
      const q = await saveDraft({ id: code, number: '', status: 'draft', lines: [], updatedAt: '' } as any);
      numbers.push(q.number, nextPONumber([{ poNumber: `PO-${year}-0004` }]));
    }
    expect(numbers).toEqual(['Q-AAA-0001', `PO-AAA-${year}-0001`, 'Q-BBB-0001', `PO-BBB-${year}-0001`]);
  });
});

const quote = (x: object = {}) => ({ id: 'q1', number: 'Q-0001', version: 1, contactId: 1, customerName: 'Juniper', customerEmail: 'jo@juniper.test', status: 'accepted', orderType: 'on_account', depositPct: 0, validUntil: '2099-01-01', createdBy: 'Sam', createdAt: '2026-12-01', updatedAt: '2026-12-01', lines: [{ description: 'Grinder', quantity: 10, unitPrice: 100, discountPct: 15, vatCode: 'reduced' }], ...x }) as any;

describe('from order to invoice', () => {
  it('a dispatched order becomes a draft invoice once, with its own VAT rate, and is free again if that is voided', async () => {
    await db.contacts.put({ id: 1, name: 'Jo', company: 'Juniper', email: 'jo@juniper.test', syncId: 'c1' } as any);
    await db.quotes.put(quote());
    await convertToOrder('q1', 'Sam');
    const orders = db.table('dispatchOrders');
    const o = (await orders.toArray())[0];
    await expect(invoiceOrder(o.id)).rejects.toThrow('hasn’t been dispatched');
    await orders.update(o.id, { status: 'Dispatched' });
    const inv = await invoiceOrder(o.id, 14);
    expect(invoiceTotals(inv)).toMatchObject({ net: 850, vat: 42.5, gross: 892.5 });
    expect([inv.status, inv.contactSyncId, inv.termsDays]).toEqual(['draft', 'c1', 14]);
    await expect(invoiceOrder(o.id)).rejects.toThrow('already been invoiced');
    await db.invoices.update(inv.id, { status: 'void' });
    expect(ordersToInvoice(await orders.toArray(), await db.invoices.toArray())).toHaveLength(1);
  });
  it('a customer on hold can’t get goods on account through a quote', async () => {
    await db.contacts.put({ id: 1, name: 'Jo', company: 'Juniper', email: 'jo@juniper.test', creditHold: true } as any);
    await db.quotes.put(quote());
    await expect(convertToOrder('q1', 'Sam')).rejects.toThrow('credit hold');
    expect(await db.table('dispatchOrders').count()).toBe(0);
  });
});

it('the supplier’s real invoice replaces an estimated bill from an older version', async () => {
  const fin = db.table('financialTransactions');
  await db.table('purchaseOrders').put({ id: 'p1', poNumber: 'PO-1', vendorName: 'Beans', status: 'Received', amount: 400, lines: [{ name: 'Grinder', quantity: 10, unitCost: 40, receivedQty: 10 }] });
  await fin.bulkPut([{ id: 'est', type: 'outgoing', status: 'Pending', reference: 'PO-1', counterparty: 'Beans', grossAmount: 480 }, { id: 'other', type: 'outgoing', status: 'Pending', reference: 'PO-2', counterparty: 'Beans', grossAmount: 10 }]);
  await recordSupplierInvoice('p1', { number: 'B1', date: '2026-12-24', lines: [{ name: 'Grinder', quantity: 10, unitCost: 40 }], vat: 80 });
  await approveSupplierInvoice('p1', 'Sam', undefined, 'invoice');
  expect((await fin.toArray()).map((t: any) => t.reference).sort()).toEqual(['B1 [PO: PO-1]', 'PO-2']);
});
