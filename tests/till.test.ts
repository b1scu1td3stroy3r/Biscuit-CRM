import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { bankBalance } from '../packages/storage/src/cashFlow';
import { findRecordedBankEntries } from '../packages/storage/src/ledger';
import { paidRecords } from '../packages/storage/src/incomeTax';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { findItem, moveStock } from '../packages/storage/src/stockStore';
import { trace, movesOf } from '../packages/storage/src/warehouse';
import { computeVatReturn, defaultVatBasis } from '../packages/storage/src/vat';
import {
  basketTotal, canReturn, cardDays, cardFee, cashWaiting, changeDue, codeFor, countUp, dayFigures, dayHtml, feeFits, lateTickets, likelyCash, likelyDays, lineProblem, lineTotal, needsFull, netLines, paymentProblem, receiptEmail, receiptHtml, refundedTooMuch, refundFor,
  Sale, savedOn, shelfPrice, Ticket, TillLine, tillPrice, vatParts,
} from '../packages/storage/src/till';
import { bankCash, closeTill, findReceipt, fixPayment, lineIsCards, lineIsCash, moveCash, nextTicketNumber, openTill, refundSale, takeSale, tillWaiting } from '../packages/storage/src/tillStore';

const item = async (sku: string, n: number, p: any = {}, parts?: any) => { await moveStock({ sku, name: sku, type: 'opening', onHandDelta: n, reservedDelta: 0 }); await db.inventory.update((await findItem(sku))!.id!, p); if (parts) await moveStock({ sku, type: 'transfer', onHandDelta: 0, reservedDelta: 0, parts }); };
const have = async (sku: string) => (await findItem(sku))!.onHand;
let n = 0;
const kept = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), clear: () => kept.clear() });
const L = (p: Partial<TillLine> = {}): TillLine => ({ id: p.id ?? `l${++n}`, name: p.sku ?? 'Thing', qty: 1, usual: p.each ?? 12, each: 12, code: 'standard', ...p });
const cash = (amount: number, given?: number) => ({ method: 'cash' as const, amount, ...(given === undefined ? {} : { given }) }), card = (amount: number) => ({ method: 'card' as const, amount });
const open = (p: any = {}) => openTill({ id: 's1', till: 'Front', float: 50, from: 'bank', by: 'Sam', ...p });
const sell = (lines: TillLine[], payments: any[], p: any = {}) => takeSale({ id: `t${++n}`, sessionId: 's1', lines, payments, by: 'Sam', ...p });
const back = (sale: Sale, want: any[], payments: any[], p: any = {}) => refundSale({ id: `r${++n}`, sessionId: 's1', saleId: sale.id, want, payments, reason: 'Changed their mind', ...p });
const shut = (p: any = {}) => closeTill({ id: 's1', counted: 50, left: 50, after: 0, ...p });
/** What each account comes to. */
const books = async () => { const out: Record<string, number> = {}; for (const e of await db.journalEntries.toArray()) { const add = (a: string, x: number) => { const k = a.slice(0, 4); out[k] = Math.round(((out[k] ?? 0) + x) * 100) / 100; }; add(e.debitAccount, e.amount); add(e.creditAccount, -e.amount); } return Object.fromEntries(Object.entries(out).filter(([, v]) => v)); };
const elsewhere = async (f: () => Promise<any>) => { const was = localStorage.getItem('biscuit_till_device')!; localStorage.setItem('biscuit_till_device', 'other'); try { return await f(); } finally { localStorage.setItem('biscuit_till_device', was); } };
const S = (lines: Partial<TillLine>[], p: any = {}): Sale => { const l = lines.map((x) => { const y = L(x); return { ...y, total: lineTotal(y) }; }); return { id: 'x', kind: 'sale', number: 'R-2026-00001', sessionId: 's1', at: '2026-12-27T10:00:00Z', day: '2026-12-27', lines: l, total: basketTotal(l), vat: vatParts(l), payments: [], updatedAt: '', ...p }; };
beforeEach(async () => { localStorage.clear(); for (const t of db.tables) await t.clear(); });

describe('prices', () => {
  const i = (p: any) => ({ sku: 'A', category: 'Cards', ...p });
  it('adds VAT to the selling price, unless there’s a shop price', () => {
    expect(shelfPrice(i({ unitPrice: 10, vatCode: 'standard' }), true)).toBe(12);
    expect(shelfPrice(i({ unitPrice: 10, vatCode: 'reduced' }), true)).toBe(10.5);
    expect(shelfPrice(i({ unitPrice: 10, vatCode: 'zero' }), true)).toBe(10);
    expect(shelfPrice(i({ unitPrice: 10, vatCode: 'standard' }), false)).toBe(10);
    // £9.99 can't be made by adding 20% to whole pence.
    expect(shelfPrice(i({ unitPrice: 8.33, shopPrice: 9.99 }), true)).toBe(9.99);
    expect(shelfPrice(i({ shopPrice: 0, unitPrice: 0 }), true)).toBeNull();
  });
  it('charges full VAT when no rate was chosen, and none if not registered', () => {
    expect(codeFor({}, true)).toBe('standard');
    expect(codeFor({ vatCode: 'nonsense' as any }, true)).toBe('standard');
    expect(codeFor({ vatCode: 'outside_scope' }, true)).toBe('standard');
    expect(codeFor({ vatCode: 'exempt' }, true)).toBe('exempt');
    expect(codeFor({ vatCode: 'standard' }, false)).toBe('outside_scope');
  });
  it('uses price rules, with VAT added to set prices and codes left alone', () => {
    const rule = (p: any) => ({ id: 'r', name: 'Three or more', what: { kind: 'item', sku: 'A' }, contactIds: null, createdAt: '', updatedAt: '', ...p }), x = i({ unitPrice: 10, vatCode: 'standard' });
    const set = rule({ breaks: [{ from: 3, kind: 'price', amount: 8 }] }), off = rule({ name: 'Sale', breaks: [{ from: 1, kind: 'off', amount: 25 }] });
    expect(tillPrice(x, 2, [set], '2026-12-27', true)).toEqual({ usual: 12, each: 12 });
    expect(tillPrice(x, 3, [set], '2026-12-27', true)).toEqual({ usual: 12, each: 9.6, why: 'Three or more' });
    expect(tillPrice(x, 1, [off], '2026-12-27', true)).toEqual({ usual: 12, each: 9, why: 'Sale' });
    expect(tillPrice(x, 1, [{ ...off, code: 'XMAS', contactIds: [] }], '2026-12-27', true)!.each).toBe(12);
    const theirs = { ...off, contactIds: [7] };
    expect(tillPrice(x, 1, [theirs], '2026-12-27', true)!.each).toBe(12);
    expect(tillPrice(x, 1, [theirs], '2026-12-27', true, 7)!.each).toBe(9);
    expect(tillPrice(x, 0.345, [off], '2026-12-27', true)!.each).toBe(9);
    expect(tillPrice(x, 2.5, [set], '2026-12-27', true)!.each).toBe(12);
    expect(tillPrice(i({}), 1, [], '2026-12-27', true)).toBeNull();
  });
  it('totals to the penny', () => {
    expect(lineTotal(L({ qty: 3, each: 1.15 }))).toBe(3.45);
    expect(lineTotal(L({ qty: 0.345, each: 12.5 }))).toBe(4.31);
    expect(lineTotal(L({ qty: 1, each: 1.005 }))).toBe(1.01);
    expect(lineTotal(L({ qty: 2, each: 9.99, off: 10 }))).toBe(17.98);
    expect(basketTotal([L({ each: 0.1 }), L({ each: 0.2 })])).toBe(0.3);
    expect(savedOn([L({ qty: 2, usual: 12, each: 10, off: 10 })])).toBe(6);
    expect(savedOn([L({ usual: 5, each: 8 })])).toBe(0);
  });
  it('works VAT out on the total at each rate', () => {
    expect(vatParts([{ code: 'standard', total: 0.99 }, { code: 'standard', total: 0.99 }, { code: 'zero', total: 3 }, { code: 'exempt', total: 0 }])).toEqual([{ code: 'standard', gross: 1.98, net: 1.65, vat: 0.33 }, { code: 'zero', gross: 3, net: 3, vat: 0 }]);
  });
  it('refuses a line that can’t be right', () => {
    expect(lineProblem(L())).toBeNull();
    for (const bad of [{ name: ' ' }, { qty: 0 }, { qty: NaN }, { qty: 0.0004 }, { each: -1 }, { each: Infinity }, { off: 101 }, { off: -5 }, { code: 'x' as any }]) expect(lineProblem(L(bad)), JSON.stringify(bad)).toBeTruthy();
  });
});

describe('paying', () => {
  it('has to come to the total', () => {
    expect(paymentProblem([cash(12, 20)], 12)).toBeNull();
    expect(changeDue([cash(12, 20)])).toBe(8);
    expect(paymentProblem([card(7.5), cash(4.5, 5)], 12)).toBeNull();
    expect(paymentProblem([card(7.5)], 12)).toMatch(/£4.50 still to pay/);
    expect(paymentProblem([card(13)], 12)).toMatch(/£1.00 too much/);
    expect(paymentProblem([cash(12, 10)], 12)).toMatch(/isn’t enough/);
    expect(paymentProblem([card(-1), cash(13)], 12)).toMatch(/Check/);
    expect(paymentProblem([card(5.001), card(6.999)], 12)).toMatch(/Check/);
    expect(paymentProblem([{ method: 'iou' as any, amount: 12 }], 12)).toMatch(/Check/);
    expect(paymentProblem([], 0)).toBeNull();
  });
  it('offers the notes someone would hand over', () => {
    expect(likelyCash(12.4)).toEqual([12.4, 15, 20, 50]);
    expect(likelyCash(20)).toEqual([20, 50]);
    expect(likelyCash(0)).toEqual([]);
  });
});

describe('a sale', () => {
  it('takes stock and goes in the accounts, once', async () => {
    await item('MUG', 5); await open();
    const lines = [L({ sku: 'MUG', qty: 2, each: 12 }), L({ name: 'Bread', each: 3, code: 'zero' })], d = { id: 'once', sessionId: 's1', lines, payments: [card(10), cash(17, 20)] };
    const [a, b] = await Promise.all([takeSale(d), takeSale(d)]);
    expect(b.number).toBe(a.number);
    expect(await db.tillTickets.count()).toBe(1);
    expect(await have('MUG')).toBe(3);
    expect(a).toMatchObject({ total: 27, vat: [{ code: 'standard', gross: 24, net: 20, vat: 4 }, { code: 'zero', gross: 3, net: 3, vat: 0 }] });
    expect(await books()).toEqual({ 1215: 10, 1230: 67, 1200: -50, 2200: -4, 4000: -23 });
    const all = await db.journalEntries.toArray(), v = computeVatReturn(all);
    expect([v.box1, v.box6, v.unclassified]).toEqual([4, 23, 0]);
    // Selling for cash doesn't mean the business uses cash accounting for VAT.
    expect(defaultVatBasis(all)).toBe('invoice');
    expect((await db.stockMovements.toArray()).find((m) => m.type === 'sold')).toMatchObject({ onHandDelta: -2, ref: a.number });
  });
  it('saves nothing if any part of it fails', async () => {
    await item('MUG', 5); await open(); const before = await db.journalEntries.count();
    await expect(sell([L({ sku: 'MUG' }), L({ sku: 'GONE' })], [cash(24)])).rejects.toThrow(/isn’t in your stock/);
    expect([await have('MUG'), await db.tillTickets.count(), await db.journalEntries.count()]).toEqual([5, 0, before]);
    await expect(sell([], [])).rejects.toThrow(/Nothing/);
    await expect(sell([L()], [cash(11)])).rejects.toThrow(/still to pay/);
    await expect(sell([L({ qty: -1 })], [cash(-12)])).rejects.toThrow(/how many/);
  });
  it('sells what’s in the customer’s hand even when the count is wrong, and says so', async () => {
    await item('MUG', 1); await open();
    await sell([L({ sku: 'MUG', qty: 3 })], [cash(36)]);
    expect(await have('MUG')).toBe(0);
    expect((await db.stockMovements.toArray()).filter((m) => m.type === 'adjust')).toMatchObject([{ onHandDelta: 2, note: expect.stringMatching(/count said/) }]);
  });
  it('follows batches and serial numbers', async () => {
    await item('CAKE', 5, { tracks: 'batch' }, [{ batch: 'B1', qty: 2, expires: '2027-01-02' }, { batch: 'B2', qty: 3 }]); await open();
    const s = await sell([L({ sku: 'CAKE', qty: 2, batch: 'b1' })], [card(24)]);
    const own = movesOf((await findItem('CAKE'))!, await db.stockMovements.toArray());
    expect(trace(own, 'B1').map((x) => [x.what, x.qty])).toContainEqual(['out', -2]);
    await expect(sell([L({ sku: 'CAKE', qty: 1, batch: 'B1' })], [card(12)])).rejects.toThrow(/only 0/);
    await sell([L({ sku: 'CAKE', qty: 1 })], [card(12)]);
    await back(s, [{ lineId: s.lines[0].id, qty: 1, restock: true }], [card(12)]);
    expect(trace(movesOf((await findItem('CAKE'))!, await db.stockMovements.toArray()), 'B1').map((x) => x.what)).toContain('back');
    await item('PHONE', 2, { tracks: 'serial' }, [{ batch: 'SN1', qty: 1 }, { batch: 'SN2', qty: 1 }]);
    await expect(sell([L({ sku: 'PHONE', qty: 2, batch: 'SN1' })], [card(24)])).rejects.toThrow(/one item/);
  });
  it('only works on the till this device opened, while it’s open', async () => {
    await open();
    await expect(elsewhere(() => sell([L()], [cash(12)]))).rejects.toThrow(/another device/);
    await shut();
    await expect(sell([L()], [cash(12)])).rejects.toThrow(/cashed up/);
    await expect(sell([L()], [cash(12)], { sessionId: 'nope' })).rejects.toThrow(/no longer exists/);
  });
  it('numbers receipts in order, with a run for each device when the team shares', async () => {
    const y = new Date().getFullYear(); await open();
    expect((await sell([L()], [cash(12)])).number).toBe(`R-${y}-00001`);
    expect(await nextTicketNumber()).toBe(`R-${y}-00002`);
    await db.tillTickets.update((await db.tillTickets.toArray())[0].id, { number: `R-${y}-00041` } as any);
    expect(await nextTicketNumber()).toBe(`R-${y}-00042`);
    expect(await nextTicketNumber(y + 1)).toBe(`R-${y + 1}-00001`);
  });
  it('gives something away without touching the accounts', async () => {
    await item('MUG', 2); await open({ float: 0, from: undefined });
    await sell([L({ sku: 'MUG', off: 100 })], []);
    expect(await have('MUG')).toBe(1); expect(await db.journalEntries.count()).toBe(0);
  });
  it('counts as turnover, but not for VAT, when the business isn’t registered', async () => {
    await open({ float: 0, from: undefined }); await sell([L({ code: 'outside_scope' })], [cash(12)]);
    const e = await db.journalEntries.toArray();
    expect(await books()).toEqual({ 1230: 12, 4000: -12 });
    expect([computeVatReturn(e).box1, computeVatReturn(e).box6]).toEqual([0, 0]);
  });
});

describe('refunds', () => {
  it('gives back exactly what was paid, a bit at a time', () => {
    const s = S([{ id: 'a', qty: 3, each: 3.33, off: 10 }, { id: 'b', each: 0.5, code: 'zero' }]);
    expect(s.total).toBe(9.49);
    const all: Ticket[] = []; let paid = 0, vat = 0;
    for (let k = 0; k < 3; k++) { const r = refundFor(s, all, [{ lineId: 'a', qty: 1, restock: false }]); paid += r.total; vat += r.vat[0].vat; expect(Math.round((r.vat[0].net + r.vat[0].vat) * 100)).toBe(Math.round(r.total * 100)); all.push({ ...s, id: `r${k}`, kind: 'refund', refundOf: 'x', saleNumber: '', reason: '', ...r } as any); }
    expect(paid).toBeCloseTo(8.99, 5); expect(vat).toBeCloseTo(s.vat[0].vat, 5);
    expect(canReturn(s, all).map((c) => [c.back, c.left])).toEqual([[3, 0], [0, 1]]);
    expect(() => refundFor(s, all, [{ lineId: 'a', qty: 1, restock: false }])).toThrow(/already been refunded/);
    expect(() => refundFor(s, [], [{ lineId: 'a', qty: 4, restock: false }])).toThrow(/Only 3/);
    expect(() => refundFor(s, [], [{ lineId: 'zz', qty: 1, restock: false }])).toThrow(/receipt/);
    expect(() => refundFor(s, [], [{ lineId: 'a', qty: 2, restock: false }, { lineId: 'a', qty: 2, restock: false }])).toThrow(/twice/);
  });
  it('puts stock back only if it can be sold again, and takes the sale out of the books', async () => {
    await item('MUG', 5); await open();
    const s = await sell([L({ id: 'm', sku: 'MUG', qty: 3 })], [card(36)]);
    await back(s, [{ lineId: 'm', qty: 1, restock: true }], [card(12)]);
    expect(await have('MUG')).toBe(3);
    await back(s, [{ lineId: 'm', qty: 1, restock: false }], [card(12)]);
    expect(await have('MUG')).toBe(3);
    expect(await books()).toEqual({ 1215: 12, 1230: 50, 1200: -50, 2200: -2, 4000: -10 });
    const v = computeVatReturn(await db.journalEntries.toArray()); expect([v.box1, v.box6]).toEqual([2, 10]);
  });
  it('is recorded once, and never puts more on a card than came off it', async () => {
    await open(); const s = await sell([L({ id: 'm', qty: 2 })], [card(10), cash(14)]), w = [{ lineId: 'm', qty: 1, restock: false }];
    await expect(back(s, w, [card(12)])).rejects.toThrow(/Only £10.00/);
    const d = { id: 'r', sessionId: 's1', saleId: s.id, want: w, payments: [card(10), cash(2)], reason: 'Broken' };
    await Promise.all([refundSale(d), refundSale(d)]);
    expect(await db.tillTickets.where('refundOf').equals(s.id).count()).toBe(1);
    await expect(back(s, w, [card(12)])).rejects.toThrow(/None of this/);
    await expect(back(s, w, [cash(12)], { reason: ' ' })).rejects.toThrow(/why/);
    await expect(back(s, w, [cash(11)])).rejects.toThrow(/still to give back/);
    await expect(back(s, [], [])).rejects.toThrow(/Choose/);
    await back(s, w, [cash(12)]);
    await expect(back(s, w, [cash(12)])).rejects.toThrow(/already been refunded/);
  });
  it('can’t give back cash that isn’t there', async () => {
    await open({ float: 5 }); const s = await sell([L({ id: 'm' })], [card(12)]);
    await expect(back(s, [{ lineId: 'm', qty: 1, restock: false }], [cash(12)])).rejects.toThrow(/isn’t that much cash/);
  });
  it('says when two devices both refunded the same thing', async () => {
    const s = S([{ id: 'a' }]), r = { ...s, kind: 'refund', refundOf: 'x', lines: [{ lineId: 'a', qty: 1, total: 12, code: 'standard' }] } as any;
    expect(refundedTooMuch(s, [{ ...r, id: '1' }])).toBe(0);
    expect(refundedTooMuch(s, [{ ...r, id: '1' }, { ...r, id: '2' }])).toBe(12);
  });
});

describe('putting right how it was paid', () => {
  it('moves it between cash and card, once', async () => {
    await open(); const s = await sell([L({ id: 'm' })], [cash(12, 20)]);
    await fixPayment(s.id, [card(12)], 0);
    await expect(fixPayment(s.id, [card(12)], 0)).rejects.toThrow(/just changed/);
    expect(await books()).toEqual({ 1215: 12, 1230: 50, 1200: -50, 2200: -2, 4000: -10 });
    await back(s, [{ lineId: 'm', qty: 1, restock: false }], [card(12)]);
    await expect(fixPayment(s.id, [cash(12)], 1)).rejects.toThrow(/already been refunded to the card/);
    await expect(fixPayment(s.id, [card(11)], 1)).rejects.toThrow(/still to pay/);
    const r = (await db.tillTickets.where('refundOf').equals(s.id).first())!;
    await fixPayment(r.id, [cash(12)], 0);
    expect(await books()).toEqual({ 1215: 12, 1230: 38, 1200: -50 });
    await shut({ counted: 38, left: 38, after: 2 });
    await expect(fixPayment(s.id, [cash(12)], 1)).rejects.toThrow(/cashed up/);
  });
  it('won’t say a refund went to a card that wasn’t used', async () => {
    await open(); const s = await sell([L({ id: 'm' })], [cash(12)]); const r = await back(s, [{ lineId: 'm', qty: 1, restock: false }], [cash(12)]);
    await expect(fixPayment(r.id, [card(12)], 0)).rejects.toThrow(/more than was paid by card/);
  });
});

describe('opening', () => {
  it('needs to know where the first cash came from, and checks it against what was left after that', async () => {
    await expect(open({ from: undefined })).rejects.toThrow(/where the cash/);
    await expect(open({ till: ' ' })).rejects.toThrow(/name/);
    await expect(open({ float: -1 })).rejects.toThrow(/how much/);
    await Promise.all([open(), open()]);
    expect(await books()).toEqual({ 1230: 50, 1200: -50 });
    await expect(open({ id: 's2' })).rejects.toThrow(/already open on this device/);
    await expect(elsewhere(() => open({ id: 's2', till: 'front ' }))).rejects.toThrow(/on another device/);
    await shut({ counted: 50, left: 30 });
    const s = await open({ id: 's2', float: 28 });
    expect(s.floatExpected).toBe(30);
    expect(await books()).toEqual({ 1230: 28, 1235: 20, 7960: 2, 1200: -50 });
  });
  it('can come out of the owner’s pocket', async () => { await open({ from: 'own' }); expect(await books()).toEqual({ 1230: 50, 3000: -50 }); });
});

describe('cash in and out', () => {
  it('goes in the accounts and what should be there', async () => {
    await open(); await sell([L()], [cash(12)]);
    const m = (p: any) => moveCash({ id: `c${++n}`, sessionId: 's1', ...p });
    await m({ kind: 'in', amount: 20 }); await m({ kind: 'out', amount: 30 });
    await m({ kind: 'cost', amount: 6, what: 'Milk and a mop', account: '7800 Repairs and Maintenance', code: 'standard' });
    await moveCash({ id: 'same', sessionId: 's1', kind: 'in', amount: 5, from: 'own' }); await moveCash({ id: 'same', sessionId: 's1', kind: 'in', amount: 5, from: 'own' });
    expect(await books()).toEqual({ 1200: -70, 1230: 51, 1235: 30, 2200: -2, 2201: 1, 3000: -5, 4000: -10, 7800: 5 });
    expect(dayFigures((await db.tillSessions.get('s1'))!, await db.tillTickets.toArray(), await db.tillCash.toArray())).toMatchObject({ expected: 51, cashIn: 25, cashOut: 36, cash: 12 });
    await expect(m({ kind: 'out', amount: 51.01 })).rejects.toThrow(/isn’t that much/);
    await expect(m({ kind: 'cost', amount: 1, account: '5000 Cost of Sales / Expense' })).rejects.toThrow(/what was bought/);
    await expect(m({ kind: 'cost', amount: 1, what: 'x', account: '4000 Sales Revenue' })).rejects.toThrow(/what kind/);
    await expect(m({ kind: 'in', amount: 0 })).rejects.toThrow(/how much/);
    await expect(m({ kind: 'in', amount: 1.005 })).rejects.toThrow(/Check/);
  });
});

describe('cashing up', () => {
  it('records what’s short or over, what’s left and what’s to bank', async () => {
    await open(); await sell([L()], [cash(12)]); await sell([L()], [card(12)]);
    await expect(shut({ counted: 60, left: 61, after: 2 })).rejects.toThrow(/leave more/);
    await expect(shut({ counted: 60, left: 50, after: 1 })).rejects.toThrow(/another sale/);
    await expect(shut({ counted: NaN, left: 0, after: 2 })).rejects.toThrow(/counted/);
    const r = await Promise.allSettled([shut({ counted: 60, left: 50, after: 2, machine: 12 }), shut({ counted: 60, left: 50, after: 2 })]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await db.tillSessions.get('s1'))!.closed).toMatchObject({ expected: 62, counted: 60, left: 50, card: 12, tickets: 2 });
    expect(await books()).toEqual({ 1200: -50, 1215: 12, 1230: 50, 1235: 10, 2200: -4, 4000: -20, 7960: 2 });
    // Being short isn't a sale coming back, so VAT stays as it was.
    const v = computeVatReturn(await db.journalEntries.toArray()); expect([v.box1, v.box6, v.box7, v.unclassified]).toEqual([4, 20, 0, 0]);
  });
  it('can be done from another device only on purpose, and shows sales that turn up late', async () => {
    await open(); await sell([L()], [cash(12)]);
    await elsewhere(async () => { await expect(shut({ after: 1 })).rejects.toThrow(/there/); await shut({ after: 1, elsewhere: true }); });
    const s = (await db.tillSessions.get('s1'))!; expect(s.closed!.elsewhere).toBe(true);
    expect(lateTickets(s, await db.tillTickets.toArray())).toBe(0);
    await db.tillTickets.add(S([{}], { id: 'late' })); expect(lateTickets(s, await db.tillTickets.toArray())).toBe(1);
  });
  it('counts notes and coins', () => expect(countUp({ 20: 2, 5: 1, 0.1: 3, 0.01: 7, 1: undefined })).toBe(45.37));
  it('adds up the day', () => {
    const s = S([{ id: 'a', qty: 2, off: 50 }, { id: 'b', each: 5, code: 'zero' }], { payments: [card(17)] }), r = { ...S([{ id: 'a', each: 6 }]), id: 'r', kind: 'refund', payments: [cash(6)] } as any;
    expect(dayFigures({ id: 's1', float: 20 }, [s, r, { ...s, id: 'z', sessionId: 'other' }], [])).toMatchObject({ sales: 17, refunds: 6, taken: 11, cash: -6, card: 17, expected: 14, off: 12, tickets: 2, cards: 1, vat: [{ code: 'standard', gross: 6, net: 5, vat: 1 }, { code: 'zero', gross: 5, net: 5, vat: 0 }] });
  });
});

describe('reaching the bank', () => {
  const line = async (amount: number, p: any = {}) => (await db.bankLines.add({ date: new Date().toISOString().slice(0, 10), description: 'CREDIT', amount, type: 'CREDIT', status: 'PENDING', fingerprint: `f${++n}`, ...p } as any)) as number;
  const day = async () => { await open(); await sell([L({ qty: 5 })], [cash(60)]); await sell([L({ qty: 10 })], [card(120)]); await shut({ counted: 110, left: 50, after: 2 }); };
  it('ticks banked cash off against the statement', async () => {
    await day(); expect((await tillWaiting()).cash).toBe(60);
    await expect(bankCash({ id: 'b', amount: 61, day: '2026-12-27' })).rejects.toThrow(/Only £60.00/);
    const today = new Date().toISOString().slice(0, 10);
    await Promise.all([bankCash({ id: 'b', amount: 40, day: today }), bankCash({ id: 'b', amount: 40, day: today })]);
    expect((await tillWaiting()).cash).toBe(20);
    const l = (await db.bankLines.get(await line(40)))!;
    expect(findRecordedBankEntries(l as any, await db.journalEntries.toArray())).toHaveLength(1);
    const id = await line(20); await lineIsCash(id);
    expect((await db.bankLines.get(id))!.status).toBe('RECONCILED');
    await expect(lineIsCash(id)).rejects.toThrow(/already dealt/);
    await expect(lineIsCash(await line(5))).rejects.toThrow(/Only £0.00/);
    expect((await books())['1235']).toBeUndefined();
    expect(bankBalance(await db.journalEntries.toArray(), '2999-01-01')).toBe(10);
  });
  it('works out the card company’s fee and never counts a day twice', async () => {
    await day(); const { days } = await tillWaiting(); expect(days).toMatchObject([{ id: 's1', amount: 120, payments: 1 }]);
    await expect(lineIsCards(await line(121), ['s1'])).rejects.toThrow(/less than reached/);
    await expect(lineIsCards(await line(100), ['s1'])).rejects.toThrow(/too much/);
    await expect(lineIsCards(await line(117.97, { type: 'DEBIT' }), ['s1'])).rejects.toThrow(/going out/);
    await expect(lineIsCards(await line(117.97), [])).rejects.toThrow(/already been paid/);
    expect(await lineIsCards(await line(117.97), ['s1'])).toBe(2.03);
    expect((await tillWaiting()).days).toEqual([]);
    await expect(lineIsCards(await line(117.97), ['s1'])).rejects.toThrow(/already been paid/);
    const b = await books(); expect([b['1215'], b['7901'], b['4000']]).toEqual([undefined, 2.03, -150]);
  });
  it('guesses which days a payout covers', () => {
    const d = (id: string, amount: number) => ({ id, day: `2026-12-${id}`, till: 'Front', amount, payments: 1 }), all = [d('01', 100), d('02', 50), d('03', 80)];
    expect(likelyDays('2026-12-05', 127.8, all)!.map((x) => x.id)).toEqual(['02', '03']);
    expect(likelyDays('2026-12-02', 78.6, all)).toBeNull();
    expect(cardFee(all, 226.09)).toBe(3.91); expect(feeFits([], 0)).toBe(false);
    expect(feeFits([d('01', 100)], 94.5)).toBe(true); expect(feeFits([d('01', 100)], 94.49)).toBe(false);
  });
  it('leaves out days still going', async () => { await open(); await sell([L()], [card(12)]); expect(cardDays(await db.tillSessions.toArray(), await db.tillTickets.toArray(), new Set())).toEqual([]); expect(cashWaiting(await db.tillSessions.toArray(), [])).toBe(0); });
  it('counts for Income Tax when it was sold, not again when it’s banked', async () => {
    await day(); await bankCash({ id: 'b', amount: 60, day: '2026-12-27' });
    const r = paidRecords(await db.journalEntries.toArray()); 
    expect(r.unplaced).toEqual([]);
    expect(r.records.filter((x: any) => x.code === '4000').reduce((t: number, x: any) => t + x.pence, 0)).toBe(15000);
  });
});

describe('receipts', () => {
  const co = { name: 'Bean & <Co>', address: '1 High St\nLeeds', vatNumber: 'GB123456789' };
  it('says what HMRC asks a short VAT receipt to', () => {
    const h = receiptHtml(S([{ name: '<b>Mug</b>', qty: 2 }, { name: 'Bread', each: 3, code: 'zero' }], { payments: [cash(27, 30)] }), co);
    for (const x of ['Bean &amp; &lt;Co&gt;', '1 High St<br>Leeds', 'VAT number GB123456789', '10:00', '2026', '&lt;b&gt;Mug', '£27.00', '20%', '£24.00', '0%', 'Change', '£3.00', '<svg']) expect(h).toContain(x);
    expect(h).not.toContain('<b>Mug');
    expect(receiptHtml(S([{ code: 'outside_scope' }]), { name: 'X' })).not.toMatch(/VAT/);
  });
  it('knows when that isn’t enough', () => {
    expect(needsFull(S([{ each: 250 }]), co)).toBeNull();
    expect(needsFull(S([{ each: 250.01 }]), co)).toMatch(/Over/);
    expect(needsFull(S([{ code: 'exempt' }]), co)).toMatch(/exempt/);
    expect(needsFull(S([{ each: 900 }]), { vatNumber: '' })).toBeNull();
  });
  it('makes a full VAT invoice whose lines add up to its totals', () => {
    const s = S([{ each: 0.99 }, { each: 0.99 }, { each: 0.99 }, { each: 5, code: 'reduced' }]), nets = netLines(s);
    expect(nets.slice(0, 3).reduce((a, b) => a + b, 0)).toBeCloseTo(s.vat[0].net, 5); expect(nets[3]).toBe(4.76);
    const h = receiptHtml(s, co, { name: 'A <Ltd>', address: 'Road' }); expect(h).toMatch(/VAT invoice R-2026-00001/); expect(h).toContain('A &lt;Ltd&gt;'); expect(h).toContain('£7.97');
  });
  it('writes an email and the end of the day', async () => {
    expect(receiptEmail(S([{ name: 'Mug', qty: 2 }], { payments: [card(24)] }), co).text).toMatch(/2 × Mug: £24.00[\s\S]*Paid by card: £24.00[\s\S]*including £4.00 VAT/);
    await open(); await sell([L()], [cash(12)]); const s = await shut({ counted: 60, left: 50, after: 1, machine: 1, note: '<i>' });
    const h = dayHtml(s, dayFigures(s, await db.tillTickets.toArray(), []), co); expect(h).toContain('£62.00'); expect(h).toContain('-£2.00'); expect(h).toContain('&lt;i&gt;');
  });
  it('are found by number, by the last digits, or from a refund', async () => {
    await open(); const s = await sell([L({ id: 'm' })], [cash(12)]), r = await back(s, [{ lineId: 'm', qty: 1, restock: false }], [cash(12)]);
    expect((await findReceipt(` ${s.number.toLowerCase()} `))!.id).toBe(s.id);
    expect((await findReceipt('1'))!.id).toBe(s.id);
    expect((await findReceipt(r.number))!.id).toBe(s.id);
    expect(await findReceipt('2')).toBeUndefined(); expect(await findReceipt('')).toBeUndefined();
  });
});

describe('awkward cases', () => {
  it('gives back the same VAT that was charged, however it’s split', () => {
    const s = S([{ id: 'a', qty: 3, each: 1 }]), all: Ticket[] = [], vat: number[] = [];
    for (let k = 0; k < 3; k++) { const r = refundFor(s, all, [{ lineId: 'a', qty: 1, restock: false }]); vat.push(r.vat[0].vat); all.push({ ...s, id: `r${k}`, kind: 'refund', refundOf: 'x', ...r } as any); }
    expect([s.vat[0].vat, vat]).toEqual([0.5, [0.17, 0.16, 0.17]]);
  });
  it('counts cash over as money in, and uses the last cash-up for the next float', async () => {
    await open(); await shut({ counted: 53, left: 53 });
    expect(await books()).toEqual({ 1230: 53, 1200: -50, 7960: -3 });
    await db.tillSessions.update('s1', { 'closed.at': '2026-01-01T00:00:00Z' } as any);
    await open({ id: 's2', float: 53 }); await shut({ id: 's2', counted: 53, left: 40 });
    expect((await open({ id: 's3', float: 40 })).floatExpected).toBe(40);
  });
  it('keeps each day’s cash apart, and counts cash taken out part way as waiting', async () => {
    await open(); await moveCash({ id: 'c', sessionId: 's1', kind: 'out', amount: 20 }); await shut({ counted: 30, left: 30 });
    expect((await tillWaiting()).cash).toBe(20);
    const s = await open({ id: 's2', float: 30 }); expect(dayFigures(s, [], await db.tillCash.toArray()).expected).toBe(30);
  });
  it('gives what comes back to an order waiting for it', async () => {
    await item('MUG', 1); await open(); const s = await sell([L({ id: 'm', sku: 'MUG' })], [cash(12)]);
    await db.table('dispatchOrders').put({ id: 'o', orderNumber: 'SO-1', status: 'Pending', recordedAt: '2026-01-01', items: [{ id: 'x', sku: 'MUG', name: 'MUG', quantity: 1, reservedQty: 0, status: 'Backordered' }] });
    await back(s, [{ lineId: 'm', qty: 1, restock: true }], [cash(12)]);
    expect((await db.table('dispatchOrders').get('o')).items[0].reservedQty).toBe(1);
  });
  it('can say a refund was part card and part cash after all', async () => {
    await open(); const s = await sell([L({ id: 'm' })], [card(12)]), r = await back(s, [{ lineId: 'm', qty: 1, restock: false }], [card(12)]);
    expect((await fixPayment(r.id, [card(10), cash(2)], 0)).payments).toEqual([card(10), cash(2)]);
  });
  it('doesn’t guess between two receipts that end the same', async () => {
    await open(); const s = await sell([L()], [cash(12)]); await db.tillTickets.add({ ...s, id: 'other', number: 'R-ABC-2026-00001' });
    expect(await findReceipt('1')).toBeUndefined();
  });
});

it('is shared with the team', () => {
  for (const t of ['tillSessions', 'tillTickets', 'tillCash']) expect(SYNCED_TABLES.find((x) => x.table === t), t).toBeTruthy();
  expect(SYNCED_TABLES.find((x) => x.table === 'tillTickets')!.refs).toHaveProperty('contactId');
});
