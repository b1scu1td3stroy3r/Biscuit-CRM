// packages/storage/src/courseMoney.ts
//
// Biscuit's side of selling courses (docs/customer-courses.md): Stripe's payment
// pages, collecting what's been sold from the members' area, the confirmation
// each buyer has to be sent, refunds, and the books. Biscuit never refunds
// anyone: it says who should have their money back, and somebody does it in Stripe.

import { country } from './country';
import { agreement, lengthWords, priceWords, readCoursePaid, refundWords, sellerLine, type CourseSale } from './courseSale';
import { sameCustomers } from './customerChecks';
import { Contact, db } from './db';
import { ticketCode } from './happenings';
import { cardIn, home, takesCards, ukTax } from './homeCurrency';
import { needBooks } from './inMoney';
import { loadInvoiceSettings } from './invoiceSettings';
import { isEmail, mailStatus, sendMail } from './mailer';
import { addLink, ask, endCourse, loadMembers, MembersError, setUntil, settings, type CourseAccess, type CourseGrant, type MembersSettings, type OwnCourse } from './memberClient';
import type { CustomerCourse } from './memberCourse';
import type { OrderMark, SoldOrder } from './membersStore';
import type { Ask } from './payLinks';
import { stamp } from './portalClient';
import { placeHere, sayer } from './portalHtml';
import { openAsk, PORTAL_ID } from './portalKeys';
import { liveEntries, SOURCE } from './postings';
import { randomRef } from './refs';
import { cardSale, sellerNow } from './ticketStore';
import type { VatCode } from './vat';

/** A course somebody has paid for, or money that came for one and has to go back. */
export interface SoldCourse {
  /** Stripe's own ID for the payment, so however many computers hear of it, it's one sale. */
  id: string;
  /** Missing for money that fits no order. */
  memberId?: string;
  orderId?: string;
  contactId?: number;
  courseId: string;
  title: string;
  amount: number;
  currency: string;
  vatCode: VatCode;
  days: number | null;
  /** What they ticked, word for word. */
  agreed: string;
  at: string;
  pi?: string;
  test?: true;
  /** Where the card's from, if they said. */
  country?: string;
  /** Why it has to go back whatever they say: it fits no order, they had the course already, or it had been taken down. */
  why?: 'loose' | 'twice' | 'down';
  /** When their confirmation went. Their 14 days run from this. */
  sent?: string;
  /** They want their money back. */
  askedBack?: string;
  refunded?: string;
  booked?: 1 | 2;
  updatedAt: string;
}

export const askCourses: Ask = async (body) => {
  const res = await fetch('/api/stripe/courses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...cardIn() }) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};
const orThrow = (a: Awaited<ReturnType<Ask>>) => { if (!a.ok) throw new Error(a.data?.error || 'Stripe had a problem. Try again in a moment.'); return a.data; };

// ------------------------------------------------------------- payment pages

/** What's published about the sale. `pay` is empty until there's a page for exactly this. */
export async function saleOf(c: OwnCourse): Promise<CourseSale> {
  const s = c.sale!, { seller, vat } = await sellerNow();
  return { price: s.price, currency: (takesCards() ? home().toLowerCase() : 'none') as CourseSale['currency'], days: s.days, vat: !!vat && !['outside_scope', 'exempt'].includes(ticketCode(s)), seller: seller!, privacyUrl: s.privacyUrl, pay: c.pay?.url ?? '' };
}
/** The page goes on the list to switch off: now, or once nobody could be part way through paying. */
export const retirePay = (c: OwnCourse, atOnce: boolean): OwnCourse => ({ ...c, pay: undefined, closing: [...(c.closing ?? []).map((x) => (atOnce ? { ...x, after: '' } : x)), ...(c.pay ? [{ id: c.pay.id, after: atOnce ? '' : new Date(Date.now() + 49 * 3_600_000).toISOString() }] : [])] });
/** The course with a payment page for exactly what it costs and says now. */
export async function readyPay(c: OwnCourse, course: CustomerCourse, base: string, call: Ask = askCourses): Promise<OwnCourse> {
  const { pay: _, ...sale } = course.sale!, terms = `${refundWords(course.business)} ${sellerLine({ business: course.business, sale: course.sale! })}`, made = JSON.stringify([course.title, sale.price, sale.currency, terms, base]);
  if (c.pay?.for === made) return c;
  let next = { ...retirePay(c, false), turn: (c.turn ?? -1) + 1 };
  // Kept before and after, so a dropped connection doesn't lose track of one.
  await db.customerCourses.put(next);
  const l = orThrow(await call({ course: c.id, title: course.title, price: sale.price, turn: next.turn, terms, back: `${base}/bought` }));
  if (home() !== 'GBP' && l.currency !== home().toLowerCase()) { await call({ close: l.id }).catch(() => {}); throw new Error('Stripe didn’t say which currency that page is in, so it wasn’t used. Reload Biscuit CRM and try again.'); }
  next = { ...next, pay: { id: l.id, url: l.url, for: made } };
  await db.customerCourses.put(next);
  return next;
}
/** Switches off the ones whose time has come. How many are still on. */
export async function closePay(id: string, call: Ask = askCourses): Promise<number> {
  const now = new Date().toISOString();
  // One that won't switch off stays on the list for next time, and mustn't leave the others on.
  let trouble: unknown;
  for (const x of (await db.customerCourses.get(id))?.closing ?? []) if (x.after <= now) {
    try { orThrow(await call({ close: x.id })); } catch (e) { trouble ??= e; continue; }
    await db.transaction('rw', db.customerCourses, async () => { const c = await db.customerCourses.get(id); if (c) await db.customerCourses.update(id, { closing: c.closing?.filter((y) => y.id !== x.id), updatedAt: stamp() }); });
  }
  if (trouble) throw trouble;
  return (await db.customerCourses.get(id))?.closing?.length ?? 0;
}

// ------------------------------------------------------------- collecting sales

const mark = async (s: MembersSettings, x: Pick<SoldCourse, 'memberId' | 'orderId'>, m: OrderMark, fetchImpl: typeof fetch): Promise<boolean> => (await ask(s, 'PUT', `members/${x.memberId}/orders/${x.orderId}`, { mark: m }, fetchImpl)).first === true;
const wholeName = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The customer who bought it. Somebody new becomes a customer, with no say about marketing. Nothing on a record that's already there is changed, because anyone can type an address. */
async function buyer(memberId: string, who: { name: string; email: string }, at: string): Promise<Contact> {
  const mine = (await db.courseAccess.where('memberId').equals(memberId).first())?.contactId ?? (await db.courseGrants.where('memberId').equals(memberId).first())?.contactId, had = mine === undefined ? undefined : await db.contacts.get(mine);
  if (had && !had.isDeleted) return had;
  const known = sameCustomers({ ...who, phone: '', company: '' }, (await db.contacts.toArray()).filter((c) => !c.isDeleted))[0]?.customer;
  if (known?.id !== undefined && String(known.email || '').trim().toLowerCase() === who.email.toLowerCase()) return (await db.contacts.get(known.id))!;
  const now = stamp(), stopped = !!(await db.marketingSuppressions.get(who.email.toLowerCase()));
  const fresh = { ...who, phone: '', accountNumber: randomRef('ACC'), stage: 'Customer Service', leadSource: 'Course', createdAt: at, updatedAt: now, synced: false, marketingConsent: stopped ? 'opted_out' : 'unknown' } as unknown as Contact;
  const id = (await db.contacts.add(fresh)) as number;
  await db.outbox.add({ type: 'INSERT', table: 'contacts', payload: { accountNumber: fresh.accountNumber }, timestamp: Date.now() });
  globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return (await db.contacts.get(id))!;
}
const later = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.max(a, b));

/** One paid order: writes it down here, then takes the buyer's name from the members' area. False if it has to wait for a colleague's computer. */
async function takeOrder(s: MembersSettings, memberId: string, o: SoldOrder, told: { access: any[]; courses: any[] }, fetchImpl: typeof fetch): Promise<boolean> {
  const paid = readCoursePaid(o?.paid);
  if (!paid || !PORTAL_ID.test(String(o.id)) || !PORTAL_ID.test(String(o.course))) return true;
  const now = stamp(), at = new Date(paid.at).toISOString();
  let x = await db.courseSales.get(paid.id);
  if (!x) {
    let who = { name: '', email: '' };
    try { const w: any = o.who ? await openAsk(s.token, o.id, o.who) : null; who = { name: wholeName(w?.name, 100), email: wholeName(w?.email, 254) }; } catch { /* locked with a token that's since been changed */ }
    if (!isEmail(who.email)) {
      // Another computer has it, and team sync hasn't said so yet. After a day, it's written down without a name: Stripe has it.
      if (!o.who && Date.now() - paid.at < 86_400_000) return false;
      who = { name: '', email: '' };
    }
    const c = who.email ? await buyer(memberId, who, at) : null, course = await db.customerCourses.get(o.course), other = c ? (await db.courseAccess.where('contactId').equals(c.id!).toArray()).find((a) => a.memberId !== memberId)?.memberId ?? (await db.courseGrants.where('contactId').equals(c.id!).toArray()).find((g) => g.memberId !== memberId)?.memberId : undefined;
    const until = (told.courses ?? []).find((g: any) => g?.course === o.course)?.until ?? null, why = o.twice ? 'twice' as const : !course?.live ? 'down' as const : undefined;
    x = { id: paid.id, memberId, orderId: o.id, ...(c ? { contactId: c.id } : {}), courseId: o.course, title: wholeName(o.title, 140), amount: paid.amount, currency: paid.currency, vatCode: ticketCode({ vatCode: course?.sale?.vatCode }), days: o.days, agreed: String(o.agreed ?? '').slice(0, 1000), at, ...(paid.pi ? { pi: paid.pi } : {}), ...(paid.test ? { test: true as const } : {}), ...(paid.country ? { country: paid.country } : {}), ...(why ? { why } : {}), updatedAt: now };
    const sale = x;
    // If they're already a customer with courses, their own devices get this one too.
    let elsewhere: { id: string; until: number | null } | null = null;
    if (c && other && !why) {
      const had = await db.courseGrants.get(`${other}.${o.course}`), to = had ? later(had.until, until) : until;
      await ask(s, 'PUT', `members/${other}/courses/${o.course}`, { until: to }, fetchImpl);
      elsewhere = { id: other, until: to };
    }
    await db.transaction('rw', [db.courseSales, db.courseGrants, db.courseAccess], async () => {
      if (await db.courseSales.get(sale.id)) return;
      await db.courseSales.add(sale);
      if (!c) return;
      for (const a of told.access ?? []) if (PORTAL_ID.test(String(a?.id)) && !(await db.courseAccess.get(a.id))) await db.courseAccess.add({ id: a.id, memberId, contactId: c.id!, email: String(c.email || '').trim(), madeAt: new Date(Number(a.made) || paid.at).toISOString(), entered: Number(a.entered) || undefined, seen: Number(a.seen) || undefined, updatedAt: now } satisfies CourseAccess);
      if (sale.why === 'twice') return;
      for (const [m, u] of [[memberId, until], ...(elsewhere ? [[elsewhere.id, elsewhere.until]] : [])] as [string, number | null][]) {
        const id = `${m}.${o.course}`, had = await db.courseGrants.get(id);
        await db.courseGrants.put({ ...had, id, memberId: m, contactId: c.id!, courseId: o.course, until: u, givenAt: had?.givenAt ?? at, sale: sale.id, ...(had ? { was: had.until } : {}), updatedAt: now } satisfies CourseGrant);
      }
    });
  }
  // Written down first, so it can't be lost in between. Whichever computer takes the name sends the email.
  if (await mark(s, x, 'taken', fetchImpl)) await confirmBuyer(x.id, fetchImpl).catch(() => {});
  if (o.refund && !x.askedBack) {
    await db.courseSales.update(x.id, { askedBack: new Date(o.refund).toISOString(), updatedAt: stamp() });
    if (await mark(s, x, 'seen', fetchImpl)) await sayAskedBack(x.id).catch(() => {});
  }
  return true;
}
/** Everything sold since the last time, and anybody who wants their money back. */
export async function collectSales(s: MembersSettings, fetchImpl: typeof fetch = fetch): Promise<void> {
  let items: any[];
  try { ({ items } = await ask(s, 'GET', 'sales', undefined, fetchImpl)); } catch (e) { if (e instanceof MembersError && e.gone) return; throw e; } // one from before it could sell anything
  for (const i of Array.isArray(items) ? items : []) {
    if (!PORTAL_ID.test(String(i?.id))) continue;
    if (i.kind === 'loose') {
      let p: any = null;
      try { p = JSON.parse(String(i.body)); } catch { /* not ours */ }
      const paid = readCoursePaid(p);
      if (paid && !(await db.courseSales.get(paid.id))) await db.courseSales.put({ id: paid.id, courseId: String(p.course), title: (await db.customerCourses.get(String(p.course)))?.title ?? 'A course', amount: paid.amount, currency: paid.currency, vatCode: 'outside_scope', days: null, agreed: '', at: new Date(paid.at).toISOString(), ...(paid.pi ? { pi: paid.pi } : {}), ...(paid.test ? { test: true as const } : {}), ...(paid.country ? { country: paid.country } : {}), why: 'loose', updatedAt: stamp() });
    } else if (PORTAL_ID.test(String(i.body))) {
      const told = await ask(s, 'GET', `members/${i.body}`, undefined, fetchImpl);
      let all = true;
      for (const o of Array.isArray(told?.orders) ? told.orders : []) all = (await takeOrder(s, i.body, o, told, fetchImpl)) && all;
      if (!all) continue;
    }
    await ask(s, 'DELETE', `sales/${i.id}`, undefined, fetchImpl);
  }
}
/** Asks Stripe itself, in case it couldn't tell the members' area. How many it hadn't heard of. */
export async function checkSales(fetchImpl: typeof fetch = fetch, call: Ask = askCourses): Promise<number> {
  const s = settings();
  await collectSales(s, fetchImpl);
  let n = 0, trouble: unknown;
  // One page Stripe can't answer for doesn't hide what the others took. It's said at the end.
  const attempt = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { trouble ??= e; } };
  for (const c of await db.customerCourses.toArray()) {
    for (const link of [...(c.pay ? [c.pay.id] : []), ...(c.closing ?? []).map((x) => x.id)]) await attempt(async () => {
      let after: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = orThrow(await call({ check: link, ...(after ? { after } : {}) })) as { payments: { ref: string }[]; after?: string };
        for (const p of r.payments) {
          const paid = readCoursePaid(p);
          if (!paid || (await db.courseSales.get(paid.id))) continue;
          await ask(s, 'PUT', 'paid', { ref: p.ref, course: c.id, paid }, fetchImpl); n++;
        }
        if (!(after = r.after)) break;
      }
    });
    await attempt(() => closePay(c.id, call));
  }
  if (n) await collectSales(s, fetchImpl);
  if (trouble) throw trouble;
  return n;
}

// ------------------------------------------------------------- telling them

const sum = (x: Pick<SoldCourse, 'amount' | 'currency'>) => { const m = sayer(placeHere()).money(x.amount / 100, x.currency.toUpperCase()); return m.startsWith('$') ? `${m} ${x.currency.toUpperCase()}` : m; };
export const sumOf = sum;
const theirs = async (x: SoldCourse) => {
  const c = x.contactId === undefined ? undefined : await db.contacts.get(x.contactId), email = String(c?.email || '').trim();
  if (!c || c.isDeleted || !isEmail(email)) throw new Error('There’s no email address for them. Open the payment in Stripe to find it.');
  return { email, first: (c.name || '').trim().split(/\s+/)[0] || 'there' };
};
/**
 * The confirmation the law asks for: what they bought, what they agreed to, and
 * how to change their mind. It carries a link for their other devices.
 */
export async function confirmationFor(id: string, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<{ to: string; subject: string; text: string; undo: () => Promise<void> }> {
  const x = await db.courseSales.get(id), s = settings();
  if (!x?.memberId || x.why || x.refunded) throw new Error('There’s nothing to confirm for that one.');
  const { email, first } = await theirs(x), { company } = await loadInvoiceSettings(), { seller, vat } = await sellerNow(), say = sayer(placeHere()), day = (ms: number) => say.date(say.day(ms));
  const sale = { price: x.amount, currency: x.currency, vat: !!vat && !['outside_scope', 'exempt'].includes(x.vatCode), seller: seller!, days: x.days } as CourseSale;
  const link = await addLink(s, x.contactId!, x.memberId, email, undefined, fetchImpl);
  return {
    to: email, undo: link.undo, subject: `Your order from ${company.name}: ${x.title}`,
    text: `Hello ${first},\n\nThank you for buying “${x.title}”. Please keep this email: it’s your confirmation.\n\nWhat you bought: “${x.title}”, a course to read online. You can open it ${lengthWords(x.days)}.\nWhat you paid: ${priceWords({ place: placeHere() }, sale)}, on ${day(Date.parse(x.at))}. There’s nothing more to pay.\n\nWhen you ordered, you agreed to this:\n“${x.agreed || agreement(company.name)}”\n\nIf you change your mind, you can have all your money back, whatever you’ve read. Ask by the end of ${day(now + 14 * 86_400_000)}, on your courses page (${s.url}/) or by replying to this email. You don’t have to say why.\n\nYou’re already signed in on the browser you ordered in. This link signs in one more device:\n\n${link.address}\n\nIt works once, within 7 days. Please don’t forward it.\n\n${sellerLine({ business: company.name, sale })}\n\nThank you,\n${company.name}`,
  };
}
/** Their 14 days start now. */
export async function markConfirmed(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const x = await db.courseSales.get(id);
  if (!x?.memberId || x.sent) return;
  await mark(settings(), x, 'sent', fetchImpl);
  await db.courseSales.update(id, { sent: stamp(), updatedAt: stamp() });
}
/** By itself, as soon as a sale's collected, if this computer can send email. If not, it waits to be sent by hand. */
async function confirmBuyer(id: string, fetchImpl: typeof fetch): Promise<void> {
  if (!(await mailStatus()).canSend) return;
  const m = await confirmationFor(id, fetchImpl);
  try { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); } catch (e) { await m.undo().catch(() => {}); throw e; }
  await markConfirmed(id, fetchImpl);
}
/** The law asks for this too: to say, without delay, that it's been seen. */
async function sayAskedBack(id: string): Promise<void> {
  const x = await db.courseSales.get(id);
  if (!x || !(await mailStatus()).canSend) return;
  const { email, first } = await theirs(x), { company } = await loadInvoiceSettings();
  await sendMail({ to: [email], subject: `You’ve asked for your money back: ${x.title}`, text: `Hello ${first},\n\nWe’ve got your request to cancel “${x.title}”. We’ll refund ${sum(x)} to the card you paid with, within 14 days. The course closes when we do.\n\nThank you,\n${company.name}` });
}

// ------------------------------------------------------------- refunds and the books

/** Somebody wants it back, or should have it back. */
export const owed = (x: SoldCourse) => !x.refunded && (!!x.why || !!x.askedBack);
/** Done in Stripe by somebody. It closes the course, or puts back how long they had before. */
export async function courseRefunded(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const x = await db.courseSales.get(id);
  if (!x || x.refunded) return;
  for (const g of await db.courseGrants.filter((g) => g.sale === id).toArray()) {
    if (g.was === undefined) await endCourse(g.id, fetchImpl);
    else { await setUntil(g.id, g.was, fetchImpl); await db.courseGrants.update(g.id, { sale: undefined, was: undefined, updatedAt: stamp() }); }
  }
  if (x.memberId) await mark(settings(), x, 'refunded', fetchImpl);
  await db.courseSales.update(id, { refunded: stamp(), updatedAt: stamp() });
}
/** That payment, in the business's own Stripe. */
export const courseInStripe = (x: SoldCourse) => (x.pi ? `https://dashboard.stripe.com/${x.test ? 'test/' : ''}payments/${x.pi}` : `https://dashboard.stripe.com/${x.test ? 'test/' : ''}payments`);
/** A card from somewhere else may mean tax is due there. */
export const abroad = (x: SoldCourse) => !!x.country && x.country !== country();

const ref = (session: string) => `COURSE-${session.slice(-10)}`;
export interface CourseMoney { /** Paid, and not in the books. */ sales: SoldCourse[]; /** Refunded, and the books don't know. */ backs: SoldCourse[] }
/** Test payments never count, and nor does money that goes straight back. */
export async function courseMoney(all: SoldCourse[]): Promise<CourseMoney> {
  const real = all.filter((x) => !x.test && !x.why), entries = real.length ? liveEntries(await db.journalEntries.where('reference').anyOf(real.map((x) => ref(x.id))).toArray()) : [], has = new Set(entries.map((e) => e.source)), inBooks = (x: SoldCourse) => !!x.booked || has.has(SOURCE.course(x.id));
  return { sales: real.filter((x) => !inBooks(x) && !x.refunded), backs: real.filter((x) => inBooks(x) && x.refunded && x.booked !== 2 && !has.has(SOURCE.courseRefund(x.id))) };
}
/** One sale each, on the day it was paid, into the account that waits for Stripe's payouts. No names go in the books. */
export async function bookCourses(): Promise<{ sales: number; backs: number }> {
  needBooks('Course sales go in the books');
  const { vat } = await sellerNow();
  return db.transaction('rw', db.courseSales, db.journalEntries, async () => {
    const m = await courseMoney(await db.courseSales.toArray());
    for (const [list, back] of [[m.sales, false], [m.backs, true]] as const) for (const x of list) {
      const code: VatCode = vat ? x.vatCode : ukTax() ? 'outside_scope' : 'exempt';
      await db.journalEntries.bulkAdd(cardSale(x, `Course: ${x.title}`, code, back ? x.refunded : undefined, { reference: ref(x.id), source: back ? SOURCE.courseRefund(x.id) : SOURCE.course(x.id), posting: `course-${back ? 'refund-' : ''}${x.id}` }));
      await db.courseSales.update(x.id, { booked: back ? 2 : 1, updatedAt: stamp() });
    }
    return { sales: m.sales.length, backs: m.backs.length };
  });
}
/** Whether this computer can collect sales at all. */
export const sellsHere = () => !!loadMembers();
