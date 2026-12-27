import { NextRequest } from 'next/server';
import { overLimit } from '../../../../../lib/rateLimit';
import { appFor } from '../../../../../lib/hmrcApp';
import { applicationAccessToken, hmrcFetch, reply, sameOrigin } from '../../../../../lib/hmrcServer';

const PER_MINUTE = 5;

export const runtime = 'nodejs';

// Sandbox only: creates a fake VAT-registered business to sign in with.
// HMRC returns its Government Gateway user ID, password and VRN; these are
// test values that work only in the sandbox.
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return reply({ code: 'FORBIDDEN' }, 403);
  if (overLimit(req, 'hmrc-test-user', PER_MINUTE)) return reply({ code: 'TOO_MANY', message: 'Wait a minute, then try again.' }, 429);
  const app = appFor(req);
  if (!app) return reply({ code: 'NOT_CONFIGURED' }, 503);
  if (app.env !== 'sandbox') return reply({ code: 'SANDBOX_ONLY', message: 'Test businesses exist only in the HMRC sandbox.' }, 400);
  const token = await applicationAccessToken(app);
  if (!token) return reply({ code: 'HMRC_AUTH_FAILED', message: 'HMRC did not accept the client ID and secret.' }, 502);
  const { status, data } = await hmrcFetch(req, '/create-test-user/organisations', token, {
    method: 'POST',
    body: { serviceNames: ['mtd-vat'] },
  });
  if (status >= 300) return reply(data, status);
  const d = data as Record<string, any>;
  return reply({ userId: d.userId, password: d.password, vrn: d.vrn, organisationName: d.organisationDetails?.name }, 201);
}
