// packages/storage/src/sync/projectSharing.ts
//
// Project costs say what suppliers charge and what an hour of somebody's work costs,
// so they go to colleagues with the books, and only if the team shares its books.
// Until 30 December 2026 they went to everybody in the team either way.

import { db } from '../db';
import type { SyncEngine } from './engine';
import type { BridgeMeta } from './contactBridge';

const TYPE = 'projectCost';

/**
 * While the books aren't shared: takes back what this computer sent, and drops copies
 * it was sent. Projects made here stay, and so does everything if `keep` (somebody
 * who does the accounts), but no longer shared. Each computer only takes back its own,
 * because an older Biscuit CRM would delete a project taken back by somebody else.
 */
export async function takeBackProjects(engine: SyncEngine, spaceId: string, meta: BridgeMeta, keep: boolean): Promise<number> {
  const mine = (v: string | null | undefined) => !!v?.endsWith(`-${engine.deviceId}`);
  for (const row of (await db.projectCosts.toArray()) as any[]) {
    if (!row.syncId) continue;
    if (row.synced && !keep && !mine(engine.firstVersion(row.syncId))) await db.projectCosts.delete(row.id);
    else await db.projectCosts.update(row.id, { syncId: undefined, syncHash: undefined, syncVersion: undefined, synced: undefined, syncRefs: undefined } as any);
    delete meta.known[row.syncId];
  }
  let taken = 0;
  for (const r of engine.list(TYPE)) {
    if (r.spaceId !== spaceId || ![r, ...r.conflicts].some((v) => !v.deleted && mine(v.version))) continue;
    engine.remove(spaceId, TYPE, r.id);
    delete meta.known[r.id];
    taken++;
  }
  return taken;
}
