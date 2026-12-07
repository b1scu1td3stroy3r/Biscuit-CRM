import { NextResponse } from 'next/server';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';

export const runtime = 'nodejs';

const MS_SCOPE = 'offline_access User.Read Files.ReadWrite.AppFolder Calendars.ReadWrite Mail.Send';

export async function POST(req: Request) {
  try {
    const { code, redirectUri } = await req.json();

    const clientId = process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID || '';
    const clientSecret = process.env.MICROSOFT_CLIENT_SECRET || '';

    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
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
        { error: data.error_description || data.error || 'Failed to exchange auth code' },
        { status: res.status }
      );
    }

    // Keep the refresh token server-side only (HttpOnly cookie); strip from body.
    const { refresh_token, ...safe } = data;
    const response = NextResponse.json(safe);
    if (refresh_token) {
      response.cookies.set(RT_COOKIES.microsoft, refresh_token, refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to exchange auth code' }, { status: 500 });
  }
}
