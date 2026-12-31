// packages/storage/src/leadScore.ts
//
// How warm a lead is. Hot means you're about 95% sure: they've had the price,
// said they'll order and have no objections, and just haven't bought yet. No
// number of points adds up to that, so only someone recording it, or an
// accepted quote, makes a lead hot. Points sort out warm from cold, from calls,
// quotes, past purchases and where they came from. It isn't a prediction.
// Worked out when shown and never saved, so it can't go stale and
// everyone on the team sees the same score from the same records.

import { dayHere } from './country';
import type { CallLog, Contact } from './db';
import { belongsTo, Invoice } from './invoicing';
import type { Quote } from './quoting';
import { RISK_LABEL } from './callReview';
import { ownPoints, PointKey, POINTS, ScoreBook, START, WARM } from './leadScoring';

export type Band = 'hot' | 'warm' | 'cold';
export interface Reason { points: number; text: string }
export interface LeadScore { score: number; band: Band; reasons: Reason[] }
export interface LeadRecords { calls: CallLog[]; quotes: Quote[]; invoices: Invoice[]; /** The business's own points and rules. Without it, Biscuit CRM's. */ scoring?: ScoreBook }

export const HOT = 95;
/** As far as points alone go. */
const MOST = 90;
/** A yes with no order after this long isn't 95% sure any more. */
export const YES_LASTS_DAYS = 30;
const OPEN_STAGES = new Set<string>(['Prospect', 'Lead', 'Callback', 'Procurement', 'Winback']);
const DAY = 86_400_000;

/** Only people who haven't bought yet, or are being won back. */
export const isOpenLead = (c: Pick<Contact, 'stage' | 'isDeleted'>) => !c.isDeleted && (!c.stage || OPEN_STAGES.has(c.stage));

const times = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
const daysAgo = (iso: string | undefined, now: number) => { const t = Date.parse(iso || ''); return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / DAY)); };
const ago = (d: number) => (d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`);

/** Notes typed on the customer's panel are stamped "[NOTE 2026-12-27 10:15]". */
const noteDates = (notes?: string) => [...String(notes || '').matchAll(/\[(?:NOTE|EMAIL) (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\]/g)].map(m => `${m[1]}T${m[2]}:00Z`);

export function scoreLead(c: Contact, own: LeadRecords, now = Date.now()): LeadScore {
  const reasons: Reason[] = [];
  const add = (points: number, text: string) => { if (points) reasons.push({ points, text }); };
  const mine = own.scoring?.scoring, worth = (k: PointKey) => mine?.points?.[k] ?? POINTS[k][0];
  const calls = own.calls.map(k => ({ ...k, ago: daysAgo(k.timestamp, now) })).filter((k): k is typeof k & { ago: number } => k.ago !== null).sort((a, b) => a.ago - b.ago);

  // What they've done lately.
  const spoke = calls.find(k => k.outcome === 'Spoke with DM');
  if (spoke && spoke.ago <= 30) add(worth('spoke'), `You spoke to them ${ago(spoke.ago)}`);
  const rang = calls.find(k => k.direction === 'Inbound' && k.outcome !== 'Wrong Number' && k.outcome !== 'Scam Call');
  if (rang && rang.ago <= 30) add(worth('rang'), `They rang you ${ago(rang.ago)}`);
  // What came up last time, if the call was written down (callReview.ts).
  const risks = spoke && spoke.ago <= 30 && Array.isArray(spoke.risks) ? spoke.risks.filter((r) => Object.hasOwn(RISK_LABEL, r)) : [];
  if (risks.length) add(-Math.min(20, risks.length * 7), `On your last call: ${risks.map((r) => RISK_LABEL[r].toLowerCase()).join(', ')}`);
  const sinceSpoke = calls.filter(k => k.direction === 'Outbound' && k.outcome !== 'Spoke with DM' && k.ago <= 60 && (!spoke || Date.parse(k.timestamp) > Date.parse(spoke.timestamp)));
  if (sinceSpoke.length >= 3) add(worth('noAnswer'), `${times(sinceSpoke.length, 'call')} without getting through`);

  // Their latest quote. Earlier versions don't count against them.
  const today = dayHere(now);
  const quote = own.quotes.filter(q => ['sent', 'accepted', 'declined'].includes(q.status)).sort((a, b) => String(b.sentAt || b.updatedAt || '').localeCompare(String(a.sentAt || a.updatedAt || '')))[0];
  if (quote?.status === 'accepted') add(35, `Accepted quote ${quote.number}`);
  else if (quote?.status === 'declined') add(worth('declined'), `Turned down quote ${quote.number}`);
  else if (quote && quote.validUntil && quote.validUntil < today) add(worth('ranOut'), `Quote ${quote.number} ran out without an answer`);
  else if (quote) add(worth('openQuote'), `Has quote ${quote.number} to answer`);

  // They've agreed, and haven't bought yet.
  const yes = c.saidYesAt || '', yesAgo = daysAgo(yes, now);
  const since = (iso?: string) => !!iso && Date.parse(iso) > Date.parse(yes);
  const boughtSince = own.invoices.some(i => i.status !== 'draft' && i.status !== 'void' && since(i.createdAt));
  const turnedDown = quote?.status === 'declined' && since(quote.updatedAt);
  const agreed = yesAgo !== null && !boughtSince && !turnedDown;
  const hot = quote?.status === 'accepted' || (agreed && yesAgo! <= YES_LASTS_DAYS);
  if (agreed) add(hot ? 35 : worth('lapsed'), hot ? `Said they’ll order, with no objections (${ago(yesAgo!)})` : `Said they’d order ${ago(yesAgo!)}, but hasn’t yet`);

  // Who they are.
  const bought = own.invoices.filter(i => i.status !== 'draft' && i.status !== 'void').length;
  if (bought) add(worth('bought'), `Has bought before (${times(bought, 'invoice')})`);
  const source = c.leadSource || '';
  if (source === 'Referral') add(worth('referral'), 'Someone recommended you');
  else if (source === 'Website' || source === 'Event') add(worth(source === 'Website' ? 'website' : 'event'), source === 'Website' ? 'Came through your website' : 'Met you at an event');
  if (Number(c.dealValue) > 0) add(worth('dealValue'), 'Has a deal value recorded');
  if (!c.email && !c.phone) add(worth('noContact'), 'No email or phone number');
  if (c.marketingConsent === 'opted_out') add(worth('optedOut'), 'Unsubscribed from marketing');

  // How long it's been. Imported customers have no date added, so nothing is held against them.
  const touches = [...calls.map(k => k.ago), daysAgo(quote?.sentAt, now), daysAgo(c.createdAt, now), ...noteDates(c.internalNotes).map(d => daysAgo(d, now))].filter((d): d is number => d !== null);
  const quiet = touches.length ? Math.min(...touches) : null;
  const added = daysAgo(c.createdAt, now);
  if (added !== null && added <= 7) add(worth('isNew'), `New: added ${ago(added)}`);
  if (quiet !== null && quiet > 90) add(worth('quiet90'), `Nothing for ${quiet} days`);
  else if (quiet !== null && quiet > 30) add(worth('quiet30'), `Nothing for ${quiet} days`);

  for (const r of ownPoints(c, own.scoring, now)) add(r.points, r.text);

  const points = (mine?.start ?? START) + reasons.reduce((a, r) => a + r.points, 0);
  const score = hot ? HOT : Math.max(0, Math.min(MOST, points));
  return { score, band: hot ? 'hot' : score >= (mine?.warm ?? WARM) ? 'warm' : 'cold', reasons: reasons.sort((a, b) => Math.abs(b.points) - Math.abs(a.points)) };
}

/** Scores for every open lead, by this computer's customer number. */
export function scoreLeads(contacts: Contact[], all: LeadRecords, now = Date.now()): Map<number, LeadScore> {
  const group = <T,>(rows: T[], key: (r: T) => unknown) => {
    const m = new Map<unknown, T[]>();
    for (const r of rows) { const k = key(r); if (k !== undefined && k !== null && k !== '') m.set(k, [...(m.get(k) || []), r]); }
    return m;
  };
  const calls = group(all.calls, k => k.contactId), quotes = group(all.quotes, q => q.contactId);
  const shared = group(all.invoices, i => i.contactSyncId), numbered = group(all.invoices, i => i.contactId);
  const out = new Map<number, LeadScore>();
  for (const c of contacts) {
    if (c.id === undefined || !isOpenLead(c)) continue;
    out.set(c.id, scoreLead(c, { calls: calls.get(c.id) || [], quotes: quotes.get(c.id) || [], invoices: [...new Set([...(shared.get(c.syncId) || []), ...(numbered.get(c.id) || [])])].filter(i => belongsTo(i, c as any)), scoring: all.scoring }, now));
  }
  return out;
}

/** Warmest first; people without a score keep their place at the end. */
export const byScore = (scores: Map<number, LeadScore>) => (a: Contact, b: Contact) => (scores.get(b.id!)?.score ?? -1) - (scores.get(a.id!)?.score ?? -1);
