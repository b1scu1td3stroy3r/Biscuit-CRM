import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newStorageKey, openEvent } from '../packages/storage/src/edgeWorkerRelay';
import { CALLS_A_DAY, handlePhoneRequest, twilioSignature } from '../packages/storage/src/phoneRelay';
import { canText, cleanPlan, costlyNumber, isOpenAt, newPlan, PhonePlan, planProblems, say } from '../packages/storage/src/phonePlan';
import { deleteMessage, keepLineEvent, lineNumbers, loadPlan, recordOurText, savePlan, sendText } from '../packages/storage/src/phoneLine';
import { keepPhoneEvent, loadPhoneSetup, missedCallers, notePerson, savePhoneSetup } from '../packages/storage/src/missedCalls';
import { parseCallEvent } from '../packages/storage/src/telephony';
import { inboxItems } from '../packages/storage/src/customerInbox';

const SID = `AC${'a'.repeat(32)}`, TOKEN = 'twilio-auth-token-1234567890', PULL = 'pull-token-123', AT = 'https://r.workers.dev';
const OPEN = Date.parse('2026-12-29T10:00:00Z'), SHUT = Date.parse('2026-12-29T22:00:00Z');
const hex = (c: string) => c.repeat(32), CALL = `CA${hex('1')}`, THEM = '+447700900121', SAM = '+447700900001', PRIYA = '+447700900002', US = '+447700900999';
const plan = (over: Partial<PhonePlan> = {}): PhonePlan => ({ ...newPlan('Bean & Co'), number: US, texts: true, teams: [{ id: 'sales', name: 'Sales', people: [{ name: 'Sam', phone: SAM }, { name: 'Priya', phone: PRIYA }], together: false }, { id: 'fix', name: 'Repairs', people: [{ name: 'Priya', phone: PRIYA }], together: false }], menu: [{ key: '1', team: 'sales' }, { key: '2', team: 'fix' }], holds: 1, ...over });

function world() {
  const store = new Map<string, string>(), asked: { url: string; method: string; body: URLSearchParams; auth: string }[] = [];
  const kv = {
    async get(k: string) { return store.get(k) ?? null; }, async put(k: string, v: string) { store.set(k, v); }, async delete(k: string) { store.delete(k); },
    async list() { return { keys: [], list_complete: true }; }, async bump(k: string) { const n = (Number(store.get(k)) || 0) + 1; store.set(k, String(n)); return n; },
  };
  const env = { RELAY_KV: kv, SIGNING_SECRET: 's', PULL_TOKEN: PULL, STORAGE_KEY: newStorageKey(), TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: TOKEN } as any;
  let reply: (url: string, method: string) => Response = (u) => new Response(JSON.stringify(u.includes('Messages') ? { sid: `SM${hex(String(asked.length % 10))}` } : {}), { status: 200 });
  const send = async (url: string, o: any = {}) => { asked.push({ url, method: o.method ?? 'GET', body: new URLSearchParams(o.body), auth: o.headers?.Authorization }); return reply(url, o.method ?? 'GET'); };
  const biscuit = (method: string, path: string, body?: unknown, now = OPEN, token = PULL) => handlePhoneRequest(new Request(`${AT}/phone/${path}`, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, now, send) as Promise<Response>;
  const twilio = async (path: string, fields: Record<string, string> = {}, now = OPEN, sig?: string) => {
    const url = path.startsWith('http') ? path : `${AT}/phone/${path}`, f = new URLSearchParams({ AccountSid: SID, CallSid: CALL, From: THEM, To: US, ...fields });
    const r = (await handlePhoneRequest(new Request(url, { method: 'POST', headers: { 'X-Twilio-Signature': sig ?? (await twilioSignature(TOKEN, url, f)), 'Content-Type': 'application/x-www-form-urlencoded' }, body: f.toString() }), env, now, send))!;
    return { status: r.status, xml: (await r.text()).replace(/&amp;/g, '&') };
  };
  const events = async () => Promise.all([...store].filter(([k]) => k.startsWith('ev:')).sort(([a], [b]) => a.localeCompare(b)).map(async ([, v]) => { const e = await openEvent(env.STORAGE_KEY, JSON.parse(v)); return { source: e.source, ...JSON.parse(e.body) }; }));
  return { env, store, asked, biscuit, twilio, events, answers: (f: typeof reply) => { reply = f; } };
}
/** Goes wherever the answer says to next. */
const next = (xml: string) => /<Redirect[^>]*>([^<]+)</.exec(xml)?.[1] ?? /<Dial[^>]*action="([^"]+)"/.exec(xml)?.[1] ?? '';
const rung = (xml: string) => [...xml.matchAll(/<Number[^>]*>([^<]+)</g)].map((m) => m[1]);
const askUrl = (xml: string) => /<Number url="([^"]+)"/.exec(xml)![1];

let w: ReturnType<typeof world>;
beforeEach(async () => { w = world(); await Promise.all(db.tables.map((t) => t.clear())); });
const use = (p: Partial<PhonePlan> = {}) => w.biscuit('PUT', 'plan', plan(p));

describe('only Twilio, for this account, is listened to', () => {
  it('signs the way Twilio’s own example says', async () => {
    // From Twilio's security page: https://mycompany.com/myapp.php?foo=1&bar=2 with the token 12345.
    expect(await twilioSignature('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', new URLSearchParams({ Digits: '1234', To: '+18005551212', From: '+14158675310', Caller: '+14158675310', CallSid: 'CA1234567890ABCDE' }))).toBe('GvWf1cFY/Q7PnoempGyD5oXAezc=');
  });
  it('turns away a forged, missing, or altered request, and another account’s', async () => {
    await use();
    expect((await w.twilio('voice', {}, OPEN, 'bm9wZQ==')).status).toBe(403);
    expect((await w.twilio('voice', {}, OPEN, '')).status).toBe(403);
    const good = await twilioSignature(TOKEN, `${AT}/phone/out?to=447700900121`, new URLSearchParams({ AccountSid: SID, CallSid: CALL, From: THEM, To: US }));
    expect((await w.twilio('out?to=447700900122', {}, OPEN, good)).status).toBe(403);
    expect((await w.twilio('voice', { AccountSid: `AC${'b'.repeat(32)}` })).status).toBe(403);
    expect(await w.events()).toEqual([]);
  });
  it('and only Biscuit can change anything', async () => {
    for (const [m, p] of [['PUT', 'plan'], ['GET', 'numbers'], ['POST', 'send'], ['POST', 'call'], ['GET', `message/RE${hex('1')}`]]) expect((await w.biscuit(m, p, undefined, OPEN, 'wrong')).status).toBe(401);
    expect(w.asked).toEqual([]);
  });
  it('says what’s missing when the relay has no Twilio keys', async () => {
    delete w.env.TWILIO_AUTH_TOKEN;
    expect((await w.biscuit('GET', 'numbers')).status).toBe(409);
    expect((await w.twilio('voice')).status).toBe(403);
  });
  it('leaves other addresses alone', async () => { expect(await handlePhoneRequest(new Request(`${AT}/events`), w.env)).toBeNull(); });
  it('keeps colleagues’ numbers sealed', async () => { await use(); expect(w.store.get('phone:plan')).not.toContain('7700900'); });
});

describe('a call coming in', () => {
  it('menu, first phone doesn’t answer, second takes it', async () => {
    await use();
    const a = await w.twilio('voice');
    expect(a.xml).toContain('Thanks for calling Bean & Co. For Sales, press 1. For Repairs, press 2.');
    let x = (await w.twilio('key', { Digits: '1' })).xml;
    x = (await w.twilio(next(x))).xml;
    expect(rung(x)).toEqual([SAM]);
    x = (await w.twilio(next(x), { DialCallStatus: 'no-answer', DialBridged: 'false' })).xml;
    x = (await w.twilio(next(x))).xml;
    expect(rung(x)).toEqual([PRIYA]);
    const ask = await w.twilio(askUrl(x), { CallSid: `CA${hex('9')}`, From: THEM, To: PRIYA });
    expect(ask.xml).toContain('Call for Bean & Co, Sales. Press 1 to take it.');
    expect((await w.twilio(/action="([^"]+)"/.exec(ask.xml)![1], { CallSid: `CA${hex('9')}`, Digits: '1' })).xml).toMatch(/<Response><\/Response>$/);
    expect((await w.twilio(next(x), { DialCallStatus: 'completed', DialBridged: 'true' })).xml).toContain('<Hangup/>');
    await w.twilio('status', { CallStatus: 'completed' });
    expect((await w.events()).map((e) => [e.status, e.callId, e.from, e.by])).toEqual([['ringing', CALL, THEM, undefined], ['answered', CALL, THEM, 'Priya'], ['completed', CALL, THEM, undefined]]);
  });
  it('a colleague’s voicemail can’t swallow it, and nobody free means a message', async () => {
    await use({ menu: [], holds: 1, missedText: 'Sorry we missed you.' });
    let x = (await w.twilio('voice')).xml; const order: string[] = [];
    for (let i = 0; i < 20 && !x.includes('<Record'); i++) {
      if (x.includes('<Dial')) { order.push(...rung(x)); expect((await w.twilio(askUrl(x).replace('/ask', '/take'), { Digits: '' })).xml).toContain('<Hangup/>'); x = (await w.twilio(next(x), { DialCallStatus: 'completed', DialBridged: 'false' })).xml; } else x = (await w.twilio(next(x))).xml;
    }
    expect(order).toEqual([SAM, PRIYA, SAM, PRIYA]);
    expect(x).toContain('Leave a message after the tone');
    await w.twilio(`recorded?f=${THEM.slice(1)}`, { RecordingSid: `RE${hex('2')}`, RecordingStatus: 'completed', RecordingDuration: '14' });
    await w.twilio('status', { CallStatus: 'completed' });
    expect((await w.events()).map((e) => e.status ?? e.source)).toEqual(['ringing', 'no-answer', 'text', 'voicemail']);
    expect(Object.fromEntries(w.asked[0].body)).toMatchObject({ To: THEM, From: US, Body: 'Sorry we missed you.' });
    // Ringing again soon doesn't get them another text.
    await w.twilio('status', { CallSid: `CA${hex('3')}`, CallStatus: 'no-answer' });
    expect(w.asked).toHaveLength(1);
  });
  it('rings everyone at once if that’s chosen', async () => {
    await use({ menu: [], teams: [{ ...plan().teams[0], together: true }] });
    expect(rung((await w.twilio('ring')).xml)).toEqual([SAM, PRIYA]);
  });
  it('closed: straight to a message, or just says so', async () => {
    await use();
    expect((await w.twilio('voice', {}, SHUT)).xml).toMatch(/We’re closed.*<Record/);
    await use({ voicemail: false });
    const x = (await w.twilio('voice', { CallSid: `CA${hex('4')}` }, SHUT)).xml;
    expect(x).toContain('We’re closed at the moment.'); expect(x).toContain('<Hangup/>'); expect(x).not.toMatch(/tone|<Record/);
  });
  it('a wrong key gets one more go, then whoever answers by default', async () => {
    await use();
    const x = (await w.twilio('key', { Digits: '9' })).xml;
    expect(x).toContain('isn’t one of the choices');
    expect(next((await w.twilio('key?again=1', { Digits: '9' })).xml)).toBe(`${AT}/phone/ring`);
  });
  it('they ring off while it’s ringing: missed. Hidden numbers get a message but no text', async () => {
    await use({ missedText: 'Sorry' });
    await w.twilio('voice'); await w.twilio('status', { CallStatus: 'completed' });
    expect((await w.events()).map((e) => e.status ?? e.source)).toEqual(['ringing', 'no-answer', 'text']);
    const id = `CA${hex('5')}`; w.asked.length = 0;
    await w.twilio('voice', { CallSid: id, From: 'anonymous' }, SHUT);
    await w.twilio('recorded?f=', { CallSid: id, RecordingSid: `RE${hex('5')}`, RecordingStatus: 'completed', RecordingDuration: '9' });
    expect(w.asked).toEqual([]);
    expect((await w.events()).at(-1)).toMatchObject({ source: 'voicemail', from: '', recording: `RE${hex('5')}` });
  });
  it('still answers politely with nothing set up', async () => { expect((await w.twilio('voice')).xml).toMatch(/can’t take your call.*<Hangup\/>/); });
  it('words can’t become instructions', async () => {
    await use({ menu: [], greeting: '</Say><Dial>+449001234567</Dial><Say>' });
    const url = `${AT}/phone/voice`, f = new URLSearchParams({ AccountSid: SID, CallSid: CALL, From: THEM, To: US });
    const raw = await (await handlePhoneRequest(new Request(url, { method: 'POST', headers: { 'X-Twilio-Signature': await twilioSignature(TOKEN, url, f) }, body: f.toString() }), w.env, OPEN))!.text();
    expect(raw).not.toContain('<Dial>'); expect(raw).toContain('&lt;Dial&gt;');
  });
});

describe('going out', () => {
  it('rings the colleague first, then the customer from the business’s number', async () => {
    await use();
    expect((await w.biscuit('POST', 'call', { to: THEM, me: SAM })).status).toBe(200);
    expect(Object.fromEntries(w.asked[0].body)).toMatchObject({ To: SAM, From: US, Url: `${AT}/phone/out?to=447700900121` });
    expect((await w.twilio('out?to=447700900121')).xml).toContain('Press 1 to ring your customer');
    expect((await w.twilio('join?to=447700900121', { Digits: '1' })).xml).toContain(`<Dial callerId="${US}" timeout="40"><Number>${THEM}</Number></Dial>`);
    expect((await w.twilio('join?to=447700900121', { Digits: '' })).xml).not.toContain('<Dial');
  });
  it('a stolen key can’t ring premium numbers, strangers’ phones, or all day', async () => {
    await use();
    expect((await w.biscuit('POST', 'call', { to: '+449012345678', me: SAM })).status).toBe(400);
    expect((await w.biscuit('POST', 'call', { to: THEM, me: '+447700900555' })).status).toBe(400);
    expect((await w.twilio('join?to=449012345678', { Digits: '1' })).xml).not.toContain('<Dial');
    w.store.set('phone:calls', String(CALLS_A_DAY));
    expect((await w.biscuit('POST', 'call', { to: THEM, me: SAM })).status).toBe(429);
    expect(w.asked).toEqual([]);
  });
  it('a text goes once, however many times it’s pressed', async () => {
    await use();
    const m = { id: 'message-0001', to: THEM, text: 'On our way' };
    expect(await (await w.biscuit('POST', 'send', m)).json()).toHaveProperty('ref');
    expect((await w.biscuit('POST', 'send', m)).status).toBe(409);
    expect(w.asked).toHaveLength(1);
  });
  it('passes on what Twilio says is wrong, and never the token', async () => {
    await use(); w.answers(() => new Response('{"message":"The number is unverified."}', { status: 400 }));
    const t = await (await w.biscuit('POST', 'send', { id: 'message-0002', to: THEM, text: 'x' })).text();
    expect(t).toContain('unverified'); expect(t).not.toContain(TOKEN);
  });
  it('numbers: lists them, and points one here', async () => {
    w.answers(() => new Response(JSON.stringify({ incoming_phone_numbers: [{ sid: `PN${hex('1')}`, phone_number: US, capabilities: { voice: true, sms: true }, voice_url: 'https://other.example/x' }] })));
    expect(await (await w.biscuit('GET', 'numbers')).json()).toEqual({ numbers: [{ id: `PN${hex('1')}`, number: US, calls: true, texts: true, ours: false, other: true }] });
    expect((await w.biscuit('POST', `numbers/PN${hex('1')}`)).status).toBe(409); // nothing to follow yet
    await use(); await w.biscuit('POST', `numbers/PN${hex('1')}`);
    expect(Object.fromEntries(w.asked.at(-1)!.body)).toMatchObject({ VoiceUrl: `${AT}/phone/voice`, SmsUrl: `${AT}/phone/text`, StatusCallback: `${AT}/phone/status` });
  });
  it('only Twilio’s own demo counts as a number nobody’s using', async () => {
    const other = async (voice_url: string) => { w.answers(() => new Response(JSON.stringify({ incoming_phone_numbers: [{ sid: `PN${hex('1')}`, phone_number: US, voice_url }] }))); return ((await (await w.biscuit('GET', 'numbers')).json()) as any).numbers[0].other; };
    expect([await other(''), await other('https://demo.twilio.com/welcome/voice/'), await other('https://pbx.example/?x=demo.twilio.com')]).toEqual([false, false, true]);
  });
  it('voicemails play through the relay', async () => {
    w.answers(() => new Response('sound'));
    const r = await w.biscuit('GET', `message/RE${hex('1')}`);
    expect([r.headers.get('content-type'), await r.text()]).toEqual(['audio/mpeg', 'sound']);
    expect((await w.biscuit('GET', 'message/..%2F..')).status).toBe(404);
  });
});

describe('the plan', () => {
  it('is made safe, whatever’s in it', () => {
    expect(cleanPlan(null)).toEqual(newPlan());
    const p = cleanPlan({ number: 'x', ring: 9999, teams: [{ id: 'a', people: [{ phone: 'bad' }, { phone: SAM }, { phone: SAM }] }, { id: 'a' }, null], menu: [{ key: '1', team: 'a' }, { key: '1', team: 'a' }, { key: '#', team: 'a' }, { key: '2', team: 'gone' }], opens: '99:99', days: [1, 1, 9] });
    expect([p.number, p.ring, p.teams.length, p.teams[0].people.length, p.menu.length, p.opens, p.days]).toEqual(['', 20, 1, 1, 1, '09:00', [1]]);
  });
  it('says what’s wrong', () => {
    expect(planProblems(plan())).toEqual([]);
    expect(planProblems(plan({ number: SAM }))[0]).toMatch(/call itself/);
    expect(planProblems(plan({ texts: false, missedText: 'x' }))[0]).toMatch(/can’t send texts/);
  });
  it('keeps the hours of the business’s own clock', () => {
    const p = plan(), at = (iso: string) => Date.parse(iso);
    expect([isOpenAt(p, at('2026-12-29T08:59:00Z')), isOpenAt(p, at('2026-12-29T09:00:00Z')), isOpenAt(p, at('2026-12-29T17:00:00Z')), isOpenAt(p, at('2026-12-27T10:00:00Z'))]).toEqual([false, true, false, false]);
    expect(isOpenAt(p, at('2026-07-01T08:30:00Z'))).toBe(true); // summer time
    expect(isOpenAt(plan({ holidays: ['2026-12-29'] }), OPEN)).toBe(false);
    expect(isOpenAt(plan({ zone: 'America/New_York', country: 'US' }), OPEN)).toBe(false);
  });
  it('knows which numbers cost, and which can be texted', () => {
    for (const n of ['+449012345678', '+447012345678', '+448712345678', '+19005551234', '+870773111111', 'junk']) expect(costlyNumber(n)).toBe(true);
    for (const n of [THEM, '+441925555555', '+35315251234', '+8801712345678', '+886212345678', '+12125550123', '+442079460000']) expect(costlyNumber(n)).toBe(false);
    expect([canText(THEM, US), canText('+441925555555', US), canText('+12125550123', US), canText('+12125550123', '+13105550100')]).toEqual([true, false, false, true]);
  });
  it('reads in the right accent', () => { expect([say({}, 'a'), say({ country: 'US' }, 'a'), say({ country: 'NZ' }, 'a')].map((x) => /"(.+)"/.exec(x)![1])).toEqual(['en-GB', 'en-US', 'en-AU']); });
});

describe('in Biscuit', () => {
  const relay = { url: AT, pullToken: PULL, storageKey: 'x' };
  const o = () => ({ relay, send: ((u: string, i: any) => handlePhoneRequest(new Request(u, i), w.env, OPEN, async (url, x: any = {}) => { w.asked.push({ url, method: x.method, body: new URLSearchParams(x.body), auth: '' }); return new Response(`{"sid":"SM${hex('7')}"}`); })) as any });
  const collect = async () => { for (const [k, v] of [...w.store].filter(([k]) => k.startsWith('ev:')).sort()) { const e = await openEvent(w.env.STORAGE_KEY, JSON.parse(v)); if (!(await keepLineEvent(e.source, e.body, e.receivedAt))) await keepPhoneEvent(parseCallEvent(e.body, e.contentType)!, e.receivedAt); w.store.delete(k); } };
  const list = async () => missedCallers(await db.phoneEvents.toArray(), [], [], OPEN + 600_000);

  it('saves beside the ring-back settings without disturbing them', async () => {
    await savePhoneSetup({ hours: 2, text: 'Hi' }); await savePlan(plan(), o());
    expect((await loadPlan())!.teams[0].name).toBe('Sales'); expect((await loadPhoneSetup()).hours).toBe(2);
    await expect(savePlan(plan({ number: '' }), o())).rejects.toThrow(/number customers ring/);
  });
  it('an older relay is told to update', async () => {
    await expect(lineNumbers({ relay, send: (async () => new Response('{"error":"Not found."}', { status: 404 })) as any })).rejects.toThrow(/needs updating/);
    await expect(lineNumbers({ relay: null })).rejects.toThrow(/Connect your relay/);
  });
  it('a voicemail lands on the ring-back list, and clears like any other', async () => {
    await savePlan(plan(), o());
    await w.twilio('voice', {}, SHUT - 12 * 3600_000 - 3600_000 * 2); // 8am, closed
    await w.twilio(`recorded?f=${THEM.slice(1)}`, { RecordingSid: `RE${hex('2')}`, RecordingStatus: 'completed', RecordingDuration: '14' });
    await collect();
    const [m] = (await list()).waiting;
    expect(m).toMatchObject({ phone: THEM, sure: true, messages: [{ recording: `RE${hex('2')}`, seconds: 14 }] });
    expect(inboxItems({ enquiries: [], tickets: [], responses: [], invites: [], portal: [], contacts: [], missed: [m] })[0].about).toBe('Left a message');
    await deleteMessage(m.messages[0].id, m.messages[0].recording!, o());
    expect((await list()).waiting[0].messages[0].gone).toBe(true);
    await notePerson(m, 'done', 'Sam', new Date(OPEN + 1000)); expect((await list()).waiting).toEqual([]);
  });
  it('two hidden numbers are two callers', async () => {
    for (const c of ['a', 'b']) await keepLineEvent('voicemail', JSON.stringify({ callId: c, from: '', recording: `RE${hex(c)}`, seconds: 5 }), new Date(OPEN).toISOString());
    const x = (await list()).waiting; expect(x.map((m) => m.name)).toEqual(['Hidden number', 'Hidden number']);
    await notePerson(x[0], 'done', 'Sam', new Date(OPEN + 1000)); expect((await list()).waiting).toHaveLength(1);
  });
  it('who took a call is known', async () => {
    await savePlan(plan(), o()); await w.twilio('voice'); await w.twilio(`take?t=sales&c=${CALL}&f=${THEM.slice(1)}&p=${PRIYA.slice(1)}`, { Digits: '1' }); await collect();
    expect((await db.phoneEvents.toArray()).find((e) => e.kind === 'answered')).toMatchObject({ by: 'Priya', phone: THEM });
  });
  it('texts are one conversation, and one that doesn’t arrive says so', async () => {
    await db.contacts.add({ name: 'Ann', email: '', phone: '07700 900121', stage: 'Lead', accountNumber: 'A' } as any);
    await savePlan(plan(), o());
    await w.twilio('text', { Body: 'Are you coming?', MessageSid: `SM${hex('1')}` });
    for (const [, v] of [...w.store].filter(([k]) => k.startsWith('ev:'))) { const e = await openEvent(w.env.STORAGE_KEY, JSON.parse(v)); await keepLineEvent(e.source, e.body, e.receivedAt); }
    await collect(); // the same text, from a second computer
    const ref = await sendText({ id: 'message-0009', to: '07700 900121', text: 'Yes, 10 minutes' }, o());
    await recordOurText({ to: THEM, name: 'Ann', contactId: 1, text: 'Yes, 10 minutes', ref, by: 'Sam' });
    const [e, ...more] = await db.enquiries.toArray();
    expect([more.length, e.via, e.name, e.said!.map((s) => s.text)]).toEqual([0, 'sms', 'Ann', ['Are you coming?', 'Yes, 10 minutes']]);
    const items = async () => inboxItems({ enquiries: await db.enquiries.toArray(), tickets: [], responses: [], invites: [], portal: [], contacts: await db.contacts.toArray() });
    expect((await items())[0]).toMatchObject({ via: 'sms', answered: true, phone: THEM });
    await w.twilio('sent', { MessageSid: ref, MessageStatus: 'undelivered', ErrorCode: '30003' }); await collect();
    expect((await db.enquiries.toArray())[0].said![1].failed).toMatch(/off or out of signal/);
    expect((await items())[0].answered).toBe(false);
  });
  it('won’t text a landline', async () => { await savePlan(plan(), o()); await expect(sendText({ id: 'message-0010', to: '01925 555555', text: 'x' }, o())).rejects.toThrow(/can get texts/); });
  it('junk from the relay is ignored', async () => { for (const b of ['x', 'null', '{}', '{"ref":"../"}']) expect(await keepLineEvent('text', b, new Date().toISOString())).toBe(true); expect(await db.enquiries.count()).toBe(0); expect(await keepLineEvent('phone', '{}', '')).toBe(false); });
});
