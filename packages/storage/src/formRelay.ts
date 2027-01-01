// packages/storage/src/formRelay.ts
//
// The relay's side of website forms (webForms.ts): it shows a business's forms
// to anyone, and keeps what people send, encrypted, until Biscuit collects it.
//
//   GET, POST /f/<id>            the public page (add ?embed=1 inside a website)
//   PUT, DELETE /forms/<id>      Biscuit publishes or takes down a form
//   GET /submissions             Biscuit collects; each is handed out once at a time
//   DELETE /submissions/<id>     Biscuit has saved it
//   GET /visits                  how often each page was opened (visits.ts), and each side of a test (abTest.ts)
//
// Forms are open to the whole internet, so before anything is stored: a hidden
// box that only bots fill in, a one-use token that shows the page was opened
// first, a limit for each address and a limit a day for each form.

import { CORS, EVENT_TTL_SECONDS, hasPullToken, hmacHex, json, newEventId, RelayEnv, RelayKV, sealEvent, SealedEvent, timingSafeEqualStr } from './edgeWorkerRelay';
import { checkAnswers, cleanForm, FORM_ID, PublicForm, renderForm, renderMessage, renderResult, Submission, versionB } from './webForms';
import { RESULT, resultFor, Shown } from './formResult';
import { allOpenings, countSide, sideFor, VERSION } from './abTest';
import { allVisits, cleanFrom, countOpening, fromOf } from './visits';

export interface FormStorage extends RelayKV {
  /** Adds one to a count that forgets itself after `ttlSeconds`, and returns it. Nothing can happen in between. */
  bump(key: string, ttlSeconds: number): Promise<number>;
}
export type FormEnv = Omit<RelayEnv, 'RELAY_KV'> & { RELAY_KV: FormStorage };

export const PER_ADDRESS = 5, PER_ADDRESS_SECONDS = 600, PER_FORM_DAY = 200, MAX_FORMS = 50;
export const TOKEN_MAX_SECONDS = 6 * 3600, DAY = 86_400;
const MAX_POST = 32 * 1024, TOKEN_MIN_SECONDS = 2, LEASE_SECONDS = 120;

export const html = (body: string, status: number, embed: boolean) =>
  new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      // No scripts at all, so nothing typed into a form could ever run. Only the embedded version may sit inside another site.
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors ${embed ? '*' : "'none'"}`,
    },
  });

export async function newToken(key: string, form: string, now: number): Promise<string> {
  const rand = crypto.randomUUID();
  return `${now}.${rand}.${await hmacHex(key, `form-token|${form}|${now}|${rand}`)}`;
}
export async function tokenState(key: string, form: string, token: string, now: number): Promise<'ok' | 'bad' | 'early'> {
  const m = token.match(/^(\d{10})\.([0-9a-f-]{36})\.([0-9a-f]{64})$/);
  if (!m || !timingSafeEqualStr(m[3], await hmacHex(key, `form-token|${form}|${m[1]}|${m[2]}`))) return 'bad';
  const age = now - Number(m[1]);
  return age < 0 || age > TOKEN_MAX_SECONDS ? 'bad' : age < TOKEN_MIN_SECONDS ? 'early' : 'ok';
}

/** A visitor's address, so it can be counted without being kept. One home can use a whole IPv6 /64, so that counts as one. */
export async function addressKey(request: Request, key: string): Promise<string> {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  let part = ip;
  if (ip.includes(':')) {
    const [head, tail] = ip.split('::');
    const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
    part = (tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]).slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
  }
  return `fip:${(await hmacHex(key, `address|${part}`)).slice(0, 32)}`;
}

/** Answers anything to do with forms, or null if the request is for something else. */
export async function handleFormRequest(request: Request, env: FormEnv, now = Math.floor(Date.now() / 1000)): Promise<Response | null> {
  const url = new URL(request.url);
  const [, area, id, extra] = url.pathname.split('/');
  if (!['f', 'forms', 'submissions', 'visits'].includes(area) || (extra !== undefined && !(extra === 'busy' && request.method === 'OPTIONS'))) return null;
  if (!env.SIGNING_SECRET || !env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const kv = env.RELAY_KV;

  if (area === 'f') return publicForm(request, env, now, url, id || '');

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);

  if (area === 'forms' && FORM_ID.test(id || '')) {
    if (request.method === 'DELETE') { await kv.delete(`form:${id}`); return json({ deleted: true }); }
    if (request.method === 'PUT') {
      const text = await request.text();
      if (text.length > MAX_POST) return json({ error: 'Too large.' }, 413);
      let raw: unknown;
      try { raw = JSON.parse(text); } catch { return json({ error: 'Not a form.' }, 400); }
      const { form, problems } = cleanForm(raw);
      if (problems.length) return json({ error: problems.join(' ') }, 400);
      if (!(await kv.get(`form:${id}`)) && (await kv.list({ prefix: 'form:', limit: MAX_FORMS })).keys.length >= MAX_FORMS) return json({ error: `A relay can hold ${MAX_FORMS} forms. Take one down first.` }, 409);
      await kv.put(`form:${id}`, JSON.stringify(form));
      return json({ published: true, chat: !!form.chat, answers: !!form.answers, booking: !!form.booking, result: !!form.result, zone: form.booking?.zone, test: !!form.test });
    }
  }

  if (area === 'visits' && !id && request.method === 'GET') return json({ visits: await allVisits(kv), tests: await allOpenings(kv), zones: true, currencies: true });

  if (area === 'submissions') {
    if (!id && request.method === 'GET') {
      const events: SealedEvent[] = [];
      let cursor: string | undefined;
      // Two computers may ask at once. Each submission goes to one of them, and is offered again if it isn't confirmed.
      do {
        const page = await kv.list({ prefix: 'fm:', limit: 50, cursor });
        for (const k of page.keys) {
          if (events.length >= 50) break;
          const v = await kv.get(k.name);
          if (v && (await kv.bump(`lease:${k.name}`, LEASE_SECONDS)) === 1) events.push(JSON.parse(v));
        }
        cursor = events.length < 50 ? page.cursor : undefined;
      } while (cursor);
      return json({ events });
    }
    if (/^[0-9a-z]{13}-[0-9a-f-]{36}$/.test(id || '') && request.method === 'DELETE') {
      await kv.delete(`fm:${id}`);
      await kv.delete(`lease:fm:${id}`);
      return json({ deleted: true });
    }
  }
  return json({ error: 'Not found.' }, 404);
}

/** The form as a page in a funnel (funnelRelay.ts): where they came from, and the page after it, if there is one. */
export interface InFunnel { funnel: string; from: string; next: string | null }

export async function publicForm(request: Request, env: FormEnv, now: number, url: URL, id: string, go?: InFunnel): Promise<Response> {
  const kv = env.RELAY_KV, embed = !go && url.searchParams.get('embed') === '1', away = !go && url.searchParams.get('away') === '1';
  const saved = FORM_ID.test(id) ? await kv.get(`form:${id}`) : null;
  if (!saved) return html(renderMessage('This form isn’t here any more', 'Please get in touch another way.', undefined, embed), 404, embed);
  const form = JSON.parse(saved) as PublicForm;
  if (request.method === 'GET' || request.method === 'HEAD') {
    // From the chat button, or from the booking page, which has counted them already.
    const from = go ? go.from : away ? 'chat' : cleanFrom(url.searchParams.get('w')) || fromOf(request, url);
    const counted = !away && (!!go || !url.searchParams.has('w')) && await countOpening(kv, request, id, from, now * 1000);
    // Only openings that were counted take part, or one side could have enquiries from openings nobody knows about.
    // A funnel always shows version A, so its own figures are about one page.
    const side = counted && !go ? sideFor(form, embed) : null, version = side ? form.test!.id + side : '';
    if (side) await countSide(kv, id, form.test!.id, side).catch(() => {});
    return html(renderForm(side === 'b' ? versionB(form) : form, { embed, away, from, version, token: await newToken(env.STORAGE_KEY, id + version, now) }), 200, embed);
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const sorry = (title: string, text: string, status: number) => html(renderMessage(title, text, form.colour, embed), status, embed);
  let told: Shown | null = null; // a quiz's result, or a calculator's figure
  const thanks = () => told ? html(renderResult(form, told, embed, go?.next ?? ''), 200, embed) : (go?.next ? new Response(null, { status: 303, headers: { Location: go.next, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }) : sorry('Thank you', form.thanks, 200));
  if (Number(request.headers.get('content-length') || 0) > MAX_POST) return sorry('That was too long', 'Please go back and shorten your message.', 413);
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_POST) return sorry('That was too long', 'Please go back and shorten your message.', 413);
  const sent = new URLSearchParams(new TextDecoder().decode(raw));
  if (sent.get('website')) return thanks(); // a bot: let it think it worked

  // The token covers the version, so nobody can claim to have seen the other one.
  const version = VERSION.test(sent.get('version') || '') ? sent.get('version')! : '', running = !!version && version.slice(0, 8) === form.test?.id;
  const shown = running && version.endsWith('b') ? versionB(form) : form;
  const { answers, errors } = checkAnswers(shown, (k) => sent.get(`q_${k}`));
  const from = cleanFrom(sent.get('from'));
  const ticked = !!form.marketing && sent.get('marketing') === 'yes';
  const token = sent.get('token') || '', state = await tokenState(env.STORAGE_KEY, id + version, token, now);
  if (state !== 'ok' || Object.keys(errors).length) {
    const values = Object.fromEntries(shown.fields.map((f) => [f.key, (sent.get(`q_${f.key}`) || '').slice(0, 4000)]));
    return html(renderForm(shown, { embed, away, from, version: running ? version : '', token: await newToken(env.STORAGE_KEY, id + (running ? version : ''), now), values, marketing: ticked, errors, notice: state !== 'ok' && !Object.keys(errors).length ? 'Please check your answers and press the button once more.' : undefined }), 400, embed);
  }
  if ((await kv.bump(await addressKey(request, env.STORAGE_KEY), PER_ADDRESS_SECONDS)) > PER_ADDRESS) return sorry('Please wait a few minutes', 'We’ve had several messages from you in a short time. Your last one wasn’t sent.', 429);
  told = resultFor(form, answers);
  // Pressing Send twice sends one.
  if ((await kv.bump(`ftok:${token.slice(-64)}`, TOKEN_MAX_SECONDS)) > 1) return thanks();
  if ((await kv.bump(`fday:${id}`, DAY)) > PER_FORM_DAY) return sorry('We can’t take messages here right now', 'Please get in touch another way, or try again tomorrow.', 503);

  const body: Submission = { form: id, answers: told ? [...answers, { key: RESULT, label: form.result!.kind === 'quiz' ? 'Their result' : 'The estimate they were shown', value: told.short }] : answers, marketing: ticked ? form.marketing : '', ...(from ? { from } : {}), ...(running ? { version } : {}), ...(go ? { funnel: go.funnel } : {}) };
  const event = { id: newEventId(Math.max(Date.now(), now * 1000)), source: 'form', receivedAt: new Date(now * 1000).toISOString(), body: JSON.stringify(body) };
  await kv.put(`fm:${event.id}`, JSON.stringify(await sealEvent(env.STORAGE_KEY, event)), { expirationTtl: EVENT_TTL_SECONDS });
  return thanks();
}
