// packages/storage/src/happeningRelay.ts
//
// The relay's side of events people book. No scripts, like the forms.
//
//   GET, POST /e/<event>              the event, then a booking
//   GET, POST /e/<event>/<ref>        someone's own booking: pay for it, a calendar file, or cancel it
//   GET /e/<event>/paid               where Stripe sends people after paying
//   POST /stripe                      Stripe says somebody has paid (signed)
//   PUT, DELETE /happenings/<event>   Biscuit publishes, changes or takes down an event
//   GET, POST /happenings/<event>     Biscuit reads who's coming, or cancels it
//   GET /happenings/<event>/stripe    whether it can hear from Stripe
//   PUT, POST, DELETE /happenings/<event>/<guest>   added by hand, given a place, taken off
//
// The relay has the real list, because it's the only place that sees every
// booking. Names are locked with the storage key; only how many places each has,
// whether they're waiting and what they paid, can be read here. It all goes 30
// days after.
//
// It has no Stripe key. Biscuit makes Stripe's payment pages beforehand, and each
// booking's number goes along in the address, so Stripe can say who has paid.

import { calendarFile } from './booking';
import { CORS, hasPullToken, hmacHex, json, newEventId, sealEvent, SealedEvent, timingSafeEqualStr, verifySignature } from './edgeWorkerRelay';
import { addressKey, DAY, FormEnv, FormStorage, html, newToken, PER_ADDRESS, PER_ADDRESS_SECONDS, PER_FORM_DAY, TOKEN_MAX_SECONDS, tokenState } from './formRelay';
import { clockName, bookingForm, cleanHappening, goodId, Held, HOLD_MS, howFull, howMany, inFull, keeps, MAX_EACH, MAX_HAPPENINGS, money, OFFER_MS, placeFor, placesOf, PublicHappening, refundDue, refundWords, renderBooking, sayUntil, sayWhen, sellerWords, taken, withTax } from './happenings';
import { checkAnswers, esc, renderMessage } from './webForms';

export interface Row { key: string; value: string }
export interface HappeningStorage extends FormStorage {
  /** Reads everything under a prefix, and one other thing, and changes it, with nothing able to happen in between. */
  together<T>(prefix: string, work: (rows: Row[], also: string | null) => { set?: [key: string, value: string, ttlSeconds: number][]; drop?: string[]; out: T }, also?: string): Promise<T>;
}
export type HappeningEnv = Omit<FormEnv, 'RELAY_KV'> & { RELAY_KV: HappeningStorage; /** From Stripe, for POST /stripe. Without it there are no paid tickets. */ STRIPE_WEBHOOK_SECRET?: string };
/** Pence, or cents. */
export interface Paid { id: string; pi?: string; amount: number; at: string; test?: boolean }
export interface Kept extends Held { at: string; hand?: boolean; data: SealedEvent;
  /** What it costs, where to pay, and when the event was when they booked. */
  due?: number; url?: string; start?: number; paid?: Paid; refund?: boolean; other?: boolean }
/** Money for a place nobody can be given: paid twice, or for a booking that isn't there. */
export interface Loose extends Paid { guest: string }

export const PER_EMAIL_DAY = 3;
const KEEP = 30 * DAY, MAX_POST = 32 * 1024, MAX_STRIPE = 256 * 1024, LATE = 3 * DAY, SESSION = /^cs_(test|live)_[A-Za-z0-9]{8,200}$/, GUEST = /^[0-9a-z]{13}-[0-9a-f-]{36}$/;
const REF = /^([0-9a-z]{13}-[0-9a-f-]{36})\.([0-9a-f]{64})$/;
/** The end of someone's own link. Biscuit can make it too, for the emails. */
export const guestSeal = (storageKey: string, event: string, guest: string) => hmacHex(storageKey, `guest|${event}|${guest}`);
/** One that wasn't paid for is kept a few days more, in case the money turns up. */
const ttlOf = (e: PublicHappening, g: Pick<Kept, 's' | 'until' | 'paid'>, now: number) => (g.paid || (g.s !== 'pay' && g.s !== 'off') ? Math.max(60, Math.ceil((e.end - now) / 1000) + KEEP) : Math.max(60, Math.ceil(((g.until ?? now) - now) / 1000) + LATE));
const readPaid = (p: any): Paid | null => (SESSION.test(String(p?.id)) && Number.isInteger(p.amount) && p.amount > 0 && !Number.isNaN(Date.parse(p.at)) ? { id: p.id, amount: p.amount, at: new Date(p.at).toISOString(), ...(/^pi_[A-Za-z0-9]{8,64}$/.test(String(p.pi)) ? { pi: p.pi } : {}), ...(p.id.startsWith('cs_test_') ? { test: true } : {}) } : null);

/** Puts a payment against its booking. Told twice, it counts once. Money that can't go on one is kept to one side, never lost. */
export async function settle(kv: HappeningStorage, id: string, gid: string, paid: Paid, now: number, currency?: string): Promise<'none' | 'had' | 'in' | 'over' | 'off' | 'loose' | 'foreign'> {
  return kv.together<'none' | 'had' | 'in' | 'over' | 'off' | 'loose' | 'foreign'>(`hg:${id}:`, (rows, def) => {
    if (!def) return { out: 'none' };
    // Its payment pages are only ever in its own currency, so this isn't for a place.
    if (currency !== undefined && currency !== ((JSON.parse(def) as PublicHappening).currency ?? 'gbp')) return { out: 'foreign' };
    const e = JSON.parse(def) as PublicHappening, all = read(rows), mine = all.find((r) => r.key === `hg:${id}:${gid}`), g = mine?.g;
    if (all.some((r) => r.g.paid?.id === paid.id)) return { out: 'had' };
    if (!g || g.paid || g.due !== paid.amount || (g.s !== 'pay' && g.s !== 'off')) return { set: [[`hl:${id}:${paid.id}`, JSON.stringify({ ...paid, guest: g ? gid : '' } satisfies Loose), ttlOf(e, { s: 'in' }, now)]], out: 'loose' };
    const s = g.s === 'off' || e.cancelled ? 'off' : keeps(g, now) || taken(all.map((r) => r.g), now) + g.n <= e.places ? 'in' : 'over';
    const { until: _, ...rest } = g, next: Kept = { ...rest, s, paid, ...(s === 'in' ? {} : { refund: true }) };
    return { set: [[mine!.key, JSON.stringify(next), ttlOf(e, next, now)], [`hs:${paid.id}`, `${id}/${gid}`, DAY]], out: s };
  }, `hp:${id}`);
}
const read = (rows: Row[]) => rows.map((r) => ({ key: r.key, g: JSON.parse(r.value) as Kept }));

/** Answers anything to do with events people book, or null if the request is for something else. */
export async function handleHappeningRequest(request: Request, env: HappeningEnv, now = Date.now()): Promise<Response | null> {
  const url = new URL(request.url), [, area, id = '', what, extra] = url.pathname.split('/');
  if (area !== 'e' && area !== 'happenings' && url.pathname !== '/stripe') return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  if (area === 'stripe') return fromStripe(request, env, now);
  const kv = env.RELAY_KV, all = `hg:${id}:`, ttl = (e: PublicHappening) => Math.ceil((e.end - now) / 1000) + KEEP;
  const saved = goodId(id) ? await kv.get(`hp:${id}`) : null, e = saved ? (JSON.parse(saved) as PublicHappening) : null;
  if (area === 'happenings') return desk();

  const say = (title: string, text: string, status: number, more = '') => html(renderMessage(title, text, e?.colour, false, more), status, false);
  if (extra !== undefined || !e) return say('This event isn’t here any more', 'Please get in touch another way.', 404);
  const when = `${sayWhen(e.start, e.end, e)} (${clockName(e)})`;

  if (what === 'paid') {
    const s = url.searchParams.get('s') || '', to = SESSION.test(s) ? (await kv.get(`hs:${s}`))?.split('/') : undefined;
    if (to?.[0] === id) return Response.redirect(`${url.origin}/e/${id}/${to[1]}.${await guestSeal(env.STORAGE_KEY, id, to[1])}?new=1`, 303);
    return say('Thank you', 'If you’ve just paid, your booking can take a minute to show here.', 200, SESSION.test(s) ? `<p><a href="/e/${id}/paid?s=${s}">Look again</a></p>` : '');
  }
  if (what !== undefined) {
    const m = what.match(REF);
    if (!m || !timingSafeEqualStr(m[2], await guestSeal(env.STORAGE_KEY, id, m[1]))) return say('That link isn’t right', 'Check you have all of it.', 404);
    const text = await kv.get(all + m[1]), mine = text ? (JSON.parse(text) as Kept) : null, back = !!mine?.paid && refundDue(e, Date.parse(mine.paid.at), mine.start ?? e.start, now), sum = mine?.paid ? money(mine.paid.amount, e) : '';
    if (!mine || (mine.s === 'off' && !mine.paid)) return say('This booking has gone', 'It was cancelled.', 404, e.cancelled || now > e.closes ? '' : `<p><a href="/e/${id}">See the event</a></p>`);
    if (request.method === 'POST') {
      if (now > e.end) return say('It’s over', 'This event has been, so there’s nothing to cancel.', 409);
      if (mine.s === 'off' || mine.s === 'over') return Response.redirect(`${url.origin}/e/${id}/${what}`, 303);
      // Read again as it changes: they may have paid a moment ago.
      const paidNow = await kv.together<Kept | null>(all, (rows) => {
        const r = read(rows).find((x) => x.key === all + m[1]);
        if (!r) return { out: null };
        if (!r.g.due) return { drop: [r.key], out: null };
        const { until: _, ...rest } = r.g, next: Kept = { ...rest, s: 'off', ...(r.g.paid && refundDue(e, Date.parse(r.g.paid.at), r.g.start ?? e.start, now) ? { refund: true } : {}) };
        return { set: [[r.key, JSON.stringify(next), ttlOf(e, next, now)]], out: next };
      });
      return say('Your booking is cancelled', `Thanks for letting us know.${paidNow?.paid ? ` ${paidNow.refund ? `${e.business} will refund your ${money(paidNow.paid.amount, e)}.` : 'It was too late for a refund.'}` : ''}`, 200);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);
    if (e.cancelled) return say('This event is cancelled', `${e.title}\n${when}\n\n${mine.paid && (mine.s !== 'off' || mine.refund) ? `${e.business} will refund your ${sum}. ` : ''}You don’t need to do anything.`, 200);
    if (mine.s === 'off') return say('Your booking is cancelled', `${e.title}\n${when}\n\n${mine.refund ? `${e.business} will refund your ${sum}.` : 'It was too late for a refund.'}`, 200);
    if (mine.s === 'over') return say('Sorry, it filled up', `${e.title}\n${when}\n\nYour ${sum} arrived after the time your place was kept for, and by then it was full. You don’t have a place, and ${e.business} will refund you.\n\n${sellerWords(e)}`, 200);
    if (mine.s === 'pay') {
      const live = keeps(mine, now), drop = `<form method="post"><button type="submit" class="q">I don’t want ${mine.n === 1 ? 'it' : 'them'}</button></form>`;
      if (!live) return say('Your place has gone back', `${e.title}\n${when}\n\nIt was only kept until ${sayUntil(mine.until ?? now, now, e)}. If you’ve just paid, look at this page again in a minute.`, 200, now > e.closes ? '' : `<p><a href="/e/${id}">Book again</a></p>`);
      return say('Check it, then pay', `${e.title}\n${when}\n${e.where}\n\n${placesOf(mine.n)}: ${inFull(mine.due ?? 0, e)} in total${withTax(e)}. There’s nothing more to add.\n\nKept for you until ${sayUntil(mine.until ?? now, now, e)}. After that somebody else can have ${mine.n === 1 ? 'it' : 'them'}.\n\n${refundWords(e)}\n\n${sellerWords(e)}`, 200,
        `<p><a href="${esc(`${mine.url}?client_reference_id=${m[1]}`)}" style="display:inline-block;padding:.8rem 1.4rem;border-radius:.5rem;background:#111827;color:#fff;font-weight:600;text-decoration:none">Pay ${money(mine.due ?? 0, e)} by card</a></p><p>You’ll pay on Stripe’s page. Keep this page’s address: it’s your booking.</p>${drop}`);
    }
    if (url.searchParams.get('file') === '1' && mine.s === 'in') return new Response(calendarFile({ id: m[1], start: e.start, end: e.end, title: e.title, where: e.where, now, link: `${url.origin}/e/${id}/${what}` }), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="event.ics"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    const cancel = now > e.end ? '' : `<p>Keep this page’s address: it’s how you can cancel.${mine.paid ? ` ${back ? `If you cancel now, you’ll get your ${sum} back.` : 'If you cancel now, you won’t get your money back.'}` : ''}</p><form method="post"><button type="submit" class="q">${mine.s !== 'in' ? 'Leave the waiting list' : mine.paid && !back ? 'Cancel without a refund' : 'Cancel this booking'}</button></form>`;
    return mine.s === 'in' ? say(url.searchParams.get('new') === '1' ? 'You’re booked in' : 'Your booking', `${e.title}\n${when}\n${e.where}\n\nYou have ${placesOf(mine.n)}.${mine.paid ? ` You’ve paid ${sum}.\n\n${refundWords(e)}\n\n${sellerWords(e)}` : ''}`, 200, `<p><a href="/e/${id}/${what}?file=1">Add it to your calendar</a></p>${cancel}`)
      : say('You’re on the waiting list', `${e.title}\n${when}\n\nIt’s full, so you don’t have a place yet. You’ve asked for ${placesOf(mine.n)}. ${e.business} will be in touch if one comes up.`, 200, cancel);
  }

  if (e.cancelled) return say('This event is cancelled', `${e.title}\n${when}`, 200);
  if (now > e.end) return say('This event has been', `${e.title}\n${when}`, 200);
  if (now > e.closes) return say(e.title, `${when}\n${e.where}\n\nBooking has closed.`, 200);
  const held = async () => kv.together(all, (rows) => ({ out: read(rows).map((r) => r.g) as Held[] }));
  const before = await held(), token = async () => newToken(env.STORAGE_KEY, `happening|${id}`, Math.floor(now / 1000));
  if (request.method === 'GET' || request.method === 'HEAD') return placeFor(e, before, 1, now) === 'full' ? say(e.title, `${when}\n${e.where}\n\n${e.about ? `${e.about}\n\n` : ''}${howFull(e, before, now)}`, 200) : html(renderBooking(e, before, { token: await token() }, now), 200, false);
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  if (Number(request.headers.get('content-length') || 0) > MAX_POST) return say('That was too long', 'Please go back and shorten your message.', 413);
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_POST) return say('That was too long', 'Please go back and shorten your message.', 413);
  const sent = new URLSearchParams(new TextDecoder().decode(body));
  if (sent.get('website')) return say('You’re booked in', 'See you there.', 200); // a bot: let it think it worked
  const form = bookingForm(e, before, now), { answers, errors } = checkAnswers(form, (k) => sent.get(`q_${k}`)), pass = sent.get('token') || '', state = await tokenState(env.STORAGE_KEY, `happening|${id}`, pass, Math.floor(now / 1000));
  const said = (k: string) => answers.find((a) => a.key === k)?.value || '';
  if (state !== 'ok' || Object.keys(errors).length) {
    const values = Object.fromEntries(form.fields.map((f) => [f.key, (sent.get(`q_${f.key}`) || '').slice(0, 4000)]));
    return html(renderBooking(e, before, { token: await token(), values, errors, notice: Object.keys(errors).length ? undefined : 'Please check your answers and press the button once more.' }, now), 400, false);
  }
  const n = e.most > 1 ? howMany(said('many')) : 1, email = said('email').toLowerCase();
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
    // Nobody pays a price they weren't shown.
    if (!is || is.cancelled || now > is.closes || n > is.most || (is.price ?? 0) !== (e.price ?? 0)) return { out: 'closed' };
    const s = placeFor(is, read(rows).map((r) => r.g), n, now);
    if (s === 'full') return { out: s };
    const g: Kept = { n, s, at: when_, data, ...(is.price && s === 'in' ? hold(is, n, HOLD_MS) : {}) };
    return { set: [[all + gid, JSON.stringify(g), ttlOf(is, g, now)]], out: s };
  }, `hp:${id}`);
  if (got === 'closed') return say('Something has changed', 'Go back and open the event again.', 409, `<p><a href="/e/${id}">See the event</a></p>`);
  if (got === 'full') return say('Sorry, that’s more than we have left', `${howFull(e, await held(), now)}`, 409, `<p><a href="/e/${id}">Try again</a></p>`);
  return Response.redirect(`${url.origin}/e/${id}/${ref}?new=1`, 303);

  function hold(is: PublicHappening, n: number, ms: number): Pick<Kept, 's' | 'until' | 'due' | 'url' | 'start'> { return { s: 'pay', until: Math.min(now + ms, is.start), due: n * is.price, url: is.pay[n], start: is.start }; }

  // ------------------------------------------------------------ for Biscuit
  async function desk(): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
    if (goodId(id) && what === 'stripe' && request.method === 'GET') return json({ ready: !!env.STRIPE_WEBHOOK_SECRET });
    if (!goodId(id) || extra !== undefined || (what !== undefined && !GUEST.test(what))) return json({ error: 'Not found.' }, 404);
    const text = request.method === 'PUT' || request.method === 'POST' ? await request.text() : '';
    if (text.length > MAX_POST) return json({ error: 'Too large.' }, 413);
    let raw: any = null;
    if (text) try { raw = JSON.parse(text); } catch { return json({ error: 'That couldn’t be read.' }, 400); }

    if (what === undefined && request.method === 'PUT') {
      const { happening, problems } = cleanHappening(raw, now, true);
      if (problems.length) return json({ error: problems.join(' ') }, 400);
      if (happening.price && !env.STRIPE_WEBHOOK_SECRET) return json({ error: 'Your relay can’t hear from Stripe yet.' }, 409);
      if (!e && (await kv.list({ prefix: 'hp:', limit: MAX_HAPPENINGS })).keys.length >= MAX_HAPPENINGS) return json({ error: `A relay can hold ${MAX_HAPPENINGS} events. Take an old one off first.` }, 409);
      const over = await kv.together(all, (rows) => {
        const now_ = read(rows), n = taken(now_.map((r) => r.g), now);
        // A new date changes how long the bookings are kept, too.
        return n > happening.places ? { out: n } : { set: [[`hp:${id}`, JSON.stringify(happening), ttl(happening)], ...now_.map((r): [string, string, number] => [r.key, JSON.stringify(r.g), ttlOf(happening, r.g, now)])], out: 0 };
      });
      return over ? json({ error: `${placesOf(over)} ${over === 1 ? 'is' : 'are'} booked already, so there can’t be fewer than that.` }, 409) : json({ published: true, zone: happening.zone });
    }
    // Not 404: that would look like a relay from before events.
    if (!e) return json({ error: 'That event isn’t on the web any more.' }, 410);
    if (what === undefined) {
      // Always works, whatever's been changed in Biscuit since.
      if (request.method === 'POST' && raw?.cancelled === true) { await kv.together(all, (_, def) => ({ set: def ? [[`hp:${id}`, JSON.stringify({ ...JSON.parse(def), cancelled: true }), ttl(e)]] : [], out: 0 }), `hp:${id}`); return json({ cancelled: true }); }
      if (request.method === 'POST' && raw?.paid) {
        const paid = readPaid(raw.paid);
        return paid ? json({ settled: await settle(kv, id, String(raw.guest ?? ''), paid, now) }) : json({ error: 'That payment couldn’t be read.' }, 400);
      }
      if (request.method === 'GET') {
        const guests = await kv.together(all, (rows) => ({ out: read(rows).filter(({ g }) => g.paid || g.s === 'wait' || keeps(g, now)).map(({ key, g }) => ({ id: key.slice(all.length), n: g.n, s: g.s, at: g.at, hand: !!g.hand, data: g.data, ...(g.due ? { due: g.due, until: g.until, paid: g.paid, refund: !!g.refund, other: !!g.other } : {}) })) }));
        return json({ guests, loose: await kv.together(`hl:${id}:`, (rows) => ({ out: rows.map((r) => JSON.parse(r.value) as Loose) })) });
      }
      if (request.method === 'DELETE') { await kv.together(`hl:${id}:`, (rows) => ({ drop: rows.map((r) => r.key), out: 0 })); await kv.together(all, (rows) => ({ drop: [`hp:${id}`, ...rows.map((r) => r.key)], out: 0 })); return json({ deleted: true }); }
      return json({ error: 'Method not allowed.' }, 405);
    }
    if (request.method === 'DELETE') {
      await kv.together(all, (rows) => {
        const r = read(rows).find((x) => x.key === all + what);
        if (!r) return { out: 0 };
        // Taken off by the business, so they always get it back.
        const next: Kept = { ...r.g, s: 'off', ...(r.g.s === 'off' ? {} : { refund: true }) };
        return r.g.paid ? { set: [[r.key, JSON.stringify(next), ttlOf(e, next, now)]], out: 0 } : { drop: [r.key], out: 0 };
      });
      return json({ deleted: true });
    }
    const refuse = (left: number) => json({ error: left > 0 ? `Only ${placesOf(left)} left.` : 'There are no places left. Raise the number of places first.' }, 409);
    if (request.method === 'POST') {
      const left = await kv.together<number | 'ok' | 'most' | null>(all, (rows) => {
        const list = read(rows), mine = list.find((r) => r.key === all + what);
        if (!mine) return { out: null };
        if (mine.g.s === 'in') return { out: 'ok' };
        if (mine.g.s === 'off' || mine.g.s === 'over') return { out: null };
        const other = raw?.other === true, kept = keeps(mine.g, now);
        if (kept && !other) return { out: 'ok' };
        const free = e.places - taken(list.map((r) => r.g), now);
        if (!kept && mine.g.n > free) return { out: free };
        const { until: _, ...rest } = mine.g, next: Kept = !e.price ? { ...rest, s: 'in' } : other ? { ...rest, s: 'in', due: rest.due ?? rest.n * e.price, start: e.start, other: true } : { ...rest, ...hold(e, mine.g.n, OFFER_MS) };
        if (next.s === 'pay' && !next.url) return { out: 'most' };
        return { set: [[mine.key, JSON.stringify(next), ttlOf(e, next, now)]], out: 'ok' };
      });
      return left === null ? json({ error: 'They’ve cancelled.' }, 409) : left === 'ok' ? json({ placed: true }) : left === 'most' ? json({ error: `They asked for more than one person can book now, which is ${e.most}.` }, 409) : refuse(left);
    }
    if (request.method === 'PUT') {
      const n = raw?.n, d = raw?.data;
      if (!Number.isInteger(n) || n < 1 || n > MAX_EACH || d?.id !== what || typeof d.iv !== 'string' || typeof d.data !== 'string') return json({ error: 'That booking couldn’t be read.' }, 400);
      if (e.price && raw.other !== true && !e.pay[n]) return json({ error: `One person can book up to ${e.most}.` }, 400);
      const left = await kv.together<number | 'ok' | null>(all, (rows) => {
        if (rows.some((r) => r.key === all + what)) return { out: 'ok' };
        const free = e.places - taken(read(rows).map((r) => r.g), now);
        if (n > free) return { out: free };
        const g: Kept = { n, s: 'in', at: new Date(now).toISOString(), hand: true, data: { id: d.id, iv: d.iv, data: d.data }, ...(!e.price ? {} : raw.other === true ? { due: n * e.price, start: e.start, other: true } : hold(e, n, OFFER_MS)) };
        return { set: [[all + what, JSON.stringify(g), ttlOf(e, g, now)]], out: 'ok' };
      });
      return left === 'ok' ? json({ added: true }) : refuse(left ?? 0);
    }
    return json({ error: 'Method not allowed.' }, 405);
  }
}

/** Stripe signs what it sends, and sends it again until it's told it arrived. Payments for anything else are none of its business. */
async function fromStripe(request: Request, env: HappeningEnv, now: number): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!env.STRIPE_WEBHOOK_SECRET) return json({ error: 'This relay has no Stripe signing secret.' }, 503);
  if (Number(request.headers.get('content-length') || 0) > MAX_STRIPE) return json({ error: 'Too large.' }, 413);
  const body = await request.text();
  if (body.length > MAX_STRIPE) return json({ error: 'Too large.' }, 413);
  if (!(await verifySignature(env.STRIPE_WEBHOOK_SECRET, body, request.headers.get('stripe-signature'), Math.floor(now / 1000))).ok) return json({ error: 'Not signed by Stripe.' }, 401);
  let ev: any;
  try { ev = JSON.parse(body); } catch { return json({ error: 'That couldn’t be read.' }, 400); }
  const s = ev?.data?.object, id = String(s?.metadata?.event ?? '');
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(ev?.type) || s?.payment_status !== 'paid' || !goodId(id)) return json({ ignored: true });
  const paid = readPaid({ id: s.id, pi: s.payment_intent, amount: s.amount_total, at: new Date((Number(ev.created) || now / 1000) * 1000).toISOString() });
  const settled = paid && (await settle(env.RELAY_KV, id, String(s.client_reference_id ?? ''), paid, now, String(s.currency)));
  return json(settled && settled !== 'foreign' ? { settled } : { ignored: true });
}
