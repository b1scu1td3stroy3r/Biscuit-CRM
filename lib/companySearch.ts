// lib/companySearch.ts
//
// Who may use Biscuit's Companies House key. Every visitor shares one allowance
// (600 requests in five minutes), so other sites, very long searches and one
// address asking again and again are turned away.

import { overLimit } from './rateLimit';

export const MAX_SEARCH = 160; // the longest company name Companies House allows
const PER_MINUTE = 60;

export function companySearchProblem(req: Request, name = 'companies-house', most = PER_MINUTE): { status: number; error: string } | null {
  const site = req.headers.get('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return { status: 403, error: 'Requests from other sites are not accepted.' };
  if ((new URL(req.url).searchParams.get('q') || '').length > MAX_SEARCH) return { status: 400, error: 'That search is too long.' };
  if (overLimit(req, name, most)) return { status: 429, error: 'That’s a lot of searches. Wait a minute, then try again.' };
  return null;
}
