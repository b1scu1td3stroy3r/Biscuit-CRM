import { NextRequest, NextResponse } from 'next/server';
import { GOOGLE_AUTHORIZE, GOOGLE_OAUTH_COOKIE, GOOGLE_OAUTH_MAX_AGE, GOOGLE_SCOPE, googleOauthCookieOptions, googleRedirectUri, newPkce } from '../../../../../lib/googleAuth';

export const runtime = 'nodejs';

// Starts Google sign-in: state and a PKCE verifier go in a short-lived HttpOnly
// cookie, and the browser is sent to Google.
export async function GET(req: NextRequest) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET) {
    return NextResponse.redirect(new URL('/?google=not_configured', req.nextUrl.origin));
  }
  const { state, verifier, challenge } = newPkce();
  const url = new URL(GOOGLE_AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: googleRedirectUri(req.nextUrl.origin),
    scope: GOOGLE_SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    // offline + consent so Google returns a refresh token.
    access_type: 'offline',
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
  }).toString();

  const res = NextResponse.redirect(url.toString());
  res.cookies.set(GOOGLE_OAUTH_COOKIE, JSON.stringify({ state, verifier }), googleOauthCookieOptions(GOOGLE_OAUTH_MAX_AGE));
  return res;
}
