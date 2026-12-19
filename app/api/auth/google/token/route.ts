import { NextResponse } from 'next/server';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const { code, redirectUri } = await req.json();

    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      return NextResponse.json({ error: 'OAuth client credentials missing on server.' }, { status: 500 });
    }

    const params = new URLSearchParams();
    params.append('code', code);
    params.append('client_id', clientId);
    params.append('client_secret', clientSecret);
    params.append('redirect_uri', redirectUri || 'postmessage');
    params.append('grant_type', 'authorization_code');

    const res = await fetch('https://oauth2.googleapis.com/token', {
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

    // Keep the refresh token server-side only: store it in an HttpOnly cookie the
    // browser's JS can never read, and strip it from the response body.
    const { refresh_token, ...safe } = data;
    const response = NextResponse.json(safe);
    if (refresh_token) {
      response.cookies.set(RT_COOKIES.google, refresh_token, refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to exchange auth code' }, { status: 500 });
  }
}
