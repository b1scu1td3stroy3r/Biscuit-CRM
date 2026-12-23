import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';
import { MAIL_COOKIES, MS_MAIL_SCOPE, microsoftHasMail } from '../../../../../lib/mailScope';
import { MS_SCOPE, MS_TOKEN } from '../../../../../lib/microsoftAuth';
import { isConfigError, logTokenFailure } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

export async function POST() {
  try {
    const clientId = process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID || '';
    const clientSecret = process.env.MICROSOFT_CLIENT_SECRET || '';

    // Read the refresh token from the HttpOnly cookie — never from the client.
    const cookieStore = await cookies();
    const refreshToken = cookieStore.get(RT_COOKIES.microsoft)?.value;
    if (!refreshToken) {
      return NextResponse.json({ error: 'No active session.' }, { status: 401 });
    }

    const wantsMail = cookieStore.get(MAIL_COOKIES.microsoft)?.value === '1';
    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: wantsMail ? `${MS_SCOPE} ${MS_MAIL_SCOPE}` : MS_SCOPE,
    });

    const res = await fetch(MS_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    const data = (await res.json().catch(() => null)) ?? {};
    if (!res.ok) {
      // Only a revoked or expired refresh token (invalid_grant) signs the user out.
      // Outages and other errors keep the cookie so a later retry can work.
      const revoked = data.error === 'invalid_grant';
      const misconfigured = isConfigError(data);
      if (!revoked) logTokenFailure('microsoft', 'refresh', res.status, data);
      const message = revoked
        ? 'Microsoft sign-in has expired. Connect again.'
        : misconfigured
          ? 'Microsoft sign-in is not set up correctly on this server.'
          : 'Microsoft is not responding. Try again shortly.';
      const failed = NextResponse.json(
        { error: message },
        { status: revoked ? 401 : misconfigured ? 500 : 502 }
      );
      if (revoked) failed.cookies.set(RT_COOKIES.microsoft, '', refreshCookieOptions(0));
      return failed;
    }

    // Microsoft DOES rotate refresh tokens — persist the new one in the cookie.
    const { refresh_token: rotated } = data;
    const response = NextResponse.json({ access_token: data.access_token, expires_in: data.expires_in, mail: microsoftHasMail(data.scope) });
    if (rotated) {
      response.cookies.set(RT_COOKIES.microsoft, rotated, refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to refresh access token' }, { status: 500 });
  }
}
