import { NextRequest, NextResponse } from 'next/server';
import { parseRate } from '../../../lib/fx';

export const runtime = 'nodejs';

// What one unit of a currency is worth in another (pounds, unless `to` says) on a date, from Frankfurter (central-bank
// reference rates, free, no key). Only currency codes and a date are sent: no
// business data leaves the browser. People can always type their own rate.
const CODE = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest) {
  const from = (req.nextUrl.searchParams.get('from') || '').toUpperCase();
  const date = req.nextUrl.searchParams.get('date') || '';
  const to = (req.nextUrl.searchParams.get('to') || 'GBP').toUpperCase();
  if (!CODE.test(from) || !CODE.test(to)) return NextResponse.json({ error: 'Give a three-letter currency code.' }, { status: 400 });
  if (date && !DATE.test(date)) return NextResponse.json({ error: 'Give the date as YYYY-MM-DD.' }, { status: 400 });
  if (from === to) return NextResponse.json({ from, rate: 1, date: date || null, source: 'fixed' });
  const url = new URL('https://api.frankfurter.dev/v2/rates');
  url.searchParams.set('base', from);
  url.searchParams.set('quotes', to);
  if (date) url.searchParams.set('date', date);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, next: { revalidate: 3600 } });
    if (!res.ok) return NextResponse.json({ error: `The rate service answered ${res.status}. Type the rate in instead.` }, { status: 502 });
    const body = await res.json();
    const rate = parseRate(body, from, to);
    if (!rate) return NextResponse.json({ error: `No ${to} rate for ${from}. Type the rate in instead.` }, { status: 404 });
    return NextResponse.json({ from, rate, date: date || null, source: 'Frankfurter (central bank reference rates)' });
  } catch {
    return NextResponse.json({ error: 'Could not reach the rate service. Type the rate in instead.' }, { status: 502 });
  }
}
