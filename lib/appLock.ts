// lib/appLock.ts
// Optional screen lock for a shared or unattended computer: after a set time
// with no activity Biscuit either locks behind a passcode or signs out.
//
// What this is and isn't: it stops someone walking up to an open laptop and
// using Biscuit. It does not encrypt the records kept in this browser, which
// someone with the computer and the know-how could still read. The passcode is
// stored only as a salted PBKDF2 hash on this device.

export interface LockSettings {
  /** Minutes with no activity before locking; 0 means off. */
  idleMinutes: number;
  /** 'lock' asks for the passcode; 'signout' ends the session. */
  action: 'lock' | 'signout';
  /** PBKDF2-SHA256 hash and salt of the passcode, base64. */
  pinHash?: string;
  pinSalt?: string;
}

export const LOCK_KEY = 'biscuit_app_lock';
export const LOCKED_KEY = 'biscuit_app_locked';
export const MAX_ATTEMPTS = 5;
export const IDLE_CHOICES = [0, 5, 15, 30, 60] as const;
const ITERATIONS = 210_000;

export const DEFAULT_LOCK: LockSettings = { idleMinutes: 0, action: 'lock' };

export function loadLock(store: Pick<Storage, 'getItem'> = localStorage): LockSettings {
  try {
    const raw = JSON.parse(store.getItem(LOCK_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_LOCK };
    const idle = IDLE_CHOICES.includes(raw.idleMinutes) ? raw.idleMinutes : 0;
    const action = raw.action === 'signout' ? 'signout' : 'lock';
    const hasPin = typeof raw.pinHash === 'string' && typeof raw.pinSalt === 'string';
    // A lock with no passcode can't be unlocked, so it signs out instead.
    return { idleMinutes: idle, action: action === 'lock' && !hasPin ? 'signout' : action, ...(hasPin ? { pinHash: raw.pinHash, pinSalt: raw.pinSalt } : {}) };
  } catch {
    return { ...DEFAULT_LOCK };
  }
}

export function saveLock(s: LockSettings, store: Pick<Storage, 'setItem'> = localStorage) {
  store.setItem(LOCK_KEY, JSON.stringify(s));
}

/** A passcode is 4 to 12 digits. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4,12}$/.test(pin)) return 'Use 4 to 12 digits.';
  if (/^(\d)\1+$/.test(pin) || '0123456789012'.includes(pin) || '9876543210987'.includes(pin)) return 'That passcode is too easy to guess.';
  return null;
}

const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS }, key, 256);
  return b64(bits);
}

export async function hashPin(pin: string): Promise<{ pinHash: string; pinSalt: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { pinHash: await derive(pin, salt), pinSalt: b64(salt) };
}

export async function verifyPin(pin: string, s: Pick<LockSettings, 'pinHash' | 'pinSalt'>): Promise<boolean> {
  if (!s.pinHash || !s.pinSalt) return false;
  const got = await derive(pin, unb64(s.pinSalt));
  // Compare in constant time.
  if (got.length !== s.pinHash.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ s.pinHash.charCodeAt(i);
  return diff === 0;
}

// Signing in with only a name asks for the passcode if one is set. Five wrong
// ones in a row and it waits five minutes, whether or not the page is reloaded.
export const TRIES_KEY = 'biscuit_passcode_tries';
const WAIT_MS = 5 * 60_000;

/** Milliseconds until another passcode can be tried; 0 means now. */
export function passcodeWait(now = Date.now(), store: Pick<Storage, 'getItem'> = localStorage): number {
  try { return Math.min(WAIT_MS, Math.max(0, (JSON.parse(store.getItem(TRIES_KEY) || 'null')?.until || 0) - now)); } catch { return 0; }
}
/** Counts a wrong passcode, or clears the count after a right one. Returns the tries left before the wait. */
export function notePasscode(right: boolean, now = Date.now(), store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage): number {
  if (right) { store.removeItem(TRIES_KEY); return MAX_ATTEMPTS; }
  let n = 0;
  try { n = Number(JSON.parse(store.getItem(TRIES_KEY) || 'null')?.n) || 0; } catch {}
  n += 1;
  store.setItem(TRIES_KEY, JSON.stringify(n >= MAX_ATTEMPTS ? { n: 0, until: now + WAIT_MS } : { n }));
  return Math.max(0, MAX_ATTEMPTS - n);
}

export const WARN_MS = 60_000;
/** About to lock or sign out: time to say so, and let someone who's slower at typing or reading stop it. */
export function lockSoon(lastActive: number, now: number, s: LockSettings): boolean {
  return s.idleMinutes > 0 && !isIdle(lastActive, now, s) && now - lastActive >= s.idleMinutes * 60_000 - WARN_MS;
}

/** Has the person been idle long enough to lock? */
export function isIdle(lastActive: number, now: number, s: LockSettings): boolean {
  return s.idleMinutes > 0 && now - lastActive >= s.idleMinutes * 60_000;
}
