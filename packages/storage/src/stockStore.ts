// packages/storage/src/stockStore.ts
//
// The one place stock counts change. Each change updates the item and writes
// a movement in the same transaction, so counts and history always agree.

import { dayHere } from './country';
import { costsHidden } from './costs';
import { needBooks } from './inMoney';
import { posting, SOURCE } from './postings';
import { forOrder, paidByCard } from './cardOrders';
import { db, InventoryItem } from './db';
import { localDocs } from './localDocs';
import { withoutOldSampleStock } from './sampleData';
import { advanceCustomer } from './customerStage';
import { newRecordId } from './contract/ids';
import {
  MovementType, OrderLine, POLike, POReceipt, SupplierInvoice, allocateBackorders, available, normaliseSku, planReservation,
  poLines, poReceiptStatus, receive, skuFromName, stockStatus, threeWayMatch,
} from './stock';
import { newCheck } from './qualityChecks';
import { buyCode, postingsForPurchaseInvoice } from './vat';
import { formatMoney } from './invoicing';
import { home } from './homeCurrency';
import { batchKey, holdings, loose, movesOf, partsProblem, StockPart, suggest } from './warehouse';

const now = () => new Date().toISOString();
/** Things measured in kg or metres: 0.1 + 0.2 is 0.3 here. */
const tidy = (n: number) => Math.round(n * 1000) / 1000;

export function withStatus(i: InventoryItem): InventoryItem {
  const level = { sku: i.sku, name: i.name, onHand: Number(i.onHand) || 0, reserved: Number(i.reserved) || 0, reorderPoint: i.reorderPoint, reorderQty: i.reorderQty };
  return { ...i, onHand: level.onHand, reserved: level.reserved, availableToSell: available(level), status: stockStatus(level), updatedAt: now() };
}

export async function findItem(sku: string): Promise<InventoryItem | undefined> {
  const k = normaliseSku(sku);
  return (await db.inventory.where('sku').equals(k).first()) || (await db.inventory.filter(i => normaliseSku(i.sku) === k).first());
}

/** Moves stock and records why. Creates the item on goods in if it doesn't exist yet. */
export async function moveStock(p: { /** For a movement that must only happen once, whoever records it. */ id?: string; sku: string; type: MovementType; onHandDelta: number; reservedDelta: number; ref?: string; note?: string; by?: string; name?: string; location?: string;
  /** Which places and batches. Left out, stock going out comes from wherever it is, except batches and serial numbers, which are never guessed. */
  parts?: StockPart[];
  /** It has already gone, so record it even if the count says there weren't enough. */
  short?: boolean }) {
  const sku = normaliseSku(p.sku);
  await db.transaction('rw', db.inventory, db.stockMovements, async () => {
    let item = await findItem(sku);
    if (!item) {
      if (p.type !== 'goods_in' && p.type !== 'opening' && p.type !== 'adjust') throw new Error(`No stock item with SKU ${sku}.`);
      const id = await db.inventory.add(withStatus({ sku, name: p.name || sku, category: 'General', binLocation: p.location || '', onHand: 0, reserved: 0, availableToSell: 0, status: 'Critical', updatedAt: now() }));
      item = await db.inventory.get(id);
    }
    const next = withStatus({ ...item!, onHand: tidy((Number(item!.onHand) || 0) + p.onHandDelta), reserved: tidy(Math.max(0, (Number(item!.reserved) || 0) + p.reservedDelta)), binLocation: p.location || item!.binLocation });
    if (next.onHand < 0 && p.type !== 'adjust' && !p.short) throw new Error(`Not enough ${item!.name} in stock (${item!.onHand} on hand).`);
    let parts: StockPart[] | undefined = p.parts?.map((x) => ({ place: x.place || undefined, batch: x.batch?.trim() ? batchKey(x.batch) : undefined, expires: x.expires || undefined, qty: x.qty }));
    if (parts?.length || (!parts && p.onHandDelta < 0 && !item!.tracks)) {
      // Only this item's, by its code or its ID: loading every movement makes a till slow.
      const byCode = db.stockMovements.where('sku').anyOf([...new Set([item!.sku, sku])]);
      const mine = await (item!.syncId ? byCode.or('itemSyncId').equals(item!.syncId) : byCode).toArray();
      const held = holdings(movesOf(item!, mine));
      const problem = parts && partsProblem(parts, p.onHandDelta, item!, held);
      if (problem) throw new Error(problem);
      if (!parts && held.length) parts = suggest(held, loose(Number(item!.onHand) || 0, held), -p.onHandDelta, dayHere()).parts.map((x) => ({ ...x, qty: -x.qty }));
    }
    await db.inventory.update(item!.id!, { ...next });
    await db.stockMovements.add({ id: p.id ?? newRecordId(), sku, itemSyncId: item!.syncId, type: p.type, onHandDelta: p.onHandDelta,
      // What actually changed: reserved never goes below zero, and history must add up to the count.
      reservedDelta: tidy(next.reserved - (Number(item!.reserved) || 0)), ...(parts?.length ? { parts } : {}), ref: p.ref, note: p.note, by: p.by, at: now() });
  });
}

/** A stock count: sets on-hand to what was counted, with the difference as an adjustment. */
export async function countStock(sku: string, counted: number, reason: string, by?: string) {
  const item = await findItem(sku);
  if (!item) throw new Error('Item not found.');
  const delta = tidy(counted - (Number(item.onHand) || 0));
  if (delta === 0) return;
  if (counted < (Number(item.reserved) || 0)) throw new Error(`${item.reserved} are reserved for orders: release those first, or count again.`);
  await moveStock({ sku, type: 'adjust', onHandDelta: delta, reservedDelta: 0, note: reason, by });
}

/** One-off: moves stock kept by older versions (a JSON block) into the stock table. */
export async function migrateLegacyStock(): Promise<number> {
  let rows: any[] = [];
  try { rows = JSON.parse(localDocs.getItem('biscuit_crm_inventory') || '[]'); } catch { rows = []; }
  if (!Array.isArray(rows) || !rows.length) return 0;
  rows = withoutOldSampleStock(rows); // never carry over the made-up demo stock older versions seeded
  let moved = 0;
  for (const r of rows) {
    const sku = normaliseSku(r.sku || skuFromName(r.item || r.name || ''));
    if (await findItem(sku)) continue;
    await db.inventory.add(withStatus({ sku, name: r.item || r.name || sku, category: r.category || 'General', binLocation: r.location || r.binLocation || '', onHand: Number(r.onHand) || 0, reserved: Number(r.reserved) || 0, availableToSell: 0, reorderPoint: Number(r.reorderLevel ?? r.reorderPoint) || undefined, status: 'Healthy', updatedAt: now() }));
    await db.stockMovements.add({ id: newRecordId(), sku, type: 'opening', onHandDelta: Number(r.onHand) || 0, reservedDelta: Number(r.reserved) || 0, note: 'Moved from the old stock list', at: now() });
    moved++;
  }
  localDocs.setItem('biscuit_crm_inventory', '[]');
  return moved;
}

// ---------------------------------------------------------------- sales orders

export async function reserveForOrder(orderNumber: string, lines: Omit<OrderLine, 'reservedQty' | 'status'>[], by?: string, /** For something that must only be reserved once, whoever does it. */ once?: string) {
  const stock = (await db.inventory.toArray()).map(i => ({ sku: normaliseSku(i.sku), name: i.name, onHand: i.onHand, reserved: i.reserved }));
  const plan = planReservation(lines, stock);
  for (const [n, m] of plan.moves.entries()) await moveStock({ ...(once ? { id: `${once}-${n}-${m.sku}` } : {}), sku: m.sku, type: 'reserve', onHandDelta: 0, reservedDelta: m.qty, ref: orderNumber, by });
  return plan;
}

/** The stock movement that says an order's goods have left, if they have. They all go together. */
async function alreadySent(order: { orderNumber: string; items: OrderLine[] }) {
  const skus = [...new Set((order.items ?? []).flatMap((l) => (l.sku ? [normaliseSku(l.sku), l.sku] : [])))];
  return skus.length && order.orderNumber ? db.stockMovements.where('sku').anyOf(skus).filter((m) => m.type === 'dispatch' && m.ref === order.orderNumber).first() : undefined;
}

export async function dispatchOrder(orderId: string, by?: string) {
  const { done, fresh } = await db.transaction('rw', db.table('dispatchOrders'), db.inventory, db.stockMovements, async () => {
    const order: any = await db.table('dispatchOrders').get(orderId);
    if (!order) throw new Error('Order not found.');
    if (order.status === 'Dispatched') return { done: order, fresh: false };
    // Somebody else has sent it, and this computer only has the news about the stock, or an older version of the order was kept.
    const gone = await alreadySent(order);
    for (const [i, l] of (order.items as OrderLine[]).entries()) {
      if (gone || !l.sku || !(l.reservedQty! > 0)) continue;
      const picked = l.picks && l.picks.reduce((t, x) => t + x.qty, 0) <= l.reservedQty! ? l.picks.map((x) => ({ ...x, qty: -x.qty })) : undefined;
      // Named after the order and the line, so two people sending it apart can't take the stock twice.
      await moveStock({ id: `sent-${order.id}-${i}`, sku: l.sku, type: 'dispatch', onHandDelta: -l.reservedQty!, reservedDelta: -l.reservedQty!, parts: picked, ref: order.orderNumber, by });
    }
    const done = { ...order, status: 'Dispatched', dispatchedAt: gone?.at ?? now(), items: order.items.map((l: OrderLine) => ({ ...l, status: 'Dispatched' })) };
    await db.table('dispatchOrders').put(done);
    return { done, fresh: !gone };
  });
  if (fresh) await advanceCustomer(done.contactId, 'dispatched');
  return done;
}

export async function cancelOrder(orderId: string, by?: string) {
  const order: any = await db.table('dispatchOrders').get(orderId);
  if (!order || order.status === 'Dispatched') throw new Error('Dispatched orders can’t be cancelled. If the goods come back, raise a credit note in Finance → Credit Control.');
  if (await alreadySent(order)) throw new Error('These goods have already been sent, so the order can’t be cancelled. Press Dispatch to mark it as sent.');
  for (const l of order.items as OrderLine[]) {
    if (l.sku && l.reservedQty! > 0) await moveStock({ sku: l.sku, type: 'release', onHandDelta: 0, reservedDelta: -l.reservedQty!, ref: order.orderNumber, note: 'Order cancelled', by });
  }
  await db.table('dispatchOrders').put({ ...order, status: 'Cancelled', cancelledAt: now(), items: order.items.map((l: OrderLine) => ({ ...l, reservedQty: 0 })) });
}

// ---------------------------------------------------------------- purchase orders

export async function receiveGoods(poId: string, delivered: { index: number; qty: number; /** Hold it until it's been checked. */ check?: boolean; /** Where it was put, and its batch or serial numbers. */ parts?: StockPart[] }[], opts: { deliveryNote?: string; location?: string; by?: string }) {
  const costLater = await costsHidden();
  // All of a delivery or none of it, so a wrong batch on the last line can't leave the rest half booked in.
  return db.transaction('rw', [db.table('purchaseOrders'), db.table('dispatchOrders'), db.inventory, db.stockMovements, db.qualityChecks], async () => {
  const po: any = await db.table('purchaseOrders').get(poId);
  if (!po) throw new Error('Purchase order not found.');
  if (po.status === 'Cancelled') throw new Error('This purchase order was cancelled.');
  const lines = poLines(po);
  const { lines: after, warnings } = receive(lines, delivered);
  const receipt: POReceipt = { id: newRecordId(), at: now(), deliveryNote: opts.deliveryNote, by: opts.by, lines: [], ...(costLater ? { costLater } : {}) };
  for (const d of delivered) {
    const l = lines[d.index];
    if (!l || !(d.qty > 0)) continue;
    const sku = normaliseSku(l.sku || skuFromName(l.name));
    after[d.index].sku = sku;
    receipt.lines.push({ sku, name: l.name, qty: d.qty });
    const tracks = (await findItem(sku))?.tracks, parts = d.parts?.length ? d.parts : undefined;
    if (tracks && (parts ?? []).filter((x) => x.batch?.trim()).reduce((t, x) => t + x.qty, 0) !== d.qty) throw new Error(tracks === 'serial' ? `Add ${d.qty} serial numbers for ${l.name}.` : `Add the batch number for ${l.name}.`);
    await moveStock({ sku, name: l.name, location: opts.location, type: 'goods_in', onHandDelta: d.qty, reservedDelta: d.check ? d.qty : 0, parts, ref: po.poNumber, note: opts.deliveryNote ? `Delivery note ${opts.deliveryNote}` : undefined, by: opts.by });
    const item = await findItem(sku);
    if (item && l.unitCost > 0) await db.inventory.update(item.id!, { unitCost: l.unitCost, preferredVendor: item.preferredVendor || po.vendorName });
    if (d.check) await db.qualityChecks.put(newCheck({ poId, poNumber: po.poNumber, vendorName: po.vendorName || '', sku, name: l.name, quantity: d.qty, ...(parts ? { parts } : {}) }));
    else await fillBackorders(sku, opts.by);
  }
  if (!receipt.lines.length) throw new Error('Enter how many arrived.');
  const status = poReceiptStatus(after);
  await db.table('purchaseOrders').put({ ...po, lines: after, receipts: [...(po.receipts || []), receipt], status: status === 'Received' ? 'Received' : 'Part received', receivedAt: status === 'Received' ? now() : po.receivedAt });
  return { warnings, status };
  });
}

/** New stock goes to orders waiting for it, oldest first. */
export async function fillBackorders(sku: string, by?: string) {
  const item = await findItem(sku);
  if (!item) return;
  const free = tidy(available({ onHand: item.onHand, reserved: item.reserved }));
  if (free <= 0) return;
  const orders: any[] = await db.table('dispatchOrders').toArray();
  const plan = allocateBackorders(orders, sku, free);
  for (const a of plan) {
    const o = orders.find(x => x.id === a.orderId);
    await moveStock({ sku, type: 'reserve', onHandDelta: 0, reservedDelta: a.qty, ref: o.orderNumber, note: 'Back order filled', by });
    o.items = o.items.map((l: OrderLine) => {
      if (l.id !== a.lineId) return l;
      const reservedQty = (l.reservedQty || 0) + a.qty;
      return { ...l, reservedQty, status: reservedQty >= l.quantity ? 'Reserved' : 'Backordered' };
    });
    await db.table('dispatchOrders').put(o);
  }
}

export async function recordSupplierInvoice(poId: string, inv: Omit<SupplierInvoice, 'match' | 'approvedAt' | 'approvedBy'>) {
  if (await costsHidden()) throw new Error('Checking a supplier’s invoice needs someone who can see what things cost.');
  const po: any = await db.table('purchaseOrders').get(poId);
  if (!po) throw new Error('Purchase order not found.');
  if (po.supplierInvoice?.approvedAt) throw new Error('An invoice for this order is already approved for payment.');
  const match = threeWayMatch(po as POLike, inv);
  const saved: SupplierInvoice = { ...inv, match };
  await db.table('purchaseOrders').put({ ...po, supplierInvoice: saved });
  return match;
}

/** The order says it was paid by card, and the payment isn't on this computer. */
export class CardPaymentMissing extends Error {
  constructor(po: string) { super(`${po} is marked as paid by card, but the payment isn’t on this computer. If you share with a team, sync and try again.`); this.name = 'CardPaymentMissing'; }
}

/**
 * Approves a checked invoice for payment: it goes to Finance's payables and, on invoice basis, the ledger.
 * An order paid by card is in both already, so only what the invoice comes to over that is left to pay.
 * Returns something to tell the person, if there is anything.
 */
export async function approveSupplierInvoice(poId: string, by: string, overrideNote: string | undefined, vatBasis: 'invoice' | 'cash', evenSo = false): Promise<string | undefined> {
  needBooks('Approving a supplier’s invoice puts a bill in the books');
  if (await costsHidden()) throw new Error('Approving a supplier’s invoice needs someone who can see what things cost.');
  const po: any = await db.table('purchaseOrders').get(poId);
  const inv: SupplierInvoice | undefined = po?.supplierInvoice;
  if (!inv?.match) throw new Error('Check the invoice first.');
  if (inv.approvedAt) return;
  if (!inv.match.ok && !overrideNote?.trim()) throw new Error('This invoice doesn’t match: write why it should be paid anyway.');
  const card = await paidByCard(po.poNumber);
  // The order can get here before its payment does. Billing it now would have it paid twice.
  if (po.isPaidUpfront && !card && !evenSo) throw new CardPaymentMissing(po.poNumber);
  const p2 = (n: number) => Math.round(n * 100) / 100;
  const billed = p2(inv.match.invoiceNet + (Number(inv.vat) || 0));
  const net = card ? p2(inv.match.invoiceNet - card.netAmount) : inv.match.invoiceNet;
  const vat = p2((Number(inv.vat) || 0) - (card?.vatAmount ?? 0));
  const gross = p2(net + vat);
  if (card && !(net >= 0 && vat >= 0 && gross > 0.02)) {
    await db.table('purchaseOrders').put({ ...po, supplierInvoice: { ...inv, approvedAt: now(), approvedBy: by, overrideNote: overrideNote?.trim() || undefined } });
    const same = Math.abs(net) <= 0.02 && Math.abs(vat) <= 0.02, money = (n: number) => formatMoney(n, home());
    return same ? `Already paid by card, so there’s nothing left to pay.` : `This was paid by card: ${money(card.grossAmount)}, with ${money(card.vatAmount)} of it VAT. The invoice says ${money(billed)}, with ${money(Number(inv.vat) || 0)} VAT. Nothing was added to pay. Put the difference right in Finance, or ask your accountant.`;
  }
  const ref = `${inv.number} ${forOrder(po.poNumber)}`;
  if (vatBasis === 'invoice') {
    // The label follows the VAT charged; the amount reclaimed is exactly what's on the invoice, whatever mix of rates it has.
    const code = buyCode(net, vat);
    await db.journalEntries.bulkAdd(posting(postingsForPurchaseInvoice({ date: inv.date || dayHere(), reference: inv.number, memo: `Supplier invoice from ${po.vendorName} for ${po.poNumber}`, net, vat, code }), SOURCE.bill(`po-${poId}`)) as any);
  }
  // Orders sent by older versions left an estimated bill behind. The real invoice replaces it, or it would be paid twice.
  const estimates = (await db.table('financialTransactions').toArray()).filter((t: any) => t.type === 'outgoing' && t.status === 'Pending' && t.reference === po.poNumber && t.counterparty === po.vendorName);
  await db.table('financialTransactions').bulkDelete(estimates.map((t: any) => t.id));
  await db.table('financialTransactions').put({ id: newRecordId(), type: 'outgoing', category: 'Supplier Payable', reference: ref, counterparty: po.vendorName, grossAmount: gross, vatAmount: vat, netAmount: net, status: 'Pending', paymentMethod: 'Bank Transfer', timestamp: now(), recordedAt: now(), ...(card ? { overCard: true } : {}) } as any);
  await db.table('purchaseOrders').put({ ...po, supplierInvoice: { ...inv, approvedAt: now(), approvedBy: by, overrideNote: overrideNote?.trim() || undefined } });
  if (card) return `${formatMoney(card.grossAmount, home())} of this was paid by card. The other ${formatMoney(gross, home())} is waiting in Finance to be paid.`;
}
