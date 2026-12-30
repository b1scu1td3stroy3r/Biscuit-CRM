// packages/storage/src/customerInbox.ts
//
// One list of everything customers are waiting on: enquiries, chats, bookings,
// tickets, what they've said in the portal and unhappy survey answers. It's
// worked out from those records each time. Only who's looking after an item
// and what's been said since are saved, on the record itself.
//
// With Outlook, emails from customers can come in by themselves (mailbox.ts). With
// Gmail, what a customer emails back has to be added by hand.

import { CallLog, Contact, CustomerTicket, db } from './db';
import { giveTicket, recordReply, recordTheirs } from './customerTickets';
import { isEmail, sameAddress, sendMail } from './mailer';
import { ChatApp, typedPhone } from './chatApps';
import { Mail, mailItems, mailsIn, noteSent, replyingTo } from './mailbox';
import { Missed, notePerson } from './missedCalls';
import type { Waiting } from './outsideChat';
import type { PortalReply } from './portalReplies';
import type { OrderRequest } from './portalShop';
import { needsCall, SurveyInvite, SurveyResponse } from './surveyStore';
import { isWaiting } from './ticketTargets';
import { toE164 } from './telephony';
import type { Enquiry } from './webFormStore';
import { long } from './webForms';

/** Something said about an enquiry after it arrived. */
export interface Said { at: string; from: 'us' | 'them'; by: string; to?: string; text: string; /** A text's ID with the phone company, and why it didn't arrive. */ ref?: string; failed?: string }
export type InboxKind = 'enquiry' | 'chat' | 'meeting' | 'ticket' | 'survey' | 'portal' | 'order' | 'talk' | 'call' | 'email';
export interface InboxItem {
  /** Kind of record and its ID, so two kinds can't be mixed up. */
  key: string;
  kind: InboxKind;
  id: string;
  name: string;
  contactId?: number;
  /** When they last got in touch. Oldest first is whoever has waited longest. */
  at: string;
  about: string;
  owner?: string;
  /** We've answered since they last got in touch. */
  answered: boolean;
  /** Where a reply would go. Missing if there's nowhere to email. */
  to?: string;
  /** A number to message them on, as +44…. */
  phone?: string;
  /** They typed that number, and it isn't the one on the customer they match. */
  unsurePhone?: boolean;
  /** It's a WhatsApp or Messenger chat somebody added. */
  via?: ChatApp;
  /** They typed this address themselves, and it isn't the one on the customer they match. */
  unsure?: boolean;
}
export interface InboxWorld { enquiries: Enquiry[]; tickets: CustomerTicket[]; responses: SurveyResponse[]; invites: SurveyInvite[]; portal: PortalReply[]; /** Sent in the portal. */ orders?: OrderRequest[]; contacts: Contact[]; /** Channels shared with customers and suppliers. */ talks?: Waiting[]; /** Callers nobody has got back to. */ missed?: Missed[]; /** Emails with customers, from this person's Outlook. */ mails?: Mail[]; /** Emails before this aren't waiting. */ mailFrom?: string }

const REPLIED = /^Replied to the customer/;
const latest = (...at: (string | undefined)[]) => at.filter((x): x is string => typeof x === 'string').sort().at(-1) || '';
/** Records come through team sync, so anything that should be a list might not be. */
const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v.filter(Boolean) : []);
const address = (v: unknown) => { const a = String(v || '').trim(); return isEmail(a) ? a : undefined; };

export const typedEmail = (e: Enquiry) => address(list(e.answers).find((a) => a.key === 'email')?.value);

function ofEnquiry(e: Enquiry, contacts: Map<number, Contact>): InboxItem {
  const c = contacts.get(e.contactId ?? -1), typed = typedEmail(e), thread = list(e.said), number = typedPhone(e), known = toE164(c?.phone ?? '');
  const at = latest(e.receivedAt, e.booking?.cancelledAt, ...thread.filter((s) => s.from === 'them').map((s) => s.at));
  const says = list(e.answers).find((a) => a.key === 'message')?.value || list(e.answers).filter((a) => !['name', 'email', 'phone', 'company'].includes(a.key)).map((a) => a.value).join(' · ');
  return {
    key: `enquiry:${e.id}`, kind: e.chat ? 'chat' : e.booking ? 'meeting' : 'enquiry', id: e.id, name: e.name, contactId: c?.id, at,
    ...(e.via ? { via: e.via } : {}), phone: number ?? known ?? undefined, unsurePhone: !!number && !!known && number !== known,
    about: e.via ? thread.filter((s) => s.from === 'them').at(-1)?.text || thread.at(-1)?.text || e.formName : e.booking?.cancelledAt ? 'Cancelled their meeting' : says || list(e.chat).filter((l) => l.from === 'them').at(-1)?.text || e.formName,
    owner: e.assignedTo, to: typed,
    // A live chat where we had the last word was answered there and then.
    answered: latest(...thread.filter((s) => s.from === 'us' && !s.failed).map((s) => s.at)) > at || (list(e.chat).at(-1)?.from === 'us' && !list(e.chat).at(-1)?.auto && !thread.some((s) => s.from === 'them')),
    unsure: !!c && !!typed && !sameAddress(typed, c.email),
  };
}

function ofTicket(t: CustomerTicket, contacts: Map<number, Contact>): InboxItem {
  const c = contacts.get(t.contactId ?? -1), history = list(t.history);
  const at = latest(t.openedAt, t.reopenedAt, ...list(t.waits).map((w) => w.to), ...history.filter((h) => THEIRS.test(h.text)).map((h) => h.at));
  return {
    key: `ticket:${t.id}`, kind: 'ticket', id: t.id, name: t.company || t.customerName, contactId: c?.id, at, about: t.description, owner: t.assignedTo,
    answered: isWaiting(t) || latest(...history.filter((h) => REPLIED.test(h.text)).map((h) => h.at)) > at, to: address(c?.email), phone: toE164(c?.phone ?? '') ?? undefined,
  };
}
const THEIRS = /^The customer (wrote|got back to us)/;

/** Everything not finished with, longest wait first. */
export function inboxItems(w: InboxWorld): InboxItem[] {
  const contacts = new Map(w.contacts.filter((c) => c.id !== undefined && !c.isDeleted).map((c) => [c.id!, c]));
  const nameOf = (c?: Contact) => (c ? c.company || c.name : '');
  return [
    ...(w.mails?.length && w.mailFrom ? mailItems(w.mails, w.mailFrom, contacts) : []),
    ...w.enquiries.filter((e) => e.status === 'new').map((e) => ofEnquiry(e, contacts)),
    ...w.tickets.filter((t) => t.status !== 'Resolved').map((t) => ofTicket(t, contacts)),
    ...w.responses.filter(needsCall).map((r): InboxItem => {
      const i = w.invites.find((x) => x.id === r.id), c = contacts.get(i?.contactId ?? -1);
      return { key: `survey:${r.id}`, kind: 'survey', id: r.id, name: i?.customerName || nameOf(c) || 'Someone', contactId: c?.id, at: r.receivedAt, about: `Scored you ${r.score} out of 5`, owner: r.assignedTo, answered: false, to: address(c?.email) };
    }),
    ...w.portal.filter((p) => p.state === 'new').map((p): InboxItem => {
      const c = contacts.get(p.contactId ?? -1);
      return { key: `portal:${p.id}`, kind: 'portal', id: p.id, name: nameOf(c) || p.email || 'Someone', contactId: c?.id, at: p.at, about: p.kind === 'ask' ? 'Asked for a new portal link' : p.kind === 'signed' ? `Signed ${p.contract?.title || 'a contract'}` : p.kind === 'changes' ? `Wants ${p.contract?.title || 'a contract'} changed` : `Said ${p.kind} to ${p.quote?.number || 'a quote'}`, owner: p.assignedTo, answered: false };
    }),
    ...(w.orders ?? []).filter((o) => o.state === 'new').map((o): InboxItem => {
      const c = contacts.get(o.contactId ?? -1), n = list(o.lines).length;
      return { key: `order:${o.id}`, kind: 'order', id: o.id, name: nameOf(c) || 'Someone', contactId: c?.id, at: o.at, about: `Wants to order ${n === 1 ? list(o.lines)[0].name : `${n} things`}`, owner: o.assignedTo, answered: false };
    }),
    ...(w.talks ?? []).map((t): InboxItem => ({ key: `talk:${t.room}`, kind: 'talk', id: t.room, name: t.name, contactId: t.contactId, at: t.at, about: t.text, answered: t.answered })),
    ...(w.missed ?? []).map((m): InboxItem => ({ key: `call:${m.key}`, kind: 'call', id: m.key, name: m.contact ? nameOf(m.contact) || m.name : m.name === 'Unknown caller' ? m.phone : m.name, contactId: m.contact?.id, at: m.last, about: `${m.messages.length ? 'Left a message' : m.sure ? 'Missed call' : 'Rang, and may not have been answered'}${m.calls.length > 1 ? `, ${m.calls.length} times` : ''}${m.tries ? `. Rung back ${m.tries === 1 ? 'once' : `${m.tries} times`} without getting through` : ''}`, owner: m.taken?.by, answered: false })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

export type Past = { at: string; what: string; text: string };
/** What's happened with one customer before, newest first. */
export function pastWith(contactId: number, w: InboxWorld & { calls: CallLog[] }, except?: string): Past[] {
  const mine = new Set(w.invites.filter((i) => i.contactId === contactId).map((i) => i.id));
  return [
    ...list(w.mails).filter((m) => m.contactId === contactId && !m.put && `email:${m.contactId}|${m.thread}` !== except).map((m) => ({ at: m.at, what: m.from === 'us' ? 'Email to them' : 'Email from them', text: `${m.subject}\n${m.text}`.trim() })),
    ...w.enquiries.filter((e) => e.contactId === contactId && e.status !== 'spam' && `enquiry:${e.id}` !== except).flatMap((e) => {
      const i = ofEnquiry(e, new Map());
      return [...(e.via ? [] : [{ at: e.receivedAt, what: { chat: 'Chat', meeting: 'Meeting booked', enquiry: 'Enquiry' }[i.kind as 'chat'], text: i.about }]), ...list(e.said).map((s) => ({ at: s.at, what: s.from === 'us' ? `${s.by} ${e.via ? `on ${e.formName}` : 'replied'}` : e.via ? `They wrote on ${e.formName}` : 'They wrote', text: s.text }))];
    }),
    ...w.tickets.filter((t) => t.contactId === contactId && `ticket:${t.id}` !== except).map((t) => ({ at: t.openedAt, what: `Ticket ${t.ticketNumber}, ${t.status.toLowerCase()}`, text: t.description })),
    ...w.calls.filter((c) => c.contactId === contactId).map((c) => ({ at: c.timestamp, what: `${c.direction === 'Inbound' ? 'They rang' : `${c.callerName || 'We'} rang`}, ${c.outcome.toLowerCase().replace(' with dm', '')}`, text: c.notes || '' })),
    ...w.responses.filter((r) => mine.has(r.id) && `survey:${r.id}` !== except).map((r) => ({ at: r.receivedAt, what: `Survey, ${r.score} out of 5`, text: list(r.answers).map((a) => a.value).filter(Boolean).join(' · ') })),
  ].filter((x) => x.at).sort((a, b) => b.at.localeCompare(a.at));
}

const enquiry = async (id: string) => { const e = await db.enquiries.get(id); if (!e) throw new Error('That enquiry no longer exists.'); return e; };
const addTo = (id: string, s: Said) => db.transaction('rw', db.enquiries, async () => {
  const e = await enquiry(id);
  await db.enquiries.update(id, { said: [...list(e.said), s], assignedTo: e.assignedTo || (s.from === 'us' ? s.by : undefined), updatedAt: new Date().toISOString() });
});

/** Puts someone in charge of it. */
export async function giveItem(i: Pick<InboxItem, 'kind' | 'id'>, to: string, by: string): Promise<void> {
  const change = { assignedTo: to || undefined, updatedAt: new Date().toISOString() };
  if (i.kind === 'ticket') { if (to) await giveTicket(i.id, to, by); }
  else if (i.kind === 'call') { const e = (await db.phoneEvents.toArray()).find((x) => x.call === i.id); if (e) await notePerson({ phone: e.phone, calls: [e.call] }, 'taken', to); }
  else if (i.kind === 'survey') await db.surveyResponses.update(i.id, change);
  else if (i.kind === 'order') await db.portalOrders.update(i.id, change);
  else if (i.kind === 'portal') await db.portalReplies.update(i.id, change);
  else await db.enquiries.update(i.id, change);
}

/** What's been said so far, to notice if a colleague answers while someone's still typing. */
export async function saidSoFar(i: Pick<InboxItem, 'kind' | 'id'>): Promise<number> {
  if (i.kind === 'email') return mailsIn(i.id, await db.customerMail.where('contactId').equals(Number(i.id.split('|')[0])).toArray()).filter((m) => m.from === 'us').length;
  return i.kind === 'ticket' ? list((await db.customerTickets.get(i.id))?.history).filter((h) => REPLIED.test(h.text)).length : list((await db.enquiries.get(i.id))?.said).filter((s) => s.from === 'us').length;
}
export class AnsweredAlready extends Error { constructor() { super('Somebody has replied since you opened this. Read what they said, then press send again if yours is still needed.'); } }

/** Notes that a reply has gone. */
export async function recordSent(i: InboxItem, text: string, by: string, to = i.to, ref?: string): Promise<void> {
  if (i.kind === 'email') await noteSent(i.id, { text: long(text, 5000), to: to ?? '' });
  else if (i.kind === 'ticket') await recordReply(i.id, by, long(text, 5000));
  else await addTo(i.id, { at: new Date().toISOString(), from: 'us', by, to, text: long(text, 5000), ...(ref ? { ref } : {}) });
}
/** Emails a reply from the person's own mailbox, then notes it. `seen` is what saidSoFar said when they started. */
export async function sendReply(i: InboxItem, m: { subject: string; text: string }, by: string, seen: number, send: typeof sendMail = sendMail): Promise<void> {
  if (!i.to || !['ticket', 'email', 'enquiry', 'chat', 'meeting'].includes(i.kind)) throw new Error('There’s no email address to reply to.');
  if (!m.text.trim() || !m.subject.trim()) throw new Error('Write a subject and a message.');
  if ((await saidSoFar(i)) !== seen) throw new AnsweredAlready();
  const about = await replyingTo(i).catch(() => null);
  await send({ to: [i.to], subject: m.subject.trim(), text: m.text.trim(), ...(about ? { inReplyTo: about.ref } : {}) });
  try { await recordSent(i, m.text, by); } catch { throw new Error('It’s been sent, but Biscuit CRM couldn’t note it down. Don’t send it again.'); }
}
/** Something they emailed back, or said, typed in by whoever read it. */
export async function addTheirs(i: Pick<InboxItem, 'kind' | 'id' | 'name'>, text: string, by: string): Promise<void> {
  const said = long(text, 5000);
  if (!said) throw new Error('Paste or type what they said.');
  if (i.kind === 'ticket') await recordTheirs(i.id, by, said);
  else await addTo(i.id, { at: new Date().toISOString(), from: 'them', by, text: said });
}
