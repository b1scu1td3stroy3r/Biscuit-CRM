import { NextRequest, NextResponse } from 'next/server';
import { HMRC_OAUTH_COOKIE, HMRC_OAUTH_MAX_AGE, HMRC_SCOPE, newPkce, oauthCookieOptions, redirectUri } from '../../../../../lib/hmrcAuth';
import { appFor, authorizeUrl } from '../../../../../lib/hmrcApp';
import { appBaseUrl } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

// Starts HMRC sign-in: state and a PKCE verifier go into a short-lived
// HttpOnly cookie, and the browser goes to HMRC's Government Gateway page.
// Uses the business's own HMRC application if it has connected one (lib/hmrcApp.ts).
export async function GET(req: NextRequest) {
  const app = appFor(req);
  if (!app) {
    return NextResponse.redirect(`${appBaseUrl(req.nextUrl.origin)}/?hmrc=not_configured`);
  }
  const { state, verifier, challenge } = newPkce();
  const url = new URL(authorizeUrl(app.env));
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: app.clientId,
    scope: HMRC_SCOPE,
    state,
    redirect_uri: redirectUri(req.nextUrl.origin),
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  const res = NextResponse.redirect(url.toString());
  // Remember which application started this, so a switch half-way through can't mix them up.
  res.cookies.set(HMRC_OAUTH_COOKIE, JSON.stringify({ state, verifier, clientId: app.clientId }), oauthCookieOptions(HMRC_OAUTH_MAX_AGE));
  return res;
}
