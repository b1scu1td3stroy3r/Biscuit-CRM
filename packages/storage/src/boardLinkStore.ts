// packages/storage/src/boardLinkStore.ts
//
// Reads the jobs, suppliers and stock that boards can point at (boardLinks.ts).

import { About, isLinkType, LINK_TYPES, LinkRow, LinkType, rowsFor } from './boardLinks';
import { newRecordId } from './contract/ids';
import { db } from './db';
import type { Ref, WorkBoard } from './workBoards';

const TABLE: Record<About, string> = { job: 'jobs', supplier: 'procurementVendors', stock: 'inventory', customer: 'contacts' };
export type LinkRows = Record<LinkType, LinkRow[]>;
const day = () => new Date().toLocaleDateString('sv-SE');

/** Only the kinds these boards use, so a business with thousands of jobs isn't read for nothing. */
export async function linkRows(boards: Pick<WorkBoard, 'fields'>[]): Promise<LinkRows> {
  const used = new Set(boards.flatMap((b) => b.fields.map((f) => f.type)).filter(isLinkType));
  const read = await Promise.all(LINK_TYPES.map(async (k) => (used.has(k) ? rowsFor(k, await db.table(TABLE[k]).toArray(), day()) : [])));
  return { job: read[0], supplier: read[1], stock: read[2] };
}

/** Points at one of them. Stock is numbered differently on each computer, so it's given an ID they share if it hasn't one. */
export async function refToRow(kind: LinkType, r: LinkRow): Promise<Ref> {
  if (kind !== 'stock' || !r.key.startsWith('local:')) return { id: r.key, name: r.name };
  return db.transaction('rw', db.inventory, async () => {
    const row: any = await db.inventory.get(Number(r.id));
    if (!row) throw new Error('That’s no longer in stock control.');
    if (!row.syncId) { row.syncId = newRecordId(); await db.inventory.update(row.id, { syncId: row.syncId } as any); }
    return { id: row.syncId, name: r.name };
  });
}

/** Everything a record is known by, for finding what points at it. */
export async function keysOf(kind: About, id: string | number): Promise<{ keys: string[]; name: string } | null> {
  const r: any = await db.table(TABLE[kind]).get(id);
  if (!r) return null;
  if (kind === 'customer') return { keys: [r.syncId, ...(Array.isArray(r.syncAliases) ? r.syncAliases : [])].filter((x) => typeof x === 'string'), name: r.company || r.name };
  const row = rowsFor(kind, [r], day())[0];
  return row ? { keys: [row.key, ...row.also].filter((k) => !k.startsWith('local:')), name: row.name } : null;
}
