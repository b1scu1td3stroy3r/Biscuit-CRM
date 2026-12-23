import { NextRequest } from 'next/server';
import { hmrcConfigured, isSandbox } from '../../../../../lib/hmrcAuth';
import { applicationAccessToken, hmrcFetch, reply } from '../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// Sandbox only: asks HMRC's Test Fraud Prevention Headers API to check the
// headers Biscuit would send with this request.
export async function GET(req: NextRequest) {
  if (!isSandbox()) return reply({ code: 'SANDBOX_ONLY' }, 400);
  if (!hmrcConfigured()) return reply({ code: 'NOT_CONFIGURED' }, 503);
  const token = await applicationAccessToken();
  if (!token) return reply({ code: 'HMRC_AUTH_FAILED' }, 502);
  const { status, data } = await hmrcFetch(req, '/test/fraud-prevention-headers/validate', token);
  return reply(data, status);
}
