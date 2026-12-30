// packages/storage/src/staffSurveys.ts
//
// Asking staff how things are, without knowing who said what.
//
// It can't go through team sync, because everything there is signed by whoever
// wrote it. So it's a page on the relay (surveyRelay.ts), with one link for
// everybody. An answer comes back with a made-up ID and no name or time.
//
// Whoever runs it can't see anything until it's closed and at least FEWEST have
// answered: watching answers arrive one at a time would show whose they were.
// Then each question's answers are shown apart, in no order, so one person's
// can't be put together.
//
// That's kept by these rules, not by a lock: the answers are in this browser.
// `staffSurveys` and `staffAnswers` must never be added to SYNCED_TABLES
// (tests/staffSurveys.test.ts checks).

import { newRecordId } from './contract/ids';
import { db } from './db';
import type { RelayEvent } from './edgeWorkerRelay';
import { loadRelaySettings } from './relayClient';
import { checkReply, cleanSurvey, inviteRef, LINK_DAYS, PublicSurvey, SurveyAnswer } from './surveys';
import { FORM_ID, line } from './webForms';
import { askRelay, collectEnquiries, relayBase } from './webFormStore';
import { isSample } from './workspace';

export interface StaffSurvey extends PublicSurvey { id: string; link?: string; publishedAt?: string; closedAt?: string; /** The results have been looked at, so nothing more is added. */ openedAt?: string; /** How many people it was meant for. */ asked: number; createdAt: string; updatedAt: string }
/** Never a time: with a list of who was in, that would be a name. */
export interface StaffAnswer { id: string; surveyId: string; score: number; answers: SurveyAnswer[] }

/** Fewer than this and it wouldn't be hard to work out who said what. */
export const FEWEST = 5;
const OLD = 'Your relay is an older version without staff surveys. Deploy it again, then publish.';
const now = () => new Date().toISOString();

export const newStaffSurvey = (business: string, asked: number): StaffSurvey => ({
  id: newRecordId(), staff: true, title: 'How’s work?', intro: 'It takes about two minutes.', question: 'How happy are you working here?', low: 'Not at all', high: 'Very',
  questions: [{ key: 'load', label: 'How’s your workload?', type: 'choice', options: ['Too much', 'About right', 'Too little'] }, { key: 'better', label: 'What one thing would make work better?', type: 'long' }],
  thanks: 'Thanks for being honest.', business, privacyUrl: '', colour: '#1f2937', asked, createdAt: now(), updatedAt: now(),
});

export async function saveStaffSurvey(s: StaffSurvey): Promise<void> {
  await db.transaction('rw', db.staffSurveys, async () => {
    const was = await db.staffSurveys.get(s.id);
    if (was?.publishedAt || was?.closedAt) throw new Error('People have been asked this already, so it can’t be changed.');
    await db.staffSurveys.put({ ...s, updatedAt: now() });
  });
}
export async function publishStaffSurvey(id: string, fetchImpl: typeof fetch = fetch): Promise<StaffSurvey> {
  const s = await db.staffSurveys.get(id);
  if (!s) throw new Error('That survey isn’t here any more.');
  if (s.publishedAt || s.closedAt) throw new Error('People have been asked this already.');
  if (s.asked < FEWEST) throw new Error(`You need at least ${FEWEST} people to ask. With fewer, you’d know who said what.`);
  const { survey, problems } = cleanSurvey(s);
  if (problems.length) throw new Error(problems.join(' '));
  const relay = loadRelaySettings();
  if (!relay) throw new Error('Connect your relay first.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  const told = await askRelay(relay, `/surveys/${id}`, { method: 'PUT', body: JSON.stringify({ ...survey, staff: true }) }, fetchImpl, OLD);
  // An older relay would take the first answer, and turn everyone else away.
  if (told?.staff !== true) { await askRelay(relay, `/surveys/${id}`, { method: 'DELETE' }, fetchImpl, OLD).catch(() => {}); throw new Error(OLD); }
  const next: StaffSurvey = { ...s, ...survey, staff: true, link: `${relayBase(relay)}/s/${id}/${await inviteRef(relay.storageKey, id, newRecordId())}`, publishedAt: now(), updatedAt: now() };
  await db.staffSurveys.put(next);
  return next;
}
/** Collects what's there, then takes the page down. */
export async function closeStaffSurvey(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const relay = loadRelaySettings();
  if (!relay) throw new Error('Connect the relay this survey is on first.');
  await askRelay(relay, `/surveys/${id}`, { method: 'DELETE' }, fetchImpl, OLD);
  await db.staffSurveys.update(id, { publishedAt: undefined, closedAt: now(), updatedAt: now() });
  await collectEnquiries(fetchImpl);
}
/** Saves an answer. Null if it isn't from a staff survey, false if this isn't the computer that asked. */
export async function receiveStaff(event: Pick<RelayEvent, 'body'>): Promise<boolean | null> {
  let raw: any;
  try { raw = JSON.parse(event.body); } catch { return null; }
  if (typeof raw?.staff !== 'string') return null;
  const s = FORM_ID.test(raw.staff) ? await db.staffSurveys.get(raw.staff) : undefined;
  if (!s) return false;
  if (s.openedAt || !/^[0-9a-f-]{36}$/.test(String(raw.id))) return true;
  // Only the questions that were asked, whatever the relay says.
  const sent = new Map<string, string>([['score', String(raw.score)], ...(Array.isArray(raw.answers) ? raw.answers : []).slice(0, 12).filter((a: any) => a && typeof a === 'object').map((a: any): [string, string] => [`q_${line(a.key, 24)}`, String(a.value ?? '')])]);
  const reply = checkReply(s, (k) => sent.get(k) ?? null);
  if (reply) await db.staffAnswers.put({ id: raw.id, surveyId: s.id, ...reply });
  return true;
}

export interface Results { count: number; average: number; /** How many gave 1, 2, 3, 4 and 5. */ spread: number[]; questions: { label: string; choices?: { label: string; count: number }[]; said?: string[] }[] }
/** Each question on its own. What was written is in alphabetical order, which says nothing about who or when. */
export function resultsOf(s: StaffSurvey, all: StaffAnswer[]): Results | 'open' | 'few' {
  if (!s.closedAt) return 'open';
  const mine = all.filter((a) => a.surveyId === s.id);
  if (mine.length < FEWEST) return 'few';
  const said = (key: string) => mine.flatMap((a) => a.answers.filter((x) => x.key === key).map((x) => x.value));
  return {
    count: mine.length, average: Math.round((mine.reduce((t, a) => t + a.score, 0) / mine.length) * 10) / 10, spread: [1, 2, 3, 4, 5].map((n) => mine.filter((a) => a.score === n).length),
    questions: s.questions.map((q) => (q.type === 'choice' ? { label: q.label, choices: q.options!.map((o) => ({ label: o, count: said(q.key).filter((v) => v === o).length })) } : { label: q.label, said: said(q.key).sort((a, b) => a.localeCompare(b)) })),
  };
}
export async function openResults(id: string): Promise<void> {
  await db.transaction('rw', db.staffSurveys, db.staffAnswers, async () => {
    const s = await db.staffSurveys.get(id);
    if (!s || typeof resultsOf(s, await db.staffAnswers.where('surveyId').equals(id).toArray()) === 'string') throw new Error('The results aren’t ready.');
    if (!s.openedAt) await db.staffSurveys.update(id, { openedAt: now(), updatedAt: now() });
  });
}
export async function deleteStaffSurvey(id: string): Promise<void> {
  await db.transaction('rw', db.staffSurveys, db.staffAnswers, async () => {
    if ((await db.staffSurveys.get(id))?.publishedAt) throw new Error('Close it first, so nobody answers a survey that’s gone.');
    await db.staffAnswers.where('surveyId').equals(id).delete();
    await db.staffSurveys.delete(id);
  });
}
export const lastDay = (s: StaffSurvey) => (s.publishedAt ? new Date(Date.parse(s.publishedAt) + LINK_DAYS * 86_400_000).toISOString().slice(0, 10) : undefined);
