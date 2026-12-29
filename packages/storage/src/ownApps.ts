// packages/storage/src/ownApps.ts
//
// Apps people make themselves: a name, an icon and a front page over a few
// boards (workBoards.ts). An app only points at its boards, so removing one
// never removes a board or what's on it. Rules only; ownAppStore.ts saves.
//
// Apps can arrive from a colleague's computer, so cleanApp checks everything
// before a screen uses it.

import { BoardChart, boardChart, Shown, splitFields, sumFields } from './dashboards';
import type { BoardScope } from './whiteboard';
import { deadlineField, Field, isDone, isLate, showValue, statusFields, WorkBoard, WorkItem } from './workBoards';

export const APP_ICONS = ['boxes', 'truck', 'house', 'hammer', 'wrench', 'people', 'calendar', 'code', 'key', 'shield', 'tick', 'clipboard', 'handshake', 'star', 'laptop', 'leaf', 'food', 'book'] as const;
export type AppIcon = (typeof APP_ICONS)[number];

export const MAX_APPS = 30, MAX_APP_BOARDS = 10, MAX_FRONT = 6;

export type Counting = 'all' | 'open' | 'late' | 'done';
export const COUNTING: Record<Counting, string> = { open: 'Not finished', late: 'Late', done: 'Finished', all: 'Everything' };
/** One number: how many items, or what a column of theirs comes to. */
export interface Figure { boardId: string; what: Counting; sum?: string }
/** With neither, it was added by a newer version. It's kept, so changing the page here doesn't lose it. */
export interface FrontTile { id: string; figure?: Figure; chart?: BoardChart }

export interface WorkApp {
  id: string;
  name: string;
  about?: string;
  icon: AppIcon;
  /** Who it's for: the same groups as a board. 'personal:' apps never leave this computer. */
  scope: BoardScope;
  /** In the order their tabs go. */
  boards: string[];
  front: FrontTile[];
  createdById?: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

type Loaded = { board: WorkBoard; items: WorkItem[] };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').slice(0, max);
const goodId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !(v in Object.prototype);
const once = <T>(all: T[], id: (t: T) => string) => { const seen = new Set<string>(); return all.filter((t) => !seen.has(id(t)) && !!seen.add(id(t))); };
export const justMe = (a: { scope: BoardScope }) => a.scope.startsWith('personal:');

function cleanTile(t: any): FrontTile[] {
  if (!t || typeof t !== 'object' || !goodId(t.id)) return [];
  const f = t.figure, c = t.chart;
  if (f && goodId(f.boardId) && Object.hasOwn(COUNTING, f.what)) return [{ id: t.id, figure: { boardId: f.boardId, what: f.what, ...(goodId(f.sum) ? { sum: f.sum } : {}) } }];
  if (c && goodId(c.boardId) && goodId(c.by)) return [{ id: t.id, chart: { boardId: c.boardId, by: c.by, ...(goodId(c.sum) ? { sum: c.sum } : {}), ...(c.open === true ? { open: true } : {}) } }];
  const { figure: _f, chart: _c, ...rest } = t;
  return [rest];
}
export const cleanFront = (raw: unknown): FrontTile[] => once((Array.isArray(raw) ? raw : []).flatMap(cleanTile), (t) => t.id).slice(0, MAX_FRONT);

export function cleanApp(x: any): WorkApp | null {
  if (!x || typeof x !== 'object' || !goodId(x.id) || typeof x.scope !== 'string') return null;
  return {
    ...x, name: str(x.name, 60).trim() || 'Untitled app', about: str(x.about, 300) || undefined, icon: APP_ICONS.includes(x.icon) ? x.icon : 'boxes',
    boards: once((Array.isArray(x.boards) ? x.boards : []).filter(goodId), (b: string) => b).slice(0, MAX_APP_BOARDS), front: cleanFront(x.front),
    createdAt: str(x.createdAt, 40), updatedAt: str(x.updatedAt, 40), updatedBy: str(x.updatedBy, 200),
  };
}

/**
 * The app a board is in. Two people can each put it in one before their computers
 * catch up, so the older app has it, on everybody's. Your own apps are counted
 * apart: they can use a board that's also in one for the team.
 */
export function appOf(boardId: string, apps: WorkApp[], mine: boolean): WorkApp | undefined {
  return apps.filter((a) => justMe(a) === mine && a.boards.includes(boardId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
}
export const boardsIn = (a: WorkApp, apps: WorkApp[]) => a.boards.filter((id) => appOf(id, apps, justMe(a))?.id === a.id);

/** Null if the board or column it needs has gone, or isn't shared with this person. */
export function showFigure(f: Figure, boards: Loaded[], today: string): { title: string; shown: Shown } | null {
  const b = boards.find((x) => x.board.id === f.boardId), sum = b && f.sum ? sumFields(b.board).find((x) => x.id === f.sum) : undefined;
  if (!b || (f.sum && !sum) || (f.what === 'late' && !deadlineField(b.board))) return null;
  const its = b.items.filter((i) => (f.what === 'all' ? true : f.what === 'late' ? isLate(b.board, i, today) : isDone(b.board, i) === (f.what === 'done')));
  const total = sum ? Math.round(its.reduce((n, i) => n + (Number(i.values[sum.id]) || 0), 0) * 100) / 100 : its.length;
  const of = `${its.length} of ${b.items.length} ${b.items.length === 1 ? 'item' : 'items'}`;
  return { title: `${b.board.name}: ${sum ? `${sum.name.toLowerCase()}, ` : ''}${COUNTING[f.what].toLowerCase()}`, shown: { kind: 'figure', text: sum ? showValue(sum as Field, total) || '0' : String(total), note: f.what === 'all' && !sum ? undefined : of, warn: f.what === 'late' && its.length > 0 } };
}
export const showTile = (t: FrontTile, boards: Loaded[], today: string) => (t.figure ? showFigure(t.figure, boards, today) : t.chart ? boardChart(t.chart, boards) : null);

/** What a front page starts with: how much is left, what's late, and a chart of each board. */
export function startFront(boards: WorkBoard[], newId: () => string, charts?: BoardChart[]): FrontTile[] {
  // The first board is usually a list of things (vans, suppliers), and the work is on the next.
  const work = boards.filter((b) => statusFields(b).some((f) => f.options?.some((o) => o.done))), open = work.find((b) => b.id !== boards[0].id) ?? work[0], late = boards.find(deadlineField);
  const drawn = charts ?? boards.filter((b) => splitFields(b).length).map((b) => ({ boardId: b.id, by: splitFields(b)[0].id }));
  return [
    ...(open ? [{ figure: { boardId: open.id, what: 'open' as const } }] : []), ...(late ? [{ figure: { boardId: late.id, what: 'late' as const } }] : []),
    ...drawn.map((chart) => ({ chart })),
  ].slice(0, MAX_FRONT).map((t) => ({ id: newId(), ...t }));
}
