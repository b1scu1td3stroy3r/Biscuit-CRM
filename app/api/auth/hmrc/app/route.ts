import { NextRequest, NextResponse } from 'next/server';
import { HMRC_AT_COOKIE, HMRC_RT_COOKIE, redirectUri, tokenCookieOptions } from '../../../../../lib/hmrcAuth';
import { appFor, clearOwnApp, credentialProblem, describeApp, filingOn, HMRC_APP_COOKIE, readOwnApp, saveOwnApp, sharedApp, testCredentials } from '../../../../../lib/hmrcApp';
import { sameOrigin } from '../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// Tokens belong to one HMRC application, so switching application means granting authority again.
function forgetTokens(res: NextResponse) {
  for (const name of [HMRC_AT_COOKIE, HMRC_RT_COOKIE]) res.cookies.set(name, '', tokenCookieOptions(0));
}

/** Which HMRC application this browser uses, and the return address the business must register with it. */
export async function GET(req: NextRequest) {
  const own = readOwnApp(req);
  const res = NextResponse.json({
    app: describeApp(appFor(req)),
    sharedAvailable: Boolean(sharedApp()),
    redirectUri: redirectUri(req.nextUrl.origin),
  }, noStore);
  if (!own && req.cookies.get(HMRC_APP_COOKIE)?.value) clearOwnApp(res);
  return res;
}

/** Connects the business's own HMRC application, after HMRC has accepted its credentials. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403, ...noStore });
  if (!filingOn()) return NextResponse.json({ error: 'Sending returns to HMRC is switched off here.' }, { status: 404, ...noStore });
  const input = await req.json().catch(() => null);
  const clientId = String(input?.clientId ?? '').trim();
  const clientSecret = String(input?.clientSecret ?? '').trim();
  const env = String(input?.env ?? '');
  const problem = credentialProblem(clientId, clientSecret, env) ?? (await testCredentials({ clientId, clientSecret, env: env as 'sandbox' | 'production' }));
  if (problem) return NextResponse.json({ error: problem }, { status: 400, ...noStore });
  const app = { clientId, clientSecret, env: env as 'sandbox' | 'production' };
  const res = NextResponse.json({ app: describeApp({ ...app, own: true }) }, noStore);
  if (!saveOwnApp(res, app)) return NextResponse.json({ error: 'This server can’t encrypt the secret, so it wasn’t saved. Set TOKEN_ENCRYPTION_KEY.' }, { status: 503, ...noStore });
  forgetTokens(res);
  return res;
}

/** Back to Biscuit's own application. */
export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403, ...noStore });
  const res = NextResponse.json({ app: describeApp(sharedApp()) }, noStore);
  clearOwnApp(res);
  forgetTokens(res);
  return res;
}
