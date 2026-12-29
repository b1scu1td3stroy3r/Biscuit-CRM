// packages/storage/src/subscriptions.ts
//
// Services sold to people that carry on until they stop them, under the Digital
// Markets, Competition and Consumers Act 2024, Part 4 Chapter 2 and Schedule 23,
// and the Consumer Subscription Contracts (Cancellation and Information)
// Regulations 2026. For contracts made from 1 January 2027.
//
// Only the simplest kind: a service, at one price, with no minimum term, no
// notice and no trial. Goods, digital content and trials have rules of their
// own that aren't here.
//
// What a customer reads and when they're told things. No database, because the
// relay shows the page. Section and paragraph numbers are beside what they're for.

import { hmacHex, timingSafeEqualStr } from './edgeWorkerRelay';
import { daysBetween, howOften, occurrence, plusDays, Repeats, Unit } from './repeatDates';
import { esc, FORM_ID, line, long, shell } from './webForms';

/** Everything the page says. Never the customer's name: the relay doesn't need it. */
export interface PublicSub {
  what: string; about: string;
  /** Each time, including VAT. */
  price: number; every: number; unit: Unit;
  /** Their legal name, and where to write to them. */
  business: string; address: string; email: string; phone: string;
  /** The name customers know, and where legal documents go, if either is different (Sch 23 paras 15, 16). */
  trading?: string; legal?: string;
  complaints: string;
  /** Guarantees, codes of conduct, dispute schemes: anything else that applies. */
  more: string;
  colour: string;
}
/** What has happened, as the relay keeps it. */
export interface SubState { id: string; joined?: { at: string; early: boolean }; ended?: { at: string; /** The business told the relay: they'd said so, or it ended it itself. */ how?: 'told' | 'us' }; /** Which emails have gone. Null until Biscuit CRM says. */ told?: Told | null }

/**
 * The day each email that starts their 14 days really went. If one is late, or
 * never goes, they have longer (regs 5 and 6). `cooling` is by the renewal's date.
 */
export interface Told { welcome?: string; cooling?: Record<string, string> }
export function cleanTold(raw: any): Told {
  const day = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
  const cooling = Object.fromEntries(Object.entries(raw?.cooling && typeof raw.cooling === 'object' ? raw.cooling : {}).filter(([k, v]) => day(k) && day(v)).slice(0, 100)) as Record<string, string>;
  return { ...(day(raw?.welcome) ? { welcome: raw.welcome } : {}), ...(Object.keys(cooling).length ? { cooling } : {}) };
}

export const COOLING_DAYS = 14;
const gbp = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** The date in the UK, whichever clock this runs on. */
export const ukDay = (at: string | number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));

export function cleanSub(raw: unknown): { sub: PublicSub; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sub: PublicSub = {
    what: line(r.what, 200), about: long(r.about, 1500), price: Math.round(Number(r.price) * 100) / 100, every: Number(r.every), unit: r.unit as Unit,
    business: line(r.business, 120), address: long(r.address, 400), email: line(r.email, 254), phone: line(r.phone, 40), complaints: long(r.complaints, 800), more: long(r.more, 1500),
    ...(line(r.trading, 120) && line(r.trading, 120) !== line(r.business, 120) ? { trading: line(r.trading, 120) } : {}), ...(long(r.legal, 400) && long(r.legal, 400) !== long(r.address, 400) ? { legal: long(r.legal, 400) } : {}),
    colour: /^#[0-9a-f]{6}$/i.test(String(r.colour)) ? String(r.colour) : '#1f2937',
  };
  const problems: string[] = [];
  if (!sub.what) problems.push('Say what the subscription is.');
  if (!sub.about) problems.push('Describe what they get.');
  if (!(sub.price > 0 && sub.price < 1_000_000)) problems.push('Give it a price.');
  if (!['week', 'month', 'year'].includes(sub.unit) || !Number.isInteger(sub.every) || sub.every < 1 || sub.every > 52) problems.push('Say how often they pay.');
  if (!sub.business || !sub.address || !sub.phone || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(sub.email)) problems.push('Your business name, address, email and phone number all have to be shown. Add them in invoice settings.');
  if (!sub.complaints) problems.push('Say how you deal with complaints.');
  return { sub, problems };
}

/** A payment covers a year or more, which brings an extra reminder and a new cooling-off period (s.259(6), s.265). 52 weeks counts, to be safe. */
export const isLong = (s: Pick<Repeats, 'every' | 'unit'>) => s.unit === 'year' || (s.unit === 'month' ? s.every >= 12 : s.every >= 52);
/** How many days before a payment each reminder goes. The first is as early as it can be. They're promised in the key information (Sch 23 para 10). */
export const reminderWindow = (s: Pick<Repeats, 'every' | 'unit'>): [number, number] => (s.unit === 'week' && s.every < 4 ? [6, 2] : [21, 7]);
export const EARLY_WINDOW: [number, number] = [45, 30];
/** The name customers know them by. */
const called = (s: PublicSub) => s.trading || s.business;
const onOneLine = (a: string) => a.replace(/\n/g, ', ');
const perMonth = (s: PublicSub) => Math.round((s.price * (s.unit === 'week' ? 52 / 12 : s.unit === 'month' ? 1 : 1 / 12)) / s.every * 100) / 100;

/** The key information (s.256(1)(a), Sch 23 Part 1), in the order it's shown. */
export function keyFacts(s: PublicSub): [string, string][] {
  const [from, to] = reminderWindow(s), often = howOften(s);
  return [
    ['It carries on', 'It carries on, and you keep paying, until you end it. There’s no minimum time.'], // para 2
    ['What you pay', `${gbp(s.price)} ${often}, including any VAT. The first payment is due the day you subscribe.${s.unit === 'month' && s.every === 1 ? '' : ` That’s about ${gbp(perMonth(s))} a month.`}`], // paras 4, 5
    ['The least you’ll pay', `${gbp(s.price)} in total, for the first ${s.every === 1 ? s.unit : `${s.every} ${s.unit}s`}.`], // para 6
    ['Changes', 'The price and how often you pay can’t change unless you agree to it.'], // para 7
    ['Ending it', `End it at any time with the button on your subscription page, which we’ll email you a link to. Or email ${s.email}, call ${s.phone}, or write to ${onOneLine(s.address)}.`], // para 8
    ['Notice', 'You don’t have to give any. If you end it before a payment is due, you won’t owe that payment.'], // para 9
    ['Reminders', isLong(s) ? `We’ll email you twice before each payment after the first: ${EARLY_WINDOW[0]} to ${EARLY_WINDOW[1]} days before, and ${from} to ${to} days before.` : `We’ll email you a reminder about every six months, ${from} to ${to} days before a payment.`], // para 10
    ['Changing your mind', `You can cancel for any reason in the first ${COOLING_DAYS} days and get your money back. If you asked us to start in that time, you pay for the part you’ve had.${isLong(s) ? ` You get another ${COOLING_DAYS} days each time it renews.` : ''} The full details are under “Everything else”.`], // para 11
  ];
}
/** The rest of the full information (s.256(1)(b), Sch 23 Part 2). */
export function fullFacts(s: PublicSub): [string, string][] {
  return [
    ['What you get', s.about], // para 14
    ['Who we are', `${s.business}${s.trading ? `, trading as ${s.trading}` : ''}\n${s.address}\nEmail: ${s.email}\nPhone: ${s.phone}${s.legal ? `\nAddress for legal documents: ${onOneLine(s.legal)}` : ''}`], // paras 15, 16
    ['Other costs', 'None.'], // para 18
    ['How you pay', 'We’ll send an invoice for each payment. Pay by card or bank transfer. If you agree to it when you pay by card, we can charge that card for the next ones.'], // para 19, s.257(3)
    ['When it starts', `The day you subscribe, if you ask us to start straight away. If not, once your ${COOLING_DAYS} days to change your mind are over.`],
    ['Cancelling in the first 14 days', `This starts when you subscribe and ends at the end of the 14th day after that day. Tell us in any clear way: the button on your subscription page, an email, a call or a letter. You don’t have to say why, and it counts from when you send it. We’ll refund you within 14 days, the way you paid. If you asked us to start in that time, we’ll keep only a fair share for the days you’ve had. If you didn’t, you get everything back.`], // para 21
    ...(isLong(s) ? [['Cancelling after it renews', 'Each time it renews you get another 14 days, starting the day after, to cancel in the same way. We’ll email you that day to say so. We’ll refund you within 14 days, less a fair share for the days you’ve had.'] as [string, string]] : []), // para 22
    ['If something goes wrong', s.complaints], // para 20
    ['Your rights', 'The Consumer Rights Act 2015 says services must be done with reasonable care and skill, and in a reasonable time. If they’re not, you can ask for them to be put right or for some of your money back.'], // para 23
    ...(s.more ? [['Also', s.more] as [string, string]] : []), // paras 24 to 28
  ];
}

// ---------------------------------------------------------------- dates

type Timing = Pick<PublicSub, 'every' | 'unit'>;
const repeats = (s: Timing, joined: string): Repeats => ({ start: joined, every: s.every, unit: s.unit });
/** The payment period `day` is in: its first day, and the day the next payment is due. */
export function periodOn(s: Timing, joined: string, day: string): { n: number; from: string; next: string } {
  const r = repeats(s, joined);
  let n = 0;
  while (occurrence(r, n + 1) <= day) n++;
  return { n, from: occurrence(r, n), next: occurrence(r, n + 1) };
}

/** What ending it on a day means. */
export interface Ending { /** They're changing their mind in time (s.264), so it stops at once. Otherwise it runs to the end of what they've paid for. */ cooling: 'first' | 'renewal' | null; lastDay: string }
/**
 * The last day they can change their mind, for 14 days that start after `start`.
 * `sent` is when the email about it went: late, and it's 14 days from then. If
 * it never went, or took over a year, it's a year after it would have ended.
 */
export function coolingEnds(start: string, sent?: string): string {
  const usual = plusDays(start, COOLING_DAYS), year = (d: string) => occurrence({ start: d, every: 12, unit: 'month' }, 1);
  if (sent && sent <= start) return usual;
  return sent && sent <= year(start) ? plusDays(sent, COOLING_DAYS) : year(usual);
}
/** Leave `told` out to go by the usual dates, as if every email went on time. */
export function endingOn(s: Timing, joined: string, day: string, told?: Told): Ending {
  const p = periodOn(s, joined, day);
  const cooling = day <= coolingEnds(joined, told ? told.welcome : joined) ? 'first' : p.n > 0 && isLong(s) && day <= coolingEnds(p.from, told ? told.cooling?.[p.from] : p.from) ? 'renewal' : null;
  return { cooling, lastDay: cooling ? day : plusDays(p.next, -1) };
}

/** The payments that need a reminder, up to a day (s.258). */
export function remindedPayments(s: Timing, joined: string, until: string): string[] {
  const r = repeats(s, joined), out: string[] = [];
  let from = plusDays(joined, 1), n = 1;
  for (;;) {
    // Six months beginning with `from`.
    const to = plusDays(occurrence({ start: from, every: 6, unit: 'month' }, 1), -1);
    // The last one in it, or if there are none, the first one after.
    while (occurrence(r, n + 1) <= to) n++;
    const pay = occurrence(r, n);
    if (pay > until) return out;
    out.push(pay);
    from = plusDays(pay, 1);
    n++;
  }
}

/**
 * What to give back, at least, for changing their mind (regs 19 and 21). `told`:
 * they'd been given the information that lets anything be kept. `paid` is all
 * they've paid since they subscribed if it's their first 14 days, which can run
 * into later payments if they were told late. Otherwise it's this period's.
 */
export function refundFor(s: PublicSub, joined: string, day: string, o: { paid: number; early: boolean; told: boolean; cooling?: 'first' | 'renewal' | null }): { back: number; keep: number; by: string } {
  const p = periodOn(s, joined, day), cooling = o.cooling ?? endingOn(s, joined, day).cooling;
  const chargeable = o.told && (cooling === 'renewal' || o.early);
  // Rounded down, so any penny goes to them.
  const keep = chargeable ? Math.floor((s.price * 100 * (daysBetween(p.from, day) + 1)) / daysBetween(p.from, p.next)) / 100 + (cooling === 'first' ? s.price * p.n : 0) : 0;
  return { back: Math.max(0, Math.round((o.paid - keep) * 100) / 100), keep, by: plusDays(day, 14) };
}

// ---------------------------------------------------------------- their link

const seal = (key: string, id: string) => hmacHex(key, `subscription|${id}`);
/** The end of their own link. It works for as long as they have it. */
export const subRef = (key: string, id: string) => seal(key, id);
export const refOpens = async (key: string, id: string, ref: string) => FORM_ID.test(id) && /^[0-9a-f]{64}$/.test(ref) && timingSafeEqualStr(ref, await seal(key, id));

// ---------------------------------------------------------------- the page

const facts = (list: [string, string][]) => `<dl>${list.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v).replace(/\n/g, '<br>')}</dd>`).join('')}</dl>`;
const CSS = '<style>dt{font-weight:700;margin-top:.75rem}dd{margin:0}.k{border:2px solid #111827;border-radius:.5rem;padding:.25rem 1rem 1rem;margin:1rem 0}h2{font-size:1.2rem;margin:1rem 0 0}</style>';

/** Before they subscribe: the key information, apart from the rest, then the button that says they'll pay (s.256(3), s.257(2)). */
export function renderJoin(s: PublicSub, error = ''): string {
  const body = `${CSS}<h1>${esc(s.what)}</h1><p>From ${esc(called(s))}</p><div class="card">${error ? `<p class="n" role="alert">${esc(error)}</p>` : ''}<section class="k" aria-labelledby="k"><h2 id="k">Before you subscribe</h2>${facts(keyFacts(s))}</section><h2>Everything else</h2>${facts(fullFacts(s))}<form method="post"><input type="hidden" name="do" value="join"><label class="t"><input type="checkbox" name="early" value="yes"><span>Please start straight away, in my first ${COOLING_DAYS} days. I can still change my mind in that time. If I do, I’ll pay only for what I’ve had up to the day I tell you.</span></label><button type="submit">Subscribe and pay ${gbp(s.price)} ${esc(howOften(s))}</button></form></div>`;
  return shell(`${s.what} | ${called(s)}`, s.colour, false, body);
}
/** After: what they have, and one button to end it (s.260). */
export function renderManage(s: PublicSub, joined: string, today: string, told?: Told): string {
  const e = endingOn(s, joined, today, told), usual = endingOn(s, joined, today).cooling, next = periodOn(s, joined, today).next;
  const means = e.cooling ? `${usual ? 'You’re still in your 14 days to change your mind.' : 'You still have time to change your mind.'} It ends today, and we’ll refund you within 14 days, less a fair share for any days you ${e.cooling === 'first' ? 'asked us to start early' : 'have had since it renewed'}.` : `It carries on until ${longDay(e.lastDay)}, which you’ve been billed for. You won’t owe the payment due on ${longDay(next)}, or any after it.`;
  const body = `${CSS}<h1>Your subscription</h1><div class="card"><p><b>${esc(s.what)}</b>, from ${esc(called(s))}</p>${facts([['You pay', `${gbp(s.price)} ${howOften(s)}`], ['Subscribed on', longDay(joined)], ['Next payment', longDay(next)]])}<section class="k" aria-labelledby="e"><h2 id="e">End your subscription</h2><p>${esc(means)}</p><form method="post"><input type="hidden" name="do" value="end"><button type="submit">End my subscription</button></form></section><h2>What you agreed to</h2>${facts([...keyFacts(s), ...fullFacts(s)])}</div>`;
  return shell(`Your subscription | ${called(s)}`, s.colour, false, body);
}
export function renderEnded(s: PublicSub, joined: string, endedOn: string, us = false, told?: Told): string {
  // If the business ends it, they still get what they've paid for.
  const e: Ending = us ? { cooling: null, lastDay: plusDays(periodOn(s, joined, endedOn).next, -1) } : endingOn(s, joined, endedOn, told);
  return shell(`Subscription ended | ${called(s)}`, s.colour, false, `${CSS}<div class="card" role="status"><h1>${us ? 'Your subscription has been ended' : 'You’ve ended your subscription'}</h1><p><b>${esc(s.what)}</b>, from ${esc(called(s))}</p><p>${e.cooling ? `It ended on ${longDay(e.lastDay)}. Any refund will be with you by ${longDay(plusDays(endedOn, 14))}.` : `Its last day is ${longDay(e.lastDay)}. You won’t be charged again.`}</p><p>${us ? 'We’ll email you to confirm. If you have a question,' : 'We’ll email you to confirm. If you didn’t mean to do this,'} email ${esc(s.email)} or call ${esc(s.phone)}.</p></div>`);
}

// ---------------------------------------------------------------- the emails

export type NoticeKind = 'offer' | 'welcome' | 'early' | 'reminder' | 'cooling' | 'ended';
export interface Email { subject: string; text: string }
const block = (list: [string, string][]) => list.map(([k, v]) => `${k.toUpperCase()}\n${v}`).join('\n\n');
const sign = (s: PublicSub) => `${called(s)}\n${s.email}\n${s.phone}`;

export const offerEmail = (s: PublicSub, name: string, link: string): Email => ({
  subject: `Your subscription from ${called(s)}`,
  text: `Hello ${name},\n\nHere’s ${s.what} from ${called(s)}, for ${gbp(s.price)} ${howOften(s)}. Read what you’d be agreeing to, and subscribe if you’re happy with it:\n\n${link}\n\nNothing starts and you owe nothing until you do.\n\n${sign(s)}`,
});
/** The contract on something they can keep (s.257(9)). Sent after the day they subscribed, their 14 days run from then, and it has to say so (reg 5). */
export const welcomeEmail = (s: PublicSub, name: string, link: string, joined: string, early: boolean, sent = joined): Email => ({
  subject: `You’ve subscribed: ${s.what}`,
  text: `Hello ${name},\n\nYou subscribed to ${s.what} on ${longDay(joined)}. Please keep this email: it’s what you agreed to.\n\nYou can end it at any time here:\n${link}\n\n${sent > joined ? `We should have sent you this on ${longDay(joined)}. Because it’s late, you have longer to change your mind: 14 days from today, until the end of ${longDay(coolingEnds(joined, sent))}. Where it says 14 days below, go by that date.` : `You can change your mind until the end of ${longDay(coolingEnds(joined, joined))}.`}\n${early ? 'You asked us to start straight away. If you cancel by then, you pay only for what you’ve had up to the day you tell us.' : `You didn’t ask us to start straight away, so we’ll start after that, on ${longDay(plusDays(coolingEnds(joined, sent), 1))}.`}\n\nBEFORE YOU SUBSCRIBED, WE TOLD YOU\n\n${block(keyFacts(s))}\n\nEVERYTHING ELSE\n\n${block(fullFacts(s))}\n\n${sign(s)}`,
});
/** Sch 23 Part 3, and reg 34: plainly a reminder, and nothing else in it. */
export function reminderEmail(s: PublicSub, name: string, link: string, joined: string, pay: string): Email {
  const next = periodOn(s, joined, pay).next, before = periodOn(s, joined, plusDays(pay, -1)).n > 0;
  return {
    subject: `Reminder: ${gbp(s.price)} for ${s.what} is due on ${longDay(pay)}`,
    text: `Hello ${name},\n\nThis is a reminder that your subscription to ${s.what} renews on ${longDay(pay)}. You’ll owe ${gbp(s.price)} that day unless you end it first.\n\nTo end it, by the end of ${longDay(plusDays(pay, -1))}:\n${link}\nOr email ${s.email}, call ${s.phone}, or write to ${s.address.replace(/\n/g, ', ')}.\n\n${before ? `Your last payment was ${gbp(s.price)}, so this one is the same.` : `Your first payment was ${gbp(s.price)}, so this one is the same.`}\nIf you don’t end it before then, the least you’ll owe is ${gbp(s.price)}.\nAfter that it’s ${gbp(s.price)} ${howOften(s)}, the same as now, until you end it. The next payment is due on ${longDay(next)}.\n\n${sign(s)}`,
  };
}
/** Sent the day a year-long one renews (s.266, reg 36). */
export function coolingEmail(s: PublicSub, name: string, link: string, renewed: string, sent = renewed): Email {
  const late = sent > renewed, to = coolingEnds(renewed, sent);
  return {
    subject: `You have until ${longDay(to)} to cancel ${s.what} and get a refund`,
    text: `Hello ${name},\n\nYour subscription to ${s.what} renewed on ${longDay(renewed)} and is carrying on. You have a right to cancel it for the next 14 days, for any reason.\n\n${late ? `We should have told you this on ${longDay(renewed)}. Because it’s late, you have longer: 14 days from today, until the end of ${longDay(to)}.` : `This starts on ${longDay(plusDays(renewed, 1))} and ends at the end of ${longDay(to)}. You can also cancel today.`}\n\nTo cancel:\n${link}\nOr email ${s.email}, call ${s.phone}, or write to ${s.address.replace(/\n/g, ', ')}. Any clear message will do, and it counts from when you send it.\n\nIf you cancel, it stops straight away. We’ll refund you within 14 days, the way you paid, less a fair share of the ${gbp(s.price)} for the days you’ve had since it renewed.\n\nIf you do nothing, it carries on.\n\n${sign(s)}`,
  };
}
/** Says it's over, and when, before anything else (s.261, reg 35). */
export const endedEmail = (s: PublicSub, name: string, e: Ending, refund: string, us = false): Email => ({
  subject: `Your subscription to ${s.what} ${e.cooling ? 'has ended' : `ends on ${longDay(e.lastDay)}`}`,
  text: `Hello ${name},\n\n${e.cooling ? `You cancelled your subscription to ${s.what}. It ended on ${longDay(e.lastDay)}.` : `${us ? 'We’ve' : 'You'} ended your subscription to ${s.what}. Its last day is ${longDay(e.lastDay)}.`}\n\nThis email confirms it. You won’t be charged for anything after that day.${refund ? `\n\n${refund}` : ''}${us ? `\n\nIf you have a question, email ${s.email} or call ${s.phone}.` : ''}\n\n${sign(s)}`,
});
