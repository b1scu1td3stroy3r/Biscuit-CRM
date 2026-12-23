import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { hydrateLocalDocs, localDocs, reloadLocalDocs } from '../packages/storage/src/localDocs';
import { addRecord, listRecords, migrateLegacyRecords, prepareRecord, saveListDiff } from '../packages/storage/src/recordTables';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await reloadLocalDocs();
  await hydrateLocalDocs();
});

describe('moving JSON blocks into tables', () => {
  it('moves every record, keeps IDs, gives missing IDs new ones, and removes the old block', async () => {
    localDocs.setItem('biscuit_crm_procurement_pos', JSON.stringify([{ id: 'PO-1', vendorName: 'Acme' }, { id: 'PO-2', vendorName: 'Bolt' }]));
    localDocs.setItem('biscuit_crm_daily_shipping_costs', JSON.stringify([{ orderNumber: 'SO-1', amount: 9.5, carrier: 'DPD', timestamp: '2026-12-20T10:00:00.000Z' }]));
    const r = await migrateLegacyRecords();
    expect(r).toEqual({ moved: { purchaseOrders: 2, shippingCosts: 1 }, problems: [] });
    expect((await db.table('purchaseOrders').get('PO-1')).vendorName).toBe('Acme');
    const [cost] = await db.table('shippingCosts').toArray();
    expect(cost.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(cost.recordedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(localDocs.getItem('biscuit_crm_procurement_pos')).toBeNull();
    expect(localDocs.getItem('biscuit_crm_daily_shipping_costs')).toBeNull();
  });

  it('is safe to run twice and leaves unreadable blocks alone', async () => {
    localDocs.setItem('biscuit_crm_credit_notes', JSON.stringify([{ id: 'CN-1' }]));
    localDocs.setItem('biscuit_crm_financial_transactions', '{not json');
    const first = await migrateLegacyRecords();
    expect(first.moved).toEqual({ creditNotes: 1 });
    expect(first.problems[0]).toMatch(/financial_transactions could not be read/);
    expect(localDocs.getItem('biscuit_crm_financial_transactions')).toBe('{not json');
    const second = await migrateLegacyRecords();
    expect(second.moved).toEqual({});
    expect(await db.table('creditNotes').count()).toBe(1);
  });

  it('keeps duplicates as separate records rather than merging them', async () => {
    localDocs.setItem('biscuit_crm_financial_transactions', JSON.stringify([{ id: 'TX-1', amount: 1 }, { id: 'TX-1', amount: 2 }]));
    await migrateLegacyRecords();
    const rows = await db.table('financialTransactions').toArray();
    expect(rows.map((r) => r.amount).sort()).toEqual([1, 2]);
  });

  it('turns old single-string dispatch items into a list instead of dropping the order', async () => {
    localDocs.setItem('biscuit_crm_dispatch_orders', JSON.stringify([{ id: 'DSP-1', items: '3 x Flour sacks' }]));
    await migrateLegacyRecords();
    const order = await db.table('dispatchOrders').get('DSP-1');
    expect(order.items).toEqual([{ id: 'DSP-1-1', name: '3 x Flour sacks', quantity: 1, location: '', status: 'Reserved' }]);
  });
});

describe('record lists', () => {
  it('adds, lists newest first, and saves only differences', async () => {
    await addRecord('vendorQuotes', { id: 'Q-1', recordedAt: '2026-12-01T00:00:00.000Z' });
    await addRecord('vendorQuotes', { id: 'Q-2', recordedAt: '2026-12-02T00:00:00.000Z' });
    const before = await listRecords<any>('vendorQuotes');
    expect(before.map((q) => q.id)).toEqual(['Q-2', 'Q-1']);

    const after = [prepareRecord({ ...before[0], price: 10 }), prepareRecord({ id: 'Q-3' })];
    await saveListDiff('vendorQuotes', before, after);
    const ids = (await db.table('vendorQuotes').toArray()).map((q) => q.id).sort();
    expect(ids).toEqual(['Q-2', 'Q-3']);
    expect((await db.table('vendorQuotes').get('Q-2')).price).toBe(10);
  });

  it('two writers no longer overwrite each other', async () => {
    // Procurement adds a payable while Finance holds its own list: both survive.
    const financeView = await listRecords<any>('financialTransactions');
    await addRecord('financialTransactions', { id: 'TX-PROC', reference: 'PO-9' });
    await saveListDiff('financialTransactions', financeView, [...financeView, prepareRecord({ id: 'TX-FIN', reference: 'INV-1' })]);
    expect((await db.table('financialTransactions').toArray()).map((t) => t.id).sort()).toEqual(['TX-FIN', 'TX-PROC']);
  });
});
