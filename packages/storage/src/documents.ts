// packages/storage/src/documents.ts
//
// The business's documents in one list: small files kept in Biscuit, and links
// to ones that live in the business's own Drive, OneDrive or SharePoint. What a
// document is, and what's safe to keep or open. Saving is in documentStore.ts.
//
// Files can come from a colleague's computer, so what one is goes by what's in
// it, never by its name, and only kinds that can't run anything are kept.

import { newRecordId } from './contract/ids';
import { validDate } from './leave';

/** 2 million characters, as for receipts: every file goes to everyone on the team, and into every backup. */
export const MAX_DATA = 2_000_000, MAX_BYTES = 1_500_000, KEEP = 5;

export const KINDS = {
  pdf: { ext: 'pdf', mime: 'application/pdf', label: 'PDF' },
  jpg: { ext: 'jpg', mime: 'image/jpeg', label: 'Picture' },
  png: { ext: 'png', mime: 'image/png', label: 'Picture' },
  webp: { ext: 'webp', mime: 'image/webp', label: 'Picture' },
  docx: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word' },
  xlsx: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel' },
  pptx: { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'PowerPoint' },
  odt: { ext: 'odt', mime: 'application/vnd.oasis.opendocument.text', label: 'OpenDocument text' },
  ods: { ext: 'ods', mime: 'application/vnd.oasis.opendocument.spreadsheet', label: 'OpenDocument sheet' },
  csv: { ext: 'csv', mime: 'text/csv', label: 'CSV' },
  txt: { ext: 'txt', mime: 'text/plain', label: 'Text' },
} as const;
export type Kind = keyof typeof KINDS;
export const ACCEPT = [...Object.keys(KINDS), 'jpeg'].map((e) => `.${e}`).join(',');

export interface FileInfo { id: string; name: string; kind: Kind; size: number; at: string; by: string }
export interface Doc {
  id: string;
  title: string;
  folder?: string;
  contactId?: number;
  vendorId?: string;
  /** Who it's about, as they were called when it was saved. */
  aboutName?: string;
  link?: string;
  /** Newest first. Older ones are kept up to KEEP. */
  files: FileInfo[];
  /** When someone needs to look at it again: insurance running out, a certificate to renew. */
  reviewOn?: string;
  notes?: string;
  onlyHere?: boolean;
  by: string;
  createdAt: string;
  updatedAt: string;
}
export type DocInput = Pick<Doc, 'title' | 'folder' | 'contactId' | 'vendorId' | 'aboutName' | 'link' | 'reviewOn' | 'notes' | 'onlyHere'>;
/** What's in a file: base64, without the usual "data:" in front. */
export interface DocFile { id: string; docId: string; data: string; onlyHere?: boolean; createdAt: string }

// ---- files ----

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const bytesOf = (b64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;
export const toBase64 = (b: Uint8Array) => { const out: string[] = []; for (let i = 0; i < b.length; i += 24_576) out.push(btoa(String.fromCharCode(...b.subarray(i, i + 24_576)))); return out.join(''); };
const has = (b: Uint8Array, s: string) => { const w = new TextEncoder().encode(s); outer: for (let i = 0; i <= b.length - w.length; i++) { for (let j = 0; j < w.length; j++) if (b[i + j] !== w[j]) continue outer; return true; } return false; };
const starts = (b: Uint8Array, ...n: number[]) => n.every((x, i) => b[i] === x);

/** What a file really is. Null for anything Biscuit won't keep, such as programs, web pages, SVG pictures and documents with macros. */
export function kindOf(b: Uint8Array, name: string): Kind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
  if (starts(b, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'pdf';
  if (starts(b, 0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (starts(b, 0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  if (starts(b, 0x50, 0x4b, 0x03, 0x04)) {
    if (has(b, 'vbaProject.bin')) return null;
    if (ext === 'docx' && has(b, 'word/')) return 'docx';
    if (ext === 'xlsx' && has(b, 'xl/')) return 'xlsx';
    if (ext === 'pptx' && has(b, 'ppt/')) return 'pptx';
    if (ext === 'odt' && has(b, KINDS.odt.mime)) return 'odt';
    if (ext === 'ods' && has(b, KINDS.ods.mime)) return 'ods';
    return null;
  }
  if ((ext === 'txt' || ext === 'csv') && !b.includes(0)) { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return ext; } catch { return null; } }
  return null;
}
export const fileName = (s: string) => s.normalize('NFC').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[^\p{L}\p{M}\d _.()-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(0, 100) || 'Document';

export function readFile(b: Uint8Array, name: string, by: string, now = new Date().toISOString()): { info: FileInfo; data: string } {
  if (!b.length) throw new Error('That file is empty.');
  if (b.length > MAX_BYTES) throw new Error('That file is over 1.5 MB. Keep it in your own Drive, OneDrive or folder, and add a link to it instead.');
  const kind = kindOf(b, name);
  if (!kind) throw new Error('Biscuit CRM keeps PDFs, pictures, Word, Excel, PowerPoint, OpenDocument, CSV and plain text, without macros. For anything else, add a link.');
  return { info: { id: newRecordId(), name: fileName(name), kind, size: b.length, at: now, by }, data: toBase64(b) };
}

/** A file ready to open, if it's still what it says it is. */
export function openable(f: Pick<DocFile, 'data'> | undefined, info: Pick<FileInfo, 'name' | 'kind'>): { bytes: Uint8Array<ArrayBuffer>; name: string; mime: string; picture: boolean } | null {
  if (!f || typeof f.data !== 'string' || f.data.length > MAX_DATA || f.data.length % 4 || !B64.test(f.data)) return null;
  const bytes = bytesOf(f.data), k = KINDS[info.kind];
  return kindOf(bytes, `x.${k.ext}`) === info.kind ? { bytes, name: `${fileName(`${info.name}.${k.ext}`)}.${k.ext}`, mime: k.mime, picture: k.mime.startsWith('image/') } : null;
}

// ---- links ----

/** An https address, with no name or password hidden in it. */
export function cleanLink(s: unknown): string | null {
  if (typeof s !== 'string' || !s.trim() || s.length > 2000) return null;
  try { const u = new URL(s.trim()); return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') ? u.href : null; } catch { return null; }
}
const PLACES: [RegExp, string][] = [[/(^|\.)(drive|docs)\.google\.com$/, 'Google Drive'], [/(^|\.)sharepoint\.com$/, 'SharePoint'], [/(^|\.)(onedrive\.live\.com|1drv\.ms)$/, 'OneDrive'], [/(^|\.)dropbox\.com$/, 'Dropbox']];
/** Where a link goes, so nobody has to guess before pressing it. */
export const placeOf = (link: string) => { const h = new URL(link).hostname; return PLACES.find(([r]) => r.test(h))?.[1] ?? h; };

// ---- documents ----

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '') || undefined;
const date = (v: unknown) => (typeof v === 'string' && validDate(v) ? v : undefined);
export function cleanInput(i: DocInput): DocInput {
  return { title: text(i.title, 200) ?? '', folder: text(i.folder, 80), contactId: Number.isInteger(i.contactId) ? i.contactId : undefined, vendorId: text(i.vendorId, 80), aboutName: text(i.aboutName, 200), link: i.link?.trim() ? cleanLink(i.link) ?? undefined : undefined, reviewOn: date(i.reviewOn), notes: text(i.notes, 2000), onlyHere: i.onlyHere === true || undefined };
}
export function docProblem(i: DocInput, files: number): string | null {
  if (!i.title?.trim()) return 'Give it a name.';
  if (i.link?.trim() && !cleanLink(i.link)) return 'A link needs to be a full web address, starting with https://.';
  if (!i.link?.trim() && !files) return 'Add a file, or a link to where it’s kept.';
  if (i.reviewOn && !validDate(i.reviewOn)) return 'Choose a real date.';
  return null;
}
/** A document from a colleague's computer, checked before it's shown. */
export function cleanDoc(x: any): Doc | null {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || typeof x.title !== 'string') return null;
  const files = (Array.isArray(x.files) ? x.files : []).filter((f: any) => f && typeof f.id === 'string' && Object.hasOwn(KINDS, f.kind)).slice(0, KEEP)
    .map((f: any): FileInfo => ({ id: f.id, name: text(f.name, 100) ?? 'Document', kind: f.kind, size: Number.isFinite(f.size) && f.size > 0 ? f.size : 0, at: String(f.at ?? '').slice(0, 30), by: text(f.by, 200) ?? 'Someone' }));
  return { ...x, ...cleanInput(x), title: text(x.title, 200) ?? 'Untitled', files, by: text(x.by, 200) ?? 'Someone', createdAt: String(x.createdAt ?? ''), updatedAt: String(x.updatedAt ?? '') };
}

export const SOON = 30;
const daysTo = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** 'now' once its day has come, 'soon' in the month before. */
export const due = (d: Pick<Doc, 'reviewOn'>, today: string): 'now' | 'soon' | null => (!d.reviewOn ? null : d.reviewOn <= today ? 'now' : daysTo(today, d.reviewOn) <= SOON ? 'soon' : null);

export const NO_FOLDER = 'Not in a folder';
export function findDocs(docs: Doc[], words: string, folder: string | null): Doc[] {
  const want = words.toLowerCase().split(/\s+/).filter(Boolean);
  return docs.filter((d) => {
    if (folder != null && (d.folder ?? NO_FOLDER) !== folder) return false;
    const all = [d.title, d.folder, d.aboutName, d.notes, d.link && placeOf(d.link), ...d.files.map((f) => f.name)].join(' ').toLowerCase();
    return want.every((w) => all.includes(w));
  }).sort((a, b) => a.title.localeCompare(b.title, 'en-GB', { numeric: true }) || a.id.localeCompare(b.id));
}
export const showSize = (n: number) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);
