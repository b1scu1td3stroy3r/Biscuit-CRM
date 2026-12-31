// packages/storage/src/callCampaigns.ts
//
// A list of people to ring, one after another. Biscuit puts the next person up
// with their details and what to say, hands the number to the phone, and moves on
// when the call's logged. There's always a person on the line first: it never
// rings more people than there's someone to talk to, so nobody picks up to silence.
//
// UK rules on selling by phone (PECR): not to anyone who's asked you not to, nor to
// a number on the TPS or CTPS unless they've told you they're happy to be called.
// The registers aren't free to search in bulk, so a person has to say it's been done,
// and again every 28 days.

import { scoreBook } from './ownFieldStore';
import { CallLog, Contact, db } from './db';
import { newRecordId } from './contract/ids';
import { scoreLeads } from './leadScore';
import { unknownMergeFields } from './marketing';
import { matchKey, toE164 } from './telephony';

export interface CallCampaign {
  id: string;
  name: string;
  script: string;
  /** What to say to their voicemail. */
  voicemail: string;
  /** Selling something, rather than ringing about something they've asked for or bought. */
  selling: boolean;
  /** Who checked the numbers against the TPS and CTPS, and when. */
  screened?: { by: string; at: string };
  /** How many times to ring someone who doesn't answer, and the days between. */
  tries: number;
  gapDays: number;
  from: string;
  to: string;
  weekends: boolean;
  state: 'running' | 'paused' | 'finished';
  by: string;
  createdAt: string;
  updatedAt: string;
}
export type PersonResult = 'spoke' | 'no_answer' | 'wrong_number' | 'not_interested' | 'no_calls' | 'left_out';
export interface CampaignPerson {
  id: string;
  campaignId: string;
  contactId: number;
  /** Whose turn they are, so two people don't ring the same one. */
  agentId?: number;
  agentName?: string;
  tries: number;
  /** Not before this day. */
  notBefore?: string;
  result?: PersonResult;
  lastAt?: string;
  updatedAt: string;
}
export const RESULT_LABEL: Record<PersonResult, string> = { spoke: 'Spoke to them', no_answer: 'Never answered', wrong_number: 'Wrong number', not_interested: 'Not interested', no_calls: 'Asked not to be called', left_out: 'Left out' };
export const SCREEN_DAYS = 28;
const DAY = 86_400_000, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export const newCampaign = (by: string, now = new Date().toISOString()): CallCampaign => ({
  id: newRecordId(), name: '', script: 'Hi, is that {{firstName|there}}? It’s {{senderName}} from {{businessName}}.\n\n', voicemail: 'Hi {{firstName|there}}, it’s {{senderName}} from {{businessName}}. I’ll try you again, or you can ring me back on this number.',
  selling: true, tries: 3, gapDays: 1, from: '09:00', to: '18:00', weekends: false, state: 'paused', by, createdAt: now, updatedAt: now,
});

export const isScreened = (c: Pick<CallCampaign, 'selling' | 'screened'>, now = Date.now()) => !c.selling || (!!c.screened && now - Date.parse(c.screened.at) < SCREEN_DAYS * DAY);

export function campaignProblems(c: CallCampaign): string[] {
  const out: string[] = [];
  if (!c.name.trim()) out.push('Give it a name.');
  if (!TIME.test(c.from) || !TIME.test(c.to) || c.from >= c.to) out.push('The time to start needs to be before the time to stop.');
  if (!(Number.isInteger(c.tries) && c.tries >= 1 && c.tries <= 6)) out.push('Ring each person between 1 and 6 times.');
  if (!(Number.isInteger(c.gapDays) && c.gapDays >= 1 && c.gapDays <= 30)) out.push('Leave between 1 and 30 days before trying again.');
  const bad = [...unknownMergeFields(c.script), ...unknownMergeFields(c.voicemail)];
  if (bad.length) out.push(`Biscuit CRM doesn’t know ${[...new Set(bad)].map((b) => `{{${b}}}`).join(', ')}.`);
  return out;
}

/** Why someone can't be rung for this, or null. Asked again just before each call. */
export function callBlock(c: Contact | undefined, campaign: Pick<CallCampaign, 'selling'>): string | null {
  if (!c || c.isDeleted) return 'No longer a customer';
  if (!c.phone || !toE164(c.phone)) return 'No number Biscuit CRM can ring';
  if (campaign.selling && c.noCalls) return 'Asked not to be called';
  if (campaign.selling && c.marketingConsent === 'opted_out') return 'Said no to marketing';
  return null;
}

/** Who can go on the list, and why the rest can't. One number is one call. */
export function whoToRing(chosen: Contact[], campaign: Pick<CallCampaign, 'selling'>, already: Set<number> = new Set()): { ring: Contact[]; left: { contact: Contact; why: string }[] } {
  const ring: Contact[] = [], left: { contact: Contact; why: string }[] = [], ids = new Set<number>(), numbers = new Set<string>();
  for (const c of chosen) {
    if (c.id === undefined || ids.has(c.id)) continue;
    ids.add(c.id);
    const key = c.phone ? matchKey(c.phone) : null;
    const why = callBlock(c, campaign) ?? (already.has(c.id) ? 'On a campaign that’s going on now' : key && numbers.has(key) ? 'Same number as someone else on the list' : null);
    if (why) { left.push({ contact: c, why }); continue; }
    numbers.add(key!); ring.push(c);
  }
  return { ring, left };
}

export interface Agent { id?: number; name: string }
export async function saveCampaign(c: CallCampaign, chosen: Contact[], agents: Agent[], now = new Date().toISOString()): Promise<number> {
  const problems = campaignProblems(c);
  if (problems.length) throw new Error(problems.join(' '));
  return db.transaction('rw', db.callCampaigns, db.callCampaignPeople, async () => {
    const running = new Set((await db.callCampaigns.toArray()).filter((x) => x.state !== 'finished' && x.id !== c.id).map((x) => x.id));
    const going = (await db.callCampaignPeople.toArray()).filter((p) => p.campaignId === c.id || (running.has(p.campaignId) && !p.result));
    const { ring } = whoToRing(chosen, c, new Set(going.map((p) => p.contactId)));
    if (!ring.length && !going.some((p) => p.campaignId === c.id)) throw new Error('There’s nobody on the list who can be rung.');
    // New numbers haven't been checked, so the list has to be again.
    await db.callCampaigns.put({ ...c, name: c.name.trim(), ...(ring.length ? { screened: undefined } : {}), updatedAt: now });
    await db.callCampaignPeople.bulkAdd(ring.map((r, i) => { const a = agents.length ? agents[i % agents.length] : undefined; return { id: newRecordId(), campaignId: c.id, contactId: r.id!, tries: 0, updatedAt: now, ...(a ? { agentId: a.id, agentName: a.name } : {}) }; }));
    return ring.length;
  });
}
const change = async (id: string, patch: Partial<CallCampaign>) => { if (!(await db.callCampaigns.update(id, { ...patch, updatedAt: new Date().toISOString() }))) throw new Error('That campaign has gone.'); };
export const setCampaignState = (id: string, state: CallCampaign['state']) => change(id, { state });
export const setScreened = (id: string, by: string, now = new Date()) => change(id, { screened: { by, at: now.toISOString() } });
export async function deleteCampaign(id: string): Promise<void> {
  await db.transaction('rw', db.callCampaigns, db.callCampaignPeople, async () => { await db.callCampaignPeople.where('campaignId').equals(id).delete(); await db.callCampaigns.delete(id); });
}

export type Next =
  | { kind: 'ring'; person: CampaignPerson; contact: Contact }
  | { kind: 'wait'; why: 'finished' | 'paused' | 'screen' | 'closed' | 'later'; from?: string };
/** Next working day on or after `d`. */
function openDay(d: Date, weekends: boolean, holidays: Set<string>): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  for (let i = 0; i < 60 && ((!weekends && [0, 6].includes(x.getDay())) || holidays.has(ymd(x))); i++) x.setDate(x.getDate() + 1);
  return ymd(x);
}
/** Theirs, or nobody's in particular. Someone with no staff record can only take the second kind. */
const isMine = (p: CampaignPerson, me: Agent) => p.agentName === undefined || (p.agentId !== undefined ? p.agentId === me.id : p.agentName === me.name);

/** Who to ring now: warmest first, then those tried least. */
export function nextToRing(c: CallCampaign, people: CampaignPerson[], contacts: Map<number, Contact>, scoreOf: (id: number) => number, me: Agent, holidays: Set<string>, now = new Date()): Next {
  if (c.state === 'finished') return { kind: 'wait', why: 'finished' };
  const mine = people.filter((p) => p.campaignId === c.id && !p.result && isMine(p, me)).flatMap((p) => { const contact = contacts.get(p.contactId); return contact && !callBlock(contact, c) ? [{ person: p, contact }] : []; });
  if (!mine.length) return { kind: 'wait', why: 'finished' };
  if (c.state !== 'running') return { kind: 'wait', why: 'paused' };
  if (!isScreened(c, now.getTime())) return { kind: 'wait', why: 'screen' };
  const today = ymd(now);
  if (openDay(now, c.weekends, holidays) !== today || hm(now) < c.from || hm(now) >= c.to) return { kind: 'wait', why: 'closed' };
  const due = mine.filter((x) => !x.person.notBefore || x.person.notBefore <= today);
  if (!due.length) return { kind: 'wait', why: 'later', from: mine.map((x) => x.person.notBefore!).sort()[0] };
  const first = due.sort((a, b) => scoreOf(b.contact.id!) - scoreOf(a.contact.id!) || a.person.tries - b.person.tries || a.person.id.localeCompare(b.person.id))[0];
  return { kind: 'ring', ...first };
}

/** What a call means for their place on the list. */
export function afterCall(p: CampaignPerson, c: Pick<CallCampaign, 'tries' | 'gapDays' | 'weekends'>, outcome: CallLog['outcome'], o: { notInterested?: boolean; noCalls?: boolean }, holidays: Set<string>, now = new Date()): Partial<CampaignPerson> {
  const tries = p.tries + 1, base = { tries, lastAt: now.toISOString(), updatedAt: now.toISOString() };
  const end = (result: PersonResult) => ({ ...base, result, notBefore: undefined });
  if (o.noCalls) return end('no_calls');
  if (outcome === 'Wrong Number') return end('wrong_number');
  if (outcome === 'Scam Call') return end('left_out');
  if (outcome === 'Spoke with DM') return end(o.notInterested ? 'not_interested' : 'spoke');
  if (tries >= c.tries) return end('no_answer');
  return { ...base, notBefore: openDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + c.gapDays), c.weekends, holidays) };
}
export async function recordCampaignCall(personId: string, outcome: CallLog['outcome'], o: { notInterested?: boolean; noCalls?: boolean }, holidays: Set<string>, now = new Date()): Promise<void> {
  await db.transaction('rw', db.callCampaigns, db.callCampaignPeople, async () => {
    const p = await db.callCampaignPeople.get(personId), c = p && await db.callCampaigns.get(p.campaignId);
    if (p && c) await db.callCampaignPeople.update(p.id, afterCall(p, c, outcome, o, holidays, now));
  });
}
/** Not rung, and not coming up again. */
export const leaveOut = (personId: string, now = new Date().toISOString()) => db.callCampaignPeople.update(personId, { result: 'left_out', updatedAt: now });

/** They've asked not to be called, or changed their mind. It takes them off every selling list. */
export async function setNoCalls(contactId: number, on: boolean, by: string, now = new Date().toISOString()): Promise<void> {
  await db.transaction('rw', [db.contacts, db.outbox, db.callCampaigns, db.callCampaignPeople], async () => {
    const patch = { noCalls: on ? { at: now, by } : undefined, updatedAt: now };
    await db.contacts.update(contactId, { ...patch, synced: false });
    await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, ...patch }, timestamp: Date.parse(now) });
    if (!on) return;
    const selling = new Set((await db.callCampaigns.toArray()).filter((c) => c.selling).map((c) => c.id));
    for (const p of await db.callCampaignPeople.where('contactId').equals(contactId).toArray()) if (!p.result && selling.has(p.campaignId)) await db.callCampaignPeople.update(p.id, { result: 'no_calls', updatedAt: now });
  });
}

export interface Progress { all: number; rung: number; left: number; by: Record<PersonResult, number> }
export function progressOf(id: string, people: CampaignPerson[]): Progress {
  const mine = people.filter((p) => p.campaignId === id), by = Object.fromEntries(Object.keys(RESULT_LABEL).map((k) => [k, 0])) as Record<PersonResult, number>;
  for (const p of mine) if (p.result && Object.hasOwn(by, p.result)) by[p.result]++;
  return { all: mine.length, rung: mine.filter((p) => p.tries > 0).length, left: mine.filter((p) => !p.result).length, by };
}

/** The next person, from what's saved right now. */
export async function loadNext(id: string, me: Agent, holidays: Set<string>, now = new Date()): Promise<Next> {
  const [c, people, contacts, calls, quotes, invoices, scoring] = await Promise.all([db.callCampaigns.get(id), db.callCampaignPeople.where('campaignId').equals(id).toArray(), db.contacts.toArray(), db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray(), scoreBook()]);
  if (!c) return { kind: 'wait', why: 'finished' };
  const scores = scoreLeads(contacts, { calls, quotes, invoices, scoring }, now.getTime());
  return nextToRing(c, people, new Map(contacts.map((x) => [x.id!, x])), (n) => scores.get(n)?.score ?? 0, me, holidays, now);
}
