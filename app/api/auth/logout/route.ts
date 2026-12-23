import { NextResponse } from 'next/server';
import { RT_COOKIES, refreshCookieOptions } from '../../../../lib/authCookies';
import { MAIL_COOKIES } from '../../../../lib/mailScope';
import { HMRC_AT_COOKIE, HMRC_RT_COOKIE } from '../../../../lib/hmrcAuth';

export const runtime = 'nodejs';

// Clears the server-side refresh-token cookies. The client cannot clear them
// itself (they are HttpOnly), so sign-out must call this endpoint.
// POST /api/auth/logout clears every provider; ?provider=microsoft, google or hmrc clears one.
export async function POST(req: Request) {
  const provider = new URL(req.url).searchParams.get('provider') as keyof typeof RT_COOKIES | null;
  const response = NextResponse.json({ ok: true });
  const names = provider && RT_COOKIES[provider] ? [RT_COOKIES[provider]] : Object.values(RT_COOKIES);
  for (const name of names) {
    response.cookies.set(name, '', refreshCookieOptions(0));
  }
  // The email-sending permission goes with the sign-in it belongs to.
  const mail = provider && MAIL_COOKIES[provider as keyof typeof MAIL_COOKIES] ? [MAIL_COOKIES[provider as keyof typeof MAIL_COOKIES]] : provider ? [] : Object.values(MAIL_COOKIES);
  for (const name of mail) response.cookies.set(name, '', refreshCookieOptions(0));
  // Full sign-out also forgets HMRC's authority in this browser.
  if (!provider || provider === ('hmrc' as string)) {
    for (const name of [HMRC_RT_COOKIE, HMRC_AT_COOKIE]) response.cookies.set(name, '', refreshCookieOptions(0));
  }
  return response;
}
