// lib/hmrcApp.ts
//
// Which HMRC Developer Hub application Biscuit uses for this browser.
//
// - Biscuit's own (HMRC_CLIENT_ID / HMRC_CLIENT_SECRET / HMRC_API_BASE in the
//   server's settings): the sandbox today.
// - The business's own: HMRC lets a business register an "in-house"
//   application to submit its own VAT returns, using its own UTR, VAT number or
//   company number. The business enters that application's client ID and
//   secret in Finance → Tax & HMRC. Like a business's Stripe key (#64) they are
//   kept encrypted in an HttpOnly cookie that only /api/auth can read, and the
//   page never sees the secret again.
// A business that runs its own copy of Biscuit can instead put its credentials
// in that copy's server settings. See docs/hmrc-own-credentials.md.
// Server-only.

import type { NextRequest, NextResponse } from 'next/server';
import { openToken, sealToken } from './tokenSeal';

export type HmrcEnv = 'sandbox' | 'production';

export interface HmrcApp {
  clientId: string;
  clientSecret: string;
  env: HmrcEnv;
  /** True when it's the business's own application rather than Biscuit's. */
  own: boolean;
}

/**
 * Sending returns straight to HMRC is switched off unless the server says
 * otherwise. HMRC has to approve the software first, and Biscuit CRM has no
 * registered business to apply as. Off, there's no application to use, so nothing
 * can connect or be sent. See docs/hmrc-vat.md.
 */
export const filingOn = () => process.env.HMRC_FILING === 'on';

export const HMRC_APP_COOKIE = 'biscuit_hmrc_app';
const MAX_AGE = 60 * 60 * 24 * 548; // as long as HMRC's own authority lasts

const SANDBOX_API = 'https://test-api.service.hmrc.gov.uk';
const PRODUCTION_API = 'https://api.service.hmrc.gov.uk';

export const apiBase = (env: HmrcEnv) => (env === 'production' ? PRODUCTION_API : SANDBOX_API);
export const authorizeUrl = (env: HmrcEnv) => (env === 'production' ? 'https://www.tax.service.gov.uk/oauth/authorize' : 'https://test-www.tax.service.gov.uk/oauth/authorize');
export const tokenUrl = (env: HmrcEnv) => `${apiBase(env)}/oauth/token`;

/** Biscuit's own application, from the server settings, if there is one. */
export function sharedApp(): HmrcApp | null {
  const clientId = process.env.HMRC_CLIENT_ID || '';
  const clientSecret = process.env.HMRC_CLIENT_SECRET || '';
  if (!clientId || !clientSecret) return null;
  const base = (process.env.HMRC_API_BASE || '').replace(/\/+$/, '');
  return { clientId, clientSecret, env: base === PRODUCTION_API ? 'production' : 'sandbox', own: false };
}

/** HMRC client IDs and secrets are letters, numbers and dashes. */
export function credentialProblem(clientId: string, clientSecret: string, env: string): string | null {
  if (env !== 'sandbox' && env !== 'production') return 'Choose sandbox or production.';
  if (!/^[A-Za-z0-9]{16,64}$/.test(clientId)) return 'That doesn’t look like an HMRC client ID. Copy it from your application’s page on the HMRC Developer Hub.';
  if (!/^[A-Za-z0-9-]{20,80}$/.test(clientSecret)) return 'That doesn’t look like an HMRC client secret. Generate one on your application’s page on the HMRC Developer Hub and copy it in full.';
  if (clientId === process.env.HMRC_CLIENT_ID) return 'That’s Biscuit CRM’s own application, not yours. Leave this blank to use Biscuit CRM’s.';
  return null;
}

export function readOwnApp(req: NextRequest): HmrcApp | null {
  const opened = openToken('hmrcapp', req.cookies.get(HMRC_APP_COOKIE)?.value);
  if (!opened || opened.legacy) return null;
  try {
    const a = JSON.parse(opened.token);
    if (credentialProblem(a.clientId, a.clientSecret, a.env)) return null;
    return { clientId: a.clientId, clientSecret: a.clientSecret, env: a.env, own: true };
  } catch {
    return null;
  }
}

/** The business's own application if it has connected one, otherwise Biscuit's. */
export function appFor(req: NextRequest): HmrcApp | null {
  return filingOn() ? readOwnApp(req) || sharedApp() : null;
}

/** What the page may know: never the secret. */
export function describeApp(a: HmrcApp | null) {
  return a ? { own: a.own, env: a.env, clientIdEnding: a.own ? a.clientId.slice(-4) : undefined } : null;
}

// Lax, not strict: HMRC sends the browser back to /api/auth/hmrc/callback from its own site, and the cookie must come too.
const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/auth',
  maxAge,
});

/** False if the server can't encrypt: the secret is never stored readable. */
export function saveOwnApp(res: NextResponse, a: Omit<HmrcApp, 'own'>): boolean {
  const plain = JSON.stringify({ clientId: a.clientId, clientSecret: a.clientSecret, env: a.env });
  const sealed = sealToken('hmrcapp', plain);
  if (sealed === plain) return false;
  res.cookies.set(HMRC_APP_COOKIE, sealed, cookieOptions(MAX_AGE));
  return true;
}

export function clearOwnApp(res: NextResponse) {
  res.cookies.set(HMRC_APP_COOKIE, '', cookieOptions(0));
}

/**
 * Asks HMRC for an application token with these credentials. Nothing is
 * created or changed; it only shows whether HMRC accepts them.
 */
export async function testCredentials(a: Omit<HmrcApp, 'own'>): Promise<string | null> {
  const res = await fetch(tokenUrl(a.env), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: a.clientId, client_secret: a.clientSecret }).toString(),
  }).catch(() => null);
  if (!res) return 'HMRC couldn’t be reached. Try again in a moment.';
  if (res.ok) return null;
  if (res.status === 400 || res.status === 401) return `HMRC’s ${a.env} service didn’t accept that client ID and secret. Check they’re from your ${a.env} application, and that the secret hasn’t been deleted.`;
  return `HMRC answered ${res.status}. Try again in a moment.`;
}
