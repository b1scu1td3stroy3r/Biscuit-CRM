import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMatch, autoMatch, importBankLines, loadPayables, settleSupplierBill } from '../packages/storage/src/bankMatchStore';
import { candidatesFor } from '../packages/storage/src/bankMatch';
import { creditEffect, creditForReturns, creditNoteEmail, creditNoteHtml, creditPart, raiseCreditNote, returnable, shareOf } from '../packages/storage/src/creditNotes';
import { db } from '../packages/storage/src/db';
import { invoiceTotals, newDraft } from '../packages/storage/src/invoicing';
import { currentVatBasis, issueInvoice, payInvoice } from '../packages/storage/src/invoiceStore';
import { moneyIn } from '../packages/storage/src/moneyIn';
import { convertToOrder, invoiceOrder } from '../packages/storage/src/quoteStore';
import { chargedPrice, quoteTotals, toInvoiceLines } from '../packages/storage/src/quoting';
import { dispatchOrder, moveStock } from '../packages/storage/src/stockStore';
import { localDocs } from '../packages/storage/src/localDocs';

const kv = new Map<string, string>();
beforeEach(async () => {
  kv.clear();
  localDocs.removeItem('biscuit_crm_hmrc_settings');
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.contacts.put(contact as any);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const contact = { id: 1, name: 'Tess', company: 'Tidewater Test Hotel Ltd', email: 't@tidewater.test', accountNumber: 'ACC-1', syncId: 'c1', stage: 'Sales' } as any;
const line = (x: object) => ({ description: 'Item', quantity: 1, unitPrice: 1, discountPct: 0, vatCode: 'standard', ...x }) as any;
const LINES = [
  line({ description: 'Cup', sku: 'CUP', quantity: 37, unitPrice: 3.49 }), line({ description: 'Machine', sku: 'ESP', quantity: 5, unitPrice: 1249.99, discountPct: 7.5 }),
  line({ description: 'Cake', sku: 'CAKE', quantity: 12, unitPrice: 12.75, vatCode: 'zero' }), line({ description: 'Lid', sku: 'LID', quantity: 250, unitPrice: 0.35, discountPct: 10 }),
];
const balances = async () => {
  const b: Record<string, number> = {};
  for (const e of await db.journalEntries.toArray()) { b[e.debitAccount.slice(0, 4)] = (b[e.debitAccount.slice(0, 4)] || 0) + Math.round(e.amount * 100); b[e.creditAccount.slice(0, 4)] = (b[e.creditAccount.slice(0, 4)] || 0) - Math.round(e.amount * 100); }
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v / 100]));
};
/** Something they've already paid for, before anything is credited. */
const paidBefore = (gross: number) => db.invoices.put({ ...newDraft({ customerName: contact.company, customerEmail: contact.email, contactId: 1, contactSyncId: 'c1', lines: [{ description: 'x', quantity: 1, unitPrice: gross, vatCode: 'zero' }] }), id: 'old', number: 'OLD-1', status: 'paid', payments: [{ id: 'p', date: '2026-12-01', amount: gross, amountGBP: gross, method: 'Bank transfer' }] } as any);
const refunds = () => db.table('financialTransactions').toArray();

/** The order from the live test: quoted, ordered, dispatched, invoiced and paid. */
async function paidOrder() {
  for (const l of LINES) await moveStock({ sku: l.sku, name: l.description, type: 'opening', onHandDelta: l.quantity, reservedDelta: 0 });
  await db.quotes.put({ id: 'q1', number: 'Q-1', version: 1, contactId: 1, customerName: contact.company, customerEmail: contact.email, status: 'accepted', orderType: 'on_account', depositPct: 0, validUntil: '2099-01-01', lines: LINES } as any);
  await convertToOrder('q1', 'Sam');
  const o = (await db.table('dispatchOrders').toArray())[0];
  await dispatchOrder(o.id);
  const inv = await issueInvoice(await invoiceOrder(o.id));
  return { inv: await payInvoice(inv.id, { date: '2026-12-26', amount: invoiceTotals(inv).gross, amountGBP: invoiceTotals(inv).gross, method: 'Bank transfer' }), orderId: o.id };
}

describe('discounted prices', () => {
  it('the invoice comes to exactly what the customer accepted, from a quote or an order', async () => {
    const q = quoteTotals({ lines: LINES, depositPct: 0 });
    expect(q).toMatchObject({ net: 6142.08, vat: 1197.82, total: 7339.9 });
    expect(chargedPrice(LINES[3])).toBe(0.315);
    expect(invoiceTotals({ lines: toInvoiceLines({ lines: LINES } as any), payments: [], fxRate: 1 }).gross).toBe(7339.9);
    expect(invoiceTotals((await paidOrder()).inv).gross).toBe(7339.9);
  });
  it('quotes and invoices agree to the penny whatever the prices', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let i = 0; i < 3000; i++) {
      const lines = Array.from({ length: 1 + rnd(5) }, () => line({ quantity: 1 + rnd(900), unitPrice: (1 + rnd(200000)) / 100, discountPct: rnd(200) / 2, vatCode: ['standard', 'reduced', 'zero'][rnd(3)] }));
      const q = quoteTotals({ lines, depositPct: 0 }), t = invoiceTotals({ lines: toInvoiceLines({ lines } as any), payments: [], fxRate: 1 });
      expect([t.net, t.vat, t.gross]).toEqual([q.net, q.vat, q.total]);
    }
  });
});

describe('refunds', () => {
  it('returned goods on a paid invoice: stock back, refund owed, bank line matched, VAT counted once', async () => {
    const { inv, orderId } = await paidOrder();
    const before = await balances();
    const items = returnable(1, await db.table('dispatchOrders').toArray());
    const esp = items.find((i) => i.sku === 'ESP')!;
    expect(esp).toMatchObject({ max: 5, unitPrice: 1156.24075, invoiceId: inv.id });
    const parts = creditForReturns([{ ...esp, qty: 1 }]);
    const { note } = await raiseCreditNote({ contact, parts, reason: 'Returned goods', by: 'Sam', invoiceNumber: inv.number, returned: [{ orderId, lineId: esp.lineId, sku: 'ESP', name: 'Machine', qty: 1, restock: true }] });
    expect(note).toMatchObject({ amount: 1156.24, grossAmount: 1387.49, refundDue: 1387.49, invoiceNumber: inv.number });
    expect((await db.inventory.where('sku').equals('ESP').first())!.onHand).toBe(1);
    expect(returnable(1, await db.table('dispatchOrders').toArray()).find((i) => i.sku === 'ESP')!.max).toBe(4);
    const [r] = await refunds();
    expect(r).toMatchObject({ category: 'Customer Refund', status: 'Pending', grossAmount: 1387.49, counterparty: contact.company });

    await importBankLines([{ date: '2026-12-27', description: 'REFUND TIDEWATER TEST HOTEL', amount: 1387.49, type: 'DEBIT', fingerprint: 'x' }]);
    expect(await autoMatch('invoice')).toMatchObject({ matched: 1 });
    expect((await refunds())[0].status).toBe('Settled');
    const after = await balances();
    expect(after['1100']).toBe(0);
    expect(after['1200']).toBeCloseTo(before['1200'] - 1387.49, 2);
    expect(after['2200']).toBeCloseTo(before['2200'] + 231.25, 2);
    expect(after['2201']).toBeUndefined(); // never treated as a purchase
  });

  it('comes off what they owe first, and only the rest is refunded', async () => {
    const inv = await issueInvoice(newDraft({ customerName: contact.company, customerEmail: contact.email, contactId: 1, contactSyncId: 'c1', lines: [{ description: 'x', quantity: 1, unitPrice: 100, vatCode: 'standard' }] }));
    await payInvoice(inv.id, { date: '2026-12-26', amount: 90, amountGBP: 90, method: 'Bank transfer' });
    expect(creditEffect(contact, await db.invoices.toArray(), [], 60)).toEqual({ applied: 30, refund: 30, tooMuch: 0 });
    expect(creditEffect(contact, await db.invoices.toArray(), [], 240)).toEqual({ applied: 30, refund: 210, tooMuch: 120 });
    await raiseCreditNote({ contact, parts: [creditPart(50, 'standard')], reason: 'Goodwill', by: 'Sam' });
    expect((await db.invoices.get(inv.id))!.status).toBe('paid');
    expect((await refunds())[0]).toMatchObject({ grossAmount: 30, vatAmount: 5, netAmount: 25 });
    expect(moneyIn(await db.invoices.toArray(), [], [], () => true)).toBe(90); // the credit isn't money in
  });

  it('cash basis: the refund counts when it is paid, not before, and only once', async () => {
    localDocs.setItem('biscuit_crm_hmrc_settings', JSON.stringify({ accountingScheme: 'Cash Accounting' }));
    expect(await currentVatBasis()).toBe('cash');
    await paidBefore(160);
    const { note } = await raiseCreditNote({ contact, parts: [creditPart(100, 'standard'), creditPart(40, 'zero')], reason: 'Goodwill', by: 'Sam' });
    expect(await db.journalEntries.count()).toBe(0);
    const [r] = await refunds();
    await settleSupplierBill(r.id, '2026-12-27', 'cash');
    const b = await balances();
    expect([note.refundDue, b['4000'], b['2200'], b['1200'], b['1100']]).toEqual([160, 140, 20, -160, 0]);
    await expect(settleSupplierBill(r.id, '2026-12-27', 'cash')).rejects.toThrow('already paid');
  });

  it('never gives back more than they paid, even in several goes', async () => {
    await paidBefore(240);
    const credit = (net: number) => raiseCreditNote({ contact, parts: [creditPart(net, 'standard')], reason: 'Goodwill', by: 'Sam' });
    await credit(50);
    await credit(150);
    await expect(credit(50)).rejects.toThrow('nothing left to refund');
    await settleSupplierBill((await refunds())[0].id, '2026-12-27', 'invoice'); // paying one doesn't free it up again
    await expect(credit(1)).rejects.toThrow('nothing left to refund');
    expect([(await refunds()).length, await db.table('creditNotes').count()]).toEqual([2, 2]);
  });
  it('says how much is left, and allows for pennies of rounding', async () => {
    await paidBefore(100);
    await expect(raiseCreditNote({ contact, parts: [creditPart(100, 'standard')], reason: 'Goodwill', by: 'Sam' })).rejects.toThrow('Only £100.00');
    await raiseCreditNote({ contact, parts: [creditPart(100.02, 'zero')], reason: 'Goodwill', by: 'Sam' });
    await expect(raiseCreditNote({ contact, parts: [creditPart(0.04, 'zero')], reason: 'Goodwill', by: 'Sam' })).rejects.toThrow('nothing left');
  });
  it('a payment in another currency counts as what it was worth', async () => {
    await paidBefore(100);
    await db.invoices.update('old', { currency: 'EUR', fxRate: 0.85, payments: [{ id: 'p', date: '2026-12-01', amount: 100, amountGBP: 85, method: 'Bank transfer' }] } as any);
    expect(creditEffect(contact, await db.invoices.toArray(), [], 85)).toEqual({ applied: 0, refund: 85, tooMuch: 0 });
  });
  it('the email says what came off and what is being paid back', () => {
    const n = { creditNoteNumber: 'CRN-1', customerName: 'Tide', amount: 100, grossAmount: 120, refundDue: 90, invoiceNumber: 'INV-1' } as any;
    const m = creditNoteEmail(n, { name: 'Shop' });
    expect(m.subject).toBe('Credit note CRN-1 from Shop');
    for (const t of ['£120.00', 'INV-1', '£30.00 has come off', '£90.00 is to be refunded']) expect(m.text).toContain(t);
  });

  it('nothing is saved if too many are sent back', async () => {
    const { orderId } = await paidOrder();
    const n = await db.journalEntries.count();
    const lid = returnable(1, await db.table('dispatchOrders').toArray()).find((i) => i.sku === 'LID')!;
    await expect(raiseCreditNote({ contact, parts: creditForReturns([{ ...lid, qty: 251 }]), reason: 'Returned goods', by: 'Sam', returned: [{ orderId, lineId: lid.lineId, sku: 'LID', name: 'Lid', qty: 251, restock: true }] })).rejects.toThrow('Only 250');
    expect([await db.journalEntries.count(), (await refunds()).length, await db.table('creditNotes').count()]).toEqual([n, 0, 0]);
  });

  it('damaged goods are credited but stay out of stock', async () => {
    const { orderId } = await paidOrder();
    const cup = returnable(1, await db.table('dispatchOrders').toArray()).find((i) => i.sku === 'CUP')!;
    await raiseCreditNote({ contact, parts: creditForReturns([{ ...cup, qty: 2 }]), reason: 'Returned goods', by: 'Sam', returned: [{ orderId, lineId: cup.lineId, sku: 'CUP', name: 'Cup', qty: 2, restock: false }] });
    expect((await db.inventory.where('sku').equals('CUP').first())!.onHand).toBe(0);
  });

  it('a bank line that only shares the amount is suggested, never matched by itself', async () => {
    await paidBefore(120);
    await raiseCreditNote({ contact, parts: [creditPart(100, 'standard')], reason: 'Goodwill', by: 'Sam' });
    const payables = await loadPayables();
    expect(candidatesFor({ date: '2026-12-27', description: 'CARD PAYMENT TESCO', amount: 120, type: 'DEBIT' }, [], payables)).toEqual([]);
    expect(await applyMatch(999, { kind: 'payable', id: payables[0].id, label: '', score: 0, reasons: [], amount: 120 }, 'invoice').catch((e) => e.message)).toContain('already dealt with');
  });

  it('shares split to the penny, and the printed copy is safe and complete', async () => {
    const parts = [creditPart(33.33, 'standard'), creditPart(10.01, 'reduced'), creditPart(5, 'zero')];
    for (const g of [0.01, 1, 17.77, 40, 55.51]) expect(Math.round(shareOf(parts, g).reduce((a, x) => a + x.net + x.vat, 0) * 100)).toBe(Math.round(Math.min(g, 55.51) * 100));
    await paidBefore(60);
    const { note } = await raiseCreditNote({ contact: { ...contact, company: '<b>Tide</b>' }, parts, reason: 'Goodwill', by: 'Sam', invoiceNumber: 'INV-1' });
    const html = creditNoteHtml(note, { name: 'Shop', vatNumber: 'GB1' } as any, '1 Quay');
    expect(html).not.toContain('<b>Tide');
    for (const t of [note.creditNoteNumber, 'INV-1', 'GB1', '20%', '£33.33']) expect(html).toContain(t);
  });
});
