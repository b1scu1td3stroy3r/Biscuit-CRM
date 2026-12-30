// lib/stripeAccount.ts
//
// Each business takes card payments through its own Stripe account. There is no
// Biscuit-wide Stripe key: the business creates a limited key in its own Stripe
// dashboard and connects it in this browser. The key is kept like the sign-in
// tokens, encrypted in an HttpOnly cookie that only /api/stripe can read, so
// the page's own scripts never see it again. No cookie, no payments: a caller
// who hasn't connected an account has nothing to charge through.
// Server-only.

import type { NextRequest, NextResponse } from 'next/server';
import { openToken, sealToken } from './tokenSeal';

export const STRIPE_COOKIE = 'biscuit_stripe';
export const STRIPE_API = 'https://api.stripe.com/v1';
// Sent with every call. Without it Stripe uses each account's own default
// version, so the same request can work for one business and fail for another.
export const STRIPE_VERSION = '2026-09-30.endive';
const MAX_AGE = 60 * 60 * 24 * 180; // 180 days, as for sign-in

export interface StripeAccount {
  secretKey: string;
  publishableKey: string;
  /** Stripe has switched on phone payments (MOTO) for this account. */
  moto: boolean;
}

const mode = (key: string) => (key.includes('_live_') ? 'live' : 'test');

/** What the page may know: never the secret key, only its last four characters. */
export function describeAccount(a: StripeAccount | null) {
  return a ? { connected: true as const, mode: mode(a.secretKey), publishableKey: a.publishableKey, keyEnding: a.secretKey.slice(-4), moto: a.moto } : { connected: false as const };
}

/** Checks the two keys before Stripe is asked. Returns what's wrong, or null. */
export function keyProblem(secretKey: string, publishableKey: string): string | null {
  if (/^pk_/.test(secretKey) || /^(sk|rk)_/.test(publishableKey)) return 'The two keys are the wrong way round: the publishable key starts with pk_.';
  if (/^sk_live_/.test(secretKey)) return 'That key has full access to your Stripe account, so Biscuit CRM won’t keep it. Create a limited key (it starts with rk_live_) that can only write Payment Intents.';
  if (!/^(rk_live|rk_test|sk_test)_[A-Za-z0-9_]{10,300}$/.test(secretKey)) return 'That doesn’t look like a Stripe key. It should start with rk_live_ or, for testing, rk_test_ or sk_test_.';
  if (!/^pk_(live|test)_[A-Za-z0-9_]{10,300}$/.test(publishableKey)) return 'That doesn’t look like a publishable key. It should start with pk_live_ or pk_test_.';
  if (mode(secretKey) !== mode(publishableKey)) return 'One key is for testing and the other is live. Use two from the same mode.';
  return null;
}

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/api/stripe',
  maxAge,
});

/** False if the server has no key to encrypt with: a Stripe key is never stored readable. */
export function saveAccount(res: NextResponse, a: StripeAccount): boolean {
  const plain = JSON.stringify(a);
  const sealed = sealToken('stripe', plain);
  if (sealed === plain) return false;
  res.cookies.set(STRIPE_COOKIE, sealed, cookieOptions(MAX_AGE));
  return true;
}

export function clearAccount(res: NextResponse) {
  res.cookies.set(STRIPE_COOKIE, '', cookieOptions(0));
}

export function readAccount(req: NextRequest): StripeAccount | null {
  const opened = openToken('stripe', req.cookies.get(STRIPE_COOKIE)?.value);
  // Only what this server encrypted: a cookie someone wrote by hand is ignored.
  if (!opened || opened.legacy) return null;
  try {
    const a = JSON.parse(opened.token);
    return keyProblem(a.secretKey, a.publishableKey) ? null : { secretKey: a.secretKey, publishableKey: a.publishableKey, moto: a.moto === true };
  } catch {
    return null;
  }
}

export interface StripeReply {
  ok: boolean;
  status: number;
  data: any;
}

export async function stripeCall(secretKey: string, path: string, body?: URLSearchParams, idempotencyKey?: string): Promise<StripeReply> {
  const res = await fetch(`${STRIPE_API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Stripe-Version': STRIPE_VERSION,
      ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    ...(body ? { body: body.toString() } : {}),
  });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

/**
 * Whether Stripe accepts the key and lets it create payments. Asks for a payment
 * with no amount, which Stripe always turns down, so nothing is ever created:
 * 400 means the key works, 401 that it's wrong or expired, 403 that it can't.
 */
export async function testKey(secretKey: string): Promise<string | null> {
  const r = await stripeCall(secretKey, '/payment_intents', new URLSearchParams({ currency: 'gbp' })).catch(() => null);
  if (!r) return 'Stripe couldn’t be reached. Try again in a moment.';
  if (r.status === 400) return null;
  if (r.status === 401) return 'Stripe doesn’t recognise that key. Check it was copied in full and hasn’t expired.';
  if (r.status === 403) return 'That key can’t take payments. In Stripe, edit it and set Payment Intents to Write.';
  return `Stripe answered ${r.status}. Try again in a moment.`;
}
