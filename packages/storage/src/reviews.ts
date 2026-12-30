// packages/storage/src/reviews.ts
//
// Public reviews: asking customers to leave one on Google, Trustpilot or
// anywhere else with a page for it, and keeping track of what's been said.
//
// Google bans offering anything for a review and asking only the customers
// likely to be kind, and UK law bans fake and secretly paid-for ones. So who to
// ask goes by the work, and never by what somebody said in a survey.

import { Contact, db } from './db';
import { newRecordId } from './contract/ids';
import { askBlock, ToAsk, whoToAsk } from './surveyStore';
import { isSample } from './workspace';

/** Somewhere customers can leave a review. */
export interface ReviewPlace {
  id: string;
  name: string;
  /** The page where they write one. */
  url: string;
  subject: string;
  message: string;
  createdAt: string;
  updatedAt: string;
}
export interface ReviewAsk {
  id: string;
  placeId: string;
  contactId?: number;
  customerName: string;
  /** What it was about, such as a job's number, so it's only asked about once. */
  about?: string;
  sentAt: string;
  by?: string;
}
/** One somebody has left, copied in by hand. */
export interface PublicReview {
  id: string;
  placeId: string;
  stars: number;
  who: string;
  text: string;
  /** The day it was left. */
  on: string;
  reply?: string;
  repliedAt?: string;
  by?: string;
  createdAt: string;
  updatedAt: string;
}

/** Nobody is asked for a review more often than this. */
export const REVIEW_REST_DAYS = 90;

export function newPlace(now = new Date().toISOString()): ReviewPlace {
  return {
    id: newRecordId(), name: 'Google', url: '', subject: 'Would you leave us a review?',
    message: 'Hello {name},\n\nThanks for choosing {business}. Would you leave us an honest review? It helps other people decide:\n\n{link}\n\nIf anything wasn’t right, reply to this email and we’ll look into it.\n\nIf you’d rather we didn’t ask again, just say.\n\nThank you,\n{business}',
    createdAt: now, updatedAt: now,
  };
}

/** The address if it's one to send a customer to, or null. */
export function reviewLink(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') ? u.href : null;
  } catch { return null; }
}

export function placeProblems(p: ReviewPlace): string[] {
  const out: string[] = [];
  if (!p.name.trim()) out.push('Say where the review goes, such as Google.');
  if (!reviewLink(p.url)) out.push('Add the link to your review page. It starts with https://');
  if (!p.subject.trim()) out.push('Give the email a subject.');
  if (!p.message.includes('{link}')) out.push('The email needs {link} in it, where the link goes.');
  return out;
}

const OFFER = /\b(discounts?|vouchers?|gift ?cards?|prizes?|prize draw|raffle|free gift|money off|cash ?back|reward(?:s|ed)?|in return|in exchange)\b|\d\s?% off|[£$€]\s?\d/i;
const STEER = /\b(?:5|five)[- ]?stars?\b|\b(?:good|great|positive|glowing|excellent) (?:reviews?|ratings?)\b|\bif you(?:’|'|)(?:re| are| were) (?:happy|pleased|satisfied)\b/i;
/** Wording that could get a business's reviews taken down. A prompt to look again: it can't understand the email. */
export function wordingWarnings(p: Pick<ReviewPlace, 'subject' | 'message'>): string[] {
  const all = `${p.subject}\n${p.message}`, out: string[] = [];
  if (OFFER.test(all)) out.push('This looks as if it offers something for a review. Google bans that, and in the UK hiding it is against the law.');
  if (STEER.test(all)) out.push('This looks as if it asks for a good review, or only asks happy customers. Ask everyone for an honest one.');
  return out;
}

/** Why this customer shouldn't be asked, or null. */
export const reviewBlock = (c: Contact, asks: ReviewAsk[], suppressed: Set<string>, now = Date.now()) => askBlock(c, asks, suppressed, now, REVIEW_REST_DAYS);

/** Customers with a job finished or an order sent in the last 30 days who haven't been asked. It isn't told what anyone scored in a survey. */
export function whoToAskForReview(d: Omit<Parameters<typeof whoToAsk>[0], 'invites'> & { asks: ReviewAsk[] }, now = Date.now()): ToAsk[] {
  return whoToAsk({ contacts: d.contacts, jobs: d.jobs, orders: d.orders, suppressions: d.suppressions, invites: d.asks }, now, REVIEW_REST_DAYS);
}

export async function savePlace(p: ReviewPlace, now = new Date().toISOString()): Promise<void> {
  const problems = placeProblems(p);
  if (problems.length) throw new Error(problems.join(' '));
  await db.reviewPlaces.put({ ...p, name: p.name.trim().slice(0, 60), url: reviewLink(p.url)!, subject: p.subject.replace(/\s+/g, ' ').trim(), updatedAt: now });
}

/**
 * Notes that a customer is being asked and returns the email to send. Noted
 * first, so pressing twice can't ask twice; `forget` undoes it if the email
 * doesn't go.
 */
export async function askForReview(placeId: string, contactId: number, about: string | undefined, business: string, by?: string): Promise<{ to: string; subject: string; text: string; forget: () => Promise<void> }> {
  if (isSample()) throw new Error('This is the sample business, so nobody is emailed from here.');
  if (!business.trim()) throw new Error('Add your business name in your business details first, so people know who’s asking.');
  const id = newRecordId();
  return db.transaction('rw', [db.reviewPlaces, db.reviewAsks, db.contacts, db.marketingSuppressions], async () => {
    const p = await db.reviewPlaces.get(placeId), c = await db.contacts.get(contactId);
    // Checked again, because a colleague's copy can arrive through team sync.
    const link = p && reviewLink(p.url);
    if (!p || !link || placeProblems(p).length) throw new Error('Finish setting up where the review goes first.');
    if (!c || c.isDeleted) throw new Error('That customer isn’t here any more.');
    const why = reviewBlock(c, await db.reviewAsks.toArray(), new Set((await db.marketingSuppressions.toArray()).map((x) => x.id)));
    if (why) throw new Error(`${c.company || c.name}: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`);
    await db.reviewAsks.put({ id, placeId, contactId, customerName: c.company || c.name, about, sentAt: new Date().toISOString(), by });
    // All at once, so a name with {link} in it is only ever a name.
    const put: Record<string, string> = { name: (c.name || c.company || '').trim().split(/\s+/)[0] || 'there', business: business.trim(), link };
    const fill = (s: string) => s.replace(/\{(name|business|link)\}/g, (_m, k: string) => put[k]);
    return { to: c.email.trim(), subject: fill(p.subject).replace(/\s+/g, ' ').trim(), text: fill(p.message), forget: () => db.reviewAsks.delete(id) };
  });
}

export async function addReview(r: Pick<PublicReview, 'placeId' | 'stars' | 'who' | 'text' | 'on'>, by?: string, now = new Date().toISOString()): Promise<PublicReview> {
  if (![1, 2, 3, 4, 5].includes(r.stars)) throw new Error('Choose how many stars it was.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.on) || Number.isNaN(Date.parse(r.on))) throw new Error('Choose the day it was left.');
  const saved: PublicReview = { id: newRecordId(), placeId: r.placeId, stars: r.stars, who: r.who.trim().slice(0, 120) || 'No name', text: r.text.trim().slice(0, 5000), on: r.on, by, createdAt: now, updatedAt: now };
  await db.publicReviews.add(saved);
  return saved;
}
export const needsReply = (r: PublicReview) => !r.repliedAt;
export const saveReply = (id: string, reply: string, done: boolean, now = new Date().toISOString()) => db.publicReviews.update(id, { reply: reply.trim().slice(0, 4000), repliedAt: done ? now : undefined, updatedAt: now });

export function placeResult(id: string, asks: ReviewAsk[], reviews: PublicReview[]): { asked: number; added: number; average: number | null; toReply: number } {
  const mine = reviews.filter((r) => r.placeId === id);
  return { asked: asks.filter((a) => a.placeId === id).length, added: mine.length, average: mine.length ? Math.round((mine.reduce((t, r) => t + r.stars, 0) / mine.length) * 10) / 10 : null, toReply: mine.filter(needsReply).length };
}
