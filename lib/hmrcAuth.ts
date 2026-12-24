// lib/hmrcAuth.ts
//
// Server-side settings for HMRC Making Tax Digital (VAT).
//
// Sign-in is the OAuth 2.0 authorisation code flow with PKCE and a `state`
// value, the same pattern as Google and Microsoft (lib/oauthPkce.ts). HMRC
// access tokens last 4 hours; refresh tokens are single use and stop working
// after 18 months, when the business must grant authority again.
//
// Both tokens stay in HttpOnly cookies scoped to /api/auth. The browser never
// sees them: every VAT call goes through /api/auth/hmrc/vat/*, which adds the
// token and the fraud prevention headers (lib/hmrcFraud.ts).

import { appBaseUrl, oauthCookieOptions as sharedCookieOptions } from './oauthPkce';

export { newPkce, safeEqual } from './oauthPkce';

const SANDBOX_API = 'https://test-api.service.hmrc.gov.uk';
const PRODUCTION_API = 'https://api.service.hmrc.gov.uk';

/** HMRC_API_BASE picks sandbox or production. Anything unrecognised falls back to sandbox. */
export function hmrcApiBase(): string {
  const configured = (process.env.HMRC_API_BASE || '').replace(/\/+$/, '');
  return configured === PRODUCTION_API ? PRODUCTION_API : SANDBOX_API;
}

export function isSandbox(): boolean {
  return hmrcApiBase() === SANDBOX_API;
}

/** The sign-in page lives on the tax.service.gov.uk host, not the API host. */
export function hmrcAuthorizeUrl(): string {
  return isSandbox() ? 'https://test-www.tax.service.gov.uk/oauth/authorize' : 'https://www.tax.service.gov.uk/oauth/authorize';
}

export function hmrcTokenUrl(): string {
  return `${hmrcApiBase()}/oauth/token`;
}

/** Whether Biscuit's own HMRC application is set up on the server (a business can also bring its own: lib/hmrcApp.ts). */
export function hmrcConfigured(): boolean {
  return Boolean(process.env.HMRC_CLIENT_ID && process.env.HMRC_CLIENT_SECRET);
}

/** View and submit VAT returns, obligations, liabilities and payments. Nothing else. */
export const HMRC_SCOPE = 'read:vat write:vat';

export const HMRC_OAUTH_COOKIE = 'biscuit_hmrc_oauth';
export const HMRC_OAUTH_MAX_AGE = 10 * 60;
export const HMRC_RT_COOKIE = 'biscuit_rt_hmrc';
export const HMRC_AT_COOKIE = 'biscuit_at_hmrc';
/** HMRC stops honouring the refresh token after 18 months. */
export const HMRC_RT_MAX_AGE = 60 * 60 * 24 * 548;

export function redirectUri(requestOrigin: string): string {
  return `${appBaseUrl(requestOrigin)}/api/auth/hmrc/callback`;
}

export function oauthCookieOptions(maxAge: number) {
  return sharedCookieOptions('/api/auth/hmrc', maxAge);
}

/** Token cookies: HttpOnly, sent only to the auth routes. */
export function tokenCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/api/auth',
    maxAge,
  };
}

/** HMRC MTD API version header. */
export const HMRC_ACCEPT = 'application/vnd.hmrc.1.0+json';

/** A UK VAT registration number is nine digits (the GB prefix is not sent to HMRC). */
export function normaliseVrn(input: string): string | null {
  const vrn = String(input || '').replace(/\s+/g, '').replace(/^GB/i, '');
  return /^\d{9}$/.test(vrn) ? vrn : null;
}

/** HMRC period keys are four characters, e.g. 18A1 or #001. */
export function isPeriodKey(input: string): boolean {
  return /^[A-Za-z0-9#]{4}$/.test(String(input || ''));
}

/** HMRC date ranges: YYYY-MM-DD, from on or before to, at most 366 days, nothing in the future. */
export function checkDateRange(from: string | null, to: string | null, today = new Date()): string | null {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!from || !to || !re.test(from) || !re.test(to)) return 'Dates must be YYYY-MM-DD.';
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(f) || !Number.isFinite(t)) return 'Dates must be real dates.';
  if (f > t) return 'The start date must be on or before the end date.';
  if ((t - f) / 86400000 > 366) return 'HMRC allows at most a year at a time.';
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (t > todayUtc) return 'The end date cannot be in the future.';
  return null;
}
