// packages/storage/src/sync/stockCounts.ts
//
// Stock counts when several people move stock at once. A count is never shared:
// if two people each sell from the same ten, choosing one count would lose the
// other sale. What is shared is every movement, and each device adds them up.

import { newRecordId } from '../contract/ids';
import { db } from '../db';
import { normaliseSku } from '../stock';
import { withStatus } from '../stockStore';

/** Fields each device works out for itself. */
export const COUNT_FIELDS = ['onHand', 'reserved', 'availableToSell', 'status', 'updatedAt'];

const tidy = (n: number) => Math.round(n * 1000) / 1000;

/** Before sharing: ties each movement to its item, and notes any stock from before movement history began. */
export async function prepareStock(): Promise<void> {
  await db.transaction('rw', db.inventory, db.stockMovements, async () => {
    const items = await db.inventory.toArray();
    for (const i of items) {
      if (i.syncId) continue;
      i.syncId = newRecordId();
      await db.inventory.update(i.id!, { syncId: i.syncId });
    }
    const moves = await db.stockMovements.toArray();
    for (const m of moves) {
      if (m.itemSyncId) continue;
      const item = items.find((i) => normaliseSku(i.sku) === normaliseSku(m.sku));
      if (!item) continue;
      m.itemSyncId = item.syncId;
      await db.stockMovements.update(m.id, { itemSyncId: item.syncId });
    }
    for (const i of items) {
      if (i.countStart) continue;
      const mine = moves.filter((m) => m.itemSyncId === i.syncId);
      await db.inventory.update(i.id!, {
        countStart: {
          onHand: tidy((Number(i.onHand) || 0) - mine.reduce((a, m) => a + (Number(m.onHandDelta) || 0), 0)),
          reserved: tidy((Number(i.reserved) || 0) - mine.reduce((a, m) => a + (Number(m.reservedDelta) || 0), 0)),
        },
      });
    }
  });
}

/** After receiving: counts are the starting stock plus everyone's movements. Returns how many changed. */
export async function recountStock(): Promise<number> {
  let changed = 0;
  await db.transaction('rw', db.inventory, db.stockMovements, async () => {
    const sums = new Map<string, { onHand: number; reserved: number }>();
    for (const m of await db.stockMovements.toArray()) {
      if (!m.itemSyncId) continue;
      const s = sums.get(m.itemSyncId) ?? { onHand: 0, reserved: 0 };
      s.onHand += Number(m.onHandDelta) || 0;
      s.reserved += Number(m.reservedDelta) || 0;
      sums.set(m.itemSyncId, s);
    }
    for (const i of await db.inventory.toArray()) {
      if (!i.syncId || !i.countStart) continue;
      const s = sums.get(i.syncId) ?? { onHand: 0, reserved: 0 };
      const onHand = tidy((Number(i.countStart.onHand) || 0) + s.onHand);
      const reserved = Math.max(0, tidy((Number(i.countStart.reserved) || 0) + s.reserved));
      if (i.onHand === onHand && i.reserved === reserved) continue;
      await db.inventory.update(i.id!, { ...withStatus({ ...i, onHand, reserved }) });
      changed++;
    }
  });
  return changed;
}
