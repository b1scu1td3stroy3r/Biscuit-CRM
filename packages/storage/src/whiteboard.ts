// packages/storage/src/whiteboard.ts
// A free-form canvas: sticky notes, shapes, text, connectors and freehand
// lines. One board per team, department or the whole company, plus personal
// boards. Pure editing rules; boardStore.ts saves.

import { isLocked, lockedLabel } from './privateApps';
import { rank, scopeOf, Person } from './progression';

export type ItemType = 'sticky' | 'rect' | 'ellipse' | 'text' | 'arrow' | 'pen';

export interface BoardItem {
  id: string;
  type: ItemType;
  x: number; y: number; w: number; h: number;
  color: string;
  text?: string;
  /** Freehand: points relative to x,y. Arrows: [x1,y1,x2,y2] relative to x,y. */
  points?: number[];
  /** Arrows can join two items and follow them when they move. */
  fromId?: string;
  toId?: string;
  author?: string;
}

/** 'company', a department name, 'team:<managerId>' or 'personal:<employeeId>'. */
export type BoardScope = string;

export interface Board {
  id: string;
  name: string;
  scope: BoardScope;
  items: BoardItem[];
  updatedAt: string;
  updatedBy: string;
  createdAt: string;
}

export const COLORS = ['#fde68a', '#fecaca', '#bbf7d0', '#bae6fd', '#ddd6fe', '#fed7aa', '#e2e8f0'];
export const MAX_ITEMS = 2000;
export const MAX_TEXT = 1000;

let counter = 0;
export function itemId() { counter = (counter + 1) % 1e6; return `i${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

export function makeItem(type: ItemType, x: number, y: number, opts: Partial<BoardItem> = {}): BoardItem {
  const size: Record<ItemType, [number, number]> = { sticky: [180, 140], rect: [200, 120], ellipse: [180, 120], text: [220, 40], arrow: [0, 0], pen: [0, 0] };
  const [w, h] = size[type];
  return { id: itemId(), type, x: Math.round(x), y: Math.round(y), w, h, color: type === 'sticky' ? COLORS[0] : type === 'text' ? '#e2e8f0' : '#94a3b8', text: type === 'sticky' || type === 'text' || type === 'rect' || type === 'ellipse' ? '' : undefined, ...opts };
}

export function centre(i: BoardItem) { return { x: i.x + i.w / 2, y: i.y + i.h / 2 }; }

/** Where a connector touches the edge of a box, heading towards (tx, ty). */
export function edgePoint(i: BoardItem, tx: number, ty: number) {
  const c = centre(i);
  const dx = tx - c.x, dy = ty - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = (i.w / 2) / Math.abs(dx || 1e-9), sy = (i.h / 2) / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/** Re-routes arrows attached to items so they follow them. */
export function routeConnectors(items: BoardItem[]): BoardItem[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return items.map((a) => {
    if (a.type !== 'arrow' || !a.points) return a;
    const from = a.fromId ? byId.get(a.fromId) : undefined;
    const to = a.toId ? byId.get(a.toId) : undefined;
    if (!from && !to) return a;
    const abs = [a.x + a.points[0], a.y + a.points[1], a.x + a.points[2], a.y + a.points[3]];
    const target2 = to ? centre(to) : { x: abs[2], y: abs[3] };
    const target1 = from ? centre(from) : { x: abs[0], y: abs[1] };
    const p1 = from ? edgePoint(from, target2.x, target2.y) : target1;
    const p2 = to ? edgePoint(to, target1.x, target1.y) : target2;
    return { ...a, x: 0, y: 0, points: [p1.x, p1.y, p2.x, p2.y].map(Math.round) };
  });
}

export function moveItems(items: BoardItem[], ids: string[], dx: number, dy: number): BoardItem[] {
  const set = new Set(ids);
  return routeConnectors(items.map((i) => (set.has(i.id) && !(i.type === 'arrow' && (i.fromId || i.toId)) ? { ...i, x: Math.round(i.x + dx), y: Math.round(i.y + dy) } : i)));
}

export function resizeItem(items: BoardItem[], id: string, w: number, h: number): BoardItem[] {
  return routeConnectors(items.map((i) => (i.id === id ? { ...i, w: Math.max(24, Math.round(w)), h: Math.max(24, Math.round(h)) } : i)));
}

/** Deleting a box also deletes arrows attached to it. */
export function deleteItems(items: BoardItem[], ids: string[]): BoardItem[] {
  const set = new Set(ids);
  return items.filter((i) => !set.has(i.id) && !(i.fromId && set.has(i.fromId)) && !(i.toId && set.has(i.toId)));
}

export function bringToFront(items: BoardItem[], ids: string[]): BoardItem[] {
  const set = new Set(ids);
  return [...items.filter((i) => !set.has(i.id)), ...items.filter((i) => set.has(i.id))];
}

export function duplicate(items: BoardItem[], ids: string[]): { items: BoardItem[]; newIds: string[] } {
  const copies = items.filter((i) => ids.includes(i.id) && i.type !== 'arrow').map((i) => ({ ...i, id: itemId(), x: i.x + 24, y: i.y + 24 }));
  return { items: [...items, ...copies], newIds: copies.map((c) => c.id) };
}

export function bounds(items: BoardItem[]) {
  if (!items.length) return { x: 0, y: 0, w: 0, h: 0 };
  const xs: number[] = [], ys: number[] = [];
  for (const i of items) {
    if ((i.type === 'arrow' || i.type === 'pen') && i.points) {
      for (let k = 0; k < i.points.length; k += 2) { xs.push(i.x + i.points[k]); ys.push(i.y + i.points[k + 1]); }
    } else { xs.push(i.x, i.x + i.w); ys.push(i.y, i.y + i.h); }
  }
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Items wholly inside a selection rectangle. */
export function inRect(items: BoardItem[], r: { x: number; y: number; w: number; h: number }): string[] {
  const nx = Math.min(r.x, r.x + r.w), ny = Math.min(r.y, r.y + r.h), nw = Math.abs(r.w), nh = Math.abs(r.h);
  return items.filter((i) => { const b = bounds([i]); return b.x >= nx && b.y >= ny && b.x + b.w <= nx + nw && b.y + b.h <= ny + nh; }).map((i) => i.id);
}

/** Cleans a board read from storage or a file: drops broken items, caps sizes and text. */
export function sanitiseItems(raw: unknown): BoardItem[] {
  if (!Array.isArray(raw)) return [];
  const types = new Set<ItemType>(['sticky', 'rect', 'ellipse', 'text', 'arrow', 'pen']);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-1e6, Math.min(1e6, v)) : 0);
  const out: BoardItem[] = [];
  for (const r of raw.slice(0, MAX_ITEMS) as any[]) {
    if (!r || typeof r.id !== 'string' || !types.has(r.type)) continue;
    out.push({
      id: r.id.slice(0, 64), type: r.type, x: num(r.x), y: num(r.y), w: Math.max(0, num(r.w)), h: Math.max(0, num(r.h)),
      color: typeof r.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(r.color) ? r.color : '#94a3b8',
      text: typeof r.text === 'string' ? r.text.slice(0, MAX_TEXT) : undefined,
      points: Array.isArray(r.points) ? r.points.slice(0, 4000).map(num) : undefined,
      fromId: typeof r.fromId === 'string' ? r.fromId : undefined, toId: typeof r.toId === 'string' ? r.toId : undefined,
      author: typeof r.author === 'string' ? r.author.slice(0, 80) : undefined,
    });
  }
  return out;
}

/** Who can open and edit a board. Directors can open every board. */
export function canUseBoard(scope: BoardScope, me: Person, people: Person[]): boolean {
  // Locked for a group (privateApps.ts). Being a director doesn't count.
  if (scope.startsWith('locked:')) return false;
  if (scope === 'company') return true;
  if (rank(me.tier) >= 3) return true;
  if (scope.startsWith('personal:')) return Number(scope.slice(9)) === me.id;
  if (scope.startsWith('team:')) {
    const lead = Number(scope.slice(5));
    if (lead === me.id) return true;
    const leader = people.find((p) => p.id === lead);
    if (!leader) return false;
    return scopeOf(leader, people).some((p) => p.id === me.id) || scopeOf(me, people).some((p) => p.id === lead);
  }
  return me.department === scope;
}

export function scopeLabel(scope: BoardScope, people: Person[]): string {
  if (scope === 'company') return 'Whole company';
  if (scope.startsWith('personal:')) return 'Just me';
  if (isLocked(scope)) return lockedLabel(scope);
  if (scope.startsWith('team:')) { const p = people.find((x) => x.id === Number(scope.slice(5))); return `${p?.name || 'A'}'s team`; }
  return `${scope} department`;
}
