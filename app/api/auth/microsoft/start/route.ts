import { NextRequest, NextResponse } from 'next/server';
import { scopeWith, wantedExtras } from '../../../../../lib/extraScopes';
import { MS_AUTHORIZE, MS_OAUTH_COOKIE, MS_OAUTH_MAX_AGE, MS_SCOPE, newPkce, oauthCookieOptions, redirectUri } from '../../../../../lib/microsoftAuth';
import { appBaseUrl } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

// Starts Microsoft sign-in: creates state and a PKCE verifier, keeps them in a
// short-lived HttpOnly cookie, and sends the browser to Microsoft.
export async function GET(req: NextRequest) {
  const clientId = process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID;
  if (!clientId || !process.env.MICROSOFT_CLIENT_SECRET) {
    return NextResponse.redirect(`${appBaseUrl(req.nextUrl.origin)}/?microsoft=not_configured`);
  }
  // ?mail=1 adds Mail.Send, ?inbox=1 adds Mail.Read, ?team=1 adds Sites.Selected; earlier grants are asked for again (lib/extraScopes.ts).
  const extras = wantedExtras('microsoft', req.nextUrl.searchParams, n => req.cookies.get(n)?.value);
  const { state, verifier, challenge } = newPkce();
  const url = new URL(MS_AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    response_mode: 'query',
    redirect_uri: redirectUri(req.nextUrl.origin),
    scope: scopeWith(MS_SCOPE, 'microsoft', extras),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();

  const res = NextResponse.redirect(url.toString());
  res.cookies.set(MS_OAUTH_COOKIE, JSON.stringify({ state, verifier, extras }), oauthCookieOptions(MS_OAUTH_MAX_AGE));
  return res;
}
