import { NextRequest } from 'next/server';
import { HMRC_AT_COOKIE, normaliseVrn } from '../../../../../../lib/hmrcAuth';
import { hmrcFetch, reply, sameOrigin, userAccessToken } from '../../../../../../lib/hmrcServer';
import { checkHmrcReturnBody } from '../../../../../../packages/storage/src/hmrcVat';

export const runtime = 'nodejs';

// Submits a 9-box VAT return. The body is checked against HMRC's rules here
// as well as in the browser, and must carry the business's declaration.
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return reply({ code: 'FORBIDDEN' }, 403);
  const input = await req.json().catch(() => null);
  const vrn = normaliseVrn(input?.vrn || '');
  if (!vrn) return reply({ code: 'VRN_INVALID', message: 'A VAT registration number is nine digits.' }, 400);
  const problems = checkHmrcReturnBody(input?.return);
  if (problems.length) return reply({ code: 'RETURN_INVALID', message: problems.join(' ') }, 400);
  if (input.return.finalised !== true) return reply({ code: 'NOT_DECLARED', message: 'The declaration must be confirmed before submitting.' }, 400);

  const { token, updates, expired } = await userAccessToken(req);
  if (!token) return reply({ code: 'HMRC_SIGN_IN_REQUIRED', expired }, 401, updates);
  const { status, data } = await hmrcFetch(req, `/organisations/vat/${vrn}/returns`, token, { method: 'POST', body: input.return });
  // An access token HMRC no longer accepts is dropped, so the next call refreshes it.
  if (status === 401) updates.push({ name: HMRC_AT_COOKIE, value: '', maxAge: 0 });
  return reply(data, status, updates);
}
