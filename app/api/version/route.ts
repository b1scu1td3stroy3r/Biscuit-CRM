import { NextResponse } from 'next/server';
import { BUILD } from '../../../lib/build';

export const dynamic = 'force-dynamic';

/** The build that's live now. Biscuit is open source, so which commit it is isn't a secret. */
export function GET() {
  return NextResponse.json({ build: BUILD }, { headers: { 'Cache-Control': 'no-store' } });
}
