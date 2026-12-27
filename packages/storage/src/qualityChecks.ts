// packages/storage/src/qualityChecks.ts
//
// Checking deliveries before they're used. What arrives is counted in, but held
// (as reserved stock) until someone passes it, so no order or job can take it.
// What fails comes off stock, and off the purchase order if it's going back.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { normaliseSku, POLike, poLines } from './stock';
import { fillBackorders, moveStock } from './stockStore';
import { heldAt, holdings, movesOf, StockPart } from './warehouse';

export interface QualityCheck {
  id: string;
  poId: string;
  poNumber: string;
  vendorName: string;
  sku: string;
  name: string;
  quantity: number;
  /** Where it was put and which batch, if anyone said. */
  parts?: StockPart[];
  status: 'waiting' | 'done';
  failed?: number;
  /** What was wrong with it. */
  reason?: string;
  /** Going back to the supplier, or written off. */
  outcome?: 'return' | 'scrap';
  /** What will stop it happening again. */
  action?: string;
  by?: string;
  decidedAt?: string;
  createdAt: string;
}

export const newCheck = (p: Pick<QualityCheck, 'poId' | 'poNumber' | 'vendorName' | 'sku' | 'name' | 'quantity' | 'parts'>): QualityCheck => ({ ...p, id: newRecordId(), status: 'waiting', createdAt: new Date().toISOString() });

export interface Verdict { failed: number; reason?: string; outcome?: 'return' | 'scrap'; action?: string; by?: string }

/** Records the result. Returns something to tell Finance, if the supplier has already been approved for payment. */
export async function decideCheck(id: string, v: Verdict): Promise<string | null> {
  const pos = db.table('purchaseOrders');
  const { check, note } = await db.transaction('rw', db.qualityChecks, db.inventory, db.stockMovements, pos, async () => {
    const c = await db.qualityChecks.get(id);
    if (!c) throw new Error('That check no longer exists.');
    if (c.status !== 'waiting') throw new Error('That delivery has already been checked.');
    if (!Number.isInteger(v.failed) || v.failed < 0 || v.failed > c.quantity) throw new Error(`Say how many failed, from 0 to ${c.quantity}.`);
    if (v.failed && !v.reason?.trim()) throw new Error('Say what was wrong.');
    if (v.failed && !v.outcome) throw new Error('Say whether they’re going back or being written off.');
    // Take the bad ones from where they were put, if it's clear which those are.
    const only = c.parts?.length === 1 ? c.parts[0] : undefined;
    const parts = v.failed && only && heldAt(holdings(movesOf({ sku: c.sku }, await db.stockMovements.toArray())), only) >= v.failed ? [{ place: only.place, batch: only.batch, qty: -v.failed }] : undefined;
    // One movement with the check's own ID, so two people recording a result apart can't take stock off twice.
    await moveStock({ id: `check-${c.id}`, sku: c.sku, type: v.failed ? 'adjust' : 'release', onHandDelta: 0 - v.failed, reservedDelta: -c.quantity, parts, ref: c.poNumber, note: v.failed ? `${v.failed} failed the check: ${v.reason!.trim()}` : 'Passed the check', by: v.by });
    let note: string | null = null;
    if (v.failed && v.outcome === 'return') {
      const po: any = await pos.get(c.poId);
      if (po?.supplierInvoice?.approvedAt) note = `Invoice ${po.supplierInvoice.number} from ${c.vendorName} is already approved for payment. Ask them for a credit note for ${v.failed} × ${c.name}.`;
      else if (po) {
        let left = v.failed;
        const lines = poLines(po as POLike).map((l) => {
          if (normaliseSku(l.sku || '') !== c.sku || !left) return l;
          const take = Math.min(left, l.receivedQty);
          left -= take;
          return { ...l, receivedQty: l.receivedQty - take };
        });
        // Open again, so replacements can be booked in, and the invoice check won't pay for the ones sent back.
        await pos.put({ ...po, lines, status: 'Part received', receivedAt: undefined });
      }
    }
    await db.qualityChecks.put({ ...c, status: 'done', failed: v.failed, reason: v.failed ? v.reason?.trim() : undefined, outcome: v.failed ? v.outcome : undefined, action: v.action?.trim() || undefined, by: v.by, decidedAt: new Date().toISOString() });
    return { check: c, note };
  });
  if (v.failed < check.quantity) await fillBackorders(check.sku, v.by);
  return note;
}

/** How each supplier's checked deliveries have done, the worst first. */
export function supplierQuality(checks: QualityCheck[]): { vendor: string; checked: number; failed: number }[] {
  const by = new Map<string, { vendor: string; checked: number; failed: number }>();
  for (const c of checks) {
    if (c.status !== 'done') continue;
    const r = by.get(c.vendorName) ?? { vendor: c.vendorName || 'No supplier', checked: 0, failed: 0 };
    r.checked += c.quantity; r.failed += c.failed ?? 0;
    by.set(c.vendorName, r);
  }
  return [...by.values()].sort((a, b) => b.failed / b.checked - a.failed / a.checked || b.checked - a.checked);
}
