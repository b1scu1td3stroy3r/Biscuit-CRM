import { NextRequest, NextResponse } from 'next/server';
import { scopeWith, wantedExtras } from '../../../../../lib/extraScopes';
import { GOOGLE_AUTHORIZE, GOOGLE_OAUTH_COOKIE, GOOGLE_OAUTH_MAX_AGE, GOOGLE_SCOPE, googleOauthCookieOptions, googleRedirectUri, newPkce } from '../../../../../lib/googleAuth';
import { appBaseUrl } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

// Starts Google sign-in: state and a PKCE verifier go in a short-lived HttpOnly
// cookie, and the browser is sent to Google.
export async function GET(req: NextRequest) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET) {
    return NextResponse.redirect(`${appBaseUrl(req.nextUrl.origin)}/?google=not_configured`);
  }
  // ?mail=1 adds sending email as the person; ?team=1 adds team sync (lib/extraScopes.ts).
  const extras = wantedExtras('google', req.nextUrl.searchParams, n => req.cookies.get(n)?.value);
  const { state, verifier, challenge } = newPkce();
  const url = new URL(GOOGLE_AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: googleRedirectUri(req.nextUrl.origin),
    scope: scopeWith(GOOGLE_SCOPE, 'google', extras),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    // offline + consent so Google returns a refresh token.
    access_type: 'offline',
    prompt: 'consent select_account',
    // Only what this request asks for. 'true' would add back anything agreed to before, such as
    // the whole of Drive from when team sync used it. Extras still on are asked for by their cookies.
    include_granted_scopes: 'false',
  }).toString();

  const res = NextResponse.redirect(url.toString());
  res.cookies.set(GOOGLE_OAUTH_COOKIE, JSON.stringify({ state, verifier, extras }), googleOauthCookieOptions(GOOGLE_OAUTH_MAX_AGE));
  return res;
}
