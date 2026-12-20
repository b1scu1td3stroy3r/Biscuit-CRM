import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q');

  if (!q) {
    return NextResponse.json({ items: [] });
  }

  try {
    const apiKey = process.env.COMPANIES_HOUSE_API_KEY || '';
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
      return NextResponse.json({ error: `Companies House returned an error (${res.status}).` }, { status: 502 });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json({ error: 'Failed to query Companies House' }, { status: 500 });
  }
}
