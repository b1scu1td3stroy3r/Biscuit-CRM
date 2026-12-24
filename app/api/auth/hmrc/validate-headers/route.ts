import { NextRequest } from 'next/server';
import { appFor } from '../../../../../lib/hmrcApp';
import { applicationAccessToken, hmrcFetch, reply } from '../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// Sandbox only: asks HMRC's Test Fraud Prevention Headers API to check the
// headers Biscuit would send with this request.
export async function GET(req: NextRequest) {
  const app = appFor(req);
  if (!app) return reply({ code: 'NOT_CONFIGURED' }, 503);
  if (app.env !== 'sandbox') return reply({ code: 'SANDBOX_ONLY' }, 400);
  const token = await applicationAccessToken(app);
  if (!token) return reply({ code: 'HMRC_AUTH_FAILED' }, 502);
  const { status, data } = await hmrcFetch(req, '/test/fraud-prevention-headers/validate', token);
  return reply(data, status);
}
