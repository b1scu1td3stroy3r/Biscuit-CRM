// packages/storage/src/tillStore.ts
//
// Saves till sales, refunds and closings. A sale, its stock and its receipt
// number are saved together or not at all. The rules are in till.ts.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { loadInvoiceSettings } from './invoiceSettings';
import { posting, SOURCE } from './postings';
import { findItem, moveStock } from './stockStore';
import {
  basketTotal, CashKind, closeProblem, closingPostings, codeOf, expectedCash, FloatFrom, lineProblem, nextNumber, openProblem, PaidBy, refundFor, settle, TillLine, TillSale, TillShift, vatInside,
} from './till';

const now = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString('sv-SE');
const DEVICE = 'biscuit_till_device';
let spare = '';
/** This browser. A till is only ever open in one. */
export function thisDevice(): string {
  try { let d = localStorage.getItem(DEVICE); if (!d) localStorage.setItem(DEVICE, d = newRecordId()); return d; } catch { return (spare ||= newRecordId()); }
}
export const chargesVat = async () => !!(await loadInvoiceSettings()).company.vatNumber?.trim();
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
      if (item.tracks) throw new Error(`${item.name} is followed by batch or serial number, so sell it with an order instead.`);
      // It's in the customer's hand, so a wrong count can't stop it.
      await moveStock({ id: `till-${sale.id}-${l.id}`, sku: item.sku, type: 'dispatch', onHandDelta: -l.quantity, reservedDelta: 0, short: true, ref: sale.number, note: 'Sold at the till', by: d.by });
    }
    return sale;
  });
}
/** From the index alone: loading every past sale would slow the till down. */
const numbers = async (till: string) => (await db.tillSales.where('number').startsWith(`${codeOf(till)}-`).keys()) as string[];

export async function refund(d: { id: string; shiftId: string; saleId: string; back: { lineId: string; quantity: number; restock: boolean }[]; how: PaidBy; reason: string; by: string }): Promise<TillSale> {
  if (!d.reason.trim()) throw new Error('Say why it’s coming back.');
  return db.transaction('rw', db.tillShifts, db.tillSales, db.inventory, db.stockMovements, async () => {
    const had = await db.tillSales.get(d.id);
    if (had) return had;
    const shift = await mine(d.shiftId), sale = await db.tillSales.get(d.saleId);
    if (!sale) throw new Error('That receipt isn’t here.');
    const r = refundFor(sale, await db.tillSales.where('refundOf').equals(sale.id).toArray(), d.back);
    if ('problem' in r) throw new Error(r.problem);
    const out: TillSale = {
      id: d.id, number: nextNumber(shift.till, await numbers(shift.till)), shiftId: shift.id, till: shift.till, at: now(), day: today(), by: d.by, ...r, paid: [{ how: d.how, amount: r.total }],
      refundOf: sale.id, reason: d.reason.trim().slice(0, 200), ...(sale.contactId != null ? { contactId: sale.contactId, customerName: sale.customerName } : {}), updatedAt: now(),
    };
    await db.tillSales.add(out);
    for (const l of r.lines) if (l.restock && l.sku && await findItem(l.sku)) await moveStock({ id: `till-${out.id}-${l.id}`, sku: l.sku, type: 'return', onHandDelta: l.quantity, reservedDelta: 0, ref: out.number, note: `Returned, ${sale.number}`, by: d.by });
    return out;
  });
}

export async function moveCash(shiftId: string, m: { kind: CashKind; amount: number; note: string; by: string }): Promise<void> {
  if (!(m.amount > 0 && m.amount <= 100_000)) throw new Error('Enter an amount.');
  if (m.kind === 'spent' && !m.note.trim()) throw new Error('Say what it was spent on.');
  await db.transaction('rw', db.tillShifts, db.tillSales, async () => {
    const s = await mine(shiftId), inside = expectedCash(s, await salesIn(shiftId));
    if (m.kind !== 'from_bank' && m.amount > inside) throw new Error(`There should only be £${inside.toFixed(2)} in it.`);
    await db.tillShifts.update(shiftId, { cash: [...s.cash, { id: newRecordId(), at: now(), day: today(), kind: m.kind, amount: Math.round(m.amount * 100) / 100, note: m.note.trim().slice(0, 200), by: m.by }], updatedAt: now() });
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
    for (const p of closingPostings(done, sales)) await db.journalEntries.bulkAdd(posting(p.entries, SOURCE.till(shiftId, p.key), `till-${shiftId}-${p.key}`));
    return done;
  });
}

/** Tills whose sales aren't in the books yet, for days up to this one. */
export const notInBooks = async (to: string) => { const open = (await db.tillShifts.toArray()).filter((s) => !s.closed); const out: TillShift[] = []; for (const s of open) if ((await salesIn(s.id)).some((x) => x.day <= to)) out.push(s); return out; };
