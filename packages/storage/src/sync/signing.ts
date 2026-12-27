// packages/storage/src/sync/signing.ts
//
// Proof of who wrote a change file, for storage that can't say (a folder, a
// network drive, a WebDAV server). Each device has its own ECDSA P-256 key:
// the private half is created non-extractable in the browser, so it can't be
// copied out, and the public half is published once per space. Every change
// file is signed; a file anyone else forged or edited fails the check.

import { db } from '../db';

export interface DeviceKey {
  jwk: JsonWebKey;
  /** Short, stable name for the key: the first 20 characters of its SHA-256. */
  fp: string;
  sign(data: Uint8Array): Promise<Uint8Array>;
}

/** Supplies this device's key. Injectable for tests. */
export type Signer = () => Promise<DeviceKey>;

const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIG = { name: 'ECDSA', hash: 'SHA-256' } as const;
const te = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export const b64u = (b: Uint8Array) => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export async function fingerprint(jwk: JsonWebKey): Promise<string> {
  const digest = new Uint8Array(await subtle().digest('SHA-256', te.encode(`${jwk.crv}.${jwk.x}.${jwk.y}`)));
  return b64u(digest).slice(0, 20);
}

/** A fresh key, kept only in memory. Used by tests and as a fallback. */
export async function memorySigner(): Promise<Signer> {
  const pair = (await subtle().generateKey(ALG, false, ['sign', 'verify'])) as CryptoKeyPair;
  const raw = await subtle().exportKey('jwk', pair.publicKey);
  const jwk: JsonWebKey = { kty: raw.kty, crv: raw.crv, x: raw.x, y: raw.y };
  const key: DeviceKey = { jwk, fp: await fingerprint(jwk), sign: async (d) => new Uint8Array(await subtle().sign(SIG, pair.privateKey, d as BufferSource)) };
  return async () => key;
}

const KEY_SETTING = 'biscuit_device_signing_key';
let cached: Promise<DeviceKey> | null = null;

/** This browser's key, created once and kept in IndexedDB (the private half can't be exported). */
export const deviceSigner: Signer = () => {
  cached ??= (async () => {
    try {
      const saved = (await db.settings.get(KEY_SETTING))?.value as { privateKey: CryptoKey; jwk: JsonWebKey } | undefined;
      // A backup made before 27 December 2026 could put a dead copy here, so check it's a real key.
      if (saved?.privateKey instanceof CryptoKey && saved.jwk) {
        return { jwk: saved.jwk, fp: await fingerprint(saved.jwk), sign: async (d: Uint8Array) => new Uint8Array(await subtle().sign(SIG, saved.privateKey, d as BufferSource)) };
      }
      const pair = (await subtle().generateKey(ALG, false, ['sign', 'verify'])) as CryptoKeyPair;
      const raw = await subtle().exportKey('jwk', pair.publicKey);
      const jwk: JsonWebKey = { kty: raw.kty, crv: raw.crv, x: raw.x, y: raw.y };
      await db.settings.put({ key: KEY_SETTING, value: { privateKey: pair.privateKey, jwk }, updatedAt: new Date().toISOString() } as any);
      return { jwk, fp: await fingerprint(jwk), sign: async (d: Uint8Array) => new Uint8Array(await subtle().sign(SIG, pair.privateKey, d as BufferSource)) };
    } catch (err) {
      // Somewhere keys can't be stored: sign with a key for this session only.
      console.warn('Device key could not be saved; using one for this session.', err);
      return (await memorySigner())();
    }
  })();
  return cached;
};

/** Reads the key from storage again next time. For tests. */
export const forgetDeviceKey = () => { cached = null; };

export async function verify(jwk: JsonWebKey, data: string, sig: string): Promise<boolean> {
  try {
    const key = await subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, ALG, false, ['verify']);
    return await subtle().verify(SIG, key, unb64u(sig) as BufferSource, te.encode(data) as BufferSource);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- file formats

/** A device's public key, published once per space. Self-signed so a damaged file is noticed. */
export interface KeyFile {
  format: 'biscuit-device-key';
  v: 1;
  deviceId: string;
  jwk: JsonWebKey;
  fp: string;
  /** Who uses the device, as they typed it, shown to colleagues. */
  actor?: string;
  createdAt: string;
  sig: string;
}

const keyBody = (k: Omit<KeyFile, 'sig'>) => JSON.stringify([k.format, k.v, k.deviceId, k.jwk.crv, k.jwk.x, k.jwk.y, k.fp, k.actor ?? '', k.createdAt]);

export async function makeKeyFile(deviceId: string, signer: Signer, actor?: string): Promise<KeyFile> {
  const key = await signer();
  const k: Omit<KeyFile, 'sig'> = { format: 'biscuit-device-key', v: 1, deviceId, jwk: key.jwk, fp: key.fp, actor: actor?.slice(0, 80), createdAt: new Date().toISOString() };
  return { ...k, sig: b64u(await key.sign(te.encode(keyBody(k)))) };
}

export async function readKeyFile(text: string, deviceId: string): Promise<KeyFile | null> {
  try {
    const k = JSON.parse(text) as KeyFile;
    if (k?.format !== 'biscuit-device-key' || k.deviceId !== deviceId || !k.jwk?.x || !k.jwk?.y) return null;
    if (k.fp !== (await fingerprint(k.jwk))) return null;
    return (await verify(k.jwk, keyBody(k), k.sig)) ? k : null;
  } catch {
    return null;
  }
}

/** A change file: the batch as text, and its signature. */
export interface SignedFile {
  format: 'biscuit-signed-batch';
  v: 1;
  fp: string;
  payload: string;
  sig: string;
}

export async function signPayload(payload: string, signer: Signer): Promise<string> {
  const key = await signer();
  const f: SignedFile = { format: 'biscuit-signed-batch', v: 1, fp: key.fp, payload, sig: b64u(await key.sign(te.encode(payload))) };
  return JSON.stringify(f);
}

/** The payload, if the file was signed by this key; otherwise null. */
export async function openSigned(text: string, key: Pick<KeyFile, 'jwk' | 'fp'>): Promise<string | null> {
  try {
    const f = JSON.parse(text) as SignedFile;
    if (f?.format !== 'biscuit-signed-batch' || f.fp !== key.fp || typeof f.payload !== 'string') return null;
    return (await verify(key.jwk, f.payload, f.sig)) ? f.payload : null;
  } catch {
    return null;
  }
}
