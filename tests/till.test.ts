import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordPayout, waitingPayouts } from '../packages/storage/src/cardPayouts';
import { db, InventoryItem } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { findRecordedBankEntries, ledgerStatements } from '../packages/storage/src/ledger';
import type { PriceRule } from '../packages/storage/src/pricing';
import { basketTotal, CARD_MACHINE, changeOf, closingPostings, expectedCash, nextNumber, receiptEmail, receiptHtml, refundFor, report, settle, shopPrice, stockNote, TILL_CASH, TillLine, tillPrice, TillSale, TillShift, vatInside } from '../packages/storage/src/till';
import { closeTill, leftIn, moveCash, notInBooks, openTill, refund, sell, takeOver } from '../packages/storage/src/tillStore';
import { computeVatReturn, VatCode } from '../packages/storage/src/vat';

const L = (id: string, quantity: number, each: number, code: VatCode = 'standard', sku?: string): TillLine => ({ id, name: id, quantity, each, code, sku });
const S = (id: string, lines: TillLine[], how: 'cash' | 'card' = 'cash', day = '2027-01-04'): TillSale => ({ id, number: id, shiftId: 's', till: 'Till 1', at: `${day}T10:00:00Z`, day, by: 'Ann', lines, total: basketTotal(lines), vat: vatInside(lines), paid: [{ how, amount: basketTotal(lines) }], updatedAt: '' });
const item = (o: Partial<InventoryItem>): InventoryItem => ({ sku: 'MUG', name: 'Mug', category: 'Kitchen', binLocation: '', onHand: 10, reserved: 0, availableToSell: 10, status: 'Healthy', updatedAt: '', ...o });
const rule = (o: Partial<PriceRule>): PriceRule => ({ id: 'r', name: 'January sale', what: { kind: 'all' }, contactIds: null, breaks: [{ from: 1, kind: 'off', amount: 10 }], createdAt: '', updatedAt: '', ...o });
const on = (entries: any[], account: string) => Math.round(entries.reduce((t, e) => t + (e.debitAccount === account ? e.amount : 0) - (e.creditAccount === account ? e.amount : 0), 0) * 100) / 100;
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = (n: number) => Math.floor(rnd() * n);
const CODES: VatCode[] = ['standard', 'reduced', 'zero', 'exempt'];

describe('prices', () => {
  it('uses the shop price, or adds VAT to the selling price, and asks if it can’t tell', () => {
    expect(shopPrice(item({ tillPrice: 9.99, vatCode: 'standard' }), true)).toBe(9.99);
    expect(shopPrice(item({ unitPrice: 10, vatCode: 'standard' }), true)).toBe(12);
    expect(shopPrice(item({ unitPrice: 10, vatCode: 'zero' }), true)).toBe(10);
    expect(shopPrice(item({ unitPrice: 10 }), true)).toBeNull();
    expect(shopPrice(item({ unitPrice: 10 }), false)).toBe(10);
    expect(shopPrice(item({}), false)).toBeNull();
    expect(shopPrice(item({ tillPrice: 0, vatCode: 'zero' }), true)).toBe(0);
  });
  it('follows price rules: a percentage off the shop price, a fixed price with VAT added, and how many more', () => {
    const mug = item({ tillPrice: 9.99, vatCode: 'standard' });
    expect(tillPrice(mug, 1, [rule({})], '2027-01-04', true)).toEqual({ each: 8.99, usual: 9.99, why: 'January sale' });
    expect(tillPrice(mug, 1, [rule({ breaks: [{ from: 3, kind: 'price', amount: 7 }] })], '2027-01-04', true)).toEqual({ each: 9.99, usual: 9.99, next: { more: 2, each: 8.4 } });
    expect(tillPrice(mug, 3, [rule({ breaks: [{ from: 3, kind: 'price', amount: 7 }] })], '2027-01-04', true)!.each).toBe(8.4);
    expect(tillPrice(mug, 1, [rule({ contactIds: [4] })], '2027-01-04', true)!.each).toBe(9.99);
    expect(tillPrice(mug, 1, [rule({ contactIds: [4] })], '2027-01-04', true, 4)!.each).toBe(8.99);
    expect(tillPrice(mug, 1, [rule({ code: 'SAVE10' })], '2027-01-04', true)!.each).toBe(9.99);
    // Under a pound, prices are still whole pennies.
    expect(tillPrice(item({ tillPrice: 0.75, vatCode: 'zero' }), 1, [rule({ breaks: [{ from: 1, kind: 'off', amount: 15 }] })], '2027-01-04', true)!.each).toBe(0.64);
  });
  it('takes cash, card or both, and works out change', () => {
    expect(settle(12.5, 0, 20)).toEqual({ paid: [{ how: 'cash', amount: 12.5 }], change: 7.5 });
    expect(settle(12.5, 12.5, 0)).toEqual({ paid: [{ how: 'card', amount: 12.5 }], change: 0 });
    expect(settle(12.5, 10, 5)).toEqual({ paid: [{ how: 'cash', amount: 2.5 }, { how: 'card', amount: 10 }], change: 2.5 });
    expect(settle(12.5, 10, 2)).toEqual({ problem: '£0.50 still to pay.' });
    expect(settle(12.5, 13, 0)).toHaveProperty('problem'); expect(settle(5, 0, NaN)).toHaveProperty('problem');
    expect(settle(0, 0, 0)).toEqual({ paid: [{ how: 'cash', amount: 0 }], change: 0 });
  });
});

describe('refunds', () => {
  it('returned one at a time, thousands of baskets give back exactly what was paid and its VAT', () => {
    for (let n = 0; n < 3000; n++) {
      const sale = S('a', Array.from({ length: 1 + pick(4) }, (_, i) => L(`l${i}`, 1 + pick(5), pick(3000) / 100, CODES[pick(4)]))), all = [sale];
      const units = sale.lines.flatMap((l) => Array(l.quantity).fill(l.id)).sort(() => rnd() - 0.5);
      units.forEach((lineId, i) => { const r = refundFor(sale, all, [{ lineId, quantity: 1, restock: true }]); if ('problem' in r) throw new Error(r.problem); expect(r.total).toBeLessThanOrEqual(0); all.push({ ...sale, ...r, id: `r${i}`, refundOf: 'a', paid: [{ how: 'cash', amount: r.total }] }); });
      const net = report(all);
      expect([net.takings, net.cash, ...net.vat.flatMap((v) => [v.gross, v.vat])].every((x) => x === 0)).toBe(true);
      expect(refundFor(sale, all, [{ lineId: 'l0', quantity: 1, restock: true }])).toHaveProperty('problem');
    }
  });
  it('can’t give back more than was bought, or refund a refund', () => {
    const sale = S('a', [L('x', 2, 5)]);
    expect(refundFor(sale, [sale], [{ lineId: 'x', quantity: 3, restock: true }])).toEqual({ problem: 'Only 2 of x can still come back.' });
    expect(refundFor(sale, [sale], [{ lineId: 'x', quantity: 1, restock: true }, { lineId: 'x', quantity: 1, restock: true }])).toHaveProperty('problem');
    expect(refundFor(sale, [sale], [{ lineId: 'zz', quantity: 1, restock: true }])).toHaveProperty('problem');
    expect(refundFor({ ...sale, refundOf: 'b' }, [], [{ lineId: 'x', quantity: 1, restock: true }])).toHaveProperty('problem');
  });
});

describe('the books', () => {
  it('for hundreds of made-up days: the VAT return matches the receipts, and the drawer’s account holds what was left in it', () => {
    for (let n = 0; n < 400; n++) {
      const sales: TillSale[] = [];
      for (let i = 0; i < 1 + pick(12); i++) {
        const s = S(`s${i}`, Array.from({ length: 1 + pick(3) }, (_, k) => L(`l${k}`, 1 + pick(4), pick(5000) / 100, CODES[pick(4)])), pick(2) ? 'cash' : 'card', pick(5) ? '2027-01-04' : '2027-01-05');
        sales.push(s);
        if (!pick(3)) { const r = refundFor(s, sales, [{ lineId: 'l0', quantity: 1, restock: true }]); if (!('problem' in r)) sales.push({ ...s, ...r, id: `${s.id}r`, refundOf: s.id, day: '2027-01-05', paid: [{ how: pick(2) ? 'cash' : 'card', amount: r.total }] }); }
      }
      const carried = pick(10000) / 100, float = pick(10000) / 100;
      const shift: TillShift = { id: 's', till: 'Till 1', device: 'd', openedAt: '2027-01-04T08:00:00Z', day: '2027-01-04', openedBy: '', float, carried, from: (['bank', 'own', 'before'] as const)[pick(3)], cash: [{ id: 'c1', at: '', day: '2027-01-04', kind: 'from_bank', amount: 50, note: '', by: '' }, { id: 'c2', at: '', day: '2027-01-05', kind: 'spent', amount: 3.2, note: 'milk', by: '' }], updatedAt: '' };
      const expected = expectedCash(shift, sales), counted = Math.max(0, Math.round((expected + (pick(3) - 1) * 1.37) * 100) / 100), banked = Math.floor(counted / 2), left = Math.round((counted - banked) * 100) / 100;
      shift.closed = { at: '', day: '2027-01-05', by: '', counted, expected, banked, left, note: '' };
      const posts = closingPostings(shift, sales), entries = posts.flatMap((p) => p.entries), r = report(sales), v = computeVatReturn(entries);
      expect(new Set(posts.map((p) => p.key)).size).toBe(posts.length);
      expect(entries.every((e) => e.amount > 0 && e.vatCode)).toBe(true);
      expect(Math.round((carried + on(entries, TILL_CASH)) * 100) / 100).toBe(left);
      expect(on(entries, CARD_MACHINE)).toBe(r.card);
      expect(v.box1).toBe(Math.round(r.vat.reduce((t, x) => t + x.vat, 0) * 100) / 100);
      expect(Math.abs(v.box6 - (r.takings - v.box1))).toBeLessThanOrEqual(0.51);
      expect([v.box4, v.box7, v.unclassified, v.warnings.length]).toEqual([0, 0, 0, 0]);
      const s = ledgerStatements(entries);
      expect(s.netAssets).toBeCloseTo(s.shareholdersFunds, 2);
    }
  });
  it('a business that isn’t VAT registered has sales and no VAT', () => {
    const shift = { id: 's', till: 'T', device: '', openedAt: '', day: '2027-01-04', openedBy: '', float: 0, carried: 0, cash: [], updatedAt: '', closed: { at: '', day: '2027-01-04', by: '', counted: 12, expected: 12, banked: 0, left: 12, note: '' } } as TillShift;
    const e = closingPostings(shift, [S('a', [L('x', 1, 12, 'outside_scope')])]).flatMap((p) => p.entries);
    expect([ledgerStatements(e).revenue, computeVatReturn(e).box1, computeVatReturn(e).box6]).toEqual([12, 0, 0]);
  });
});

describe('receipts', () => {
  const co = { name: 'Oak & <Ember>', address: '1 Yard', phone: '', vatNumber: 'GB123456789' } as any;
  it('shows what a simple VAT receipt has to: who, when, what, and each rate’s total with VAT', () => {
    const s = { ...S('TILL1-00001', [L('Mug <b>', 2, 6), L('Bread', 1, 1.5, 'zero')]), given: 20 };
    const h = receiptHtml(s, co);
    for (const x of ['Oak &amp; &lt;Ember&gt;', '1 Yard', 'GB123456789', 'TILL1-00001', 'Mug &lt;b&gt;', '2 × £6.00', 'Standard 20%', '£12.00 with VAT', 'VAT £2.00', 'Zero-rated 0%', '£13.50', 'Change', '£6.50']) expect(h).toContain(x);
    expect(h).not.toMatch(/<b>\s|<script/i);
    expect(changeOf(s)).toBe(6.5);
  });
  it('a full one adds their name and address, and prices before VAT', () => {
    const h = receiptHtml(S('T-1', [L('Mug', 2, 180)]), co, undefined, 'Harbour Cafe\n2 Quay');
    for (const x of ['VAT invoice', 'Harbour Cafe\n2 Quay', 'Before VAT: £300.00', 'Total before VAT']) expect(h).toContain(x);
  });
  it('no VAT on it when they aren’t registered', () => {
    expect(receiptHtml(S('T-1', [L('Mug', 1, 5, 'outside_scope')]), { ...co, vatNumber: '' })).not.toContain('VAT');
    expect(receiptEmail(S('T-1', [L('Mug', 1, 5, 'outside_scope')]), { ...co, vatNumber: '' }).text).not.toContain('VAT');
  });
  it('a refund’s lines add up to what was given back', () => {
    const sale = S('a', [L('x', 3, 3.33), L('y', 0.333, 9.99)]), r = refundFor(sale, [sale], [{ lineId: 'x', quantity: 1, restock: true }, { lineId: 'y', quantity: 0.111, restock: true }]) as any;
    const text = receiptEmail({ ...sale, ...r, refundOf: 'a', paid: [{ how: 'cash', amount: r.total }] }, co).text, amounts = [...text.matchAll(/: −£([\d.]+)/g)].map((m) => Number(m[1]));
    expect(amounts).toHaveLength(2); expect(amounts.reduce((a, b) => a + b, 0)).toBeCloseTo(-r.total, 5);
  });
  it('numbers run on for each till', () => { expect(nextNumber('Till 1', ['TILL1-00009', 'TILL1-00010', 'TILL10-00500'])).toBe('TILL1-00011'); });
  it('mentions a doubtful count', () => {
    expect(stockNote({ name: 'Mug', onHand: 1, reserved: 0 }, 2)).toMatch(/there is 1 Mug/); expect(stockNote({ name: 'Mug', onHand: 5, reserved: 4 }, 2)).toMatch(/4 of the Mug in stock are kept/); expect(stockNote({ name: 'Mug', onHand: 5, reserved: 0 }, 5)).toBeNull();
  });
});

const store = new Map<string, string>();
beforeEach(async () => {
  store.clear(); vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  for (const t of db.tables) await t.clear();
  const s = await loadInvoiceSettings(); await saveInvoiceSettings({ ...s, company: { ...s.company, name: 'Oak', vatNumber: 'GB123456789' } });
  await db.inventory.add(item({ tillPrice: 12, vatCode: 'standard' }));
});
afterEach(() => vi.unstubAllGlobals());
const mug = (q = 1): TillLine => L('l1', q, 12, 'standard', 'MUG');

describe('on the day', () => {
  it('open, sell, refund, bank and close; then the card payout and the cash both match the bank', async () => {
    const t = await openTill({ till: 'Till 1', float: 50, from: 'bank', by: 'Ann' });
    const a = await sell({ id: 'a', shiftId: t.id, lines: [mug(2)], card: 0, given: 30, by: 'Ann' });
    expect([a.number, a.total, a.given, a.vat]).toEqual(['TILL1-00001', 24, 30, [{ code: 'standard', gross: 24, vat: 4 }]]);
    await sell({ id: 'b', shiftId: t.id, lines: [mug(5)], card: 60, given: 0, by: 'Ann' });
    expect((await db.inventory.toArray())[0].onHand).toBe(3);
    const r = await refund({ id: 'r', shiftId: t.id, saleId: 'a', back: [{ lineId: 'l1', quantity: 1, restock: true }], how: 'cash', reason: 'Chipped', by: 'Ann' });
    expect([r.total, r.number, (await db.inventory.toArray())[0].onHand]).toEqual([-12, 'TILL1-00003', 4]);
    expect((await notInBooks('2999-01-01')).map((x) => x.till)).toEqual(['Till 1']);
    expect(await db.journalEntries.count()).toBe(0);
    await expect(closeTill(t.id, { counted: 61, banked: 0, note: '', by: 'Ann' })).rejects.toThrow(/doesn’t match/);
    await closeTill(t.id, { counted: 61, banked: 11, note: 'Don’t know', by: 'Ann' });
    const j = await db.journalEntries.toArray();
    expect([on(j, TILL_CASH), await leftIn('till 1'), computeVatReturn(j).box1, computeVatReturn(j).box6]).toEqual([50, 50, 12, 60]);
    expect(await notInBooks('2999-01-01')).toEqual([]);
    const day = a.day;
    expect(findRecordedBankEntries({ date: day, description: 'CASH PAID IN', amount: 11, type: 'CREDIT' }, j)).toHaveLength(1);
    const w = waitingPayouts(j, CARD_MACHINE);
    expect(w.map((x) => x.amount)).toEqual([60]); expect(waitingPayouts(j)).toEqual([]);
    const line = await db.bankLines.add({ date: day, description: 'SUMUP PAYOUT', amount: 58.98, type: 'CREDIT', status: 'PENDING' } as any);
    expect(await recordPayout(line as number, [w[0].source], CARD_MACHINE)).toBe(1.02);
    expect(on(await db.journalEntries.toArray(), CARD_MACHINE)).toBe(0);
  });
  it('pressing twice is one sale and one lot of stock', async () => {
    const t = await openTill({ till: 'Till 1', float: 0, by: 'Ann' }), d = { id: 'a', shiftId: t.id, lines: [mug()], card: 12, given: 0, by: 'Ann' };
    const [x, y] = await Promise.all([sell(d), sell(d)]);
    expect([x.number, y.number, await db.tillSales.count(), (await db.inventory.toArray())[0].onHand]).toEqual(['TILL1-00001', 'TILL1-00001', 1, 9]);
  });
  it('a wrong count doesn’t stop a sale, but batches and serial numbers do, and nothing is half saved', async () => {
    const t = await openTill({ till: 'Till 1', float: 0, by: 'Ann' });
    await sell({ id: 'a', shiftId: t.id, lines: [mug(12)], card: 144, given: 0, by: 'Ann' });
    const m = (await db.inventory.toArray())[0]; expect([m.onHand, m.availableToSell]).toEqual([-2, 0]);
    await db.inventory.add(item({ sku: 'PILL', name: 'Pills', tracks: 'batch' }));
    await expect(sell({ id: 'b', shiftId: t.id, lines: [mug(), { ...L('l2', 1, 3), sku: 'PILL' }], card: 15, given: 0, by: 'Ann' })).rejects.toThrow(/batch or serial/);
    expect([await db.tillSales.count(), (await db.inventory.toArray())[0].onHand]).toEqual([1, -2]);
  });
  it('takes it off the shelf it’s on, even if its code has changed since', async () => {
    const i = (await db.inventory.toArray())[0];
    await db.inventory.update(i.id!, { syncId: 'item-1' });
    await db.stockMovements.add({ id: 'm', sku: 'OLD-CODE', itemSyncId: 'item-1', type: 'goods_in', onHandDelta: 10, reservedDelta: 0, parts: [{ place: 'shelf-1', qty: 10 }], at: '2027-01-01T00:00:00Z' });
    const t = await openTill({ till: 'Till 1', float: 0, by: 'Ann' });
    await sell({ id: 'a', shiftId: t.id, lines: [mug(2)], card: 24, given: 0, by: 'Ann' });
    expect((await db.stockMovements.get('till-a-l1'))!.parts).toEqual([{ place: 'shelf-1', qty: -2 }]);
  });
  it('refuses a bad basket whatever the screen says', async () => {
    const t = await openTill({ till: 'Till 1', float: 0, by: 'Ann' }), s = (l: Partial<TillLine>, card = 0) => sell({ id: 'z', shiftId: t.id, lines: [{ ...mug(), ...l }], card, given: 1000, by: 'Ann' });
    for (const bad of [{ quantity: 0 }, { quantity: -1 }, { quantity: NaN }, { quantity: 10_000 }, { each: -1 }, { each: 1.234 }, { each: NaN }, { code: 'overseas' as VatCode }, { name: ' ' }]) await expect(s(bad)).rejects.toThrow();
    await expect(s({}, 500)).rejects.toThrow(/more on card/);
    await expect(sell({ id: 'z', shiftId: t.id, lines: [], card: 0, given: 0, by: '' })).rejects.toThrow(/Add something/);
    const i = await loadInvoiceSettings(); await saveInvoiceSettings({ ...i, company: { ...i.company, vatNumber: '' } });
    await expect(s({})).rejects.toThrow(/VAT/);
    expect(await db.tillSales.count()).toBe(0);
  });
  it('one till each, and only the computer it’s open on can use it', async () => {
    const t = await openTill({ till: 'Till 1', float: 0, by: 'Ann' });
    await expect(openTill({ till: 'Till 2', float: 0, by: 'Ann' })).rejects.toThrow(/already open on this computer/);
    store.delete('biscuit_till_device');
    await expect(openTill({ till: 'till-1', float: 0, by: 'Bob' })).rejects.toThrow(/somewhere else/);
    await expect(sell({ id: 'a', shiftId: t.id, lines: [mug()], card: 12, given: 0, by: 'Bob' })).rejects.toThrow(/another computer/);
    await takeOver(t.id);
    await sell({ id: 'a', shiftId: t.id, lines: [mug()], card: 12, given: 0, by: 'Bob' });
    await closeTill(t.id, { counted: 0, banked: 0, note: '', by: 'Bob' });
    await expect(sell({ id: 'b', shiftId: t.id, lines: [mug()], card: 12, given: 0, by: 'Bob' })).rejects.toThrow(/closed/);
    await expect(closeTill(t.id, { counted: 0, banked: 0, note: '', by: 'Bob' })).rejects.toThrow(/closed/);
  });
  it('checks the float and what’s taken out', async () => {
    await expect(openTill({ till: ' - ', float: 0, by: '' })).rejects.toThrow(/name/);
    await expect(openTill({ till: 'Till 1', float: NaN, by: '' })).rejects.toThrow(/Count/);
    await expect(openTill({ till: 'Till 1', float: 20, by: '' })).rejects.toThrow(/came from/);
    const t = await openTill({ till: 'Till 1', float: 20, from: 'own', by: '' });
    await expect(moveCash(t.id, { kind: 'to_bank', amount: 21, note: '', by: '' })).rejects.toThrow(/only be £20.00/);
    await expect(moveCash(t.id, { kind: 'spent', amount: 2, note: '', by: '' })).rejects.toThrow(/spent on/);
    await moveCash(t.id, { kind: 'spent', amount: 2, note: 'Milk', by: '' });
    expect(expectedCash((await db.tillShifts.get(t.id))!, [])).toBe(18);
  });
});
