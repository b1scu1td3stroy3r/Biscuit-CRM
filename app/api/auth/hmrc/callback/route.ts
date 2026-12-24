import { NextRequest, NextResponse } from 'next/server';
import { HMRC_OAUTH_COOKIE, oauthCookieOptions, redirectUri, safeEqual } from '../../../../../lib/hmrcAuth';
import { appBaseUrl } from '../../../../../lib/oauthPkce';
import { applyCookies, exchangeToken, tokenCookies } from '../../../../../lib/hmrcServer';
import { appFor } from '../../../../../lib/hmrcApp';

export const runtime = 'nodejs';

// HMRC redirects here after the business grants authority. Checks state,
// exchanges the code with the PKCE verifier, and keeps both tokens in
// HttpOnly cookies. Nothing is put in a URL or handed to the page.
export async function GET(req: NextRequest) {
  const back = (result: string) => {
    const res = NextResponse.redirect(`${appBaseUrl(req.nextUrl.origin)}/?hmrc=${result}`);
    res.cookies.set(HMRC_OAUTH_COOKIE, '', oauthCookieOptions(0));
    return res;
  };

  const params = req.nextUrl.searchParams;
  if (params.get('error')) return back(params.get('error') === 'access_denied' ? 'cancelled' : 'error');

  const code = params.get('code');
  const state = params.get('state');
  let saved: { state?: string; verifier?: string; clientId?: string } = {};
  try {
    saved = JSON.parse(req.cookies.get(HMRC_OAUTH_COOKIE)?.value || '{}');
  } catch {
    saved = {};
  }
  if (!code || !state || !saved.state || !saved.verifier || !safeEqual(state, saved.state)) return back('invalid_state');

  const app = appFor(req);
  if (!app || (saved.clientId && saved.clientId !== app.clientId)) return back('error');
  const tokens = await exchangeToken(app, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(req.nextUrl.origin),
    code_verifier: saved.verifier,
  });
  if (!tokens || !tokens.refresh_token) return back('error');
  return applyCookies(back('connected'), tokenCookies(tokens));
}
