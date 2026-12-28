// packages/storage/src/stock.ts
//
// Stock rules: one count per SKU, changed only by movements (goods in,
// reserve, release, dispatch, adjustment), so every number can be traced.
// Covers the full lifecycle: purchase order → goods in → reserve → pick →
// pack → dispatch, plus the purchase order / delivery / supplier invoice check
// (three-way match) before a supplier is paid. Pure functions.

import { homeSign } from './homeCurrency';

export interface StockLevel {
  sku: string;
  name: string;
  onHand: number;
  reserved: number;
  reorderPoint?: number;
  reorderQty?: number;
}

export type MovementType = 'goods_in' | 'reserve' | 'release' | 'dispatch' | 'adjust' | 'return' | 'opening' | 'transfer' | 'used' | 'made';

export interface StockMovement {
  id: string;
  sku: string;
  /** The item's team-sync ID, once it has one. */
  itemSyncId?: string;
  type: MovementType;
  /** Change to on-hand (goods in +, dispatch −, adjust ±). */
  onHandDelta: number;
  /** Change to reserved (reserve +, release −, dispatch −). */
  reservedDelta: number;
  /** Which places and batches it touched, if anyone said (warehouse.ts). */
  parts?: import('./warehouse').StockPart[];
  ref?: string;
  note?: string;
  by?: string;
  at: string;
}

export const available = (s: Pick<StockLevel, 'onHand' | 'reserved'>) => Math.max(0, (Number(s.onHand) || 0) - (Number(s.reserved) || 0));

export function stockStatus(s: StockLevel): 'Healthy' | 'Low Stock' | 'Critical' {
  const a = available(s);
  if (a <= 0) return 'Critical';
  if (s.reorderPoint != null && a <= s.reorderPoint) return 'Low Stock';
  return 'Healthy';
}

export function needsReorder(s: StockLevel): boolean {
  return s.reorderPoint != null && s.reorderPoint >= 0 && available(s) <= s.reorderPoint;
}

/** Suggested quantity to order: the reorder quantity, or enough to get back to twice the reorder point. */
export function suggestedOrderQty(s: StockLevel): number {
  if (s.reorderQty && s.reorderQty > 0) return s.reorderQty;
  const target = Math.max(1, (s.reorderPoint || 0) * 2);
  return Math.max(1, target - available(s));
}

export function normaliseSku(s: string): string {
  return String(s || '').trim().toUpperCase().replace(/\s+/g, '-');
}

export function skuFromName(name: string): string {
  return normaliseSku(String(name || '').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).slice(0, 4).join('-')) || 'ITEM';
}

/** Applies a movement to a stock level. */
export function applyMovement<T extends StockLevel>(s: T, m: Pick<StockMovement, 'onHandDelta' | 'reservedDelta'>): T {
  return { ...s, onHand: (Number(s.onHand) || 0) + m.onHandDelta, reserved: Math.max(0, (Number(s.reserved) || 0) + m.reservedDelta) };
}

// ---------------------------------------------------------------- sales orders

export interface OrderLine {
  id: string;
  sku?: string;
  name: string;
  quantity: number;
  /** How many are reserved against stock. The rest is on back order. */
  reservedQty?: number;
  location?: string;
  /** Which places and batches it was picked from. */
  picks?: import('./warehouse').StockPart[];
  status: 'Reserved' | 'Picked' | 'Packaged' | 'Dispatched' | 'Backordered';
}

export interface ReservePlan {
  lines: OrderLine[];
  moves: { sku: string; qty: number }[];
  shortfalls: { name: string; sku?: string; short: number }[];
}

/** Reserves what's available for each line; anything short goes on back order. */
export function planReservation(lines: Omit<OrderLine, 'reservedQty' | 'status'>[], stock: StockLevel[]): ReservePlan {
  const left = new Map(stock.map(s => [normaliseSku(s.sku), available(s)]));
  const out: OrderLine[] = [];
  const moves: ReservePlan['moves'] = [];
  const shortfalls: ReservePlan['shortfalls'] = [];
  for (const l of lines) {
    const sku = l.sku ? normaliseSku(l.sku) : undefined;
    const qty = Math.max(0, Number(l.quantity) || 0);
    if (!sku || !left.has(sku)) {
      // Not a stocked item (a service, or not set up yet): nothing to reserve.
      out.push({ ...l, sku, quantity: qty, reservedQty: 0, status: 'Reserved' });
      if (sku) shortfalls.push({ name: l.name, sku, short: qty });
      continue;
    }
    const can = Math.min(qty, left.get(sku)!);
    left.set(sku, left.get(sku)! - can);
    if (can > 0) moves.push({ sku, qty: can });
    if (can < qty) shortfalls.push({ name: l.name, sku, short: qty - can });
    out.push({ ...l, sku, quantity: qty, reservedQty: can, status: can < qty ? 'Backordered' : 'Reserved' });
  }
  return { lines: out, moves, shortfalls };
}

/** Back-ordered lines that newly received stock can fill, oldest order first. */
export function allocateBackorders<O extends { id: string; recordedAt?: string; status: string; items: OrderLine[] }>(orders: O[], sku: string, qty: number): { orderId: string; lineId: string; qty: number }[] {
  const key = normaliseSku(sku);
  let left = qty;
  const out: { orderId: string; lineId: string; qty: number }[] = [];
  const open = [...orders].filter(o => o.status !== 'Dispatched' && o.status !== 'Cancelled').sort((a, b) => String(a.recordedAt || '').localeCompare(String(b.recordedAt || '')));
  for (const o of open) {
    for (const l of o.items) {
      if (left <= 0) return out;
      if (normaliseSku(l.sku || '') !== key) continue;
      const short = (l.quantity || 0) - (l.reservedQty || 0);
      if (short <= 0) continue;
      const give = Math.min(short, left);
      out.push({ orderId: o.id, lineId: l.id, qty: give });
      left -= give;
    }
  }
  return out;
}

/** Whether an order can be packed: every stocked line is fully reserved and picked. */
export function packProblems(items: OrderLine[]): string[] {
  const p: string[] = [];
  for (const l of items) {
    if (l.sku && (l.reservedQty ?? l.quantity) < l.quantity) p.push(`${l.name}: ${l.quantity - (l.reservedQty || 0)} still on back order`);
    else if (l.status !== 'Picked' && l.status !== 'Packaged' && l.status !== 'Dispatched') p.push(`${l.name}: not picked yet`);
  }
  return p;
}

// ---------------------------------------------------------------- purchase orders

export interface POLine {
  sku?: string;
  name: string;
  quantity: number;
  unitCost: number;
  receivedQty: number;
}

export interface POReceipt {
  id: string;
  at: string;
  deliveryNote?: string;
  by?: string;
  lines: { sku?: string; name: string; qty: number }[];
  /** Booked in by someone who can't see costs, so what the items cost is brought up to date by someone who can (costStore.ts). */
  costLater?: boolean;
}

export interface SupplierInvoice {
  number: string;
  date: string;
  lines: { sku?: string; name: string; quantity: number; unitCost: number }[];
  vat: number;
  match?: MatchResult;
  approvedAt?: string;
  approvedBy?: string;
  overrideNote?: string;
}

export interface POLike {
  id: string;
  poNumber: string;
  vendorName: string;
  status: string;
  lines?: POLine[];
  // Older single-item purchase orders:
  item?: string;
  sku?: string;
  quantity?: number;
  unitPrice?: number;
  receivedQty?: number;
  receipts?: POReceipt[];
  supplierInvoice?: SupplierInvoice;
}

/** A purchase order's lines, reading older single-item orders too. */
export function poLines(po: POLike): POLine[] {
  if (Array.isArray(po.lines) && po.lines.length) return po.lines;
  return [{ sku: po.sku, name: po.item || 'Item', quantity: Number(po.quantity) || 0, unitCost: Number(po.unitPrice) || 0, receivedQty: Number(po.receivedQty) || (po.status === 'Received' ? Number(po.quantity) || 0 : 0) }];
}

export function poReceiptStatus(lines: POLine[]): 'Not received' | 'Part received' | 'Received' {
  const got = lines.reduce((a, l) => a + l.receivedQty, 0);
  if (got <= 0) return 'Not received';
  return lines.every(l => l.receivedQty >= l.quantity) ? 'Received' : 'Part received';
}

/** Applies a delivery to a purchase order's lines. Over-deliveries are recorded but flagged. */
export function receive(lines: POLine[], delivered: { index: number; qty: number }[]): { lines: POLine[]; warnings: string[] } {
  const next = lines.map(l => ({ ...l }));
  const warnings: string[] = [];
  for (const d of delivered) {
    const l = next[d.index];
    if (!l || !(d.qty > 0)) continue;
    l.receivedQty += d.qty;
    if (l.receivedQty > l.quantity) warnings.push(`${l.name}: ${l.receivedQty - l.quantity} more than ordered`);
  }
  return { lines: next, warnings };
}

// ---------------------------------------------------------------- three-way match

export interface MatchTolerance {
  /** Price difference allowed per unit, as a percentage. */
  pricePercent: number;
}

export const DEFAULT_TOLERANCE: MatchTolerance = { pricePercent: 2 };

export interface MatchLine {
  name: string;
  sku?: string;
  ordered: number;
  received: number;
  invoiced: number;
  orderedCost: number;
  invoicedCost: number;
  problems: string[];
}

export interface MatchResult {
  ok: boolean;
  lines: MatchLine[];
  problems: string[];
  invoiceNet: number;
  receivedValue: number;
  checkedAt: string;
}

const key = (l: { sku?: string; name: string }) => (l.sku ? normaliseSku(l.sku) : `name:${l.name.trim().toLowerCase()}`);
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Checks a supplier invoice against what was ordered and what actually arrived. */
export function threeWayMatch(po: POLike, inv: Pick<SupplierInvoice, 'lines' | 'number'>, tol: MatchTolerance = DEFAULT_TOLERANCE, at = new Date().toISOString()): MatchResult {
  const ordered = poLines(po);
  const byKey = new Map(ordered.map(l => [key(l), l]));
  const lines: MatchLine[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const il of inv.lines) {
    const k = key(il);
    seen.add(k);
    const ol = byKey.get(k);
    const p: string[] = [];
    if (!ol) {
      p.push('Not on the purchase order');
      lines.push({ name: il.name, sku: il.sku, ordered: 0, received: 0, invoiced: il.quantity, orderedCost: 0, invoicedCost: il.unitCost, problems: p });
      continue;
    }
    if (il.quantity > ol.receivedQty) p.push(`Invoiced for ${il.quantity} but only ${ol.receivedQty} arrived`);
    if (il.quantity > ol.quantity) p.push(`Invoiced for ${il.quantity} but ${ol.quantity} were ordered`);
    const diff = ol.unitCost > 0 ? ((il.unitCost - ol.unitCost) / ol.unitCost) * 100 : il.unitCost > 0 ? 100 : 0;
    if (diff > tol.pricePercent) p.push(`Price ${homeSign()}${il.unitCost.toFixed(2)} is ${diff.toFixed(1)}% above the agreed ${homeSign()}${ol.unitCost.toFixed(2)}`);
    lines.push({ name: ol.name, sku: ol.sku, ordered: ol.quantity, received: ol.receivedQty, invoiced: il.quantity, orderedCost: ol.unitCost, invoicedCost: il.unitCost, problems: p });
  }
  for (const ol of ordered) {
    if (!seen.has(key(ol)) && ol.receivedQty > 0) lines.push({ name: ol.name, sku: ol.sku, ordered: ol.quantity, received: ol.receivedQty, invoiced: 0, orderedCost: ol.unitCost, invoicedCost: 0, problems: [] });
  }
  if (!inv.number?.trim()) problems.push('Add the supplier’s invoice number.');
  if (!inv.lines.length) problems.push('Add the invoice lines.');
  const lineProblems = lines.flatMap(l => l.problems.map(p => `${l.name}: ${p}`));
  const invoiceNet = r2(inv.lines.reduce((a, l) => a + l.quantity * l.unitCost, 0));
  const receivedValue = r2(ordered.reduce((a, l) => a + l.receivedQty * l.unitCost, 0));
  return { ok: !problems.length && !lineProblems.length, lines, problems: [...problems, ...lineProblems], invoiceNet, receivedValue, checkedAt: at };
}

/** A supplier invoice may only be paid once matched, or approved over a mismatch with a written reason. */
export function canPay(inv?: SupplierInvoice): boolean {
  return !!inv?.approvedAt && (!!inv.match?.ok || !!inv.overrideNote?.trim());
}
