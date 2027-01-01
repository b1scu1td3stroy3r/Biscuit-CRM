// lib/hmrcServer.ts
//
// Calls HMRC on behalf of the signed-in business: finds a valid access token
// (refreshing it with the single-use refresh token when needed), adds the
// fraud prevention headers, and returns the response together with any
// cookies that must be updated.

import { NextRequest, NextResponse } from 'next/server';
import {
  HMRC_ACCEPT,
  HMRC_AT_COOKIE,
  HMRC_RT_COOKIE,
  HMRC_RT_MAX_AGE,
  tokenCookieOptions,
} from './hmrcAuth';
import { apiBase, appFor, filingOn, HmrcApp, tokenUrl } from './hmrcApp';
import { appBaseUrl } from './oauthPkce';
import { openToken, sealToken } from './tokenSeal';
import { buildFraudHeaders, vendorPublicIp } from './hmrcFraud';
import pkg from '../package.json';

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

type CookieUpdate = { name: string; value: string; maxAge: number };

/** Saves a fresh token set as cookie updates. */
export function tokenCookies(tokens: TokenSet): CookieUpdate[] {
  const updates: CookieUpdate[] = [];
  const life = Math.max(60, (tokens.expires_in || 14400) - 120);
  // Both are encrypted before they go in a cookie (lib/tokenSeal.ts).
  updates.push({ name: HMRC_AT_COOKIE, value: sealToken('hmrc', tokens.access_token), maxAge: life });
  if (tokens.refresh_token) updates.push({ name: HMRC_RT_COOKIE, value: sealToken('hmrc', tokens.refresh_token), maxAge: HMRC_RT_MAX_AGE });
  return updates;
}

export function applyCookies(res: NextResponse, updates: CookieUpdate[]) {
  for (const u of updates) res.cookies.set(u.name, u.value, tokenCookieOptions(u.maxAge));
  return res;
}

export async function exchangeToken(app: HmrcApp, params: Record<string, string>): Promise<TokenSet | null> {
  const res = await fetch(tokenUrl(app.env), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      ...params,
    }).toString(),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const data = await res.json().catch(() => null);
  return data && typeof data.access_token === 'string' ? data : null;
}

/**
 * The access token from its cookie, or a new one from the refresh token.
 * `expired` means the business must sign in to HMRC again.
 */
export async function userAccessToken(req: NextRequest): Promise<{ token?: string; updates: CookieUpdate[]; expired?: boolean }> {
  // Someone who connected before it was switched off may still have a token.
  if (!filingOn()) return { updates: [] };
  // Access tokens saved before encryption last at most 4 hours, so they are just read.
  const current = openToken('hmrc', req.cookies.get(HMRC_AT_COOKIE)?.value);
  if (current) return { token: current.token, updates: [] };
  const refresh = openToken('hmrc', req.cookies.get(HMRC_RT_COOKIE)?.value)?.token;
  if (!refresh) return { updates: req.cookies.get(HMRC_RT_COOKIE)?.value ? [{ name: HMRC_RT_COOKIE, value: '', maxAge: 0 }] : [], expired: true };
  const app = appFor(req);
  if (!app) return { updates: [], expired: true };
  const tokens = await exchangeToken(app, { grant_type: 'refresh_token', refresh_token: refresh });
  if (!tokens) return { updates: [{ name: HMRC_RT_COOKIE, value: '', maxAge: 0 }], expired: true };
  return { token: tokens.access_token, updates: tokenCookies(tokens) };
}

/** Application-restricted token, for creating sandbox test users and checking headers. */
export async function applicationAccessToken(app: HmrcApp): Promise<string | null> {
  const tokens = await exchangeToken(app, { grant_type: 'client_credentials' });
  return tokens?.access_token || null;
}

/**
 * Cookie-authenticated routes that change things only accept requests from
 * Biscuit's own pages. SameSite=Lax already stops most cross-site posts; this
 * also checks the Origin header.
 */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return req.method === 'GET';
  return origin.replace(/\/+$/, '') === appBaseUrl(req.nextUrl.origin);
}

export async function hmrcFetch(req: NextRequest, path: string, token: string, init: { method?: string; body?: unknown; extraHeaders?: Record<string, string> } = {}) {
  const fraud = buildFraudHeaders({
    get: (n) => req.headers.get(n),
    version: pkg.version,
    vendorPublicIp: await vendorPublicIp(),
  });
  // Sandbox or production follows whichever application this browser uses.
  const res = await fetch(`${apiBase(appFor(req)?.env || 'sandbox')}${path}`, {
    method: init.method || 'GET',
    headers: {
      Accept: HMRC_ACCEPT,
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...fraud,
      ...(init.extraHeaders || {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  }).catch(() => null);
  if (!res) return { status: 502, data: { code: 'HMRC_UNREACHABLE', message: 'Could not reach HMRC.' } };
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text.slice(0, 500) };
  }
  return { status: res.status, data };
}

/** Standard JSON reply with cookie updates. */
export function reply(body: unknown, status: number, updates: CookieUpdate[] = []) {
  return applyCookies(NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } }), updates);
}

/**
 * True when HMRC says there's nothing in those dates, which it does with a 404.
 * Its test service answers NOT_FOUND; MATCHING_RESOURCE_NOT_FOUND is the other
 * code for the same thing. Any other 404 is still an error.
 */
export const noneFound = (status: number, data: unknown) =>
  status === 404 && ['NOT_FOUND', 'MATCHING_RESOURCE_NOT_FOUND'].includes(String((data as { code?: unknown } | null)?.code));
