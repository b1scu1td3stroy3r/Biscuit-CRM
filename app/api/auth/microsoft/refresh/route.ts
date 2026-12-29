import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { RT_COOKIES, RT_MAX_AGE, refreshCookieOptions } from '../../../../../lib/authCookies';
import { openSession, readNote, sealSession } from '../../../../../lib/signedOut';
import { EXTRAS, extraCookie, grantedExtras, scopeWith, wantedExtras } from '../../../../../lib/extraScopes';
import { MS_SCOPE, MS_TOKEN } from '../../../../../lib/microsoftAuth';
import { isConfigError, logTokenFailure } from '../../../../../lib/oauthPkce';

export const runtime = 'nodejs';

const EXTRA_RETRY_MS = 1500;
/** A token without the extra permission, or one that couldn't be checked, is short-lived, so it's asked about again soon. */
const RECHECK_EXTRAS_S = 300;

export async function POST() {
  try {
    const clientId = process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID || '';
    const clientSecret = process.env.MICROSOFT_CLIENT_SECRET || '';

    // Read the refresh token from the HttpOnly cookie — never from the client.
    const cookieStore = await cookies();
    const opened = openSession('microsoft', cookieStore.get(RT_COOKIES.microsoft)?.value);
    if (!opened) {
      const none = NextResponse.json({ error: 'No active session.' }, { status: 401 });
      // A cookie that won't decrypt (tampered, or the key changed) is cleared.
      if (cookieStore.get(RT_COOKIES.microsoft)?.value) none.cookies.set(RT_COOKIES.microsoft, '', refreshCookieOptions(0));
      return none;
    }
    const refreshToken = opened.token;

    const extras = wantedExtras('microsoft', null, n => cookieStore.get(n)?.value);
    const ask = async (withExtras: typeof extras) => {
      const res = await fetch(MS_TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
          scope: scopeWith(MS_SCOPE, 'microsoft', withExtras),
        }).toString(),
      });
      return { res, data: (await res.json().catch(() => null)) ?? {} };
    };

    let { res, data } = await ask(extras);
    // Microsoft also answers invalid_grant when only the extra permission is the
    // problem: for a moment after it's approved, or once an admin takes it away.
    // That isn't the sign-in ending, so try again, then without the extra.
    let withoutExtras = false;
    if (!res.ok && data.error === 'invalid_grant' && extras.length) {
      logTokenFailure('microsoft', 'refresh', res.status, data);
      await new Promise(r => setTimeout(r, EXTRA_RETRY_MS));
      ({ res, data } = await ask(extras));
      // An admin can take away reading email and leave the rest, so don't lose sending and team sync with it.
      if (!res.ok && data.error === 'invalid_grant' && extras.includes('inbox') && extras.length > 1) {
        ({ res, data } = await ask(extras.filter((e) => e !== 'inbox')));
        withoutExtras = res.ok;
      }
      if (!res.ok && data.error === 'invalid_grant') {
        ({ res, data } = await ask([]));
        withoutExtras = res.ok;
      }
    }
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

    // Signed out everywhere since this sign-in? If OneDrive can't say just now, carry on, and ask again soon.
    const ended = await readNote(data.access_token);
    if (ended && opened.since <= ended) {
      const over = NextResponse.json({ error: 'You signed out everywhere. Sign in again to carry on.', everywhere: true }, { status: 401 });
      over.cookies.set(RT_COOKIES.microsoft, '', refreshCookieOptions(0));
      for (const e of EXTRAS) over.cookies.set(extraCookie(e, 'microsoft'), '', refreshCookieOptions(0));
      return over;
    }
    const soon = withoutExtras || ended === null;

    // Microsoft DOES rotate refresh tokens — persist the new one in the cookie.
    const { refresh_token: rotated } = data;
    const response = NextResponse.json({ access_token: data.access_token, expires_in: soon ? Math.min(Number(data.expires_in) || 3600, RECHECK_EXTRAS_S) : data.expires_in, ...grantedExtras('microsoft', data.scope) });
    // A new token, or one saved before encryption, is written back encrypted.
    if (rotated || opened.legacy) {
      response.cookies.set(RT_COOKIES.microsoft, sealSession('microsoft', rotated || refreshToken, opened.since), refreshCookieOptions(RT_MAX_AGE));
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Failed to refresh access token' }, { status: 500 });
  }
}
