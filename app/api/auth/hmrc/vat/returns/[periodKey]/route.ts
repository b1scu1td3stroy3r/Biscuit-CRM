import { NextRequest } from 'next/server';
import { HMRC_AT_COOKIE, isPeriodKey, normaliseVrn } from '../../../../../../../lib/hmrcAuth';
import { askedFor } from '../../../../../../../lib/askedFor';
import { hmrcFetch, reply, userAccessToken } from '../../../../../../../lib/hmrcServer';

export const runtime = 'nodejs';

// A VAT return already submitted for a period, as HMRC holds it.
export async function POST(req: NextRequest, ctx: { params: Promise<{ periodKey: string }> }) {
  const { periodKey } = await ctx.params;
  const vrn = normaliseVrn((await askedFor(req)).get('vrn') || '');
  if (!vrn) return reply({ code: 'VRN_INVALID', message: 'A VAT registration number is nine digits.' }, 400);
  if (!isPeriodKey(periodKey)) return reply({ code: 'PERIOD_KEY_INVALID', message: 'The period key must be four characters.' }, 400);
  const { token, updates, expired } = await userAccessToken(req);
  if (!token) return reply({ code: 'HMRC_SIGN_IN_REQUIRED', expired }, 401, updates);
  const { status, data } = await hmrcFetch(req, `/organisations/vat/${vrn}/returns/${encodeURIComponent(periodKey)}`, token);
  if (status === 401) updates.push({ name: HMRC_AT_COOKIE, value: '', maxAge: 0 });
  return reply(data, status, updates);
}
