// packages/storage/src/chatKeep.ts
//
// How long messages are kept. A manager sets it for the whole team, and can set
// a different time for one channel. Any computer clears what's run out, and team
// sync takes it off the others.
//
// A computer only clears what it can open, because the files that went with a
// message are named inside it. So a private channel is cleared by the people in it.

import { db } from './db';
import { cleanShared, KEEP_DAYS, KeepFor } from './chatBots';
import { dropFiles } from './chatFiles';
import { loadChat } from './messageStore';
import { loadTeamSyncSettings, teamSyncStatus } from './sync/teamSync';
import type { Ref } from './workBoards';
import { workspaceIsCurrent } from './workspace';

export const KEEP_NAMES: Record<number, string> = { 0: 'For good', 30: '30 days', 90: '90 days', 180: '6 months', 365: '1 year', 730: '2 years', 2190: '6 years' };
export async function loadKeep(): Promise<KeepFor | null> { const k = cleanShared(await db.chatShared.get('keep')); return k?.kind === 'keep' ? k : null; }
/** How long one channel's messages last, by the ID it's stored under. */
export const daysFor = (k: KeepFor | null, channelId: string): number => (k ? k.rooms[channelId] ?? k.days : 0);

/** For the team, or for one channel. Without `days`, that channel goes back to the team's. */
export async function saveKeep(by: Ref, days: number | undefined, channelId?: string): Promise<void> {
  if (days !== undefined && !KEEP_DAYS.includes(days)) throw new Error('Choose how long from the list.');
  await db.transaction('rw', db.chatShared, async () => {
    const was = await loadKeep(), rooms = { ...was?.rooms };
    if (channelId) { if (days === undefined) delete rooms[channelId]; else rooms[channelId] = days; }
    await db.chatShared.put({ ...(await db.chatShared.get('keep')), id: 'keep', kind: 'keep', days: channelId ? was?.days ?? 0 : days ?? 0, rooms, by, at: new Date().toISOString(), syncId: 'keep' } as any);
  });
}
/** What would go now, so it can be said before it's agreed to. */
export async function runOut(k: KeepFor | null, now = Date.now()): Promise<{ id: string; files: any[] }[]> {
  if (!k || (!k.days && !Object.values(k.rooms).some(Boolean))) return [];
  const chat = await loadChat(), channel = new Map(chat?.rooms.map((r) => [r.id, r.channelId]));
  return (chat?.messages ?? []).filter((m) => { const d = daysFor(k, channel.get(m.room) ?? m.room); return d > 0 && Date.parse(m.at) < now - d * 86_400_000; }).map((m) => ({ id: m.id, files: m.files ?? [] }));
}
const caughtUp = () => { const s = loadTeamSyncSettings(), t = teamSyncStatus(); return !s?.enabled || (!!t.lastRunAt && !t.error); };
let looked = 0;
/** Clears what's run out, about once an hour. Waits for team sync, in case the time's just been made longer. */
export async function clearOld(now = Date.now(), ready: () => boolean = caughtUp, force = false): Promise<number> {
  if ((!force && Math.abs(now - looked) < 3_600_000) || !workspaceIsCurrent() || !ready()) return 0;
  looked = now;
  const old = (await runOut(await loadKeep(), now)).slice(0, 1000);
  for (const m of old) {
    if (m.files.length) await dropFiles(m.files);
    await db.transaction('rw', db.chatMessages, db.chatReactions, async () => { await db.chatMessages.delete(m.id); await db.chatReactions.where('messageId').equals(m.id).delete(); });
  }
  return old.length;
}
