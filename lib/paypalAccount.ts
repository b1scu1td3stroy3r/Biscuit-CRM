// lib/paypalAccount.ts
//
// Customers can pay an invoice with PayPal, into the business's own PayPal
// account. It works the way Stripe does here (stripeAccount.ts): the business
// makes an app in its own PayPal account and connects it in this browser. Its
// secret is encrypted in an HttpOnly cookie that only /api/paypal receives, so
// the page never sees it again, and there's no Biscuit-wide PayPal account.
// Server-only.

import type { NextRequest, NextResponse } from 'next/server';
import { openToken, sealToken } from './tokenSeal';

export const PAYPAL_COOKIE = 'biscuit_paypal';
const MAX_AGE = 60 * 60 * 24 * 180; // 180 days, as for sign-in
const WAIT_MS = 15_000;
const SCOPE = 'https://uri.paypal.com/services/invoicing';

export interface PayPalAccount { clientId: string; secret: string; mode: 'live' | 'sandbox' }
export const paypalApi = (mode: PayPalAccount['mode']) => (mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');

/** What the page may know: never the secret. */
export const describePayPal = (a: PayPalAccount | null) => (a ? { connected: true as const, mode: a.mode, idEnding: a.clientId.slice(-4) } : { connected: false as const });

/** Checks what was pasted before PayPal is asked. Returns what's wrong, or null. */
export function paypalProblem(a: { clientId: string; secret: string; mode: string }): string | null {
  if (a.mode !== 'live' && a.mode !== 'sandbox') return 'Say whether this is your live PayPal app or a sandbox one.';
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(a.clientId)) return 'That doesn’t look like a PayPal client ID. Copy it again from your app in PayPal.';
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(a.secret)) return 'That doesn’t look like a PayPal secret. Copy it again from your app in PayPal.';
  if (a.clientId === a.secret) return 'You’ve pasted the same thing twice. The client ID and the secret are different.';
  return null;
}

const cookieOptions = (maxAge: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: '/api/paypal', maxAge });

/** False if the server has no key to encrypt with: a secret is never stored readable. */
export function savePayPal(res: NextResponse, a: PayPalAccount): boolean {
  const plain = JSON.stringify(a), sealed = sealToken('paypal', plain);
  if (sealed === plain) return false;
  res.cookies.set(PAYPAL_COOKIE, sealed, cookieOptions(MAX_AGE));
  return true;
}
export function clearPayPal(res: NextResponse) { res.cookies.set(PAYPAL_COOKIE, '', cookieOptions(0)); }

export function readPayPal(req: NextRequest): PayPalAccount | null {
  const opened = openToken('paypal', req.cookies.get(PAYPAL_COOKIE)?.value);
  // Only what this server encrypted: a cookie someone wrote by hand is ignored.
  if (!opened || opened.legacy) return null;
  try {
    const { clientId, secret, mode } = JSON.parse(opened.token);
    return paypalProblem({ clientId, secret, mode }) ? null : { clientId, secret, mode };
  } catch { return null; }
}

export interface PayPalReply { ok: boolean; status: number; data: any }
const ask = async (url: string, init: RequestInit): Promise<PayPalReply> => {
  const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(WAIT_MS) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};

/** A pass for a few calls, in exchange for the app's ID and secret. It isn't kept. */
export async function paypalPass(a: PayPalAccount): Promise<{ pass: string } | { problem: string; status: number }> {
  const r = await ask(`${paypalApi(a.mode)}/v1/oauth2/token`, {
    method: 'POST', body: 'grant_type=client_credentials',
    headers: { Authorization: `Basic ${Buffer.from(`${a.clientId}:${a.secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  }).catch(() => null);
  if (!r) return { problem: 'PayPal couldn’t be reached. Try again in a moment.', status: 502 };
  if (r.status === 401) return { problem: `PayPal doesn’t recognise that ${a.mode === 'live' ? 'live' : 'sandbox'} app. Check both were copied in full, and that they aren’t from its ${a.mode === 'live' ? 'sandbox' : 'live'} side.`, status: 401 };
  if (!r.ok || typeof r.data.access_token !== 'string') return { problem: `PayPal answered ${r.status}. Try again in a moment.`, status: 502 };
  if (!String(r.data.scope ?? '').split(' ').some((s) => s.startsWith(SCOPE))) return { problem: 'That app isn’t allowed to use invoicing. In PayPal, open the app, tick Invoicing under its features and save. PayPal can take a few hours to switch it on.', status: 403 };
  return { pass: r.data.access_token };
}

export const paypalCall = (a: PayPalAccount, pass: string, path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<PayPalReply | null> =>
  ask(`${paypalApi(a.mode)}${path}`, { method, headers: { Authorization: `Bearer ${pass}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
