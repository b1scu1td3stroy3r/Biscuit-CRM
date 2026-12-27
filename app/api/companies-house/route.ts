import { NextResponse } from 'next/server';
import { companySearchProblem } from '../../../lib/companySearch';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q');

  if (!q) {
    return NextResponse.json({ items: [] });
  }

  const refused = companySearchProblem(request);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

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

    const res = await fetch(`https://api.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(q)}`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`,
      },
    });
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
    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json({ error: 'Failed to query Companies House' }, { status: 500 });
  }
}
