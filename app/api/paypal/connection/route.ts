import { NextRequest, NextResponse } from 'next/server';
import { clearPayPal, describePayPal, PAYPAL_COOKIE, paypalPass, paypalProblem, readPayPal, savePayPal } from '../../../../lib/paypalAccount';

export const runtime = 'nodejs';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// The business's own PayPal app, connected in this browser (lib/paypalAccount.ts).
export async function GET(req: NextRequest) {
  const account = readPayPal(req);
  const res = NextResponse.json(describePayPal(account), noStore);
  // A cookie that can't be read (tampered, or the encryption key changed) is no use to anyone.
  if (!account && req.cookies.get(PAYPAL_COOKIE)?.value) clearPayPal(res);
  return res;
}

export async function POST(req: NextRequest) {
  const input = await req.json().catch(() => null);
  const account = { clientId: String(input?.clientId ?? '').trim(), secret: String(input?.secret ?? '').trim(), mode: input?.mode };
  const problem = paypalProblem(account);
  if (problem) return NextResponse.json({ error: problem }, { status: 400, ...noStore });
  const tried = await paypalPass(account);
  if ('problem' in tried) return NextResponse.json({ error: tried.problem }, { status: 400, ...noStore });
  const res = NextResponse.json(describePayPal(account), noStore);
  if (!savePayPal(res, account)) return NextResponse.json({ error: 'This server can’t encrypt the secret, so it wasn’t saved. Set TOKEN_ENCRYPTION_KEY.' }, { status: 503, ...noStore });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ connected: false }, noStore);
  clearPayPal(res);
  return res;
}
