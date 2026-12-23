import { NextRequest, NextResponse } from 'next/server';
import { HMRC_OAUTH_COOKIE, HMRC_OAUTH_MAX_AGE, HMRC_SCOPE, hmrcAuthorizeUrl, hmrcConfigured, newPkce, oauthCookieOptions, redirectUri } from '../../../../../lib/hmrcAuth';
import { appBaseUrl } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

// Starts HMRC sign-in: state and a PKCE verifier go into a short-lived
// HttpOnly cookie, and the browser goes to HMRC's Government Gateway page.
export async function GET(req: NextRequest) {
  if (!hmrcConfigured()) {
    return NextResponse.redirect(`${appBaseUrl(req.nextUrl.origin)}/?hmrc=not_configured`);
  }
  const { state, verifier, challenge } = newPkce();
  const url = new URL(hmrcAuthorizeUrl());
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.HMRC_CLIENT_ID || '',
    scope: HMRC_SCOPE,
    state,
    redirect_uri: redirectUri(req.nextUrl.origin),
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  const res = NextResponse.redirect(url.toString());
  res.cookies.set(HMRC_OAUTH_COOKIE, JSON.stringify({ state, verifier }), oauthCookieOptions(HMRC_OAUTH_MAX_AGE));
  return res;
}
