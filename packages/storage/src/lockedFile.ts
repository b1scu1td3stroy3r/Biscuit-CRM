// packages/storage/src/lockedFile.ts
//
// A file only someone with its code can open, for handing private records to
// one person: an accountant's books, or someone's appraisals. The kind of file
// is sealed in with it, so one can't be passed off as another.

// No I, L, O or U, so it can be read out over the phone.
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 100 random bits: too many to guess, so it needs no slowing down. */
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => LETTERS[b & 31]).join('').match(/.{4}/g)!.join('-');
export function tidyCode(typed: string): string | null {
  const s = String(typed || '').toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return s.length === 20 && [...s].every((c) => LETTERS.includes(c)) ? s : null;
}

export interface FileKind { format: string; version: number; kind: string }

const utf8 = (s: string) => new TextEncoder().encode(s) as BufferSource;
const toB64 = (bytes: Uint8Array) => { const out: string[] = []; for (let i = 0; i < bytes.length; i += 24_576) out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24_576)))); return out.join(''); };
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;
const label = (k: FileKind) => `${k.format}/${k.version}/${k.kind}`;

async function keyFor(code: string, salt: Uint8Array<ArrayBuffer>, k: FileKind): Promise<CryptoKey> {
  const tidy = tidyCode(code);
  if (!tidy) throw new Error('A code has 20 letters and numbers, such as ABCD-1234-… Check it was copied in full.');
  const base = await crypto.subtle.importKey('raw', utf8(tidy), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(label(k)) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealFile(k: FileKind, data: unknown, code: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(label(k)) }, await keyFor(code, salt, k), utf8(JSON.stringify(data)));
  return JSON.stringify({ format: k.format, version: k.version, kind: k.kind, salt: toB64(salt), iv: toB64(iv), data: toB64(new Uint8Array(sealed)) });
}

/** What's inside. It's come from someone else, so check every field before using it. */
export async function openFile(k: FileKind, text: string, code: string, say: { notOurs: string; wrongKind: string }): Promise<any> {
  let f: any;
  try { f = JSON.parse(text); } catch { f = null; }
  if (f?.format !== k.format || typeof f.data !== 'string') throw new Error(say.notOurs);
  if (f.version !== k.version) throw new Error('That file was made by a newer version of Biscuit CRM. Reload this page and try again.');
  if (f.kind !== k.kind) throw new Error(say.wrongKind);
  let salt, iv, data;
  try { salt = fromB64(f.salt); iv = fromB64(f.iv); data = fromB64(f.data); } catch { throw new Error('That file is damaged. Ask for it again.'); }
  const key = await keyFor(code, salt, k);
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8(label(k)) }, key, data))); }
  catch { throw new Error('That code doesn’t open this file. Check the code, and that the file is the newest one.'); }
}
