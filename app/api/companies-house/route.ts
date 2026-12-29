import { NextResponse } from 'next/server';
import { askedFor } from '../../../lib/askedFor';
import { companySearchProblem } from '../../../lib/companySearch';
import { cleanFinds, finderQuery, readFinder } from '../../../packages/storage/src/companyFinder';
import { cleanProfile, companyNumber } from '../../../packages/storage/src/companyFacts';

export async function POST(request: Request) {
  const searchParams = await askedFor(request);
  const q = searchParams.get('q');

  const asked = searchParams.get('number');
  const read = searchParams.has('find') ? readFinder(searchParams) : null;
  if (!q && asked === null && !read) {
    return NextResponse.json({ items: [] });
  }

  const refused = companySearchProblem(request, q);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  // Only ever a company number, so nothing typed can lead the request anywhere else.
  const number = asked === null ? null : companyNumber(asked);
  if (asked !== null && !number) return NextResponse.json({ error: 'That isn’t a company number.' }, { status: 400 });

  if (read && 'problem' in read) return NextResponse.json({ error: read.problem }, { status: 400 });
  const wanted = read && 'sic' in read ? read : null;

  try {
    // Trim and drop stray quotes: keys pasted into a dashboard often pick up a space or line break.
    // Also drop an accidental "Basic " prefix or trailing colon, both common when copying examples.
    const apiKey = (process.env.COMPANIES_HOUSE_API_KEY || '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/^Basic\s+/i, '')
      .replace(/:$/, '')
      .trim();
    if (!apiKey) {
      // Never invent results: a made-up "active" company could pass a credit check.
      return NextResponse.json(
        { error: 'Companies House lookup is not set up. Add COMPANIES_HOUSE_API_KEY to enable it.' },
        { status: 503 }
      );
    }

    const res = await fetch(`https://api.company-information.service.gov.uk/${wanted ? `advanced-search/companies?${finderQuery(wanted)}` : number ? `company/${encodeURIComponent(number)}` : `search/companies?q=${encodeURIComponent(q || '')}`}`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`,
      },
    });
    if (wanted && res.status === 404) return NextResponse.json({ found: [], total: 0 }); // how it says there are none
    if (number && res.status === 404) return NextResponse.json({ error: 'Companies House has no company with that number.' }, { status: 404 });
    if (res.status === 429) return NextResponse.json({ error: 'Companies House is busy. Try again in a few minutes.' }, { status: 429 });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      let message = '';
      try {
        const body = JSON.parse(detail);
        message = body?.error || body?.errors?.[0]?.error || '';
      } catch {
        message = '';
      }
      // The key's shape (never the key) helps whoever runs the server, so it goes in the log, not to visitors.
      const looksLikeKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(apiKey);
      if (res.status === 401 || res.status === 400) console.error(`[companies-house] ${res.status}: check COMPANIES_HOUSE_API_KEY is a live REST key. The saved one ${looksLikeKey ? 'has the usual format' : `is ${apiKey.length} characters and not in the 8-4-4-4-12 format`}.`);
      return NextResponse.json({ error: `Companies House returned an error (${res.status})${message ? `: ${String(message).slice(0, 200)}` : ''}.` }, { status: 502 });
    }
    const data = await res.json();
    if (wanted) return NextResponse.json(cleanFinds(data));
    if (!number) return NextResponse.json(data);
    const company = cleanProfile(data);
    return company ? NextResponse.json({ company }) : NextResponse.json({ error: 'Companies House sent something Biscuit CRM couldn’t read.' }, { status: 502 });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to query Companies House' }, { status: 500 });
  }
}
