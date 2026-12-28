// packages/storage/src/happeningRelay.ts
//
// The relay's side of events people book. No scripts, like the forms.
//
//   GET, POST /e/<event>              the event, then a booking
//   GET, POST /e/<event>/<ref>        someone's own booking: a calendar file, or cancel it
//   PUT, DELETE /happenings/<event>   Biscuit publishes, changes or takes down an event
//   GET, POST /happenings/<event>     Biscuit reads who's coming, or cancels it
//   PUT, POST, DELETE /happenings/<event>/<guest>   added by hand, given a place, taken off
//
// The relay has the real list, because it's the only place that sees every
// booking. Names are locked with the storage key; only how many places each has,
// and whether they're waiting, can be read here. It all goes 30 days after.

import { calendarFile } from './booking';
import { CORS, hasPullToken, hmacHex, json, newEventId, sealEvent, SealedEvent, timingSafeEqualStr } from './edgeWorkerRelay';
import { addressKey, DAY, FormEnv, FormStorage, html, newToken, PER_ADDRESS, PER_ADDRESS_SECONDS, PER_FORM_DAY, TOKEN_MAX_SECONDS, tokenState } from './formRelay';
import { bookingForm, cleanHappening, goodId, Held, howFull, MAX_EACH, MAX_HAPPENINGS, placeFor, placesOf, PublicHappening, renderBooking, sayWhen, taken } from './happenings';
import { checkAnswers, renderMessage } from './webForms';

export interface Row { key: string; value: string }
export interface HappeningStorage extends FormStorage {
  /** Reads everything under a prefix, and one other thing, and changes it, with nothing able to happen in between. */
  together<T>(prefix: string, work: (rows: Row[], also: string | null) => { set?: [key: string, value: string, ttlSeconds: number][]; drop?: string[]; out: T }, also?: string): Promise<T>;
}
export type HappeningEnv = Omit<FormEnv, 'RELAY_KV'> & { RELAY_KV: HappeningStorage };
export interface Kept extends Held { at: string; hand?: boolean; data: SealedEvent }

export const PER_EMAIL_DAY = 3;
const KEEP = 30 * DAY, MAX_POST = 32 * 1024, GUEST = /^[0-9a-z]{13}-[0-9a-f-]{36}$/;
const REF = /^([0-9a-z]{13}-[0-9a-f-]{36})\.([0-9a-f]{64})$/;
/** The end of someone's own link. Biscuit can make it too, for the emails. */
export const guestSeal = (storageKey: string, event: string, guest: string) => hmacHex(storageKey, `guest|${event}|${guest}`);
const read = (rows: Row[]) => rows.map((r) => ({ key: r.key, g: JSON.parse(r.value) as Kept }));

/** Answers anything to do with events people book, or null if the request is for something else. */
export async function handleHappeningRequest(request: Request, env: HappeningEnv, now = Date.now()): Promise<Response | null> {
  const url = new URL(request.url), [, area, id = '', what, extra] = url.pathname.split('/');
  if (area !== 'e' && area !== 'happenings') return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const kv = env.RELAY_KV, all = `hg:${id}:`, ttl = (e: PublicHappening) => Math.ceil((e.end - now) / 1000) + KEEP;
  const saved = goodId(id) ? await kv.get(`hp:${id}`) : null, e = saved ? (JSON.parse(saved) as PublicHappening) : null;
  if (area === 'happenings') return desk();

  const say = (title: string, text: string, status: number, more = '') => html(renderMessage(title, text, e?.colour, false, more), status, false);
  if (extra !== undefined || !e) return say('This event isn’t here any more', 'Please get in touch another way.', 404);
  const when = `${sayWhen(e.start, e.end)} (UK time)`;

  if (what !== undefined) {
    const m = what.match(REF);
    if (!m || !timingSafeEqualStr(m[2], await guestSeal(env.STORAGE_KEY, id, m[1]))) return say('That link isn’t right', 'Check you have all of it.', 404);
    const text = await kv.get(all + m[1]), mine = text ? (JSON.parse(text) as Kept) : null;
    if (!mine) return say('This booking has gone', 'It was cancelled.', 404, e.cancelled || now > e.closes ? '' : `<p><a href="/e/${id}">See the event</a></p>`);
    if (request.method === 'POST') {
      if (now > e.end) return say('It’s over', 'This event has been, so there’s nothing to cancel.', 409);
      await kv.delete(all + m[1]);
      return say('Your booking is cancelled', 'Thanks for letting us know.', 200);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);
    if (e.cancelled) return say('This event is cancelled', `${e.title}\n${when}\n\nYou don’t need to do anything.`, 200);
    if (url.searchParams.get('file') === '1' && mine.s === 'in') return new Response(calendarFile({ id: m[1], start: e.start, end: e.end, title: e.title, where: e.where, now, link: `${url.origin}/e/${id}/${what}` }), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="event.ics"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    const cancel = now > e.end ? '' : `<p>Keep this page’s address: it’s how you can cancel.</p><form method="post"><button type="submit" class="q">${mine.s === 'in' ? 'Cancel this booking' : 'Leave the waiting list'}</button></form>`;
    return mine.s === 'in' ? say(url.searchParams.get('new') === '1' ? 'You’re booked in' : 'Your booking', `${e.title}\n${when}\n${e.where}\n\nYou have ${placesOf(mine.n)}.`, 200, `<p><a href="/e/${id}/${what}?file=1">Add it to your calendar</a></p>${cancel}`)
      : say('You’re on the waiting list', `${e.title}\n${when}\n\nIt’s full, so you don’t have a place yet. You’ve asked for ${placesOf(mine.n)}. ${e.business} will be in touch if one comes up.`, 200, cancel);
  }

  if (e.cancelled) return say('This event is cancelled', `${e.title}\n${when}`, 200);
  if (now > e.end) return say('This event has been', `${e.title}\n${when}`, 200);
  if (now > e.closes) return say(e.title, `${when}\n${e.where}\n\nBooking has closed.`, 200);
  const held = async () => kv.together(all, (rows) => ({ out: read(rows).map((r) => r.g) as Held[] }));
  const before = await held(), token = async () => newToken(env.STORAGE_KEY, `happening|${id}`, Math.floor(now / 1000));
  if (request.method === 'GET' || request.method === 'HEAD') return placeFor(e, before, 1) === 'full' ? say(e.title, `${when}\n${e.where}\n\n${e.about ? `${e.about}\n\n` : ''}${howFull(e, before)}`, 200) : html(renderBooking(e, before, { token: await token() }), 200, false);
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  if (Number(request.headers.get('content-length') || 0) > MAX_POST) return say('That was too long', 'Please go back and shorten your message.', 413);
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_POST) return say('That was too long', 'Please go back and shorten your message.', 413);
  const sent = new URLSearchParams(new TextDecoder().decode(body));
  if (sent.get('website')) return say('You’re booked in', 'See you there.', 200); // a bot: let it think it worked
  const form = bookingForm(e, before), { answers, errors } = checkAnswers(form, (k) => sent.get(`q_${k}`)), pass = sent.get('token') || '', state = await tokenState(env.STORAGE_KEY, `happening|${id}`, pass, Math.floor(now / 1000));
  const said = (k: string) => answers.find((a) => a.key === k)?.value || '';
  if (state !== 'ok' || Object.keys(errors).length) {
    const values = Object.fromEntries(form.fields.map((f) => [f.key, (sent.get(`q_${f.key}`) || '').slice(0, 4000)]));
    return html(renderBooking(e, before, { token: await token(), values, errors, notice: Object.keys(errors).length ? undefined : 'Please check your answers and press the button once more.' }), 400, false);
  }
  const n = e.most > 1 ? Number(said('many')) : 1, email = said('email').toLowerCase();
  if (!Number.isInteger(n) || n < 1 || n > e.most) return say('That didn’t work', 'Go back and choose how many places you’d like.', 400);
  if ((await kv.bump(await addressKey(request, env.STORAGE_KEY), PER_ADDRESS_SECONDS)) > PER_ADDRESS) return say('Please wait ten minutes', 'There have been several bookings from your internet connection in a short time, so this one wasn’t made. That can happen when a few of you are on the same Wi-Fi.', 429);
  if ((await kv.bump(`hem:${(await hmacHex(env.STORAGE_KEY, `guest-email|${id}|${email}`)).slice(0, 32)}`, DAY)) > PER_EMAIL_DAY) return say('That’s a lot of bookings', 'You’ve booked several times today. This one wasn’t booked. Please get in touch if you need more.', 429);
  if ((await kv.bump(`ftok:${pass.slice(-64)}`, TOKEN_MAX_SECONDS)) > 1) return say('We already have this one', 'Pressing the button twice only books once. Your booking’s page opened after the first press.', 200);
  if ((await kv.bump(`fday:${id}`, DAY)) > Math.max(PER_FORM_DAY, e.places)) return say('We can’t take bookings here right now', 'Please get in touch another way, or try again tomorrow.', 503);

  const gid = newEventId(now), ref = `${gid}.${await guestSeal(env.STORAGE_KEY, id, gid)}`, when_ = new Date(now).toISOString();
  const data = await sealEvent(env.STORAGE_KEY, { id: gid, source: 'guest', receivedAt: when_, body: JSON.stringify({ name: said('name'), email: said('email'), phone: said('phone'), note: said('message') }) });
  // The slow part is done. Counting and taking the place happen in one go, and go by the event as it is now, not when the page was opened.
  const got = await kv.together<'closed' | 'full' | 'in' | 'wait'>(all, (rows, def) => {
    const is = def ? (JSON.parse(def) as PublicHappening) : null;
    if (!is || is.cancelled || now > is.closes || n > is.most) return { out: 'closed' };
    const s = placeFor(is, read(rows).map((r) => r.g), n);
    return s === 'full' ? { out: s } : { set: [[all + gid, JSON.stringify({ n, s, at: when_, data } satisfies Kept), ttl(is)]], out: s };
  }, `hp:${id}`);
  if (got === 'closed') return say('Something has changed', 'Go back and open the event again.', 409, `<p><a href="/e/${id}">See the event</a></p>`);
  if (got === 'full') return say('Sorry, that’s more than we have left', `${howFull(e, await held())}`, 409, `<p><a href="/e/${id}">Try again</a></p>`);
  return Response.redirect(`${url.origin}/e/${id}/${ref}?new=1`, 303);

  // ------------------------------------------------------------ for Biscuit
  async function desk(): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (!goodId(id) || extra !== undefined || (what !== undefined && !GUEST.test(what))) return json({ error: 'Not found.' }, 404);
    const text = request.method === 'PUT' || request.method === 'POST' ? await request.text() : '';
    if (text.length > MAX_POST) return json({ error: 'Too large.' }, 413);
    let raw: any = null;
    if (text) try { raw = JSON.parse(text); } catch { return json({ error: 'That couldn’t be read.' }, 400); }

    if (what === undefined && request.method === 'PUT') {
      const { happening, problems } = cleanHappening(raw, now);
      if (problems.length) return json({ error: problems.join(' ') }, 400);
      if (!e && (await kv.list({ prefix: 'hp:', limit: MAX_HAPPENINGS })).keys.length >= MAX_HAPPENINGS) return json({ error: `A relay can hold ${MAX_HAPPENINGS} events. Take an old one off first.` }, 409);
      const over = await kv.together(all, (rows) => {
        const n = taken(read(rows).map((r) => r.g));
        // A new date changes how long the bookings are kept, too.
        return n > happening.places ? { out: n } : { set: [[`hp:${id}`, JSON.stringify(happening), ttl(happening)], ...rows.map((r): [string, string, number] => [r.key, r.value, ttl(happening)])], out: 0 };
      });
      return over ? json({ error: `${placesOf(over)} ${over === 1 ? 'is' : 'are'} booked already, so there can’t be fewer than that.` }, 409) : json({ published: true });
    }
    // Not 404: that would look like a relay from before events.
    if (!e) return json({ error: 'That event isn’t on the web any more.' }, 410);
    if (what === undefined) {
      // Always works, whatever's been changed in Biscuit since.
      if (request.method === 'POST' && raw?.cancelled === true) { await kv.together(all, (_, def) => ({ set: def ? [[`hp:${id}`, JSON.stringify({ ...JSON.parse(def), cancelled: true }), ttl(e)]] : [], out: 0 }), `hp:${id}`); return json({ cancelled: true }); }
      if (request.method === 'GET') return json({ guests: await kv.together(all, (rows) => ({ out: read(rows).map(({ key, g }) => ({ id: key.slice(all.length), n: g.n, s: g.s, at: g.at, hand: !!g.hand, data: g.data })) })) });
      if (request.method === 'DELETE') { await kv.together(all, (rows) => ({ drop: [`hp:${id}`, ...rows.map((r) => r.key)], out: 0 })); return json({ deleted: true }); }
      return json({ error: 'Method not allowed.' }, 405);
    }
    if (request.method === 'DELETE') { await kv.delete(all + what); return json({ deleted: true }); }
    const refuse = (left: number) => json({ error: left > 0 ? `Only ${placesOf(left)} left.` : 'There are no places left. Raise the number of places first.' }, 409);
    if (request.method === 'POST') {
      const left = await kv.together<number | 'ok' | null>(all, (rows) => {
        const list = read(rows), mine = list.find((r) => r.key === all + what);
        if (!mine) return { out: null };
        if (mine.g.s === 'in') return { out: 'ok' };
        const free = e.places - taken(list.map((r) => r.g));
        return mine.g.n > free ? { out: free } : { set: [[mine.key, JSON.stringify({ ...mine.g, s: 'in' }), ttl(e)]], out: 'ok' };
      });
      return left === null ? json({ error: 'They’ve cancelled.' }, 409) : left === 'ok' ? json({ placed: true }) : refuse(left);
    }
    if (request.method === 'PUT') {
      const n = raw?.n, d = raw?.data;
      if (!Number.isInteger(n) || n < 1 || n > MAX_EACH || d?.id !== what || typeof d.iv !== 'string' || typeof d.data !== 'string') return json({ error: 'That booking couldn’t be read.' }, 400);
      const left = await kv.together<number | 'ok' | null>(all, (rows) => {
        if (rows.some((r) => r.key === all + what)) return { out: 'ok' };
        const free = e.places - taken(read(rows).map((r) => r.g));
        return n > free ? { out: free } : { set: [[all + what, JSON.stringify({ n, s: 'in', at: new Date(now).toISOString(), hand: true, data: { id: d.id, iv: d.iv, data: d.data } } satisfies Kept), ttl(e)]], out: 'ok' };
      });
      return left === 'ok' ? json({ added: true }) : refuse(left ?? 0);
    }
    return json({ error: 'Method not allowed.' }, 405);
  }
}
