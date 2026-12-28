import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';
import { openSession, sealSession } from '../../../../../lib/signedOut';
import { grantedExtras } from '../../../../../lib/extraScopes';
import { GOOGLE_TOKEN } from '../../../../../lib/googleAuth';
import { isConfigError, logTokenFailure } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

export async function POST() {
  try {
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      return NextResponse.json({ error: 'OAuth client credentials missing on server.' }, { status: 500 });
    }

    // Read the refresh token from the HttpOnly cookie — never from the client.
    const cookieStore = await cookies();
    const opened = openSession('google', cookieStore.get(RT_COOKIES.google)?.value);
    if (!opened) {
      const none = NextResponse.json({ error: 'No active session.' }, { status: 401 });
      // A cookie that won't decrypt (tampered, or the key changed) is cleared.
      if (cookieStore.get(RT_COOKIES.google)?.value) none.cookies.set(RT_COOKIES.google, '', refreshCookieOptions(0));
      return none;
    }
    const refreshToken = opened.token;

    const params = new URLSearchParams();
    params.append('client_id', clientId);
    params.append('client_secret', clientSecret);
    params.append('refresh_token', refreshToken);
    params.append('grant_type', 'refresh_token');

    const res = await fetch(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Only a revoked or expired refresh token (invalid_grant) signs the user out.
      const revoked = data.error === 'invalid_grant';
      const misconfigured = isConfigError(data);
      if (!revoked) logTokenFailure('google', 'refresh', res.status, data);
      const message = revoked
        ? 'Google sign-in has expired. Connect again.'
        : misconfigured
          ? 'Google sign-in is not set up correctly on this server.'
          : 'Google is not responding. Try again shortly.';
      const failed = NextResponse.json(
        { error: message },
        { status: revoked ? 401 : misconfigured ? 500 : 502 }
      );
      if (revoked) failed.cookies.set(RT_COOKIES.google, '', refreshCookieOptions(0));
      return failed;
    }

    // Google rarely rotates the refresh token, but honour it if one comes back.
    const { refresh_token: rotated } = data;
    const response = NextResponse.json({ access_token: data.access_token, expires_in: data.expires_in, ...grantedExtras('google', data.scope) });
    // A new token, or one saved before encryption, is written back encrypted.
    if (rotated || opened.legacy) {
      response.cookies.set(RT_COOKIES.google, sealSession('google', rotated || refreshToken, opened.since), refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to refresh access token' }, { status: 500 });
  }
}
