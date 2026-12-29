// packages/storage/src/sync/departmentToolsSync.ts
//
// Shares which extra tools each department has (Pipeline → Department Tools)
// through team sync. Without it, a tab the MD gives a department only shows on
// the MD's own computer. The newest saved by the MD or IT counts.
//
// What arrives is only a list of names. lib/departmentConfig.ts drops anything
// that isn't on its list of tools that may be shared, every time it's read.

import { db } from '../db';
import { loadIdentity } from '../identity';
import type { SyncEngine } from './engine';
import { stable } from './tableBridge';
import { saveOver, View } from './whoChanged';

export const DEPARTMENT_TOOLS = 'departmentTools' as const;
const RECORD_ID = 'department-tools', KEY = 'department_extra_tabs';
type Tools = Record<string, string[]>;

export const tidyTools = (v: unknown): Tools =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, t]) => Array.isArray(t)).map(([d, t]) => [d, (t as unknown[]).filter((x): x is string => typeof x === 'string')])) : {};

export function sharedDepartmentTools(engine: SyncEngine, spaceId: string): { at: string; tools: Tools } | null {
  const r = engine.get(RECORD_ID);
  return r && r.spaceId === spaceId && !r.deleted ? { at: String(r.data.at ?? ''), tools: tidyTools(r.data.tools) } : null;
}

/** Returns true if this device took the team's. */
export async function followDepartmentTools(engine: SyncEngine, spaceId: string, canWrite: boolean, view: View): Promise<boolean> {
  const row = (await db.settings.get(KEY)) as any, team = view.data && { at: String(view.data.at ?? ''), tools: tidyTools(view.data.tools) }, at = String(row?.updatedAt || '');
  if (row?.value && canWrite && (!team || at > team.at) && ['MD', 'IT'].includes(loadIdentity()?.role || '')) {
    saveOver(engine, spaceId, DEPARTMENT_TOOLS, view, { tools: tidyTools(row.value), by: loadIdentity()?.name || 'Someone', at });
    return false;
  }
  if (!team || (at === team.at && stable(tidyTools(row?.value)) === stable(team.tools))) return false;
  await db.settings.put({ key: KEY, value: team.tools, updatedAt: team.at } as any);
  return true;
}
