import { NextRequest, NextResponse } from 'next/server';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';
import { sealSession } from '../../../../../lib/signedOut';
import { EXTRAS, Extra, extraCookie, extraCookieOptions, grantedExtras, scopeWith } from '../../../../../lib/extraScopes';
import { MS_OAUTH_COOKIE, MS_SCOPE, MS_TOKEN, oauthCookieOptions, redirectUri, safeEqual } from '../../../../../lib/microsoftAuth';
import { logTokenFailure } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

// Microsoft redirects here after sign-in. Checks state against the cookie set
// by /start, exchanges the code with the PKCE verifier, and keeps the refresh
// token in an HttpOnly cookie. No token is ever put in a URL or sent to the page.
export async function GET(req: NextRequest) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, '');
  const back = (result: string) => {
    const res = NextResponse.redirect(`${appUrl}/?microsoft=${result}`);
    res.cookies.set(MS_OAUTH_COOKIE, '', oauthCookieOptions(0));
    return res;
  };

  const params = req.nextUrl.searchParams;
  // An admin approving Biscuit for the whole organisation (the adminconsent
  // endpoint) comes back here with admin_consent=True and no sign-in code.
  // That's a success, not a failed sign-in: say so and leave sign-in alone.
  if (params.get('admin_consent') && !params.get('error')) {
    return back(params.get('admin_consent')?.toLowerCase() === 'true' ? 'org_approved' : 'error');
  }
  if (params.get('error')) return back(params.get('error') === 'access_denied' ? 'cancelled' : 'error');

  const code = params.get('code');
  const state = params.get('state');
  let saved: { state?: string; verifier?: string; mail?: boolean; extras?: string[] } = {};
  try {
    saved = JSON.parse(req.cookies.get(MS_OAUTH_COOKIE)?.value || '{}');
  } catch {
    saved = {};
  }
  if (!code || !state || !saved.state || !saved.verifier || !safeEqual(state, saved.state)) {
    return back('invalid_state');
  }

  const tokenRes = await fetch(MS_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID || '',
      client_secret: process.env.MICROSOFT_CLIENT_SECRET || '',
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(req.nextUrl.origin),
      code_verifier: saved.verifier,
      scope: scopeWith(MS_SCOPE, 'microsoft', (saved.extras || (saved.mail ? ['mail'] : [])).filter((e): e is Extra => EXTRAS.includes(e as Extra))),
    }).toString(),
  }).catch(() => null);

  const data = (await tokenRes?.json().catch(() => null)) ?? {};
  if (!tokenRes?.ok || !data.refresh_token) {
    logTokenFailure('microsoft', 'sign-in', tokenRes?.status ?? null, tokenRes?.ok ? { error: 'no_refresh_token' } : data);
    return back('error');
  }

  const res = back('connected');
  res.cookies.set(RT_COOKIES.microsoft, sealSession('microsoft', data.refresh_token, Date.now()), refreshCookieOptions(RT_MAX_AGE));
  const granted = grantedExtras('microsoft', data.scope);
  for (const e of EXTRAS) if (granted[e]) res.cookies.set(extraCookie(e, 'microsoft'), '1', extraCookieOptions(RT_MAX_AGE));
  return res;
}
