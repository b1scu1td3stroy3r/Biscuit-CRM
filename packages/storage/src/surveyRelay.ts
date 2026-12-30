// packages/storage/src/surveyRelay.ts
//
// The relay's side of customer surveys. No scripts, like the forms.
//
//   PUT, DELETE /surveys/<id>     Biscuit publishes or takes down a survey
//   GET, POST /s/<id>/<ref>       one customer's link: the page, then their answers
//                                 or, for staff, one link they all use
//
// A link only works if Biscuit signed it, once, for 60 days. Email scanners open
// links by themselves, so opening one never counts as an answer. Answers join
// the enquiries, encrypted, for Biscuit to collect.

import { CORS, EVENT_TTL_SECONDS, hasPullToken, json, newEventId, sealEvent } from './edgeWorkerRelay';
import { FormEnv, html } from './formRelay';
import { checkReply, cleanSurvey, LINK_DAYS, openRef, PublicSurvey, renderSurvey, StaffReply, SurveyReply } from './surveys';
import { FORM_ID, renderMessage } from './webForms';

export const MAX_SURVEYS = 20;
/** One link's shared by all the staff, so it can be used again and again. This stops it filling the store. */
export const MAX_STAFF = 500;
const MAX_POST = 32 * 1024;

/** Answers anything to do with surveys, or null if the request is for something else. */
export async function handleSurveyRequest(request: Request, env: FormEnv, now = Date.now()): Promise<Response | null> {
  const [, area, id = '', ref, extra] = new URL(request.url).pathname.split('/');
  if (area !== 's' && area !== 'surveys') return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const kv = env.RELAY_KV;

  if (area === 'surveys') {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (!FORM_ID.test(id) || ref !== undefined) return json({ error: 'Not found.' }, 404);
    if (request.method === 'DELETE') { await kv.delete(`survey:${id}`); await kv.delete(`sstaff:${id}`); return json({ deleted: true }); }
    if (request.method !== 'PUT') return json({ error: 'Method not allowed.' }, 405);
    const text = await request.text();
    if (text.length > MAX_POST) return json({ error: 'Too large.' }, 413);
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return json({ error: 'Not a survey.' }, 400); }
    const { survey, problems } = cleanSurvey(raw);
    if (problems.length) return json({ error: problems.join(' ') }, 400);
    if (!(await kv.get(`survey:${id}`)) && (await kv.list({ prefix: 'survey:', limit: MAX_SURVEYS })).keys.length >= MAX_SURVEYS) return json({ error: `A relay can hold ${MAX_SURVEYS} surveys. Take one down first.` }, 409);
    await kv.put(`survey:${id}`, JSON.stringify(survey));
    return json({ published: true, ...(survey.staff ? { staff: true } : {}) });
  }

  const say = (title: string, text: string, status: number, colour?: string) => html(renderMessage(title, text, colour), status, false);
  const invite = extra === undefined ? await openRef(env.STORAGE_KEY, id, ref || '', now) : null;
  if (!invite) return say('This link doesn’t work', 'Check you have all of it. Links stop working after a while.', 404);
  const saved = await kv.get(`survey:${id}`);
  if (!saved) return say('This survey has finished', 'Thanks for your interest.', 404);
  const survey = JSON.parse(saved) as PublicSurvey, done = `sdone:${invite}`;
  const thanks = () => say('Thank you', survey.thanks, 200, survey.colour);
  if (request.method === 'GET' || request.method === 'HEAD') return (await kv.get(done)) ? say('We have your answers', 'You’ve already filled this in. Thank you.', 200, survey.colour) : html(renderSurvey(survey), 200, false);
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  if (Number(request.headers.get('content-length') || 0) > MAX_POST) return say('That was too long', 'Please go back and shorten your answers.', 413, survey.colour);
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_POST) return say('That was too long', 'Please go back and shorten your answers.', 413, survey.colour);
  const sent = new URLSearchParams(new TextDecoder().decode(body));
  const reply = checkReply(survey, (k) => sent.get(k));
  if (!reply) return html(renderSurvey(survey, { error: true, values: Object.fromEntries(survey.questions.map((q) => [`q_${q.key}`, (sent.get(`q_${q.key}`) || '').slice(0, 2000)])) }), 400, false);
  if (survey.staff) {
    if ((await kv.bump(`sstaff:${id}`, LINK_DAYS * 86_400)) > MAX_STAFF) return say('This survey is full', 'Tell whoever sent it to you.', 409, survey.colour);
    // The day is all that's said about when. Biscuit doesn't keep even that.
    const e = { id: newEventId(now), source: 'survey', receivedAt: `${new Date(now).toISOString().slice(0, 10)}T00:00:00.000Z`, body: JSON.stringify({ staff: id, id: crypto.randomUUID(), ...reply } satisfies StaffReply) };
    await kv.put(`fm:${e.id}`, JSON.stringify(await sealEvent(env.STORAGE_KEY, e)), { expirationTtl: EVENT_TTL_SECONDS });
    return thanks();
  }
  const event = { id: newEventId(now), source: 'survey', receivedAt: new Date(now).toISOString(), body: JSON.stringify({ survey: id, invite, ...reply } satisfies SurveyReply) };
  const sealed = JSON.stringify(await sealEvent(env.STORAGE_KEY, event));
  // The slow part is done. The first answers count; pressing Send twice sends one.
  if ((await kv.bump(done, LINK_DAYS * 86_400)) > 1) return thanks();
  await kv.put(`fm:${event.id}`, sealed, { expirationTtl: EVENT_TTL_SECONDS });
  return thanks();
}
