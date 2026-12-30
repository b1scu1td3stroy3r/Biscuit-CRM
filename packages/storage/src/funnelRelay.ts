// packages/storage/src/funnelRelay.ts
//
// The relay's side of funnels (funnels.ts). No scripts and no cookies, like the forms.
//
//   PUT, DELETE /funnels/<id>     Biscuit publishes or takes one down
//   GET /go/<id>                  the first page
//   GET /go/<id>/<page>           any other. A form page takes POST too
//   GET /go/<id>/out              the last page's button: counted, then sent on
//
// Each page's openings are added up a day at a time with the forms' (visits.ts),
// as "<funnel>.<page>". Where somebody came from goes along in the address, so
// nothing is kept about them.

import { CORS, hasPullToken, json } from './edgeWorkerRelay';
import { FormEnv, html, publicForm } from './formRelay';
import { cleanFunnel, OUT, PublicFunnel, renderStep, stepPath } from './funnels';
import { cleanFrom, countOpening, fromOf } from './visits';
import { FORM_ID, PublicForm, renderMessage } from './webForms';

export const MAX_FUNNELS = 20;
const MAX_POST = 64 * 1024;

/** Answers anything to do with funnels, or null if the request is for something else. */
export async function handleFunnelRequest(request: Request, env: FormEnv, now = Math.floor(Date.now() / 1000)): Promise<Response | null> {
  const url = new URL(request.url), [, area, id = '', page, extra] = url.pathname.split('/');
  if (area !== 'go' && area !== 'funnels') return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const kv = env.RELAY_KV;

  if (area === 'funnels') {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (!FORM_ID.test(id) || page !== undefined) return json({ error: 'Not found.' }, 404);
    if (request.method === 'DELETE') { await kv.delete(`funnel:${id}`); return json({ deleted: true }); }
    if (request.method !== 'PUT') return json({ error: 'Method not allowed.' }, 405);
    const text = await request.text();
    if (text.length > MAX_POST) return json({ error: 'Too large.' }, 413);
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return json({ error: 'Not a funnel.' }, 400); }
    const { funnel, problems } = cleanFunnel(raw);
    if (problems.length) return json({ error: problems.join(' ') }, 400);
    for (const [i, s] of funnel.steps.entries()) if (s.kind === 'form' && !(await kv.get(`form:${s.formId}`))) return json({ error: `The form on page ${i + 1} isn’t live. Publish it first.` }, 409);
    if (!(await kv.get(`funnel:${id}`)) && (await kv.list({ prefix: 'funnel:', limit: MAX_FUNNELS })).keys.length >= MAX_FUNNELS) return json({ error: `A relay can hold ${MAX_FUNNELS} funnels. Take one down first.` }, 409);
    await kv.put(`funnel:${id}`, JSON.stringify(funnel));
    return json({ published: true });
  }

  const gone = () => html(renderMessage('This page isn’t here any more', 'Please get in touch another way.'), 404, false);
  const saved = FORM_ID.test(id) && extra === undefined ? await kv.get(`funnel:${id}`) : null;
  if (!saved) return gone();
  const f = JSON.parse(saved) as PublicFunnel, last = f.steps[f.steps.length - 1];
  const from = cleanFrom(url.searchParams.get('w')) || fromOf(request, url);
  const count = (key: string) => countOpening(kv, request, `${id}.${key}`, from, now * 1000);

  if (page === OUT) {
    if (last.kind !== 'link') return gone();
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);
    await count(OUT);
    // Only ever to the address the business published, whatever's in this one.
    return new Response(null, { status: 302, headers: { Location: last.url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  const at = page ? f.steps.findIndex((s) => s.key === page) : 0;
  if (at < 0) return gone();
  const step = f.steps[at], after = f.steps[at + 1];

  if (step.kind === 'form') {
    if (request.method === 'GET') await count(step.key);
    return publicForm(request, env, now, url, step.formId, { funnel: id, from, next: after ? stepPath(id, after.key, from, true) : null });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);
  await count(step.key);
  // They've just sent the form before this one, so say it arrived.
  const before = f.steps[at - 1], form = url.searchParams.get('sent') === '1' && before?.kind === 'form' ? await kv.get(`form:${before.formId}`) : null;
  const next = step.kind === 'link' ? stepPath(id, OUT, from) : after ? stepPath(id, after.key, from) : null;
  return html(renderStep(f, step, next, form ? (JSON.parse(form) as PublicForm).thanks : ''), 200, false);
}
