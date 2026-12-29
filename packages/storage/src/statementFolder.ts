// packages/storage/src/statementFolder.ts
//
// Bank statements picked up from a folder: save one there and Biscuit brings
// it in, the same way as choosing the file by hand. The folder is only ever
// read, and nothing in it is sent anywhere.
//
// A folder can hold other spreadsheets, and one with dates and amounts reads
// like a statement. So the first file of each layout waits for a person to say
// what it is, and so does one that looks like lines already here in another
// form, such as the same month as both CSV and OFX.

import { findHeader, norm, parseCsv } from './accountingImport';
import { BankLine, parseBankFile } from './bankMatch';
import { autoMatch, importBankLines } from './bankMatchStore';
import { db } from './db';
import { currentVatBasis } from './invoiceStore';
import type { DirHandle, FileHandle } from './sync/folderStore';

export const STATEMENT_FOLDER = 'biscuit_statement_folder';
export const STATEMENT_FILES = 'biscuit_statement_files';
const KINDS = /\.(csv|ofx|qfx)$/i;
const TOO_BIG = 5_000_000;
/** A file still being copied in. Left for the next look. */
const SETTLE_MS = 3_000;

export interface Picked { name: string; at: string; added: number; skipped: number; matched: number }
export interface Files {
  /** Files dealt with, by name, with when they were last changed. */
  seen: Record<string, string>;
  /** Layouts someone has said are bank statements. */
  layouts: string[];
  /** The latest few brought in. */
  picked: Picked[];
}
export function readFiles(v: unknown): Files {
  const f = (v && typeof v === 'object' ? v : {}) as Partial<Files>;
  return { seen: f.seen && typeof f.seen === 'object' ? f.seen : {}, layouts: Array.isArray(f.layouts) ? f.layouts.filter((x) => typeof x === 'string') : [], picked: Array.isArray(f.picked) ? f.picked : [] };
}
const files = async () => readFiles((await db.settings.get(STATEMENT_FILES))?.value);
async function change(f: (x: Files) => Files): Promise<void> {
  await db.transaction('rw', db.settings, async () => { await db.settings.put({ key: STATEMENT_FILES, value: f(await files()), updatedAt: new Date().toISOString() }); });
}

/** What kind of file it is: the column names, in order. A bank keeps the same ones from month to month. */
export function layoutOf(name: string, text: string): string {
  if (/<OFX>|<STMTTRN>/i.test(text) || /\.(ofx|qfx)$/i.test(name)) return 'ofx';
  const rows = parseCsv(text);
  const head = rows[findHeader(rows)] ?? [];
  // No headings: the first row is a payment already.
  return head.some((c) => /\d/.test(c)) ? `none:${head.length}` : `csv:${head.map(norm).join(',')}`;
}

export interface Waiting {
  name: string;
  stamp: string;
  layout: string;
  lines: BankLine[];
  /** A layout nobody has confirmed, or lines that look like ones already here. */
  why: 'layout' | 'again';
}
export interface Look { picked: Picked[]; waiting: Waiting[]; /** Files with no payments Biscuit CRM could read. */ unread: string[] }

/** Whether most of what's new in a file matches a line already here by day and amount, but not by the bank's wording. */
async function looksAgain(lines: BankLine[]): Promise<boolean> {
  const here = await db.bankLines.toArray(), known = new Set(here.map((l) => l.fingerprint));
  const fresh = lines.filter((l) => !known.has(l.fingerprint));
  if (!fresh.length) return false;
  const mine = new Set(lines.map((l) => l.fingerprint)), key = (l: { date: string; type: string; amount: number }) => `${l.date}|${l.type}|${Math.round(l.amount * 100)}`;
  const others = new Map<string, number>();
  for (const l of here) if (!mine.has(l.fingerprint ?? '')) others.set(key(l), (others.get(key(l)) ?? 0) + 1);
  let same = 0;
  for (const l of fresh) { const n = others.get(key(l)) ?? 0; if (n) { same++; others.set(key(l), n - 1); } }
  return same * 2 > fresh.length;
}

async function bringIn(name: string, stamp: string, lines: BankLine[]): Promise<Picked> {
  const { added, skipped } = await importBankLines(lines);
  const { matched } = added ? await autoMatch(await currentVatBasis()) : { matched: 0 };
  const p: Picked = { name, at: new Date().toISOString(), added, skipped, matched };
  await change((f) => ({ ...f, seen: { ...f.seen, [name]: stamp }, picked: [p, ...f.picked].slice(0, 10) }));
  return p;
}

/** Files with nothing in them for Biscuit, so they aren't read again every minute. */
const empty = new Map<string, string>();

/** Looks in the folder, brings in what it's sure about, and says what it isn't. */
export async function lookInFolder(dir: DirHandle, now = Date.now()): Promise<Look> {
  const out: Look = { picked: [], waiting: [], unread: [] };
  const found: { name: string; file: Awaited<ReturnType<FileHandle['getFile']>> }[] = [];
  const present = new Set<string>();
  for await (const e of dir.values()) {
    if (e.kind !== 'file' || !KINDS.test(e.name) || e.name.startsWith('.')) continue;
    present.add(e.name);
    try { found.push({ name: e.name, file: await e.getFile() }); } catch { /* moved or locked since: next time */ }
  }
  const { seen, layouts } = await files();
  // Oldest first, so an invoice is matched to the payment that came first.
  for (const { name, file } of found.sort((a, b) => a.file.lastModified - b.file.lastModified)) {
    const stamp = `${file.lastModified}|${file.size ?? ''}`;
    if (seen[name] === stamp || now - file.lastModified < SETTLE_MS) continue;
    if (empty.get(name) === stamp) { out.unread.push(name); continue; }
    let lines: BankLine[] = [], layout = '';
    try { if ((file.size ?? 0) <= TOO_BIG) { const text = await file.text(); lines = parseBankFile(name, text); layout = layoutOf(name, text); } } catch { /* not something Biscuit CRM can read */ }
    if (!lines.length) { empty.set(name, stamp); out.unread.push(name); continue; }
    if (await looksAgain(lines)) out.waiting.push({ name, stamp, layout, lines, why: 'again' });
    else if (layout !== 'ofx' && !layouts.includes(layout)) out.waiting.push({ name, stamp, layout, lines, why: 'layout' });
    else out.picked.push(await bringIn(name, stamp, lines));
  }
  // Forget files that have gone, so the list doesn't grow for ever.
  if (Object.keys(seen).some((n) => !present.has(n))) await change((f) => ({ ...f, seen: Object.fromEntries(Object.entries(f.seen).filter(([n]) => present.has(n))) }));
  return out;
}

/** Someone said it's a statement: bring it in, and trust that layout from now on. */
export async function acceptStatement(w: Waiting): Promise<Picked> {
  await change((f) => ({ ...f, layouts: [...new Set([...f.layouts, w.layout])] }));
  return bringIn(w.name, w.stamp, w.lines);
}
/** Someone said it isn't, or it's lines they already have. It isn't offered again unless the file changes. */
export const skipStatement = (w: Pick<Waiting, 'name' | 'stamp'>) => change((f) => ({ ...f, seen: { ...f.seen, [w.name]: w.stamp } }));

// ---- the folder ----

export const statementFolder = async (): Promise<DirHandle | null> => { try { return ((await db.settings.get(STATEMENT_FOLDER))?.value as DirHandle) ?? null; } catch { return null; } };
/** Reading only. Asking needs a click. */
export async function mayRead(dir: DirHandle, ask: boolean): Promise<boolean> {
  if (!dir.queryPermission || (await dir.queryPermission({ mode: 'read' })) === 'granted') return true;
  return ask && !!dir.requestPermission && (await dir.requestPermission({ mode: 'read' })) === 'granted';
}
/** Must be called from a click. */
export async function chooseStatementFolder(): Promise<DirHandle> {
  const dir: DirHandle = await (window as any).showDirectoryPicker({ id: 'biscuit-statements', mode: 'read' });
  await db.transaction('rw', db.settings, async () => {
    const old = await files();
    await db.settings.put({ key: STATEMENT_FOLDER, value: dir, updatedAt: new Date().toISOString() } as any);
    // Names in the last folder mean nothing in this one.
    await db.settings.put({ key: STATEMENT_FILES, value: { ...old, seen: {} }, updatedAt: new Date().toISOString() });
  });
  return dir;
}
export const forgetStatementFolder = () => db.settings.delete(STATEMENT_FOLDER);
