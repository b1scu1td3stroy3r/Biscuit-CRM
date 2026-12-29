// packages/storage/src/phoneLine.ts
//
// Biscuit's side of the phone system: saves how calls are answered and gives it to
// the relay (phoneRelay.ts), sends and collects texts, and plays voicemails.
//
// The plan is shared with the team, next to the ring-back settings. Texts become
// conversations in the customer inbox, like WhatsApp ones. A voicemail's sound
// stays with the phone company until somebody deletes it: only that there was one
// is kept here.

import { keepChat } from './chatApps';
import { db } from './db';
import type { RelaySettings } from './edgeWorkerRelay';
import { loadRelaySettings } from './relayClient';
import { canText, cleanPlan, PhonePlan, planProblems } from './phonePlan';
import { toE164 } from './telephony';
import { isSample } from './workspace';

type Send = typeof fetch;
const NO_RELAY = 'Connect your relay first, under Ring.';

async function ask<T>(method: string, path: string, body?: unknown, o: { send?: Send; relay?: RelaySettings | null } = {}): Promise<T> {
  // The relay belongs to the real business, whichever one is on the screen.
  if (isSample()) throw new Error('The sample business can’t use a real phone number.');
  const s = o.relay === undefined ? loadRelaySettings() : o.relay;
  if (!s) throw new Error(NO_RELAY);
  let res: Response;
  try {
    res = await (o.send ?? fetch)(`${s.url.replace(/\/+$/, '')}/phone/${path}`, { method, headers: { Authorization: `Bearer ${s.pullToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new Error('Couldn’t reach your relay. Check you’re online and try again.'); }
  if (path.startsWith('message/') && method === 'GET' && res.ok) return (await res.blob()) as T;
  const out: any = await res.json().catch(() => ({}));
  if (res.ok) return out as T;
  // A relay from before this was added has never heard of /phone.
  throw new Error(res.status === 404 && out.error === 'Not found.' ? 'Your relay needs updating before it can answer calls. Deploy it again, then try once more.' : res.status === 401 ? 'The relay refused the pull token.' : String(out.error || `The relay returned ${res.status}.`));
}

export interface LineNumber { id: string; number: string; calls: boolean; texts: boolean; /** It already comes to this relay. */ ours: boolean; /** Something else answers it now. */ other: boolean }
export const lineNumbers = async (o?: Parameters<typeof ask>[3]) => (await ask<{ numbers: LineNumber[] }>('GET', 'numbers', undefined, o)).numbers;
export const answerNumber = (id: string, o?: Parameters<typeof ask>[3]) => ask<{ connected: true }>('POST', `numbers/${id}`, {}, o);

export const loadPlan = async (): Promise<PhonePlan | null> => { const r = await db.phoneSetup.get('plan'); return r ? cleanPlan(r) : null; };
/** Gives it to the relay first, so the team never sees a plan that isn't the one being followed. */
export async function savePlan(p: PhonePlan, o?: Parameters<typeof ask>[3]): Promise<PhonePlan> {
  const plan = { ...cleanPlan(p), updatedAt: new Date().toISOString() }, problems = planProblems(plan);
  if (problems.length) throw new Error(problems.join(' '));
  await ask('PUT', 'plan', plan, o);
  // An update keeps what team sync has written on the row.
  const { id, ...rest } = plan;
  if (!(await db.phoneSetup.update(id, rest as any))) await db.phoneSetup.put(plan);
  return plan;
}

/** Sends one text from the business's number. `id` is made once for each message, so pressing twice can't send two. */
export async function sendText(m: { id: string; to: string; text: string }, o?: Parameters<typeof ask>[3]): Promise<string> {
  const plan = await loadPlan(), to = toE164(m.to);
  if (!plan?.texts) throw new Error('Your number can’t send texts.');
  if (!m.text.trim()) throw new Error('Write a message.');
  if (m.text.length > 1600) throw new Error('A text can be up to 1,600 characters.');
  if (!to || !canText(to, plan.number)) throw new Error('That doesn’t look like a number that can get texts.');
  return (await ask<{ ref: string }>('POST', 'send', { id: m.id, to, text: m.text.trim() }, o)).ref;
}
/** Rings the colleague's own phone, then the customer, who sees the business's number. */
export async function callFromUs(to: string, me: string, o?: Parameters<typeof ask>[3]): Promise<void> {
  const number = toE164(to);
  if (!number) throw new Error('That number doesn’t look right.');
  await ask('POST', 'call', { to: number, me }, o);
}
export const hearMessage = (recording: string, o?: Parameters<typeof ask>[3]) => ask<Blob>('GET', `message/${recording}`, undefined, o);
export async function deleteMessage(eventId: string, recording: string, o?: Parameters<typeof ask>[3]): Promise<void> {
  await ask('DELETE', `message/${recording}`, undefined, o);
  await db.phoneEvents.update(eventId, { gone: true });
}

/** Puts one we sent into the conversation with them, so a reply lands in the same place. */
export const recordOurText = (m: { to: string; name: string; contactId?: number; text: string; ref: string; by: string }) =>
  keepChat({ via: 'sms', contactId: m.contactId, name: m.name === 'Unknown caller' ? m.to : m.name, phone: m.to, by: m.by, said: [{ at: new Date().toISOString(), from: 'us', by: m.by, to: 'Text', text: m.text, ref: m.ref }] });

// --------------------------------------------------- what the relay hands over

const WHY: Record<string, string> = { 21610: 'they’ve texted STOP to your number', 30003: 'their phone was off or out of signal', 30004: 'their phone blocked it', 30005: 'that number isn’t in use', 30006: 'it’s a landline, or can’t get texts', 30007: 'their network blocked it as spam' };
const REF = /^(SM|MM|RE)[0-9a-f]{32}$/;

/** Keeps a text, a voicemail or a failed text. False if it's something else. */
export async function keepLineEvent(source: string, body: string, receivedAt: string): Promise<boolean> {
  if (!['text', 'text-failed', 'voicemail'].includes(source)) return false;
  let m: any;
  try { m = JSON.parse(body); } catch { return true; }
  if (!m || !REF.test(m.ref ?? m.recording) || Number.isNaN(Date.parse(receivedAt))) return true;
  const at = new Date(receivedAt).toISOString();
  if (source === 'text-failed') {
    const why = WHY[m.code] ?? `the phone company gave no reason${m.code ? ` (code ${m.code})` : ''}`;
    // The one sent by itself after a missed call isn't a conversation, so it just comes off.
    await db.phoneEvents.delete(`texted:${m.ref}`.toLowerCase());
    await db.transaction('rw', db.enquiries, async () => {
      const e = (await db.enquiries.toArray()).find((x) => Array.isArray(x.said) && x.said.some((s) => s?.ref === m.ref));
      if (e) await db.enquiries.update(e.id, { said: e.said!.map((s) => (s.ref === m.ref ? { ...s, failed: why } : s)), updatedAt: new Date().toISOString() });
    });
    return true;
  }
  const call = `id:${String(m.callId ?? '').toLowerCase().slice(0, 120)}`;
  if (source === 'voicemail') {
    const id = `${call}:voicemail:${m.recording}`.toLowerCase();
    if (!(await db.phoneEvents.get(id))) await db.phoneEvents.add({ id, call, kind: 'voicemail', phone: toE164(m.from || '') ?? '', at, recording: m.recording, seconds: Math.min(600, Math.max(0, Math.round(Number(m.seconds) || 0))) });
    return true;
  }
  const phone = toE164((m.out ? m.to : m.from) || '');
  if (!phone) return true;
  if (m.out) { const id = `texted:${m.ref}`.toLowerCase(); if (!(await db.phoneEvents.get(id))) await db.phoneEvents.add({ id, call, kind: 'texted', phone, at, by: 'Biscuit' }); return true; }
  await keepChat({ id: `sms-${m.ref}`.toLowerCase(), via: 'sms', name: phone, phone, by: '', said: [{ at, from: 'them', by: '', text: String(m.text || '').slice(0, 5000) || '[An empty text]', ref: m.ref }] });
  return true;
}
