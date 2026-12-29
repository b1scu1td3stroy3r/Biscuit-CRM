import { NextRequest } from 'next/server';
import { checkDateRange, HMRC_AT_COOKIE, normaliseVrn } from '../../../../../../lib/hmrcAuth';
import { askedFor } from '../../../../../../lib/askedFor';
import { hmrcFetch, reply, userAccessToken } from '../../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// VAT liabilities HMRC holds for the business, over a date range of up to a year.
export async function POST(req: NextRequest) {
  const q = await askedFor(req);
  const vrn = normaliseVrn(q.get('vrn') || '');
  if (!vrn) return reply({ code: 'VRN_INVALID', message: 'A VAT registration number is nine digits.' }, 400);
  const from = q.get('from');
  const to = q.get('to');
  const rangeProblem = checkDateRange(from, to);
  if (rangeProblem) return reply({ code: 'DATE_RANGE_INVALID', message: rangeProblem }, 400);
  const { token, updates, expired } = await userAccessToken(req);
  if (!token) return reply({ code: 'HMRC_SIGN_IN_REQUIRED', expired }, 401, updates);
  const { status, data } = await hmrcFetch(req, `/organisations/vat/${vrn}/liabilities?from=${from}&to=${to}`, token);
  if (status === 401) updates.push({ name: HMRC_AT_COOKIE, value: '', maxAge: 0 });
  // HMRC answers "nothing found" with 404 MATCHING_RESOURCE_NOT_FOUND; that just means none.
  if (status === 404 && (data as any)?.code === 'MATCHING_RESOURCE_NOT_FOUND') return reply({ liabilities: [] }, 200, updates);
  return reply(data, status, updates);
}
