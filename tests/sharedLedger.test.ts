// Two or more real copies of Biscuit's storage, each with its own database and
// settings, sharing a space through team sync exactly as the app runs it.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { folderOf } from '../packages/storage/src/sync/folders';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ cloud: null as any, user: '' }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return new MemoryLogStore(shared.cloud, shared.user) as any; } } }));

/** All of this again with the books in a folder of their own: see twoFoldersLedger.test.ts. */
const TWO = process.env.TWO_FOLDERS === '1';

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}

async function device(user: string) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = user; };
  enter();
  Dexie.dependencies.indexedDB = idb as any; // each device has its own databases
  vi.resetModules();
  const m = {
    db: (await import('../packages/storage/src/db')).db,
    team: await import('../packages/storage/src/sync/teamSync'),
    inv: await import('../packages/storage/src/invoiceStore'),
    bank: await import('../packages/storage/src/bankMatchStore'),
    invoicing: await import('../packages/storage/src/invoicing'),
    ledger: await import('../packages/storage/src/ledger'),
    vat: await import('../packages/storage/src/vat'),
    credit: await import('../packages/storage/src/creditNotes'),
    opening: await import('../packages/storage/src/accountingImportStore'),
    docs: (await import('../packages/storage/src/localDocs')).localDocs,
    wait: await import('../packages/storage/src/booksWaiting'),
  };
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user, ...(TWO ? { money: { spaceId: 'money', spaceName: 'Money' } } : {}) }));
  await m.db.open();
  const on = <A extends any[], T>(f: (...a: A) => Promise<T>) => async (...a: A) => { enter(); return f(...a); };
  return {
    ...m, enter,
    sync: on(async () => { const r = await m.team.runTeamSyncNow(); const e = m.team.teamSyncStatus().error; if (e) throw new Error(e); return r!; }),
    share: on(async (v: boolean) => m.team.shareLedgerWithTeam(v, 'Standard Accrual', user)),
    draft: on(async (id: string, net = 100) => { await m.db.invoices.put({ ...m.invoicing.newDraft({ customerName: 'Juniper', customerEmail: 'j@j.test', lines: [{ description: 'Work', quantity: 1, unitPrice: net, vatCode: 'standard' }] }), id }); return (await m.db.invoices.get(id))!; }),
    issue: on(async (id: string) => m.inv.issueInvoice((await m.db.invoices.get(id))!, { today: '2026-12-01' })),
    pay: on(async (id: string, amount: number, date = '2026-12-05') => m.inv.payInvoice(id, { date, amount, amountGBP: amount, method: 'Bank transfer', reference: '' } as any)),
    books: on(async () => {
      const e = await m.db.journalEntries.toArray(), s = m.ledger.ledgerStatements(e), v = m.vat.computeVatReturn(e);
      const net = (code: string) => Math.round(e.reduce((a, x) => a + (x.debitAccount.startsWith(code) ? x.amount : 0) - (x.creditAccount.startsWith(code) ? x.amount : 0), 0) * 100) / 100;
      return { sales: s.revenue, costs: s.cogs, bank: net('1200'), debtors: net('1100'), creditors: net('2100'), box1: v.box1, box4: v.box4, balances: s.shareholdersFunds === s.netAssets };
    }),
    count: on(async () => m.db.journalEntries.count()),
  };
}
type Device = Awaited<ReturnType<typeof device>>;
const settle = async (...ds: Device[]) => { for (let i = 0; i < 4; i++) for (const d of ds) await d.sync(); };
const LINE = { date: '2026-12-06', description: 'BGC JUNIPER INV', amount: 120, type: 'CREDIT' as const, fingerprint: 'ofx:1' };

let ann: Device, bob: Device;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  for (const [id, name] of [['co', 'Company'], ...(TWO ? [['money', 'Money']] : [])]) shared.cloud.createSpace(id, name, { ann: 'write', bob: 'write', cat: 'write', eve: 'read' });
  ann = await device('ann');
  bob = await device('bob');
});

if (TWO) afterEach(() => {
  // Whatever happened, each folder only ever has its own.
  const kinds = (id: string) => [...shared.cloud.spaces.get(id).files.values(), ...(shared.cloud.summaries.get(id)?.values() ?? [])].flatMap((f: any) => [...f.body.matchAll(/"entityType":"(\w+)"/g)].map((m) => m[1]));
  expect(kinds('co').filter((k) => folderOf(k) !== 'everyone')).toEqual([]);
  expect(kinds('money').filter((k) => folderOf(k) !== 'money')).toEqual([]);
});

/** Everyone has the same books, they balance, and nothing more changes however often they sync. */
async function agree(want: Partial<Awaited<ReturnType<Device['books']>>>, ...ds: Device[]) {
  await settle(...ds);
  const counts = await Promise.all([...ds].map(async () => 0));
  for (const [i, d] of ds.entries()) { expect(await d.books()).toMatchObject({ balances: true, ...want }); counts[i] = await d.count(); }
  expect(new Set(counts).size).toBe(1);
  await settle(...ds);
  for (const [i, d] of ds.entries()) expect(await d.count()).toBe(counts[i]);
  for (const d of ds) { d.enter(); expect(d.team.teamSyncStatus().conflicts).toEqual([]); }
}

describe('sharing the ledger', () => {
  it('nothing about the accounts leaves a device until it’s switched on', async () => {
    await ann.draft('i1'); await ann.issue('i1');
    await settle(ann, bob);
    expect(await bob.count()).toBe(0);
    expect([...shared.cloud.spaces.get('co').files.values()].some((f: any) => f.body.includes('journalEntry'))).toBe(false);
  });
  it('once on, sales and payments from both devices make one set of books', async () => {
    await ann.draft('i1'); await ann.issue('i1');
    await bob.draft('i2', 200); await bob.issue('i2');
    await ann.share(true);
    await settle(ann, bob);
    await bob.pay('i1', 120);
    await ann.pay('i2', 100);
    await agree({ sales: 300, bank: 220, debtors: 140, box1: 60 }, ann, bob);
    expect((await ann.db.journalEntries.toArray()).some((e) => e.undoes)).toBe(false);
  });
  it('someone who joins later gets everything', async () => {
    await ann.draft('i1'); await ann.issue('i1'); await ann.share(true); await ann.pay('i1', 120);
    await settle(ann, bob);
    await agree({ sales: 100, bank: 120, debtors: 0 }, ann, bob, await device('cat'));
  });
  it('someone who can only view gets the books but corrects nothing', async () => {
    const eve = await device('eve');
    await ann.draft('i1'); await ann.issue('i1'); await ann.share(true);
    for (let i = 0; i < 3; i++) { await ann.sync(); eve.enter(); await eve.team.runTeamSyncNow(); }
    expect(await eve.books()).toMatchObject({ sales: 100 });
    expect((await eve.db.journalEntries.toArray()).some((e) => e.undoes)).toBe(false);
  });
  it('the VAT scheme follows the team', async () => {
    await ann.share(true);
    await settle(ann, bob);
    const scheme = (d: Device) => JSON.parse(d.docs.getItem('biscuit_crm_hmrc_settings') || '{}').accountingScheme;
    expect(scheme(bob)).toBe('Standard Accrual');
    bob.enter(); bob.docs.setItem('biscuit_crm_hmrc_settings', JSON.stringify({ vrn: '123', accountingScheme: 'Cash Accounting' }));
    await settle(bob, ann);
    ann.enter(); expect(scheme(ann)).toBe('Cash Accounting');
    bob.enter(); expect(JSON.parse(bob.docs.getItem('biscuit_crm_hmrc_settings')!).vrn).toBe('123');
  });
});

describe('something recorded by someone whose entries never arrived', () => {
  const HOUR = 3_600_000;
  const waiting = (d: Device) => { d.enter(); return d.wait.booksWaiting(Date.now() + HOUR); };
  const put = async (d: Device) => { d.enter(); return d.wait.putInBooks((await d.wait.booksWaiting(Date.now() + HOUR))!.waiting.map((w) => w.key), Date.now() + HOUR); };
  // Bob's sale and payment reach Ann, but not what they came to in the books: as if he couldn't open them.
  const lose = async () => { await bob.draft('i9'); await bob.issue('i9'); await bob.pay('i9', 120); bob.enter(); await bob.db.journalEntries.clear(); };

  it('nothing’s said until the team shares its accounts, or for the first ten minutes', async () => {
    await lose(); await settle(bob, ann); expect(await waiting(ann)).toBeNull();
    await ann.share(true); await settle(ann, bob);
    ann.enter(); expect((await ann.wait.booksWaiting())!.waiting).toEqual([]);
    expect((await waiting(ann))!.waiting.map((w) => w.kind)).toEqual(['sale', 'payment']);
  });
  it('one person puts it in, and everyone has the same books', async () => {
    await ann.share(true); await lose(); await settle(bob, ann);
    expect(await put(ann)).toBe(2);
    await agree({ sales: 100, bank: 120, debtors: 0, box1: 20 }, ann, bob);
    expect((await waiting(bob))!.waiting).toEqual([]);
  });
  it('if two people do it at once, or the entries turn up after all, it still counts once', async () => {
    await ann.share(true); await bob.draft('i9'); await bob.issue('i9'); await bob.pay('i9', 120);
    bob.enter(); const his = await bob.db.journalEntries.toArray(); await bob.db.journalEntries.clear();
    const cat = await device('cat'); await settle(bob, ann, cat);
    expect(await put(ann)).toBe(2); expect(await put(cat)).toBe(2);
    bob.enter(); await bob.db.journalEntries.bulkAdd(his.map(({ id: _, syncId: _s, syncHash: _h, syncVersion: _v, ...e }: any) => e));
    await agree({ sales: 100, bank: 120, debtors: 0, box1: 20 }, ann, bob, cat);
  });
  it('a refund two people put back is one refund', async () => {
    await ann.share(true); ann.enter();
    await ann.db.contacts.put({ id: 1, name: 'June', company: 'Juniper', email: 'j@j.test', stage: 'Sales' } as any);
    await ann.draft('i9'); await ann.issue('i9'); await ann.pay('i9', 120); await settle(ann, bob);
    ann.enter(); await ann.credit.raiseCreditNote({ contact: (await ann.db.contacts.get(1))!, parts: [ann.credit.creditPart(100, 'standard')], reason: 'x', by: 'Ann', invoiceNumber: undefined }).catch(() => {});
    if (!(await ann.db.table('creditNotes').count())) await ann.db.table('creditNotes').put({ id: 'cn', creditNoteNumber: 'CRN-1', contactId: 1, customerName: 'Juniper', accountNumber: 'A', amount: 100, reason: 'x', issuedAt: '2026-12-06T00:00:00Z', issuedBy: 'Ann', parts: [{ net: 100, vat: 20, code: 'standard' }], grossAmount: 120, refundDue: 120 });
    await ann.db.table('financialTransactions').clear();
    await settle(ann, bob); await put(ann); await put(bob);
    await settle(ann, bob);
    for (const d of [ann, bob]) { d.enter(); expect((await d.db.table('financialTransactions').toArray()).map((t: any) => t.grossAmount)).toEqual([120]); }
  });
});

describe('two people recording the same thing while apart', () => {
  beforeEach(async () => { await ann.share(true); });
  const resolveAll = async (d: Device, pick: (r: any) => string) => { d.enter(); for (const c of d.team.teamSyncStatus().conflicts) await d.team.resolveConflict(c.id, pick(c)); };

  it('one invoice issued twice is one sale, under the number that was kept', async () => {
    await ann.draft('i1');
    await settle(ann, bob);
    await ann.issue('i1'); const b = await bob.issue('i1');
    await settle(ann, bob);
    await resolveAll(ann, (c) => [c, ...c.conflicts].find((v: any) => v.data.number === b.number).version);
    await agree({ sales: 100, debtors: 120, box1: 20 }, ann, bob);
    ann.enter();
    const live = (await import('../packages/storage/src/postings')).liveEntries(await ann.db.journalEntries.toArray());
    expect(new Set(live.map((e) => e.reference))).toEqual(new Set([b.number]));
    // The number that was dropped is never given to another invoice.
    await ann.draft('i2');
    const next = await ann.issue('i2');
    expect((await ann.db.journalEntries.where('reference').equals(next.number).toArray()).every((e) => e.source === 'issue:i2')).toBe(true);
  });
  it('one payment typed in twice: keeping one version takes the other out of the bank', async () => {
    await ann.draft('i1', 1000); await ann.issue('i1');
    await settle(ann, bob);
    await ann.pay('i1', 300); await bob.pay('i1', 300, '2026-12-06');
    await settle(ann, bob);
    ann.enter(); expect(ann.team.teamSyncStatus().conflicts).toHaveLength(1);
    await resolveAll(ann, (c) => c.version);
    await agree({ bank: 300, debtors: 900 }, ann, bob);
  });
  it('two real payments both count', async () => {
    await ann.draft('i1', 1000); await ann.issue('i1');
    await settle(ann, bob);
    await ann.pay('i1', 300); await bob.pay('i1', 450);
    await agree({ bank: 750, debtors: 450 }, ann, bob);
  });
  it('the same statement imported and matched on both devices pays the invoice once, with nobody asked', async () => {
    await ann.draft('i1'); const i = await ann.issue('i1');
    await settle(ann, bob);
    for (const d of [ann, bob]) { d.enter(); await d.bank.importBankLines([{ ...LINE, description: `BGC JUNIPER ${i.number}` }]); expect((await d.bank.autoMatch('invoice')).matched).toBe(1); }
    await agree({ bank: 120, debtors: 0 }, ann, bob);
    expect(await ann.db.bankLines.count()).toBe(1);
    expect((await ann.db.invoices.get('i1'))!.payments).toHaveLength(1);
  });
  it('a bank line posted straight to costs on both devices is one cost, even with different VAT', async () => {
    for (const [d, code] of [[ann, 'standard'], [bob, 'zero']] as const) { d.enter(); await d.bank.importBankLines([{ ...LINE, type: 'DEBIT', description: 'CARD PAYMENT' }]); await d.bank.postUnmatched((await d.db.bankLines.toArray())[0].id!, code); await new Promise((r) => setTimeout(r, 5)); }
    if (!TWO) { await settle(ann, bob); bob.enter(); await bob.team.agreeToShareLedger(); } // he has bank lines, so he's asked
    await agree({ bank: -120, costs: 100, box4: 20 }, ann, bob);
  });
  it('a bank line matched to different invoices asks, and the choice undoes the other payment', async () => {
    for (const id of ['i1', 'i2']) { await ann.draft(id); await ann.issue(id); }
    ann.enter(); await ann.bank.importBankLines([LINE]);
    await settle(ann, bob);
    for (const [d, id] of [[ann, 'i1'], [bob, 'i2']] as const) { d.enter(); await d.bank.applyMatch((await d.db.bankLines.toArray())[0].id!, { kind: 'invoice', id, label: '', score: 100, reasons: [], amount: 120 }, 'invoice'); }
    await settle(ann, bob);
    ann.enter(); expect(ann.team.teamSyncStatus().conflicts.map((c) => c.entityType)).toEqual(['bankLine']);
    await resolveAll(ann, (c) => [c, ...c.conflicts].find((v: any) => v.data.matchedTo.id === 'i2').version);
    await agree({ bank: 120, debtors: 120 }, ann, bob);
    expect((await bob.db.invoices.get('i1'))).toMatchObject({ payments: [], status: 'issued' });
    expect((await ann.db.invoices.get('i2'))!.status).toBe('paid');
  });
  it('a supplier bill paid on both devices leaves the bank once', async () => {
    const bill = { id: 'TX-1', type: 'outgoing', category: 'Supplier Payable', reference: 'S1 [PO: Direct]', invoiceNumber: 'S1', counterparty: 'Mill', grossAmount: 60, netAmount: 50, vatAmount: 10, vatCode: 'standard', status: 'Pending', recordedAt: '2026-12-01T00:00:00.000Z' };
    ann.enter(); await ann.db.table('financialTransactions').put(bill);
    await settle(ann, bob);
    for (const d of [ann, bob]) { d.enter(); await d.bank.settleSupplierBill('TX-1', '2026-12-07', 'cash'); }
    await settle(ann, bob);
    await resolveAll(bob, (c) => c.version);
    await agree({ bank: -60, costs: 50, creditors: 0, box4: 10 }, ann, bob);
  });
  it('a refund paid on both devices leaves the bank once', async () => {
    ann.enter();
    await ann.db.contacts.put({ id: 1, accountNumber: 'A1', name: 'Juniper', company: 'Juniper', email: 'j@j.test' } as any);
    await ann.draft('i1'); await ann.db.invoices.update('i1', { contactId: 1 });
    await ann.issue('i1'); await ann.pay('i1', 120);
    const { raiseCreditNote, creditPart } = ann.credit; // her own copy, which has the payment
    ann.enter();
    await raiseCreditNote({ contact: (await ann.db.contacts.get(1))!, parts: [creditPart(50, 'standard')], reason: 'Returned', by: 'ann' });
    await settle(ann, bob);
    for (const d of [ann, bob]) { d.enter(); const r = (await d.db.table('financialTransactions').toArray()).find((t: any) => t.status === 'Pending'); await d.bank.settleSupplierBill(r.id, '2026-12-08', 'invoice'); }
    await settle(ann, bob);
    await resolveAll(ann, (c) => c.version);
    await agree({ sales: 50, bank: 60, debtors: 0, box1: 10 }, ann, bob);
  });
  it('an invoice voided here and paid there ends up as whichever was kept', async () => {
    for (const keep of ['void', 'paid']) {
      const id = `i-${keep}`;
      const before = await ann.books();
      await ann.draft(id); await ann.issue(id);
      await settle(ann, bob);
      ann.enter(); await ann.inv.voidInvoice(id);
      await bob.pay(id, 120);
      await settle(ann, bob);
      await resolveAll(ann, (c) => [c, ...c.conflicts].find((v: any) => v.data.status === keep).version);
      await agree(keep === 'paid' ? { sales: before.sales + 100, bank: before.bank + 120, debtors: before.debtors } : { sales: before.sales, bank: before.bank, debtors: before.debtors }, ann, bob);
    }
  });
});

describe('laptops that already had books', () => {
  it('one restored from the other’s backup doesn’t double them', async () => {
    await ann.draft('i1'); await ann.issue('i1'); await ann.pay('i1', 120);
    // Entries from before postings had a source, as an older version left them.
    ann.enter(); await ann.db.journalEntries.toCollection().modify((e: any) => { delete e.source; delete e.posting; delete e.line; });
    const copy = { e: await ann.db.journalEntries.toArray(), i: await ann.db.invoices.toArray() };
    bob.enter(); await bob.db.journalEntries.bulkPut(copy.e.map((e) => ({ ...e, id: e.id! + 50, reconciled: true })));
    await ann.share(true);
    await settle(ann, bob);
    await agree({ sales: 100, bank: 120, box1: 20 }, ann, bob);
    expect((await ann.db.journalEntries.toArray()).every((e) => e.reconciled)).toBe(true);
  });
  it('opening balances imported on both count once', async () => {
    const list = [{ account: 'Business Bank Account', amount: 500 }, { account: 'Capital', amount: -500 }];
    for (const d of [ann, bob]) { d.enter(); await d.opening.saveOpeningBalances(list, '2026-04-01'); await new Promise((r) => setTimeout(r, 3)); }
    const alone = (await ann.books()).bank;
    expect(alone).toBe(500);
    await ann.share(true);
    await agree({ bank: alone }, ann, bob);
  });
  it('thousands of entries arrive whole', async () => {
    ann.enter();
    await ann.db.journalEntries.bulkAdd(Array.from({ length: 6200 }, (_, i) => ({ entryDate: '2026-01-01', reference: `R${i}`, memo: 'Sale', debitAccount: ann.vat.ACCOUNTS.bank, creditAccount: ann.vat.ACCOUNTS.sales, amount: 1, reconciled: true, createdAt: `2026-01-01T00:00:00.${String(i % 1000).padStart(3, '0')}Z`, vatCode: 'zero' })) as any);
    await ann.share(true);
    await ann.sync(); await bob.sync(); await bob.sync();
    expect(await bob.count()).toBe(6200);
  }, 60_000);
});

it('two people making the same edit keep it filed as what it is, also for someone new', async () => {
  ann.enter(); await ann.db.table('procurementVendors').put({ id: 'v1', name: 'Mill', recordedAt: 'x' });
  await settle(ann, bob);
  for (const d of [ann, bob]) { d.enter(); await d.db.table('procurementVendors').update('v1', { name: 'Mill Ltd', updatedAt: d === ann ? '1' : '2' }); }
  await settle(ann, bob);
  const types = [...shared.cloud.spaces.get('co').files.values()].flatMap((f: any) => JSON.parse(f.body).changes).map((c: any) => c.entityType);
  expect(new Set(types.filter((t: string) => t !== 'deviceCan'))).toEqual(new Set(['vendor'])); // deviceCan only says which version a computer has
});

describe('random work on three laptops', () => {
  const seeds = Number(process.env.LEDGER_SEEDS || 4), from = Number(process.env.LEDGER_FROM || 1);
  it.each(Array.from({ length: seeds }, (_, i) => i + from))('run %i: the ledger matches the invoices to the penny everywhere', async (seed) => {
    let x = seed * 7919;
    const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
    const ds = [ann, bob, await device('cat')];
    await ann.share(true);
    await settle(...ds);
    let made = 0, day = 1;
    for (let step = 0; step < 45; step++) {
      const d = ds[rnd(3)];
      d.enter();
      const all = await d.db.invoices.toArray();
      const open = all.filter((i) => ['issued', 'sent', 'part_paid'].includes(i.status));
      const some = <T,>(l: T[]) => l[rnd(l.length)];
      const op = rnd(10);
      try {
        if (op < 2) await d.draft(`i${++made}`, 10 + rnd(500) + rnd(100) / 100);
        else if (op < 4 && all.length) await d.issue(some(all).id);
        else if (op < 6 && open.length) { const i = some(open), left = d.invoicing.invoiceTotals(i).balance; await d.pay(i.id, rnd(2) ? left : Math.max(0.01, Math.round(left * 40) / 100), `2026-12-${String((day++ % 28) + 1).padStart(2, '0')}`); }
        else if (op === 6 && open.length) await d.inv.voidInvoice(some(open).id);
        else if (op === 7 && open.length) {
          const i = some(open), line = { date: '2026-12-10', description: `BGC ${i.number}`, amount: d.invoicing.invoiceTotals(i).balance, type: 'CREDIT' as const, fingerprint: `ofx:${i.number}-${d.invoicing.invoiceTotals(i).balance}` };
          for (const e of rnd(2) ? [d] : [d, ds[rnd(3)]]) { e.enter(); await e.bank.importBankLines([line]); await e.bank.autoMatch('invoice'); }
        } else if (op === 8) shared.cloud.failReads = rnd(4);
        else await d.team.runTeamSyncNow();
      } catch { /* refused here (already paid, more than is owed): fine */ }
    }
    shared.cloud.failReads = 0;
    for (let round = 0; round < 12; round++) {
      await settle(...ds);
      ann.enter();
      const clash = ann.team.teamSyncStatus().conflicts[0];
      if (!clash) break;
      const vs = [clash, ...clash.conflicts];
      await ann.team.resolveConflict(clash.id, vs[rnd(vs.length)].version, !!rnd(2));
    }
    await agree({}, ...ds);
    for (const d of ds) {
      d.enter();
      const invoices = await d.db.invoices.toArray(), b = await d.books(), p = (n: number) => Math.round(n * 100) || 0;
      const live = invoices.filter((i) => i.status !== 'draft' && i.status !== 'void').map((i) => ({ ...d.invoicing.invoiceTotals(i), i }));
      const sum = (f: (t: (typeof live)[number]) => number) => live.reduce((a, t) => a + p(f(t)), 0) || 0;
      expect({ sales: p(b.sales), vat: p(b.box1), bank: p(b.bank), debtors: p(b.debtors) }).toEqual({ sales: sum((t) => t.net), vat: sum((t) => t.vat), bank: sum((t) => t.paid), debtors: sum((t) => t.gross - t.paid) });
    }
  }, 60_000);
});
