// packages/storage/src/winLoss.ts
//
// How answered quotes turned out: why the lost ones were lost, and how the
// business does against each competitor. Worked out when shown, never saved.

import type { Contact } from './db';
import { cleanNames, Competitor, known, LOST_WHY, LostWhy, nameKey, tidyName } from './competitors';
import { isOpenLead } from './leadScore';
import { isExpired, Quote, quoteTotals } from './quoting';

/** Answered quotes needed before a percentage means anything, as in the sales forecast. */
export const ENOUGH_ANSWERS = 10;

export interface RivalRow {
  name: string;
  notes: string;
  /** Leads you're both after now, and what they're worth. */
  open: number;
  openValue: number;
  won: number;
  lost: number;
  /** Of those lost, the ones that went to this competitor, and what they came to. */
  toThem: number;
  toThemValue: number;
}
export interface WonAndLost {
  won: number;
  lost: number;
  wonValue: number;
  lostValue: number;
  why: { why: LostWhy | null; count: number; value: number }[];
  rivals: RivalRow[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const whyOf = (q: Quote): LostWhy | null => (q.lostWhy && Object.hasOwn(LOST_WHY, q.lostWhy) ? q.lostWhy : null);

/** 7 of 9, and a percentage only once there are enough to mean something. */
export const outOf = (won: number, lost: number) => (won + lost === 0 ? 'None yet' : `${won} of ${won + lost}${won + lost >= ENOUGH_ANSWERS ? ` (${Math.round((won / (won + lost)) * 100)}%)` : ''}`);

/**
 * How answered quotes went since a date. One that ran out unanswered counts as
 * lost, as it does in the sales forecast. One that was never sent doesn't count.
 */
export function wonAndLost(quotes: Quote[], contacts: Contact[], list: Competitor[], today: string, since = ''): WonAndLost {
  const people = new Map(contacts.map((c) => [c.id, c]));
  const rows = new Map<string, RivalRow>();
  const row = (name: string) => {
    const k = nameKey(name), own = known(name, list);
    let r = rows.get(k);
    if (!r) rows.set(k, (r = { name: own ? tidyName(own.name) : tidyName(name), notes: own?.notes.trim() ?? '', open: 0, openValue: 0, won: 0, lost: 0, toThem: 0, toThemValue: 0 }));
    return r;
  };
  const out: WonAndLost = { won: 0, lost: 0, wonValue: 0, lostValue: 0, why: [], rivals: [] };
  const why = new Map<LostWhy | null, { count: number; value: number }>();
  const live = new Map<number, number>();
  /** Customers who let a quote run out: lost, unless it's sent again. */
  const quiet = new Set<number>();
  for (const q of quotes) {
    if (q.status === 'sent' && !isExpired(q, today) && q.contactId != null) live.set(q.contactId, Math.max(live.get(q.contactId) ?? 0, quoteTotals(q).net));
    const won = q.status === 'accepted' || q.status === 'converted', ranOut = q.status === 'sent' && isExpired(q, today);
    if (!won && !ranOut && q.status !== 'declined') continue;
    const on = ranOut ? q.validUntil : q.decidedOn || String(q.updatedAt || '').slice(0, 10);
    if (ranOut && q.contactId != null) quiet.add(q.contactId);
    if (since && on < since) continue;
    const value = quoteTotals(q).net;
    // One that ran out was never answered, so it has no copy of its own yet.
    const names = cleanNames(q.rivals ?? (ranOut ? people.get(q.contactId!)?.rivals : []));
    if (won) { out.won++; out.wonValue += value; for (const n of names) row(n).won++; continue; }
    out.lost++; out.lostValue += value;
    const w = whyOf(q) ?? (ranOut ? 'no_reply' : null), seen = why.get(w) ?? { count: 0, value: 0 };
    why.set(w, { count: seen.count + 1, value: r2(seen.value + value) });
    const to = w === 'competitor' || w === 'price' ? tidyName(q.lostTo) : '';
    for (const n of cleanNames([...(to ? [to] : []), ...names])) {
      const r = row(n);
      r.lost++;
      if (to && nameKey(n) === nameKey(to)) { r.toThem++; r.toThemValue = r2(r.toThemValue + value); }
    }
  }
  for (const c of contacts) {
    // Still to be won: someone with a quote to answer, or a lead who hasn't let one run out.
    if (c.isDeleted || !(live.has(c.id!) || (isOpenLead(c) && !quiet.has(c.id!)))) continue;
    for (const n of cleanNames(c.rivals)) { const r = row(n); r.open++; r.openValue = r2(r.openValue + (live.get(c.id!) ?? (Number(c.dealValue) || 0))); }
  }
  // Ones with notes show even before they've come up.
  for (const c of list) if (tidyName(c.name)) row(c.name);
  out.wonValue = r2(out.wonValue); out.lostValue = r2(out.lostValue);
  out.why = [...why].map(([w, v]) => ({ why: w, ...v })).sort((a, b) => Number(a.why === null) - Number(b.why === null) || b.count - a.count || b.value - a.value);
  out.rivals = [...rows.values()].sort((a, b) => b.won + b.lost + b.open - (a.won + a.lost + a.open) || a.name.localeCompare(b.name));
  return out;
}
