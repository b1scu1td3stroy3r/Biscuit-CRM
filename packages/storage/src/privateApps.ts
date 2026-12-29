// packages/storage/src/privateApps.ts
//
// Apps only a group can read (docs/private-apps.md). Their scope is 'locked:'
// and the group's ID, and their items and comments say so too. Team sync never
// sends those rows as they are: sync/sealedRows.ts seals them for the group.
//
// Whether somebody can open one comes from the group alone. Being a director
// doesn't count. Rules, and what this computer knows about its groups;
// privateAppStore.ts follows them through sync.

import { db } from './db';
import { loadIdentity } from './identity';
import { findSelf } from './selfProfile';
import type { PrivateRoom } from './sync/privateChannels';

// Boards, forms and whiteboards all use this file, so it can't lean on anything that uses them.
const PRE = 'locked:', GROUPS = 'biscuit_lock_groups';
export const isLocked = (scope: unknown): boolean => typeof scope === 'string' && scope.startsWith(PRE);
export const lockedScope = (g: Pick<PrivateRoom, 'id'>) => PRE + g.id;

/**
 * Whether an item or comment is really on a board. Someone who's been taken out of
 * a group still knows its boards' IDs, so they could send an ordinary item that says it's on one.
 */
export const isOn = (scope: string, row: { locked?: unknown }) => row.locked === (isLocked(scope) ? scope : undefined);

type Someone = { id?: number; syncId?: string; syncAliases?: string[] };
let known: { groups: Map<string, PrivateRoom>; me?: number } | null = null;

/** Reads this computer's groups. Until it's run nobody can open anything locked. Called by whatever loads boards, so a screen that's watching sees a change. */
export async function knowGroups(): Promise<void> {
  const [row, people] = await Promise.all([db.settings.get(GROUPS), db.employees.toArray()]);
  const who = loadIdentity();
  known = { groups: new Map((Array.isArray(row?.value) ? (row!.value as PrivateRoom[]) : []).map((g) => [PRE + g.id, g])), me: who ? findSelf(people, who.name, who.email)?.id : undefined };
}
export const groupOf = (scope: string): PrivateRoom | undefined => known?.groups.get(scope);
/** From a backup, or its group's key was lost: locked for nobody. */
export const isStray = (scope: unknown) => isLocked(scope) && !!known && !known.groups.has(scope as string);

export function inGroup(scope: string, p: Someone): boolean {
  const g = groupOf(scope);
  // Only whoever's computer this is. There's nobody else it could be for.
  if (!g) return isStray(scope) && p.id != null && p.id === known!.me;
  return !g.removed && g.members.some((m) => m.id === p.syncId || !!p.syncAliases?.includes(m.id));
}
/** Whether this person made the group, and so decides who's in it. */
export const inCharge = (scope: string, p: Someone) => { const g = groupOf(scope), first = g?.members[0]; return !!g && !g.removed && !!first && (first.id === p.syncId || !!p.syncAliases?.includes(first.id)); };
/** The groups this person can make a private app for. */
export const ownGroups = (p: Someone): string[] => [...(known?.groups.keys() ?? [])].filter((s) => inCharge(s, p));
export const lockedLabel = (scope: string) => { const g = groupOf(scope); return g ? `Locked for ${g.name}` : 'Locked, but its group has gone'; };
