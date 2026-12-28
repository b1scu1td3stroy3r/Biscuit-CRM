import { NextRequest, NextResponse } from 'next/server';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../lib/authCookies';
import { EXTRAS, extraCookie } from '../../../../lib/extraScopes';
import { MS_SCOPE, MS_TOKEN } from '../../../../lib/microsoftAuth';
import { logTokenFailure } from '../../../../lib/oauthPkce';
import { openSession, revokeGoogle, sealSession, writeNote } from '../../../../lib/signedOut';

export const runtime = 'nodejs';

type Result = 'done' | 'no_drive' | 'failed';

// Ends the person's Google and Microsoft sign-ins on every computer (lib/signedOut.ts).
// Whichever is connected here is ended. One that can't be keeps its cookie, so they can try again.
// Only Biscuit's own pages can ask: proxy.ts refuses requests from other sites.
export async function POST(req: NextRequest) {
  const google = openSession('google', req.cookies.get(RT_COOKIES.google)?.value);
  const microsoft = openSession('microsoft', req.cookies.get(RT_COOKIES.microsoft)?.value);
  const out: { google?: Result; microsoft?: Result } = {};
  let rotated: string | undefined;

  if (google) out.google = (await revokeGoogle(google.token)) ? 'done' : 'failed';
  if (microsoft) {
    const res = await fetch(MS_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID || '', client_secret: process.env.MICROSOFT_CLIENT_SECRET || '', refresh_token: microsoft.token, grant_type: 'refresh_token', scope: MS_SCOPE }).toString(),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) ?? {};
    if (!res?.ok || !data.access_token) logTokenFailure('microsoft', 'refresh', res?.status ?? null, data);
    rotated = data.refresh_token;
    out.microsoft = data.access_token ? await writeNote(data.access_token) : 'failed';
  }

  const response = NextResponse.json(out, { status: google || microsoft ? 200 : 401, headers: { 'Cache-Control': 'no-store' } });
  for (const p of ['google', 'microsoft'] as const) {
    if (out[p] !== 'done') continue;
    response.cookies.set(RT_COOKIES[p], '', refreshCookieOptions(0));
    for (const e of EXTRAS) response.cookies.set(extraCookie(e, p), '', refreshCookieOptions(0));
  }
  if (rotated && out.microsoft !== 'done') response.cookies.set(RT_COOKIES.microsoft, sealSession('microsoft', rotated, microsoft!.since), refreshCookieOptions(RT_MAX_AGE));
  return response;
}
