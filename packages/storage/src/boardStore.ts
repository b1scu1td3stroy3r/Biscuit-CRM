// packages/storage/src/boardStore.ts
// Saves whiteboard canvases. Old sticky notes move onto a company board once.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { Board, BoardScope, canUseBoard, makeItem, sanitiseItems, COLORS } from './whiteboard';

const now = () => new Date().toISOString();

export async function listBoards(me: EmployeeProfile): Promise<Board[]> {
  const [boards, people] = await Promise.all([db.boards.toArray(), db.employees.toArray()]);
  return boards.filter((b) => canUseBoard(b.scope, me, people)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function createBoard(me: EmployeeProfile, name: string, scope: BoardScope): Promise<Board> {
  const people = await db.employees.toArray();
  if (!canUseBoard(scope, me, people)) throw new Error("You can't make a board for that group.");
  const b: Board = { id: newRecordId(), name: name.trim() || 'Untitled board', scope, items: [], createdAt: now(), updatedAt: now(), updatedBy: me.name };
  await db.boards.put(b);
  return b;
}

/**
 * Saves the board. If someone else saved it since `baseUpdatedAt`, nothing is
 * overwritten: their version comes back so the screen can reload it.
 */
export async function saveBoard(me: EmployeeProfile, b: Board, baseUpdatedAt: string): Promise<{ ok: true; board: Board } | { ok: false; latest: Board }> {
  const people = await db.employees.toArray();
  if (!canUseBoard(b.scope, me, people)) throw new Error("You don't have access to this board.");
  return db.transaction('rw', db.boards, async () => {
    const cur = await db.boards.get(b.id);
    if (cur && cur.updatedAt !== baseUpdatedAt) return { ok: false as const, latest: cur };
    // Always newer than the version it replaces, even within the same millisecond,
    // so a second save based on the old version is still caught as stale.
    let stamp = now();
    if (cur && stamp <= cur.updatedAt) stamp = new Date(Date.parse(cur.updatedAt) + 1).toISOString();
    const saved: Board = { ...b, name: b.name.trim().slice(0, 80) || 'Untitled board', items: sanitiseItems(b.items), updatedAt: stamp, updatedBy: me.name };
    await db.boards.put(saved);
    return { ok: true as const, board: saved };
  });
}

export async function deleteBoard(me: EmployeeProfile, id: string) {
  const b = await db.boards.get(id);
  if (!b) return;
  const people = await db.employees.toArray();
  if (!canUseBoard(b.scope, me, people)) throw new Error("You don't have access to this board.");
  await db.boards.delete(id);
}

/** Earlier versions had a list of sticky notes; put them on a "Team whiteboard" company board, once. */
export async function migrateStickyNotes(by: string): Promise<number> {
  const done = await db.settings.get('biscuit_whiteboard_migrated');
  if (done) return 0;
  const notes = await db.whiteboardNotes.toArray();
  if (notes.length) {
    const items = notes.map((n, i) => makeItem('sticky', 40 + (i % 5) * 200, 40 + Math.floor(i / 5) * 170, {
      text: [n.title, n.content].filter(Boolean).join('\n'), author: n.author,
      color: COLORS.includes(String(n.color)) ? String(n.color) : COLORS[i % COLORS.length],
    }));
    await db.boards.put({ id: newRecordId(), name: 'Team whiteboard', scope: 'company', items, createdAt: now(), updatedAt: now(), updatedBy: by });
  }
  await db.settings.put({ key: 'biscuit_whiteboard_migrated', value: true } as any);
  return notes.length;
}
