// packages/storage/src/callBrief.ts
//
// What to know before ringing somebody: what you promised, what's open, what to
// be careful about and what to ask. Fixed rules on the records already here. No
// AI, nothing is sent anywhere, and nothing is saved.

import { locale, taxWord } from './country';
import type { BoardTask, CallLog, Contact } from './db';
import { NEXT_STEPS, planFollowUp } from './callFollowUp';
import type { Action, Scorecard } from './callReview';
import { RISK_LABEL, SALES_CARD } from './callReview';
import type { CallReview } from './callReviewStore';
import { Competitor, known } from './competitors';
import { InboxWorld, Past, pastWith } from './customerInbox';
import type { Deal } from './deals';
import { belongsTo, daysBetween, daysOverdue, Invoice, invoiceTotals, isOpen } from './invoicing';
import type { Job } from './jobs';
import { isOpenLead } from './leadScore';
import { isExpired, Quote, quoteTotals } from './quoting';
import { needsCall } from './surveyStore';
import { home } from './homeCurrency';

export interface BriefRecords extends InboxWorld {
  calls: CallLog[];
  quotes: Quote[];
  invoices: Invoice[];
  jobs: Job[];
  tasks: BoardTask[];
  deals: Deal[];
  /** Only the ones this person may read (callReviewStore.ts). */
  reviews: CallReview[];
  competitors: Competitor[];
}
/** What this person has the screens for. */
export interface Sees { money: boolean; quotes: boolean; jobs: boolean }

export interface Brief {
  /** One line on who they are to the business. */
  who: string;
  careful: string[];
  /** From the last call that was written down, and tasks about them still to do. */
  promised: { us: string[]; them: string[] };
  open: string[];
  ask: string[];
  /** What they've said and done, newest first. */
  past: Past[];
}

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const uk = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d\d-\d\d/.test(s) && !Number.isNaN(Date.parse(s));
const ago = (d: string, today: string) => { const n = daysBetween(d.slice(0, 10), today); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v.filter(Boolean) : []);
const short = (s: unknown, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const MOST = 6, QUESTIONS = 4;
/** What each worry on the last call calls for. */
const AFTER: Record<string, string> = {
  price: 'Is it the price itself, or whether it’s worth it?',
  decider: 'Besides you, who else needs to be happy with this?',
  objection: 'Last time you weren’t sure. What would you need to see?',
  delay: 'What would have to change for now to be the right time?',
  competitor: 'How are we comparing with the others you’re talking to?',
  nonext: 'What’s the best next step, and when?',
};
/** Things worth finding out once from anyone who hasn't bought yet. */
const FIND_OUT = ['needs', 'budget', 'decision'];

export function callBrief(c: Contact, r: BriefRecords, sees: Sees, today: string, card: Pick<Scorecard, 'criteria'> = SALES_CARD): Brief {
  const id = c.id!, mine = <T extends { contactId?: number }>(rows: T[]) => rows.filter((x) => x.contactId === id);
  const careful: string[] = [], open: string[] = [], ask: string[] = [];

  const invoices = sees.money ? r.invoices.filter((i) => belongsTo(i, c as { id?: number; syncId?: string })) : [];
  const late = invoices.filter((i) => isOpen(i) && daysOverdue(i, today) > 0), quotes = sees.quotes ? mine(r.quotes) : [];
  const bought = c.stage === 'Customer Service' || c.stage === 'Sales' || c.stage === 'Logistics' || invoices.some((i) => i.status !== 'draft' && i.status !== 'void');
  const who = [bought ? 'Customer' : c.stage === 'Winback' ? 'Being won back' : 'Hasn’t bought yet', isDay(c.createdAt) ? `added ${ago(c.createdAt, today)}` : '', c.accountManager ? `with ${c.accountManager}` : 'nobody looks after them', c.leadSource ? `came from ${short(c.leadSource, 40)}` : ''].filter(Boolean).join(', ');

  // Problems first: nobody wants to be sold to while something's wrong.
  const tickets = mine(r.tickets).filter((t) => t.status !== 'Resolved');
  for (const t of tickets) careful.push(`${t.type === 'Complaint' ? 'Open complaint' : 'Open ticket'} ${t.ticketNumber}, ${ago(t.openedAt, today)}: ${short(t.description)}`);
  if (tickets.length) ask.push('Start with their problem: is it sorted out yet?');
  const invited = new Set(mine(r.invites).map((i) => i.id)), low = r.responses.filter((x) => invited.has(x.id) && needsCall(x));
  for (const s of low) careful.push(`Scored you ${s.score} out of 5, and nobody’s followed it up`);
  if (late.length) careful.push(`Owes ${gbp(late.reduce((t, i) => t + invoiceTotals(i).balance * i.fxRate, 0))} that’s overdue, the oldest by ${Math.max(...late.map((i) => daysOverdue(i, today)))} days`);
  if (sees.money && c.creditHold) careful.push('On credit hold');

  const calls = mine(r.calls).filter((k) => isDay(k.timestamp)).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), spoke = calls.find((k) => k.outcome === 'Spoke with DM');
  const risks = list(spoke?.risks).filter((k) => Object.hasOwn(RISK_LABEL, k));
  if (risks.length) careful.push(`On your last call, ${ago(spoke!.timestamp, today)}: ${risks.map((k) => RISK_LABEL[k].toLowerCase()).join(', ')}`);
  const missed = calls.findIndex((k) => k.outcome === 'Spoke with DM' || k.direction === 'Inbound'), tries = missed < 0 ? calls.length : missed;
  if (tries >= 3) careful.push(`${tries} calls in a row without getting through. Try another time of day, or email`);
  for (const name of list(c.rivals).filter((x) => typeof x === 'string')) { const k = known(name, r.competitors); careful.push(`Also talking to ${name}${k?.notes ? `: ${short(k.notes, 300)}` : ''}`); }

  // What was promised, unless it's already become a task, which is listed instead.
  const reviews = mine(r.reviews).sort((a, b) => b.at.localeCompare(a.at)), last = reviews[0];
  const said = (by: Action['by']) => list(last?.actions).filter((a) => a.by === by && !a.taskId).map((a) => short(a.text));
  // Tasks don't say who they're about, so only the exact titles Biscuit gives follow-ups count: "Jo" isn't "Billy Jo".
  const titles = new Set(NEXT_STEPS.flatMap((n) => planFollowUp(c, n.value, { today, assignee: '' }).task?.title ?? []));
  const doing = r.tasks.filter((t) => t.status !== 'Done' && (titles.has(t.title) || list(last?.actions).some((a) => a.taskId === t.id)));
  const promised = {
    us: [...doing.map((t) => `${short(t.title)}${isDay(t.dueDate) ? `, ${t.dueDate < today ? 'was due' : 'due'} ${uk(t.dueDate)}` : ''}${t.assignee ? ` (${t.assignee})` : ''}`), ...said('us')].slice(0, MOST),
    them: said('them').slice(0, MOST),
  };

  for (const q of quotes.filter((x) => x.status === 'sent')) {
    const gone = isExpired(q, today);
    open.push(`Quote ${q.number}, ${gbp(quoteTotals(q).net)} before ${taxWord()}, ${gone ? `ran out on ${uk(q.validUntil)} with no answer` : `sent ${isDay(q.sentAt) ? ago(q.sentAt, today) : 'already'}, good until ${uk(q.validUntil)}`}`);
    ask.push(gone ? `Would they like quote ${q.number} again?` : `What did they think of quote ${q.number}?`);
  }
  for (const q of quotes.filter((x) => x.status === 'accepted' && !x.convertedTo)) open.push(`Said yes to ${q.number}, and it isn’t an order, job or invoice yet`);
  for (const d of mine(r.deals).filter((x) => x.state === 'open')) open.push(`${short(d.title, 80)}${d.value && sees.quotes ? `, ${gbp(d.value)}` : ''}${d.expected ? `, expected ${uk(d.expected)}` : ''}${d.next ? `. Next: ${short(d.next)}` : ''}`);
  if (sees.jobs) for (const j of mine(r.jobs).filter((x) => (x.status === 'booked' || x.status === 'started') && x.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 2)) open.push(`${short(j.title, 80)} booked for ${uk(j.date)}${j.employeeName ? ` with ${j.employeeName}` : ''}`);
  for (const e of mine(r.enquiries).filter((x) => x.booking && !x.booking.cancelledAt && x.booking.start.slice(0, 10) >= today)) open.push(`Meeting booked for ${uk(e.booking!.start)}`);
  for (const e of mine(r.enquiries).filter((x) => x.status === 'new' && !x.booking && !list(x.said).some((s) => s.from === 'us'))) open.push(`Enquiry from ${ago(e.receivedAt, today)} with no reply: ${short(list(e.answers).find((a) => a.key === 'message')?.value || (e.via && list(e.said).at(-1)?.text) || e.formName)}`);
  for (const p of mine(r.portal).filter((x) => x.state === 'new')) open.push(`Answered in their portal ${ago(p.at, today)}, waiting for you in the Customer inbox`);

  for (const k of risks) if (AFTER[k]) ask.push(AFTER[k]);
  if (isOpenLead(c)) {
    // Any earlier call will do: nobody likes being asked twice.
    const asked = new Set(reviews.flatMap((x) => x.marks.filter((m) => m.result === 'yes').map((m) => m.id)));
    // Only known once a call's been written down. Before that, just ask what they need.
    for (const k of card.criteria) if (reviews.length ? FIND_OUT.includes(k.id) && !asked.has(k.id) : k.id === 'needs' && !spoke) ask.push(k.tip.replace(/^“|”$/g, ''));
  }
  if (!c.email) ask.push('What’s the best email address for them? There isn’t one here.');

  // A transcript added by hand has no entry in the call log.
  const past = [...pastWith(id, r), ...reviews.filter((x) => x.callLogId == null).map((x) => ({ at: x.at, what: `Call with ${x.employeeName}`, text: x.summary }))].sort((a, b) => b.at.localeCompare(a.at));
  return { who, careful, promised, open: open.slice(0, MOST + 2), ask: [...new Set(ask)].slice(0, QUESTIONS), past: past.slice(0, 5).map((p) => ({ ...p, text: short(p.text, 220) })) };
}
