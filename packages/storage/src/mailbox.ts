// packages/storage/src/mailbox.ts
//
// Emails with customers, read from the person's own Outlook. Microsoft has no
// permission for only some of a mailbox, so Biscuit keeps to it itself: it asks
// who each email is to and from, and opens only the ones with a customer. The
// rest are never opened or kept. What's kept stays on this computer: not in
// backups or team sync, except an answer to an enquiry or ticket, which joins it.
//
// Rules and reading are here; components/Mailbox.tsx shows them.

import { newRecordId } from './contract/ids';
import type { InboxItem, InboxWorld } from './customerInbox';
import { Contact, db } from './db';
import { newPart } from './emailHelp';
import { isEmail, sameAddress } from './mailer';
import { ensureMicrosoftSession } from './microsoftSync';
import { isSample, workspaceIsCurrent } from './workspace';

export interface Mail {
  /** Microsoft's own, which stays the same when an email is moved. */
  id: string;
  contactId: number;
  at: string;
  from: 'us' | 'them';
  /** The customer's address. */
  address: string;
  subject: string;
  text: string;
  thread: string;
  /** The email's own Message-ID, to reply in the same conversation. */
  ref?: string;
  /** Nothing more to do about it. */
  done?: boolean;
  /** The enquiry or ticket it was put with, as "ticket:id". */
  put?: string;
}
export interface Mailbox {
  on: boolean;
  /** Whose mailbox. Another account on this computer isn't read by mistake. */
  account: string;
  /** Emails from before this aren't waiting for an answer. */
  startedAt: string;
  /** Read up to here. */
  upTo: string;
  /** Put answers with the enquiry or ticket they're about, where colleagues can see them. */
  join: boolean;
  /** Addresses that are never read, such as a friend who's also a customer. */
  never: string[];
  readAt?: string;
  error?: string;
}
/** Only on this computer. */
export const MAILBOX = 'biscuit_mailbox';
export const DAYS_BACK = 30;
const GRAPH = 'https://graph.microsoft.com/v1.0/me/', KEEP = 5000, PAGES = 20, OVERLAP_MS = 10 * 60_000, SHOWN_MS = 14 * 86_400_000;
const HEADERS = 'id,conversationId,internetMessageId,receivedDateTime,isDraft,parentFolderId,from,toRecipients,ccRecipients,subject';

export const loadMailbox = async (): Promise<Mailbox | null> => { const v = (await db.settings.get(MAILBOX))?.value as Mailbox | undefined; return v && typeof v.account === 'string' ? { ...v, never: Array.isArray(v.never) ? v.never : [] } : null; };
const change = (p: Partial<Mailbox>) => db.transaction('rw', db.settings, async () => { const was = await loadMailbox(); if (was) await db.settings.put({ key: MAILBOX, value: { ...was, ...p }, updatedAt: new Date().toISOString() }); });

/** Starts reading, from a month ago. */
export async function startReading(join: boolean, now = new Date()): Promise<void> {
  if (isSample()) throw new Error('The sample business can’t read a mailbox. Start with your own first.');
  const s = await ensureMicrosoftSession();
  if (!s?.inbox || !s.userEmail) throw new Error('Allow Biscuit CRM to read your Outlook first.');
  const was = await loadMailbox();
  if (was && !sameAddress(was.account, s.userEmail)) await db.customerMail.clear();
  await db.settings.put({ key: MAILBOX, value: { on: true, account: s.userEmail, startedAt: now.toISOString(), upTo: new Date(now.getTime() - DAYS_BACK * 86_400_000).toISOString(), join, never: was && sameAddress(was.account, s.userEmail) ? was.never : [] } satisfies Mailbox, updatedAt: now.toISOString() });
}
export const setJoin = (join: boolean) => change({ join });
/** Stops, and takes the emails off this computer. They're still in Outlook. */
export async function stopReading(): Promise<void> {
  await db.transaction('rw', db.settings, db.customerMail, async () => { await change({ on: false, error: undefined }); await db.customerMail.clear(); });
}
/** Never read emails with this address again, and forget the ones that were. */
export async function neverRead(address: string): Promise<void> {
  await db.transaction('rw', db.settings, db.customerMail, async () => {
    const m = await loadMailbox(), a = address.trim().toLowerCase();
    if (m && !m.never.includes(a)) await change({ never: [...m.never, a] });
    await db.customerMail.filter((x) => sameAddress(x.address, a)).delete();
  });
}
export const readAgain = async (address: string) => { const m = await loadMailbox(); if (m) await change({ never: m.never.filter((x) => !sameAddress(x, address)) }); };

// ------------------------------------------------------------------ reading

const lower = (v: unknown) => String(v ?? '').trim().toLowerCase();
export interface Outside { junk: Set<string>; sent: string }
/** Which customer an email is with, going only by who it's to and from. Null for anything else. */
export function whose(m: any, me: string, customers: Map<string, number>, f: Outside): { contactId: number; address: string; from: 'us' | 'them' } | null {
  if (!m || typeof m.id !== 'string' || m.isDraft || f.junk.has(m.parentFolderId) || Number.isNaN(Date.parse(m.receivedDateTime))) return null;
  const from = lower(m.from?.emailAddress?.address), us = from === lower(me) || m.parentFolderId === f.sent;
  const list = us ? [...(Array.isArray(m.toRecipients) ? m.toRecipients : []), ...(Array.isArray(m.ccRecipients) ? m.ccRecipients : [])].map((r: any) => lower(r?.emailAddress?.address)) : [from];
  const address = list.find((a) => customers.has(a));
  return address ? { contactId: customers.get(address)!, address, from: us ? 'us' : 'them' } : null;
}
/** By email address. If two customers share one, the first added. Never the person's own address. */
export function customerAddresses(contacts: Contact[], mine: string, never: string[]): Map<string, number> {
  const no = new Set([lower(mine), ...never.map(lower)]), out = new Map<string, number>();
  for (const c of contacts) { const a = lower(c.email); if (c.id !== undefined && !c.isDeleted && isEmail(a) && !no.has(a) && !out.has(a)) out.set(a, c.id); }
  return out;
}
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 400);
/** The same words, allowing for a signature or a cut at the end of one of them. */
export function sameWords(a: string, b: string): boolean { const x = words(a), y = words(b); return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 20 && (x.startsWith(y) || y.startsWith(x)))); }

class Slow extends Error { constructor(public seconds: number) { super('Outlook asked Biscuit CRM to slow down. It’ll carry on by itself.'); } }
async function get(path: string, token: string, f: typeof fetch): Promise<any> {
  // The next page's address comes from the answer, so make sure the token only ever goes to Microsoft.
  const url = path.startsWith('https://') ? path : `${GRAPH}${path}`;
  if (!url.startsWith('https://graph.microsoft.com/')) throw new Error('Outlook sent something Biscuit CRM couldn’t read.');
  const res = await f(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"' } });
  if (res.status === 429 || res.status === 503) throw new Slow(Number(res.headers.get('retry-after')) || 120);
  if (res.status === 401 || res.status === 403) throw new Error('Outlook won’t let Biscuit CRM read it any more. Allow it again.');
  if (!res.ok) throw new Error(`Outlook had a problem (${res.status}). Biscuit CRM will try again.`);
  return res.json();
}
let folders: { account: string; f: Outside } | null = null;
async function outside(account: string, token: string, f: typeof fetch): Promise<Outside> {
  if (folders?.account === account) return folders.f;
  const id = async (name: string) => String((await get(`mailFolders/${name}?$select=id`, token, f)).id);
  const [junk, gone, drafts, outbox, sent] = [await id('junkemail'), await id('deleteditems'), await id('drafts'), await id('outbox'), await id('sentitems')];
  folders = { account, f: { junk: new Set([junk, gone, drafts, outbox]), sent } };
  return folders.f;
}

type Known = NonNullable<ReturnType<typeof whose>>;
/** Opens one, puts it where it belongs and keeps it. Doing it twice changes nothing. */
async function keep(m: any, w: Known, box: Mailbox, token: string, by: string, f: typeof fetch): Promise<void> {
  const b = await get(`messages/${encodeURIComponent(m.id)}?$select=uniqueBody,body`, token, f), whole = String(b.uniqueBody?.content || b.body?.content || '');
  const mail: Mail = { id: m.id, ...w, at: new Date(m.receivedDateTime).toISOString(), subject: String(m.subject || '').replace(/\s+/g, ' ').trim().slice(0, 300), text: newPart(whole.replace(/\r/g, '').replace(/[\p{Cf}]/gu, '').replace(/\n{3,}/g, '\n\n')).slice(0, KEEP), thread: String(m.conversationId || m.id), ...(typeof m.internetMessageId === 'string' && /^<[^\s<>]{1,900}>$/.test(m.internetMessageId) ? { ref: m.internetMessageId } : {}) };
  // One sent from Biscuit is already here. Outlook's copy takes its place, in the same conversation.
  const ours = mail.from === 'us' ? (await db.customerMail.where('contactId').equals(mail.contactId).toArray()).find((x) => x.id.startsWith('sent-') && Math.abs(Date.parse(x.at) - Date.parse(mail.at)) < 3_600_000 && sameWords(x.text, mail.text)) : undefined;
  if (ours) { mail.thread = ours.thread; if (ours.put) mail.put = ours.put; }
  else if (box.join) mail.put = await putWith(mail, by);
  await db.transaction('rw', db.customerMail, async () => { if (ours) await db.customerMail.delete(ours.id); await db.customerMail.put(mail); });
}

/** Puts an email with the open enquiry or ticket it's about, if we've answered that one by email. */
async function putWith(mail: Mail, by: string): Promise<string | undefined> {
  const inbox = await import('./customerInbox'), { conversation } = await import('./emailHelp');
  const [enquiries, tickets, contacts, before] = await Promise.all([db.enquiries.toArray(), db.customerTickets.toArray(), db.contacts.toArray(), db.customerMail.where('contactId').equals(mail.contactId).toArray()]);
  const w: InboxWorld = { enquiries, tickets, contacts, responses: [], invites: [], portal: [] };
  const open = inbox.inboxItems(w).filter((i) => i.kind !== 'survey' && sameAddress(i.to, mail.address)).map((i) => ({ i, said: conversation(i, w) }));
  const here = before.find((x) => x.thread === mail.thread && x.put)?.put;
  // The conversation it belongs to, or whichever we wrote about last before this came.
  const lastUs = (s: { from: string; at?: string }[]) => s.filter((x) => x.from === 'us' && x.at && x.at <= new Date(Date.parse(mail.at) + 60_000).toISOString()).map((x) => x.at!).sort().at(-1) ?? '';
  const to = open.find((o) => o.i.key === here) ?? (mail.from === 'them' ? open.filter((o) => lastUs(o.said)).sort((a, b) => lastUs(b.said).localeCompare(lastUs(a.said)))[0] : open.find((o) => o.said.some((s) => s.from === 'us' && sameWords(s.text, mail.text))));
  if (!to || !mail.text) return undefined;
  if (!to.said.some((s) => s.from === mail.from && sameWords(s.text, mail.text))) await (mail.from === 'us' ? inbox.recordSent(to.i, mail.text, by, mail.address) : inbox.addTheirs(to.i, mail.text, by));
  return to.i.key;
}

/** Emails go when their customer's deleted or has another address, so none sit under the wrong one, such as after restoring a backup. */
async function tidy(contacts: Contact[]): Promise<void> {
  const by = new Map(contacts.map((c) => [c.id, c]));
  await db.customerMail.filter((m) => { const c = by.get(m.contactId); return !c || !!c.isDeleted || !sameAddress(c.email, m.address); }).delete();
}
let busy = false, notBefore = 0;
/** One look for new emails. Says how many it kept. */
export async function readMail(by: string, f: typeof fetch = (u, o) => fetch(u, o), now = Date.now()): Promise<number> {
  if (busy || now < notBefore || isSample() || !workspaceIsCurrent()) return 0;
  const box = await loadMailbox();
  if (!box?.on) return 0;
  busy = true;
  let n = 0;
  try {
    const s = await ensureMicrosoftSession();
    if (!s) return 0; // offline, or signed out: nothing's wrong with the mailbox
    if (!s.inbox) throw new Error('Outlook won’t let Biscuit CRM read it any more. Allow it again.');
    if (!sameAddress(s.userEmail, box.account)) throw new Error(`This reads ${box.account}, and you’re signed in as ${s.userEmail}.`);
    const contacts = await db.contacts.toArray(), out = await outside(box.account, s.accessToken, f), customers = customerAddresses(contacts, box.account, box.never);
    await tidy(contacts);
    const from = new Date(Date.parse(box.upTo) - OVERLAP_MS).toISOString();
    let next: string | undefined = `messages?$select=${HEADERS}&$filter=receivedDateTime ge ${from}&$orderby=receivedDateTime&$top=100`, upTo = box.upTo;
    for (let page = 0; next && page < PAGES; page++) {
      const got: any = await get(next, s.accessToken, f);
      for (const m of Array.isArray(got.value) ? got.value : []) {
        if (!workspaceIsCurrent() || !(await loadMailbox())?.on) return n;
        const w = whose(m, box.account, customers, out);
        if (w && !(await db.customerMail.get(m.id))) { await keep(m, w, box, s.accessToken, by, f); n++; }
        const at = Date.parse(m?.receivedDateTime);
        if (at > Date.parse(upTo) && at <= now) upTo = new Date(at).toISOString();
      }
      await change({ upTo, readAt: new Date(now).toISOString(), error: undefined });
      next = typeof got['@odata.nextLink'] === 'string' ? got['@odata.nextLink'] : undefined;
    }
    return n;
  } catch (e) {
    if (e instanceof Slow) notBefore = now + e.seconds * 1000;
    // No connection isn't worth a warning: it'll be back.
    else if (!(e instanceof TypeError)) await change({ error: e instanceof Error ? e.message : String(e) });
    return n;
  } finally { busy = false; }
}
/** Older emails with one customer, when someone asks. The latest 50. */
export async function readOlder(c: Pick<Contact, 'id' | 'email'>, by: string, f: typeof fetch = (u, o) => fetch(u, o)): Promise<number> {
  const box = await loadMailbox(), s = await ensureMicrosoftSession(), a = lower(c.email);
  if (!box?.on || !s?.inbox || !sameAddress(s.userEmail, box.account)) throw new Error('Biscuit CRM isn’t reading your Outlook at the moment.');
  if (c.id === undefined || !isEmail(a) || box.never.includes(a)) throw new Error('There’s no email address to look for.');
  const out = await outside(box.account, s.accessToken, f), only = new Map([[a, c.id]]);
  const got = await get(`messages?$select=${HEADERS}&$search=${encodeURIComponent(`"participants:${a}"`)}&$top=50`, s.accessToken, f);
  let n = 0;
  for (const m of Array.isArray(got.value) ? got.value : []) { const w = whose(m, box.account, only, out); if (w && !(await db.customerMail.get(m.id))) { await keep(m, w, { ...box, join: false }, s.accessToken, by, f); n++; } }
  return n;
}
export function startMailbox(by: () => string, everyMs = 120_000): () => void {
  const run = () => { readMail(by()).catch(() => {}); };
  const first = setTimeout(run, 15_000), timer = setInterval(run, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}

// ------------------------------------------------------------- in the inbox

export const mailThread = (m: Pick<Mail, 'thread' | 'contactId'>) => `${m.contactId}|${m.thread}`;
/** Conversations a customer had the last word in, or that we answered lately. Ones put with an enquiry or ticket are there instead. */
export function mailItems(mails: Mail[], startedAt: string, contacts: Map<number, Contact>, now = Date.now()): InboxItem[] {
  const by = new Map<string, Mail[]>();
  for (const m of mails) if (!m.put) by.set(mailThread(m), [...(by.get(mailThread(m)) ?? []), m]);
  return [...by].flatMap(([id, all]) => {
    const l = all.sort((a, b) => a.at.localeCompare(b.at)), last = l.filter((m) => m.from === 'them').at(-1), c = contacts.get(l[0].contactId), ours = l.filter((m) => m.from === 'us').at(-1);
    if (!last || !c || last.done || last.at < startedAt) return [];
    const answered = !!ours && ours.at > last.at;
    if (answered && now - Date.parse(ours.at) > SHOWN_MS) return [];
    return [{ key: `email:${id}`, kind: 'email' as const, id, name: c.company || c.name, contactId: c.id, at: last.at, about: last.subject || last.text.slice(0, 200) || 'An email with no subject', answered, to: last.address }];
  });
}
const answering = (subject: string) => (/^re:/i.test(subject) ? subject : `Re: ${subject || 'your email'}`);
export const mailsIn = (id: string, mails: Mail[] | undefined) => (mails ?? []).filter((m) => mailThread(m) === id).sort((a, b) => a.at.localeCompare(b.at));
export const finishMail = (id: string) => db.customerMail.where('contactId').equals(Number(id.split('|')[0])).filter((m) => mailThread(m) === id).modify({ done: true });
/** Keeps a reply sent from Biscuit until Outlook's own copy arrives. */
export async function noteSent(id: string, m: { text: string; to: string }): Promise<void> {
  const last = mailsIn(id, await db.customerMail.where('contactId').equals(Number(id.split('|')[0])).toArray()).at(-1);
  if (last) await db.customerMail.put({ id: `sent-${newRecordId()}`, contactId: last.contactId, at: new Date().toISOString(), from: 'us', address: m.to, subject: answering(last.subject), text: m.text, thread: last.thread });
}
/** What a reply should carry to land in the same conversation, for an email or an item one was put with. */
export async function replyingTo(i: Pick<InboxItem, 'kind' | 'id' | 'key' | 'contactId'>): Promise<{ ref: string; subject: string } | null> {
  if (i.contactId === undefined) return null;
  const all = await db.customerMail.where('contactId').equals(i.contactId).toArray(), last = all.filter((m) => m.from === 'them' && m.ref && (i.kind === 'email' ? mailThread(m) === i.id : m.put === i.key)).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  return last ? { ref: last.ref!, subject: answering(last.subject) } : null;
}
