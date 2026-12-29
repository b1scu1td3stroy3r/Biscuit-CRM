// packages/storage/src/roadmap.ts
//
// A board laid out along the calendar: a bar from when each item starts to when
// it's due, or a point if there's only one date. Rules only.

import { locale } from './country';
import { Field, isDone, isLate, optionOf, Ref, showValue, Tone, WorkBoard, WorkItem } from './workBoards';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const monthStart = (d: string, n = 0) => { const [y, m] = d.split('-').map(Number); return iso(Date.UTC(y, m - 1 + n, 1)); };
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** One date typed as 2099 mustn't squash everything else into a sliver. */
const BACK = 12, AHEAD = 24;

export const dateFields = (b: Pick<WorkBoard, 'fields'>) => b.fields.filter((f) => f.type === 'date');
/** What rows can be grouped by: a stage, a person, a customer, or text such as a sprint or release. */
export const groupFields = (b: Pick<WorkBoard, 'fields'>) => b.fields.filter((f) => ['status', 'text', 'person', 'customer', 'item', 'job', 'supplier', 'stock'].includes(f.type));
export const endField = (b: Pick<WorkBoard, 'fields'>) => dateFields(b).find((f) => f.deadline) ?? dateFields(b)[0];
/** A date that's named like a start. Otherwise there isn't one, and each item is a point. */
export const startField = (b: Pick<WorkBoard, 'fields'>) => dateFields(b).find((f) => f.id !== endField(b)?.id && /^(start|begin|from\b)/i.test(f.name.trim()));

export interface Bar {
  item: WorkItem;
  start: string;
  end: string;
  /** Percentages across the chart. */
  left: number;
  width: number;
  /** Only one date to go on. */
  point: boolean;
  /** It starts after it's due, so it's shown on the day it's due. */
  backwards: boolean;
  late: boolean;
  done: boolean;
  tone: Tone;
}
export interface Roadmap {
  from: string;
  to: string;
  months: { label: string; left: number; width: number }[];
  groups: { label: string; bars: Bar[] }[];
  /** Where today is, or null if it's off the chart. */
  today: number | null;
  undated: number;
  /** Too far back or ahead to draw. */
  outside: number;
}

export function roadmap(b: WorkBoard, items: WorkItem[], o: { start?: string; end?: string; group?: string }, today: string): Roadmap {
  const by = groupFields(b).find((f) => f.id === o.group), colour = b.fields.find((f) => f.type === 'status');
  const least = monthStart(today, -BACK), most = monthStart(today, AHEAD);
  let undated = 0, outside = 0;
  const drawn: { item: WorkItem; start: string; end: string; point: boolean; backwards: boolean }[] = [];
  for (const item of items) {
    const s = o.start ? (item.values[o.start] as string | undefined) : undefined, e = o.end ? (item.values[o.end] as string | undefined) : undefined;
    if (!s && !e) { undated++; continue; }
    const backwards = !!s && !!e && s > e;
    const start = backwards ? e! : s ?? e!, end = e ?? s!;
    if (end < least || start >= most) { outside++; continue; }
    drawn.push({ item, start, end, point: !s || !e || backwards, backwards });
  }
  // Whole months, from the first date to the last, always with today in view if there's anything near it.
  const starts = drawn.map((d) => (d.start < least ? least : d.start)), ends = drawn.map((d) => (d.end >= most ? iso(Date.parse(most) - DAY) : d.end));
  const from = monthStart([today, ...starts].sort()[0]), last = [today, ...ends].sort().at(-1)!;
  let count = 1;
  while (monthStart(from, count) <= last) count++;
  const to = monthStart(from, Math.max(3, count)), all = days(from, to);
  const pos = (d: string) => (days(from, d) / all) * 100;
  const months = Array.from({ length: Math.max(3, count) }, (_, n) => {
    const a = monthStart(from, n), z = monthStart(from, n + 1);
    return { label: new Date(`${a}T00:00:00Z`).toLocaleDateString(locale(), { month: 'short', year: '2-digit', timeZone: 'UTC' }), left: pos(a), width: pos(z) - pos(a) };
  });
  const groups = new Map<string, { label: string; order: number; bars: Bar[] }>();
  for (const d of drawn) {
    const v = by && d.item.values[by.id];
    const key = !by ? 'all' : v === undefined ? '' : by.type === 'status' || by.type === 'text' ? String(v).trim().toLowerCase() : (v as Ref).id;
    const label = !by ? '' : v === undefined ? `No ${by.name.toLowerCase()}` : showValue(by as Field, v);
    // Stages keep the board's order; anything else goes by its earliest date. Blanks go last.
    const order = !by ? 0 : v === undefined ? Infinity : by.type === 'status' ? by.options!.findIndex((x) => x.id === v) : 0;
    const g = groups.get(key) ?? { label, order, bars: [] };
    const a = d.start < from ? from : d.start, z = d.end >= to ? iso(Date.parse(to) - DAY) : d.end;
    g.bars.push({ ...d, left: pos(a), width: ((days(a, z) + 1) / all) * 100, late: isLate(b, d.item, today), done: isDone(b, d.item), tone: optionOf(colour, d.item)?.tone ?? 'grey' });
    groups.set(key, g);
  }
  const rows = [...groups.values()];
  for (const g of rows) g.bars.sort((x, y) => x.start.localeCompare(y.start) || x.end.localeCompare(y.end) || x.item.name.localeCompare(y.item.name));
  rows.sort((x, y) => (x.order === y.order ? 0 : x.order - y.order) || x.bars[0].start.localeCompare(y.bars[0].start) || x.label.localeCompare(y.label));
  return { from, to, months, groups: rows.map(({ label, bars }) => ({ label, bars })), today: drawn.length ? pos(today) : null, undated, outside };
}
