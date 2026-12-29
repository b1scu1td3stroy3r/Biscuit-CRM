// packages/storage/src/dashboards.ts
//
// Dashboards people put together from tiles. Every figure comes from the same
// function as the screen it's about, so the two can't disagree. Rules only.
//
// Which tiles are on a dashboard is kept in settings on this computer, and in
// its backups. The figures themselves are never saved.

import { locale, taxWord } from './country';
import type { Doc } from './documents';
import type { SocialPost } from './socialPosts';
import type { CustomerTicket, EmployeeProfile, InventoryItem, JournalEntry, LeaveRequest } from './db';
import { bankBalance } from './cashFlow';
import { agedDebtors, invoiceTotals, isOpen, daysOverdue } from './invoicing';
import { ledgerStatements } from './ledger';
import { projects } from './portfolio';
import { liveEntries } from './postings';
import { isExpired } from './quoting';
import { ForecastRecords, salesForecast } from './salesForecast';
import { moneySummary } from './simpleView';
import { needsReorder, available } from './stock';
import { nextClock, results, share, showDue, standing, TicketTargets } from './ticketTargets';
import { Pattern, planWorkload, Work } from './workload';
import { isLinkType } from './boardLinks';
import { addsUp } from './boardSums';
import { Field, isDone, isLate, Ref, showValue, summarise, WorkBoard, WorkItem } from './workBoards';
import { home } from './homeCurrency';

export const DASH_KEY = 'biscuit_dashboards';

export interface Records extends ForecastRecords {
  ledger: JournalEntry[];
  stock: InventoryItem[];
  tickets: CustomerTicket[];
  boards: { board: WorkBoard; items: WorkItem[] }[];
  /** The people this person manages, and themselves. */
  team: EmployeeProfile[];
  leave: LeaveRequest[];
  work: Work[];
  pattern: Pattern;
  targets?: TicketTargets;
  documents?: Doc[];
  /** Who to ask, if what things cost is hidden from this person. */
  costsWith?: string;
  /** Who to ask, if the books are in a folder this person can't open. The ledger is empty then. */
  booksWith?: string;
  /** Only for people who do the marketing. */
  posts?: SocialPost[];
}

export interface Row { label: string; value: number; text: string }
export type Shown =
  | { kind: 'figure'; text: string; note?: string; warn?: boolean }
  | { kind: 'columns' | 'bars'; rows: Row[]; note?: string }
  | { kind: 'list'; rows: { label: string; text: string }[]; more: number; empty: string };

export type Group = 'Money' | 'Stock' | 'Delivery' | 'Team' | 'Customers';
export interface TileKind { id: string; name: string; group: Group; /** Only for people who can see the business's money. */ money?: boolean; show: (r: Records, today: string) => Shown }

const r2 = (n: number) => Math.round(n * 100) / 100;
export const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const addMonth = (m: string, n: number) => { const [y, x] = m.split('-').map(Number); return new Date(Date.UTC(y, x - 1 + n, 1)).toISOString().slice(0, 7); };
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'short', year: '2-digit', timeZone: 'UTC' });
const uk = (d: string) => d.split('-').reverse().join('/');
/** The last twelve months, this one included. */
const year = (today: string) => Array.from({ length: 12 }, (_, n) => addMonth(today.slice(0, 7), n - 11));
const issued = (r: Records) => r.invoices.filter((i) => i.status !== 'draft' && i.status !== 'void');
const billedOn = (i: Records['invoices'][number]) => String(i.issueDate || i.createdAt).slice(0, 10);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TOP = 6;
/** Never £0: nobody could tell it from a business with nothing in the bank. */
const fromBooks = (show: TileKind['show']): TileKind['show'] => (r, today) => (r.booksWith ? { kind: 'figure', text: 'In Money', note: `This comes from the books. Ask ${r.booksWith}.` } : show(r, today));
const list = (rows: { label: string; text: string }[], empty: string): Shown => ({ kind: 'list', rows: rows.slice(0, TOP), more: Math.max(0, rows.length - TOP), empty });
const biggest = (by: Map<string, number>, text: (n: number) => string, note?: string): Shown => ({ kind: 'bars', note, rows: [...by].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP).map(([label, value]) => ({ label, value: r2(value), text: text(value) })) });

export const TILES: TileKind[] = [
  { id: 'invoiced', name: 'Invoiced this month', group: 'Money', money: true, show: (r, today) => {
    const m = today.slice(0, 7), last = addMonth(m, -1), total = (x: string) => issued(r).filter((i) => billedOn(i).slice(0, 7) === x).reduce((a, i) => a + invoiceTotals(i).netGBP, 0);
    return { kind: 'figure', text: gbp(total(m)), note: `Before ${taxWord()}. All of last month: ${gbp(total(last))}.` };
  } },
  { id: 'profit', name: 'Profit this tax year', group: 'Money', money: true, show: fromBooks((r, today) => { const s = moneySummary(r.invoices, r.ledger, today); return { kind: 'figure', text: gbp(s.profit), note: `Before tax, since ${uk(s.taxYearFrom)}, from the ledger.`, warn: s.profit < 0 }; }) },
  { id: 'owed', name: 'Owed to you', group: 'Money', money: true, show: (r, today) => { const a = agedDebtors(r.invoices, today), late = r2(a.total - a.current); return { kind: 'figure', text: gbp(a.total), note: late ? `${gbp(late)} is overdue.` : 'None of it is overdue.', warn: late > 0 }; } },
  { id: 'bank', name: 'In the bank', group: 'Money', money: true, show: fromBooks((r, today) => { const b = bankBalance(r.ledger, today); return { kind: 'figure', text: gbp(b), note: 'According to the ledger. Your bank has the final say.', warn: b < 0 }; }) },
  { id: 'forecast', name: 'Sales still to come this month', group: 'Money', money: true, show: (r, today) => { const m = salesForecast(r, today).months[0]; return { kind: 'figure', text: gbp(m.agreed), note: `Agreed and not invoiced yet. At most ${gbp(m.most)} if every open quote is accepted.` }; } },
  { id: 'sales-months', name: 'Invoiced each month', group: 'Money', money: true, show: (r, today) => ({ kind: 'columns', note: `Before ${taxWord()}.`, rows: year(today).map((m) => { const v = r2(issued(r).filter((i) => billedOn(i).slice(0, 7) === m).reduce((a, i) => a + invoiceTotals(i).netGBP, 0)); return { label: monthName(m), value: v, text: gbp(v) }; }) }) },
  { id: 'profit-months', name: 'Profit each month', group: 'Money', money: true, show: fromBooks((r, today) => {
    // Opening balances aren't trading, though they only touch the balance sheet anyway.
    const live = liveEntries(r.ledger).filter((e) => e.entryDate <= today);
    return { kind: 'columns', note: 'Before tax, from the ledger.', rows: year(today).map((m) => { const v = ledgerStatements(live.filter((e) => e.entryDate.slice(0, 7) === m)).netProfit; return { label: monthName(m), value: v, text: gbp(v) }; }) };
  }) },
  { id: 'best-customers', name: 'Biggest customers', group: 'Money', money: true, show: (r, today) => {
    const from = `${addMonth(today.slice(0, 7), -11)}-01`, by = new Map<string, number>();
    for (const i of issued(r)) if (billedOn(i) >= from && billedOn(i) <= today) by.set(i.customerName, (by.get(i.customerName) ?? 0) + invoiceTotals(i).netGBP);
    return biggest(by, gbp, `Invoiced in the last 12 months, before ${taxWord()}.`);
  } },
  { id: 'overdue', name: 'Overdue invoices', group: 'Money', money: true, show: (r, today) => list(r.invoices.filter((i) => isOpen(i) && daysOverdue(i, today) > 0).sort((a, b) => daysOverdue(b, today) - daysOverdue(a, today)).map((i) => ({ label: i.customerName, text: `${gbp(invoiceTotals(i).balance * i.fxRate)}, ${plural(daysOverdue(i, today), 'day')} late` })), 'Nobody’s late paying.') },

  { id: 'stock-value', name: 'Stock on the shelf', group: 'Stock', money: true, show: (r) => {
    if (r.costsWith) return { kind: 'figure', text: 'Hidden', note: `What things cost is hidden from you. Ask ${r.costsWith}.` };
    const none = r.stock.filter((s) => s.onHand > 0 && !(Number(s.unitCost) > 0)).length;
    return { kind: 'figure', text: gbp(r.stock.reduce((a, s) => a + Math.max(0, s.onHand) * (Number(s.unitCost) || 0), 0)), note: none ? `At cost. ${plural(none, 'item')} left out, with no cost recorded.` : 'At cost.' };
  } },
  { id: 'reorder', name: 'Stock to reorder', group: 'Stock', show: (r) => list(r.stock.filter(needsReorder).sort((a, b) => available(a) - available(b)).map((s) => ({ label: s.name, text: `${available(s)} left` })), 'Nothing’s running low.') },

  { id: 'boards', name: 'How each board is going', group: 'Delivery', show: (r, today) => ({ kind: 'bars', note: 'How much is finished.', rows: r.boards.filter(({ board, items }) => items.length && board.fields.some((f) => f.options?.some((o) => o.done))).slice(0, 8).map(({ board, items }) => { const s = summarise(board, items, today), p = Math.round((s.done / s.items) * 100); return { label: board.name, value: p, text: `${p}%${s.late ? `, ${s.late} late` : ''}` }; }) }) },
  { id: 'projects', name: 'Projects needing attention', group: 'Delivery', show: (r, today) => list(projects(r.boards, today).filter((p) => p.health === 'attention').map((p) => ({ label: p.item.name, text: p.why[0] })), 'Every project’s fine.') },
  { id: 'late-items', name: 'Late on boards', group: 'Delivery', show: (r, today) => list(r.boards.flatMap(({ board, items }) => { const f = board.fields.find((x) => x.deadline); return f ? items.filter((i) => isLate(board, i, today)).map((i) => ({ due: String(i.values[f.id]), label: i.name, text: `${board.name}, due ${uk(String(i.values[f.id]))}` })) : []; }).sort((a, b) => a.due.localeCompare(b.due)), 'Nothing’s late.') },
  { id: 'jobs-week', name: 'Jobs in the next 7 days', group: 'Delivery', show: (r, today) => {
    const to = new Date(Date.parse(today) + 6 * 86400000).toISOString().slice(0, 10), open = r.jobs.filter((j) => j.status === 'booked' || j.status === 'started');
    const late = open.filter((j) => j.date < today).length;
    return { kind: 'figure', text: String(open.filter((j) => j.date >= today && j.date <= to).length), note: late ? `${plural(late, 'earlier job')} not finished.` : 'No earlier ones left unfinished.', warn: late > 0 };
  } },

  { id: 'capacity', name: 'How full the team is', group: 'Team', show: (r, today) => {
    const rows = planWorkload(r.team, r.work, r.leave, r.pattern, today, 4), out = new Set(rows.flatMap((p) => p.unplanned)).size;
    // The rest of this week is often a day or two, so it starts with next week.
    return { kind: 'bars', note: `The three weeks from Monday.${out ? ` ${plural(out, 'piece')} of work not counted, with no hours or date.` : ''}`, rows: rows.map((p) => { const cap = p.weeks.slice(1).reduce((a, w) => a + w.capacity, 0), b = p.weeks.slice(1).reduce((a, w) => a + w.booked, 0); return { label: p.person.name, value: cap ? Math.round((b / cap) * 100) : b ? 100 : 0, text: cap ? `${Math.round((b / cap) * 100)}%` : b ? 'Off, with work booked' : 'Off' }; }).sort((a, b) => b.value - a.value).slice(0, 10) };
  } },

  { id: 'tickets', name: 'Open customer tickets', group: 'Customers', show: (r) => { const open = r.tickets.filter((t) => t.status !== 'Resolved'), urgent = open.filter((t) => t.priority === 'Urgent').length; return { kind: 'figure', text: String(open.length), note: urgent ? `${urgent} urgent.` : 'None urgent.', warn: urgent > 0 }; } },
  { id: 'ticket-targets', name: 'Tickets sorted out in time', group: 'Customers', show: (r) => {
    if (!r.targets) return { kind: 'figure', text: 'No targets', note: 'A director can set them in Management → Business set-up.' };
    const x = results(r.tickets, r.targets, r.pattern.bankHolidays), a = share(x.reply), f = share(x.fix);
    return { kind: 'figure', text: f === null ? 'None due yet' : `${f}%`, note: `Last 30 days. ${a === null ? 'No replies due yet' : `${a}% answered in time`}. ${x.late ? `${x.late} late now.` : 'None late now.'}`, warn: x.late > 0 };
  } },
  { id: 'late-tickets', name: 'Late tickets', group: 'Customers', show: (r) => list(r.tickets.filter((t) => t.status !== 'Resolved').flatMap((t) => { const s = standing(t, r.targets, r.pattern.bankHolidays), c = s && nextClock(s); return c?.mark === 'late' ? [{ due: c.due, label: t.company || t.customerName, text: `${t.assignedTo || 'Nobody has it'}, due ${showDue(c.due)}` }] : []; }).sort((a, b) => a.due - b.due), r.targets ? 'Nothing’s late.' : 'No targets set.') },
  { id: 'oldest-tickets', name: 'Tickets waiting longest', group: 'Customers', show: (r, today) => list(r.tickets.filter((t) => t.status !== 'Resolved').sort((a, b) => a.openedAt.localeCompare(b.openedAt)).map((t) => ({ label: t.customerName, text: `${t.type}, ${plural(Math.max(0, Math.round((Date.parse(today) - Date.parse(t.openedAt.slice(0, 10))) / 86400000)), 'day')}` })), 'Nobody’s waiting.') },
  { id: 'quotes', name: 'Quotes waiting for an answer', group: 'Customers', show: (r, today) => { const f = salesForecast(r, today), open = r.quotes.filter((q) => q.status === 'sent' && !isExpired(q, today)).length; return { kind: 'figure', text: String(open), note: f.rate ? `${Math.round((f.rate.accepted / f.rate.answered) * 100)}% of the ${f.rate.answered} answered in the last year were accepted.` : 'Not enough answered yet to say how many come off.' }; } },
];
export const tileKind = (id: string) => TILES.find((t) => t.id === id);

// ------------------------------------------------- charts made from a board

/** A chart of a board: its items split by a choice or a person, counted or added up. */
export interface BoardChart { boardId: string; by: string; /** The column to add up. Without one, items are counted. */ sum?: string; open?: boolean }
export type Tile = { id: string; kind: string } | { id: string; chart: BoardChart };
export interface Dashboard { id: string; name: string; tiles: Tile[] }

export const splitFields = (b: Pick<WorkBoard, 'fields'>) => b.fields.filter((f) => f.type === 'status' || f.type === 'person' || f.type === 'customer' || f.type === 'item' || isLinkType(f.type));
export const sumFields = (b: Pick<WorkBoard, 'fields'>) => b.fields.filter((f) => (f.type === 'number' || f.type === 'money' || f.type === 'hours') && addsUp(f));

/** Null if the board or a column it needs has gone, or isn't shared with this person. */
export function boardChart(c: BoardChart, boards: Records['boards']): { title: string; shown: Shown } | null {
  const b = boards.find((x) => x.board.id === c.boardId);
  const by = b && splitFields(b.board).find((f) => f.id === c.by), sum = b && c.sum ? sumFields(b.board).find((f) => f.id === c.sum) : undefined;
  if (!b || !by || (c.sum && !sum)) return null;
  const groups = new Map<string, Row>();
  // Every choice shows, even with nothing in it, in the order it has on the board.
  if (by.type === 'status') for (const o of by.options!) groups.set(o.id, { label: o.label, value: 0, text: '' });
  for (const i of b.items) {
    if (c.open && isDone(b.board, i)) continue;
    const v = i.values[by.id], key = v === undefined ? '' : by.type === 'status' ? String(v) : (v as Ref).id;
    // An item on another board goes by the name it has now, not the one it had when it was picked.
    const now = by.type === 'item' && v !== undefined ? boards.find((x) => x.board.id === by.boardId)?.items.find((x) => x.id === key)?.name : undefined;
    const g = groups.get(key) ?? { label: v === undefined ? 'Not set' : now ?? showValue(by, v), value: 0, text: '' };
    g.value = r2(g.value + (sum ? Number(i.values[sum.id]) || 0 : 1));
    groups.set(key, g);
  }
  const text = (n: number) => (sum ? showValue(sum as Field, n) : String(n));
  const rows = [...groups.values()].map((g) => ({ ...g, text: text(g.value) || '0' }));
  if (by.type !== 'status') rows.sort((x, y) => y.value - x.value || x.label.localeCompare(y.label));
  return { title: `${b.board.name}: ${sum ? sum.name.toLowerCase() : 'items'} by ${by.name.toLowerCase()}`, shown: { kind: 'bars', rows: rows.slice(0, 12), note: c.open ? 'Finished items left out.' : undefined } };
}

// --------------------------------------------------------------- the layout

export const MAX_TILES = 24;
export const MAX_DASHBOARDS = 20;
const text = (v: unknown) => (typeof v === 'string' ? v : '');
/** Saved layouts can come from an old backup, so tiles that no longer exist are dropped. */
export function cleanDashboards(raw: unknown): Dashboard[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).filter((d) => d && typeof d === 'object' && text(d.id) && !seen.has(d.id) && !!seen.add(d.id)).slice(0, MAX_DASHBOARDS).map((d): Dashboard => ({
    id: d.id, name: text(d.name).slice(0, 60) || 'Dashboard',
    tiles: (Array.isArray(d.tiles) ? d.tiles : []).filter((t: any) => t && text(t.id)).flatMap((t: any): Tile[] => {
      if (tileKind(t.kind)) return [{ id: t.id, kind: t.kind }];
      const c = t.chart;
      return c && text(c.boardId) && text(c.by) ? [{ id: t.id, chart: { boardId: c.boardId, by: c.by, ...(text(c.sum) ? { sum: c.sum } : {}), ...(c.open === true ? { open: true } : {}) } }] : [];
    }).slice(0, MAX_TILES),
  }));
}

/** What someone starts with: a bit of everything they're allowed to see. */
export function starter(money: boolean, newId: () => string): Dashboard {
  const ids = money ? ['invoiced', 'profit', 'owed', 'forecast', 'sales-months', 'boards', 'capacity', 'reorder'] : ['jobs-week', 'tickets', 'quotes', 'boards', 'late-items', 'capacity', 'reorder'];
  return { id: newId(), name: 'Overview', tiles: ids.map((kind) => ({ id: newId(), kind })) };
}
/** Tiles this person may see. Hidden money tiles stay in the layout for whoever can. */
export const allowedTiles = (money: boolean) => TILES.filter((t) => money || !t.money);
