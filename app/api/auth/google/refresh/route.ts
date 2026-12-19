import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';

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
    const refreshToken = cookieStore.get(RT_COOKIES.google)?.value;
    if (!refreshToken) {
      return NextResponse.json({ error: 'No active session.' }, { status: 401 });
    }

    const params = new URLSearchParams();
    params.append('client_id', clientId);
    params.append('client_secret', clientSecret);
    params.append('refresh_token', refreshToken);
    params.append('grant_type', 'refresh_token');

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { error: data.error_description || data.error || 'Failed to refresh access token' },
        { status: res.status }
      );
    }

    // Google rarely rotates the refresh token, but honour it if one comes back.
    const { refresh_token: rotated, ...safe } = data;
    const response = NextResponse.json(safe);
    if (rotated) {
      response.cookies.set(RT_COOKIES.google, rotated, refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to refresh access token' }, { status: 500 });
  }
}
