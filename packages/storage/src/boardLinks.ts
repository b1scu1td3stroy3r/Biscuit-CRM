// packages/storage/src/boardLinks.ts
//
// Columns on a board that point at a job, a supplier or something in stock, and
// the same the other way round: what boards have about a customer, a job and so on.
//
// These columns are saved beside the ordinary ones, like sums (boardSums.ts). A
// version of Biscuit that doesn't know a kind of column drops it when somebody
// changes the board, but leaves the rest alone. Each keeps which column it comes
// after and what it insists on, so an older version can't muddle those either.
// Everywhere else, a board that's been read has them in with the others.

import type { Check, Checks } from './boardSums';
import type { Field, FieldType, Ref, WorkBoard, WorkItem } from './workBoards';

export const LINK_TYPES = ['job', 'supplier', 'stock'] as const;
export type LinkType = (typeof LINK_TYPES)[number];
/** What a record's own screen can ask about. */
export type About = LinkType | 'customer';
/** Kinds of column kept beside the ordinary ones: links, and photos. */
export type BesideType = LinkType | 'photo';
const isBeside = (t: unknown): t is BesideType => t === 'photo' || LINK_TYPES.includes(t as LinkType);
export const isLinkType = (t: unknown): t is LinkType => LINK_TYPES.includes(t as LinkType);

export interface StoredLink { id: string; name: string; type: BesideType; after?: string; check?: Check }

const goodId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !(v in Object.prototype);

/** Puts saved link columns back where they go. `left` are kinds only a newer version knows, kept so they aren't lost. */
export function withLinks(fields: Field[], raw: unknown, max: number): { fields: Field[]; checks: Record<string, unknown>; left: unknown[] } {
  const out = [...fields], checks: Record<string, unknown> = {}, left: unknown[] = [], seen = new Set(fields.map((f) => f.id));
  for (const x of Array.isArray(raw) ? raw.slice(0, 100) : []) {
    if (!x || typeof x !== 'object' || !goodId(x.id) || seen.has(x.id) || typeof x.type !== 'string') continue;
    seen.add(x.id);
    if (!isBeside(x.type)) { left.push(x); continue; }
    if (out.length >= max) continue;
    const f: Field = { id: x.id, name: (typeof x.name === 'string' ? x.name : '').slice(0, 60) || 'Untitled', type: x.type };
    // Without a column to come after, it was first. If that column's gone, it goes last.
    const at = x.after === undefined ? 0 : out.findIndex((y) => y.id === x.after) + 1;
    out.splice(x.after === undefined || at ? at : out.length, 0, f);
    if (x.check) checks[x.id] = x.check;
  }
  return { fields: out, checks, left };
}

/** A board as it's saved. Everything that writes a whole board goes through this. */
export function toStore(b: WorkBoard): WorkBoard {
  const typed = b.fields.filter((f) => !f.calc), links: unknown[] = [], checks: Checks = {};
  typed.forEach((f, n) => { if (isBeside(f.type)) links.push({ id: f.id, name: f.name, type: f.type, ...(n ? { after: typed[n - 1].id } : {}), ...(b.checks?.[f.id] ? { check: b.checks[f.id] } : {}) }); });
  for (const [id, c] of Object.entries(b.checks ?? {})) if (!isBeside(typed.find((f) => f.id === id)?.type)) checks[id] = c;
  const { links: left, checks: _c, ...rest } = b, all = [...links, ...(left ?? [])];
  return { ...rest, fields: typed.filter((f) => !isBeside(f.type)), ...(Object.keys(checks).length ? { checks } : {}), ...(all.length ? { links: all } : {}) };
}

// ------------------------------------------------------ what there is to point at

/** A record somebody can choose. */
export interface LinkRow {
  /** The ID every computer shares, or `local:` and its number until it's been given one. */
  key: string;
  /** Other IDs it's had. */
  also: string[];
  /** Its own ID here, for opening it. */
  id: string | number;
  name: string;
  /** How it's listed. No two in a list are the same. */
  label: string;
  /** Finished some time ago, or not used now: found if it's already chosen, but not offered. */
  old?: boolean;
}
export const findRow = (rows: LinkRow[], ref: Pick<Ref, 'id'> | undefined) => ref && rows.find((r) => r.key === ref.id || r.also.includes(ref.id));

const line = (v: unknown, max = 200) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);
const ids = (r: any): Pick<LinkRow, 'key' | 'also'> => ({ key: typeof r.syncId === 'string' && r.syncId ? r.syncId : `local:${r.id}`, also: Array.isArray(r.syncAliases) ? r.syncAliases.filter((x: unknown) => typeof x === 'string') : [] });
const JOB_AGE = 365 * 86_400_000;

export function rowsFor(kind: LinkType, records: any[], today: string): LinkRow[] {
  const rows = records.filter((r) => r && r.id != null && !r.isDeleted).map((r): LinkRow => {
    if (kind === 'job') { const name = `${line(r.number, 40)} ${line(r.title)}`.trim() || 'Job'; return { key: String(r.id), also: [], id: r.id, name, label: r.customerName ? `${name}, ${line(r.customerName)}` : name, old: r.status === 'cancelled' || (r.status === 'done' && !(Date.parse(today) - Date.parse(r.finishedOn || r.date) < JOB_AGE)) }; }
    if (kind === 'supplier') { const name = line(r.name) || 'Supplier'; return { key: String(r.id), also: [], id: r.id, name, label: name, old: r.status === 'Dormant' }; }
    const name = line(r.name) || line(r.sku) || 'Stock item';
    return { ...ids(r), id: r.id, name, label: r.sku ? `${name} (${line(r.sku, 60)})` : name };
  });
  // The newest jobs first, as those are the ones people want.
  rows.sort((a, b) => (kind === 'job' ? b.label.localeCompare(a.label, undefined, { numeric: true }) : a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })) || a.key.localeCompare(b.key));
  const seen = new Map<string, number>();
  return rows.map((r) => { const k = r.label.toLowerCase(), n = (seen.get(k) ?? 0) + 1; seen.set(k, n); return n > 1 ? { ...r, label: `${r.label} [${n}]` } : r; });
}

// ------------------------------------------------------------- from a record's side

type Loaded = { board: WorkBoard; items: WorkItem[] };
export interface AboutBoard { board: WorkBoard; /** Its columns for this kind of record. */ fields: Field[]; items: WorkItem[] }
/** Boards with a column for this kind of record, and which of their items point at this one. `keys` are all the IDs it's known by. */
export function boardsAbout(kind: About, keys: string[], boards: Loaded[]): AboutBoard[] {
  return boards.flatMap(({ board, items }) => {
    const fields = board.fields.filter((f) => f.type === (kind as FieldType) && !f.calc);
    return fields.length ? [{ board, fields, items: items.filter((i) => fields.some((f) => { const id = (i.values[f.id] as Ref | undefined)?.id; return !!id && keys.includes(id); })) }] : [];
  });
}
