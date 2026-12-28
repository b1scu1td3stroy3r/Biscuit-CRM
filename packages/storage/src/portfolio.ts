// packages/storage/src/portfolio.ts
//
// Every project on one page: how far along, what it's cost against its budget,
// and which need somebody's attention, always with the reasons. Rules only.

import { locale } from './country';
import { pointingAt } from './boardApps';
import { startField } from './roadmap';
import { deadlineField, dueOn, Field, isDone, isLate, optionOf, Ref, statusFields, WorkBoard, WorkItem } from './workBoards';
import { home } from './homeCurrency';

export type Health = 'attention' | 'watch' | 'ok' | 'done';
export const HEALTH_LABEL: Record<Health, string> = { attention: 'Needs attention', watch: 'Keep an eye on', ok: 'On track', done: 'Finished' };

export interface Project {
  board: WorkBoard;
  item: WorkItem;
  health: Health;
  /** Why, most serious first. Empty if there's nothing to say. */
  why: string[];
  status?: string;
  person?: Ref;
  start?: string;
  due?: string;
  progress?: number;
  budget?: number;
  /** What's on linked boards. Undefined if none of them has a cost column. */
  spent?: number;
}

type Loaded = { board: WorkBoard; items: WorkItem[] };
const budgetField = (b: Pick<WorkBoard, 'fields'>) => b.fields.find((f) => f.type === 'money' && /budget/i.test(f.name));
const progressField = (b: Pick<WorkBoard, 'fields'>) => b.fields.find((f) => f.type === 'percent');
const isCost = (f: Field) => f.type === 'money' && /\b(costs?|spent|spend)\b/i.test(f.name);
/**
 * The columns that say what an item cost. A cost that's worked out stands in for
 * what it's worked out from, so a price each and its total aren't both counted. A
 * total from another board is left out: those items are counted where they are.
 */
const costFields = (b: Pick<WorkBoard, 'fields'>) => {
  const all = b.fields.filter((f) => isCost(f) && !f.broken && (!f.calc || (f.calc.kind === 'two' && (f.calc.op === 'times' || f.calc.op === 'add')))), used = all.flatMap((f) => (f.calc?.kind === 'two' ? [f.calc.a, f.calc.b] : []));
  return all.filter((f) => !used.includes(f.id));
};
/** Boards of projects: something with an end, and progress or a budget to measure. A list of vans has neither. */
export const isProjectBoard = (b: Pick<WorkBoard, 'fields'>) => !!deadlineField(b) && (!!progressField(b) || !!budgetField(b));

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const DAY = 86_400_000;
/** This far behind where the calendar says is worth mentioning. */
const BEHIND = 20;

export function projects(boards: Loaded[], today: string): Project[] {
  const out: Project[] = [];
  for (const { board, items } of boards) {
    if (!isProjectBoard(board)) continue;
    const person = board.fields.find((f) => f.type === 'person'), budgetF = budgetField(board), progressF = progressField(board), startF = startField(board), first = statusFields(board)[0];
    for (const item of items) {
      const v = <T,>(f?: Field) => (f ? (item.values[f.id] as T | undefined) : undefined);
      const links = pointingAt(boards, board.id, item.id), costed = links.filter((l) => costFields(l.board).length);
      // One item can be linked through two columns, and still only cost once.
      const costs = new Map(costed.flatMap((l) => l.items.map((x) => [x.id, costFields(l.board).reduce((a, f) => a + (Number(x.values[f.id]) || 0), 0)] as const)));
      const spent = costed.length ? Math.round([...costs.values()].reduce((a, n) => a + n, 0) * 100) / 100 : undefined;
      const budget = v<number>(budgetF), progress = v<number>(progressF), start = v<string>(startF), due = dueOn(board, item), option = optionOf(first, item);
      const p: Project = { board, item, health: 'ok', why: [], status: option?.label, person: v<Ref>(person), start, due, progress, budget, spent };
      if (isDone(board, item)) { out.push({ ...p, health: 'done', why: budget !== undefined && spent !== undefined && spent > budget ? [`${gbp(spent - budget)} over budget`] : [] }); continue; }
      const bad: string[] = [], watch: string[] = [];
      if (isLate(board, item, today)) { const n = Math.round((Date.parse(today) - Date.parse(due!)) / DAY); bad.push(`${n} ${n === 1 ? 'day' : 'days'} late`); }
      if (budget !== undefined && spent !== undefined && spent > budget) bad.push(`${gbp(spent - budget)} over budget`);
      if (option?.tone === 'red') bad.push(`marked ${option.label}`);
      if (option?.tone === 'amber') watch.push(`marked ${option.label}`);
      if (start && due && due > start && start <= today && today <= due && progress !== undefined) {
        const gone = Math.round(((Date.parse(today) - Date.parse(start)) / (Date.parse(due) - Date.parse(start))) * 100);
        if (gone - progress > BEHIND) watch.push(`${progress}% done with ${gone}% of the time gone`);
      }
      if (budget && spent !== undefined && spent <= budget && spent >= budget * 0.9) watch.push(`${Math.round((spent / budget) * 100)}% of the budget used`);
      for (const l of links) { const n = l.items.filter((i) => isLate(l.board, i, today)).length; if (n) watch.push(`${n} late on ${l.board.name}`); }
      if (!due) watch.push('no deadline set');
      out.push({ ...p, health: bad.length ? 'attention' : watch.length ? 'watch' : 'ok', why: [...bad, ...watch] });
    }
  }
  const order: Health[] = ['attention', 'watch', 'ok', 'done'];
  return out.sort((a, b) => order.indexOf(a.health) - order.indexOf(b.health) || (a.due ?? '9').localeCompare(b.due ?? '9') || a.item.name.localeCompare(b.item.name));
}

export interface PortfolioTotals { count: Record<Health, number>; budget: number; spent: number; /** Projects with a budget, which is all the two sums cover. */ budgeted: number }
/** Only projects with a budget count towards the sums, so what's spent is compared with the same projects' budgets. */
export function portfolioTotals(list: Project[]): PortfolioTotals {
  const t: PortfolioTotals = { count: { attention: 0, watch: 0, ok: 0, done: 0 }, budget: 0, spent: 0, budgeted: 0 };
  for (const p of list) { t.count[p.health]++; if (p.budget !== undefined) { t.budgeted++; t.budget += p.budget; t.spent += p.spent ?? 0; } }
  return { ...t, budget: Math.round(t.budget * 100) / 100, spent: Math.round(t.spent * 100) / 100 };
}

export const portfolioRows = (list: Project[], name: (r: Ref) => string): unknown[][] => [
  ['Project', 'Board', 'Health', 'Why', 'Status', 'Who', 'Starts', 'Due', 'Progress %', 'Budget', 'Cost so far'],
  ...list.map((p) => [p.item.name, p.board.name, HEALTH_LABEL[p.health], p.why.join('; '), p.status ?? '', p.person ? name(p.person) : '', p.start ?? '', p.due ?? '', p.progress ?? '', p.budget ?? '', p.spent ?? '']),
];
