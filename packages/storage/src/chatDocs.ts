// packages/storage/src/chatDocs.ts
//
// Documents people write together, in a channel. A document is a list of
// parts (a heading, a paragraph, a bullet, a job to tick off), and each part is
// its own record. Two people working on different parts never clash. If they
// change the same part at once, both versions are kept in it, one after the other.
//
// In a private channel the title and every part are sealed like the messages.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { cleanRef } from './messages';
import { openWith, PrivateRoom, sealFor } from './sync/privateChannels';
import type { SyncEngine } from './sync/engine';
import type { Ref } from './workBoards';

export type PartKind = 'heading' | 'text' | 'bullet' | 'todo';
export interface StoredDoc { id: string; channelId: string; at: string; title?: string; by?: Ref; kid?: string; box?: string; author?: string }
export interface StoredPart { id: string; docId: string; channelId: string; order: string; kid?: string; box?: string; kind?: PartKind; text?: string; done?: boolean; by?: Ref; changedAt?: string }
export interface Doc { id: string; room: string; at: string; title: string; by: Ref }
export interface Part { id: string; docId: string; order: string; kind: PartKind; text: string; done?: boolean; by?: Ref; changedAt?: string }
export const MAX_PART = 10_000, MAX_PARTS = 500;
const KINDS: PartKind[] = ['heading', 'text', 'bullet', 'todo'];

/** A place between two others, as text that sorts. Never runs out: it just gets longer. */
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
export function between(a = '', b = ''): string {
  let out = '';
  for (let i = 0; ; i++) {
    const x = i < a.length ? DIGITS.indexOf(a[i]) : 0, y = b && i < b.length ? DIGITS.indexOf(b[i]) : DIGITS.length;
    if (y - x > 1) return out + DIGITS[Math.floor((x + y) / 2)];
    out += DIGITS[x];
    if (x !== y) b = ''; // already below b, so only a matters now
  }
}
const ORDER = /^[0-9a-z]{1,200}$/;

/** Both people's changes to one part, given what it said before either. Nothing anyone wrote is lost. */
export function bothChanges(before: string, mine: string, theirs: string): string {
  if (mine === theirs || theirs === before) return mine;
  if (mine === before) return theirs;
  const had = new Set(before.split('\n')), have = new Set(mine.split('\n'));
  const extra = theirs.split('\n').filter((l) => l.trim() && !had.has(l) && !have.has(l));
  return extra.length ? `${mine}\n${extra.join('\n')}` : mine;
}

export function cleanDoc(x: any, plain: any, room: string): Doc | null {
  if (!x || typeof x.id !== 'string' || !plain || typeof plain.title !== 'string') return null;
  return { id: x.id, room, at: typeof x.at === 'string' ? x.at : '', title: plain.title.slice(0, 200) || 'Untitled', by: cleanRef(plain.by) ?? { id: '', name: 'Someone' } };
}
export function cleanPart(x: any, plain: any): Part | null {
  if (!x || typeof x.id !== 'string' || typeof x.docId !== 'string' || !ORDER.test(x.order) || !plain || typeof plain.text !== 'string' || !KINDS.includes(plain.kind)) return null;
  return { id: x.id, docId: x.docId, order: x.order, kind: plain.kind, text: plain.text.slice(0, MAX_PART), done: plain.done === true || undefined, by: cleanRef(plain.by) ?? undefined, changedAt: typeof plain.changedAt === 'string' ? plain.changedAt : undefined };
}
export const inOrder = (a: Pick<Part, 'order' | 'id'>, b: Pick<Part, 'order' | 'id'>) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1);

export const DOC_TEMPLATES: { id: string; name: string; parts: [PartKind, string][] }[] = [
  { id: 'blank', name: 'Blank', parts: [['text', '']] },
  { id: 'meeting', name: 'Meeting notes', parts: [['heading', 'Who was there'], ['text', ''], ['heading', 'What we talked about'], ['bullet', ''], ['heading', 'What we decided'], ['bullet', ''], ['heading', 'Who’s doing what'], ['todo', '']] },
  { id: 'plan', name: 'Project plan', parts: [['heading', 'What we’re trying to do'], ['text', ''], ['heading', 'By when'], ['text', ''], ['heading', 'Steps'], ['todo', ''], ['heading', 'What could go wrong'], ['bullet', '']] },
  { id: 'procedure', name: 'How we do something', parts: [['heading', 'When to do this'], ['text', ''], ['heading', 'What you need'], ['bullet', ''], ['heading', 'Steps'], ['todo', ''], ['heading', 'If something goes wrong'], ['text', '']] },
];

const now = () => new Date().toISOString();
const pack = async (secret: PrivateRoom | undefined, what: 'doc' | 'part', base: { id: string; channelId: string }, plain: Record<string, unknown>): Promise<Record<string, unknown>> => (secret ? sealFor(secret, what, base, plain) : plain);

export async function makeDoc(by: Ref, room: { channelId: string; secret?: PrivateRoom; outside?: boolean }, title: string, template = 'blank'): Promise<string> {
  if (room.outside) throw new Error('Documents stay inside the team. Send a file instead.');
  const t = title.trim().slice(0, 200);
  if (!t) throw new Error('Give the document a name.');
  const doc = { id: newRecordId(), channelId: room.channelId, at: now() };
  let order = '';
  const parts = await Promise.all((DOC_TEMPLATES.find((x) => x.id === template) ?? DOC_TEMPLATES[0]).parts.map(async ([kind, text]) => {
    order = between(order);
    const base = { id: newRecordId(), docId: doc.id, channelId: room.channelId, order };
    return { ...base, ...(await pack(room.secret, 'part', base, { kind, text })) };
  }));
  const sealed = await pack(room.secret, 'doc', doc, { title: t, by });
  await db.transaction('rw', db.chatDocs, db.chatParts, async () => { await db.chatDocs.add({ ...doc, ...sealed }); await db.chatParts.bulkAdd(parts as StoredPart[]); });
  return doc.id;
}

/**
 * Saves one part. `before` is what it said when this person started on it: if a
 * colleague has changed it since, both are kept. Returns what it says now.
 */
export async function savePart(by: Ref, secret: PrivateRoom | undefined, p: Pick<Part, 'id' | 'kind' | 'text' | 'done'>, before: string): Promise<string> {
  const row = await db.chatParts.get(p.id);
  if (!row) throw new Error('A colleague has deleted that part.');
  const is = cleanPart(row, row.kid ? secret && await openWith(secret, 'part', row) : row);
  const text = bothChanges(before, p.text, is?.text ?? before).slice(0, MAX_PART);
  if (is && is.text === text && is.kind === p.kind && !!is.done === !!p.done) return text;
  const packed = await pack(secret, 'part', row, { kind: p.kind, text, ...(p.done ? { done: true } : {}), by, changedAt: now() });
  await db.chatParts.update(p.id, secret ? packed : { done: undefined, ...packed });
  return text;
}
export async function addPart(by: Ref, room: { channelId: string; secret?: PrivateRoom }, docId: string, after: string | null, kind: PartKind, text = ''): Promise<string> {
  const rows = (await db.chatParts.where('docId').equals(docId).toArray()).sort(inOrder);
  if (rows.length >= MAX_PARTS) throw new Error(`A document can have up to ${MAX_PARTS} parts. Start another one.`);
  const i = after ? rows.findIndex((r) => r.id === after) : -1;
  const lo = rows[i]?.order ?? '', hi = rows.slice(i + 1).find((r) => r.order > lo)?.order ?? '';
  const base = { id: newRecordId(), docId, channelId: room.channelId, order: between(lo, hi) };
  await db.chatParts.add({ ...base, ...(await pack(room.secret, 'part', base, { kind, text, by, changedAt: now() })) } as StoredPart);
  return base.id;
}
export const removePart = (id: string) => db.chatParts.delete(id);
export async function movePart(docId: string, id: string, by: -1 | 1): Promise<void> {
  const rows = (await db.chatParts.where('docId').equals(docId).toArray()).sort(inOrder), i = rows.findIndex((r) => r.id === id), j = i + by;
  if (i < 0 || j < 0 || j >= rows.length) return;
  const [lo, hi] = by < 0 ? [rows[j - 1]?.order ?? '', rows[j].order] : [rows[j].order, rows[j + 1]?.order ?? ''];
  await db.chatParts.update(id, { order: lo === hi ? between(lo) : between(lo, hi) });
}
export async function renameDoc(by: Ref, secret: PrivateRoom | undefined, id: string, title: string): Promise<void> {
  const row = await db.chatDocs.get(id), t = title.trim().slice(0, 200);
  if (!row || !t) return;
  await db.chatDocs.update(id, await pack(secret, 'doc', row, { title: t, by }));
}
export async function deleteDoc(id: string): Promise<void> {
  await db.transaction('rw', db.chatDocs, db.chatParts, async () => { await db.chatDocs.delete(id); await db.chatParts.where('docId').equals(id).delete(); });
}

/** To copy out or print. */
export const asText = (title: string, parts: Part[]) => [title, '', ...parts.map((p) => (p.kind === 'heading' ? `\n${p.text}` : p.kind === 'bullet' ? `- ${p.text}` : p.kind === 'todo' ? `[${p.done ? 'x' : ' '}] ${p.text}` : p.text))].join('\n').replace(/\n{3,}/g, '\n\n').trim();

/**
 * Two people changed one part while apart. The sync engine keeps both and shows
 * the newer, so the computer whose version lost puts its words back in. Only that
 * one does it, or every computer would write the same thing. Returns true if it changed anything.
 */
export async function keepBoth(engine: SyncEngine, spaceId: string, rooms: PrivateRoom[]): Promise<boolean> {
  let changed = false;
  for (const r of engine.conflicts()) {
    // Two computers did the same automatic thing before hearing from each other. Either will do.
    if (r.spaceId === spaceId && !r.deleted && ((r.entityType === 'task' && r.id.startsWith('auto-')) || (r.entityType === 'chatMessage' && /^(auto|bot|portal)-/.test(r.id)))) {
      if (!r.conflicts.some((c) => c.version.endsWith(`-${engine.deviceId}`))) continue;
      engine.put(spaceId, r.entityType, r.id, r.data, { resolves: [r.version, ...r.conflicts.map((c) => c.version)] });
      changed = true;
      continue;
    }
    if (r.spaceId !== spaceId || r.entityType !== 'chatPart') continue;
    const mine = r.conflicts.filter((c) => !c.deleted && c.version.endsWith(`-${engine.deviceId}`)).at(-1);
    if (!mine) continue;
    const secret = rooms.find((x) => Object.hasOwn(x.keys, String((mine.data as any).kid)));
    const read = async (d: any) => cleanPart(d, d.kid ? secret && await openWith(secret, 'part', d) : d);
    const a = r.deleted ? null : await read(r.data), b = await read(mine.data);
    if (!b) continue;
    const data = r.deleted ? mine.data : a && await (async () => {
      const text = bothChanges('', a.text, b.text).slice(0, MAX_PART), base = r.data as any;
      const packed = await pack(secret, 'part', base, { kind: a.kind, text, ...(a.done || b.done ? { done: true } : {}), by: b.by, changedAt: now() });
      return { ...base, ...packed };
    })();
    if (!data) continue;
    engine.put(spaceId, r.entityType, r.id, data, { resolves: [r.version, ...r.conflicts.map((c) => c.version)] });
    changed = true;
  }
  return changed;
}
