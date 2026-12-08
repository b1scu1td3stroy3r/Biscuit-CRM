import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';

export const runtime = 'nodejs';

const MS_SCOPE = 'offline_access User.Read Files.ReadWrite.AppFolder Calendars.ReadWrite Mail.Send';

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

    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: MS_SCOPE,
    });

    const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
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

    // Microsoft DOES rotate refresh tokens — persist the new one in the cookie.
    const { refresh_token: rotated, ...safe } = data;
    const response = NextResponse.json(safe);
    if (rotated) {
      response.cookies.set(RT_COOKIES.microsoft, rotated, refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to refresh access token' }, { status: 500 });
  }
}
