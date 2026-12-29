import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { mergeCustomer } from '../packages/storage/src/sync/customerMerge';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { mergePurchaseOrder } from '../packages/storage/src/sync/purchaseMerge';
import { type CheckedFiles, FileBackend, SignedFileStore } from '../packages/storage/src/sync/signedFileStore';
import { applyRemoteChanges, type LocalTable, recordLocalChanges, withdrawPrivate } from '../packages/storage/src/sync/tableBridge';
import { combinePayments, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { WebDavClient } from '../packages/storage/src/sync/webdavStore';
import { categoryFor, takeBackWages } from '../packages/storage/src/sync/wages';

const WAGES = '7050 Wages and Salaries';
const spec = SYNCED_TABLES.find((t) => t.entityType === 'transaction')!;
const local = (name: string): LocalTable => { const t = db.table(name); return { all: () => t.toArray(), add: (r: any) => t.add(r), update: (k: any, p: any) => t.update(k, p), remove: (k: any) => t.delete(k) } as any; };
function team(users: string[]) {
  const cloud = new MemoryCloud();
  cloud.createSpace('s', 'Sales', Object.fromEntries(users.map((u) => [u, 'write' as const])));
  let t = Date.now();
  return users.map((u) => new SyncEngine(new MemoryLogStore(cloud, u), newSyncState(`${u}-1`, u), () => (t += 1000)));
}

describe('wages recorded as money out', () => {
  beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); });

  it('are filed as payroll, which is never shared, and nothing else is', () => {
    expect(categoryFor('Supplier Payable', WAGES)).toBe('Payroll');
    for (const a of ['7850 Insurance', '', undefined]) expect(categoryFor('Supplier Payable', a)).toBe('Supplier Payable');
    expect(spec.isPrivate!({ category: 'Payroll' })).toBe(true);
  });

  it('shared by an older version are taken back from colleagues, and kept by whoever recorded them', async () => {
    const [ann, bob] = team(['ann', 'bob']), meta = { known: {} } as any;
    const paid = (id: string, who: string, reference: string) => ({ id, type: 'outgoing', category: 'Supplier Payable', status: 'Settled', counterparty: who, grossAmount: 1500, reference });
    await db.table('financialTransactions').bulkAdd([paid('w', 'Jo Bloggs', 'OUT-1'), paid('i', 'Insurer', 'OUT-2'), { ...paid('b', 'Bureau', 'INV-3'), invoiceNumber: 'INV-3' }]);
    const entry = (reference: string, debitAccount: string) => ({ reference, debitAccount, creditAccount: '1200 Bank', amount: 1500, date: '2026-12-29', createdAt: '2026-12-29T00:00:00Z' });
    await db.journalEntries.bulkAdd([entry('OUT-1', WAGES), entry('OUT-2', '7850 Insurance'), entry('INV-3', WAGES)] as any);
    await recordLocalChanges(ann, local('financialTransactions'), spec, 's', meta);
    await ann.sync('s'); await bob.sync('s');
    expect(bob.list('transaction').map((r) => r.data.counterparty).sort()).toEqual(['Bureau', 'Insurer', 'Jo Bloggs']);

    expect(await takeBackWages(ann, 's')).toBe(1);
    await withdrawPrivate(ann, local('financialTransactions'), spec, 's', meta, true);
    await recordLocalChanges(ann, local('financialTransactions'), spec, 's', meta);
    await ann.sync('s'); await bob.sync('s');
    expect(bob.list('transaction').map((r) => r.data.counterparty).sort()).toEqual(['Bureau', 'Insurer']);
    // Still here, filed as payroll, and not shared again.
    expect(await db.table('financialTransactions').get('w')).toMatchObject({ counterparty: 'Jo Bloggs', category: 'Payroll', grossAmount: 1500 });
    expect((await db.table('financialTransactions').get('w')).syncId).toBeUndefined();
    await applyRemoteChanges(ann, local('financialTransactions'), spec, 's', meta);
    expect(await db.table('financialTransactions').count()).toBe(3);
    expect(await takeBackWages(ann, 's')).toBe(0);
  });

  it('someone else recorded aren’t this computer’s to take back', async () => {
    await db.table('financialTransactions').add({ id: 'w', type: 'outgoing', category: 'Supplier Payable', status: 'Settled', reference: 'OUT-1', synced: true });
    await db.journalEntries.add({ reference: 'OUT-1', debitAccount: WAGES } as any);
    expect(await takeBackWages(null, 's')).toBe(0);
  });
});

describe('a delivery booked in while somebody else changes the order', () => {
  const was = { id: 'p', poNumber: 'PO-1', vendorName: 'Timber', status: 'Approved', lines: [{ sku: 'OAK', name: 'Oak', quantity: 10, receivedQty: 0 }] };
  const came = (d: any, id: string, qty: number, note?: string, at = `2026-12-29T10:0${id}:00.000Z`) => { const got = d.lines[0].receivedQty + qty; return { ...d, status: got >= 10 ? 'Received' : 'Part received', lines: [{ ...d.lines[0], receivedQty: got }], receipts: [...(d.receipts ?? []), { id, at, ...(note ? { deliveryNote: note } : {}), lines: [{ sku: 'OAK', name: 'Oak', qty }] }], ...(got >= 10 ? { receivedAt: at } : {}) }; };
  const both = (a: any, b: any, before: any = was) => { const x = mergePurchaseOrder(before, [{ deleted: false, data: a }, { deleted: false, data: b }]); expect(JSON.stringify(mergePurchaseOrder(before, [{ deleted: false, data: b }, { deleted: false, data: a }]))).toBe(JSON.stringify(x)); return x; };

  it('stays booked in when they mark it as sent, whether or not it’s known what it said before', () => {
    for (const before of [was, null]) expect(both({ ...was, status: 'Sent' }, came(was, '1', 10), before)).toMatchObject({ status: 'Received', receivedAt: '2026-12-29T10:01:00.000Z', lines: [{ receivedQty: 10 }], receipts: [{ id: '1' }] });
    expect(both({ ...was, status: 'Sent' }, came(was, '1', 4))).toMatchObject({ status: 'Part received', lines: [{ receivedQty: 4 }] });
  });
  it('adds up two different parts of it', () => {
    expect(both(came(was, '1', 4), came(was, '2', 6))).toMatchObject({ status: 'Received', receivedAt: '2026-12-29T10:02:00.000Z', lines: [{ receivedQty: 10 }], receipts: [{ id: '1' }, { id: '2' }] });
    // Neither counts the first one twice.
    const first = came(was, '1', 2);
    expect(both(came(first, '2', 3), came(first, '3', 4))).toMatchObject({ lines: [{ receivedQty: 9 }], status: 'Part received' });
  });
  it('asks if it could be the same delivery twice', () => {
    expect(both(came(was, '1', 5), came(was, '2', 5))).toBeNull();
    expect(both(came(was, '1', 4, 'DN7'), came(was, '2', 5, 'DN7'))).toBeNull();
    expect(both(came(was, '1', 10), came(was, '2', 9))).toBeNull();
  });
  it('asks if it was cancelled, deleted, or what was ordered changed', () => {
    expect(both({ ...was, status: 'Cancelled' }, came(was, '1', 10))).toBeNull();
    expect(both({ ...was, lines: [{ ...was.lines[0], quantity: 8 }] }, came(was, '1', 10))).toBeNull();
    expect(mergePurchaseOrder(was, [{ deleted: true, data: was }, { deleted: false, data: came(was, '1', 10) }])).toBeNull();
    expect(both({ ...was, status: 'Sent' }, { ...was, vendorName: 'Other' })).toBeNull(); // nothing arrived, so nothing to add up
  });
  it('is settled by itself between two computers, and everyone agrees', async () => {
    const [ann, bob] = team(['ann', 'bob']), go = async () => { for (let i = 0; i < 4; i++) for (const e of [ann, bob]) await combinePayments(e, 's', await e.sync('s')); };
    ann.put('s', 'purchaseOrder', 'p', was); await go();
    ann.put('s', 'purchaseOrder', 'p', { ...was, status: 'Sent' }); bob.put('s', 'purchaseOrder', 'p', came(was, '1', 10)); await go();
    for (const e of [ann, bob]) { expect(e.get('p')!.conflicts).toEqual([]); expect(e.get('p')!.data).toMatchObject({ status: 'Received', lines: [{ receivedQty: 10 }] }); }
  });
});

describe('two people looking up the same company', () => {
  const was = { name: 'Pat', company: 'Greggs', updatedAt: '1' };
  const look = (at: string, number = '00502851', x = {}) => ({ deleted: false, data: { ...was, crn: number, companyHouseStatus: 'active', companyVerifiedAt: at, companyFacts: { number, name: 'GREGGS PLC', status: 'active', checkedAt: at, by: at }, updatedAt: at, ...x } });
  it('aren’t asked which to keep, and it’s the later check', () => {
    const a = look('2026-12-29T10:00'), b = look('2026-12-29T10:05'), x = mergeCustomer(was, [a, b]);
    expect(x).toMatchObject({ crn: '00502851', companyVerifiedAt: '2026-12-29T10:05', companyFacts: { checkedAt: '2026-12-29T10:05' } });
    expect(JSON.stringify(mergeCustomer(was, [b, a]))).toBe(JSON.stringify(x));
  });
  it('are asked if it’s a different company, or found something different', () => {
    expect(mergeCustomer(was, [look('1'), look('2', '11536315')])).toBeNull();
    expect(mergeCustomer(was, [look('1'), look('2', '00502851', { creditHold: true })])).toBeNull();
  });
});

describe('a team folder on a server', () => {
  const files = new Map<string, string>(); let reads: string[] = [], lists = 0;
  const backend: FileBackend = {
    list: async (path) => { lists++; const at = `${path}/`, here = [...files.keys()].filter((f) => f.startsWith(at)).map((f) => f.slice(at.length)); return [...new Set(here.map((f) => f.split('/')[0]))].map((name) => ({ name, folder: !files.has(at + name), ...(files.has(at + name) ? { version: files.get(at + name)! } : {}) })); },
    read: async (path) => { reads.push(path); return files.get(path)!; },
    writeNew: async (path, body) => { if (files.has(path)) return false; files.set(path, body); return true; },
    move: async (a, b) => { files.set(b, files.get(a)!); files.delete(a); }, mkdirs: async () => {}, removeFolder: async () => {}, removeFile: async (p) => { files.delete(p); },
    fail: (e: any) => ({ ok: false, error: { kind: 'provider_outage', message: String(e?.message ?? e) } }) as any,
  };
  const changes = () => reads.filter((r) => /\.\d+\.json$/.test(r)).length;

  it('is read once, and after that only for what’s new', async () => {
    files.clear();
    const ann = new SyncEngine(new SignedFileStore(backend), newSyncState('ann-1'));
    for (let i = 0; i < 30; i++) { ann.put('Sales', 'contact', `c${i}`, { name: `N${i}` }); await ann.push(); }
    const checked: CheckedFiles = new Map(), bob = newSyncState('bob-1');
    // A new store for each sync, as in the app.
    const sync = async () => { reads = []; lists = 0; const e = new SyncEngine(new SignedFileStore(backend, { checked }), bob); await e.sync('Sales'); Object.assign(bob, e.exportState()); return e; };
    expect((await sync()).list('contact')).toHaveLength(30);
    expect(changes()).toBe(30); // it was twice each
    expect(lists).toBeLessThan(10); // it was one more for every file
    await sync(); expect(changes()).toBe(0); // it was all of them, every minute
    ann.put('Sales', 'contact', 'c0', { name: 'New' }); await ann.push();
    expect((await sync()).get('c0')!.data.name).toBe('New'); expect(changes()).toBe(1);
  });
  it('is checked again if a file changes, and one that isn’t signed is still refused', async () => {
    const checked: CheckedFiles = new Map(), store = () => new SignedFileStore(backend, { checked });
    const listed = async () => { const r = await store().listBatches('Sales'); return r.ok ? r.value.length : -1; };
    const all = await listed(), one = [...files.keys()].find((f) => /\.1\.json$/.test(f))!, real = files.get(one)!;
    files.set(one, real.replace(/N0/, 'XX')); expect(await listed()).toBe(all - 1);
    files.set(one, real); expect(await listed()).toBe(all);
  });
  it('that can’t be reached, or opened, says so in words', async () => {
    const dav = (f: any) => new WebDavClient({ url: 'https://x.test/dav/', username: 'a', password: 'b' } as any, f);
    await expect(dav(async () => { throw new TypeError('Failed to fetch'); }).list('Biscuit')).rejects.toThrow(/server can’t be reached/);
    await expect(dav(async () => new Response('', { status: 403 })).list('Biscuit/Team/Sales')).rejects.toThrow(/Ask whoever runs it/);
  });
});
