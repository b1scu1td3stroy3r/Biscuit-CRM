import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settleSupplierBill } from '../packages/storage/src/bankMatchStore';
import { creditPart, raiseCreditNote } from '../packages/storage/src/creditNotes';
import { db } from '../packages/storage/src/db';
import { invoiceTotals, newDraft } from '../packages/storage/src/invoicing';
import { currentVatBasis, issueInvoice, leaveCashAccounting, payInvoice, voidInvoice } from '../packages/storage/src/invoiceStore';
import { localDocs } from '../packages/storage/src/localDocs';
import { loadMonthEnd, monthEndCsv } from '../packages/storage/src/monthEnd';
import { posting, SOURCE } from '../packages/storage/src/postings';
import { supplierBillPostings } from '../packages/storage/src/supplierBills';
import { closeTill, openTill, sell } from '../packages/storage/src/tillStore';

const kv = new Map<string, string>();
const ACME = { id: 1, name: 'Tess', company: 'Acme Test Ltd', email: 't@acme.test', accountNumber: 'ACC-1', syncId: 'c1', stage: 'Sales' } as any;
const scheme = (cash: boolean) => localDocs.setItem('biscuit_crm_hmrc_settings', JSON.stringify({ accountingScheme: cash ? 'Cash Accounting' : 'Standard Accrual' }));
const fresh = async (cash = false) => { await Promise.all(db.tables.map((t) => t.clear())); await db.contacts.put(ACME); scheme(cash); };
beforeEach(async () => {
  kv.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  await fresh();
});
afterEach(() => { vi.unstubAllGlobals(); });

let n = 0;
const line = (net: number, vatCode = 'standard') => ({ description: 'Work', quantity: 1, unitPrice: net, vatCode }) as any;
const sale = async (lines: any[], over: object = {}, day = '2026-11-10') => {
  const d = { ...newDraft({ customerName: ACME.company, customerEmail: ACME.email, contactId: 1, contactSyncId: 'c1', lines }), id: `i${++n}`, ...over } as any;
  await db.invoices.put(d); return issueInvoice(d, { today: day });
};
const pay = (id: string, amount: number, date = '2026-11-20', amountGBP = amount) => payInvoice(id, { date, amount, amountGBP, method: 'Bank transfer' } as any);
/** A supplier's bill, as Finance logs one. */
const bill = async (net: number, vat: number, date = '2026-11-12', over: object = {}) => {
  const tx = { id: `b${++n}`, type: 'outgoing', category: 'Supplier Payable', reference: `S-${n}`, invoiceNumber: `S-${n}`, counterparty: 'Timber Co', netAmount: net, vatAmount: vat, grossAmount: Math.round((net + vat) * 100) / 100, status: 'Pending', invoiceDate: date, timestamp: `${date}T09:00:00Z`, ...over } as any;
  await db.table('financialTransactions').put(tx);
  if ((await currentVatBasis()) === 'invoice') await db.journalEntries.bulkAdd(posting(await supplierBillPostings(tx, date), SOURCE.bill(tx.id)) as any);
  return tx.id as string;
};
const check = async (to = '2026-11-30', from = '2026-11-01') => (await loadMonthEnd(from, to))!;
const clean = (m: Awaited<ReturnType<typeof check>>) => ({ debtors: [m.debtors.difference, m.debtors.look, m.debtors.explained], creditors: [m.creditors.difference, m.creditors.look, m.creditors.explained] });
const NOTHING = { debtors: [0, [], []], creditors: [0, [], []] };

describe('the month-end check', () => {
  it.each([['invoice', false], ['cash', true]])('random businesses on the %s basis agree with their books on any day', async (_, cash) => {
    let owedSome = 0, caught = 0;
    for (let run = 0; run < 60; run++) {
      await fresh(cash as boolean);
      let r = run * 104729 + 11; const rnd = (k: number) => (r = (r * 48271) % 2147483647) % k;
      const day = () => `2026-11-${10 + rnd(18)}`;
      const ids: string[] = [], bills: string[] = [];
      for (let step = 0; step < 18; step++) {
        const what = rnd(10), id = ids[rnd(ids.length || 1)], inv = id ? await db.invoices.get(id) : undefined;
        try {
          if (what < 2 || !inv) ids.push((await sale(Array.from({ length: 1 + rnd(3) }, () => line((rnd(90000) + 1) / 100, ['standard', 'zero', 'reduced', 'exempt'][rnd(4)])), rnd(5) ? {} : { currency: 'EUR', fxRate: 0.8 + rnd(10) / 100 }, day())).id);
          else if (what < 5) { const left = invoiceTotals(inv).balance; if (left > 0 && inv.status !== 'void') { const a = rnd(2) ? left : Math.max(0.01, Math.round(left * (rnd(90) + 5)) / 100); await pay(inv.id, a, day(), inv.currency === 'GBP' ? a : Math.round(a * (70 + rnd(30))) / 100); } }
          else if (what === 5) { const d = day(); await voidInvoice(inv.id, d < inv.issueDate! ? inv.issueDate! : d); }
          else if (what === 6) await raiseCreditNote({ contact: ACME, parts: [creditPart((rnd(9000) + 1) / 100, 'standard')], reason: 'Goodwill', by: 'Ann', invoiceNumber: inv.number, date: day() });
          else if (what === 7) { const net = (rnd(50000) + 1) / 100; bills.push(await bill(net, rnd(2) ? Math.round(net * 20) / 100 : 0, day())); }
          else if (what === 8 && bills.length) await settleSupplierBill(bills[rnd(bills.length)], day(), await currentVatBasis());
          else { const due = (await db.table('financialTransactions').toArray()).find((t: any) => t.category === 'Customer Refund' && t.status === 'Pending'); if (due) await settleSupplierBill(due.id, '2026-11-28', await currentVatBasis()); }
        } catch (e) { if (!/payments or credits|too much|left to refund|instead|already/.test(String(e))) throw e; }
      }
      for (const d of ['2026-11-13', '2026-11-19', '2026-11-24']) expect(clean(await check(d)), `run ${run} on ${d}`).toEqual(NOTHING);
      const m = await check();
      expect(clean(m), `run ${run}`).toEqual(NOTHING);
      // Take away, double or change any one entry that touches customers or suppliers, and it shows.
      const es = (await db.journalEntries.toArray()).filter((e) => [e.debitAccount, e.creditAccount].some((a) => /^(1100|2100)/.test(a)));
      if (es.length && !cash) {
        const e = es[rnd(es.length)], how = rnd(3);
        if (how === 0) await db.journalEntries.delete(e.id!); else await db.journalEntries.update(e.id!, { amount: Math.round(e.amount * (how === 1 ? 200 : 100) + (how === 1 ? 0 : 1)) / 100 });
        const bad = await check(); caught++;
        // A whole bill taken out leaves both sides agreeing without it, so it has a check of its own.
        if (bad.findings.some((f) => /bill isn’t in the ledger/.test(f.what))) continue;
        expect(Math.abs(bad.debtors.difference) + Math.abs(bad.creditors.difference), `run ${run}: ${how} ${e.reference} ${e.memo}`).toBeGreaterThan(0);
        expect(bad.debtors.look.length + bad.creditors.look.length, `run ${run}: ${how} ${e.reference} ${e.memo}`).toBeGreaterThan(0);
      }
      if (m.debtors.ledger) owedSome++;
    }
    expect(owedSome).toBeGreaterThan(cash ? -1 : 30);
    expect(caught).toBeGreaterThan(cash ? -1 : 40);
  }, 120_000);
});

describe('on a chosen day', () => {
  it('goes by what was owed then, not now', async () => {
    const a = await sale([line(100)]); await pay(a.id, 50, '2026-11-20'); await pay(a.id, 70, '2026-12-03');
    const b = await bill(40, 8); await settleSupplierBill(b, '2026-12-05', 'invoice');
    const nov = await check(), dec = await check('2026-12-31', '2026-12-01');
    expect([nov.debtors.ledger, nov.debtors.records, nov.creditors.ledger, nov.creditors.records]).toEqual([70, 70, 48, 48]);
    expect([dec.debtors.ledger, dec.debtors.records, dec.creditors.ledger, dec.creditors.records]).toEqual([0, 0, 0, 0]);
    const f = Object.fromEntries(nov.figures.map((x) => [x.key, x.value]));
    expect(f).toEqual({ sales: 100, costs: 40, profit: 60, bank: 50, debtors: 70, creditors: 48, box1: 20, box4: 8 });
    expect(Object.fromEntries(dec.figures.map((x) => [x.key, x.value]))).toMatchObject({ sales: 0, costs: 0, bank: 72, box1: 0 });
  });
  it('says what the bank’s statement should be, leaving out what hasn’t been ticked off', async () => {
    const a = await sale([line(100)]), b = await sale([line(50)]);
    await payInvoice(a.id, { date: '2026-11-20', amount: 120, amountGBP: 120, method: 'Bank transfer' }, { reconciled: true }); await pay(b.id, 60, '2026-11-29');
    expect((await check()).bank).toEqual({ ledger: 180, unticked: 1, statement: 120, linesWaiting: 0 });
  });
});

describe('what it explains, and what it doesn’t', () => {
  it('leaving cash accounting', async () => {
    await fresh(true);
    const a = await sale([line(200)]), b = await sale([line(100)]); await pay(a.id, 60); await pay(b.id, 120); await bill(30, 6);
    expect(clean(await check())).toEqual(NOTHING);
    await leaveCashAccounting('2026-11-30'); scheme(false);
    const m = await check(); expect(clean(m)).toEqual(NOTHING); expect([m.debtors.ledger, m.creditors.ledger]).toEqual([180, 36]);
  });
  const moved = (paid: any[] = []) => db.invoices.put({ ...newDraft({ customerName: 'Old', customerEmail: '', lines: [line(100)] }), id: 'x1', status: 'sent', importedFrom: 'xero', issueDate: '2026-10-05', number: 'X-1', payments: paid } as any);
  const opening = (debitAccount: string, creditAccount: string, amount: number) => db.journalEntries.add({ entryDate: '2026-11-01', reference: 'OPENING', memo: `Opening balance`, debitAccount, creditAccount, amount, reconciled: true, createdAt: '2026-11-01', source: SOURCE.opening, posting: 'o', line: 0 } as any);
  it('a move from another system: agrees when both halves came across, and says which didn’t', async () => {
    await moved(); await opening('1100 Trade Debtors', '3999 Opening Balance Adjustments', 120);
    expect(clean(await check())).toEqual(NOTHING);
    await pay('x1', 20); const m = await check(); expect(clean(m)).toEqual(NOTHING); expect(m.debtors.ledger).toBe(100);
    await db.journalEntries.where('reference').equals('OPENING').delete();
    const bad = await check(); expect(bad.debtors.difference).toBe(-120); expect(bad.debtors.look[0]).toMatchObject({ amount: -120, what: expect.stringContaining('opening balances weren’t') });
    await opening('1100 Trade Debtors', '3999 Opening Balance Adjustments', 150);
    expect((await check()).debtors).toMatchObject({ difference: 30, look: [{ amount: 30, what: expect.stringContaining('isn’t what the invoices') }] });
  });
  it('owed to suppliers from before, and entries somebody made by hand, are listed rather than called wrong', async () => {
    await opening('3999 Opening Balance Adjustments', '2100 Trade Creditors', 75); await sale([line(100)]);
    await db.journalEntries.add({ entryDate: '2026-11-15', reference: 'ACCOUNTANT', memo: 'Bad debt', debitAccount: '8100 Bad Debts', creditAccount: '1100 Trade Debtors', amount: 12, reconciled: true, createdAt: '' } as any);
    const m = await check();
    expect(m.creditors).toMatchObject({ ledger: 75, records: 0, difference: 0, explained: [{ amount: 75 }] });
    expect(m.debtors).toMatchObject({ ledger: 108, records: 120, difference: 0, explained: [{ amount: -12 }] });
  });
  it('a till’s day comes to nothing', async () => {
    const t = await openTill({ till: 'Till 1', float: 50, from: 'bank', by: 'Ann' });
    await sell({ id: 'a', shiftId: t.id, lines: [{ id: 'l1', name: 'Mug', quantity: 2, each: 6, code: 'outside_scope' }], card: 0, given: 20, by: 'Ann' } as any);
    await closeTill(t.id, { counted: 62, banked: 11, note: '', by: 'Ann' });
    const today = new Date().toISOString().slice(0, 10), m = await check(today, today); expect(clean(m)).toEqual(NOTHING);
  });
});

describe('the other checks', () => {
  const bad = async () => (await check()).findings.filter((f) => !f.ok).map((f) => f.what);
  it('finds what can’t be right', async () => {
    expect(await bad()).toEqual([]);
    const a = await sale([line(100)]); await pay(a.id, 120); expect(await bad()).toEqual([]);
    const paid = (await db.journalEntries.toArray()).find((e) => e.source?.startsWith('pay:'))!;
    const { id, ...copy } = paid; await db.journalEntries.add({ ...copy, posting: 'again' } as any);
    expect(await bad()).toEqual([expect.stringMatching(/1 thing is in the ledger twice/)]);
    await db.journalEntries.where('reference').equals(a.number).filter((e) => e.posting === 'again').delete();
    await db.journalEntries.add({ entryDate: 'soon', reference: 'Z', memo: 'z', debitAccount: '1200 B', creditAccount: '4000 S', amount: 1, vatCode: 'standard' } as any);
    await db.journalEntries.add({ entryDate: '2099-01-01', reference: 'Y', memo: 'y', debitAccount: '1200 B', creditAccount: '4000 S', amount: 1, vatCode: 'standard' } as any);
    await db.invoices.put({ ...a, id: 'twin' }); await db.bankLines.add({ date: '2026-11-02', description: 'x', amount: 1, type: 'CREDIT', status: 'PENDING' });
    const all = (await bad()).join('\n'); for (const w of ['can’t be counted', 'used more than once', 'dated after today', 'still to match', 'can\'t read']) expect(all).toContain(w);
  });
  it('counts what isn’t in the books, up to that day', async () => {
    await sale([line(100)]); await db.journalEntries.clear();
    expect(await bad()).toEqual([expect.stringContaining('1 thing isn’t in the books')]);
    expect((await check('2026-11-01')).findings.every((f) => f.ok)).toBe(true);
  });
  it('writes it all down, with the other system’s figures beside', async () => {
    const a = await sale([line(100)]); await pay(a.id, 120);
    const csv = monthEndCsv(await check(), 'Oak Ltd', { sales: 99.5 }, 0).map((r) => r.join('|'));
    expect(csv[0]).toMatch(/^Month-end check\|Oak Ltd\|2026-11-01 to 2026-11-30/);
    expect(csv).toContain('Sales, before tax|100.00|99.50|0.50'); expect(csv).toContain('Profit|100.00||');
    expect(csv).toContain('|Not on the bank’s statement yet (1)|-120.00'); expect(csv).toContain('|So the statement should say|0.00');
  });
});
