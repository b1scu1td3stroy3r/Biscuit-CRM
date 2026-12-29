// packages/storage/src/chatApps.ts
//
// WhatsApp and Messenger without Meta's paid business service. Biscuit opens the
// app with the words ready and the person presses send; what the customer says is
// pasted back. A chat is kept as an enquiry with `via`, so it has an owner, shows
// in the Inbox and is shared with the team like any other.
//
// Biscuit can't see either app, so nothing counts as sent until someone says so.

import { locale, monthFirst } from './country';
import type { Said } from './customerInbox';
import { newRecordId } from './contract/ids';
import { Contact, db } from './db';
import { textLinks } from './missedCalls';
import { randomRef } from './refs';
import { findContactByNumber, toE164 } from './telephony';
import type { Enquiry } from './webFormStore';
import { long } from './webForms';

export type ChatApp = 'whatsapp' | 'messenger' | 'sms';
export const APP: Record<ChatApp, string> = { whatsapp: 'WhatsApp', messenger: 'Messenger', sms: 'Text' };
/** Where a Page's messages are answered. A link to the customer would write from the person's own account instead. */
export const PAGE_INBOX = 'https://business.facebook.com/latest/inbox';
/** The words travel in the link, and very long ones get cut off. */
export const LINK_MAX = 2000;

/** WhatsApp, on the customer's chat, with the words ready. */
export function whatsappLink(phone: string, text: string): string {
  if (text.length > LINK_MAX) throw new Error(`WhatsApp can only be opened with up to ${LINK_MAX.toLocaleString(locale())} characters. Shorten it, or send it in two.`);
  const links = textLinks(toE164(phone) ?? '', text);
  if (!links) throw new Error('That phone number doesn’t look right. Check it on their record.');
  return links.whatsapp;
}

// ------------------------------------------------------- reading a pasted chat

export interface ChatLine { who: string; at: string; text: string }
export interface PastedChat { lines: ChatLine[]; people: string[]; /** Words before the first name, which can't be placed. */ before: string }

// "[11:16, 28/12/2026] Ann: hi" copied from a computer; "28/12/2026, 11:16 - Ann: hi" or "[28/12/2026, 11:16:02] Ann: hi" from a phone.
const TIME = String.raw`(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?(?:m\.?)?`, DATE = String.raw`(\d{1,4})[/.-](\d{1,2})[/.-](\d{2,4})`;
const TIME_FIRST = new RegExp(`^\\[${TIME},\\s*${DATE}\\]\\s*(.*)$`, 'i'), DATE_FIRST = new RegExp(`^\\[?${DATE},?\\s+${TIME}(?:\\]\\s*|\\s+-\\s+)(.*)$`, 'i');

/** Who said what and when, from a chat copied out of WhatsApp. Null if it's just words. */
export function readPasted(raw: string): PastedChat | null {
  const all = raw.slice(0, 200_000).replace(/\r/g, '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\u00a0\u202f]/g, ' ').split('\n');
  const found: { d: number[]; t: number[]; pm?: string; who: string; text: string }[] = [], before: string[] = [];
  let on: (typeof found)[number] | null = null, begun = false;
  for (const l of all) {
    const a = TIME_FIRST.exec(l), b = a ? null : DATE_FIRST.exec(l);
    if (!a && !b) { if (on) on.text += `\n${l}`; else if (!begun) before.push(l); continue; }
    begun = true;
    const [h, m, pm, x, y, z, rest] = a ? a.slice(1) : [b![4], b![5], b![6], b![1], b![2], b![3], b![7]];
    const said = /^([^:]{1,60}):\s?(.*)$/.exec(rest);
    // No name: a notice from WhatsApp, such as the one about encryption.
    on = said ? { d: [Number(x), Number(y), Number(z)], t: [Number(h), Number(m)], pm: pm?.toLowerCase(), who: said[1].trim(), text: said[2] } : null;
    if (on) found.push(on);
  }
  if (!found.length) return null;
  // The way the company's country writes dates, unless one in here can only be read the other way.
  const american = found.some((f) => f.d[1] > 12 && f.d[0] <= 12) || (monthFirst() && !found.some((f) => f.d[0] > 12 && f.d[1] <= 12));
  const lines = found.flatMap((f, n): ChatLine[] => {
    const [y, mo, d] = f.d[0] > 31 ? f.d : american ? [f.d[2], f.d[0], f.d[1]] : [f.d[2], f.d[1], f.d[0]];
    const h = f.pm ? (f.t[0] % 12) + (f.pm === 'p' ? 12 : 0) : f.t[0], at = new Date(y < 100 ? 2000 + y : y, mo - 1, d, h, f.t[1]);
    const text = f.text.trim().replace(/^<(?:media|image|video|audio|document|sticker) omitted>$|^(?:image|video|audio|document|sticker|GIF) omitted$/i, '[A picture or file. See it in WhatsApp]');
    // Times are only to the minute, so keep their order within one.
    return Number.isNaN(at.getTime()) || at.getDate() !== d || at.getMonth() !== mo - 1 || h > 23 || f.t[1] > 59 || !text ? [] : [{ who: f.who, at: new Date(at.getTime() + (n % 1000)).toISOString(), text: long(text, 5000) }];
  });
  return lines.length ? { lines, people: [...new Set(lines.map((l) => l.who))], before: before.join('\n').trim() } : null;
}
/** Which of them is the customer. Empty if it can't tell, so someone's asked. */
export function likelyCustomer(people: string[], c: { name?: string; company?: string; phone?: string }, me = ''): string {
  const w = (s = '') => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim(), phone = toE164(c.phone ?? '');
  const mine = (p: string) => !!me && w(p) === w(me);
  const hit = people.filter((p) => !mine(p) && ((!!phone && /^[+\d][\d\s()-]{6,}$/.test(p) && toE164(p) === phone) || (!!w(p) && [w(c.name), w(c.company)].includes(w(p)))));
  if (hit.length === 1) return hit[0];
  const first = people.filter((p) => !mine(p) && w(p).split(' ')[0] === w(c.name).split(' ')[0] && !!w(c.name));
  if (first.length === 1) return first[0];
  const others = people.filter((p) => !mine(p));
  return people.length === 2 && others.length === 1 ? others[0] : '';
}

// --------------------------------------------------------------------- keeping

const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v.filter(Boolean) : []);
const NEAR_MS = 10 * 60_000, same = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
/** The ones not here already, so the same chat can be pasted again with more on the end. */
export function onlyNew(have: Said[], add: Said[], /** Tickets keep when it was added, not when it was said. */ anyTime = false): Said[] {
  const left = [...have];
  return add.filter((a) => { const n = left.findIndex((h) => h.from === a.from && same(h.text) === same(a.text) && (anyTime || Math.abs(Date.parse(h.at) - Date.parse(a.at)) < NEAR_MS)); if (n >= 0) left.splice(n, 1); return n < 0; });
}
export const asSaid = (p: PastedChat, customer: string, by: string, app: ChatApp, now = new Date().toISOString()): Said[] =>
  p.lines.map((l) => ({ at: l.at > now ? now : l.at, by, text: l.text, ...(l.who === customer ? { from: 'them' as const } : { from: 'us' as const, to: APP[app] }) }));

/** Adds a pasted chat to one that's here. Says how many were new, and how many of those were ours. */
export async function addChat(id: string, said: Said[]): Promise<{ added: number; us: number }> {
  return db.transaction('rw', db.enquiries, async () => {
    const e = await db.enquiries.get(id);
    if (!e) throw new Error('That conversation no longer exists.');
    const have = list(e.said), fresh = onlyNew(have, said);
    if (fresh.length) await db.enquiries.update(id, { said: [...have, ...fresh].sort((a, b) => a.at.localeCompare(b.at)), updatedAt: new Date().toISOString() });
    return { added: fresh.length, us: fresh.filter((s) => s.from === 'us').length };
  });
}

export interface NewChat { via: ChatApp; contactId?: number; name: string; phone?: string; said: Said[]; by: string; /** Put someone new on the customer list. */ addLead?: boolean; /** Fixed for one that arrives by itself, so two computers collecting it have the same one. */ id?: string }
/** Puts a chat in the Inbox, on the one that's open with them if there is one. */
export async function keepChat(c: NewChat): Promise<{ id: string; added: number; contactId?: number }> {
  if (!c.said.length) throw new Error('Paste or type what was said.');
  const phone = c.phone?.trim() ? toE164(c.phone) : null;
  if (c.phone?.trim() && !phone) throw new Error('That phone number doesn’t look right.');
  const name = c.name.trim().slice(0, 120);
  const out = await db.transaction('rw', db.enquiries, db.contacts, async () => {
    const contacts = (await db.contacts.toArray()).filter((x) => !x.isDeleted);
    let who = c.contactId !== undefined ? contacts.find((x) => x.id === c.contactId) : phone ? findContactByNumber(contacts, phone) : undefined, lead = false;
    if (!who && !name) throw new Error('Say who it’s from.');
    const now = new Date().toISOString();
    if (!who && c.addLead) {
      const row = { accountNumber: randomRef('ACC', 8), name, company: '', crn: '', email: '', phone: phone ?? '', stage: 'Lead', leadSource: APP[c.via], synced: false, createdAt: now, updatedAt: now } as Contact;
      who = { ...row, id: (await db.contacts.add(row)) as number }; lead = true;
    }
    const open = (await db.enquiries.toArray()).find((e) => e.via === c.via && e.status === 'new' && (who ? e.contactId === who.id : e.contactId === undefined && (phone ? typedPhone(e) === phone : !typedPhone(e) && same(e.name) === same(name))));
    if (open) return { id: open.id, added: (await addChat(open.id, c.said)).added, contactId: who?.id, lead };
    const said = [...c.said].sort((a, b) => a.at.localeCompare(b.at)), id = c.id ?? newRecordId();
    if (await db.enquiries.get(id)) return { id, added: 0, contactId: who?.id, lead };
    const e: Enquiry = {
      id, formId: c.via, formName: APP[c.via], via: c.via, name: who ? who.name || who.company || name : name, answers: phone ? [{ key: 'phone', label: 'Phone', value: phone }] : [], marketing: '', contactId: who?.id, added: lead, status: 'new', said,
      // Just before the first thing said, so a chat we started doesn't look as if it's waiting.
      receivedAt: new Date(Date.parse(said[0].at) - 1).toISOString(), assignedTo: said.at(-1)!.from === 'us' ? c.by : undefined, updatedAt: now,
    };
    await db.enquiries.add(e);
    return { id, added: said.length, contactId: who?.id, lead };
  });
  if (out.lead) globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return { id: out.id, added: out.added, contactId: out.contactId };
}
export const typedPhone = (e: Pick<Enquiry, 'answers'>) => toE164(String(list(e.answers).find((a) => a.key === 'phone')?.value ?? ''));
