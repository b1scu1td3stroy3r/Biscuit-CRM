import { NextResponse } from 'next/server';
import { RT_COOKIES, refreshCookieOptions } from '../../../../lib/authCookies';

export const runtime = 'nodejs';

// Clears the server-side refresh-token cookies. The client cannot clear them
// itself (they are HttpOnly), so sign-out must call this endpoint.
export async function POST() {
  const response = NextResponse.json({ ok: true });
  for (const name of Object.values(RT_COOKIES)) {
    response.cookies.set(name, '', refreshCookieOptions(0));
  }
  return response;
}
