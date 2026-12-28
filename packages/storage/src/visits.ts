// packages/storage/src/visits.ts
//
// How often a business's form and booking pages are opened, and where people
// came from. Used by the relay, which counts, and by Biscuit, which shows it.
//
// It only counts. For each form and day there's a number for each place people
// came from, and nothing else: no cookies, nothing kept on the visitor's device,
// no address, no ID, so nobody can be followed from one visit to the next. That
// also means it counts openings, not people.

import { dayAt } from './booking';
import type { RelayKV } from './edgeWorkerRelay';

export interface Visits { form: string; day: string; from: Record<string, number> }

/** Kept long enough to compare one 90 days with the last. */
export const VISIT_DAYS = 190;
/** After this many in a day a form's openings aren't counted, so a flood can't use up a free account's writes. */
export const MOST_A_DAY = 5000;
const MOST_PLACES = 30;

const FROM = /^(direct|chat|other|link:[a-z0-9][a-z0-9._-]{0,39}|site:[a-z0-9][a-z0-9.-]{0,79})$/;
/** Where someone came from, or empty if it isn't one of ours. Anyone can send anything here. */
export const cleanFrom = (v: unknown): string => (typeof v === 'string' && FROM.test(v) ? v : '');
/** Fit to go in a link: SPRING26 and spring26 are the same. */
export const tagOf = (v: string): string => v.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '').slice(0, 40);

/** The link's own tag if it has one, or the website that linked here. */
export function fromOf(request: Request, url: URL): string {
  const tag = tagOf(url.searchParams.get('from') || url.searchParams.get('utm_campaign') || '');
  if (tag) return cleanFrom(`link:${tag}`) || 'direct';
  try {
    const r = new URL(request.headers.get('referer') || '');
    if (/^https?:$/.test(r.protocol) && r.host !== url.host) return cleanFrom(`site:${r.hostname.toLowerCase().replace(/^www\./, '')}`) || 'other';
  } catch {}
  return 'direct';
}

/** A person's browser opening the page. Programs, link previews and pages fetched ahead of time don't say this. */
export const isOpening = (request: Request) => request.method === 'GET' && ['document', 'iframe'].includes(request.headers.get('sec-fetch-dest') || '') && !/prefetch|prerender/i.test(`${request.headers.get('sec-purpose')} ${request.headers.get('purpose')}`);

/** Adds one, and says if it did. Never stops the page being shown. */
export async function countOpening(kv: RelayKV, request: Request, form: string, from: string, now: number): Promise<boolean> {
  if (!isOpening(request)) return false;
  try {
    const key = `seen:${dayAt(now, 'Europe/London')}:${form}`, had: Record<string, number> = JSON.parse((await kv.get(key)) || '{}');
    if (Object.values(had).reduce((a, n) => a + n, 0) >= MOST_A_DAY) return false;
    const place = Object.hasOwn(had, from) || Object.keys(had).length < MOST_PLACES ? from : 'other';
    await kv.put(key, JSON.stringify({ ...had, [place]: (had[place] || 0) + 1 }), { expirationTtl: VISIT_DAYS * 86_400 });
    return true;
  } catch { return false; }
}

export async function allVisits(kv: RelayKV): Promise<Visits[]> {
  const out: Visits[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list({ prefix: 'seen:', limit: 1000, cursor });
    for (const { name } of page.keys) {
      const v = await kv.get(name), [, day, form] = name.split(':');
      if (v) out.push({ form, day, from: JSON.parse(v) });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}
