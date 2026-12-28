// packages/storage/src/happenings.ts
//
// Events people can book a place at, free or paid for. What an event is, what a
// booking has to have, and the pages visitors see. Used by the relay (happeningRelay.ts),
// which counts the places, and by Biscuit. No database here.
// ("Events" on the relay already means webhooks, so these are happenings.)

import { dayAt, moment, sayTime } from './booking';
import { CardCurrency, cardCurrency, ticketRange } from './cardCurrencies';
import { cleanClock, Clock, clockHere, country, countryInfo, locale, localeOf, sayZone, zone, zoneOf } from './country';
import { home, ukTax } from './homeCurrency';
import { ownTax } from './taxRates';
import { rateFor, splitGross, usualCode, VatCode } from './vat';
import { FORM_ID, FormField, line, long, PublicForm, renderForm, STANDARD_FIELDS } from './webForms';

export const MAX_PLACES = 1000, MAX_EACH = 10, MAX_WAITING = 200, MAX_HAPPENINGS = 50;
const HOUR = 3_600_000, DAY_MS = 86_400_000;
/** How long a place is kept while somebody pays: straight away, or after being offered one. */
export const HOLD_MS = 30 * 60_000, OFFER_MS = DAY_MS;
export interface Seller { address: string; email: string; phone: string }
/** When somebody who has paid can change their mind. `days` before it starts, or null for not at all; `cooling` for the 14 days the law gives when it isn't a leisure event. */
export interface Refunds { days: number | null; cooling: boolean }

/** What the relay is told. Times are moments, so it only needs the clock to say them. */
export interface PublicHappening extends Clock { title: string; about: string; where: string; start: number; end: number; /** No booking after this. */ closes: number; places: number; /** The most one person can book. */ most: number; waiting: boolean; cancelled: boolean; business: string; colour: string; privacyUrl: string;
  /** Pence for one place, or cents. 0 is free, and then none of the rest matters. */
  price: number; /** As Stripe writes it. Left out for pounds. */ currency?: CardCurrency; vat: boolean; seller: Seller; refunds: Refunds; /** Stripe's page for each number of places. */ pay: Record<string, string> }
export interface Happening {
  id: string; title: string; about: string; where: string;
  /** Dates and times on the business's own clock, as typed. */
  day: string; from: string; endDay: string; to: string;
  closeHours: number; places: number; most: number; waiting: boolean; cancelled: boolean;
  business: string; colour: string; privacyUrl: string;
  /** Pence for one place. Missing on ones made before there were paid tickets. */
  price?: number; vatCode?: VatCode; vat?: boolean; seller?: Seller;
  /** A show, party, tour or the like. The law's 14 days don't apply to those on a set day. */
  leisure?: boolean; refundDays?: number | null;
  /** Stripe's pages for it, what they were made from, and old ones to switch off. */
  links?: Record<string, { id: string; url: string }>; linksFor?: string; turn?: number; closing?: { id: string; after: string }[];
  /** Who came is deleted this long after it's over. */
  keepMonths: number;
  url?: string; publishedAt?: string;
  /** All that's left once the guest list has been deleted. */
  after?: { booked: number; came: number; sold?: number };
  createdAt: string; updatedAt: string;
}
/** `pay` is a place kept while they pay. `over` paid too late, and it was full. */
export type GuestState = 'in' | 'wait' | 'gone' | 'pay' | 'over';
/** Amounts in pence. `id` is Stripe's, once they've paid. */
export interface GuestPay { due: number; until?: number; id?: string; pi?: string; amount?: number; at?: string; test?: boolean; /** They should have it back. */ refund?: boolean; /** Paid some other way. */ other?: boolean }
export interface Guest { id: string; eventId: string; name: string; email: string; phone: string; note: string; n: number; state: GuestState; at: string; /** Added by somebody here, such as from a phone call. */ hand?: boolean; came?: boolean; pay?: GuestPay; /** Somebody here said it's been refunded. */ refunded?: string; /** In the books: the sale, or the sale and its refund. Not every team shares its books, so it's marked here too. */ booked?: 1 | 2; /** Each email they've been sent, so none goes twice. */ mails?: Record<string, string>; updatedAt: string }

const whole = (v: unknown, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : NaN);
const day = /^\d{4}-\d\d-\d\d$/, time = /^([01]\d|2[0-3]):[0-5]\d$/;
export const at = (d: string, t: string) => (day.test(d) && time.test(t) && !Number.isNaN(Date.parse(d)) ? moment(d, Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) : NaN);

export function toPublic(h: Happening): PublicHappening {
  const start = at(h.day, h.from), end = at(h.endDay || h.day, h.to);
  return { ...clockHere(), title: h.title, about: h.about, where: h.where, start, end, closes: start - h.closeHours * HOUR, places: h.places, most: h.most, waiting: h.waiting, cancelled: h.cancelled, business: h.business, colour: h.colour, privacyUrl: h.privacyUrl,
    price: h.price ?? 0, ...((h.price || Number.isNaN(h.price)) && home() !== 'GBP' ? { currency: (cardCurrency(home()) ?? home()) as CardCurrency } : {}), vat: !!h.vat && (ukTax() ? !['outside_scope', 'exempt'].includes(ticketCode(h)) : rateFor(ticketCode(h)) > 0), seller: h.seller ?? { address: '', email: '', phone: '' }, refunds: { days: h.refundDays ?? null, cooling: h.leisure === false && asksLeisure() }, pay: Object.fromEntries(Object.entries(h.links ?? {}).map(([n, l]) => [n, l.url])) };
}
/** Fit to publish. The relay checks again, because anything could be sent to it. */
export function cleanHappening(raw: unknown, now: number, live = false): { happening: PublicHappening; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, url = line(r.privacyUrl, 500), coin = cardCurrency(r.currency);
  const h: PublicHappening = { ...cleanClock(r), title: line(r.title, 120), about: long(r.about, 4000), where: line(r.where, 200), start: whole(r.start, 0, 9e15), end: whole(r.end, 0, 9e15), closes: whole(r.closes, 0, 9e15), places: whole(r.places, 1, MAX_PLACES), most: whole(r.most, 1, MAX_EACH), waiting: r.waiting === true, cancelled: r.cancelled === true, business: line(r.business, 120), colour: /^#[0-9a-f]{6}$/i.test(String(r.colour)) ? String(r.colour) : '#1f2937', privacyUrl: /^https:\/\/[^\s"<>]+$/.test(url) ? url : '',
    price: r.price === undefined ? 0 : r.price === 0 ? 0 : whole(r.price, ...ticketRange(coin ?? 'gbp')), ...(r.price && coin && coin !== 'gbp' ? { currency: coin } : {}), vat: r.vat === true, seller: { address: long((r.seller as any)?.address, 400), email: line((r.seller as any)?.email, 200), phone: line((r.seller as any)?.phone, 60) }, refunds: { days: (r.refunds as any)?.days == null ? null : whole((r.refunds as any).days, 0, 365), cooling: (r.refunds as any)?.cooling === true }, pay: {} };
  const problems: string[] = [];
  if (r.price && !coin) problems.push('Tickets can’t be sold in that currency yet.');
  else if (Number.isNaN(h.price)) { const [least, most] = ticketRange(coin!), c = { ...h, currency: coin! }; problems.push(`A place can cost from ${money(least, c)} to ${money(most, c)}, or be free.`); }
  if (h.price) {
    // Somebody buying has to be told who from, and how to reach them, before they pay.
    if (!h.seller.address || !h.seller.email) problems.push('People buying have to see your address and email. Add them to your business details, under Invoices.');
    if (Number.isNaN(h.refunds.days)) problems.push('Choose how many days before it people can cancel, up to 365.');
    for (let n = 1; n <= (h.most || 0); n++) { const u = String((r.pay as any)?.[n] ?? ''); if (/^https:\/\/[a-z0-9.-]+\/[\w/-]{1,200}$/i.test(u)) h.pay[n] = u; else if (live) { problems.push('Its payment pages are missing.'); break; } }
  }
  if (!h.title) problems.push('Give the event a name.');
  if (!h.where) problems.push('Say where it is, or how to join.');
  if (!h.business) problems.push('Add your business name, so people know whose event it is.');
  if (Number.isNaN(h.start)) problems.push('Choose a day and a start time.');
  if (Number.isNaN(h.end)) problems.push('Choose an end time.');
  if (h.end <= h.start) problems.push('It ends before it starts. If it goes past midnight, change the last day.');
  if (h.end <= now) problems.push('It’s in the past.');
  if (h.start > now + 730 * DAY_MS) problems.push('It’s more than two years away.');
  if (Number.isNaN(h.closes) || h.closes > h.start) problems.push('Choose when booking stops.');
  if (Number.isNaN(h.places)) problems.push(`Choose how many places there are, up to ${MAX_PLACES.toLocaleString('en-GB')}.`);
  if (Number.isNaN(h.most)) problems.push(`One person can book up to ${MAX_EACH}.`);
  if (h.most > h.places) problems.push('One person can’t book more places than there are.');
  if (url && !h.privacyUrl) problems.push('The privacy notice’s address has to start with https://.');
  return { happening: h, problems };
}

const sayDate = (ms: number, c: Clock) => new Date(ms).toLocaleDateString(localeOf(c), { timeZone: zoneOf(c), weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^(\w+), (?=\d)/, '$1 '); // some browsers add a comma
export const sayWhen = (start: number, end: number, c: Clock = clockHere()) => (dayAt(start, zoneOf(c)) === dayAt(end, zoneOf(c)) ? `${sayDate(start, c)}, ${sayTime(start, c)} to ${sayTime(end, c)}` : `${sayDate(start, c)}, ${sayTime(start, c)}, to ${sayDate(end, c)}, ${sayTime(end, c)}`);
export const clockName = (c: Clock) => sayZone(zoneOf(c));
type Priced = Pick<PublicHappening, 'currency' | 'country'>;
/** £10, or £10.50. The relay has no currency of its own, so it always says whose event it is. Plain spaces, because it's in the choices on a form and has to come back the same. */
export const money = (pence: number, e?: Priced): string => (pence / 100).toLocaleString(e ? localeOf(e) : locale(), { style: 'currency', currency: (e ? e.currency ?? 'gbp' : home()).toUpperCase(), minimumFractionDigits: pence % 100 ? 2 : 0, maximumFractionDigits: 2 }).replace(/\s/g, ' ');
/** "$10 CAD", where it matters most: somebody buying might take a dollar for their own. */
export const inFull = (pence: number, e: Priced): string => { const m = money(pence, e); return m.startsWith('$') ? `${m} ${(e.currency ?? '').toUpperCase()}` : m; };
export const withTax = (e: Pick<PublicHappening, 'vat' | 'country'>) => (e.vat ? `, including ${countryInfo(e.country ?? 'GB').taxWord}` : '');
export const priceOf = (e: Priced & Pick<PublicHappening, 'price' | 'vat'>) => (e.price ? `${inFull(e.price, e)} a place${withTax(e)}` : 'Free');
export const placesOf = (n: number) => `${n} ${n === 1 ? 'place' : 'places'}`;

// ------------------------------------------------------------- the places

export interface Held { n: number; s: 'in' | 'wait' | 'pay' | 'off' | 'over'; /** When a place kept for paying goes back. */ until?: number }
export const keeps = (g: Held, now: number) => g.s === 'in' || (g.s === 'pay' && (g.until ?? 0) > now);
export const taken = (all: Held[], now = Date.now()) => all.reduce((t, g) => t + (keeps(g, now) ? g.n : 0), 0);
export const waitingNow = (all: Held[]) => all.filter((g) => g.s === 'wait').length;
/** Where a new booking goes. Once anyone's waiting, nobody new goes ahead of them. */
export function placeFor(e: Pick<PublicHappening, 'places' | 'waiting'>, all: Held[], n: number, now = Date.now()): 'in' | 'wait' | 'full' {
  const queue = waitingNow(all);
  if (!queue && taken(all, now) + n <= e.places) return 'in';
  return e.waiting && queue < MAX_WAITING ? 'wait' : 'full';
}
export function howFull(e: Pick<PublicHappening, 'places' | 'waiting'>, all: Held[], now = Date.now()): string {
  const left = e.places - taken(all, now), queue = waitingNow(all);
  if (left <= 0 || queue) return e.waiting && queue < MAX_WAITING ? 'It’s full. You can join the waiting list, and we’ll be in touch if there’s a place.' : 'Sorry, it’s full.';
  return left <= 10 ? `${placesOf(left)} left.` : 'There are places left.';
}

// ----------------------------------------------------------------- money
//
// Checked on 28 December 2026. The Consumer Contracts Regulations 2013 give
// people 14 days to change their mind about most things bought online, but not
// "services related to leisure activities" on a set date (regulation 28(1)(h)).
// A course may not count as leisure, so whoever sells it says which it is.

/** Whether somebody who paid at `paid`, for an event then starting at `start`, gets it back if they cancel now. */
export function refundDue(e: Pick<PublicHappening, 'start' | 'cancelled' | 'refunds'>, paid: number, start: number, now: number): boolean {
  if (e.cancelled || e.start !== start) return true;
  if (now >= e.start) return false;
  // 14 days after the day they paid, and the rest of that day.
  return (e.refunds.cooling && now < paid + 15 * DAY_MS) || (e.refunds.days !== null && now <= e.start - e.refunds.days * DAY_MS);
}
export function refundWords({ refunds: { days, cooling }, price }: Pick<PublicHappening, 'refunds' | 'price'>): string {
  if (!price) return '';
  const upTo = days === null ? '' : days === 0 ? 'up to when it starts' : `up to ${days} ${days === 1 ? 'day' : 'days'} before it starts`;
  const mind = cooling ? `You can cancel and get all your money back within 14 days of paying${upTo ? `, or ${upTo}` : ''}, but not once it has started. By paying, you’re asking for it to go ahead on this date even if that’s sooner than 14 days.`
    : upTo ? `You can cancel and get all your money back ${upTo}. After that you can’t.` : 'It’s for a set date, so once you’ve paid you can’t change your mind and get your money back.';
  return `${mind} If we cancel it, or change the day or time, you can have all your money back.`;
}
export const sellerWords = (e: Pick<PublicHappening, 'business' | 'seller'>) => `Sold by ${e.business}, ${e.seller.address.split('\n').map((x) => x.trim().replace(/,$/, '')).filter(Boolean).join(', ')}. ${[e.seller.email, e.seller.phone].filter(Boolean).join(', ')}`;
export const sayUntil = (ms: number, now: number, c: Clock = clockHere()) => (dayAt(ms, zoneOf(c)) === dayAt(now, zoneOf(c)) ? `${sayTime(ms, c)} today` : `${sayTime(ms, c)} on ${sayDate(ms, c)}`);
/** They paid, and should have it back. */
export const owedBack = (h: Pick<Happening, 'cancelled'>, g: Guest) => !!g.pay?.id && !g.refunded && (!!g.pay.refund || h.cancelled);
/** The tax in it. Outside the UK it's one of the business's own rates, and one from before it was chosen is their usual. */
export const ticketCode = (h: Pick<Happening, 'vatCode'>): VatCode => { const c = h.vatCode ?? 'standard'; return ukTax() || ownTax(c) || c === 'exempt' || c === 'outside_scope' ? c : usualCode(); };
/** Whether the law gives people 14 days to change their mind about some things bought online. It does in the UK and Ireland. Somewhere Biscuit doesn't know, it asks. */
export const asksLeisure = (): boolean => !['US', 'CA', 'AU', 'NZ'].includes(country());
/** The price without tax, and the tax in it, in whole pounds or dollars. */
export const ticketVat = (pence: number, code: VatCode) => splitGross(pence / 100, code);

// --------------------------------------------------------------- the pages

const pick = (k: string): FormField => ({ ...STANDARD_FIELDS.find((f) => f.key === k)!, required: k !== 'phone' });
/** How many places, from the choice. With a price, each says what it comes to. */
const choice = (e: PublicHappening, n: number) => (e.price ? `${n} (${money(n * e.price, e)})` : String(n));
export const howMany = (v: string) => parseInt(v, 10);
export function bookingForm(e: PublicHappening, all: Held[], now = Date.now()): PublicForm {
  const wait = placeFor(e, all, 1, now) !== 'in';
  const fields: FormField[] = [pick('name'), pick('email'), pick('phone'), ...(e.most > 1 ? [{ key: 'many', label: 'How many places?', type: 'choice' as const, options: Array.from({ length: e.most }, (_, i) => choice(e, i + 1)), required: true }] : []), { key: 'message', label: 'Anything we should know?', type: 'long', required: false }];
  return { title: e.title, intro: `${sayWhen(e.start, e.end, e)} (${clockName(e)})\n${e.where}\n\n${e.about ? `${e.about}\n\n` : ''}${e.price ? `${priceOf(e)}.` : 'It’s free.'} ${howFull(e, all, now)}${e.price ? `\n\n${refundWords(e)}\n\n${sellerWords(e)}` : ''}`, points: [], fields, button: wait ? 'Join the waiting list' : e.price ? 'Next: check it and pay' : e.most > 1 ? 'Book' : 'Book my place', thanks: '', marketing: '', business: e.business, colour: e.colour, privacyUrl: e.privacyUrl } as PublicForm;
}
export const renderBooking = (e: PublicHappening, all: Held[], o: Parameters<typeof renderForm>[1], now = Date.now()) => renderForm(bookingForm(e, all, now), o);

// ----------------------------------------------------------------- emails

export type MailKind = 'booked' | 'soon' | 'changed' | 'cancelled' | 'place';
export const MAILS: Record<MailKind, { name: string; subject: string; text: string }> = {
  booked: { name: 'You’re booked in', subject: 'You’re booked in: {event}', text: 'Hello {name},\n\nYou have {places} at {event}.\n\n{when} (UK time)\n{where}\n\nYour booking is here. If you can’t come, please cancel on that page so somebody else can:\n{link}\n\nSee you there,\n{business}' },
  place: { name: 'A place has come up', subject: 'You have a place: {event}', text: 'Hello {name},\n\nGood news: you were on the waiting list, and now you have {places} at {event}.\n\n{when} (UK time)\n{where}\n\nIf you can’t come any more, please cancel here so somebody else can:\n{link}\n\nSee you there,\n{business}' },
  soon: { name: 'A reminder', subject: 'See you soon: {event}', text: 'Hello {name},\n\nJust a reminder that you have {places} at {event}.\n\n{when} (UK time)\n{where}\n\nIf you can’t come, please cancel here:\n{link}\n\n{business}' },
  changed: { name: 'Something has changed', subject: 'A change to {event}', text: 'Hello {name},\n\nSomething has changed about {event}. It’s now:\n\n{when} (UK time)\n{where}\n\nYou still have {places}. If you can’t come now, please cancel here:\n{link}\n\nSorry for any trouble,\n{business}' },
  cancelled: { name: 'It’s cancelled', subject: 'Cancelled: {event}', text: 'Hello {name},\n\nWe’re sorry, but {event} on {when} is cancelled.\n\nYou don’t need to do anything.\n\n{business}' },
};
/** With a price, they also say what was paid, or how to. The law wants the terms sent to anyone who's bought, before the day. */
export function mailFor(h: Pick<Happening, 'price'>, kind: MailKind): { name: string; subject: string; text: string } {
  const m = { ...MAILS[kind], text: MAILS[kind].text.replace('UK time', sayZone(zone())) };
  if (!h.price) return m;
  const text = kind === 'booked' ? m.text.replace('{where}\n\n', '{where}\n\n{paid}\n\n').replace('See you there,', '{terms}\n\nSee you there,')
    : kind === 'place' ? 'Hello {name},\n\nGood news: you were on the waiting list, and now you can have {places} at {event}.\n\n{when} (UK time)\n{where}\n\n{paid}\n\n{link}\n\nIf you don’t want it any more, you can say so on that page.\n\n{terms}\n\n{business}'.replace('UK time', sayZone(zone()))
    : kind === 'changed' ? m.text.replace('If you can’t come now, please cancel here:', 'If you can’t come now, cancel here. If the day or time has changed, you’ll get your money back:')
    : kind === 'cancelled' ? m.text.replace('You don’t need to do anything.', '{paid}') : m.text;
  return { ...m, text };
}
/** What their email says about money. */
export function paidWords(h: Happening, g: Pick<Guest, 'state' | 'pay' | 'n'> | undefined, now: number): string {
  const p = g?.pay, vat = withTax(toPublic(h));
  if (h.cancelled) return p?.id ? `We’ll refund the ${money(p.amount ?? p.due)} you paid to the card you used. It usually takes 5 to 10 working days to show.` : 'You don’t need to do anything.';
  if (g?.state === 'pay' && p?.until) return `To keep ${g.n === 1 ? 'it' : 'them'}, pay ${money(p.due)}${vat} by ${sayUntil(p.until, now)}. You can do that here:`;
  return p?.id ? `You’ve paid ${money(p.amount ?? p.due)}${vat}.` : p?.other ? `The price is ${money(p.due)}${vat}.` : '';
}
/** Filled in one go, so a name that looks like one of these stays a name. */
export const fillMail = (text: string, x: Record<string, string>) => text.replace(/\{(name|event|when|where|places|link|business|paid|terms)\}/g, (_, k: string) => x[k] ?? '');

export const goodId = (id: string) => FORM_ID.test(id);
export const upcoming = (h: Happening, now: number) => at(h.endDay || h.day, h.to) > now;
/** Definitely over. One with no date, because it's half changed, isn't. */
export const ended = (h: Happening, now: number) => at(h.endDay || h.day, h.to) <= now;
/** The day its guest list goes. */
export function deleteFrom(h: Pick<Happening, 'day' | 'endDay' | 'keepMonths'>): string { const d = new Date(`${h.endDay || h.day}T00:00:00Z`), was = d.getUTCDate(); d.setUTCMonth(d.getUTCMonth() + h.keepMonths); if (d.getUTCDate() !== was) d.setUTCDate(0); return d.toISOString().slice(0, 10); }
