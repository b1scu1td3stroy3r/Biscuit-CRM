import { NextRequest } from 'next/server';
import { checkDateRange, HMRC_AT_COOKIE, normaliseVrn } from '../../../../../../lib/hmrcAuth';
import { askedFor } from '../../../../../../lib/askedFor';
import { hmrcFetch, reply, userAccessToken } from '../../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// VAT periods for a business. Open ones by default; pass from and to (up to a
// year apart) to include fulfilled periods.
export async function POST(req: NextRequest) {
  const q = await askedFor(req);
  const vrn = normaliseVrn(q.get('vrn') || '');
  if (!vrn) return reply({ code: 'VRN_INVALID', message: 'A VAT registration number is nine digits.' }, 400);
  const { token, updates, expired } = await userAccessToken(req);
  if (!token) return reply({ code: 'HMRC_SIGN_IN_REQUIRED', expired }, 401, updates);

  const params = new URLSearchParams();
  const from = q.get('from');
  const to = q.get('to');
  if (from || to) {
    const rangeProblem = checkDateRange(from, to, new Date(Date.now() + 366 * 86400000));
    if (rangeProblem) return reply({ code: 'DATE_RANGE_INVALID', message: rangeProblem }, 400);
    params.set('from', from!);
    params.set('to', to!);
  } else {
    params.set('status', 'O');
  }
  const scenario = q.get('scenario');
  const extraHeaders = scenario && /^[A-Z_]{1,64}$/.test(scenario) ? { 'Gov-Test-Scenario': scenario } : undefined;
  const { status, data } = await hmrcFetch(req, `/organisations/vat/${vrn}/obligations?${params}`, token, { extraHeaders });
  // An access token HMRC no longer accepts is dropped, so the next call refreshes it.
  if (status === 401) updates.push({ name: HMRC_AT_COOKIE, value: '', maxAge: 0 });
  if (status === 404 && (data as any)?.code === 'MATCHING_RESOURCE_NOT_FOUND') return reply({ obligations: [] }, 200, updates);
  return reply(data, status, updates);
}
