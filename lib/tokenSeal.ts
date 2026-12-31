// lib/tokenSeal.ts
//
// Encrypts the sign-in tokens Biscuit keeps in HttpOnly cookies (Google and
// Microsoft refresh tokens, HMRC access and refresh tokens, and a business's
// own Stripe key, PayPal app and HMRC application), so a copied
// cookie file or a browser profile backup doesn't hand over the token itself.
// AES-256-GCM: the tag also stops a tampered cookie being accepted.
//
// Key: TOKEN_ENCRYPTION_KEY (32 bytes, base64 or hex) if set; otherwise a key
// derived (HKDF-SHA256) from that provider's client secret, which only the
// server has. Changing the key or the secret signs people out; nothing else.
// Server-only.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

export type TokenProvider = 'google' | 'microsoft' | 'hmrc' | 'stripe' | 'paypal' | 'hmrcapp';
const PREFIX = 'v1.';

function secretFor(provider: TokenProvider): string {
  return provider === 'google' ? process.env.GOOGLE_CLIENT_SECRET || ''
    : provider === 'microsoft' ? process.env.MICROSOFT_CLIENT_SECRET || ''
    : provider === 'hmrc' ? process.env.HMRC_CLIENT_SECRET || ''
    // A business's own Stripe key, PayPal app and HMRC application have no client secret of Biscuit's, so they borrow one.
    // The key derived from it is still theirs alone (HKDF with the provider name).
    : process.env.GOOGLE_CLIENT_SECRET || process.env.MICROSOFT_CLIENT_SECRET || '';
}

function keyFor(provider: TokenProvider): Buffer | null {
  const configured = (process.env.TOKEN_ENCRYPTION_KEY || '').trim();
  let base: Buffer | null = null;
  if (configured) {
    const b = /^[0-9a-f]{64}$/i.test(configured) ? Buffer.from(configured, 'hex') : Buffer.from(configured, 'base64');
    if (b.length === 32) base = b;
  }
  if (!base) {
    const secret = secretFor(provider);
    if (!secret) return null;
    base = Buffer.from(secret, 'utf8');
  }
  return Buffer.from(hkdfSync('sha256', base, Buffer.from('biscuit-token-cookie'), Buffer.from(`v1:${provider}`), 32));
}

const b64u = (b: Buffer) => b.toString('base64url');

/** Encrypts a token for a cookie. With no key available (local dev without secrets) it is stored as is. */
export function sealToken(provider: TokenProvider, token: string): string {
  if (!token) return token;
  const key = keyFor(provider);
  if (!key) return token;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(provider));
  const body = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return `${PREFIX}${b64u(iv)}.${b64u(Buffer.concat([body, c.getAuthTag()]))}`;
}

/**
 * Reads a token from a cookie. Cookies written before encryption (no prefix)
 * are accepted once, so nobody is signed out by the upgrade; the caller then
 * writes them back sealed. Returns null for anything tampered or undecryptable.
 */
export function openToken(provider: TokenProvider, value: string | undefined | null): { token: string; legacy: boolean } | null {
  if (!value) return null;
  if (!value.startsWith(PREFIX)) return { token: value, legacy: true };
  const key = keyFor(provider);
  if (!key) return null;
  try {
    const [ivPart, rest] = value.slice(PREFIX.length).split('.');
    const iv = Buffer.from(ivPart, 'base64url');
    const all = Buffer.from(rest, 'base64url');
    if (iv.length !== 12 || all.length < 17) return null;
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(Buffer.from(provider));
    d.setAuthTag(all.subarray(all.length - 16));
    const out = Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()]).toString('utf8');
    return { token: out, legacy: false };
  } catch {
    return null;
  }
}
