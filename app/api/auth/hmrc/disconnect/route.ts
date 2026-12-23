import { NextRequest } from 'next/server';
import { HMRC_AT_COOKIE, HMRC_RT_COOKIE } from '../../../../../lib/hmrcAuth';
import { reply, sameOrigin } from '../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// Forgets the HMRC tokens in this browser. The business can also withdraw
// Biscuit's authority from their HMRC online account.
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return reply({ code: 'FORBIDDEN' }, 403);
  return reply({ connected: false }, 200, [
    { name: HMRC_AT_COOKIE, value: '', maxAge: 0 },
    { name: HMRC_RT_COOKIE, value: '', maxAge: 0 },
  ]);
}
