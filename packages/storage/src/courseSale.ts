// packages/storage/src/courseSale.ts
//
// Selling a course (docs/customer-courses.md): what's published with it, what
// buyers are told, and the pages where they buy. Used by the members' area and
// by Biscuit, so there's no database here.
//
// The members' area has no Stripe key. Biscuit makes Stripe's payment page
// beforehand, and the order's number goes along in its address, so Stripe can
// say who has paid.

import { cardCurrency, ticketRange, type CardCurrency } from './cardCurrencies';
import { countryInfo } from './country';
import { sayer, type Place } from './portalHtml';
import { toB64Url } from './portalKeys';
import { esc, line, long } from './webForms';

/**
 * Whether real money can be taken. Off until somebody qualified has checked the
 * words in `agreement`, `refundWords` and the confirmation (memberClient.ts), and
 * an accountant the tax. While it's off, only Stripe's test mode works: Biscuit won't
 * make a live payment page, and the members' area won't publish one. Changing
 * it means deploying both. See docs/customer-courses.md, "Before real money".
 */
export const LIVE_SALES = false;

const DAY = 86_400_000;
export const MAX_DAYS = 3650;
export interface CourseSale {
  /** In pence or cents, with any tax in it. */
  price: number;
  currency: CardCurrency;
  /** How long they have it. Null for good. */
  days: number | null;
  vat: boolean;
  seller: { address: string; email: string; phone: string };
  privacyUrl: string;
  /** Stripe's page. */
  pay: string;
}

/** Whether an address is a Stripe payment page that can be used, and which mode it's in. */
export function payPage(url: unknown, live = LIVE_SALES): 'test' | 'live' | null {
  const u = String(url ?? '');
  if (/^https:\/\/buy\.stripe\.com\/test_[A-Za-z0-9]{6,100}$/.test(u)) return 'test';
  // A business can have its own address for these.
  return live && /^https:\/\/[a-z0-9.-]+\/[\w/-]{6,200}$/i.test(u) ? 'live' : null;
}
export function cleanSale(raw: any, live = LIVE_SALES): { sale: CourseSale; problems: string[] } {
  const coin = cardCurrency(raw?.currency), [least, most] = ticketRange(coin ?? 'gbp'), price = Number.isInteger(raw?.price) ? raw.price : 0, days = raw?.days === null ? null : Number(raw?.days), url = line(raw?.privacyUrl, 500), problems: string[] = [];
  const sale: CourseSale = { price, currency: coin ?? 'gbp', days, vat: raw?.vat === true, seller: { address: long(raw?.seller?.address, 400), email: line(raw?.seller?.email, 200), phone: line(raw?.seller?.phone, 60) }, privacyUrl: /^https:\/\/[^\s"'<>]+$/.test(url) ? url : '', pay: payPage(raw?.pay, live) ? String(raw.pay) : '' };
  const say = (n: number) => (n / 100).toLocaleString('en-GB', { style: 'currency', currency: sale.currency.toUpperCase() });
  if (!coin) problems.push('Courses can’t be sold in that currency yet.');
  else if (price < least || price > most) problems.push(`A course can cost from ${say(least)} to ${say(most)}.`);
  if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= MAX_DAYS)) problems.push('Say how many days they have it for, or choose for good.');
  // Somebody buying has to be told who from, and how to reach them, before they pay.
  if (!sale.seller.address || !sale.seller.email) problems.push('People buying have to see your address and email. Add them in Finance → Invoices → Settings.');
  if (url && !sale.privacyUrl) problems.push('The privacy notice’s address must start with https://.');
  return { sale, problems };
}

// ------------------------------------------------------------- the words
//
// Checked against the Consumer Contracts Regulations 2013 (regulations 30 and 37)
// on 30 December 2026, by Claude and not by a lawyer. The law lets a buyer change
// their mind for 14 days, unless they agree to start and accept that they lose
// that. Here they're given the 14 days whatever they've read, which is more.

type Selling = { business: string; title: string; place: Place; sale: CourseSale };
export const priceWords = (c: Pick<Selling, 'place'>, sale: Pick<CourseSale, 'price' | 'currency' | 'vat'>) => {
  const s = sayer(c.place), m = s.money(sale.price / 100, sale.currency.toUpperCase());
  return `${m.startsWith('$') ? `${m} ${sale.currency.toUpperCase()}` : m}${sale.vat ? `, including ${s.tax}` : ''}`;
};
export const lengthWords = (days: number | null) => (days === null ? 'for good' : days === 365 ? 'for a year' : `for ${days} ${days === 1 ? 'day' : 'days'}`);
export const refundWords = (business: string) => `If you change your mind, you can have all your money back, whatever you’ve read. Ask within 14 days of getting your confirmation email, on your courses page or by writing to ${business}.`;
export const agreement = (business: string) => `I want to start straight away, before the 14 days I have by law to change my mind are up. I understand that I lose that right once I start. ${business} still promises all my money back if I ask within 14 days of my confirmation email.`;
export const sellerLine = (c: Pick<Selling, 'business' | 'sale'>) => `Sold by ${c.business}, ${c.sale.seller.address.split('\n').map((x) => x.trim().replace(/,$/, '')).filter(Boolean).join(', ')}. ${[c.sale.seller.email, c.sale.seller.phone].filter(Boolean).join(', ')}`;
const livesIn = (p: Place) => { const n = countryInfo(p.country ?? 'GB').name; return n === 'Somewhere else' ? 'the same country as the business' : /^(United|Republic)/.test(n) ? `the ${n}` : n; };
export const homeTick = (p: Place) => `I’m 18 or over, and I live in ${livesIn(p)}.`;

/** Names exactly what a buyer was shown, so nobody pays for something that's since changed. */
export async function saleRef(c: Selling): Promise<string> {
  const { pay: _, ...shown } = c.sale;
  return toB64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([c.business, c.title, shown, agreement(c.business), refundWords(c.business)])))).subarray(0, 16));
}

// ------------------------------------------------------------- orders

/** What an order holds for the buyer's own pages. */
export interface MyOrder { id: string; course: string; title: string; business: string; price: number; currency: CardCurrency; vat: boolean; days: number | null; place: Place; pay: string; made: number; paid: number | null; sent: number | null; refund: number | null; refunded: boolean; twice: boolean }
/** An unpaid one can be paid for a day. Stripe's own page lasts as long. */
export const ORDER_LIFE = DAY;
/** 14 days after the day of the confirmation, and the rest of that day. Until it's gone, the 14 days haven't started. */
export const canAskBack = (o: Pick<MyOrder, 'paid' | 'sent' | 'refund' | 'refunded'>, now: number) => !!o.paid && !o.refund && !o.refunded && (o.sent === null || now < o.sent + 15 * DAY);

const para = (s: string) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
/** Where anybody can see what's in it, and buy it. */
export function buyHtml(c: Selling & { about: string; lessons: { title: string }[] }, ref: string, problem = '', was: { name?: string; email?: string } = {}): string {
  return `${c.about ? para(c.about) : ''}<h2>What’s in it</h2><ol>${c.lessons.map((l) => `<li>${esc(l.title)}</li>`).join('')}</ol>
<h2>${priceWords(c, c.sale)}</h2><p>You pay once, and can open it ${lengthWords(c.sale.days)}. There’s nothing more to pay.</p><p>${esc(refundWords(c.business))}</p>
${problem ? `<p class="late" role="alert">${esc(problem)}</p>` : ''}<form method="post"><input type="hidden" name="shown" value="${esc(ref)}"><label>Your name<input type="text" name="name" required maxlength="100" autocomplete="name" value="${esc(was.name ?? '')}"></label><label>Your email address<input type="email" name="email" required maxlength="254" autocomplete="email" value="${esc(was.email ?? '')}"></label>
<label class="tick"><input type="checkbox" name="home" value="1" required><span>${esc(homeTick(c.place))}</span></label><label class="tick"><input type="checkbox" name="start" value="1" required><span>${esc(agreement(c.business))}</span></label>
<button>Next: check it and pay</button></form><p>${esc(c.business)} uses your name and email to send your confirmation and a link for your other devices.${c.sale.privacyUrl ? ` <a href="${esc(c.sale.privacyUrl)}">Privacy notice</a>` : ''}</p><p>${esc(sellerLine(c))}</p>`;
}
/** The last page before Stripe's. `ref` says whose order it is. */
export function payHtml(o: MyOrder, ref: string): string {
  const price = priceWords(o, o);
  return `<p>${esc(o.title)}, from ${esc(o.business)}. You can open it ${lengthWords(o.days)}.</p><p><b>${price}</b> in total. There’s nothing more to add.</p><p>${esc(refundWords(o.business))}</p>
<p><a class="go" href="${esc(o.pay)}?client_reference_id=${ref}">Pay ${sayer(o.place).money(o.price / 100, o.currency.toUpperCase())} by card</a></p><p>You’ll pay on Stripe’s page, then come back here. Use this browser, because it’s the one that will be let in.</p>${payPage(o.pay) === 'test' ? '<p>This is a test. No real money will be taken.</p>' : ''}`;
}
/** On their front page. `token` is for asking for the money back. */
export function ordersHtml(orders: (MyOrder & { token: string })[], now: number): string {
  return orders.map((o) => {
    const s = sayer(o.place), sum = s.money(o.price / 100, o.currency.toUpperCase());
    if (!o.paid) return now < o.made + ORDER_LIFE ? `<section><h2>${esc(o.title)}</h2><p>We haven’t heard that you’ve paid yet. If you just have, it can take a minute. <a href="/">Look again</a>.</p><p>If you haven’t, <a href="/pay/${o.id}">pay ${sum}</a>.</p></section>` : '';
    const when = s.date(s.day(o.paid)), head = `<section><h2>Your order: ${esc(o.title)}</h2><p>You paid ${sum} on ${when}.`;
    if (o.refunded) return `${head} ${esc(o.business)} has refunded it.</p></section>`;
    if (o.refund || o.twice) return `${head} ${o.twice ? 'You already had this course, so' : 'You’ve asked for it back, and'} ${esc(o.business)} will refund it to your card.</p></section>`;
    if (!canAskBack(o, now)) return `${head}</p></section>`;
    return `${head} ${o.sent === null ? 'Your confirmation email is on its way. You can have your money back for 14 days after it’s sent.' : `You can have your money back until ${s.date(s.day(o.sent + 14 * DAY))}.`}</p><details><summary>I want my money back</summary><div><p>You don’t have to say why. ${esc(o.business)} will refund ${sum} to your card, and the course closes when they do.</p><form method="post" action="/refund/${o.id}"><input type="hidden" name="token" value="${o.token}"><button>Ask for my ${sum} back</button></form></div></details></section>`;
  }).join('');
}

// ------------------------------------------------------------- what Stripe says

export interface CoursePaid { id: string; pi: string; amount: number; currency: string; at: number; test: boolean; /** Where their card's from, if they said. */ country: string }
export const PAID_SESSION = /^cs_(test|live)_[A-Za-z0-9]{8,200}$/;
/** `<member><order>`: all that Stripe is given. */
export const ORDER_REF = /^([A-Za-z0-9_-]{22})([A-Za-z0-9_-]{22})$/;
export function readCoursePaid(p: any): CoursePaid | null {
  if (!PAID_SESSION.test(String(p?.id)) || !Number.isSafeInteger(p.amount) || p.amount <= 0 || !Number.isSafeInteger(p.at) || p.at <= 0 || !/^[a-z]{3}$/.test(String(p.currency))) return null;
  return { id: p.id, pi: /^pi_[A-Za-z0-9]{8,64}$/.test(String(p.pi)) ? p.pi : '', amount: p.amount, currency: p.currency, at: p.at, test: p.id.startsWith('cs_test_'), country: /^[A-Z]{2}$/.test(String(p.country)) ? p.country : '' };
}
/** One name for a payment, however many times it's heard about. */
export const paidId = async (session: string) => toB64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`course-paid|${session}`))).subarray(0, 16));
