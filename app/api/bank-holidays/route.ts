import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

// UK bank holidays from gov.uk (free, official). Cached for a day.
export async function GET() {
  try {
    const res = await fetch('https://www.gov.uk/bank-holidays.json', { headers: { Accept: 'application/json' }, next: { revalidate: 86400 } });
    if (!res.ok) return NextResponse.json({ error: `gov.uk answered ${res.status}.` }, { status: 502 });
    return NextResponse.json(await res.json(), { headers: { 'Cache-Control': 'public, max-age=3600' } });
  } catch {
    return NextResponse.json({ error: 'Could not reach gov.uk.' }, { status: 502 });
  }
}
