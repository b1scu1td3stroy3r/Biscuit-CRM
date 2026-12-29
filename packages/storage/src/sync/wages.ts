// packages/storage/src/sync/wages.ts
//
// What somebody was paid stays on the computer that recorded it. Until 29 December
// 2026, money out recorded as wages in Finance was filed as an ordinary supplier
// payment, so it was shared with everyone in the team.

import { db } from '../db';
import { WAGES_ACCOUNT } from '../payroll';
import type { SyncEngine } from './engine';

export const isWagesAccount = (account: unknown): boolean => account === WAGES_ACCOUNT;
/** How money out is filed. Payroll is never shared. */
export const categoryFor = <T extends string>(category: T, costAccount: unknown): T | 'Payroll' => (isWagesAccount(costAccount) ? 'Payroll' : category);

/**
 * Files wages recorded the old way as payroll, and takes them back from the team.
 * Only on the computer that recorded them, which is the one with the books entry
 * saying they were wages. Bills from suppliers are left alone, whatever they were for.
 */
export async function takeBackWages(engine: SyncEngine | null, spaceId: string): Promise<number> {
  const table = db.table('financialTransactions');
  const paid = (await table.toArray()).filter((t: any) => t.type === 'outgoing' && t.category === 'Supplier Payable' && t.status === 'Settled' && !t.invoiceNumber && !t.synced && t.reference);
  if (!paid.length) return 0;
  const refs = new Set(paid.map((t: any) => t.reference)), wages = new Set<string>();
  await db.journalEntries.each((e) => { if (refs.has(e.reference) && isWagesAccount(e.debitAccount)) wages.add(e.reference!); });
  let taken = 0;
  for (const t of paid) {
    if (!wages.has(t.reference)) continue;
    await table.update(t.id, { category: 'Payroll' });
    const r = t.syncId && engine?.get(t.syncId);
    if (r && r.spaceId === spaceId && !r.deleted) engine!.remove(spaceId, 'transaction', t.syncId);
    taken++;
  }
  return taken;
}
