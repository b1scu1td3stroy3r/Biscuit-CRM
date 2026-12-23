// lib/oauthPkce.ts
//
// Shared helpers for the server-side sign-in flows (Google and Microsoft):
// PKCE verifier and challenge, the state value, constant-time comparison,
// and the app's own base URL for redirect URIs.

import { createHash, randomBytes, timingSafeEqual } from 'crypto';

const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function newPkce(): { state: string; verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return {
    state: b64url(randomBytes(32)),
    verifier,
    challenge: b64url(createHash('sha256').update(verifier).digest()),
  };
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The configured app URL, not the request's Host header, which a client controls. */
export function appBaseUrl(requestOrigin: string): string {
  return (process.env.NEXT_PUBLIC_APP_URL || requestOrigin).replace(/\/+$/, '');
}

/** Short-lived HttpOnly cookie holding state and verifier between start and callback. */
export function oauthCookieOptions(path: string, maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    // lax lets the cookie come back on the provider's top-level redirect to us.
    sameSite: 'lax' as const,
    path,
    maxAge,
  };
}
