// packages/storage/src/happenings.ts
//
// Events people can book a free place at. What an event is, what a booking has
// to have, and the pages visitors see. Used by the relay (happeningRelay.ts),
// which counts the places, and by Biscuit. No database here.
// ("Events" on the relay already means webhooks, so these are happenings.)

import { moment, sayTime, ukDate, ZONE } from './booking';
import { FORM_ID, FormField, line, long, PublicForm, renderForm, STANDARD_FIELDS } from './webForms';

export const MAX_PLACES = 1000, MAX_EACH = 10, MAX_WAITING = 200, MAX_HAPPENINGS = 50;
const HOUR = 3_600_000, DAY_MS = 86_400_000;

/** What the relay is told. Times are moments, so it never has to think about the clocks changing. */
export interface PublicHappening { title: string; about: string; where: string; start: number; end: number; /** No booking after this. */ closes: number; places: number; /** The most one person can book. */ most: number; waiting: boolean; cancelled: boolean; business: string; colour: string; privacyUrl: string }
export interface Happening {
  id: string; title: string; about: string; where: string;
  /** UK dates and times, as typed. */
  day: string; from: string; endDay: string; to: string;
  closeHours: number; places: number; most: number; waiting: boolean; cancelled: boolean;
  business: string; colour: string; privacyUrl: string;
  /** Who came is deleted this long after it's over. */
  keepMonths: number;
  url?: string; publishedAt?: string;
  /** All that's left once the guest list has been deleted. */
  after?: { booked: number; came: number };
  createdAt: string; updatedAt: string;
}
export type GuestState = 'in' | 'wait' | 'gone';
export interface Guest { id: string; eventId: string; name: string; email: string; phone: string; note: string; n: number; state: GuestState; at: string; /** Added by somebody here, such as from a phone call. */ hand?: boolean; came?: boolean; /** Each email they've been sent, so none goes twice. */ mails?: Record<string, string>; updatedAt: string }

const whole = (v: unknown, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : NaN);
const day = /^\d{4}-\d\d-\d\d$/, time = /^([01]\d|2[0-3]):[0-5]\d$/;
export const at = (d: string, t: string) => (day.test(d) && time.test(t) && !Number.isNaN(Date.parse(d)) ? moment(d, Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) : NaN);

export function toPublic(h: Happening): PublicHappening {
  const start = at(h.day, h.from), end = at(h.endDay || h.day, h.to);
  return { title: h.title, about: h.about, where: h.where, start, end, closes: start - h.closeHours * HOUR, places: h.places, most: h.most, waiting: h.waiting, cancelled: h.cancelled, business: h.business, colour: h.colour, privacyUrl: h.privacyUrl };
}
/** Fit to publish. The relay checks again, because anything could be sent to it. */
export function cleanHappening(raw: unknown, now: number): { happening: PublicHappening; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, url = line(r.privacyUrl, 500);
  const h: PublicHappening = { title: line(r.title, 120), about: long(r.about, 4000), where: line(r.where, 200), start: whole(r.start, 0, 9e15), end: whole(r.end, 0, 9e15), closes: whole(r.closes, 0, 9e15), places: whole(r.places, 1, MAX_PLACES), most: whole(r.most, 1, MAX_EACH), waiting: r.waiting === true, cancelled: r.cancelled === true, business: line(r.business, 120), colour: /^#[0-9a-f]{6}$/i.test(String(r.colour)) ? String(r.colour) : '#1f2937', privacyUrl: /^https:\/\/[^\s"<>]+$/.test(url) ? url : '' };
  const problems: string[] = [];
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

const sayDate = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^(\w+),/, '$1'); // some browsers add a comma
export const sayWhen = (start: number, end: number) => (ukDate(start) === ukDate(end) ? `${sayDate(start)}, ${sayTime(start)} to ${sayTime(end)}` : `${sayDate(start)}, ${sayTime(start)}, to ${sayDate(end)}, ${sayTime(end)}`);
export const placesOf = (n: number) => `${n} ${n === 1 ? 'place' : 'places'}`;

// ------------------------------------------------------------- the places

export interface Held { n: number; s: 'in' | 'wait' }
export const taken = (all: Held[]) => all.reduce((t, g) => t + (g.s === 'in' ? g.n : 0), 0);
export const waitingNow = (all: Held[]) => all.filter((g) => g.s === 'wait').length;
/** Where a new booking goes. Once anyone's waiting, nobody new goes ahead of them. */
export function placeFor(e: Pick<PublicHappening, 'places' | 'waiting'>, all: Held[], n: number): 'in' | 'wait' | 'full' {
  const queue = waitingNow(all);
  if (!queue && taken(all) + n <= e.places) return 'in';
  return e.waiting && queue < MAX_WAITING ? 'wait' : 'full';
}
export function howFull(e: Pick<PublicHappening, 'places' | 'waiting'>, all: Held[]): string {
  const left = e.places - taken(all), queue = waitingNow(all);
  if (left <= 0 || queue) return e.waiting && queue < MAX_WAITING ? 'It’s full. You can join the waiting list, and we’ll be in touch if there’s a place.' : 'Sorry, it’s full.';
  return left <= 10 ? `${placesOf(left)} left.` : 'There are places left.';
}

// --------------------------------------------------------------- the pages

const pick = (k: string): FormField => ({ ...STANDARD_FIELDS.find((f) => f.key === k)!, required: k !== 'phone' });
export function bookingForm(e: PublicHappening, all: Held[]): PublicForm {
  const wait = placeFor(e, all, 1) !== 'in';
  const fields: FormField[] = [pick('name'), pick('email'), pick('phone'), ...(e.most > 1 ? [{ key: 'many', label: 'How many places?', type: 'choice' as const, options: Array.from({ length: e.most }, (_, i) => String(i + 1)), required: true }] : []), { key: 'message', label: 'Anything we should know?', type: 'long', required: false }];
  return { title: e.title, intro: `${sayWhen(e.start, e.end)} (UK time)\n${e.where}\n\n${e.about ? `${e.about}\n\n` : ''}It’s free. ${howFull(e, all)}`, points: [], fields, button: wait ? 'Join the waiting list' : e.most > 1 ? 'Book' : 'Book my place', thanks: '', marketing: '', business: e.business, colour: e.colour, privacyUrl: e.privacyUrl } as PublicForm;
}
export const renderBooking = (e: PublicHappening, all: Held[], o: Parameters<typeof renderForm>[1]) => renderForm(bookingForm(e, all), o);

// ----------------------------------------------------------------- emails

export type MailKind = 'booked' | 'soon' | 'changed' | 'cancelled' | 'place';
export const MAILS: Record<MailKind, { name: string; subject: string; text: string }> = {
  booked: { name: 'You’re booked in', subject: 'You’re booked in: {event}', text: 'Hello {name},\n\nYou have {places} at {event}.\n\n{when} (UK time)\n{where}\n\nYour booking is here. If you can’t come, please cancel on that page so somebody else can:\n{link}\n\nSee you there,\n{business}' },
  place: { name: 'A place has come up', subject: 'You have a place: {event}', text: 'Hello {name},\n\nGood news: you were on the waiting list, and now you have {places} at {event}.\n\n{when} (UK time)\n{where}\n\nIf you can’t come any more, please cancel here so somebody else can:\n{link}\n\nSee you there,\n{business}' },
  soon: { name: 'A reminder', subject: 'See you soon: {event}', text: 'Hello {name},\n\nJust a reminder that you have {places} at {event}.\n\n{when} (UK time)\n{where}\n\nIf you can’t come, please cancel here:\n{link}\n\n{business}' },
  changed: { name: 'Something has changed', subject: 'A change to {event}', text: 'Hello {name},\n\nSomething has changed about {event}. It’s now:\n\n{when} (UK time)\n{where}\n\nYou still have {places}. If you can’t come now, please cancel here:\n{link}\n\nSorry for any trouble,\n{business}' },
  cancelled: { name: 'It’s cancelled', subject: 'Cancelled: {event}', text: 'Hello {name},\n\nWe’re sorry, but {event} on {when} is cancelled.\n\nYou don’t need to do anything.\n\n{business}' },
};
/** Filled in one go, so a name that looks like one of these stays a name. */
export const fillMail = (text: string, x: Record<string, string>) => text.replace(/\{(name|event|when|where|places|link|business)\}/g, (_, k: string) => x[k] ?? '');

export const goodId = (id: string) => FORM_ID.test(id);
export const upcoming = (h: Happening, now: number) => at(h.endDay || h.day, h.to) > now;
/** Definitely over. One with no date, because it's half changed, isn't. */
export const ended = (h: Happening, now: number) => at(h.endDay || h.day, h.to) <= now;
/** The day its guest list goes. */
export function deleteFrom(h: Pick<Happening, 'day' | 'endDay' | 'keepMonths'>): string { const d = new Date(`${h.endDay || h.day}T00:00:00Z`), was = d.getUTCDate(); d.setUTCMonth(d.getUTCMonth() + h.keepMonths); if (d.getUTCDate() !== was) d.setUTCDate(0); return d.toISOString().slice(0, 10); }
