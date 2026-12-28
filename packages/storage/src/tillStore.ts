// packages/storage/src/tillStore.ts
//
// Saves till sales, refunds and closings. A sale, its stock and its receipt
// number are saved together or not at all. The rules are in till.ts.

import { chargesTax } from './vat';
import { addEntries } from './addToBooks';
import { db, InventoryItem } from './db';
import { newRecordId } from './contract/ids';
import { loadInvoiceSettings } from './invoiceSettings';
import { posting, SOURCE } from './postings';
import { fillBackorders, findItem, moveStock } from './stockStore';
import {
  basketTotal, cardLeft, CashKind, closeProblem, closingPostings, codeOf, expectedCash, fixedPaid, fixProblem, FloatFrom, giveBack, lineProblem, nextNumber, openProblem, PaidBy, refundFor, settle, spentProblem, TillLine, TillSale, tooMuchBack, TillShift, vatInside,
} from './till';
import type { VatCode } from './vat';
import { batchKey, holdings, movesOf, StockPart } from './warehouse';
import { homeSign } from './homeCurrency';

const now = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString('sv-SE');
const DEVICE = 'biscuit_till_device';
let spare = '';
/** This browser. A till is only ever open in one. */
export function thisDevice(): string {
  try { let d = localStorage.getItem(DEVICE); if (!d) localStorage.setItem(DEVICE, d = newRecordId()); return d; } catch { return (spare ||= newRecordId()); }
}
export const chargesVat = async () => chargesTax((await loadInvoiceSettings()).company);
export const salesIn = (shiftId: string) => db.tillSales.where('shiftId').equals(shiftId).toArray();

/** Cash left in this till when it was last closed. */
export async function leftIn(till: string): Promise<number> {
  const last = (await db.tillShifts.toArray()).filter((s) => s.closed && codeOf(s.till) === codeOf(till)).sort((a, b) => b.closed!.at.localeCompare(a.closed!.at))[0];
  return last?.closed!.left ?? 0;
}

export async function openTill(o: { till: string; float: number; from?: FloatFrom; by: string }): Promise<TillShift> {
  const till = o.till.trim().replace(/\s+/g, ' ').slice(0, 40);
  return db.transaction('rw', db.tillShifts, async () => {
    const carried = await leftIn(till), problem = openProblem({ ...o, till, carried });
    if (problem) throw new Error(problem);
    const open = (await db.tillShifts.toArray()).filter((s) => !s.closed);
    if (open.some((s) => s.device === thisDevice())) throw new Error('A till is already open on this computer. Close it first.');
    if (open.some((s) => codeOf(s.till) === codeOf(till))) throw new Error(`${till} is already open somewhere else. Close it there, or give this one another name.`);
    const s: TillShift = { id: newRecordId(), till, device: thisDevice(), openedAt: now(), day: today(), openedBy: o.by, float: o.float, carried, ...(o.float > carried ? { from: o.from } : {}), cash: [], updatedAt: now() };
    await db.tillShifts.add(s);
    return s;
  });
}

/** Carries on with a till whose browser is lost or broken. */
export const takeOver = (id: string) => db.transaction('rw', db.tillShifts, async () => {
  const all = await db.tillShifts.toArray(), s = all.find((x) => x.id === id);
  if (!s || s.closed) throw new Error('That till is closed now.');
  if (all.some((x) => !x.closed && x.device === thisDevice())) throw new Error('Close the till that’s open here first.');
  await db.tillShifts.update(id, { device: thisDevice(), updatedAt: now() });
});

async function mine(id: string): Promise<TillShift> {
  const s = await db.tillShifts.get(id);
  if (!s || s.closed) throw new Error('This till is closed. Open it again to carry on.');
  if (s.device !== thisDevice()) throw new Error('This till has been moved to another computer.');
  return s;
}

/** Which shelves a batch or serial number comes off. */
async function partsFor(item: InventoryItem, l: TillLine): Promise<StockPart[] | undefined> {
  if (!item.tracks || !l.batch) return undefined;
  if (item.tracks === 'serial' && l.quantity !== 1) throw new Error('Each serial number is for one item.');
  const code = db.stockMovements.where('sku').equals(item.sku), moves = await (item.syncId ? code.or('itemSyncId').equals(item.syncId) : code).toArray(), parts: StockPart[] = [];
  let need = l.quantity;
  for (const h of holdings(movesOf(item, moves)).filter((x) => x.batch === batchKey(l.batch!) && x.qty > 0)) { const n = Math.round(Math.min(need, h.qty) * 1000) / 1000; if (n > 0) { parts.push({ place: h.place, batch: h.batch, expires: h.expires, qty: -n }); need = Math.round((need - n) * 1000) / 1000; } }
  if (need > 0) throw new Error(`Only ${Math.round((l.quantity - need) * 1000) / 1000} of ${item.name} ${l.batch} left in stock. Choose another, or “Not sure”.`);
  return parts;
}

/** Saves a sale. The same ID twice is one sale, so pressing twice can't charge twice. */
export async function sell(d: { id: string; shiftId: string; lines: TillLine[]; card: number; given: number; by: string; contactId?: number; customerName?: string }): Promise<TillSale> {
  const registered = await chargesVat();
  if (!d.lines.length) throw new Error('Add something first.');
  for (const l of d.lines) { const p = lineProblem(l, registered); if (p) throw new Error(p); }
  const total = basketTotal(d.lines), s = settle(total, d.card, d.given);
  if ('problem' in s) throw new Error(s.problem);
  return db.transaction('rw', db.tillShifts, db.tillSales, db.inventory, db.stockMovements, async () => {
    const had = await db.tillSales.get(d.id);
    if (had) return had;
    const shift = await mine(d.shiftId);
    const sale: TillSale = {
      id: d.id, number: nextNumber(shift.till, await numbers(shift.till)), shiftId: shift.id, till: shift.till, at: now(), day: today(), by: d.by, lines: d.lines, total, vat: vatInside(d.lines),
      paid: s.paid, ...(s.change ? { given: d.given } : {}), ...(d.contactId != null ? { contactId: d.contactId, customerName: d.customerName } : {}), updatedAt: now(),
    };
    await db.tillSales.add(sale);
    for (const l of d.lines) {
      const item = l.sku ? await findItem(l.sku) : undefined;
      if (!item) continue;
      // It's in the customer's hand, so a wrong count can't stop it.
      await moveStock({ id: `till-${sale.id}-${l.id}`, sku: item.sku, type: 'dispatch', onHandDelta: -l.quantity, reservedDelta: 0, short: true, parts: await partsFor(item, l), ref: sale.number, note: 'Sold at the till', by: d.by });
    }
    return sale;
  });
}
/** From the index alone: loading every past sale would slow the till down. */
const numbers = async (till: string) => (await db.tillSales.where('number').startsWith(`${codeOf(till)}-`).keys()) as string[];

export async function refund(d: { id: string; shiftId: string; saleId: string; back: { lineId: string; quantity: number; restock: boolean }[]; how: PaidBy; reason: string; by: string }): Promise<TillSale> {
  if (!d.reason.trim()) throw new Error('Say why it’s coming back.');
  return db.transaction('rw', db.tillShifts, db.tillSales, db.inventory, db.stockMovements, db.table('dispatchOrders'), async () => {
    const had = await db.tillSales.get(d.id);
    if (had) return had;
    const shift = await mine(d.shiftId), sale = await db.tillSales.get(d.saleId);
    if (!sale) throw new Error('That receipt isn’t here.');
    const before = await db.tillSales.where('refundOf').equals(sale.id).toArray(), r = refundFor(sale, before, d.back);
    if ('problem' in r) throw new Error(r.problem);
    const paid = giveBack(r.total, d.how, cardLeft(sale, before)), cash = -(paid.find((p) => p.how === 'cash')?.amount ?? 0), inside = expectedCash(shift, await salesIn(shift.id));
    if (d.how === 'card' && r.total && !paid.some((p) => p.how === 'card')) throw new Error('None of this can go back to a card, because they didn’t pay for it by card. Give it back in cash.');
    if (cash > inside) throw new Error(`There should only be ${homeSign()}${inside.toFixed(2)} in the till.`);
    const out: TillSale = {
      id: d.id, number: nextNumber(shift.till, await numbers(shift.till)), shiftId: shift.id, till: shift.till, at: now(), day: today(), by: d.by, ...r, paid,
      refundOf: sale.id, reason: d.reason.trim().slice(0, 200), ...(sale.contactId != null ? { contactId: sale.contactId, customerName: sale.customerName } : {}), updatedAt: now(),
    };
    await db.tillSales.add(out);
    for (const l of r.lines) {
      if (!l.restock || !l.sku || !(await findItem(l.sku))) continue;
      await moveStock({ id: `till-${out.id}-${l.id}`, sku: l.sku, type: 'return', onHandDelta: l.quantity, reservedDelta: 0, parts: l.batch ? [{ batch: l.batch, expires: l.expires, qty: l.quantity }] : undefined, ref: out.number, note: `Returned, ${sale.number}`, by: d.by });
      await fillBackorders(l.sku, d.by);
    }
    return out;
  });
}

/** Of these sales and refunds, the receipts that gave back more than was paid, and by how much. */
export async function refundedTwice(sales: TillSale[]): Promise<{ sale: TillSale; extra: number }[]> {
  const ids = [...new Set(sales.map((s) => s.refundOf ?? s.id))], [of, back] = await Promise.all([db.tillSales.bulkGet(ids), db.tillSales.where('refundOf').anyOf(ids).toArray()]);
  return of.filter((s): s is TillSale => !!s).map((sale) => ({ sale, extra: tooMuchBack(sale, back) })).filter((x) => x.extra > 0);
}

/** Puts right how something was paid, until the till is closed. Saying the same thing twice changes nothing. */
export const fixPaid = (id: string, card: number, by: string) => db.transaction('rw', db.tillShifts, db.tillSales, async () => {
  const s = await db.tillSales.get(id);
  if (!s) throw new Error('That receipt isn’t here.');
  await mine(s.shiftId);
  const sale = s.refundOf ? await db.tillSales.get(s.refundOf) : s, problem = fixProblem(s, card, sale, sale ? await db.tillSales.where('refundOf').equals(sale.id).toArray() : []);
  if (problem) throw new Error(problem);
  const { given: _, ...rest } = s;
  await db.tillSales.put({ ...rest, paid: fixedPaid(s, card), paidFixedBy: by, updatedAt: now() });
});

export async function moveCash(shiftId: string, m: { kind: CashKind; amount: number; note: string; by: string; account?: string; code?: VatCode }): Promise<void> {
  if (!(m.amount > 0 && m.amount <= 100_000)) throw new Error('Enter an amount.');
  const problem = m.kind === 'spent' ? spentProblem(m, await chargesVat()) : null;
  if (problem) throw new Error(problem);
  await db.transaction('rw', db.tillShifts, db.tillSales, async () => {
    const s = await mine(shiftId), inside = expectedCash(s, await salesIn(shiftId));
    if (m.kind !== 'from_bank' && m.amount > inside) throw new Error(`There should only be ${homeSign()}${inside.toFixed(2)} in it.`);
    await db.tillShifts.update(shiftId, { cash: [...s.cash, { id: newRecordId(), at: now(), day: today(), kind: m.kind, amount: Math.round(m.amount * 100) / 100, note: m.note.trim().slice(0, 200), by: m.by, ...(m.kind === 'spent' ? { ...(m.account ? { account: m.account } : {}), code: m.code ?? 'outside_scope' as const } : {}) }], updatedAt: now() });
  });
}

/** Counts up, and puts the till's day in the books. */
export async function closeTill(shiftId: string, c: { counted: number; banked: number; note: string; by: string }): Promise<TillShift> {
  return db.transaction('rw', db.tillShifts, db.tillSales, db.journalEntries, async () => {
    const s = await mine(shiftId), sales = await salesIn(shiftId), expected = expectedCash(s, sales), problem = closeProblem({ ...c, expected });
    if (problem) throw new Error(problem);
    const done: TillShift = { ...s, closed: { at: now(), day: today(), by: c.by, counted: c.counted, expected, banked: c.banked, left: Math.round((c.counted - c.banked) * 100) / 100, note: c.note.trim().slice(0, 300) }, updatedAt: now() };
    await db.tillShifts.put(done);
    // Named after the till's day, so it can only count once whoever records it.
    for (const p of closingPostings(done, sales)) await addEntries(posting(p.entries, SOURCE.till(shiftId, p.key), `till-${shiftId}-${p.key}`));
    return done;
  });
}

/** Tills whose sales aren't in the books yet, for days up to this one. */
export const notInBooks = async (to: string) => { const open = (await db.tillShifts.toArray()).filter((s) => !s.closed); const out: TillShift[] = []; for (const s of open) if ((await salesIn(s.id)).some((x) => x.day <= to)) out.push(s); return out; };
