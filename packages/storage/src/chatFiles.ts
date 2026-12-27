// packages/storage/src/chatFiles.ts
//
// Files, pictures and clips sent with a message. Each is encrypted here with a
// key of its own before it goes to the team's shared space, and the key travels
// in the message. In a private channel the message is sealed, so only the people
// in it can open the file.
//
// Sending is separate from team sync: a big clip on a slow line mustn't hold up
// everybody's invoices. A file waits here until it's gone.

import { db } from './db';
import { cleanFileName, FileKind, FileRef, MAX_FILE } from './messages';
import { b64u, unb64u } from './sync/signing';
import { loadTeamSyncSettings, storeFor } from './sync/teamSync';
import type { SpaceFiles } from './sync/types';
import { isSample, workspaceIsCurrent } from './workspace';

export interface ChatFile {
  id: string;
  /** As it was, so it can be shown without fetching it. */
  bytes?: ArrayBuffer;
  /** 'here': arrived from a colleague. 'drop': its message was deleted. */
  state: 'waiting' | 'sent' | 'here' | 'drop';
  key: string;
  at: string;
  problem?: string;
}

const te = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;
const key = (k: string) => subtle().importKey('raw', unb64u(k) as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function sealFile(id: string, k: string, bytes: ArrayBuffer): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(`file|${id}`) }, await key(k), bytes);
  // In pieces: one string from millions of bytes at once is more than some browsers can take.
  const all = new Uint8Array(ct), parts = [`1.${b64u(iv)}.`];
  for (let i = 0; i < all.length; i += 30_000) parts.push(b64u(all.subarray(i, i + 30_000)));
  return parts.join('');
}
export async function openFile(id: string, k: string, body: string): Promise<ArrayBuffer> {
  const m = /^1\.([\w-]{16})\.([\w-]+)$/.exec(body);
  if (!m) throw new Error('That file is damaged.');
  const s = m[2], out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let at = 0;
  for (let i = 0; i < s.length; i += 40_000) { const b = unb64u(s.slice(i, i + 40_000)); out.set(b, at); at += b.length; }
  try { return await subtle().decrypt({ name: 'AES-GCM', iv: unb64u(m[1]) as BufferSource, additionalData: te.encode(`file|${id}`) }, await key(k), out.subarray(0, at)); }
  catch { throw new Error('That file has been changed since it was sent, so it can’t be opened.'); }
}

/** Keeps a file ready to go, and returns what the message says about it. */
export async function addFile(f: { name: string; type: string; bytes: ArrayBuffer; kind?: FileKind; secs?: number }): Promise<FileRef> {
  if (!f.bytes.byteLength) throw new Error(`${f.name} is empty.`);
  if (f.bytes.byteLength > MAX_FILE) throw new Error(`${f.name} is ${Math.ceil(f.bytes.byteLength / 1048576)} MB. The most is ${MAX_FILE / 1048576} MB, so put it in your own storage and send a link.`);
  const id = crypto.randomUUID(), k = b64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  await db.chatFiles.put({ id, key: k, bytes: f.bytes, state: 'waiting', at: new Date().toISOString() });
  return { id, key: k, name: cleanFileName(f.name), type: f.type || 'application/octet-stream', size: f.bytes.byteLength, kind: f.kind ?? 'file', ...(f.secs ? { secs: Math.round(f.secs) } : {}) };
}
/** One a customer sent from their page. It keeps the ID and key it came with, so two computers collecting it keep one. */
export async function keepFile(id: string, key: string, f: { name: string; type: string; bytes: ArrayBuffer }): Promise<FileRef> {
  if (!(await db.chatFiles.get(id))) await db.chatFiles.put({ id, key, bytes: f.bytes, state: 'waiting', at: new Date().toISOString() });
  return { id, key, name: cleanFileName(f.name), type: /^[\w.+-]{1,60}\/[\w.+-]{1,80}$/.test(f.type) ? f.type : 'application/octet-stream', size: f.bytes.byteLength, kind: 'file' };
}
/** Taken off a message before it was sent. */
export const forgetFile = (id: string) => db.chatFiles.delete(id);
/** Its message has been deleted, so the shared copy goes too. */
export async function dropFiles(files: FileRef[]): Promise<void> {
  for (const f of files) await db.chatFiles.put({ id: f.id, key: '', state: 'drop', at: new Date().toISOString() });
}

export interface Place { store: SpaceFiles; spaceId: string }
function place(): Place | null {
  const s = loadTeamSyncSettings();
  return s?.enabled && !isSample() && workspaceIsCurrent() ? { store: storeFor(s), spaceId: s.spaceId } : null;
}

/** Someone's file, from here if it's here, otherwise from the shared space. */
export async function fetchFile(f: FileRef, at: Place | null = place()): Promise<ArrayBuffer> {
  const had = await db.chatFiles.get(f.id);
  if (had?.bytes) return had.bytes;
  if (!at) throw new Error('Turn team sync on to get this file.');
  const r = await at.store.getFile(at.spaceId, f.id);
  if (!r.ok) throw new Error(r.error.kind === 'not_found' ? 'It hasn’t arrived yet, or it’s been deleted. Try again in a minute.' : r.error.message);
  const bytes = await openFile(f.id, f.key, r.value);
  await db.chatFiles.put({ id: f.id, key: f.key, bytes, state: 'here', at: new Date().toISOString() }).catch(() => {}); // no room to keep it: it's fetched again next time
  return bytes;
}

const KEEP_DAYS = 30;
let busy = false;
/** Sends what's waiting and deletes what's been dropped. Whatever fails is tried again next time. */
export async function sendFiles(at: Place | null = place(), now = Date.now()): Promise<number> {
  if (busy || !at) return 0;
  busy = true;
  let sent = 0;
  try {
    const old = new Date(now - KEEP_DAYS * 86_400_000).toISOString();
    for (const id of await db.chatFiles.toCollection().primaryKeys()) {
      const f = await db.chatFiles.get(id);
      if (!f) continue;
      if (f.state === 'here' && f.at < old) { await db.chatFiles.delete(id); continue; } // still in the shared space
      if (f.state === 'drop') { if ((await at.store.dropFile(at.spaceId, id)).ok) await db.chatFiles.delete(id); continue; }
      if (f.state !== 'waiting' || !f.bytes) continue;
      const r = await at.store.putFile(at.spaceId, id, await sealFile(id, f.key, f.bytes));
      // Its message may have been deleted meanwhile.
      const still = (await db.chatFiles.get(id))?.state === 'waiting';
      if (r.ok) { sent++; if (still) await db.chatFiles.update(id, { state: 'sent', problem: undefined }); }
      else { if (still) await db.chatFiles.update(id, { problem: r.error.message }); break; } // the rest would fail the same way
    }
  } finally { busy = false; }
  return sent;
}

/** Shown in the page. Anything else is only ever downloaded: a web page or SVG could run a script as Biscuit. */
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const isPicture = (f: Pick<FileRef, 'type'>) => PICTURES.has(f.type);
export const canPlay = (f: Pick<FileRef, 'type' | 'kind'>) => f.kind !== 'file' && /^(audio|video)\/(webm|mp4|ogg)$/.test(f.type);
/** The type to open it as. Never the sender's word for it, unless it's one that's safe. */
export const safeType = (f: FileRef) => (isPicture(f) || canPlay(f) ? f.type : 'application/octet-stream');
export const sizeText = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
