// packages/storage/src/socialPosts.ts
//
// Planning social media posts. Biscuit writes them down, checks them against
// each network's limits and says when one's due. A person posts them, because
// posting by itself would need each business to be approved by each network,
// and some charge for it. Pure functions; saving is in socialPostStore.ts.

import { locale } from './country';
import { tagOf, Visits } from './visits';
import type { Enquiry } from './webFormStore';
import type { WebForm } from './webForms';

export type NetId = 'facebook' | 'instagram' | 'linkedin' | 'x' | 'threads' | 'bluesky' | 'tiktok' | 'google';
export interface Net {
  id: NetId;
  name: string;
  /** The most it takes, checked December 2026. They change. */
  limit: number;
  tags?: number;
  pics: number;
  needsPic?: boolean;
  /** Links in the words can't be pressed there. */
  noLinks?: boolean;
  /** Its own page for writing a post, with the words filled in if it allows that. */
  open: (text: string) => string;
}
const q = encodeURIComponent;
export const NETS: Net[] = [
  { id: 'facebook', name: 'Facebook', limit: 63_206, pics: 10, open: () => 'https://www.facebook.com/' },
  { id: 'instagram', name: 'Instagram', limit: 2_200, tags: 5, pics: 10, needsPic: true, noLinks: true, open: () => 'https://www.instagram.com/' },
  { id: 'linkedin', name: 'LinkedIn', limit: 3_000, pics: 20, open: () => 'https://www.linkedin.com/feed/' },
  { id: 'x', name: 'X', limit: 280, pics: 4, open: (t) => `https://x.com/intent/post?text=${q(t)}` },
  { id: 'threads', name: 'Threads', limit: 500, pics: 10, open: (t) => `https://www.threads.com/intent/post?text=${q(t)}` },
  { id: 'bluesky', name: 'Bluesky', limit: 300, pics: 4, open: (t) => `https://bsky.app/intent/compose?text=${q(t)}` },
  { id: 'tiktok', name: 'TikTok', limit: 4_000, pics: 35, needsPic: true, noLinks: true, open: () => 'https://www.tiktok.com/upload' },
  { id: 'google', name: 'Google Business Profile', limit: 1_500, pics: 1, open: () => 'https://business.google.com/' },
];
export const netOf = (id: NetId) => NETS.find((n) => n.id === id)!;

export interface Posted { at: string; by: string; url?: string; /** What was posted, kept as it was. */ text: string }
export interface SocialPost {
  id: string;
  text: string;
  nets: NetId[];
  /** Different words for one network. */
  own: Partial<Record<NetId, string>>;
  link: string;
  /** Goes on links to your own forms, so results can be traced to this post. */
  tag: string;
  /** '' until someone picks a day. */
  day: string;
  time: string;
  ready: boolean;
  readyBy?: string;
  posted: Partial<Record<NetId, Posted>>;
  note: string;
  by: string;
  createdAt: string;
  updatedAt: string;
}
export interface SocialPic { id: string; postId: string; at: number; data: string; /** What's in it, for people who can't see it. */ alt: string }
export const MAX_PICS = 4, MAX_TEXT = 5_000;

const URLS = /https?:\/\/[^\s]+/gi;
/** X counts every link as 23, and emoji and most non-Latin letters as 2. */
export function xLength(text: string): number {
  let n = 0;
  const rest = text.normalize('NFC').replace(URLS, () => { n += 23; return ''; });
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(rest)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(segment)) { n += 2; continue; }
    for (const ch of segment) { const c = ch.codePointAt(0)!; n += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2; }
  }
  return n;
}
export const lengthOn = (net: NetId, text: string): number => (net === 'x' ? xLength(text) : net === 'bluesky' ? [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length : text.length);
export const hashtags = (text: string): string[] => text.replace(URLS, ' ').match(/(?<![\p{L}\p{N}_&/])#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*/gu) ?? [];

export function cleanLink(raw: string): string | null {
  const s = raw.trim();
  if (!s) return '';
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !u.username && s.length <= 500 ? u.href : null; } catch { return null; }
}
const page = (u: string) => u.replace(/[?#].*$/, '').replace(/\/$/, '');
/** Whether a link goes to one of your own forms or booking pages, where openings are counted. */
export const isOurs = (link: string, forms: Pick<WebForm, 'url'>[]) => !!link && forms.some((f) => f.url && [f.url, f.url.replace(/\/f\/([^/]*)$/, '/b/$1')].some((u) => page(u) === page(link)));
export const tagFor = (p: Pick<SocialPost, 'tag'>, net: NetId) => tagOf(`${p.tag.slice(0, 28)}-${net}`);
export function linkFor(p: Pick<SocialPost, 'link' | 'tag'>, net: NetId, forms: Pick<WebForm, 'url'>[]): string {
  if (!p.link || !isOurs(p.link, forms) || !p.tag) return p.link;
  const u = new URL(p.link); u.searchParams.set('from', tagFor(p, net)); return u.href;
}

/** Exactly what goes on a network. The link goes last, unless it's in the words already or can't be pressed there. */
export function textFor(p: Pick<SocialPost, 'text' | 'own' | 'link' | 'tag'>, net: NetId, forms: Pick<WebForm, 'url'>[]): string {
  const words = (p.own[net] ?? p.text).trim(), link = netOf(net).noLinks ? '' : linkFor(p, net, forms);
  return !link || words.includes(p.link) ? words.replaceAll(p.link || '\u0000', link || p.link) : words ? `${words}\n\n${link}` : link;
}

export interface Check { stop: string[]; note: string[]; used: number }
/** What a network won't take, and what's worth knowing. */
export function check(p: SocialPost, net: NetId, pics: Pick<SocialPic, 'alt'>[], forms: Pick<WebForm, 'url'>[]): Check {
  const n = netOf(net), text = textFor(p, net, forms), used = lengthOn(net, text), tags = hashtags(text).length, stop: string[] = [], note: string[] = [];
  if (!text && !pics.length) stop.push('Write something, or add a picture.');
  if (used > n.limit) stop.push(`${(used - n.limit).toLocaleString(locale())} too long for ${n.name}.`);
  if (n.tags && tags > n.tags) stop.push(`${n.name} allows ${n.tags} hashtags, and this has ${tags}.`);
  if (n.needsPic && !pics.length) stop.push(`${n.name} needs a picture or video.`);
  if (pics.length > n.pics) note.push(`${n.name} takes ${n.pics} picture${n.pics === 1 ? '' : 's'}, so use the first${n.pics === 1 ? '' : ` ${n.pics}`}.`);
  if (n.noLinks && (p.link || /https?:\/\//i.test(text))) note.push(`Links in ${n.name}’s captions can’t be pressed. Put it in your profile instead.`);
  if (pics.some((x) => !x.alt.trim())) note.push('Say what’s in each picture, for people who can’t see it.');
  return { stop, note, used };
}

export const allPosted = (p: Pick<SocialPost, 'nets' | 'posted'>) => p.nets.length > 0 && p.nets.every((n) => p.posted[n]);
export type Stage = 'late' | 'today' | 'coming' | 'idea' | 'posted';
/** `now` is this computer's date and time, as 2027-01-04T09:30. */
export function stageOf(p: SocialPost, now: string): Stage {
  if (allPosted(p)) return 'posted';
  if (!p.day) return 'idea';
  if (p.day < now.slice(0, 10) || (p.day === now.slice(0, 10) && p.time && p.time < now.slice(11, 16))) return 'late';
  return p.day === now.slice(0, 10) ? 'today' : 'coming';
}
export const isDue = (p: SocialPost, now: string) => ['late', 'today'].includes(stageOf(p, now));
export const byWhen = (a: SocialPost, b: SocialPost) => `${a.day || '9999'}${a.time || '99'}`.localeCompare(`${b.day || '9999'}${b.time || '99'}`) || a.createdAt.localeCompare(b.createdAt);
export const firstWords = (p: Pick<SocialPost, 'text' | 'own' | 'note'>) => (p.text || Object.values(p.own)[0] || p.note || 'Nothing written yet').trim().split('\n')[0].slice(0, 90);

export function problem(p: SocialPost): string | null {
  if (cleanLink(p.link) === null) return 'Check the link. It should look like https://example.com.';
  if (p.text.length > MAX_TEXT || Object.values(p.own).some((t) => t!.length > MAX_TEXT)) return 'That’s too long to keep here.';
  if (p.day && !/^\d{4}-\d\d-\d\d$/.test(p.day)) return 'Choose a day.';
  if (p.time && !p.day) return 'Choose a day as well as a time.';
  return null;
}
/** Everything that would stop someone posting it. */
export const notReady = (p: SocialPost, pics: SocialPic[], forms: Pick<WebForm, 'url'>[]): string[] => (p.nets.length ? [...new Set(p.nets.filter((n) => !p.posted[n]).flatMap((n) => check(p, n, pics, forms).stop))] : ['Choose where it’s going.']);

/** What each post brought in. Only links to your own forms can be followed. */
export function results(p: Pick<SocialPost, 'tag' | 'nets' | 'link'>, visits: Visits[], enquiries: Pick<Enquiry, 'from' | 'status'>[]): { opened: number; enquiries: number } {
  const from = new Set(p.nets.map((n) => `link:${tagFor(p, n)}`));
  return { opened: p.tag ? visits.reduce((t, v) => t + Object.entries(v.from).reduce((a, [k, n]) => a + (from.has(k) ? n : 0), 0), 0) : 0, enquiries: p.tag ? enquiries.filter((e) => e.status !== 'spam' && !!e.from && from.has(e.from)).length : 0 };
}

/** Six weeks from the Monday on or before the 1st. */
export function monthDays(month: string): string[] {
  const first = new Date(`${month}-01T12:00:00Z`), back = (first.getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(first.getTime() + (i - back) * 86_400_000).toISOString().slice(0, 10));
}
export const moveMonth = (month: string, by: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); };

export const IDEAS = [
  'Show something you’ve just finished, and what was tricky about it',
  'Answer a question customers keep asking',
  'Introduce someone who works here',
  'Show how it’s made, or what happens before a customer sees it',
  'A mistake people make, and how to avoid it',
  'Thank a customer by name, if they say yes first',
  'What’s new, back in stock or nearly gone',
  'Opening hours over the next holiday',
];
