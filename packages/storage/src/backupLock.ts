// packages/storage/src/backupLock.ts
//
// Encryption for backups. A random key encrypts every backup. That key is kept
// inside each file, locked twice: with the person's passphrase and with a
// recovery key they keep somewhere safe. Either one opens the file, in any
// browser, with nothing else needed. Lose both and nobody can.
//
// This browser keeps a copy of the key that can only encrypt and can't be
// exported, so automatic backups need no typing, and someone who gets at the
// browser's storage can't use it to open older backups.
//
// AES-256-GCM also notices any change to a file, which the checksum beside a
// backup can't: someone who can replace a backup can replace its checksum.

import { db } from './db';

export class BackupError extends Error {
  constructor(
    public readonly kind: 'verification_failed' | 'invalid_backup' | 'drive_error' | 'not_found' | 'locked',
    message: string
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

export const LOCK_SETTING = 'biscuit_backup_lock';
export const BACKUP_LOCK_EVENT = 'biscuit:backup-lock';
const FORMAT = 'biscuit-backup-encrypted';
const VERSION = 1;
/** OWASP's figure for PBKDF2 with SHA-256. */
export const ROUNDS = 600_000;
/** Base64 adds a third, and files are capped at 200 MB. */
const MAX_PLAIN_BYTES = 145 * 1024 * 1024;

interface Wrap { salt: string; iv: string; key: string }
interface Header { keyId: string; iv: string; passphrase: Wrap & { rounds: number }; recovery: Wrap }
type Locks = Pick<Header, 'keyId' | 'passphrase' | 'recovery'>;

export interface BackupLock extends Locks {
  key: CryptoKey;
  since: string;
  /** Whether customers are still copied to a readable Google Sheet. */
  keepSheet: boolean;
}

const subtle = () => globalThis.crypto.subtle;
const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const utf8 = (s: string) => new TextEncoder().encode(s);

function toB64(bytes: Uint8Array): string {
  const out: string[] = [];
  // A multiple of three, so the pieces join up without padding in the middle.
  for (let i = 0; i < bytes.length; i += 24_576) out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24_576))));
  return out.join('');
}
function fromB64(s: unknown, length?: number): Uint8Array {
  try {
    const raw = atob(typeof s === 'string' ? s : '!');
    if (length !== undefined && raw.length !== length) throw new Error('length');
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch { throw new BackupError('invalid_backup', 'This encrypted backup is damaged.'); }
}

const gcm = (iv: Uint8Array, about: string) => ({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: utf8(about) as BufferSource });

// ---- passphrases and recovery keys ----

/** Spaces at the ends are nearly always a slip, and the same letters can be typed more than one way. */
export const tidyPassphrase = (s: string) => String(s || '').normalize('NFKC').trim();

export function passphraseProblem(typed: string): string | null {
  const p = tidyPassphrase(typed);
  const plain = p.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (p.length < 15) return 'Use at least 15 characters. Four or five words that don’t go together are easiest to remember.';
  if (new Set(plain).size < 7 || /^\d+$/.test(plain) || /^(.{1,10}?)\1+$/.test(plain)) return 'That’s too easy to guess. Try four or five words that don’t go together.';
  if (['abcdefghijklmnopqrstuvwxyz0123456789', 'qwertyuiopasdfghjklzxcvbnm', '1234567890qwertyuiop', 'correcthorsebatterystaple', 'passwordpassword123', 'biscuitcrmbackuppassphrase'].some((s) => s.includes(plain) || plain.includes(s))) return 'That one’s well known. Try four or five words that don’t go together.';
  return null;
}

// No I, L, O or U, so it can be read out and copied by hand.
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RECOVERY_BYTES = 20;

async function checkLetters(body: string): Promise<string> {
  const d = new Uint8Array(await subtle().digest('SHA-256', utf8(`biscuit-recovery/${body}`)));
  return [0, 1, 2, 3].map((i) => LETTERS[d[i] & 31]).join('');
}
async function writeRecovery(bytes: Uint8Array): Promise<string> {
  let bits = 0, held = 0, body = '';
  for (const b of bytes) { held = (held << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; body += LETTERS[(held >> bits) & 31]; } held &= (1 << bits) - 1; }
  return (body + (await checkLetters(body))).match(/.{4}/g)!.join('-');
}
/** The recovery key's bytes, or null if this isn't one. `typo` when it looks like one with a mistake in it. */
async function readRecovery(typed: string): Promise<Uint8Array | null | 'typo'> {
  const s = String(typed || '').toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (!/^[0-9A-HJKMNP-TV-Z]{36}$/.test(s)) return null;
  const body = s.slice(0, 32);
  if ((await checkLetters(body)) !== s.slice(32)) return 'typo';
  const out: number[] = [];
  let bits = 0, held = 0;
  for (const c of body) { held = (held << 5) | LETTERS.indexOf(c); bits += 5; if (bits >= 8) { bits -= 8; out.push((held >> bits) & 255); held &= (1 << bits) - 1; } }
  return Uint8Array.from(out);
}

async function passphraseKey(passphrase: string, salt: Uint8Array, rounds: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', utf8(tidyPassphrase(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Already 160 random bits, so it needs no slowing down. */
async function recoveryKey(bytes: Uint8Array, salt: Uint8Array): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', bytes as BufferSource, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: utf8('biscuit-backup-recovery') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const about = (keyId: string, which: string) => `biscuit-backup-key/${VERSION}/${keyId}/${which}`;
async function wrap(raw: Uint8Array, by: CryptoKey, salt: Uint8Array, label: string): Promise<Wrap> {
  const iv = random(12);
  return { salt: toB64(salt), iv: toB64(iv), key: toB64(new Uint8Array(await subtle().encrypt(gcm(iv, label), by, raw as BufferSource))) };
}

/** Finds the key inside a set of locks. Says no the same way whichever was typed. */
async function unwrap(l: Locks, secret: string): Promise<Uint8Array> {
  const recovery = await readRecovery(secret);
  if (recovery === 'typo') throw new BackupError('locked', 'That recovery key has a mistake in it. Check it against your copy.');
  const [w, label] = recovery ? [l.recovery, 'recovery'] : [l.passphrase, 'passphrase'];
  const by = recovery ? await recoveryKey(recovery, fromB64(w.salt)) : await passphraseKey(secret, fromB64(w.salt), l.passphrase.rounds);
  try { return new Uint8Array(await subtle().decrypt(gcm(fromB64(w.iv, 12), about(l.keyId, label)), by, fromB64(w.key, 48) as BufferSource)); }
  catch (err) {
    if (err instanceof BackupError) throw err;
    throw new BackupError('locked', `That passphrase or recovery key doesn’t open this backup. It needs the one for key ${l.keyId}.`);
  }
}

const encryptOnly = (raw: Uint8Array) => subtle().importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt']);

// ---- files ----

export async function sealBackup(plain: string, lock: BackupLock): Promise<string> {
  const bytes = utf8(plain);
  if (bytes.length > MAX_PLAIN_BYTES) throw new BackupError('invalid_backup', 'There’s too much here for one encrypted backup (over 145 MB).');
  const iv = random(12);
  const header: Header = { keyId: lock.keyId, iv: toB64(iv), passphrase: lock.passphrase, recovery: lock.recovery };
  // Kept as text, because exactly these characters are what the encryption vouches for.
  const head = JSON.stringify(header);
  const data = new Uint8Array(await subtle().encrypt(gcm(iv, `${FORMAT}/${VERSION}/${head}`), lock.key, bytes as BufferSource));
  return JSON.stringify({ format: FORMAT, formatVersion: VERSION, header: head, data: toB64(data) });
}

export const isSealed = (text: string) => new RegExp(`^\\s*\\{\\s*"format"\\s*:\\s*"${FORMAT}"`).test(text.slice(0, 200));

const isWrap = (w: any): w is Wrap => !!w && ['salt', 'iv', 'key'].every((k) => typeof w[k] === 'string' && w[k].length < 200);

function readSealed(text: string): { header: Header; head: string; data: string } {
  const bad = () => new BackupError('invalid_backup', 'This encrypted backup is damaged.');
  let file: any, header: any;
  try { file = JSON.parse(text); header = JSON.parse(file.header); } catch { throw bad(); }
  if (typeof file.formatVersion !== 'number' || file.formatVersion > VERSION) throw new BackupError('invalid_backup', 'This backup was made by a newer version of Biscuit CRM.');
  const rounds = header?.passphrase?.rounds;
  if (typeof header?.keyId !== 'string' || !/^[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(header.keyId) || !isWrap(header.passphrase) || !isWrap(header.recovery) || typeof header.iv !== 'string' || typeof file.data !== 'string') throw bad();
  // The file is untrusted until it opens, so it can't ask for hours of work.
  if (!Number.isInteger(rounds) || rounds < 100_000 || rounds > 5_000_000) throw bad();
  return { header, head: file.header, data: file.data };
}

export interface Opened {
  plain: string;
  /** Carries on encrypting in this browser with the same passphrase and recovery key, unless it has its own already. */
  adopt(): Promise<void>;
}

export async function openSealed(text: string, secret: string): Promise<Opened> {
  const { header, head, data } = readSealed(text);
  const raw = await unwrap(header, secret);
  const key = await subtle().importKey('raw', raw as BufferSource, 'AES-GCM', false, ['decrypt']);
  const keep = await encryptOnly(raw);
  raw.fill(0);
  let bytes: ArrayBuffer;
  try { bytes = await subtle().decrypt(gcm(fromB64(header.iv, 12), `${FORMAT}/${VERSION}/${head}`), key, fromB64(data) as BufferSource); }
  catch (err) {
    if (err instanceof BackupError) throw err;
    throw new BackupError('verification_failed', 'This backup has been changed since it was made, so it will not be restored.');
  }
  return {
    plain: new TextDecoder().decode(bytes),
    adopt: async () => {
      if (await savedBackupLock().catch(() => null)) return;
      await store({ keyId: header.keyId, passphrase: header.passphrase, recovery: header.recovery, key: keep, since: new Date().toISOString(), keepSheet: false });
    },
  };
}

// ---- this browser's setting ----

async function store(lock: BackupLock): Promise<void> {
  await db.settings.put({ key: LOCK_SETTING, value: lock, updatedAt: new Date().toISOString() } as any);
  globalThis.dispatchEvent?.(new Event(BACKUP_LOCK_EVENT));
}

/** Null when backups aren't encrypted. Throws if they should be and the key is no good, so nothing readable is written instead. */
export async function savedBackupLock(): Promise<BackupLock | null> {
  const row = await db.settings.get(LOCK_SETTING);
  if (!row) return null;
  const l = row.value as BackupLock | undefined;
  if (!(l?.key instanceof CryptoKey) || !l.key.usages.includes('encrypt') || !isWrap(l.passphrase) || !isWrap(l.recovery) || !l.keyId) {
    throw new BackupError('locked', 'Backups are meant to be encrypted, but this browser’s copy of the key is damaged, so nothing was backed up. Set encryption up again in Backups.');
  }
  return l;
}

/** False once backups are encrypted, unless the person chose to keep the readable spreadsheet too. */
export async function readableSheetAllowed(): Promise<boolean> {
  const lock = await savedBackupLock();
  return !lock || lock.keepSheet;
}

export interface NewLock { lock: BackupLock; recovery: string }

/** Makes a key, but doesn't switch it on: see turnOnLock. */
export async function newLock(passphrase: string): Promise<NewLock> {
  const problem = passphraseProblem(passphrase);
  if (problem) throw new BackupError('locked', problem);
  const raw = random(32), recoveryBytes = random(RECOVERY_BYTES), id = random(8);
  const letters = Array.from(id, (b) => LETTERS[b & 31]).join('');
  const keyId = `${letters.slice(0, 4)}-${letters.slice(4)}`;
  const saltP = random(16), saltR = random(16);
  const lock: BackupLock = {
    keyId,
    passphrase: { ...(await wrap(raw, await passphraseKey(passphrase, saltP, ROUNDS), saltP, about(keyId, 'passphrase'))), rounds: ROUNDS },
    recovery: await wrap(raw, await recoveryKey(recoveryBytes, saltR), saltR, about(keyId, 'recovery')),
    key: await encryptOnly(raw),
    since: new Date().toISOString(),
    keepSheet: false,
  };
  raw.fill(0);
  return { lock, recovery: await writeRecovery(recoveryBytes) };
}

/**
 * Switches encryption on, but only after opening a real backup of what's here
 * with each of the two things the person typed back. Better to find out now
 * that one was written down wrong than on the day it's needed.
 */
export async function turnOnLock(made: NewLock, typed: { passphrase: string; recovery: string }, plain: string, keepSheet = false): Promise<void> {
  if (!((await readRecovery(typed.recovery)) instanceof Uint8Array)) throw new BackupError('locked', 'That isn’t the recovery key. Check it against the copy you saved.');
  const sealed = await sealBackup(plain, made.lock);
  for (const [secret, what] of [[typed.passphrase, 'passphrase'], [typed.recovery, 'recovery key']] as const) {
    const opened = await openSealed(sealed, secret).catch(() => null);
    if (opened?.plain !== plain) throw new BackupError('locked', `That ${what} didn’t open the test backup, so nothing has changed. Check it and try again.`);
  }
  await store({ ...made.lock, keepSheet });
}

/** Whether a passphrase or recovery key opens the backups being made now. */
export async function checkSecret(secret: string): Promise<boolean> {
  const lock = await savedBackupLock();
  if (!lock) return false;
  try { (await unwrap(lock, secret)).fill(0); return true; } catch { return false; }
}

/** Needs the passphrase or recovery key, so someone passing an open laptop can't quietly make the next backup readable. */
export async function turnOffLock(secret: string): Promise<void> {
  if (!(await checkSecret(secret))) throw new BackupError('locked', 'That passphrase or recovery key isn’t right, so backups are still encrypted.');
  await db.settings.delete(LOCK_SETTING);
  globalThis.dispatchEvent?.(new Event(BACKUP_LOCK_EVENT));
}
