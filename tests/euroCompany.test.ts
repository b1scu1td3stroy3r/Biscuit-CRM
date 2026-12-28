// A company that keeps its books in euros. The module that says which currency is read
// once, as the page loads, so each test loads everything afresh.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail } from '../packages/storage/src/contract/types';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ store: null as any }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return shared.store; } } }));

const saved = new Map<string, string>();
/** A new page, with this browser's settings and records as they are. */
const page = async () => { vi.resetModules(); const { db } = await import('../packages/storage/src/db'); await db.open(); return db; };
/** A browser that has never been used. */
const fresh = async (currency = 'EUR') => {
  saved.clear(); if (currency !== 'GBP') saved.set('biscuit_home_currency', currency);
  vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = new IDBFactory() as any);
  return page();
};
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k), get length() { return saved.size; }, key: (i: number) => [...saved.keys()][i] ?? null }); });
const who = { customerName: 'Café Nord', customerEmail: 'a@example.com' };
const line = (unitPrice: number, vatCode: any) => ({ description: 'Work', quantity: 1, unitPrice, vatCode });
const sum = (es: any[], a: string, side: 'debitAccount' | 'creditAccount') => es.filter((e) => e[side].startsWith(a)).reduce((t, e) => Math.round((t + e.amount) * 100) / 100, 0);

describe('invoices', () => {
  it('are in euros without anyone choosing, with no tax, and are sales', async () => {
    await fresh();
    const { newDraft, issue, invoiceTotals, postingsForIssue, postingsForPayment, startingVat, invoiceProblems } = await import('../packages/storage/src/invoicing');
    expect(startingVat({ vatNumber: 'GB123456789' })).toBe('exempt');
    // Even with a UK rate on the line, from an old quote or a stock item.
    const inv = issue(newDraft({ ...who, lines: [line(100, 'standard'), line(50, startingVat({}))] }), [], '2026-12-28');
    expect([inv.currency, inv.fxRate, invoiceProblems(inv)]).toEqual(['EUR', 1, []]);
    expect(invoiceTotals(inv)).toMatchObject({ net: 150, vat: 0, gross: 150, grossGBP: 150 });
    const es = postingsForIssue(inv);
    expect([sum(es, '4000', 'creditAccount'), sum(es, '2200', 'creditAccount'), sum(es, '1100', 'debitAccount')]).toEqual([150, 0, 150]);
    const p = { id: 'p', date: '2026-12-29', amount: 150, amountGBP: 150, method: 'Bank transfer' };
    const paid = postingsForPayment({ ...inv, payments: [p] }, p, 'invoice');
    expect([sum(paid, '1200', 'debitAccount'), sum(paid, '7900', 'debitAccount'), sum(paid, '7900', 'creditAccount')]).toEqual([150, 0, 0]);
  });

  it('in pounds are the foreign ones, and need a rate', async () => {
    await fresh();
    const { newDraft, issue, invoiceTotals, postingsForIssue, postingsForPayment, invoiceProblems } = await import('../packages/storage/src/invoicing');
    const d = { ...newDraft({ ...who, currency: 'GBP', lines: [line(100, 'exempt')] }), fxRate: 0 };
    expect(invoiceProblems(d)).toEqual(['Enter the GBP to EUR rate.']);
    const inv = issue({ ...d, fxRate: 1.15 }, [], '2026-12-28');
    expect([inv.fxRate, invoiceTotals(inv).grossGBP, sum(postingsForIssue(inv), '4000', 'creditAccount')]).toEqual([1.15, 115, 115]);
    const p = { id: 'p', date: '2026-12-29', amount: 100, amountGBP: 113, method: 'Bank transfer' };
    const paid = postingsForPayment({ ...inv, payments: [p] }, p, 'invoice');
    expect([sum(paid, '1200', 'debitAccount'), sum(paid, '7900', 'debitAccount')]).toEqual([113, 2]);
  });

  it('say nothing about UK VAT or sterling when printed', async () => {
    await fresh();
    const { rateFor, VAT_CODES, splitGross } = await import('../packages/storage/src/vat');
    expect(VAT_CODES.map((c) => [c.code, c.rate])).toEqual([['exempt', 0], ['outside_scope', 0]]);
    expect([rateFor('standard'), rateFor('reduced'), splitGross(120, 'standard').vat]).toEqual([0, 0, 0]);
  });
});

describe('bills, bank lines and expenses', () => {
  it('book tax that was typed in as part of the cost, never to a VAT account', async () => {
    await fresh();
    const { postingsForPurchaseInvoice, postingsForSale, postingsForCreditNote, postingsForBankLine } = await import('../packages/storage/src/vat');
    const { billPostings } = await import('../packages/storage/src/supplierBills');
    const { expensePostings } = await import('../packages/storage/src/expenses');
    const d = { date: '2026-12-28', reference: 'R', memo: 'm', net: 100, vat: 23 };
    const all = [
      ...postingsForPurchaseInvoice({ ...d, code: 'standard' }), ...postingsForSale({ ...d, code: 'standard' }), ...postingsForCreditNote({ ...d, code: 'standard' }),
      ...billPostings({ id: 'b', counterparty: 'S', netAmount: 100, vatAmount: 23, grossAmount: 123, vatCode: 'standard' } as any, '2026-12-28'),
      ...billPostings({ id: 'b', counterparty: 'S', netAmount: 100, vatAmount: 0, grossAmount: 100, vatCode: 'standard', reverseCharge: 'abroad' } as any, '2026-12-28'),
      ...postingsForBankLine({ date: '2026-12-28', description: 'x', amount: 120, type: 'DEBIT' }, 'exempt', 'R'),
      ...postingsForBankLine({ date: '2026-12-28', description: 'x', amount: 120, type: 'CREDIT' }, 'exempt', 'R'),
      ...expensePostings([{ account: '7400 Travel', memo: 'm', gross: 12, vat: 2 } as any], 'E', '2026-12-28', false),
    ];
    expect(all.filter((e) => /^220/.test(e.debitAccount!) || /^220/.test(e.creditAccount!))).toEqual([]);
    expect(sum(postingsForPurchaseInvoice({ ...d, code: 'standard' }), '5000', 'debitAccount')).toBe(123);
    expect(expensePostings([{ account: '7400 Travel', memo: 'm', gross: 12, vat: 2 } as any], 'E', '2026-12-28', false)).toMatchObject([{ amount: 12, vatCode: 'exempt' }]);
    // "No tax" is ordinary trade, not something outside the scope of VAT.
    expect(postingsForBankLine({ date: '', description: 'x', amount: 120, type: 'CREDIT' }, 'exempt', 'R')[0].creditAccount).toMatch(/^4000/);
    expect(all.some((e) => /^(8000|4900)/.test(e.debitAccount! + e.creditAccount!))).toBe(false);
  });

  it('a bank line is matched on the exact euros owed, and a pounds invoice only on about', async () => {
    await fresh();
    const { isForeign } = await import('../packages/storage/src/supplierBills');
    expect([isForeign({}), isForeign({ currency: 'EUR' }), isForeign({ currency: 'GBP' })]).toEqual([false, false, true]);
  });
});

describe('what only works in pounds', () => {
  it('refuses, in words, and doesn’t send anything', async () => {
    await fresh();
    const send = vi.fn();
    const { connectPortal } = await import('../packages/storage/src/portalClient');
    await expect(connectPortal('https://p.example', 't', send as any)).rejects.toThrow(/customer portal only works for companies that keep their books in pounds/);
    const { canHaveLink } = await import('../packages/storage/src/payLinks');
    const { newDraft } = await import('../packages/storage/src/invoicing');
    expect(canHaveLink({ ...newDraft({ ...who, currency: 'GBP', lines: [line(100, 'exempt')] }), status: 'sent' })).toBe(false);
    const { cantCharge } = await import('../packages/storage/src/savedCards');
    expect(cantCharge(undefined, {} as any, '')).not.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
  it('a UK VAT number left over from before counts for nothing', async () => {
    const db = await fresh();
    await db.settings.put({ key: 'biscuit_invoice_settings', value: { company: { name: 'Nord', vatNumber: 'GB123456789' } }, updatedAt: '' } as any);
    const { loadInvoiceSettings } = await import('../packages/storage/src/invoiceSettings');
    const { chargesVat } = await import('../packages/storage/src/tillStore');
    expect([(await loadInvoiceSettings()).company.vatNumber || '', await chargesVat()]).toEqual(['', false]);
  });
});

describe('the rate', () => {
  it('is asked for in the company’s own currency', async () => {
    await fresh();
    const { fetchHomeRate } = await import('../packages/storage/src/invoiceSettings');
    const f = vi.fn(async (_: string) => new Response('{"rate":1.15}')); vi.stubGlobal('fetch', f);
    expect(await fetchHomeRate('GBP', '2026-12-01')).toBe(1.15);
    expect(f.mock.calls[0][0]).toBe('/api/fx?from=GBP&to=EUR&date=2026-12-01');
  });
  it('is read for the right pair, and pounds if nobody says', async () => {
    const { parseRate } = await import('../lib/fx');
    const body = [{ base: 'USD', quote: 'GBP', rate: 0.75 }, { base: 'USD', quote: 'EUR', rate: 0.9 }];
    expect([parseRate(body, 'USD'), parseRate(body, 'USD', 'EUR'), parseRate({ rates: { EUR: 0.9 } }, 'USD', 'EUR'), parseRate({ rates: { EUR: 0.9 } }, 'USD')]).toEqual([0.75, 0.9, 0.9, null]);
  });
});

describe('choosing it', () => {
  const store = () => import('../packages/storage/src/homeCurrencyStore');
  it('works until there’s an amount anywhere, then never', async () => {
    const db = await fresh('GBP');
    await (await store()).chooseHome('EUR');
    expect([saved.get('biscuit_home_currency'), ((await db.settings.get('biscuit_home_currency')) as any).value.currency]).toEqual(['EUR', 'EUR']);
    await expect((await store()).chooseHome('JPY')).rejects.toThrow(/can’t keep books/);
    await db.contacts.add({ name: 'A', dealValue: 0 } as any);
    expect(await (await store()).hasAmounts()).toBe(false);
    for (const [t, row] of [['contacts', { name: 'B', dealValue: 5 }], ['quotes', { id: 'q' }], ['inventory', { sku: 's', id: 's' }], ['journalEntries', { amount: 1 }]] as const) {
      const key = await db.table(t).add(row as any);
      await expect((await store()).chooseHome('USD')).rejects.toThrow(/already has amounts/);
      await db.table(t).delete(key);
    }
    await (await store()).chooseHome('USD');
    expect(saved.get('biscuit_home_currency')).toBe('USD');
  });
  it('every table with money in its rows is checked', async () => {
    const db = await fresh('GBP');
    const src = (await import('node:fs')).readFileSync('packages/storage/src/homeCurrencyStore.ts', 'utf8');
    for (const [, t] of src.matchAll(/'(\w+)'(?=[,\]])/g)) if (/^[a-z]/.test(t)) expect(db.tables.map((x) => x.name)).toContain(t);
  });

  it('follows a restored backup, either way, and loads the page again just once', async () => {
    let db = await fresh('GBP');
    await db.settings.put({ key: 'biscuit_home_currency', value: { currency: 'EUR' }, updatedAt: '' } as any); // a euro company's backup
    expect(await (await store()).settleHome()).toBe(true);
    db = await page();
    expect([(await import('../packages/storage/src/homeCurrency')).home(), await (await store()).settleHome()]).toEqual(['EUR', false]);
    await db.settings.clear(); await db.journalEntries.add({ amount: 1 } as any); // then one from a company in pounds
    expect(await (await store()).settleHome()).toBe(true);
    await page();
    expect([(await import('../packages/storage/src/homeCurrency')).home(), await (await store()).settleHome()]).toEqual(['GBP', false]);
  });
  it('a company just added keeps what was chosen, and one that can’t be kept doesn’t load for ever', async () => {
    const db = await fresh('EUR');
    expect(await (await store()).settleHome()).toBe(false);
    expect(((await db.settings.get('biscuit_home_currency')) as any).value.currency).toBe('EUR');
    await db.settings.put({ key: 'biscuit_home_currency', value: { currency: 'USD' }, updatedAt: '' } as any);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('blocked'); }, removeItem() {} });
    await page();
    expect(await (await store()).settleHome()).toBe(false);
  });
});

describe('a team', () => {
  const use = () => saved.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: 'x' }));
  const sync = async () => { const t = await import('../packages/storage/src/sync/teamSync'); await t.runTeamSyncNow(); return t.teamSyncStatus(); };
  const home = async () => (await import('../packages/storage/src/homeCurrency')).home();
  let cloud: MemoryCloud;
  const as = (u: string) => { shared.store = new MemoryLogStore(cloud, u); use(); };
  const files = () => [...cloud.spaces.get('co')!.files.keys()].length;
  beforeEach(() => { cloud = new MemoryCloud(); cloud.createSpace('co', 'Company', { ann: 'write', bob: 'write' }); });
  const customer = (name: string, dealValue = 0) => ({ name, email: `${name}@example.com`, accountNumber: name, stage: 'Lead', dealValue }) as any;

  it('a colleague joining takes the space’s currency before any record lands', async () => {
    let db = await fresh('EUR'); as('ann');
    await db.contacts.add(customer('Nord', 500));
    expect((await sync()).error).toBeNull();
    db = await fresh('GBP'); as('bob');
    expect((await sync()).error).toBeNull();
    expect([await home(), (await db.contacts.toArray()).map((c) => [c.name, c.dealValue])]).toEqual(['EUR', [['Nord', 500]]]);
    expect(((await db.settings.get('biscuit_home_currency')) as any).value.currency).toBe('EUR');
    await page(); use();
    expect([(await sync()).error, await home()]).toEqual([null, 'EUR']);
  });

  it.each([['EUR', 'GBP'], ['GBP', 'EUR'], ['EUR', 'USD']])('a %s space and a %s company with amounts share nothing, either way', async (space, mine) => {
    let db = await fresh(space); as('ann');
    await db.contacts.add(customer('Theirs', 500));
    expect((await sync()).error).toBeNull();
    const before = files();
    db = await fresh(mine); as('bob');
    await db.contacts.add(customer('Ours', 9));
    for (let i = 0; i < 2; i++) {
      expect((await sync()).error).toMatch(new RegExp(`keeps its books in ${space}, and this company keeps them in ${mine}`));
      expect([(await db.contacts.toArray()).map((c) => c.name), files(), await home()]).toEqual([['Ours'], before, mine]);
    }
  });

  it('a space from before this existed is in pounds, and carries on without a word', async () => {
    const db = await fresh('GBP'); as('ann');
    cloud.plant('co', 'old', 1, 'old@x', { format: 'biscuit-changes', formatVersion: 1, deviceId: 'old', seq: 1, createdAt: '', changes: [{ mutationId: 'm', entityType: 'contact', id: 'i', op: 'put', baseVersion: null, version: '001800000000000-000000-old', data: customer('Old', 1) }] });
    await db.contacts.add(customer('Mine', 2));
    expect((await sync()).error).toBeNull();
    expect((await db.contacts.toArray()).map((c) => c.name).sort()).toEqual(['Mine', 'Old']);
    const { value } = await new MemoryLogStore(cloud, 'bob').listBatches('co');
    for (const f of value!) expect(JSON.stringify((await new MemoryLogStore(cloud, 'bob').readBatch('co', f)).value)).not.toContain('homeCurrency');
  });

  it('interrupted before the space can say, it waits, and nothing lands as pounds', async () => {
    let db = await fresh('EUR'); as('ann');
    await db.contacts.add(customer('Nord', 500)); await sync();
    db = await fresh('GBP'); as('bob');
    const read = shared.store.readBatch.bind(shared.store);
    shared.store.readBatch = async () => fail('quota', 'Slow down (429)', { retryAfterMs: 1 });
    expect((await sync()).error).toMatch(/slow down/i);
    expect([await db.contacts.count(), await home()]).toEqual([0, 'GBP']);
    shared.store.readBatch = read; await new Promise((r) => setTimeout(r, 5));
    expect((await sync()).error).toBeNull();
    expect([await db.contacts.count(), await home()]).toEqual([1, 'EUR']);
  });

  it('someone changing the space’s currency later stops the sync instead of changing anyone’s books', async () => {
    const db = await fresh('EUR'); as('ann');
    await db.contacts.add(customer('Nord', 500)); await sync();
    cloud.plant('co', 'zed', 1, 'bob', { format: 'biscuit-changes', formatVersion: 1, deviceId: 'zed', seq: 1, createdAt: '', changes: [{ mutationId: 'z', entityType: 'homeCurrency', id: 'business-home-currency', op: 'put', baseVersion: null, version: '009000000000000-000000-zed', data: { currency: 'USD' } }] });
    const s = await sync();
    expect([/keeps its books in USD/.test(s.error || ''), await home()]).toEqual([true, 'EUR']);
  });
});

it('head office and the accountant are told the currency', async () => {
  const db = await fresh();
  await db.settings.put({ key: 'biscuit_invoice_settings', value: { company: { name: 'Nord' } }, updatedAt: '' } as any);
  await db.journalEntries.add({ entryDate: '2026-05-01', debitAccount: '1200 Bank', creditAccount: '4000 Sales', amount: 5 } as any);
  const g = await import('../packages/storage/src/groupFile'); await g.setGroupCode();
  expect((await g.buildTotals('2026-04-01', '2026-11-30')).currency).toBe('EUR');
  const a = await import('../packages/storage/src/accountantFile'); const { code } = await a.startSharing();
  const books = await a.openBooks(await a.seal('books', await a.buildBooks(4), code), code);
  expect(books.currency).toBe('EUR');
  const { currency: _, ...old } = await a.buildBooks(4);
  expect((await a.openBooks(await a.seal('books', old as any, code), code)).currency).toBe('GBP');
});
