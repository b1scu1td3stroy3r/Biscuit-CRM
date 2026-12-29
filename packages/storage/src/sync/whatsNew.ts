// packages/storage/src/sync/whatsNew.ts
//
// Remembers which change files are in a shared folder, so that most syncs ask
// the storage only for what's new since last time, not for the whole list.
//
// It's a shortcut, never the last word:
//   - It's kept in memory only. Opening Biscuit starts with the whole list.
//   - It has to earn it. Microsoft's may say nothing about folders someone was
//     given on their own, so until it has mentioned a file that's really there,
//     the whole list is read every time, as it always was.
//   - The whole list is still read every WHOLE_EVERY_MS, which is how a file
//     deleted from Google Drive is noticed, and the shortcut is checked against
//     it. If it still hasn't mentioned a file LATE_MS later, it isn't used for
//     that folder for OFF_FOR_MS.
//   - If it can't answer, the whole list is read.

import { ok, type Result } from '../contract/types';
import type { BatchRef } from './types';

export const WHOLE_EVERY_MS = 10 * 60_000;
export const OFF_FOR_MS = 6 * 60 * 60_000;
/** The shortcut can be a little behind the folder itself. This is too far. */
export const LATE_MS = 2 * 60_000;

/** `sum` is the storage's own SHA-256 of what's in the file, if it gives one. */
export type Seen = BatchRef & { sum?: string };
export interface Listing {
  /** By the storage's own file ID. */
  files: Map<string, Seen>;
  /** Where to ask from next time. Empty: read the whole list. */
  mark: string;
  wholeAt: number;
  offUntil: number;
  /** The shortcut has mentioned a file that the whole list has too. */
  proven: boolean;
  /** Files the whole list has that the shortcut hasn't mentioned yet, and when that was seen. */
  owed: Map<string, number>;
  /** Times running the shortcut couldn't answer. */
  stuck: number;
}
export type Listings = Map<string, Listing>;

/** Everything that's changed, in order. null: it's gone, or isn't a change file any more. */
export interface News { changed: [id: string, file: Seen | null][]; mark: string }

export interface Asks {
  /** Before the whole list is read for the first time: where the shortcut should start. null: there isn't one here. */
  begin(): Promise<Result<string | null>>;
  /** `mark` replaces begin's, if the storage works it out from the list. */
  all(): Promise<Result<{ files: Map<string, Seen>; mark?: string }>>;
  /** null: it can't say, so read the whole list. */
  since(mark: string, files: Map<string, Seen>): Promise<Result<News | null>>;
}

export function listingOf(all: Listings, key: string): Listing {
  let l = all.get(key);
  if (!l) all.set(key, (l = { files: new Map(), mark: '', wholeAt: 0, offUntil: 0, proven: false, owed: new Map(), stuck: 0 }));
  return l;
}

/** Not worth asking here for a while. */
function giveUp(l: Listing, now: number): void {
  l.mark = '';
  l.proven = false;
  l.stuck = 0;
  l.owed.clear();
  l.offUntil = now + OFF_FOR_MS;
}

/** Notes what the shortcut has said, and what it's late with. */
function heard(l: Listing, news: News, now: number): void {
  l.mark = news.mark;
  l.stuck = 0;
  for (const [id] of news.changed) l.owed.delete(id);
  if ([...l.owed.values()].some((since) => now - since >= LATE_MS)) {
    console.warn('Biscuit CRM: the storage’s list of what’s new leaves files out here, so the whole list is being read each time.');
    giveUp(l, now);
  }
}

const add = (files: Map<string, Seen>, news: News) => {
  for (const [id, file] of news.changed) {
    files.delete(id); // so the newest is always last
    if (file) files.set(id, file);
  }
};

/** The change files in a folder, up to date. */
export async function look(l: Listing, asks: Asks, opts: { whole?: boolean } = {}, now: number = Date.now()): Promise<Result<Map<string, Seen>>> {
  const age = now - l.wholeAt;
  if (l.mark && l.proven && !opts.whole && age >= 0 && age < WHOLE_EVERY_MS) {
    const news = await asks.since(l.mark, l.files);
    if (!news.ok) return news as Result<never>;
    if (news.value) {
      add(l.files, news.value);
      heard(l, news.value, now);
      if (l.mark) return ok(l.files);
    } else l.mark = '';
  }
  // Asked for before the list, so nothing written in between is missed.
  if (!l.mark && now >= l.offUntil) {
    const from = l.stuck < 2 ? await asks.begin() : ok(null);
    if (!from.ok) return from as Result<never>;
    if (from.value === null) giveUp(l, now); else l.mark = from.value;
    l.owed.clear();
  } else if (l.mark) {
    // It's been asked before, so it's checked: the list first, then the shortcut.
    const all = await asks.all();
    if (!all.ok) return all as Result<never>;
    const { files } = all.value, news = await asks.since(l.mark, l.files);
    if (!news.ok) return news as Result<never>;
    if (!news.value) { l.mark = ''; l.stuck++; } else {
      add(l.files, news.value);
      for (const [id, f] of files) if (l.files.get(id)?.author !== f.author && !l.owed.has(id)) l.owed.set(id, now);
      heard(l, news.value, now);
      if (l.mark && news.value.changed.some(([id, f]) => f && files.get(id)?.author === f.author)) l.proven = true;
      add(files, news.value);
    }
    l.files = files;
    l.wholeAt = now;
    return ok(files);
  }
  const all = await asks.all();
  if (!all.ok) return all as Result<never>;
  l.files = all.value.files;
  l.wholeAt = now;
  if (now >= l.offUntil && all.value.mark !== undefined) l.mark = all.value.mark;
  return ok(l.files);
}
