// packages/storage/src/briefing.ts
//
// What needs somebody's attention across the business, why, and what to do
// about it. Plain rules on the same records as the dashboards: no AI, nothing
// is sent anywhere, and nothing is changed. It only ever suggests.

import { taxWord } from './country';
import type { Records } from './dashboards';
import { due } from './documents';
import { gbp } from './dashboards';
import { bankBalance } from './cashFlow';
import { daysBetween, daysOverdue, invoiceTotals, isOpen } from './invoicing';
import { isProjectBoard, projects } from './portfolio';
import { isExpired, quoteTotals } from './quoting';
import { available, needsReorder } from './stock';
import { isWaiting, nextClock, showDue, standing } from './ticketTargets';
import { firstWords, stageOf } from './socialPosts';
import { dueOn, isLate } from './workBoards';
import { loadOf, planWorkload } from './workload';

export type Area = 'invoices' | 'quotes' | 'stock' | 'boards' | 'jobs' | 'team' | 'tickets' | 'bank' | 'documents' | 'social';
export interface Point {
  /** The same thing keeps the same ID from day to day, so it can be put off. */
  id: string;
  area: Area;
  /** now: it's gone wrong already. soon: it will if nobody does anything. */
  level: 'now' | 'soon';
  what: string;
  why: string;
  next: string;
  /** Bigger comes first within its level and area. */
  size: number;
}
export const AREA_LABEL: Record<Area, string> = { invoices: 'Invoices', quotes: 'Quotes', stock: 'Stock', boards: 'Boards', jobs: 'Jobs', team: 'Team', tickets: 'Customer tickets', bank: 'Bank', documents: 'Documents', social: 'Social posts' };
const ORDER: Area[] = ['bank', 'invoices', 'tickets', 'boards', 'jobs', 'stock', 'quotes', 'documents', 'social', 'team'];

export const QUOTE_QUIET = 14, QUOTE_ENDING = 5, DRAFT_OLD = 7, TICKET_OLD = 7;
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const day = (s: unknown) => String(s ?? '').slice(0, 10);
const isDay = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s);
const uk = (d: string) => d.split('-').reverse().join('/');
const and = (list: string[], max = 3) => (list.length > max ? `${list.slice(0, max).join(', ')} and ${list.length - max} more` : list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');

/** `money` leaves out what only people who see the business's money should. */
export function briefing(r: Records, today: string, money: boolean, now = Date.now()): Point[] {
  const out: Point[] = [], add = (p: Point) => void out.push(p);

  if (money) {
    const bank = r.ledger.length ? bankBalance(r.ledger, today) : 0;
    if (bank < 0) add({ id: 'bank', area: 'bank', level: 'now', what: `The ledger says the bank is ${gbp(-bank)} overdrawn`, why: 'It goes by what’s been recorded, so money in may be missing.', next: 'Import a bank statement, then look at the cash-flow forecast.', size: -bank });

    const by = new Map<string, { name: string; owed: number; oldest: number; count: number }>();
    for (const i of r.invoices) {
      const late = isOpen(i) ? daysOverdue(i, today) : 0;
      if (late > 0) { const k = String(i.contactSyncId || i.contactId || i.customerName), had = by.get(k) ?? { name: i.customerName, owed: 0, oldest: 0, count: 0 }; by.set(k, { ...had, owed: had.owed + invoiceTotals(i).balance * i.fxRate, oldest: Math.max(had.oldest, late), count: had.count + 1 }); }
    }
    for (const [k, c] of by) add({ id: `owed:${k}`, area: 'invoices', level: 'now', what: `${c.name} owes ${gbp(c.owed)}`, why: `${c.count === 1 ? 'One invoice is' : `${c.count} invoices are`} overdue, ${c.count === 1 ? 'by' : 'the oldest by'} ${days(c.oldest)}.`, next: c.oldest > 30 ? 'Ring them, and think about holding new orders until it’s paid.' : c.oldest > 7 ? 'Ring them and agree a date.' : 'Send a reminder.', size: c.owed });
    const drafts = r.invoices.filter((i) => i.status === 'draft' && isDay(day(i.createdAt)) && daysBetween(day(i.createdAt), today) >= DRAFT_OLD);
    if (drafts.length) add({ id: 'drafts', area: 'invoices', level: 'soon', what: `${drafts.length === 1 ? 'An invoice has' : `${drafts.length} invoices have`} never been sent`, why: `For ${and([...new Set(drafts.map((i) => i.customerName))])}, in draft for a week or more.`, next: 'Send or delete them. Nobody pays an invoice they haven’t had.', size: drafts.length });
  }

  for (const q of r.quotes) {
    const worth = money ? `, worth ${gbp(quoteTotals(q).net)} before ${taxWord()}` : '', size = quoteTotals(q).net;
    if (q.status === 'accepted' && !q.convertedTo && isDay(day(q.decidedOn)) && daysBetween(day(q.decidedOn), today) >= 3) add({ id: `yes:${q.id}`, area: 'quotes', level: 'now', what: `${q.customerName} said yes to ${q.number}, and nothing’s happened`, why: `Accepted ${days(daysBetween(day(q.decidedOn), today))} ago${worth}. There’s no order, job or invoice.`, next: 'Turn it into an order, a job or an invoice.', size });
    if (q.status !== 'sent' || isExpired(q, today)) continue;
    const left = isDay(day(q.validUntil)) ? daysBetween(today, day(q.validUntil)) : Infinity, quiet = isDay(day(q.sentAt)) ? daysBetween(day(q.sentAt), today) : 0;
    // A quote sent today for three days isn't being ignored yet.
    if (left <= QUOTE_ENDING && quiet >= 2) add({ id: `ending:${q.id}`, area: 'quotes', level: 'soon', what: `${q.customerName} hasn’t answered ${q.number}`, why: `It runs out ${left ? `in ${days(left)}` : 'today'}${worth}.`, next: 'Ring them before it does.', size });
    else if (quiet >= QUOTE_QUIET) add({ id: `quiet:${q.id}`, area: 'quotes', level: 'soon', what: `${q.customerName} has gone quiet on ${q.number}`, why: `Sent ${days(quiet)} ago with no answer${worth}.`, next: 'Ring and ask what’s holding them up.', size });
  }

  for (const t of r.tickets) {
    if (t.status === 'Resolved') continue;
    const s = standing(t, r.targets, r.pattern.bankHolidays, now), c = s && nextClock(s), who = t.company || t.customerName, open = isDay(day(t.openedAt)) ? daysBetween(day(t.openedAt), today) : 0;
    if (c?.mark === 'late') add({ id: `ticket:${t.id}`, area: 'tickets', level: 'now', what: `${who} is waiting for ${c.what === 'reply' ? 'a reply' : 'their problem to be sorted out'}`, why: `${t.priority} ticket, due ${showDue(c.due, now)}. ${t.assignedTo ? `${t.assignedTo} has it.` : 'Nobody has it.'}`, next: t.assignedTo ? `Ask ${t.assignedTo} what’s in the way.` : 'Give it to someone.', size: now - c.due });
    else if (!s && open >= TICKET_OLD && !isWaiting(t)) add({ id: `ticket:${t.id}`, area: 'tickets', level: 'soon', what: `${who}’s ticket has been open ${days(open)}`, why: `${t.priority} priority. ${t.assignedTo ? `${t.assignedTo} has it.` : 'Nobody has it.'}`, next: t.assignedTo ? `Ask ${t.assignedTo} what’s in the way.` : 'Give it to someone.', size: open });
  }

  for (const p of projects(r.boards, today)) if (p.health === 'attention') add({ id: `project:${p.item.id}`, area: 'boards', level: 'now', what: `${p.item.name} needs attention`, why: `${p.why.join(', ')}, on ${p.board.name}.`, next: p.person ? `Ask ${p.person.name} what would get it back on track.` : 'Give it to someone: nobody’s down for it.', size: 1e6 + p.why.length });
  for (const { board, items } of r.boards) {
    if (isProjectBoard(board)) continue;
    const late = items.filter((i) => isLate(board, i, today));
    if (late.length) add({ id: `board:${board.id}`, area: 'boards', level: 'now', what: late.length === 1 ? `${late[0].name} is late` : `${late.length} late on ${board.name}`, why: late.length === 1 ? `On ${board.name}, due ${uk(dueOn(board, late[0])!)}.` : `${and(late.map((i) => i.name))}.`, next: late.length === 1 ? 'Finish it, or give it a date you can keep.' : 'Finish them, or give them dates you can keep.', size: late.length });
  }

  const jobs = r.jobs.filter((j) => (j.status === 'booked' || j.status === 'started') && j.date < today);
  if (jobs.length) add({ id: 'jobs', area: 'jobs', level: 'now', what: `${jobs.length === 1 ? 'A job from an earlier day isn’t' : `${jobs.length} jobs from earlier days aren’t`} finished`, why: `${and(jobs.map((j) => `${j.customerName} on ${uk(j.date)}`))}.`, next: 'Mark them done so they can be invoiced, or book them again.', size: jobs.length });

  const low = r.stock.filter(needsReorder), gone = low.filter((s) => available(s) <= 0), running = low.filter((s) => available(s) > 0);
  if (gone.length) add({ id: 'stock-out', area: 'stock', level: 'now', what: `${gone.length === 1 ? `${gone[0].name} has` : `${gone.length} things have`} run out`, why: gone.length === 1 ? 'There’s none left that isn’t promised to someone.' : `${and(gone.map((s) => s.name))}. There’s none left that isn’t promised to someone.`, next: 'Order more, and tell anyone who’s waiting.', size: gone.length });
  if (running.length) add({ id: 'stock-low', area: 'stock', level: 'soon', what: `${running.length === 1 ? `${running[0].name} is` : `${running.length} things are`} running low`, why: running.length === 1 ? `${available(running[0])} left that ${available(running[0]) === 1 ? 'isn’t' : 'aren’t'} promised to someone.` : `${and(running.map((s) => `${s.name} (${available(s)} left)`))}.`, next: 'Order more.', size: running.length });

  const here = new Date(now), clock = `${today}T${String(here.getHours()).padStart(2, '0')}:${String(here.getMinutes()).padStart(2, '0')}`;
  for (const p of r.posts ?? []) {
    const s = stageOf(p, clock);
    if (s === 'late' || s === 'today') add({ id: `post:${p.id}:${p.day}`, area: 'social', level: s === 'late' ? 'now' : 'soon', what: `A social post ${s === 'late' ? 'should have gone out' : 'is due today'}`, why: `“${firstWords(p)}” was planned for ${uk(p.day)}${p.time ? ` at ${p.time}` : ''}.`, next: p.ready ? 'Post it, then say it’s posted.' : 'Finish it and check it, or move it to another day.', size: -daysBetween(today, p.day) });
  }
  for (const d of r.documents ?? []) {
    const when = due(d, today);
    if (when) add({ id: `doc:${d.id}:${d.reviewOn}`, area: 'documents', level: when, what: `${d.title} ${when === 'now' ? 'needs' : 'will soon need'} looking at`, why: `${d.aboutName ? `For ${d.aboutName}. ` : ''}Its date ${when === 'now' ? 'was' : 'is'} ${uk(d.reviewOn!)}.`, next: 'Renew or check it, then give it a new date.', size: -daysBetween(today, d.reviewOn!) });
  }

  for (const p of planWorkload(r.team, r.work, r.leave, r.pattern, today, 3)) {
    const over = p.weeks.map((w, n) => ({ w, n })).find(({ w }) => loadOf(w) === 'over');
    if (!over) continue;
    const { w, n } = over;
    add({ id: `load:${(p.person as { syncId?: string }).syncId ?? p.person.id}`, area: 'team', level: n ? 'soon' : 'now', what: `${p.person.name} has too much on`, why: `${w.booked} hours of work in ${n === 0 ? 'what’s left of this week' : n === 1 ? 'next week' : 'the week after next'}, with ${w.capacity} hours to do it in.`, next: 'Move something to someone with room, or change a date.', size: w.booked - w.capacity });
  }
  return out.sort((a, b) => Number(a.level === 'soon') - Number(b.level === 'soon') || ORDER.indexOf(a.area) - ORDER.indexOf(b.area) || b.size - a.size || a.id.localeCompare(b.id));
}

// ------------------------------------------------------------- putting it off

export const OFF_KEY = 'biscuit_briefing_later', OFF_DAYS = 7;
/** Until when each one is put off, on this computer. */
export const cleanLater = (raw: unknown): Record<string, string> => Object.fromEntries(Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}).filter(([, d]) => typeof d === 'string' && isDay(d)));
/** Put off until its day comes round. Anything already back is forgotten. */
export const putOff = (later: Record<string, string>, id: string, today: string): Record<string, string> => ({ ...Object.fromEntries(Object.entries(later).filter(([, d]) => d > today)), [id]: new Date(Date.parse(today) + OFF_DAYS * 86400000).toISOString().slice(0, 10) });
export const isOff = (later: Record<string, string>, id: string, today: string) => Object.hasOwn(later, id) && later[id] > today;

/** To paste into an email or print. */
export function briefingText(points: Point[], today: string): string {
  const part = (title: string, list: Point[]) => (list.length ? [title, ...list.map((p) => `- ${p.what}. ${p.why} ${p.next}`), ''] : []);
  return [`What needs attention, ${uk(today)}`, '', ...(points.length ? [...part('Now', points.filter((p) => p.level === 'now')), ...part('Soon', points.filter((p) => p.level === 'soon'))] : ['Nothing.'])].join('\n').trim();
}
