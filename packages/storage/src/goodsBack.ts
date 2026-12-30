// packages/storage/src/goodsBack.ts
//
// Things customers send back: written down when they arrive, looked at, and only
// then put back in stock. It never touches the money. Finance still raises the
// credit note (creditNotes.ts), which is told how many the warehouse has already
// dealt with so the same ones can't go back into stock twice.

import type { Table } from 'dexie';
import { newRecordId } from './contract/ids';
import { db } from './db';
import { randomRef } from './refs';
import type { OrderLine } from './stock';
import { fillBackorders, findItem, moveStock } from './stockStore';
import type { StockPart } from './warehouse';

export const BACK_WHY = ['Not wanted', 'Damaged on the way', 'Faulty', 'Wrong item sent', 'Too many sent', 'Other'] as const;
export const REST = { scrap: 'Thrown away', supplier: 'Going back to the supplier', repair: 'Being repaired', customer: 'Sent back to the customer' } as const;
export interface GoodsBack {
  id: string;
  number: string;
  orderId: string;
  orderNumber: string;
  contactId?: number;
  customer: string;
  lineId: string;
  sku?: string;
  name: string;
  qty: number;
  why: string;
  note?: string;
  status: 'waiting' | 'done';
  /** How many were fit to sell. */
  good?: number;
  rest?: keyof typeof REST;
  found?: string;
  arrivedAt: string;
  by?: string;
  checkedAt?: string;
  checkedBy?: string;
}
/** What an order line remembers. `checkedBack` is how many the warehouse has looked at; `creditedBack`, how many of those a credit note has since covered. */
export type SentLine = OrderLine & { returnedQty?: number; checkedBack?: number; creditedBack?: number };
interface SentOrder { id: string; orderNumber: string; customer: string; contactId?: number; status: string; dispatchedAt?: string; items: SentLine[] }

const n = (v: unknown) => Number(v) || 0;
/** Looked at in the warehouse, and not on a credit note yet. */
export const notCredited = (l: SentLine) => Math.max(0, n(l.checkedBack) - n(l.creditedBack));
/** How many of a line could still turn up. */
export const canComeBack = (l: SentLine, o: Pick<SentOrder, 'id'>, all: GoodsBack[]) => Math.max(0, n(l.quantity) - n(l.returnedQty) - notCredited(l) - all.filter((g) => g.status === 'waiting' && g.orderId === o.id && g.lineId === l.id).reduce((t, g) => t + g.qty, 0));

export async function bookBack(p: { orderId: string; lineId: string; qty: number; why: string; note?: string; by?: string }): Promise<GoodsBack> {
  const orders = db.table('dispatchOrders') as Table<SentOrder, string>;
  return db.transaction('rw', orders, db.goodsBack, async () => {
    const o = await orders.get(p.orderId), l = o?.items.find((x) => x.id === p.lineId);
    if (!o || !l || o.status !== 'Dispatched') throw new Error('Choose something from an order that’s been sent.');
    if (!Number.isInteger(p.qty) || p.qty < 1) throw new Error('Say how many came back.');
    const most = canComeBack(l, o, await db.goodsBack.toArray());
    if (p.qty > most) throw new Error(most ? `Only ${most} of those could still come back.` : 'All of those have already come back.');
    const row: GoodsBack = { id: newRecordId(), number: randomRef('BACK', 6), orderId: o.id, orderNumber: o.orderNumber, contactId: o.contactId, customer: o.customer, lineId: l.id, sku: l.sku, name: l.name, qty: p.qty, why: p.why, note: p.note?.trim() || undefined, status: 'waiting', arrivedAt: new Date().toISOString(), by: p.by };
    await db.goodsBack.add(row);
    return row;
  });
}

/** Records what they were like. The good ones go into stock, and nothing else does. */
export async function checkBack(id: string, v: { good: number; rest?: keyof typeof REST; found?: string; place?: string; batch?: string; by?: string }): Promise<GoodsBack> {
  const orders = db.table('dispatchOrders') as Table<SentOrder, string>;
  const done = await db.transaction('rw', [orders, db.goodsBack, db.inventory, db.stockMovements], async () => {
    const g = await db.goodsBack.get(id);
    if (!g) throw new Error('That isn’t here any more.');
    if (g.status === 'done') throw new Error('Somebody has already checked these.');
    if (!Number.isInteger(v.good) || v.good < 0 || v.good > g.qty) throw new Error(`Say how many can be sold again, from 0 to ${g.qty}.`);
    if (v.good < g.qty && !v.rest) throw new Error('Say what’s happening to the others.');
    const item = g.sku ? await findItem(g.sku) : undefined;
    if (v.good && item) {
      if (item.tracks && !v.batch?.trim()) throw new Error(item.tracks === 'serial' ? 'Add the serial number that’s on it.' : 'Add the batch number that’s on them.');
      if (item.tracks === 'serial' && v.good > 1) throw new Error('Check things with serial numbers in one at a time.');
      const parts: StockPart[] = v.place || v.batch?.trim() ? [{ place: v.place || undefined, batch: v.batch, qty: v.good }] : [];
      // Named after the return, so two people checking it apart can't put them in stock twice.
      await moveStock({ id: `back-${g.id}`, sku: item.sku, type: 'return', onHandDelta: v.good, reservedDelta: 0, parts, ref: g.orderNumber, note: `Came back, ${g.number}`, by: v.by });
    }
    const o = await orders.get(g.orderId);
    if (o) await orders.put({ ...o, items: o.items.map((l) => (l.id === g.lineId ? { ...l, checkedBack: n(l.checkedBack) + g.qty } : l)) });
    const row: GoodsBack = { ...g, status: 'done', good: v.good, rest: v.good < g.qty ? v.rest : undefined, found: v.found?.trim() || undefined, checkedAt: new Date().toISOString(), checkedBy: v.by };
    await db.goodsBack.put(row);
    return row;
  });
  if (done.good && done.sku) await fillBackorders(done.sku, v.by);
  return done;
}

/**
 * Two people checked the same return apart and gave different answers. The stock went up
 * once, by one of them. Once somebody has chosen the other answer, this puts the count
 * right. `unsettled` holds the sync IDs of returns still waiting for a person to choose.
 */
export async function settleBack(unsettled: Set<string>): Promise<number> {
  let put = 0;
  for (const g of (await db.goodsBack.toArray()) as (GoodsBack & { syncId?: string })[]) {
    if (g.status !== 'done' || !g.sku || unsettled.has(g.syncId ?? '')) continue;
    const moves = await db.stockMovements.where('id').startsWith(`back-${g.id}`).toArray();
    const off = Math.round((n(g.good) - moves.reduce((t, m) => t + n(m.onHandDelta), 0)) * 1000) / 1000;
    if (!moves.length || !off) continue;
    // To or from the same shelf and batch, if it went to one. The name's the same on every computer, so it happens once.
    const at = moves.find((m) => m.id === `back-${g.id}`)?.parts, parts = at?.length === 1 ? [{ ...at[0], qty: off }] : undefined;
    await moveStock({ id: `back-${g.id}-${moves.length}-${n(g.good)}`, sku: moves[0].sku, type: 'return', onHandDelta: off, reservedDelta: 0, short: true, parts, ref: g.orderNumber, note: `Put right, ${g.number}: ${n(g.good)} could be sold again`, by: g.checkedBy });
    put++;
  }
  return put;
}

/** Written down by mistake. Only before they've been checked. */
export async function notBack(id: string): Promise<void> {
  await db.transaction('rw', db.goodsBack, async () => {
    const g = await db.goodsBack.get(id);
    if (g?.status === 'done') throw new Error('These have been checked, so they stay on record.');
    await db.goodsBack.delete(id);
  });
}

/** Lines the warehouse has checked that nobody has been credited for. */
export const waitingForCredit = (orders: SentOrder[]): { order: SentOrder; line: SentLine; qty: number }[] => orders.filter((o) => o.status === 'Dispatched').flatMap((order) => (order.items || []).flatMap((line) => (notCredited(line) ? [{ order, line, qty: notCredited(line) }] : [])));
