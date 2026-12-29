// packages/storage/src/boardPicStore.ts
//
// Keeps the photos on board items (boardPics.ts), and sends them to the team's
// shared space the way files in messages go (chatFiles.ts): each encrypted with a
// key of its own, which is on the item, and apart from team sync, so a photo on a
// slow line doesn't hold up anybody's invoices.
//
// One difference: these are records. Until a photo is in the shared space it
// exists nowhere else, so it goes in backups. Once it's there, a backup holds only
// what's needed to fetch it, or a few hundred would make a backup too big to restore.

import { isJpeg, isPhoto, MAX_PIC, Pic, picsIn, toBytes, toData } from './boardPics';
import { openFile, sealFile } from './chatFiles';
import { db } from './db';
import { b64u } from './sync/signing';
import { loadTeamSyncSettings, storeFor } from './sync/teamSync';
import type { SpaceFiles } from './sync/types';
import { isSample, workspaceIsCurrent } from './workspace';

export interface BoardPic {
  id: string;
  key: string;
  /** The picture. Missing if it's in the shared space and hasn't been looked at here. */
  data?: string;
  /** 'here': arrived from a colleague. 'drop': taken off its item, so the shared copy goes too. */
  state: 'waiting' | 'sent' | 'here' | 'drop';
  /** The shared space it's in. */
  space?: string;
  at: string;
  problem?: string;
}
/** Characters of photos that are only on this computer. All of these go in every backup, and one over 200 MB can't be restored. */
export const MAX_KEPT = 100_000_000;
const KEEP_DAYS = 30, LOOSE_DAYS = 7, DAY = 86_400_000;
const now = () => new Date().toISOString();

export interface Place { store: SpaceFiles; spaceId: string }
function place(): Place | null {
  const s = loadTeamSyncSettings();
  return s?.enabled && !isSample() && workspaceIsCurrent() ? { store: storeFor(s), spaceId: s.spaceId } : null;
}
const spaceNow = () => { const s = loadTeamSyncSettings(); return s?.enabled ? s.spaceId : undefined; };

/** Keeps a photo that's been made smaller already. It isn't sent until it's on an item that's shared. */
export async function addPic(data: string, limit = MAX_KEPT): Promise<Pic> {
  if (!isPhoto(data)) throw new Error('That picture couldn’t be used. Try another photo.');
  let kept = data.length;
  await db.boardPics.where('state').equals('waiting').each((p) => { kept += p.data?.length ?? 0; });
  if (kept > limit) throw new Error('There’s no more room for photos that are only on this computer. Turn on team sync so they go to your shared folder, or delete some.');
  const p: Pic = { id: crypto.randomUUID(), key: b64u(globalThis.crypto.getRandomValues(new Uint8Array(32))) };
  await db.boardPics.put({ ...p, data, state: 'waiting', at: now() });
  return p;
}

/** The picture, from here if it's here, otherwise from the shared space. */
export async function fetchPic(p: Pic, at: Place | null = place()): Promise<string> {
  const had = await db.boardPics.get(p.id);
  if (isPhoto(had?.data)) return had!.data!;
  if (!at) throw new Error('Turn on team sync to get this photo.');
  const r = await at.store.getFile(at.spaceId, p.id);
  if (!r.ok) throw new Error(r.error.kind === 'not_found' ? 'It hasn’t arrived yet, or it’s been deleted. Try again in a minute.' : r.error.message);
  const bytes = new Uint8Array(await openFile(p.id, p.key, r.value));
  if (!isJpeg(bytes) || bytes.length > MAX_PIC) throw new Error('That isn’t a photo, so Biscuit CRM won’t open it.');
  const data = toData(bytes);
  // One that was sent from here keeps its place, so it isn't cleared away later.
  await db.boardPics.put({ ...p, data, state: had?.state === 'sent' ? 'sent' : 'here', space: at.spaceId, at: now() }).catch(() => {});
  return data;
}

/** Taken off its item, or never put on one. Can be called inside a transaction that has boardPics. */
export async function dropPics(pics: Pic[]): Promise<void> {
  for (const p of pics) {
    const had = await db.boardPics.get(p.id);
    if (had?.state === 'waiting' && !had.space) await db.boardPics.delete(p.id);
    else await db.boardPics.put({ id: p.id, key: '', state: 'drop', at: now() });
  }
}

let busy = false, swept = 0, sweptAt = '';
const HOUR = 3_600_000;
/**
 * Sends what's waiting, deletes what's been dropped, and clears away what's no
 * longer needed here. Whatever fails is tried again. This runs every few seconds,
 * so it goes by names, and only opens a photo it's about to do something with.
 */
export async function sendPics(at: Place | null = place(), today = Date.now()): Promise<number> {
  if (busy) return 0;
  busy = true;
  let sent = 0;
  try {
    const named = (state: BoardPic['state']) => db.boardPics.where('state').equals(state).primaryKeys(), space = at?.spaceId ?? '';
    const [waiting, drop] = await Promise.all([named('waiting'), at ? named('drop') : []]);
    for (const id of drop) if ((await at!.store.dropFile(at!.spaceId, id)).ok) await db.boardPics.delete(id);
    const sweep = space !== sweptAt || today < swept || today - swept >= HOUR;
    if (!sweep && !(at && waiting.length)) return 0;
    // Which are on an item at all, and which on one that's shared. A photo on a board that's only yours, or a form that hasn't been sent, stays here.
    const used = new Set<string>(), shared = new Set<string>(), before = (days: number) => new Date(today - days * DAY).toISOString();
    await db.workItems.each((i) => { for (const p of picsIn(i.values)) { used.add(p.id); if (!i.personal) shared.add(p.id); } });
    for (const id of sweep ? [...waiting, ...(await named('sent')), ...(await named('here'))] : waiting) {
      if (!used.has(id) ? !sweep : !at || !shared.has(id)) continue;
      const p = await db.boardPics.get(id);
      if (!p || p.state === 'drop') continue;
      // Never put on anything, or its item's been deleted by a colleague.
      if (!used.has(id)) { if (p.at < before(LOOSE_DAYS)) await db.boardPics.delete(id); continue; }
      if (p.state === 'here') { if (p.at < before(KEEP_DAYS)) await db.boardPics.delete(id); continue; } // still in the shared space
      // One that was sent goes again if the team has moved to another space.
      if ((p.state === 'sent' && p.space === space) || !isPhoto(p.data)) continue;
      const r = await at!.store.putFile(space, id, await sealFile(id, p.key, toBytes(p.data).buffer as ArrayBuffer));
      // It may have been taken off meanwhile.
      const still = (await db.boardPics.get(id))?.state;
      if (still === 'drop' || !still) { if (r.ok && !still) await db.boardPics.put({ id, key: '', state: 'drop', at: now() }); continue; }
      if (!r.ok) { await db.boardPics.update(id, { problem: r.error.message }); return sent; } // the rest would fail the same way
      sent++; await db.boardPics.update(id, { state: 'sent', space, problem: undefined });
    }
    if (sweep) { swept = today; sweptAt = space; }
  } finally { busy = false; }
  return sent;
}

/** For a backup: a photo that's safe in the shared space is left where it is. */
export function forBackup(rows: BoardPic[], space = spaceNow()): BoardPic[] {
  return rows.filter((p) => p.state !== 'drop').map((p) => { if (p.space !== space || p.state === 'waiting') return p; const { data: _d, ...rest } = p; return rest; });
}
