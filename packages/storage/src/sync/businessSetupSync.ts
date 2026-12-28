// packages/storage/src/sync/businessSetupSync.ts
//
// Shares the business set-up through team sync: its shape, when quotes and
// purchase orders need approval, who can approve leave, quote settings and the
// orders it takes. Without it each person's Biscuit would work to its own idea
// of the rules. The newest saved by a director or the MD counts, so restoring
// an old backup can't bring old rules back.

import { db } from '../db';
import { STRUCTURE_KEY } from '../approvals';
import { normaliseStructure } from '../businessStructure';
import { loadIdentity } from '../identity';
import { rank } from '../progression';
import { findSelf } from '../selfProfile';
import type { SyncEngine } from './engine';
import { stable } from './tableBridge';
import { saveOver, View } from './whoChanged';

export const BUSINESS_SETUP = 'businessSetup' as const;
const RECORD_ID = 'business-setup';

/** Two people saved it at once: the later one counts. */
export const latestSetup = (all: Record<string, unknown>[]): Record<string, unknown> =>
  [...all].sort((a, b) => String(b.at).localeCompare(String(a.at)) || stable(b).localeCompare(stable(a)))[0];

/** The same people who see Management → Business set-up. */
export async function mayChangeSetup(): Promise<boolean> {
  const who = loadIdentity();
  if (!who) return false;
  if (who.role === 'MD') return true;
  const me = findSelf(await db.employees.toArray(), who.name, who.email);
  return !!me && rank(me.tier) >= 3;
}

export function sharedSetup(engine: SyncEngine, spaceId: string): { at: string } | null {
  const r = engine.get(RECORD_ID);
  return r && r.spaceId === spaceId && !r.deleted ? (r.data as unknown as { at: string }) : null;
}

/** Returns true if this device took the team's set-up. */
export async function followSetup(engine: SyncEngine, spaceId: string, canWrite: boolean, view: View): Promise<boolean> {
  const row = (await db.settings.get(STRUCTURE_KEY)) as any;
  const team = view.data as any;
  const at = String(row?.updatedAt || '');
  if (row?.value && canWrite && (!team || at > team.at) && await mayChangeSetup()) {
    saveOver(engine, spaceId, BUSINESS_SETUP, view, { setup: normaliseStructure(row.value), by: loadIdentity()?.name || 'Someone', at });
    return false;
  }
  if (!team) return false;
  const setup = normaliseStructure(team.setup);
  if (row?.value && at === team.at && stable(normaliseStructure(row.value)) === stable(setup)) return false;
  await db.settings.put({ key: STRUCTURE_KEY, value: setup, updatedAt: team.at } as any);
  return true;
}
