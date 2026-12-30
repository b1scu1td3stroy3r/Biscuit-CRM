// packages/storage/src/phoneRelay.ts
//
// The relay's side of the phone system. The business's own Twilio account sends
// each call and text here, and this says what to do next by following the plan.
//
// From Twilio, each signed with the account's auth token:
//   POST /phone/voice, /key, /ring, /ask, /take, /after, /left, /recorded, /status    a call coming in
//   POST /phone/out, /join                                                            a call going out
//   POST /phone/text, /sent                                                           a text in, and how one of ours went
// From Biscuit, with PULL_TOKEN:
//   PUT /phone/plan                       follow this from now on
//   GET /phone/numbers, POST /phone/numbers/<id>    the account's numbers, and answer this one
//   POST /phone/send, POST /phone/call    send a text; ring a colleague's phone, then the customer
//   GET, DELETE /phone/message/<id>       a voicemail's sound, which stays with Twilio
//
// The auth token never leaves the relay, so Biscuit's pages never hold it.

import { CORS, EVENT_TTL_SECONDS, hasPullToken, hmacHex, json, newEventId, openEvent, RelayEnv, RelayKV, sealEvent, timingSafeEqualStr } from './edgeWorkerRelay';
import { canText, cleanPlan, costlyNumber, gather, go, isOpenAt, menuWords, PhonePlan, planProblems, ringPhones, say, twiml } from './phonePlan';

export interface PhoneEnv extends RelayEnv {
  RELAY_KV: RelayKV & { bump(key: string, ttlSeconds: number): Promise<number> };
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
}
/** Enough for a busy day, and a limit on what a stolen key could spend. */
export const TEXTS_A_DAY = 300, CALLS_A_DAY = 300;
const DAY = 86_400, CALL_TTL = 6 * 3600, MAX_MESSAGE = 180, WAIT_MS = 10_000;
const E164 = /^\+[1-9]\d{7,14}$/, SID = /^[A-Z]{2}[0-9a-f]{32}$/;
const FROM_TWILIO = ['voice', 'key', 'ring', 'ask', 'take', 'after', 'left', 'recorded', 'status', 'out', 'join', 'text', 'sent'];

/** What Twilio puts in X-Twilio-Signature: the address, then every field in order, signed with the auth token. */
export async function twilioSignature(token: string, url: string, fields: URLSearchParams): Promise<string> {
  const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode(token), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const text = url + [...fields].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => k + v).join('');
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)))));
}

type Send = (url: string, init?: RequestInit) => Promise<Response>;

/** Answers anything under /phone, or null if the request is for something else. */
export async function handlePhoneRequest(request: Request, env: PhoneEnv, now = Date.now(), send: Send = (u, o) => fetch(u, o)): Promise<Response | null> {
  const url = new URL(request.url), [, area, what = '', id = '', extra] = url.pathname.split('/');
  if (area !== 'phone' || extra !== undefined) return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (!env.PULL_TOKEN || !env.STORAGE_KEY) return json({ error: 'Relay is not configured.' }, 503);
  const sid = env.TWILIO_ACCOUNT_SID ?? '', token = env.TWILIO_AUTH_TOKEN ?? '';
  const kv = env.RELAY_KV, ready = SID.test(sid) && token.length >= 16;
  const readPlan = async (): Promise<PhonePlan | null> => { const v = await kv.get('phone:plan'); return v ? cleanPlan(JSON.parse((await openEvent(env.STORAGE_KEY, JSON.parse(v))).body)) : null; };

  if (!id && FROM_TWILIO.includes(what)) {
    if (request.method !== 'POST') return json({ error: 'POST required.' }, 405);
    const text = await request.text(), f = new URLSearchParams(text);
    if (!ready || text.length > 32_768 || !timingSafeEqualStr(request.headers.get('x-twilio-signature') || '', await twilioSignature(token, request.url, f)) || f.get('AccountSid') !== sid) return json({ error: 'Invalid signature.' }, 403);
    return fromTwilio(what, url, f, { env, now, plan: await readPlan(), twilio: twilioFor(sid, token, send) });
  }

  if (!hasPullToken(request, env)) return json({ error: 'Unauthorised.' }, 401);
  if (!ready) return json({ error: 'The relay doesn’t have your Twilio keys yet. Add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN to it.' }, 409);
  const twilio = twilioFor(sid, token, send), method = request.method;
  const body = async () => { const t = await request.text(); try { return t.length <= 64_000 ? JSON.parse(t) : null; } catch { return null; } };

  if (what === 'plan' && !id && method === 'PUT') {
    const plan = cleanPlan(await body()), problems = planProblems(plan);
    if (problems.length) return json({ error: problems.join(' ') }, 400);
    // Sealed, because it holds colleagues' own numbers.
    await kv.put('phone:plan', JSON.stringify(await sealEvent(env.STORAGE_KEY, { id: 'phone-plan', source: 'phone-plan', receivedAt: '', body: JSON.stringify(plan) })));
    return json({ saved: true });
  }
  if (what === 'numbers' && !id && method === 'GET') {
    const r = await twilio('GET', 'IncomingPhoneNumbers.json?PageSize=100');
    if (!r.ok) return json({ error: r.error }, 502);
    return json({ numbers: (r.data.incoming_phone_numbers ?? []).filter((n: any) => SID.test(n?.sid) && E164.test(n.phone_number)).map((n: any) => ({ id: n.sid, number: n.phone_number, calls: n.capabilities?.voice === true, texts: n.capabilities?.sms === true, ours: n.voice_url === `${url.origin}/phone/voice`, other: !!n.voice_url && n.voice_url !== `${url.origin}/phone/voice` && !String(n.voice_url).startsWith('https://demo.twilio.com/') })) });
  }
  if (what === 'numbers' && SID.test(id) && method === 'POST') {
    if (!(await readPlan())) return json({ error: 'Save how calls are answered first.' }, 409);
    const r = await twilio('POST', `IncomingPhoneNumbers/${id}.json`, { VoiceUrl: `${url.origin}/phone/voice`, VoiceMethod: 'POST', StatusCallback: `${url.origin}/phone/status`, StatusCallbackMethod: 'POST', SmsUrl: `${url.origin}/phone/text`, SmsMethod: 'POST' });
    return r.ok ? json({ connected: true }) : json({ error: r.error }, 502);
  }
  if (what === 'send' && !id && method === 'POST') {
    const m = await body(), plan = await readPlan();
    if (!plan?.texts) return json({ error: 'Your number can’t send texts.' }, 409);
    if (!m || !E164.test(m.to) || typeof m.text !== 'string' || !m.text.trim() || m.text.length > 1600 || !/^[\w-]{8,64}$/.test(m.id)) return json({ error: 'Not a text.' }, 400);
    if (costlyNumber(m.to)) return json({ error: 'Biscuit CRM doesn’t text that kind of number.' }, 400);
    if ((await kv.bump(`phone:tx:${m.id}`, DAY)) > 1) return json({ error: 'That text has already been sent.' }, 409);
    if ((await kv.bump('phone:texts', DAY)) > TEXTS_A_DAY) return json({ error: `That’s ${TEXTS_A_DAY} texts today, which is the limit.` }, 429);
    const r = await twilio('POST', 'Messages.json', { To: m.to, From: plan.number, Body: m.text, StatusCallback: `${url.origin}/phone/sent` });
    return r.ok ? json({ ref: String(r.data.sid || '') }) : json({ error: r.error }, 502);
  }
  if (what === 'call' && !id && method === 'POST') {
    const m = await body(), plan = await readPlan();
    if (!plan) return json({ error: 'Save how calls are answered first.' }, 409);
    if (!m || !E164.test(m.to) || !plan.teams.some((t) => t.people.some((p) => p.phone === m.me))) return json({ error: 'Your own phone has to be on one of the teams.' }, 400);
    if (costlyNumber(m.to)) return json({ error: 'Biscuit CRM doesn’t ring that kind of number, because of what it can cost.' }, 400);
    if ((await kv.bump('phone:calls', DAY)) > CALLS_A_DAY) return json({ error: `That’s ${CALLS_A_DAY} calls today, which is the limit.` }, 429);
    const r = await twilio('POST', 'Calls.json', { To: m.me, From: plan.number, Url: `${url.origin}/phone/out?to=${m.to.slice(1)}`, Method: 'POST', Timeout: '30' });
    return r.ok ? json({ ringing: true }) : json({ error: r.error }, 502);
  }
  if (what === 'message' && /^RE[0-9a-f]{32}$/.test(id) && (method === 'GET' || method === 'DELETE')) {
    if (method === 'DELETE') { const r = await twilio('DELETE', `Recordings/${id}.json`); return r.ok || r.status === 404 ? json({ deleted: true }) : json({ error: r.error }, 502); }
    try {
      const res = await send(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Recordings/${id}.mp3`, { headers: { Authorization: `Basic ${btoa(`${sid}:${token}`)}` }, signal: AbortSignal.timeout(WAIT_MS * 2) });
      if (!res.ok) return json({ error: res.status === 404 ? 'That message has been deleted, or isn’t ready yet.' : 'Twilio couldn’t give Biscuit CRM that message.' }, res.status === 404 ? 404 : 502);
      return new Response(res.body, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...CORS } });
    } catch { return json({ error: 'Couldn’t reach Twilio. Try again.' }, 502); }
  }
  return json({ error: 'Not found.' }, 404);
}

type Twilio = (method: string, path: string, fields?: Record<string, string>) => Promise<{ ok: boolean; status: number; data: any; error: string }>;
const twilioFor = (sid: string, token: string, send: Send): Twilio => async (method, path, fields) => {
  try {
    const res = await send(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${path}`, { method, headers: { Authorization: `Basic ${btoa(`${sid}:${token}`)}`, ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(fields ? { body: new URLSearchParams(fields).toString() } : {}), signal: AbortSignal.timeout(WAIT_MS) });
    const data: any = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data, error: res.status === 401 ? 'Twilio didn’t accept the keys on your relay.' : `Twilio said: ${String(data?.message || `error ${res.status}`).slice(0, 300)}` };
  } catch { return { ok: false, status: 0, data: {}, error: 'Couldn’t reach Twilio. Try again.' }; }
};

interface Ctx { env: PhoneEnv; now: number; plan: PhonePlan | null; twilio: Twilio }

async function fromTwilio(what: string, url: URL, f: URLSearchParams, { env, now, plan, twilio }: Ctx): Promise<Response> {
  const kv = env.RELAY_KV, at = `${url.origin}/phone`, q = url.searchParams;
  const answer = (inner: string) => new Response(twiml(inner), { headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' } });
  const tell = async (source: string, body: Record<string, unknown>) => {
    const event = { id: newEventId(now), source, receivedAt: new Date(now).toISOString(), body: JSON.stringify(body), contentType: 'application/json' };
    await kv.put(`ev:${event.id}`, JSON.stringify(await sealEvent(env.STORAGE_KEY, event)), { expirationTtl: EVENT_TTL_SECONDS });
  };
  // The customer's own call, even when this is about the phone being rung for it.
  const call = q.get('c') || f.get('CallSid') || '', from = q.has('f') ? (q.get('f') ? `+${q.get('f')}` : '') : f.get('From') || '', known = E164.test(from);
  const phone = (status: string, by?: string) => tell('phone', { from, to: plan?.number || f.get('To'), callId: call, status, direction: 'inbound', ...(by ? { by } : {}) });
  const mark = async (state: string) => { const was = await kv.get(`phone:c:${call}`); await kv.put(`phone:c:${call}`, state, { expirationTtl: CALL_TTL }); return was; };
  const missed = async () => {
    const was = await kv.get(`phone:c:${call}`);
    if (was === 'missed' || was === 'answered') return;
    await mark('missed');
    await phone('no-answer');
    if (!plan?.missedText || !plan.texts || !canText(from, plan.number)) return;
    // Once in 12 hours, however many times they try.
    if ((await kv.bump(`phone:sorry:${(await hmacHex(env.STORAGE_KEY, `sorry|${from}`)).slice(0, 32)}`, DAY / 2)) > 1 || (await kv.bump('phone:texts', DAY)) > TEXTS_A_DAY) return;
    const r = await twilio('POST', 'Messages.json', { To: from, From: plan.number, Body: plan.missedText, StatusCallback: `${at}/sent` });
    if (r.ok) await tell('text', { out: true, to: from, text: plan.missedText, ref: String(r.data.sid || ''), callId: call });
  };
  /** Nobody can take it: a message, or goodbye. */
  const leave = async (words: string) => {
    await missed();
    return plan?.voicemail ? answer(`${say(plan, words)}<Record action="${at}/left" method="POST" maxLength="${MAX_MESSAGE}" timeout="5" finishOnKey="#" playBeep="true" recordingStatusCallback="${at}/recorded?f=${known ? from.slice(1) : ''}" recordingStatusCallbackMethod="POST"/>`) : answer(`${say(plan ?? {}, plan ? words.replace(/\s*Leave a message[^.]*\./i, '') : 'Sorry, we can’t take your call at the moment.')}<Hangup/>`);
  };
  const team = plan?.teams.find((t) => t.id === q.get('t')) ?? plan?.teams[0];

  switch (what) {
    case 'voice': {
      await mark('ringing');
      await phone('ringing');
      if (!plan) return leave('');
      if (!isOpenAt(plan, now)) return leave(plan.closedWords);
      if (!plan.menu.length) return answer(say(plan, plan.greeting) + go(`${at}/ring`));
      return answer(gather(`${at}/key`, 6, say(plan, `${plan.greeting} ${menuWords(plan)}`)) + go(`${at}/ring`));
    }
    case 'key': {
      const m = plan?.menu.find((x) => x.key === f.get('Digits'));
      if (!plan) return leave('');
      if (m) return answer(go(`${at}/ring?t=${m.team}`));
      // One more go, then whoever answers by default.
      return answer(q.get('again') ? go(`${at}/ring`) : gather(`${at}/key?again=1`, 6, say(plan, `Sorry, that isn’t one of the choices. ${menuWords(plan)}`)) + go(`${at}/ring`));
    }
    case 'ring': {
      if (!plan || !team?.people.length) return leave(plan?.busyWords ?? '');
      const n = Math.max(0, Math.min(99, Number(q.get('n')) || 0)), steps = team.together ? 1 : team.people.length, round = Math.floor(n / steps);
      if (round > plan.holds) return leave(plan.busyWords);
      const phones = team.together ? team.people : [team.people[n % steps]];
      const hold = n > 0 && n % steps === 0 ? say(plan, 'Thanks for holding. We’re still trying to reach someone.') : '';
      const about = `t=${team.id}&c=${call}&f=${known ? from.slice(1) : ''}`;
      return answer(hold + ringPhones(plan, phones, `${at}/after?t=${team.id}&n=${n}`, (p) => `${at}/ask?${about}&p=${p.phone.slice(1)}`));
    }
    // On a colleague's phone, before the caller's put through. A voicemail can't press a key.
    case 'ask': return answer(plan ? `${gather(`${at}/take${url.search}`, 8, say(plan, `Call for ${plan.business || 'the business'}, ${team?.name}. Press 1 to take it.`))}<Hangup/>` : '<Hangup/>');
    case 'take': {
      if (f.get('Digits') !== '1') return answer('<Hangup/>');
      await mark('answered');
      await phone('answered', plan?.teams.flatMap((t) => t.people).find((p) => p.phone === `+${q.get('p')}`)?.name);
      return answer('');
    }
    case 'after': return f.get('DialBridged') === 'true' || (await kv.get(`phone:c:${call}`)) === 'answered' ? answer('<Hangup/>') : answer(go(`${at}/ring?t=${team?.id ?? ''}&n=${(Number(q.get('n')) || 0) + 1}`));
    case 'left': return answer(`${say(plan ?? {}, 'Thanks. Goodbye.')}<Hangup/>`);
    case 'recorded': {
      const ref = f.get('RecordingSid') || '', seconds = Number(f.get('RecordingDuration')) || 0;
      if (f.get('RecordingStatus') === 'completed' && /^RE[0-9a-f]{32}$/.test(ref) && seconds > 1) await tell('voicemail', { callId: f.get('CallSid'), from: known ? from : '', recording: ref, seconds });
      return new Response(null, { status: 204 });
    }
    case 'status': {
      if (!['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(f.get('CallStatus') || '')) return new Response(null, { status: 204 });
      if ((await kv.get(`phone:c:${call}`)) === 'answered') await phone('completed');
      else await missed(); // they rang off before anyone could take it
      return new Response(null, { status: 204 });
    }
    // Ringing out: the colleague first, so a customer never picks up to nobody.
    case 'out': return /^\d{8,15}$/.test(q.get('to') || '') && plan ? answer(`${gather(`${at}/join?to=${q.get('to')}`, 8, say(plan, 'Press 1 to ring your customer.'))}<Hangup/>`) : answer('<Hangup/>');
    case 'join': {
      const to = `+${q.get('to')}`;
      return f.get('Digits') === '1' && plan && !costlyNumber(to) ? answer(`<Dial callerId="${plan.number}" timeout="40"><Number>${to}</Number></Dial>`) : answer('<Hangup/>');
    }
    case 'text': {
      const pictures = Math.min(10, Number(f.get('NumMedia')) || 0);
      if (known) await tell('text', { from, text: `${(f.get('Body') || '').slice(0, 1600)}${pictures ? `\n[${pictures === 1 ? 'A picture or file' : `${pictures} pictures or files`}. See it in Twilio]` : ''}`.trim(), ref: f.get('MessageSid') });
      return answer('');
    }
    case 'sent': {
      if (['failed', 'undelivered'].includes(f.get('MessageStatus') || '')) await tell('text-failed', { ref: f.get('MessageSid'), code: String(f.get('ErrorCode') || '').slice(0, 10) });
      return new Response(null, { status: 204 });
    }
  }
  return json({ error: 'Not found.' }, 404);
}
