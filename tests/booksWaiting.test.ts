import { liveQuery } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postUnmatched, settleSupplierBill } from '../packages/storage/src/bankMatchStore';
import { booksWaiting, leaveOut, moveOntoInvoice, putInBooks } from '../packages/storage/src/booksWaiting';
import { creditEffect, creditPart, raiseCreditNote, refundsKnown } from '../packages/storage/src/creditNotes';
import { db } from '../packages/storage/src/db';
import { invoiceTotals, newDraft } from '../packages/storage/src/invoicing';
import { currentVatBasis, issueInvoice, leaveCashAccounting, payInvoice, voidInvoice } from '../packages/storage/src/invoiceStore';
import { localDocs } from '../packages/storage/src/localDocs';
import { markPaidFromBank, maybePaid, notThat } from '../packages/storage/src/paidFromBank';
import { posting } from '../packages/storage/src/postings';
import { settleLedger } from '../packages/storage/src/sync/ledgerSync';
import { closeTill, openTill, sell } from '../packages/storage/src/tillStore';

const kv = new Map<string, string>();
const ACME = { id: 1, name: 'Tess', company: 'Acme Test Ltd', email: 't@acme.test', accountNumber: 'ACC-1', syncId: 'c1', stage: 'Sales' } as any;
const scheme = (cash: boolean) => localDocs.setItem('biscuit_crm_hmrc_settings', JSON.stringify({ accountingScheme: cash ? 'Cash Accounting' : 'Standard Accrual' }));
beforeEach(async () => {
  kv.clear(); scheme(false);
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.contacts.put(ACME);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const line = (net: number, vatCode = 'standard') => ({ description: 'Work', quantity: 1, unitPrice: net, vatCode }) as any;
let n = 0;
const bill = async (lines: any[], over: object = {}) => {
  const d = { ...newDraft({ customerName: ACME.company, customerEmail: ACME.email, contactId: 1, contactSyncId: 'c1', lines }), id: `i${++n}`, ...over } as any;
  await db.invoices.put(d); return issueInvoice(d, { today: '2026-11-10' });
};
const pay = (id: string, amount: number, amountGBP = amount, date = '2026-11-20') => payInvoice(id, { date, amount, amountGBP, method: 'Bank transfer' } as any);
/** Each account, and each day's VAT, to the penny. */
const books = async () => {
  const b: Record<string, number> = {}, add = (k: string, p: number) => { b[k] = (b[k] || 0) + p; };
  for (const e of await db.journalEntries.toArray()) for (const [a, s] of [[e.debitAccount, 1], [e.creditAccount, -1]] as const) { add(a, s * Math.round(e.amount * 100)); if (/^2200/.test(a)) add(`${a} @${e.entryDate}`, s * Math.round(e.amount * 100)); }
  return Object.fromEntries(Object.entries(b).filter(([, v]) => v).sort());
};

const keys = async () => (await booksWaiting())!.waiting.map((w) => w.key);
const wipe = () => db.journalEntries.clear();

describe('what isn’t in the books', () => {
  it.each([['invoice', false], ['cash', true]])('random businesses on the %s basis: never a false alarm, and wiped books come back to the penny', async (_, cash) => {
    let exact = 0;
    for (let run = 0; run < 60; run++) {
      await Promise.all(db.tables.map((t) => t.clear())); await db.contacts.put(ACME); scheme(cash as boolean);
      let r = run * 7919 + 3; const rnd = (k: number) => (r = (r * 48271) % 2147483647) % k;
      const ids: string[] = [];
      for (let step = 0; step < 14; step++) {
        const what = rnd(7), id = ids[rnd(ids.length || 1)], inv = id ? await db.invoices.get(id) : undefined;
        try {
          if (what < 2 || !inv) ids.push((await bill(Array.from({ length: 1 + rnd(3) }, () => line((rnd(90000) + 1) / 100, ['standard', 'zero', 'reduced', 'exempt'][rnd(4)])), rnd(5) ? {} : { currency: 'EUR', fxRate: 0.8 + rnd(10) / 100 })).id);
          else if (what < 5) { const left = invoiceTotals(inv).balance; if (left > 0 && inv.status !== 'void') { const a = rnd(2) ? left : Math.max(0.01, Math.round(left * (rnd(90) + 5)) / 100); await pay(inv.id, a, inv.currency === 'GBP' ? a : Math.round(a * (70 + rnd(30))) / 100, `2026-11-${10 + rnd(18)}`); } }
          else if (what === 5) await voidInvoice(inv.id, '2026-11-25');
          else await raiseCreditNote({ contact: ACME, parts: [creditPart((rnd(9000) + 1) / 100, 'standard')], reason: 'Goodwill', by: 'Ann', invoiceNumber: inv.number, date: `2026-11-${10 + rnd(18)}` });
        } catch (e) { if (!/payments or credits|too much|left to refund|instead/.test(String(e))) throw e; }
      }
      expect(await keys(), `run ${run}`).toEqual([]);
      const before = await books();
      await wipe();
      const missing = await keys(); if (Object.keys(before).length) expect(missing.length).toBeGreaterThan(0);
      expect(await putInBooks(missing)).toBe(missing.length);
      // A voided sale that never got in comes to nothing, which is what it came to before, except on the day.
      const day = (b: Record<string, number>) => Object.fromEntries(Object.entries(b).filter(([k]) => !/ @/.test(k)));
      expect(day(await books()), `run ${run}`).toEqual(day(before));
      if (!(await db.invoices.toArray()).some((i) => i.status === 'void')) { exact++; expect(await books(), `run ${run}`).toEqual(before); }
      expect(await keys()).toEqual([]); expect(await putInBooks(missing)).toBe(0);
    }
    expect(exact).toBeGreaterThan(5);
  }, 120_000);

  it('a payment on its own, when the sale is in', async () => {
    const a = await bill([line(100)]), before = await db.journalEntries.toArray(); await pay(a.id, 120);
    const after = await books(); await wipe(); await db.journalEntries.bulkAdd(before);
    const { waiting } = (await booksWaiting())!;
    expect(waiting).toMatchObject([{ kind: 'payment', date: '2026-11-20', amount: 120 }]); expect(waiting[0].what).toContain(a.number);
    await putInBooks([waiting[0].key]); expect(await books()).toEqual(after);
  });
  it('shows exactly what would go in, before it does', async () => {
    const a = await bill([line(100), line(50, 'zero')]); await pay(a.id, 170); await wipe();
    const seen = (await booksWaiting())!; expect(seen.basis).toBe('invoice');
    expect(seen.waiting.map((w) => [w.kind, w.vat])).toEqual([['sale', 20], ['payment', 0]]);
    await putInBooks(seen.waiting.map((w) => w.key));
    const row = (l: { debit: string; credit: string; amount: number }) => `${l.debit}|${l.credit}|${l.amount}`;
    expect(seen.waiting.flatMap((w) => w.lines.map(row)).sort()).toEqual((await db.journalEntries.toArray()).map((e) => row({ debit: e.debitAccount, credit: e.creditAccount, amount: e.amount })).sort());
  });
  it('on cash accounting, the VAT comes with the payment', async () => {
    scheme(true); const a = await bill([line(100)]); await pay(a.id, 60); await wipe();
    const seen = (await booksWaiting())!; expect(seen.basis).toBe('cash'); expect(seen.waiting.map((w) => [w.kind, w.vat])).toEqual([['payment', 10]]);
  });
  it('says when the same money may be in already', async () => {
    const a = await bill([line(100)]), sale = await db.journalEntries.toArray(); await pay(a.id, 120); await wipe(); await db.journalEntries.bulkAdd(sale);
    const bank = (entryDate: string, amount: number) => db.journalEntries.add({ entryDate, reference: 'BANK', debitAccount: '1200 Bank Account', creditAccount: '4000 Sales Revenue', amount, memo: 'FASTER PAYMENT', createdAt: 1 } as any);
    const like = async () => (await booksWaiting())!.waiting.find((w) => w.kind === 'payment')?.like;
    await bank('2026-11-20', 119.99); await bank('2026-11-28', 120); expect(await like()).toBeUndefined();
    await bank('2026-11-22', 120); expect(await like()).toBe('BANK, FASTER PAYMENT|2026-11-22');
  });
  it('warns on the sale too, if its money went in as a sale', async () => {
    const a = await bill([line(100)]), b = await bill([line(300)]); await pay(a.id, 120); await pay(b.id, 360); await wipe();
    await db.journalEntries.add({ entryDate: '2026-11-21', reference: 'BANK', debitAccount: '1200 Bank Account', creditAccount: '4000 Sales Revenue', amount: 120, memo: 'ACME', createdAt: 1 } as any);
    const seen = (await booksWaiting())!.waiting, of = (n: string) => seen.filter((w) => w.what.startsWith(n)).map((w) => [w.kind, w.like, !!w.asSale]);
    expect(of(a.number)).toEqual([['sale', 'BANK, ACME|2026-11-21', true], ['payment', 'BANK, ACME|2026-11-21', true]]);
    expect(of(b.number)).toEqual([['sale', undefined, false], ['payment', undefined, false]]);
  });
  const line2 = (amount = 960, over: object = {}) => ({ date: '2026-11-21', description: 'ACME FASTER PAYMENT', type: 'CREDIT', amount, status: 'PENDING', ...over }) as any;
  const fromBank = async (code: string, amount = 960) => { const id = await db.bankLines.add(line2(amount)) as number; await postUnmatched(id, code as any); return id; };
  it.each(['standard', 'outside_scope', 'zero'])('moves bank money onto its invoice, whatever VAT it went in with: %s', async (code) => {
    const a = await bill([line(800)]); await pay(a.id, 960); const right = await books(); await wipe();
    const id = await fromBank(code); const w = (await booksWaiting())!.waiting; expect(w.map((x) => x.move?.key)).toEqual([w[1].key, w[1].key]);
    expect(w[0].move!.vat).toBe(code === 'standard' ? 160 : 0);
    expect(await moveOntoInvoice(w[1].key)).toBe(2); expect(await books()).toEqual(right);
    expect((await booksWaiting())!.waiting).toEqual([]); expect(await moveOntoInvoice(w[1].key)).toBe(0); expect(await books()).toEqual(right);
    expect((await db.bankLines.get(id))!.matchedTo).toMatchObject({ kind: 'invoice', id: a.id });
    // Team sync tidies the ledger by its own rules, and must leave this alone.
    expect(await settleLedger(new Set())).toBe(0); expect(await books()).toEqual(right);
  });
  it.each([true, false])('the list on the screen keeps up, whether or not a VAT scheme has been chosen: %s', async (chosen) => {
    if (!chosen) localDocs.setItem('biscuit_crm_hmrc_settings', '{}');
    const a = await bill([line(100)]); await wipe(); const seen: number[] = [];
    const sub = liveQuery(() => booksWaiting()).subscribe((w) => { seen.push(w!.waiting.length); });
    await vi.waitFor(() => expect(seen.at(-1)).toBe(1)); await putInBooks([`issue:${a.id}`]);
    await vi.waitFor(() => expect(seen.at(-1)).toBe(0)); sub.unsubscribe();
  });
  it('one bank receipt doesn’t move a business onto cash accounting', async () => {
    localDocs.setItem('biscuit_crm_hmrc_settings', '{}'); expect(await currentVatBasis()).toBe('invoice');
    await fromBank('standard'); expect(await currentVatBasis()).toBe('invoice');
    const a = await bill([line(100)]); expect((await db.journalEntries.toArray()).filter((e) => e.reference === a.number)).toHaveLength(2);
  });
  it('moves one part payment, and leaves the other to be done', async () => {
    const a = await bill([line(800)]); await pay(a.id, 480); await pay(a.id, 480, 480, '2026-11-29'); const right = await books(); await wipe();
    await fromBank('standard', 480); const w = (await booksWaiting())!.waiting; expect(w.map((x) => !!x.move)).toEqual([true, true, false]);
    await moveOntoInvoice(w[1].key); const rest = (await booksWaiting())!.waiting; expect(rest.map((x) => [x.kind, x.date, !!x.like])).toEqual([['payment', '2026-11-29', false]]);
    await putInBooks([rest[0].key]); expect(await books()).toEqual(right);
  });
  it('moves it when the sale is in already, and on cash accounting', async () => {
    const a = await bill([line(800)]), sale = await db.journalEntries.toArray(); await pay(a.id, 960); const right = await books(); await wipe(); await db.journalEntries.bulkAdd(sale);
    await fromBank('standard'); const w = (await booksWaiting())!.waiting; expect(await moveOntoInvoice(w[0].key)).toBe(1); expect(await books()).toEqual(right);
    await Promise.all([db.journalEntries.clear(), db.bankLines.clear(), db.invoices.clear()]); scheme(true);
    const b = await bill([line(800)]); await pay(b.id, 960); const cash = await books(); await wipe();
    await fromBank('outside_scope'); const c = (await booksWaiting())!.waiting; expect(c).toHaveLength(1); await moveOntoInvoice(c[0].key); expect(await books()).toEqual(cash);
  });
  it('won’t move money that didn’t come from a bank line, or that’s gone', async () => {
    const a = await bill([line(800)]); await pay(a.id, 960); await wipe();
    await db.journalEntries.bulkAdd(posting([{ entryDate: '2026-11-21', reference: 'TILL', memo: 'Takings', debitAccount: '1200 Bank Current Account', creditAccount: '4000 Sales Revenue', amount: 960, reconciled: false, createdAt: 'x' }], 'till:1:sales') as any);
    const w = (await booksWaiting())!.waiting; expect(w.map((x) => [!!x.asSale, !!x.move])).toEqual([[true, false], [true, false]]);
    const before = await books(); await expect(moveOntoInvoice(w[1].key)).rejects.toThrow('Look again'); expect(await books()).toEqual(before);
  });
  it('comes right once the accountant has moved the money: the sale goes in, and the payment stays out', async () => {
    const a = await bill([line(800)]); await pay(a.id, 960); const right = await books(); await wipe();
    const at = { entryDate: '2026-11-21', createdAt: 1, amount: 960 } as any, bank = Object.keys(right).find((k) => k.startsWith('12'))!, owed = '1100 Trade Debtors', sales = Object.keys(right).find((k) => k.startsWith('4'))!;
    await db.journalEntries.bulkAdd([{ ...at, reference: 'BANK', memo: 'ACME', debitAccount: bank, creditAccount: sales }, { ...at, reference: 'ACCOUNTANT', memo: 'Moved', debitAccount: sales, creditAccount: owed }]);
    const sale = (await booksWaiting())!.waiting.find((w) => w.kind === 'sale')!; await putInBooks([sale.key]); expect(await books()).toEqual(right);
  });
  it('money taken off another bill isn’t a sale', async () => {
    const a = await bill([line(100)]); await pay(a.id, 120); await wipe();
    await db.journalEntries.add({ entryDate: '2026-11-21', reference: 'BANK', debitAccount: '1200 Bank Account', creditAccount: '1100 Trade Debtors', amount: 120, memo: 'ACME', createdAt: 1 } as any);
    expect((await booksWaiting())!.waiting.map((w) => [w.kind, !!w.like, !!w.asSale])).toEqual([['sale', false, false], ['payment', true, false]]);
  });
  it('another invoice’s payment for the same amount isn’t this one', async () => {
    const a = await bill([line(100)]), b = await bill([line(100)]); await pay(b.id, 120); const others = await db.journalEntries.toArray(); await pay(a.id, 120);
    await wipe(); await db.journalEntries.bulkAdd(others.filter((e) => e.reference === b.number));
    expect((await booksWaiting())!.waiting.map((w) => [w.kind, !!w.like])).toEqual([['sale', false], ['payment', false]]);
  });
  it('won’t put a payment in without its sale', async () => {
    const a = await bill([line(100)]); await pay(a.id, 120); await wipe();
    const [sale, paid] = await keys();
    await expect(putInBooks([paid])).rejects.toThrow(/Put the sale in as well/); expect(await db.journalEntries.count()).toBe(0);
    expect(await putInBooks([sale, paid])).toBe(2);
  });
  it('voids count from the day it was voided, not the last change', async () => {
    const a = await bill([line(100)]), sale = await db.journalEntries.toArray(); await voidInvoice(a.id, '2026-11-25');
    const after = await books(); await wipe(); await db.journalEntries.bulkAdd(sale);
    await db.invoices.update(a.id, { notes: 'x', updatedAt: '2027-03-01T00:00:00Z' });
    expect((await booksWaiting())!.waiting).toMatchObject([{ kind: 'void', date: '2026-11-25', amount: 120 }]);
    await putInBooks(await keys()); expect(await books()).toEqual(after);
  });
  it('credit notes count from the day chosen for them, once each', async () => {
    const a = await bill([line(100)]); await pay(a.id, 120);
    const had = await db.journalEntries.toArray();
    for (const d of ['2026-11-21', '2026-11-22']) await raiseCreditNote({ contact: ACME, parts: [creditPart(10, 'standard')], reason: 'Late', by: 'Ann', invoiceNumber: a.number, date: d });
    const after = await books(); await wipe(); await db.journalEntries.bulkAdd(had);
    expect((await booksWaiting())!.waiting.map((w) => [w.kind, w.date, w.amount])).toEqual([['credit', '2026-11-21', 12], ['credit', '2026-11-22', 12]]);
    await putInBooks(await keys()); expect(await books()).toEqual(after);
  });
  it('a till’s day', async () => {
    const t = await openTill({ till: 'Till 1', float: 50, from: 'bank', by: 'Ann' });
    await sell({ id: 'a', shiftId: t.id, lines: [{ id: 'l1', name: 'Mug', quantity: 2, each: 6, code: 'outside_scope' }], card: 0, given: 20, by: 'Ann' } as any);
    const inIt = 50 + 12; await closeTill(t.id, { counted: inIt, banked: 11, note: '', by: 'Ann' });
    expect(await keys()).toEqual([]);
    const after = await books(), ids = (await db.journalEntries.toArray()).map((e) => e.posting).sort(); await wipe();
    await putInBooks(await keys()); expect(await books()).toEqual(after); expect((await db.journalEntries.toArray()).map((e) => e.posting).sort()).toEqual(ids);
  });
});

describe('what it leaves alone', () => {
  it('invoices moved from another system, and what was paid there', async () => {
    const at = { status: 'part_paid', importedFrom: 'xero', issueDate: '2026-01-05', number: 'X-1' };
    await db.invoices.put({ ...newDraft({ customerName: 'Old', customerEmail: '', lines: [line(100)] }), id: 'x1', ...at, payments: [{ id: 'p0', date: '2026-01-09', amount: 20, amountGBP: 20, method: 'Paid before moving to Biscuit' }] } as any);
    expect(await keys()).toEqual([]);
    await pay('x1', 100); expect(await keys()).toEqual([]); await wipe();
    expect(await keys()).toHaveLength(1); // only what was paid here
  });
  it('drafts, and sales on cash accounting until they’re paid', async () => {
    await db.invoices.put({ ...newDraft({ customerName: 'D', customerEmail: '', lines: [line(5)] }), id: 'd1' } as any);
    scheme(true); await bill([line(100)]); expect(await keys()).toEqual([]);
  });
  it('sales that cash accounting has already counted, after changing scheme', async () => {
    scheme(true);
    const paid = await bill([line(100)]), part = await bill([line(200)]); await pay(paid.id, 120); await pay(part.id, 60);
    await raiseCreditNote({ contact: ACME, parts: [creditPart(10, 'standard')], reason: 'Late', by: 'Ann', invoiceNumber: part.number });
    await leaveCashAccounting('2026-11-30'); scheme(false);
    expect((await currentVatBasis())).toBe('invoice');
    expect(await keys()).toEqual([]);
    // Credit given since then does count.
    await new Promise((r) => setTimeout(r, 5));
    await raiseCreditNote({ contact: ACME, parts: [creditPart(5, 'standard')], reason: 'Later', by: 'Ann', invoiceNumber: part.number });
    const after = await books(); expect(await keys()).toEqual([]);
    for (const e of await db.journalEntries.toArray()) if (e.source?.startsWith('credit:')) await db.journalEntries.delete(e.id!);
    expect((await booksWaiting())!.waiting).toMatchObject([{ kind: 'credit', amount: 6 }]); await putInBooks(await keys()); expect(await books()).toEqual(after);
  });
  it('credit on a sale that cash accounting never counted', async () => {
    scheme(true); const a = await bill([line(100)]); await raiseCreditNote({ contact: ACME, parts: [creditPart(10, 'standard')], reason: 'Late', by: 'Ann', invoiceNumber: a.number }); scheme(false);
    expect((await booksWaiting())!.waiting.map((w) => w.kind)).toEqual(['sale', 'credit']); // together, or not at all
    await leaveOut([(await keys())[0]]); await expect(putInBooks(await keys())).rejects.toThrow(/Put the sale in as well/);
  });
  it('the sale itself, when it was counted on issue and the scheme is cash now', async () => {
    const a = await bill([line(100)]); scheme(true); await pay(a.id, 120); const after = await books();
    for (const e of await db.journalEntries.toArray()) if (e.source?.startsWith('pay:')) await db.journalEntries.delete(e.id!);
    await putInBooks(await keys()); expect(await books()).toEqual(after);
  });
  it('anything with an older entry that might be the one', async () => {
    const a = await bill([line(100)]); await pay(a.id, 120);
    for (const e of await db.journalEntries.toArray()) await db.journalEntries.update(e.id!, { source: undefined, posting: undefined } as any);
    expect(await keys()).toEqual([]);
  });
  it('something that was put in and cancelled since', async () => {
    const a = await bill([line(100)]); await pay(a.id, 120);
    const p = (await db.journalEntries.toArray()).filter((e) => e.source?.startsWith('pay:'));
    await db.journalEntries.bulkAdd(p.map(({ id: _, ...e }) => ({ ...e, debitAccount: e.creditAccount, creditAccount: e.debitAccount, source: 'undo', posting: `undo-0-${e.posting}`, undoes: e.posting })) as any);
    expect(await keys()).toEqual([]);
  });
  it('what somebody’s left out, until they bring it back', async () => {
    await bill([line(100)]); await wipe(); const k = await keys();
    await leaveOut(k); expect(await booksWaiting()).toMatchObject({ waiting: [], left: [{ key: k[0] }] });
    await leaveOut(k, false); expect(await keys()).toEqual(k);
  });
  it('says nothing in a team that doesn’t share its accounts', async () => {
    await bill([line(100)]); await wipe(); kv.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'folder', spaceId: 's', spaceName: 'S' }));
    expect(await booksWaiting()).toBeNull(); await expect(putInBooks(['issue:i1'])).rejects.toThrow(/doesn’t have all of the books/);
  });
});

describe('refunds and claims', () => {
  const refunded = async () => { const a = await bill([line(100)]); await pay(a.id, 120); return (await raiseCreditNote({ contact: ACME, parts: [creditPart(100, 'standard')], reason: 'Returned', by: 'Ann', invoiceNumber: a.number })).note; };
  const money = () => db.table('financialTransactions').toArray();
  it('a refund that’s missing from the bills comes back the same, and can be paid once', async () => {
    const note = await refunded(), [was] = await money(); await db.table('financialTransactions').clear();
    expect((await booksWaiting())!.waiting).toMatchObject([{ kind: 'refund', amount: 120 }]);
    await putInBooks(await keys()); const [now] = await money();
    expect({ ...now, recordedAt: 0 }).toEqual({ ...was, recordedAt: 0 }); expect(now.id).toBe(`refund-${note.id}`);
    await settleSupplierBill(now.id, '2026-11-28', 'invoice', {}); expect(await keys()).toEqual([]); expect((await books())['1100 - Accounts Receivable'] ?? 0).toBe(0);
  });
  it('nobody’s refunded twice, even if this computer can’t see the first one', async () => {
    await refunded(); await db.table('financialTransactions').clear();
    await expect(raiseCreditNote({ contact: ACME, parts: [creditPart(100, 'standard')], reason: 'Returned', by: 'Bob' })).rejects.toThrow(/left to refund/);
    const known = refundsKnown(await db.table('creditNotes').toArray() as any, []);
    expect(creditEffect(ACME, await db.invoices.toArray(), known, 120).tooMuch).toBe(120);
    expect(creditEffect({ ...ACME, id: 2, syncId: 'c2' }, [], known, 0).tooMuch).toBe(0); // somebody else with the same name
  });
  it('counts a refund once when it can see it both ways', async () => { await refunded(); expect(refundsKnown(await db.table('creditNotes').toArray() as any, await money())).toHaveLength(1); });
  it('an approved claim with nothing to pay', async () => {
    await db.expenseClaims.put({ id: 'e1', number: 'EXP-1', employeeId: 1, employeeName: 'Sam', title: 'Trip', status: 'approved', lines: [], decidedAt: '2026-11-20T09:00:00Z', createdAt: '', updatedAt: '' } as any);
    expect((await booksWaiting())!.waiting).toMatchObject([{ key: 'exp-e1', kind: 'claim', date: '2026-11-20' }]);
    await putInBooks(await keys()); expect(await money()).toMatchObject([{ id: 'exp-e1', syncId: 'exp-e1', claimId: 'e1', status: 'Pending' }]); expect(await keys()).toEqual([]);
  });
});

describe('an invoice the bank may have paid already', () => {
  const bank = async (amount: number, description = 'FASTER PAYMENT', date = '2026-11-21', code = 'standard') => { const id = await db.bankLines.add({ date, description, type: 'CREDIT', amount, status: 'PENDING' } as any) as number; await postUnmatched(id, code as any); return id; };
  it.each(['standard', 'outside_scope'])('is spotted, and put right to the penny: %s', async (code) => {
    const a = await bill([line(800)]); await pay(a.id, 960, 960, '2026-11-21'); const right = await books();
    await Promise.all([db.invoices.clear(), db.journalEntries.clear()]);
    const b = await bill([line(800)]), id = await bank(960, 'FASTER PAYMENT', '2026-11-21', code), [m] = await maybePaid();
    expect([m.invoiceId, m.amount, m.date]).toEqual([b.id, 960, '2026-11-21']); expect((await booksWaiting())!.waiting).toEqual([]);
    await markPaidFromBank(m.key); expect(await books()).toEqual(right);
    expect((await db.invoices.get(b.id))!.status).toBe('paid'); expect((await db.bankLines.get(id))!.matchedTo).toMatchObject({ kind: 'invoice', id: b.id });
    expect(await maybePaid()).toEqual([]); expect((await booksWaiting())!.waiting).toEqual([]); await expect(markPaidFromBank(m.key)).rejects.toThrow('Look again');
    expect(await settleLedger(new Set())).toBe(0); expect(await books()).toEqual(right);
  });
  it('isn’t guessed at when it could be either of two, unless the bank names one', async () => {
    const a = await bill([line(100)]), b = await bill([line(100)]); await bank(120); expect(await maybePaid()).toEqual([]);
    await bank(120, `REF ${b.number.replace(/-/g, '')}`); expect((await maybePaid()).map((m) => m.number)).toEqual([b.number]); expect(a.number).not.toBe(b.number);
  });
  it('is left alone if it’s another amount, came before the invoice, or somebody’s said it’s different', async () => {
    await bill([line(100)]); await bank(119); await bank(120, 'ACME', '2026-11-09'); expect(await maybePaid()).toEqual([]);
    await bank(120, 'ACME'); const [m] = await maybePaid(); await notThat(m.key); expect(await maybePaid()).toEqual([]);
  });
});
