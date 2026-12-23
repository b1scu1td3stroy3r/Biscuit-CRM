import { NextRequest } from 'next/server';
import { HMRC_AT_COOKIE, HMRC_RT_COOKIE, hmrcConfigured, isSandbox } from '../../../../../lib/hmrcAuth';
import { reply } from '../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// Whether HMRC is set up on the server and whether this browser has granted authority.
export async function GET(req: NextRequest) {
  const connected = Boolean(req.cookies.get(HMRC_RT_COOKIE)?.value || req.cookies.get(HMRC_AT_COOKIE)?.value);
  return reply({ configured: hmrcConfigured(), connected, sandbox: isSandbox() }, 200);
}
