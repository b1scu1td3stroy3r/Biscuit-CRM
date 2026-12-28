// packages/storage/src/bookingRelay.ts
//
// The relay's side of the meeting scheduler. Like the forms, no scripts.
//
//   GET /b/<form>                 days and times still free
//   GET, POST /b/<form>?at=<ms>   the visitor's details, then booked
//   GET /b/<form>/<ref>           their booking, with a calendar file
//   POST /b/<form>/<ref>          they cancel it
//   PUT /forms/<form>/busy        Biscuit says when the calendar's busy: times only, never what they are
//
// A booking joins the enquiries for Biscuit to collect. All that stays here is
// its time, so it can't be booked twice.

import { cleanBooking, calendarFile, Booking, dayAt, freeTimes, sayDay, sayTime, Span } from './booking';
import { cleanClock, Clock, sayZone, zoneOf } from './country';
import { EVENT_TTL_SECONDS, hasPullToken, hmacHex, json, newEventId, openEvent, sealEvent, timingSafeEqualStr } from './edgeWorkerRelay';
import { addressKey, DAY, FormEnv, html, newToken, PER_ADDRESS, PER_ADDRESS_SECONDS, PER_FORM_DAY, tokenState } from './formRelay';
import { checkAnswers, esc, FORM_ID, FormField, line, PublicForm, renderForm, renderMessage, shell, STANDARD_FIELDS, Submission } from './webForms';
import { cleanFrom, countOpening, fromOf } from './visits';

/** A day, so one person can't fill the week. */
export const PER_EMAIL_DAY = 3;
const REF = /^([0-9a-z]{13}-[0-9a-f-]{36})\.([0-9a-f]{64})$/;
/** What a visitor is asked. Not the form's own questions, which may not suit a meeting. */
const FIELDS: FormField[] = [...STANDARD_FIELDS.filter((f) => ['name', 'email', 'phone', 'company'].includes(f.key)), { key: 'message', label: 'What would you like to talk about?', type: 'long', required: false }];

interface Kept extends Clock { form: string; start: number; end: number }

async function spans(env: FormEnv, form: string): Promise<Span[]> {
  const { keys } = await env.RELAY_KV.list({ prefix: `bk:${form}:`, limit: 1000 });
  return keys.map((k) => { const [, , s, e] = k.name.split(':'); return [Number(s), Number(e)]; });
}
/** Null when the calendar is meant to be checked, but there's no recent list to check. */
async function busyTimes(env: FormEnv, form: string, b: Booking): Promise<Span[] | null> {
  if (!b.calendar) return [];
  const v = await env.RELAY_KV.get(`busy:${form}`);
  return v ? JSON.parse((await openEvent(env.STORAGE_KEY, JSON.parse(v))).body) : null;
}

/** Answers anything to do with bookings, or null if the request is for something else. */
export async function handleBookingRequest(request: Request, env: FormEnv, now = Date.now()): Promise<Response | null> {
  const url = new URL(request.url), kv = env.RELAY_KV, key = env.STORAGE_KEY, secs = Math.floor(now / 1000);
  const [, area, id = '', what, extra] = url.pathname.split('/');
  if (extra !== undefined || !(area === 'b' || (area === 'forms' && what === 'busy'))) return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !key) return json({ error: 'Relay is not configured.' }, 503);

  if (area === 'forms') {
    if (request.method === 'OPTIONS') return null; // answered with the rest of /forms
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (request.method !== 'PUT' || !FORM_ID.test(id)) return json({ error: 'Not found.' }, 404);
    const text = await request.text();
    let raw: any;
    try { raw = text.length < 64_000 ? JSON.parse(text) : null; } catch {}
    if (!Array.isArray(raw?.busy)) return json({ error: 'Not a list of times.' }, 400);
    const busy = raw.busy.slice(0, 1000).filter((x: any) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[1] > x[0]).map((x: any) => [x[0], x[1]]);
    await kv.put(`busy:${id}`, JSON.stringify(await sealEvent(key, { id: `busy-${id}`, source: 'busy', receivedAt: '', body: JSON.stringify(busy) })), { expirationTtl: EVENT_TTL_SECONDS });
    return json({ saved: busy.length });
  }

  const embed = url.searchParams.get('embed') === '1', q = embed ? '&embed=1' : '';
  const saved = FORM_ID.test(id) ? await kv.get(`form:${id}`) : null;
  const form = saved ? (JSON.parse(saved) as PublicForm) : null;
  const booking = form && cleanBooking(form.booking, line).booking;
  const c: Clock = booking ?? {}, zoneName = sayZone(zoneOf(c));
  const say = (title: string, text: string, status: number, more = '') => html(renderMessage(title, text, form?.colour, embed, more), status, embed);

  // Somebody's own booking still opens if the page it came from has gone.
  if (what !== undefined) {
    const m = what.match(REF);
    if (!m || !timingSafeEqualStr(m[2], await hmacHex(key, `booking|${m[1]}`))) return say('That link isn’t right', 'Check you have all of it.', 404);
    const text = await kv.get(`br:${m[1]}`), kept = text ? (JSON.parse(text) as Kept) : null;
    if (!kept || kept.form !== id) return say('This booking has gone', 'It was cancelled, or it’s in the past.', 404);
    const who = form?.business || 'Meeting', where = booking?.where || '';
    const when = `${sayDay(kept.start, kept)}, ${sayTime(kept.start, kept)} to ${sayTime(kept.end, kept)} (${sayZone(zoneOf(kept))})`;
    if (url.searchParams.get('file') === '1') return new Response(calendarFile({ id: m[1], ...kept, title: `Meeting with ${who}`, where, now, link: `${url.origin}/b/${id}/${what}` }), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="meeting.ics"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    if (request.method === 'POST') {
      const event = { id: newEventId(now), source: 'booking', receivedAt: new Date(now).toISOString(), body: JSON.stringify({ form: id, cancel: m[1] }) };
      const sealed = JSON.stringify(await sealEvent(key, event));
      if (!(await kv.get(`br:${m[1]}`))) return say('This booking has gone', 'It was cancelled, or it’s in the past.', 404);
      await kv.delete(`br:${m[1]}`);
      await kv.delete(`bk:${id}:${kept.start}:${kept.end}`);
      await kv.put(`fm:${event.id}`, sealed, { expirationTtl: EVENT_TTL_SECONDS });
      return say('Your booking is cancelled', 'Thanks for letting us know.', 200, form?.booking ? `<p><a href="/b/${id}?${q.slice(1)}">Choose another time</a></p>` : '');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);
    return say(url.searchParams.get('new') === '1' ? 'You’re booked in' : 'Your booking', `${when}\n${where}`, 200, `<p><a href="/b/${id}/${what}?file=1">Add it to your calendar</a></p><p>Keep this page’s address: it’s how you can cancel.</p><form method="post"><button type="submit" class="q">Cancel this booking</button></form>`);
  }

  // Where they came from goes along with them, so each visit is counted once.
  const seen = url.searchParams.has('w'), from = cleanFrom(url.searchParams.get('w')) || (seen ? 'direct' : fromOf(request, url)), w = `&w=${encodeURIComponent(from)}`;
  if (!form || !booking) return say('This booking page isn’t here any more', 'Please get in touch another way.', 404);
  const busy = await busyTimes(env, id, booking);
  if (!busy) return say('We can’t take bookings here right now', 'Send us a message instead, and we’ll find a time.', 503, `<p><a href="/f/${id}?${(q + w).slice(1)}">Send a message</a></p>`);
  const free = async () => freeTimes(booking, now, await spans(env, id), busy);

  const at = Number(url.searchParams.get('at'));
  if (!url.searchParams.has('at')) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);
    if (!seen) await countOpening(kv, request, id, from, now);
    return html(renderTimes(form, booking, id, await free(), { embed, from, gone: url.searchParams.get('gone') === '1' }), 200, embed);
  }
  // Only times that are really offered: anything else goes back to the list.
  const gone = () => Response.redirect(`${url.origin}/b/${id}?gone=1${q}${w}`, 303);
  if (!(await free()).includes(at)) return gone();
  const page: PublicForm = { ...form, title: `${sayDay(at, c)}, ${sayTime(at, c)}`, intro: `${booking.minutes} minutes, ${zoneName}. ${booking.where}`, points: [], fields: FIELDS, button: 'Book this time', marketing: '' };
  const scope = `book|${id}|${at}`, back = `<p><a href="/b/${id}?${(q + w).slice(1)}">Choose a different time</a></p>`;
  if (request.method === 'GET' || request.method === 'HEAD') return html(renderForm(page, { embed, from, heading: true, after: back, token: await newToken(key, scope, secs) }), 200, embed);
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const body = await request.arrayBuffer();
  if (body.byteLength > 32_768) return say('That was too long', 'Please go back and shorten your message.', 413);
  const sent = new URLSearchParams(new TextDecoder().decode(body));
  if (sent.get('website')) return say('You’re booked in', 'See you then.', 200); // a bot: let it think it worked
  const { answers, errors } = checkAnswers(page, (k) => sent.get(`q_${k}`));
  const token = sent.get('token') || '', state = await tokenState(key, scope, token, secs);
  if (state !== 'ok' || Object.keys(errors).length) {
    const values = Object.fromEntries(FIELDS.map((f) => [f.key, (sent.get(`q_${f.key}`) || '').slice(0, 4000)]));
    return html(renderForm(page, { embed, from, heading: true, after: back, token: await newToken(key, scope, secs), values, errors, notice: Object.keys(errors).length ? undefined : 'Please check your answers and press the button once more.' }), 400, embed);
  }
  const email = answers.find((a) => a.key === 'email')!.value.toLowerCase();
  if ((await kv.bump(await addressKey(request, key), PER_ADDRESS_SECONDS)) > PER_ADDRESS || (await kv.bump(`bem:${(await hmacHex(key, `booker|${id}|${email}`)).slice(0, 32)}`, DAY)) > PER_EMAIL_DAY) return say('That’s a lot of bookings', 'You’ve booked several times today. This one wasn’t booked. Please get in touch if you need more.', 429);
  if ((await kv.bump(`fday:${id}`, DAY)) > PER_FORM_DAY) return say('We can’t take bookings here right now', 'Please get in touch another way, or try again tomorrow.', 503);

  const event = { id: newEventId(now), source: 'booking', receivedAt: new Date(now).toISOString(), body: '' };
  const start = at, end = at + booking.minutes * 60_000, ref = `${event.id}.${await hmacHex(key, `booking|${event.id}`)}`;
  const submission: Submission = { form: id, answers, marketing: '', booking: { start: new Date(start).toISOString(), end: new Date(end).toISOString(), where: booking.where, link: `${url.origin}/b/${id}/${ref}` }, from };
  const sealed = JSON.stringify(await sealEvent(key, { ...event, body: JSON.stringify(submission) }));
  const ttl = Math.ceil((end - now) / 1000) + DAY;
  // The slow part is done, so nothing can come between taking the time and keeping it. A second person, or a second press, is told it's gone.
  if ((await kv.bump(`bt:${id}:${start}`, 30)) > 1 || !(await free()).includes(at)) return gone();
  await kv.put(`bk:${id}:${start}:${end}`, '1', { expirationTtl: ttl });
  await kv.put(`br:${event.id}`, JSON.stringify({ form: id, start, end, ...cleanClock(booking) } satisfies Kept), { expirationTtl: ttl });
  await kv.put(`fm:${event.id}`, sealed, { expirationTtl: EVENT_TTL_SECONDS });
  return Response.redirect(`${url.origin}/b/${id}/${ref}?new=1${q}`, 303);
}

/** Every free time as a link, a day at a time. */
export function renderTimes(form: PublicForm, b: Booking, id: string, free: number[], o: { embed: boolean; gone?: boolean; from?: string }): string {
  const days = new Map<string, number[]>();
  for (const t of free) { const day = dayAt(t, zoneOf(b)); days.set(day, [...(days.get(day) || []), t]); }
  const q = `${o.embed ? '&amp;embed=1' : ''}&amp;w=${encodeURIComponent(o.from || 'direct')}`;
  const list = [...days].map(([, times], i) => `<details${i === 0 ? ' open' : ''}><summary>${sayDay(times[0], b)}<span class="o"> · ${times.length} free</span></summary><p class="ts">${times.map((t) => `<a class="ti" href="/b/${id}?at=${t}${q}" aria-label="${sayDay(t, b)}, ${sayTime(t, b)}">${sayTime(t, b)}</a>`).join('')}</p></details>`).join('');
  return shell(`Book a time | ${form.business}`, form.colour, o.embed, `<div class="card"><h1>Book a time with ${esc(form.business)}</h1><p>${b.minutes} minutes. ${esc(b.where)}. Times are ${esc(sayZone(zoneOf(b)))}.</p>${o.gone ? '<p class="n" role="alert">That time has just gone. Please choose another.</p>' : ''}${list || `<p>There are no free times in the next ${b.aheadDays} days. <a href="/f/${id}?${q.slice(5)}">Send us a message</a> and we’ll find one.</p>`}</div>`);
}
