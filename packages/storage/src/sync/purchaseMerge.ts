// packages/storage/src/sync/purchaseMerge.ts
//
// Somebody booking in a delivery while somebody else marks the order as sent, or
// books in another part of it, aren't disagreeing: the goods arrived. The stock has
// already gone up, so the order has to say so too, or it could be booked in twice.
// A pure function, and the result is the same on every device whatever order the
// versions come in.

import { normaliseSku, type POLine, type POReceipt, poReceiptStatus } from '../stock';
import { keysOf, take } from './customerMerge';
import { stable } from './tableBridge';

type Data = Record<string, any>;
const OPEN = new Set(['Approved', 'Sent', 'Part received', 'Received']);
const DELIVERY = new Set(['status', 'lines', 'receipts', 'receivedAt', 'updatedAt']);
const receiptsOf = (d: Data): POReceipt[] => (Array.isArray(d.receipts) ? d.receipts : []);
/** What was ordered. Booking in fills in a missing stock code. */
const ordered = (d: Data) => stable((Array.isArray(d.lines) ? d.lines : []).map(({ receivedQty: _r, sku: _s, ...l }: Data) => l));
const brought = (r: POReceipt) => stable((r.lines ?? []).map((l) => [normaliseSku(l.sku || ''), l.qty]).sort());

/** The order with everyone's deliveries, or null if a person needs to decide. */
export function mergePurchaseOrder(before: Data | null, versions: { deleted: boolean; data: Data }[]): Data | null {
  if (versions.some((v) => v.deleted || !OPEN.has(v.data.status) || !Array.isArray(v.data.lines))) return null;
  const all = versions.map((v) => v.data);
  if (all.some((d) => ordered(d) !== ordered(all[0]))) return null;
  const receipts = [...new Map(all.flatMap(receiptsOf).map((r) => [r.id, r])).values()].sort((a, b) => `${a.at} ${a.id}`.localeCompare(`${b.at} ${b.id}`));
  const has = all.map((d) => new Set(receiptsOf(d).map((r) => r.id)));
  const extra = receipts.filter((r) => !has.every((h) => h.has(r.id)));
  if (!extra.length) return null;
  // The same goods booked in by two people is one delivery entered twice, as far as anyone can tell.
  const apart = (a: POReceipt, b: POReceipt) => !has.some((h) => h.has(a.id) && h.has(b.id));
  const twice = extra.some((a) => receipts.some((b) => a.id !== b.id && apart(a, b) && (brought(a) === brought(b) || (!!a.deliveryNote && a.deliveryNote === b.deliveryNote))));
  if (twice) return null;

  const counted = (d: Data, had: Set<string>): POLine[] | null => {
    const lines = d.lines.map((l: POLine) => ({ ...l }));
    for (const r of receipts) if (!had.has(r.id)) for (const x of r.lines ?? []) {
      const sku = normaliseSku(x.sku || ''), at = lines.filter((l: POLine) => (l.sku ? normaliseSku(l.sku) === sku : l.name === x.name));
      if (at.length !== 1) return null;
      at[0].receivedQty += x.qty;
      at[0].sku = x.sku;
    }
    return lines;
  };
  const lines = counted(all[0], has[0]);
  if (!lines || all.some((d, i) => stable(counted(d, has[i])) !== stable(lines))) return null;
  // More than was ordered, once they're put together: more likely one delivery typed differently.
  if (lines.some((l) => l.receivedQty > l.quantity) && !all.some((d) => d.lines.some((l: POLine) => l.receivedQty > l.quantity))) return null;

  const alone = keysOf(before ?? {}, ...all).filter((k) => !DELIVERY.has(k));
  const rest = take(before ?? all[0], all, alone.map((k) => [k]));
  if (!rest || (!before && all.some((d) => alone.some((k) => stable(d[k] ?? null) !== stable(all[0][k] ?? null))))) return null;
  const done = poReceiptStatus(lines) === 'Received', latest = (k: string) => all.map((d) => d[k]).filter((x) => typeof x === 'string').sort().pop();
  const at = latest('updatedAt');
  return { ...rest, lines, receipts, status: done ? 'Received' : 'Part received', ...(done ? { receivedAt: latest('receivedAt') ?? receipts[receipts.length - 1].at } : {}), ...(at ? { updatedAt: at } : {}) };
}
