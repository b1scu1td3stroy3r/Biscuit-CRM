// packages/storage/src/subscriptionStore.ts
//
// Biscuit's side of services sold to people (subscriptions.ts): offering one,
// hearing that they've subscribed or ended it, and the emails the law asks for.
// Each one is a repeat invoice (recurring.ts) that doesn't start until they've
// subscribed on their own page.

import { db, Contact } from './db';
import { Invoice, invoiceTotals } from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { loadRelaySettings } from './relayClient';
import { plusDays } from './repeatDates';
import type { RecurringInvoice } from './recurring';
import {
  cleanSub, coolingEmail, EARLY_WINDOW, Email, endedEmail, Ending, endingOn, isLong, longDay, NoticeKind, offerEmail, periodOn, PublicSub, refundFor, reminderEmail, remindedPayments, reminderWindow, subRef, SubState, ukDay, welcomeEmail,
} from './subscriptions';
import { askRelay, relayBase } from './webFormStore';
import { isSample, workspaceIsCurrent } from './workspace';
import { needsPounds } from './homeCurrency';

export interface ConsumerSub {
  /** Exactly what they were shown. */
  copy: PublicSub;
  offeredAt: string;
  joined?: { at: string; early: boolean };
  /** Emails that have gone, and the payment each was about. */
  sent: { kind: NoticeKind; on: string; at: string }[];
  ended?: { at: string; how: 'online' | 'told' | 'us'; /** What it says about the money. */ refund: string } & Ending;
}

const OLD_RELAY = 'Your relay is an older version without subscriptions for people. Deploy it again, then try again.';
const nowIso = () => new Date().toISOString();
const gbp = (n: number) => `£${n.toFixed(2)}`;
const relay = () => { const s = loadRelaySettings(); if (!s) throw new Error('Connect your relay first, under Marketing → Website forms. Their page to subscribe and cancel lives there.'); return s; };
export const subLink = async (id: string) => { const s = relay(); return `${relayBase(s)}/m/${id}/${await subRef(s.storageKey, id)}`; };

/** The page's words, from the repeat invoice and the business's details. */
export async function draftSub(r: Pick<RecurringInvoice, 'lines' | 'every' | 'unit'>, over: Pick<PublicSub, 'about' | 'complaints' | 'more'>): Promise<PublicSub> {
  const { company } = await loadInvoiceSettings();
  const price = invoiceTotals({ lines: r.lines, payments: [] } as unknown as Invoice).gross;
  return { ...over, what: r.lines.map((l) => l.description.trim()).join(', '), price, every: r.every, unit: r.unit, business: company.name, address: company.address, email: company.email, phone: company.phone || '', colour: '#1f2937' };
}

/** Puts their page up. Nothing is billed until they subscribe on it. */
export async function offerSub(id: string, over: Pick<PublicSub, 'about' | 'complaints' | 'more'>, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  needsPounds('Subscribing online');
  const r = await db.recurringInvoices.get(id);
  if (!r || r.rules !== 'page') throw new Error('That repeat invoice isn’t set up for a sign-up page.');
  if (r.consumer?.joined) throw new Error('They’ve already subscribed.');
  const { sub, problems } = cleanSub(await draftSub(r, over));
  if (problems.length) throw new Error(problems.join(' '));
  await askRelay(relay(), `/subscriptions/${id}`, { method: 'PUT', body: JSON.stringify(sub) }, fetchImpl, OLD_RELAY);
  await db.recurringInvoices.update(id, { consumer: { copy: sub, offeredAt: nowIso(), sent: [] }, updatedAt: nowIso() });
}
/** Takes the page down, so it can be changed. Refused once they've subscribed. */
export async function withdrawOffer(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await askRelay(relay(), `/subscriptions/${id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY);
  await db.recurringInvoices.update(id, { consumer: undefined, updatedAt: nowIso() });
}

/** What's been paid for the period a day falls in. */
async function paidFor(r: RecurringInvoice, joined: string, day: string): Promise<{ inv?: Invoice; paid: number }> {
  const inv = await db.invoices.get(`rec-${r.id}-${periodOn(r.consumer!.copy, joined, day).from}`);
  return { inv, paid: inv ? inv.payments.reduce((t, p) => t + Number(p.amount || 0), 0) : 0 };
}

/** Records that it's over, from their page or because they said so. Safe to call twice: the first stands. */
async function finish(id: string, at: string, how: 'online' | 'told' | 'us'): Promise<boolean> {
  return db.transaction('rw', db.recurringInvoices, db.invoices, async () => {
    const r = await db.recurringInvoices.get(id), c = r?.consumer;
    if (!r || !c?.joined || c.ended) return false;
    const joined = ukDay(c.joined.at), day = ukDay(at), p = periodOn(c.copy, joined, day);
    // If the business ends it, they still get what they've paid for.
    const e: Ending = how === 'us' ? { cooling: null, lastDay: plusDays(p.next, -1) } : endingOn(c.copy, joined, day);
    let refund = '';
    if (e.cooling) {
      const { paid } = await paidFor(r, joined, day);
      const told = e.cooling === 'first' ? c.sent.some((s) => s.kind === 'welcome') : c.sent.some((s) => s.kind === 'cooling' && s.on === p.from);
      const f = refundFor(c.copy, joined, day, { paid, early: c.joined.early, told });
      refund = f.back > 0 ? `We’ll refund you ${gbp(f.back)} by ${longDay(f.by)}, the way you paid.${f.keep ? ` That leaves ${gbp(f.keep)} for the days you had.` : ''}` : f.keep > paid ? `You owe ${gbp(f.keep - paid)} for the days you had, and nothing else.` : 'You don’t owe anything.';
    }
    // Drafts for time after it ended were made before anyone knew.
    for (const i of await db.invoices.where('id').startsWith(`rec-${id}-`).toArray()) if (i.status === 'draft' && i.id.slice(-10) > e.lastDay) await db.invoices.delete(i.id);
    await db.recurringInvoices.put({ ...r, status: 'ended', consumer: { ...c, ended: { at, how, refund, ...e } }, updatedAt: nowIso() });
    return true;
  });
}

/** Asks the relay who has subscribed or ended. Returns what changed. */
export async function syncSubs(fetchImpl: typeof fetch = fetch): Promise<{ joined: number; ended: number }> {
  const out = { joined: 0, ended: 0 }, s = loadRelaySettings();
  if (!s || isSample() || !(await db.recurringInvoices.filter((r) => !!r.consumer && !r.consumer.ended).count())) return out;
  const told = await askRelay(s, '/subscriptions', { method: 'GET' }, fetchImpl, OLD_RELAY);
  if (!Array.isArray(told?.subscriptions)) throw new Error('Your relay’s answer didn’t make sense. Try again in a moment.');
  if (!workspaceIsCurrent()) return out;
  const when = (v: any) => (typeof v?.at === 'string' && !Number.isNaN(Date.parse(v.at)) ? new Date(v.at).toISOString() : '');
  for (const x of told.subscriptions as SubState[]) {
    const joined = when(x?.joined), ended = when(x?.ended);
    if (!joined) continue;
    await db.transaction('rw', db.recurringInvoices, async () => {
      const r = await db.recurringInvoices.get(String(x.id));
      if (!r?.consumer || r.consumer.joined) return;
      // Billing runs from the day they subscribed, whatever day this is heard.
      await db.recurringInvoices.put({ ...r, start: ukDay(joined), made: 0, status: 'active', consumer: { ...r.consumer, joined: { at: joined, early: x.joined!.early === true } }, updatedAt: nowIso() });
      out.joined++;
    });
    if (ended && await finish(String(x.id), ended, x.ended!.how === 'us' || x.ended!.how === 'told' ? x.ended!.how : 'online')) out.ended++;
  }
  return out;
}

/** They rang, wrote or said so, or the business is ending it. Their page is told too. */
export async function endByHand(id: string, day: string, how: 'told' | 'us', fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const r = await db.recurringInvoices.get(id), today = ukDay(Date.now());
  if (!r?.consumer?.joined) throw new Error('They haven’t subscribed.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today || day < ukDay(r.consumer.joined.at)) throw new Error('Choose the day they told you, up to today.');
  // They may have ended it themselves already, and the first one counts.
  try { await syncSubs(fetchImpl); } catch { /* said below */ }
  // Midnight UTC is always that same day in the UK, and never later than now.
  const at = day === today ? nowIso() : `${day}T00:00:00.000Z`;
  await finish(id, at, how);
  try { await askRelay(relay(), `/subscriptions/${id}`, { method: 'PUT', body: JSON.stringify({ ended: true, at, how }) }, fetchImpl, OLD_RELAY); return null; } catch (e: any) { return `It’s ended here, but their own page doesn’t know yet: ${e.message}`; }
}

// ---------------------------------------------------------------- what has to be sent

export interface Notice { id: string; kind: NoticeKind; /** The payment it's about, if it's about one. */ on: string; /** Send it by the end of this day. */ by: string; late: boolean; what: string }

/** The emails that are owed today, and when each is due by. */
export function noticesDue(r: RecurringInvoice, today: string): Notice[] {
  const c = r.consumer;
  if (!c?.joined) return [];
  const joined = ukDay(c.joined.at), out: Notice[] = [];
  const gone = (kind: NoticeKind, on = '') => c.sent.some((s) => s.kind === kind && s.on === on);
  const add = (kind: NoticeKind, on: string, by: string, what: string) => { if (!gone(kind, on)) out.push({ id: r.id, kind, on, by, late: today > by, what }); };
  add('welcome', '', joined, 'What they agreed to, to keep');
  if (c.ended) {
    if (c.ended.how !== 'us') {
      const day = ukDay(c.ended.at);
      // 24 hours if they did it online, or three working days (s.261(5)). A day is always inside both.
      add('ended', '', c.ended.how === 'online' ? day : plusDays(day, 1), 'Confirmation that it’s ended');
    }
    return out;
  }
  const [from, to] = reminderWindow(c.copy);
  for (const pay of remindedPayments(c.copy, joined, plusDays(today, EARLY_WINDOW[0]))) {
    if (pay <= today) continue; // too late to be any use
    if (isLong(c.copy) && today >= plusDays(pay, -EARLY_WINDOW[0]) && today < plusDays(pay, -from)) add('early', pay, plusDays(pay, -EARLY_WINDOW[1]), `First reminder of the payment on ${longDay(pay)}`);
    if (today >= plusDays(pay, -from)) add('reminder', pay, plusDays(pay, -to), `Reminder of the payment on ${longDay(pay)}`);
  }
  if (isLong(c.copy)) {
    const p = periodOn(c.copy, joined, today);
    // Late is better than never: until it's sent, their time to cancel keeps running (reg 6).
    if (p.n > 0) add('cooling', p.from, p.from, 'It’s renewed: their new 14 days to cancel');
  }
  return out;
}

const first = (c?: Contact, fallback = '') => (c?.name || fallback).trim().split(/\s+/)[0] || 'there';
export async function noticeEmail(id: string, kind: NoticeKind, on: string): Promise<Email & { to: string }> {
  const r = await db.recurringInvoices.get(id), c = r?.consumer;
  if (!r || !c) throw new Error('That subscription isn’t here any more.');
  const contact = r.contactId != null ? await db.contacts.get(r.contactId) : undefined, to = contact?.email?.trim() || '', name = first(contact, r.customerName), link = await subLink(id), joined = c.joined ? ukDay(c.joined.at) : '';
  if (!to) throw new Error(`${r.customerName} has no email address. Add one, or post it to them and press “I’ve sent it”.`);
  const mail = kind === 'offer' ? offerEmail(c.copy, name, link)
    : kind === 'welcome' ? welcomeEmail(c.copy, name, link, joined, c.joined!.early)
    : kind === 'cooling' ? coolingEmail(c.copy, name, link, on)
    : kind === 'ended' ? endedEmail(c.copy, name, c.ended!, c.ended!.refund)
    : reminderEmail(c.copy, name, link, joined, on);
  return { to, ...mail };
}

/** Notes that one has gone. */
export async function noticeSent(id: string, kind: NoticeKind, on: string, at = nowIso()): Promise<void> {
  await db.transaction('rw', db.recurringInvoices, async () => {
    const r = await db.recurringInvoices.get(id);
    if (r?.consumer && !r.consumer.sent.some((s) => s.kind === kind && s.on === on)) await db.recurringInvoices.put({ ...r, consumer: { ...r.consumer, sent: [...r.consumer.sent, { kind, on, at }] }, updatedAt: nowIso() });
  });
}

export const AUTO_KEY = 'biscuit_subscription_emails';
/** This computer sends them by itself. On one computer, so nobody gets two. */
export const sendsHere = () => { try { return localStorage.getItem(AUTO_KEY) === 'on'; } catch { return false; } };

let busy = false;
/** Sends everything owed. One that fails stays on the list, and doesn't stop the rest. */
export async function sendNotices(send: (m: Email & { to: string }) => Promise<unknown>, today = ukDay(Date.now())): Promise<{ sent: number; problems: string[] }> {
  const out = { sent: 0, problems: [] as string[] };
  if (busy || isSample()) return out;
  busy = true;
  try {
    for (const { id } of await db.recurringInvoices.toArray()) {
      const r = await db.recurringInvoices.get(id);
      for (const n of r ? noticesDue(r, today) : []) {
        if (!workspaceIsCurrent()) return out;
        try { await send(await noticeEmail(n.id, n.kind, n.on)); await noticeSent(n.id, n.kind, n.on); out.sent++; } catch (e: any) { out.problems.push(`${r!.customerName}: ${e?.message || e}`); }
      }
    }
  } finally { busy = false; }
  return out;
}

/** The first day the service can start without them owing nothing for it, if they didn't ask for it sooner. */
export const startsOn = (c: ConsumerSub) => (c.joined ? (c.joined.early ? ukDay(c.joined.at) : plusDays(ukDay(c.joined.at), 15)) : '');
export const nextPayment = (c: ConsumerSub, today: string) => (c.joined && !c.ended ? periodOn(c.copy, ukDay(c.joined.at), today).next : '');
/** The invoice for a date, if it falls after they ended it: nobody should be chased for it. */
/** Cancelled in time, with an invoice still asking for the full price. */
export const asksTooMuch = (r: RecurringInvoice, i: Pick<Invoice, 'id' | 'status'>) => !!r.consumer?.ended?.cooling && ['draft', 'issued', 'sent', 'part_paid'].includes(i.status) && i.id === `rec-${r.id}-${periodOn(r.consumer.copy, ukDay(r.consumer.joined!.at), r.consumer.ended.lastDay).from}`;
export const afterItEnded = (r: RecurringInvoice, i: Pick<Invoice, 'id' | 'status'>) => !!r.consumer?.ended && i.status !== 'void' && i.id.startsWith(`rec-${r.id}-`) && i.id.slice(-10) > r.consumer.ended.lastDay;

/** Every minute: hears from the relay, and sends what's owed if this computer does that. */
export function startSubs(everyMs = 60_000): () => void {
  let tidied = false;
  const run = async () => {
    if (!(await db.recurringInvoices.filter((r) => !!r.consumer).count())) return;
    const { joined, ended } = await syncSubs();
    // Their card has no more use. If Stripe isn't connected here, another computer does it, or a person can.
    if (ended || !tidied) for (const r of await db.recurringInvoices.filter((x) => !!x.consumer?.ended && !!x.card).toArray()) await (await import('./savedCards')).removeCard(r.id).catch(() => {});
    tidied = true;
    if (joined || ended) globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
    if (!sendsHere()) return;
    const mail = await import('./mailer');
    if ((await mail.mailStatus()).canSend) await sendNotices((m) => mail.sendMail({ to: [m.to], subject: m.subject, text: m.text }));
  };
  const go = () => { run().catch(() => {}); };
  const first = setTimeout(go, 8_000), timer = setInterval(go, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
