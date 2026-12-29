import { NextRequest, NextResponse } from 'next/server';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';
import { sealSession } from '../../../../../lib/signedOut';
import { GOOGLE_OAUTH_COOKIE, GOOGLE_TOKEN, googleOauthCookieOptions, googleRedirectUri, safeEqual } from '../../../../../lib/googleAuth';
import { EXTRAS, extraCookie, extraCookieOptions, grantedExtras } from '../../../../../lib/extraScopes';
import { appBaseUrl, logTokenFailure } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

// Google redirects here after sign-in. Checks state against the cookie set by
// /start, exchanges the code with the PKCE verifier, and keeps the refresh
// token in an HttpOnly cookie. No token is put in a URL or sent to the page.
export async function GET(req: NextRequest) {
  const back = (result: string) => {
    const res = NextResponse.redirect(`${appBaseUrl(req.nextUrl.origin)}/?google=${result}`);
    res.cookies.set(GOOGLE_OAUTH_COOKIE, '', googleOauthCookieOptions(0));
    return res;
  };

  const params = req.nextUrl.searchParams;
  if (params.get('error')) return back(params.get('error') === 'access_denied' ? 'cancelled' : 'error');

  const code = params.get('code');
  const state = params.get('state');
  let saved: { state?: string; verifier?: string } = {};
  try {
    saved = JSON.parse(req.cookies.get(GOOGLE_OAUTH_COOKIE)?.value || '{}');
  } catch {
    saved = {};
  }
  if (!code || !state || !saved.state || !saved.verifier || !safeEqual(state, saved.state)) {
    return back('invalid_state');
  }

  const tokenRes = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      grant_type: 'authorization_code',
      code,
      redirect_uri: googleRedirectUri(req.nextUrl.origin),
      code_verifier: saved.verifier,
    }).toString(),
  }).catch(() => null);

  const data = (await tokenRes?.json().catch(() => null)) ?? {};
  if (!tokenRes?.ok || !data.refresh_token) {
    logTokenFailure('google', 'sign-in', tokenRes?.status ?? null, tokenRes?.ok ? { error: 'no_refresh_token' } : data);
    return back('error');
  }

  const res = back('connected');
  res.cookies.set(RT_COOKIES.google, sealSession('google', data.refresh_token, Date.now()), refreshCookieOptions(RT_MAX_AGE));
  const granted = grantedExtras('google', data.scope);
  for (const e of EXTRAS) if (granted[e]) res.cookies.set(extraCookie(e, 'google'), '1', extraCookieOptions(RT_MAX_AGE));
  return res;
}
