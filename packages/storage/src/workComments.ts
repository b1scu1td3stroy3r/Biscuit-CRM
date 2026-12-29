// packages/storage/src/workComments.ts
//
// What people say about an item on a board. Each comment is its own record and
// is never edited, so two people talking at once can't clash. Writing @ and a
// name points someone out, and it waits for them on their Boards screen.

import { locale } from './country';
import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { rank } from './progression';
import { cleanBoard, Ref } from './workBoards';
import { canOpen, findRef, marks, refTo } from './workBoardStore';

export interface WorkComment {
  id: string;
  boardId: string;
  itemId: string;
  by: Ref;
  text: string;
  at: string;
  /** People pointed out with @. */
  to?: Ref[];
  /** On a personal board, so it isn't shared. */
  personal?: boolean;
  /** In a private app: who it's locked for. */
  locked?: string;
}

export const MAX_COMMENT = 2000;
/** Which mentions this person has seen, on this computer. */
export const SEEN_KEY = 'biscuit_board_mentions_seen';

const ref = (v: any): Ref | null => (v && typeof v === 'object' && typeof v.id === 'string' && typeof v.name === 'string' ? { id: v.id.slice(0, 80), name: v.name.slice(0, 200) } : null);
/** A comment from a colleague's computer, checked before it's shown. */
export function cleanComment(x: any): WorkComment | null {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || typeof x.itemId !== 'string' || typeof x.boardId !== 'string' || typeof x.text !== 'string') return null;
  if (typeof x.at !== 'string' || Number.isNaN(Date.parse(x.at))) return null;
  return { ...x, text: x.text.slice(0, MAX_COMMENT), by: ref(x.by) ?? { id: '', name: 'Someone' }, to: (Array.isArray(x.to) ? x.to : []).map(ref).filter(Boolean) as Ref[] };
}

/** Who's pointed out: "@Sam Smith" is Sam Smith, not Sam, if both work here. */
export function mentioned<T extends { name: string }>(text: string, people: T[]): T[] {
  let left = text.toLowerCase();
  const out: T[] = [];
  for (const p of [...people].filter((x) => x.name.trim()).sort((a, b) => b.name.length - a.name.length)) {
    const name = `@${p.name.trim().toLowerCase()}`;
    let found = false;
    for (let i = left.indexOf(name); i !== -1; i = left.indexOf(name, i + 1)) {
      // Not part of a longer name, or of an email address.
      if (/[\p{L}\p{N}]/u.test(left[i + name.length] ?? '') || /[\p{L}\p{N}]/u.test(left[i - 1] ?? '')) continue;
      left = left.slice(0, i) + ' '.repeat(name.length) + left.slice(i + name.length);
      found = true;
    }
    if (found) out.push(p);
  }
  return out;
}

async function boardOf(id: string, me: EmployeeProfile, people: EmployeeProfile[]) {
  const b = cleanBoard(await db.workBoards.get(id));
  if (!b) throw new Error('That board no longer exists.');
  if (!canOpen(b.scope, me, people)) throw new Error('You don’t have access to that board.');
  return b;
}

export async function addComment(me: EmployeeProfile, itemId: string, raw: string): Promise<WorkComment> {
  const text = raw.trim();
  if (!text) throw new Error('Write something first.');
  if (text.length > MAX_COMMENT) throw new Error(`Comments can be up to ${MAX_COMMENT.toLocaleString(locale())} characters.`);
  if (me.id == null) throw new Error('Add yourself to the team list first.');
  const people = await db.employees.toArray();
  const item = await db.workItems.get(itemId);
  if (!item) throw new Error('That item no longer exists.');
  const board = await boardOf(item.boardId, me, people);
  // Only people who can open the board: nobody else could read what they were told about.
  const to = mentioned(text, people.filter((p) => p.status !== 'Dormant' && p.id !== me.id && canOpen(board.scope, p, people)));
  const by = await refTo('person', me.id);
  const refs = await Promise.all(to.map((p) => refTo('person', p.id!)));
  const c: WorkComment = { id: newRecordId(), boardId: board.id, itemId, by, text, at: new Date().toISOString(), ...(refs.length ? { to: refs } : {}), ...marks(board.scope) };
  await db.transaction('rw', db.workItems, db.workComments, async () => {
    if (!(await db.workItems.get(itemId))) throw new Error('That item no longer exists.');
    await db.workComments.add(c);
  });
  return c;
}

export const isMe = (r: Ref | undefined, me: EmployeeProfile) => !!findRef([me], r);
/** Your own, or anyone's if you manage people. */
export const canRemove = (c: WorkComment, me: EmployeeProfile) => isMe(c.by, me) || rank(me.tier) >= 1 || me.department === 'MD';

export async function removeComment(me: EmployeeProfile, id: string): Promise<void> {
  const c = cleanComment(await db.workComments.get(id));
  if (!c) return;
  const people = await db.employees.toArray(), now = people.find((p) => p.id === me.id) ?? me;
  await boardOf(c.boardId, now, people);
  if (!canRemove(c, now)) throw new Error('Only whoever wrote it, or a manager, can delete it.');
  await db.workComments.delete(id);
}

/** Comments that point this person out and they haven't seen, newest first. */
export const waitingFor = (me: EmployeeProfile, comments: WorkComment[], seen: string[]) =>
  comments.filter((c) => c.to?.some((r) => isMe(r, me)) && !isMe(c.by, me) && !seen.includes(c.id)).sort((a, b) => b.at.localeCompare(a.at));

/** Remembers they've been seen. Ones since deleted are forgotten, so the list can't grow for ever. */
export async function markSeen(ids: string[], comments: WorkComment[]): Promise<void> {
  const live = new Set(comments.map((c) => c.id));
  await db.transaction('rw', db.settings, async () => {
    const was = (await db.settings.get(SEEN_KEY))?.value;
    const next = [...new Set([...(Array.isArray(was) ? was : []), ...ids])].filter((id) => live.has(id));
    await db.settings.put({ key: SEEN_KEY, value: next, updatedAt: new Date().toISOString() });
  });
}
