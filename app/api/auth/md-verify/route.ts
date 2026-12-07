import { NextResponse } from 'next/server';
import { scryptSync, timingSafeEqual, createHmac } from 'crypto';

// scrypt is Node-only; make sure this route never runs on the Edge runtime.
export const runtime = 'nodejs';

// Best-effort, in-memory throttle. On serverless this resets per cold start and
// is per-instance, so it is a speed bump, not a guarantee — a shared store
// (Redis/Upstash) is the proper fix once one is available.
const attempts = new Map<string, { count: number; first: number }>();
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.first > WINDOW_MS) {
    attempts.set(ip, { count: 1, first: now });
    return false;
  }
  rec.count += 1;
  return rec.count > MAX_ATTEMPTS;
}

export async function POST(req: Request) {
  try {
    const ip =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (rateLimited(ip)) {
      return NextResponse.json(
        { ok: false, error: 'Too many attempts. Try again shortly.' },
        { status: 429 }
      );
    }

    const { pin } = await req.json();

    const stored = process.env.MD_PASSCODE_HASH;
    const sessionSecret = process.env.MD_SESSION_SECRET;

    // Fail closed if the server is not configured.
    if (!stored || !sessionSecret) {
      return NextResponse.json(
        { ok: false, error: 'MD passcode is not configured on the server.' },
        { status: 500 }
      );
    }
    if (typeof pin !== 'string' || pin.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Passcode required.' },
        { status: 400 }
      );
    }

    // Stored format: "<saltHex>$<hashHex>" produced by scripts/generate-md-hash.mjs
    const [salt, expectedHex] = stored.split('$');
    if (!salt || !expectedHex) {
      return NextResponse.json(
        { ok: false, error: 'MD passcode is misconfigured on the server.' },
        { status: 500 }
      );
    }

    const derived = scryptSync(pin, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    const match =
      derived.length === expected.length && timingSafeEqual(derived, expected);

    if (!match) {
      // Generic body — do not reveal whether the passcode or the config was wrong.
      return NextResponse.json({ ok: false }, { status: 401 });
    }

    // Issue a short-lived, signed grant so the client holds a verifiable token
    // rather than a boolean it can flip. Server-side sensitive operations should
    // verify this grant's HMAC before acting (follow-up work).
    const exp = Date.now() + 15 * 60_000; // 15 minutes
    const payload = `md:${exp}`;
    const sig = createHmac('sha256', sessionSecret).update(payload).digest('hex');
    const grant = `${Buffer.from(payload).toString('base64url')}.${sig}`;

    return NextResponse.json({ ok: true, grant, expiresAt: exp });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Verification failed.' },
      { status: 500 }
    );
  }
}
