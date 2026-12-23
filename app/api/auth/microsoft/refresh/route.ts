import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';
import { grantedExtras, scopeWith, wantedExtras } from '../../../../../lib/extraScopes';
import { MS_SCOPE, MS_TOKEN } from '../../../../../lib/microsoftAuth';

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

    const extras = wantedExtras('microsoft', null, n => cookieStore.get(n)?.value);
    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: scopeWith(MS_SCOPE, 'microsoft', extras),
    });

    const res = await fetch(MS_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    const data = await res.json();
    if (!res.ok) {
      // Only a revoked or expired refresh token (invalid_grant) signs the user out.
      // Outages and other errors keep the cookie so a later retry can work.
      const revoked = data.error === 'invalid_grant';
      const failed = NextResponse.json(
        { error: revoked ? 'Microsoft sign-in has expired. Connect again.' : 'Microsoft is not responding. Try again shortly.' },
        { status: revoked ? 401 : 502 }
      );
      if (revoked) failed.cookies.set(RT_COOKIES.microsoft, '', refreshCookieOptions(0));
      return failed;
    }

    // Microsoft DOES rotate refresh tokens — persist the new one in the cookie.
    const { refresh_token: rotated } = data;
    const response = NextResponse.json({ access_token: data.access_token, expires_in: data.expires_in, ...grantedExtras('microsoft', data.scope) });
    if (rotated) {
      response.cookies.set(RT_COOKIES.microsoft, rotated, refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to refresh access token' }, { status: 500 });
  }
}
