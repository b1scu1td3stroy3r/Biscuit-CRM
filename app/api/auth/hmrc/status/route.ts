import { NextRequest } from 'next/server';
import { HMRC_AT_COOKIE, HMRC_RT_COOKIE } from '../../../../../lib/hmrcAuth';
import { appFor, describeApp, filingOn } from '../../../../../lib/hmrcApp';
import { reply } from '../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// Whether there's an HMRC application to use (the business's own, or Biscuit's)
// and whether this browser has granted authority.
export async function GET(req: NextRequest) {
  const app = appFor(req);
  const connected = Boolean(req.cookies.get(HMRC_RT_COOKIE)?.value || req.cookies.get(HMRC_AT_COOKIE)?.value);
  return reply({ filing: filingOn(), configured: Boolean(app), connected: connected && filingOn(), sandbox: app?.env !== 'production', app: describeApp(app) }, 200);
}
