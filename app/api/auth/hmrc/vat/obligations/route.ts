import { NextRequest } from 'next/server';
import { HMRC_AT_COOKIE, normaliseVrn } from '../../../../../../lib/hmrcAuth';
import { hmrcFetch, reply, userAccessToken } from '../../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// VAT periods for a business. Open ones by default; pass from and to (up to a
// year apart) to include fulfilled periods.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const vrn = normaliseVrn(q.get('vrn') || '');
  if (!vrn) return reply({ code: 'VRN_INVALID', message: 'A VAT registration number is nine digits.' }, 400);
  const { token, updates, expired } = await userAccessToken(req);
  if (!token) return reply({ code: 'HMRC_SIGN_IN_REQUIRED', expired }, 401, updates);

  const params = new URLSearchParams();
  const from = q.get('from');
  const to = q.get('to');
  if (from && to && DATE.test(from) && DATE.test(to)) {
    params.set('from', from);
    params.set('to', to);
  } else {
    params.set('status', 'O');
  }
  const scenario = q.get('scenario');
  const extraHeaders = scenario && /^[A-Z_]{1,64}$/.test(scenario) ? { 'Gov-Test-Scenario': scenario } : undefined;
  const { status, data } = await hmrcFetch(req, `/organisations/vat/${vrn}/obligations?${params}`, token, { extraHeaders });
  // An access token HMRC no longer accepts is dropped, so the next call refreshes it.
  if (status === 401) updates.push({ name: HMRC_AT_COOKIE, value: '', maxAge: 0 });
  return reply(data, status, updates);
}
