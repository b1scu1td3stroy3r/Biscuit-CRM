import { NextRequest, NextResponse } from 'next/server';
import { MS_MAIL_SCOPE } from '../../../../../lib/mailScope';
import { MS_AUTHORIZE, MS_OAUTH_COOKIE, MS_OAUTH_MAX_AGE, MS_SCOPE, newPkce, oauthCookieOptions, redirectUri } from '../../../../../lib/microsoftAuth';

export const runtime = 'nodejs';

// Starts Microsoft sign-in: creates state and a PKCE verifier, keeps them in a
// short-lived HttpOnly cookie, and sends the browser to Microsoft.
export async function GET(req: NextRequest) {
  const clientId = process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID;
  if (!clientId || !process.env.MICROSOFT_CLIENT_SECRET) {
    return NextResponse.redirect(new URL('/?microsoft=not_configured', req.nextUrl.origin));
  }
  // ?mail=1 adds Mail.Send so Biscuit can send invoices and reminders as this person.
  const mail = req.nextUrl.searchParams.get('mail') === '1' || req.cookies.get('biscuit_mail_ms')?.value === '1';
  const { state, verifier, challenge } = newPkce();
  const url = new URL(MS_AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    response_mode: 'query',
    redirect_uri: redirectUri(req.nextUrl.origin),
    scope: mail ? `${MS_SCOPE} ${MS_MAIL_SCOPE}` : MS_SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();

  const res = NextResponse.redirect(url.toString());
  res.cookies.set(MS_OAUTH_COOKIE, JSON.stringify({ state, verifier, mail }), oauthCookieOptions(MS_OAUTH_MAX_AGE));
  return res;
}
