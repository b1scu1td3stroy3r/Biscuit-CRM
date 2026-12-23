import { NextResponse } from 'next/server';
import { RT_COOKIES, refreshCookieOptions } from '../../../../lib/authCookies';

export const runtime = 'nodejs';

// Clears the server-side refresh-token cookies. The client cannot clear them
// itself (they are HttpOnly), so sign-out must call this endpoint.
// POST /api/auth/logout clears every provider; ?provider=microsoft or google clears one.
export async function POST(req: Request) {
  const provider = new URL(req.url).searchParams.get('provider') as keyof typeof RT_COOKIES | null;
  const response = NextResponse.json({ ok: true });
  const names = provider && RT_COOKIES[provider] ? [RT_COOKIES[provider]] : Object.values(RT_COOKIES);
  for (const name of names) {
    response.cookies.set(name, '', refreshCookieOptions(0));
  }
  return response;
}
