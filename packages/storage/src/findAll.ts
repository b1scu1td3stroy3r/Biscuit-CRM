// packages/storage/src/findAll.ts
//
// One search across everything a person has a screen for: records, tasks,
// messages, files, and the documents written in channels. It only ever looks
// through what's passed in, so what someone can't open can't turn up.

import { fold, inShort, LINK_KINDS, LINK_NAME, LinkKind, Message, search } from './messages';
import { nameOf, Rows } from './messageStore';
import { describe } from './recordNow';

export type Found =
  | { type: 'record'; kind: LinkKind; row: any; name: string; about: string }
  | { type: 'task'; id: string; name: string; about: string }
  | { type: 'page' | 'file'; id: string; name: string; about: string }
  | { type: 'chatDoc'; id: string; room: string; name: string; about: string }
  | { type: 'message'; message: Message; name: string; about: string };
export interface Everything {
  rows: Rows; money: boolean; tasks: { id: string; title: string; assignee?: string; status?: string; dueDate?: string }[];
  /** Handbook pages this person can read, and the business's documents. */
  pages: { id: string; title: string; text: string }[]; files: { id: string; title: string; about: string }[];
  messages: Message[]; rooms: { id: string; name: string }[]; chatDocs: { id: string; room: string; title: string; text: string }[];
}
/** What each kind of record is known by. Never the amounts on it. */
const words = (kind: LinkKind, r: any): unknown[] => [
  nameOf(kind, r),
  ...(kind === 'customer' ? [r.name, r.company, r.crn, r.email, r.phone, r.accountNumber] : kind === 'job' ? [r.customerName, r.address, r.employeeName] : kind === 'ticket' ? [r.customerName, r.description] : kind === 'purchase' ? [r.item, r.description]
    : kind === 'order' ? [r.destination, r.trackingCode, ...(Array.isArray(r.items) ? r.items.flatMap((i: any) => [i?.name, i?.sku]) : [])] : kind === 'approval' ? [r.requestedBy] : [r.customerName, r.customerEmail, ...(Array.isArray(r.lines) ? r.lines.map((l: any) => l?.description) : [])]),
];

/** The best few of each kind. A match in the name comes before one inside. */
export function findAll(query: string, all: Everything, each = 5): Found[] {
  const q = fold(query).split(/\s+/).filter(Boolean);
  if (!q.length || query.trim().length < 2) return [];
  const has = (...v: unknown[]) => { const t = fold(v.filter((x) => typeof x === 'string' || typeof x === 'number').join(' ')); return q.every((w) => t.includes(w)); };
  const best = <T,>(list: T[], name: (x: T) => string, rest: (x: T) => unknown[]) => list.filter((x) => has(name(x), ...rest(x))).map((x) => ({ x, top: has(name(x)) })).sort((a, b) => Number(b.top) - Number(a.top)).slice(0, each).map((y) => y.x);
  const bit = (t: string) => { const at = fold(t).indexOf(q[0]); return `${at > 30 ? '…' : ''}${t.slice(Math.max(0, at - 30), at + 60).replace(/\s+/g, ' ').trim()}`; };
  return [
    ...LINK_KINDS.flatMap((kind) => best([...(all.rows[kind] ?? [])].reverse(), (r) => nameOf(kind, r), (r) => words(kind, r)).map((row): Found => ({ type: 'record', kind, row, name: nameOf(kind, row), about: [LINK_NAME[kind], describe(kind, row, all.money)].filter(Boolean).join(', ') }))),
    ...best(all.tasks, (t) => t.title, (t) => [t.assignee]).map((t): Found => ({ type: 'task', id: t.id, name: t.title, about: ['Task', t.assignee, t.status].filter(Boolean).join(', ') })),
    ...best(all.pages, (p) => p.title, (p) => [p.text]).map((p): Found => ({ type: 'page', id: p.id, name: p.title, about: has(p.title) ? 'Handbook' : `Handbook: ${bit(p.text)}` })),
    ...best(all.files, (f) => f.title, (f) => [f.about]).map((f): Found => ({ type: 'file', id: f.id, name: f.title, about: ['Document', f.about].filter(Boolean).join(', ') })),
    ...best(all.chatDocs, (d) => d.title, (d) => [d.text]).map((d): Found => ({ type: 'chatDoc', id: d.id, room: d.room, name: d.title, about: `Document in ${all.rooms.find((r) => r.id === d.room)?.name ?? 'Messages'}${has(d.title) ? '' : `: ${bit(d.text)}`}` })),
    ...search(all.messages, { words: query }).slice(0, each).map((m): Found => ({ type: 'message', message: m, name: inShort(m).replace(/\s+/g, ' ').slice(0, 80), about: `${m.by.name}, in ${all.rooms.find((r) => r.id === m.room)?.name ?? 'Messages'}` })),
  ];
}
