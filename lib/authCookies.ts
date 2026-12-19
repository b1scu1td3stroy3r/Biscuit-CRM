// lib/authCookies.ts
//
// Server-only configuration for the OAuth refresh-token cookies.
//
// Refresh tokens are long-lived credentials — effectively a skeleton key to the
// user's whole tenant — so they must NEVER be exposed to browser JavaScript
// (localStorage is readable by any script, e.g. via XSS). We keep them in
// HttpOnly, Secure, SameSite cookies that only the server's auth routes can read.

export const RT_COOKIES = {
  google: 'biscuit_rt_google',
  microsoft: 'biscuit_rt_ms',
} as const;

export const RT_MAX_AGE = 60 * 60 * 24 * 180; // 180 days

export function refreshCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    // Secure is required in production; omitted locally so http://localhost works.
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    // Scoped to the auth routes only — never sent to the rest of the app.
    path: '/api/auth',
    maxAge: maxAgeSeconds,
  };
}
