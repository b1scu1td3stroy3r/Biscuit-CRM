// packages/storage/src/missedCalls.ts
//
// Who rang and didn't get through, and whether anyone has rung them back.
//
// Phone systems say what's happening to a call as it happens, and the relay hands
// each message to whichever computer asks first. So what's kept is the messages
// themselves, which never change, and who's still waiting is worked out from them
// and the call log every time. Nobody can disagree about it, and logging a call
// with someone takes them off the list without anybody ticking it.

import { CallLog, Contact, db } from './db';
import { newRecordId } from './contract/ids';
import { CallEvent, matchKey } from './telephony';
import { randomRef } from './refs';
import { afterMinutes, openMinutes, startingTargets, TicketTargets } from './ticketTargets';

/** From the phone system, then from a person. */
export type PhoneEventKind = 'rang' | 'answered' | 'missed' | 'ended' | 'voicemail' | 'taken' | 'texted' | 'done';
export interface PhoneEvent {
  id: string;
  call: string;
  kind: PhoneEventKind;
  /** International format. Empty for a message from a hidden number. */
  phone: string;
  name?: string;
  at: string;
  by?: string;
  /** A voicemail: which recording, how long, and whether the sound's been deleted. */
  recording?: string;
  seconds?: number;
  gone?: boolean;
}
export interface PhoneSetup { id: 'ring-back'; /** Working hours to ring someone back in. */ hours: number; text: string; updatedAt: string }
export const startingSetup = (): PhoneSetup => ({ id: 'ring-back', hours: 4, text: 'Hi, it’s {{businessName}}. Sorry we missed your call. We’ll ring you back as soon as we can, or reply to this with what you need.', updatedAt: '' });

const MIN = 60_000, KINDS = new Set<string>(['rang', 'answered', 'missed', 'ended', 'voicemail', 'taken', 'texted', 'done']);
/** After this long with nothing more from the phone system, it isn't still ringing. */
export const SETTLES_MS = 5 * MIN;
/** Messages with no call ID belong with the last call from that number within this long. */
const SAME_CALL_MS = 2 * 60 * MIN;

const kindOf = (c: CallEvent): PhoneEventKind | null => (c.missed ? 'missed' : c.status === 'answered' ? 'answered' : c.status === 'ended' ? 'ended' : 'rang');

/** Keeps what the phone system said. The same message twice, here or on another computer, is one. */
export async function keepPhoneEvent(c: CallEvent, receivedAt: string): Promise<void> {
  const kind = kindOf(c);
  if (!kind || c.direction === 'outbound' || Number.isNaN(Date.parse(receivedAt))) return;
  const at = new Date(receivedAt).toISOString();
  await db.transaction('rw', db.phoneEvents, async () => {
    let call = c.callId ? `id:${c.callId.toLowerCase().slice(0, 120)}` : '';
    if (!call) {
      const near = await db.phoneEvents.where('at').between(new Date(Date.parse(at) - SAME_CALL_MS).toISOString(), at, true, true).filter((e) => e.phone === c.from && e.call.startsWith('no:')).toArray();
      const last = near.sort((a, b) => b.at.localeCompare(a.at))[0];
      const over = last && near.some((e) => e.call === last.call && (e.kind === 'ended' || e.kind === 'missed'));
      call = last && !over && kind !== 'rang' ? last.call : `no:${c.from}@${at}`.toLowerCase();
    }
    const id = `${call}:${kind}`;
    if (!(await db.phoneEvents.get(id))) await db.phoneEvents.add({ id, call, kind, phone: c.from, ...(c.callerName ? { name: c.callerName.slice(0, 120) } : {}), at, ...(c.by ? { by: c.by } : {}) });
  });
}

/** Something a person did about a caller. */
export async function notePerson(m: Pick<Missed, 'phone' | 'calls'>, kind: 'taken' | 'texted' | 'done', by: string, now = new Date()): Promise<void> {
  await db.phoneEvents.add({ id: `${kind}:${newRecordId()}`, call: m.calls.at(-1)!, kind, phone: m.phone, at: now.toISOString(), by });
}

export interface Missed {
  /** The first missed call, so it's the same caller until somebody gets back to them. */
  key: string;
  phone: string;
  name: string;
  contact?: Contact;
  calls: string[];
  first: string;
  last: string;
  /** False if the phone system never said whether anyone answered. */
  sure: boolean;
  /** Rung back without getting through. */
  tries: number;
  taken?: { by: string; at: string };
  texted?: string;
  /** Messages they left. */
  messages: PhoneEvent[];
}
export interface RungBack extends Missed { backAt: string; by: string; how: 'spoke' | 'rang_again' | 'done' }

type Ending = 'answered' | 'missed' | 'maybe' | 'ringing';
function endingOf(events: PhoneEvent[], saysAnswered: boolean, now: number): Ending {
  const has = (k: PhoneEventKind) => events.some((e) => e.kind === k);
  // One phone in a group can say "no answer" while another picks up.
  if (has('answered')) return 'answered';
  if (has('missed') || has('voicemail')) return 'missed';
  if (has('ended')) return saysAnswered ? 'missed' : 'maybe';
  return now - Math.max(...events.map((e) => Date.parse(e.at))) > SETTLES_MS ? 'maybe' : 'ringing';
}

/** Everyone still waiting, longest first, and everyone who's been got back to. */
export function missedCallers(all: PhoneEvent[], logs: CallLog[], contacts: Contact[], now = Date.now()): { waiting: Missed[]; back: RungBack[] } {
  // Events come through team sync, so they might not be what they should be.
  const events = all.filter((e) => e && typeof e.call === 'string' && KINDS.has(e.kind) && typeof e.phone === 'string' && !Number.isNaN(Date.parse(e.at)));
  const saysAnswered = events.some((e) => e.kind === 'answered');
  const people = new Map<string, Contact>(), numbersOf = new Map<number, string>();
  for (const c of contacts) { const k = c.phone && !c.isDeleted ? matchKey(c.phone) : null; if (!k) continue; if (!people.has(k)) people.set(k, c); if (c.id !== undefined) numbersOf.set(c.id, k); }

  type Happened = { at: string; order: number; do: 'miss' | 'try' | 'taken' | 'texted' | 'solve'; e?: PhoneEvent; sure?: boolean; by?: string; how?: RungBack['how']; messages?: PhoneEvent[] };
  const lines = new Map<string, Happened[]>();
  const put = (k: string | null | undefined, h: Happened) => { if (!k) return; const l = lines.get(k); if (l) l.push(h); else lines.set(k, [h]); };

  // Two people with hidden numbers are two callers, so each message stands alone.
  const keyOf = (e: PhoneEvent) => matchKey(e.phone) ?? (e.phone === '' ? `hidden:${e.call}` : null);
  const calls = new Map<string, PhoneEvent[]>();
  for (const e of events) {
    if (e.kind === 'taken' || e.kind === 'texted') put(keyOf(e), { at: e.at, order: 1, do: e.kind, by: e.by });
    else if (e.kind === 'done') put(keyOf(e), { at: e.at, order: 2, do: 'solve', by: e.by, how: 'done' });
    else { const l = calls.get(e.call); if (l) l.push(e); else calls.set(e.call, [e]); }
  }
  for (const list of calls.values()) {
    list.sort((a, b) => a.at.localeCompare(b.at));
    const e = { ...list[0], name: list.find((x) => x.name)?.name }, end = endingOf(list, saysAnswered, now), k = keyOf(e), messages = list.filter((x) => x.kind === 'voicemail');
    if (end === 'missed' || end === 'maybe') put(k, { at: e.at, order: 0, do: 'miss', e, sure: end === 'missed', messages });
    if (end === 'answered') { const a = list.find((x) => x.kind === 'answered')!; put(k, { at: a.at, order: 2, do: 'solve', by: a.by, how: 'rang_again' }); }
  }
  if (!lines.size) return { waiting: [], back: [] };
  for (const l of logs) {
    if (typeof l.timestamp !== 'string') continue;
    // Their number may have been changed on their record since, or the call made to another one they have.
    for (const k of new Set([matchKey(l.phoneNumber || ''), numbersOf.get(l.contactId)])) {
      if (!k || !lines.has(k)) continue;
      if (l.outcome === 'Spoke with DM') put(k, { at: l.timestamp, order: 2, do: 'solve', by: l.callerName, how: 'spoke' });
      else if (l.direction === 'Outbound') put(k, { at: l.timestamp, order: 1, do: 'try' });
    }
  }

  const waiting: Missed[] = [], back: RungBack[] = [];
  for (const [k, list] of lines) {
    let open: Missed | null = null;
    for (const h of list.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order)) {
      if (h.do === 'miss') {
        const contact = people.get(k);
        if (!open) open = { key: h.e!.call, phone: h.e!.phone, name: contact?.name || h.e!.name || (h.e!.phone ? 'Unknown caller' : 'Hidden number'), contact, calls: [], first: h.at, last: h.at, sure: false, tries: 0, messages: [] };
        open.calls.push(h.e!.call); open.last = h.at; open.sure ||= !!h.sure; open.messages.push(...(h.messages ?? []));
      } else if (!open) continue;
      else if (h.do === 'try') open.tries++;
      else if (h.do === 'taken') open.taken = h.by ? { by: h.by, at: h.at } : undefined;
      else if (h.do === 'texted') open.texted = h.at;
      else { back.push({ ...open, backAt: h.at, by: h.by || '', how: h.how! }); open = null; }
    }
    if (open) waiting.push(open);
  }
  return { waiting: waiting.sort((a, b) => a.first.localeCompare(b.first)), back: back.sort((a, b) => b.backAt.localeCompare(a.backAt)) };
}

/** When they should be rung back by, in the hours the business is open. */
export const ringBackBy = (m: Pick<Missed, 'first'>, hours: number, open: TicketTargets | undefined, holidays: Set<string>): number =>
  afterMinutes(Date.parse(m.first), hours * 60, open ?? startingTargets(m.first), holidays);
/** Working minutes it took. */
export const tookMinutes = (b: Pick<RungBack, 'first' | 'backAt'>, open: TicketTargets | undefined, holidays: Set<string>): number =>
  openMinutes(Date.parse(b.first), Date.parse(b.backAt), open ?? startingTargets(b.first), holidays);

export function cleanSetup(raw: any): PhoneSetup {
  const s = startingSetup();
  if (!raw || typeof raw !== 'object') return s;
  return { ...s, hours: typeof raw.hours === 'number' && raw.hours > 0 && raw.hours <= 80 ? raw.hours : s.hours, text: typeof raw.text === 'string' && raw.text.trim() ? raw.text.slice(0, 480) : s.text, updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '' };
}
export const loadPhoneSetup = async () => cleanSetup(await db.phoneSetup.get('ring-back'));
export async function savePhoneSetup(s: Pick<PhoneSetup, 'hours' | 'text'>): Promise<void> {
  if (!(s.hours > 0 && s.hours <= 80)) throw new Error('Ring back within 1 to 80 working hours.');
  if (!s.text.trim()) throw new Error('Write the text to send.');
  const now = new Date().toISOString();
  // An update keeps what team sync has written on the row.
  if (!(await db.phoneSetup.update('ring-back', { hours: s.hours, text: s.text.trim().slice(0, 480), updatedAt: now } as object))) await db.phoneSetup.put({ id: 'ring-back', hours: s.hours, text: s.text.trim().slice(0, 480), updatedAt: now });
}

/** Opens the phone's own text app, or WhatsApp, with the words ready. The person presses send. */
export function textLinks(phone: string, words: string): { sms: string; whatsapp: string } | null {
  const digits = /^\+(\d{8,15})$/.exec(phone)?.[1];
  // iPhones want & where the standard has ?, and "?&" suits both.
  return digits ? { sms: `sms:+${digits}?&body=${encodeURIComponent(words)}`, whatsapp: `https://wa.me/${digits}?text=${encodeURIComponent(words)}` } : null;
}

/** A lead for a number Biscuit hasn't seen before. */
export async function addCaller(phone: string, name?: string, now = new Date().toISOString()): Promise<Contact> {
  const c = { accountNumber: randomRef('ACC', 8), name: name || 'New caller', company: '', crn: '', email: '', phone, stage: 'Lead', leadSource: 'Phone call', synced: false, createdAt: now, updatedAt: now } as Contact;
  const id = await db.contacts.add(c);
  globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return { ...c, id: id as number };
}
