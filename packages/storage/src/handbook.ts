// packages/storage/src/handbook.ts
//
// The staff handbook: how things are done here, for the team and never the
// public (help articles are for customers). Pages people have to read keep a
// note of who's said they've read which version.

import { locale } from './country';
import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { rank } from './progression';

export interface Page {
  id: string;
  title: string;
  topic?: string;
  body: string;
  /** Goes up when everyone needs to read it again. */
  version: number;
  mustRead?: boolean;
  /** Missing while it's a draft, which stays on this computer. */
  publishedAt?: string;
  /** What earlier versions said, for anyone who agreed to one. Newest first. */
  old: { version: number; title: string; body: string; until: string }[];
  by: string;
  createdAt: string;
  updatedAt: string;
}
export interface PageRead { id: string; pageId: string; version: number; employeeId: number; employeeName: string; at: string }
export interface PageInput { title: string; topic?: string; body: string; mustRead?: boolean }
export const MAX_PAGE = 20_000, MAX_OLD = 20;

/** Managers and above, HR and the MD write it. The shared folder is open to the whole team, so this isn't a security boundary. */
export const mayWrite = (p: Pick<EmployeeProfile, 'tier' | 'department'> | null | undefined) => !!p && (rank(p.tier) >= 2 || p.department === 'MD' || p.department === 'HR');

const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const whole = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 1);
export function cleanPage(x: any): Page | null {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || typeof x.title !== 'string' || typeof x.body !== 'string') return null;
  return {
    ...x, title: line(x.title, 200) || 'Untitled', topic: line(x.topic, 80) || undefined, body: x.body.slice(0, MAX_PAGE), version: whole(x.version), mustRead: x.mustRead === true || undefined, by: line(x.by, 200) || 'Someone',
    publishedAt: typeof x.publishedAt === 'string' ? x.publishedAt : undefined, createdAt: String(x.createdAt ?? ''), updatedAt: String(x.updatedAt ?? ''),
    old: (Array.isArray(x.old) ? x.old : []).filter((o: any) => o && typeof o.title === 'string' && typeof o.body === 'string').slice(0, MAX_OLD).map((o: any) => ({ version: whole(o.version), title: line(o.title, 200), body: o.body.slice(0, MAX_PAGE), until: String(o.until ?? '') })),
  };
}

// ---- how it's written ----

export type Bit = { text: string; bold?: boolean; link?: string };
export type Block = { kind: 'heading' | 'para'; lines: Bit[][] } | { kind: 'bullets' | 'steps'; lines: Bit[][] };
const bits = (s: string): Bit[] => s.split(/(\*\*[^*\n]+\*\*|\bhttps:\/\/[^\s<>"]+[^\s<>".,;:!?)])/).filter(Boolean).map((t) => (/^\*\*[^*]+\*\*$/.test(t) ? { text: t.slice(2, -2), bold: true } : /^https:\/\//.test(t) ? { text: t, link: t } : { text: t }));
/** The same way of writing as help articles, as pieces for the screen to draw, so nothing in a page is ever treated as code. */
export function blocks(body: string): Block[] {
  const out: Block[] = [];
  let open = false;
  for (const raw of body.split('\n')) {
    const l = raw.trim(), item = l.match(/^(?:([-*•])|\d{1,2}[.)])\s+(.+)$/), head = l.match(/^#{1,3}\s+(.+)$/), kind = item ? (item[1] ? 'bullets' : 'steps') : 'para', last = out.at(-1);
    if (!l) { open = false; continue; }
    if (head) { out.push({ kind: 'heading', lines: [bits(head[1])] }); open = false; continue; }
    const words = bits(item ? item[2] : l);
    if (open && last?.kind === kind) last.lines.push(words); else out.push({ kind, lines: [words] });
    open = true;
  }
  return out;
}
export function findPages(pages: Page[], words: string): Page[] {
  const want = words.toLowerCase().split(/\s+/).filter(Boolean);
  return pages.filter((p) => { const all = `${p.title} ${p.topic ?? ''} ${p.body}`.toLowerCase(); return want.every((w) => all.includes(w)); });
}

// ---- reading and writing ----

type Reader = Pick<EmployeeProfile, 'id' | 'name'>;
const theirs = (r: PageRead, p: Page, e: Reader) => r.pageId === p.id && r.version === p.version && r.employeeId === e.id;
/** Published pages this person has to read and hasn't, in this version. */
export const toRead = (pages: Page[], reads: PageRead[], me: Reader) => pages.filter((p) => p.mustRead && p.publishedAt && !reads.some((r) => theirs(r, p, me)));
/** Who's read this version, and who hasn't. Only people who still work here. */
export function whoRead(p: Page, reads: PageRead[], people: EmployeeProfile[]): { read: { name: string; at: string }[]; not: string[] } {
  const here = people.filter((e) => e.id != null && e.status !== 'Dormant').sort((a, b) => a.name.localeCompare(b.name));
  const when = new Map(here.map((e) => [e.id!, reads.filter((r) => theirs(r, p, e)).map((r) => r.at).sort()[0]]));
  return { read: here.flatMap((e) => (when.get(e.id!) ? [{ name: e.name, at: when.get(e.id!)! }] : [])), not: here.filter((e) => !when.get(e.id!)).map((e) => e.name) };
}

const now = () => new Date().toISOString();
const later = (was: string) => { const n = now(); return n > was ? n : new Date(Date.parse(was) + 1).toISOString(); };
async function writer(me: EmployeeProfile) {
  if (!mayWrite((await db.employees.get(me.id!)) ?? null)) throw new Error('Only managers, HR and directors can change the handbook.');
}

/** `again` asks everyone to read it again, and keeps what it said before. */
export async function savePage(me: EmployeeProfile, input: PageInput, o: { id?: string; seen?: string; publish?: boolean; again?: boolean } = {}): Promise<Page> {
  await writer(me);
  const title = line(input.title, 200), body = String(input.body ?? '').trim();
  if (!title) throw new Error('Give the page a title.');
  if (body.length > MAX_PAGE) throw new Error(`Keep a page under ${MAX_PAGE.toLocaleString(locale())} characters, or split it into two.`);
  return db.transaction('rw', db.handbook, async () => {
    const was = o.id ? await db.handbook.get(o.id) : undefined;
    if (o.id && !was) throw new Error('That page isn’t here any more.');
    if (was && was.updatedAt !== o.seen) throw new Error('Someone’s changed this page since you opened it. Go back and open it again.');
    if ((o.publish || was?.publishedAt) && !body) throw new Error('Write the page first.');
    const up = !!o.again && !!was?.publishedAt;
    const row: Page = {
      ...(was ?? { id: newRecordId(), by: me.name, createdAt: now(), version: 1, old: [] }), title, topic: line(input.topic, 80) || undefined, body, mustRead: input.mustRead || undefined,
      ...(up ? { version: was!.version + 1, old: [{ version: was!.version, title: was!.title, body: was!.body, until: now() }, ...was!.old].slice(0, MAX_OLD) } : {}),
      publishedAt: was?.publishedAt ?? (o.publish ? now() : undefined), updatedAt: was ? later(was.updatedAt) : now(),
    };
    await db.handbook.put(row);
    return row;
  });
}
export async function removePage(me: EmployeeProfile, id: string): Promise<void> {
  await writer(me);
  await db.transaction('rw', db.handbook, db.handbookReads, async () => { await db.handbook.delete(id); await db.handbookReads.where('pageId').equals(id).delete(); });
}
/** Notes that someone's read the version they were looking at. */
export function markRead(me: Reader, p: Page): Promise<void> {
  return db.transaction('rw', db.handbook, db.handbookReads, async () => {
    const page = await db.handbook.get(p.id);
    if (!page?.publishedAt) throw new Error('That page isn’t here any more.');
    if (page.version !== p.version) throw new Error('It’s just been changed. Read the new version first.');
    if (await db.handbookReads.where('pageId').equals(p.id).filter((r) => theirs(r, p, me)).count()) return;
    await db.handbookReads.add({ id: newRecordId(), pageId: p.id, version: p.version, employeeId: me.id!, employeeName: me.name, at: now() });
  });
}
