import { NextResponse } from 'next/server';
import { RT_COOKIES, refreshCookieOptions } from '../../../../lib/authCookies';
import { EXTRAS, Provider, extraCookie } from '../../../../lib/extraScopes';
import { HMRC_AT_COOKIE, HMRC_RT_COOKIE } from '../../../../lib/hmrcAuth';
import { clearAccount } from '../../../../lib/stripeAccount';
import { clearPayPal } from '../../../../lib/paypalAccount';
import { clearOwnApp } from '../../../../lib/hmrcApp';

export const runtime = 'nodejs';

// Clears the server-side refresh-token cookies. The client cannot clear them
// itself (they are HttpOnly), so sign-out must call this endpoint.
// POST /api/auth/logout clears every provider; ?provider=microsoft, google or hmrc clears one.
// ?provider=company clears what belongs to the business rather than the person: HMRC, its
// own HMRC application, Stripe and PayPal. Used when another company, or person, is opened.
export async function POST(req: Request) {
  const provider = new URL(req.url).searchParams.get('provider') as keyof typeof RT_COOKIES | null;
  const company = provider === ('company' as string);
  const response = NextResponse.json({ ok: true });
  // Disconnecting HMRC leaves the Google or Microsoft sign-in alone.
  const names = !provider ? Object.values(RT_COOKIES) : RT_COOKIES[provider] ? [RT_COOKIES[provider]] : [];
  for (const name of names) {
    response.cookies.set(name, '', refreshCookieOptions(0));
  }
  // Extra permissions (email sending, team sync) go with the sign-in they belong to.
  const providers: Provider[] = provider === 'google' || provider === 'microsoft' ? [provider] : provider ? [] : ['google', 'microsoft'];
  for (const p of providers) for (const e of EXTRAS) response.cookies.set(extraCookie(e, p), '', refreshCookieOptions(0));
  // Full sign-out also forgets HMRC's authority in this browser.
  if (!provider || provider === ('hmrc' as string) || company) {
    for (const name of [HMRC_RT_COOKIE, HMRC_AT_COOKIE]) response.cookies.set(name, '', refreshCookieOptions(0));
  }
  // And the business's Stripe key and PayPal app, so the next person here can't take payments with them.
  if (!provider || company) { clearAccount(response); clearPayPal(response); }
  // Likewise the business's own HMRC application.
  if (!provider || company) clearOwnApp(response);
  return response;
}
