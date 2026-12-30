// packages/storage/src/surveyStore.ts
//
// Biscuit's side of surveys: putting them live, who to ask, and what came back.
// An invitation and its reply are kept apart, joined by the invitation's ID, so
// a reply collected on one computer is right on another whichever arrives first.

import { Contact, db } from './db';
import { newRecordId } from './contract/ids';
import type { RelayEvent } from './edgeWorkerRelay';
import type { Job } from './jobs';
import { isEmail } from './mailer';
import type { Suppression } from './marketing';
import { loadRelaySettings } from './relayClient';
import { checkReply, cleanSurvey, inviteRef, Survey, SurveyAnswer } from './surveys';
import { FORM_ID, line } from './webForms';
import { askRelay, relayBase } from './webFormStore';
import { isSample } from './workspace';

export interface SurveyInvite {
  id: string;
  surveyId: string;
  contactId?: number;
  customerName: string;
  /** What it was about, such as a job's number, so it's only asked about once. */
  about?: string;
  sentAt: string;
  by?: string;
}
export interface SurveyResponse {
  /** The invitation's ID. */
  id: string;
  surveyId: string;
  score: number;
  answers: SurveyAnswer[];
  receivedAt: string;
  /** Somebody has followed up a low score. */
  handled?: boolean;
  /** Who's looking after it (customerInbox.ts). */
  assignedTo?: string;
  updatedAt: string;
}

/** Scores this low want a call. */
export const LOW = 2;
/** Nobody is asked more often than this. */
export const REST_DAYS = 30;
const DAY = 86_400_000;
const OLD_RELAY = 'Your relay is an older version without surveys. Deploy it again, then publish.';

export function newSurvey(business: string, now = new Date().toISOString()): Survey {
  return {
    id: newRecordId(), title: 'How did we do?', intro: 'It takes less than a minute.', question: 'How happy are you with the work?', low: 'Not at all', high: 'Very',
    questions: [{ key: 'better', label: 'What could we have done better?', type: 'long' }], thanks: 'Thanks for telling us. If something wasn’t right, we’ll be in touch.', business, privacyUrl: '', colour: '#1f2937',
    subject: 'How did we do?', message: `Hello {name},\n\nThanks for choosing {business}. Would you tell us how it went? It takes less than a minute:\n\n{link}\n\nThank you,\n{business}`, createdAt: now, updatedAt: now,
  };
}

/** Checks the email as well as the page. */
export function surveyProblems(s: Survey): string[] {
  const { problems } = cleanSurvey(s);
  if (!s.subject.trim()) problems.push('Give the email a subject.');
  if (!s.message.includes('{link}')) problems.push('The email needs {link} in it, where their link goes.');
  return problems;
}

export async function publishSurvey(s: Survey, fetchImpl: typeof fetch = fetch, now = new Date().toISOString()): Promise<Survey> {
  const problems = surveyProblems(s);
  if (problems.length) throw new Error(problems.join(' '));
  const relay = loadRelaySettings();
  if (!relay) throw new Error('Connect your relay first.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  const { survey } = cleanSurvey(s);
  await askRelay(relay, `/surveys/${s.id}`, { method: 'PUT', body: JSON.stringify(survey) }, fetchImpl, OLD_RELAY);
  const saved: Survey = { ...s, ...survey, publishedAt: now, updatedAt: now };
  await db.surveys.put(saved);
  return saved;
}
/** Takes it off the web. Links already sent say it has finished; replies are kept. */
export async function takeDownSurvey(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const relay = loadRelaySettings();
  if (!relay) throw new Error('Connect the relay this survey is on first.');
  await askRelay(relay, `/surveys/${id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY);
  await db.surveys.update(id, { publishedAt: undefined, updatedAt: new Date().toISOString() });
}

/** Why this customer shouldn't be asked, or null. */
export function askBlock(c: Contact, invites: Pick<SurveyInvite, 'contactId' | 'sentAt'>[], suppressed: Set<string>, now = Date.now(), rest = REST_DAYS): string | null {
  const email = String(c.email || '').trim();
  if (!isEmail(email)) return 'No email address';
  if (c.marketingConsent === 'opted_out' || suppressed.has(email.toLowerCase())) return 'Asked not to be emailed';
  const last = invites.filter((i) => i.contactId === c.id).map((i) => Date.parse(i.sentAt)).sort((a, b) => b - a)[0];
  return last && now - last < rest * DAY ? `Asked in the last ${rest} days` : null;
}

export interface ToAsk { contact: Contact; about: string; what: string; on: string }
/** Customers with a job finished or an order sent in the last 30 days who haven't been asked: the latest for each. */
export function whoToAsk(d: { contacts: Contact[]; jobs: Job[]; orders: { orderNumber: string; contactId?: number; status: string; dispatchedAt?: string }[]; invites: Pick<SurveyInvite, 'contactId' | 'sentAt' | 'about'>[]; suppressions: Suppression[] }, now = Date.now(), rest = REST_DAYS): ToAsk[] {
  const suppressed = new Set(d.suppressions.map((s) => s.id)), asked = new Set(d.invites.map((i) => i.about)), since = new Date(now - REST_DAYS * DAY).toISOString().slice(0, 10);
  const work = [
    ...d.jobs.filter((j) => j.status === 'done' && j.finishedOn).map((j) => ({ contactId: j.contactId, about: j.number, what: j.title, on: j.finishedOn! })),
    ...d.orders.filter((o) => o.status === 'Dispatched' && o.dispatchedAt).map((o) => ({ contactId: o.contactId, about: o.orderNumber, what: `Order ${o.orderNumber}`, on: o.dispatchedAt!.slice(0, 10) })),
  ].filter((w) => w.on >= since && !asked.has(w.about)).sort((a, b) => b.on.localeCompare(a.on));
  const seen = new Set<number>(), out: ToAsk[] = [];
  for (const { contactId, ...w } of work) {
    const contact = d.contacts.find((c) => c.id === contactId && !c.isDeleted);
    if (!contact || seen.has(contact.id!) || askBlock(contact, d.invites, suppressed, now, rest)) continue;
    seen.add(contact.id!);
    out.push({ contact, ...w });
  }
  return out;
}

/**
 * Notes that a customer is being asked and returns the email to send. Noted
 * first, so pressing twice can't ask twice; `forget` undoes it if the email
 * doesn't go.
 */
export async function inviteCustomer(surveyId: string, contactId: number, about: string | undefined, by?: string): Promise<{ to: string; subject: string; text: string; forget: () => Promise<void> }> {
  const relay = loadRelaySettings();
  if (!relay) throw new Error('Connect your relay first.');
  if (isSample()) throw new Error('This is the sample business, so nobody is emailed from here.');
  const id = newRecordId(), link = `${relayBase(relay)}/s/${surveyId}/${await inviteRef(relay.storageKey, surveyId, id)}`;
  return db.transaction('rw', [db.surveys, db.surveyInvites, db.contacts, db.marketingSuppressions], async () => {
    const s = await db.surveys.get(surveyId), c = await db.contacts.get(contactId);
    if (!s?.publishedAt) throw new Error('Put the survey live first.');
    if (!c) throw new Error('That customer isn’t here any more.');
    const why = askBlock(c, await db.surveyInvites.toArray(), new Set((await db.marketingSuppressions.toArray()).map((x) => x.id)));
    if (why) throw new Error(`${c.company || c.name}: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`);
    await db.surveyInvites.put({ id, surveyId, contactId, customerName: c.company || c.name, about, sentAt: new Date().toISOString(), by });
    // Functions, so a $ in a name is only ever a $.
    const text = s.message.replace(/\{name\}/g, () => (c.name || c.company || '').trim().split(/\s+/)[0] || 'there').replace(/\{business\}/g, () => s.business).replace(/\{link\}/g, () => link);
    return { to: c.email.trim(), subject: s.subject.trim(), text, forget: () => db.surveyInvites.delete(id) };
  });
}

/** Saves a reply from the relay. Safe to call twice; the first one stands. */
export async function receiveSurvey(event: Pick<RelayEvent, 'body' | 'receivedAt'>): Promise<SurveyResponse | null> {
  let raw: any;
  try { raw = JSON.parse(event.body); } catch { return null; }
  if (!FORM_ID.test(String(raw?.survey)) || !FORM_ID.test(String(raw?.invite))) return null;
  // Checked again, because the relay is outside Biscuit. The survey may have changed since, so go by what was asked.
  const rows: any[] = (Array.isArray(raw.answers) ? raw.answers : []).slice(0, 12).filter((a: any) => a && /^[a-z0-9]{1,24}$/.test(String(a.key)));
  const sent = new Map<string, string>([['score', String(raw.score)], ...rows.map((a): [string, string] => [`q_${a.key}`, String(a.value ?? '')])]);
  const reply = checkReply({ questions: rows.map((a) => ({ key: a.key, label: line(a.label, 160), type: 'long' as const })) }, (k) => sent.get(k) ?? null);
  if (!reply) return null;
  const now = new Date().toISOString(), at = Number.isNaN(Date.parse(event.receivedAt)) ? now : new Date(event.receivedAt).toISOString();
  return db.transaction('rw', db.surveyResponses, async () => {
    const had = await db.surveyResponses.get(raw.invite);
    if (had) return had;
    const r: SurveyResponse = { id: raw.invite, surveyId: raw.survey, ...reply, receivedAt: at, updatedAt: now };
    await db.surveyResponses.add(r);
    return r;
  });
}

export const needsCall = (r: SurveyResponse) => r.score <= LOW && !r.handled;
export function surveyResult(id: string, invites: SurveyInvite[], responses: SurveyResponse[]): { asked: number; replied: number; average: number | null } {
  const mine = responses.filter((r) => r.surveyId === id);
  return { asked: invites.filter((i) => i.surveyId === id).length, replied: mine.length, average: mine.length ? Math.round((mine.reduce((t, r) => t + r.score, 0) / mine.length) * 10) / 10 : null };
}
