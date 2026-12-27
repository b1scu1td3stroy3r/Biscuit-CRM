import { NextRequest, NextResponse } from 'next/server';
import { clearAccount, describeAccount, keyProblem, readAccount, saveAccount, STRIPE_COOKIE, testKey } from '../../../../lib/stripeAccount';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// The business's own Stripe account, connected in this browser (lib/stripeAccount.ts).
export async function GET(req: NextRequest) {
  const account = readAccount(req);
  const res = NextResponse.json(describeAccount(account), noStore);
  // A cookie that can't be read (tampered, or the encryption key changed) is no use to anyone.
  if (!account && req.cookies.get(STRIPE_COOKIE)?.value) clearAccount(res);
  return res;
}

export async function POST(req: NextRequest) {
  const input = await req.json().catch(() => null);
  const secretKey = String(input?.secretKey ?? '').trim();
  const publishableKey = String(input?.publishableKey ?? '').trim();
  const problem = keyProblem(secretKey, publishableKey) ?? (await testKey(secretKey));
  if (problem) return NextResponse.json({ error: problem }, { status: 400, ...noStore });
  const account = { secretKey, publishableKey, moto: input?.moto === true };
  const res = NextResponse.json(describeAccount(account), noStore);
  if (!saveAccount(res, account)) return NextResponse.json({ error: 'This server can’t encrypt the key, so it wasn’t saved. Set TOKEN_ENCRYPTION_KEY.' }, { status: 503, ...noStore });
  return res;
}

/** Phone payments on or off, without pasting the keys again. */
export async function PATCH(req: NextRequest) {
  const account = readAccount(req);
  if (!account) return NextResponse.json({ error: 'Connect your Stripe account first.' }, { status: 401, ...noStore });
  const input = await req.json().catch(() => null);
  if (typeof input?.moto !== 'boolean') return NextResponse.json({ error: 'Say whether phone payments are on or off.' }, { status: 400, ...noStore });
  const next = { ...account, moto: input.moto };
  const res = NextResponse.json(describeAccount(next), noStore);
  if (!saveAccount(res, next)) return NextResponse.json({ error: 'This server can’t encrypt the key, so nothing was changed.' }, { status: 503, ...noStore });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ connected: false }, noStore);
  clearAccount(res);
  return res;
}
