// packages/storage/src/projectCosts.ts
//
// What a whole project has cost, against its price. A project is a list of
// what belongs to it: invoices, jobs, bills, expenses and time already in
// Biscuit CRM, and anything typed in. It reads those records and never changes
// them, and puts nothing in the books.
//
// Each thing belongs to one project at most, so nothing's counted twice.
// Everything's before VAT, in the business's own currency.
//
// It says what suppliers charge, so it's shared with the books (sync/folders.ts),
// and its costs come off for people who can't see costs (costs.ts).

import { newRecordId } from './contract/ids';
import type { CreditNote } from './creditNotes';
import { db } from './db';
import { EXPENSE_CATEGORY, ExpenseClaim } from './expenses';
import { CREDIT_METHOD, Invoice, invoiceTotals } from './invoicing';
import { Job, usedMaterials } from './jobs';
import { hours, TimeEntry } from './timeTracking';

export type PartKind = 'invoice' | 'job' | 'bill' | 'expense' | 'time';
export const PART_LABEL: Record<PartKind, string> = { invoice: 'Invoices', job: 'Jobs', bill: 'Suppliers’ bills', expense: 'Expenses', time: 'Time' };
export interface OtherCost { id: string; what: string; amount: number; on: string }
export interface ProjectCost {
  id: string;
  name: string;
  contactId?: number;
  customerName?: string;
  /** What was agreed. Left out if it's charged by the hour: then it's what's been invoiced. */
  price?: number;
  /** What it was expected to cost in all. */
  expected?: number;
  /** What an hour of somebody's time costs the business, for time and for jobs that don't say. */
  rate?: number;
  parts: Partial<Record<PartKind, string[]>>;
  other: OtherCost[];
  finished?: string;
  createdAt: string;
  updatedAt: string;
}
/** A payment out, as Finance saves it. */
export interface CostBill { id: string; type?: string; category?: string; counterparty?: string; reference?: string; invoiceNumber?: string; invoiceDate?: string; timestamp?: string; netAmount?: number; grossAmount?: number; vatAmount?: number }
export interface Records { invoices: Invoice[]; credits: Pick<CreditNote, 'invoiceNumber' | 'refundDue' | 'amount' | 'grossAmount'>[]; jobs: Job[]; bills: CostBill[]; claims: ExpenseClaim[]; time: TimeEntry[] }

/** Half a penny goes up. 1.5 hours at £23.45 is £35.175, which a computer keeps as a hair under. */
const p = (n: unknown) => { const v = Number(n) || 0; return Math.round(v * 100 + 1e-6 * Math.sign(v)); }, money = (n: number) => n / 100;
const now = () => new Date().toISOString();
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const day = (s?: string) => (s ?? '').slice(0, 10);

// ---------------------------------------------------------------- what each thing comes to

/** What an invoice brings in before VAT, less anything credited or refunded. */
export function invoiceWorth(inv: Invoice, credits: Records['credits']): number {
  if (inv.status === 'void') return 0;
  const t = invoiceTotals(inv), net = t.gross ? t.net / t.gross : 0;
  let worth = p(t.netGBP);
  for (const x of inv.payments) if (x.method === CREDIT_METHOD) worth -= p(x.amount * net * (Number(inv.fxRate) || 1));
  for (const n of credits) if (n.invoiceNumber === inv.number && Number(n.refundDue) > 0) worth -= p(n.refundDue! * (n.grossAmount ? n.amount / n.grossAmount : 1));
  return money(Math.max(0, worth));
}
export interface Item { kind: PartKind; id: string; date: string; label: string; contactId?: number; amount: number; /** Why the amount may be too low. */ missing?: string; /** Not sent yet, so not income yet. */ draft?: boolean }
const NO_RATE = 'nobody’s said what an hour costs you';

function jobItem(j: Job, rate?: number): Item {
  const used = usedMaterials(j.materials), each = j.costRate ?? rate, h = hours(j.minutes);
  const blank = used.filter((m) => m.unitCost == null).map((m) => m.description);
  const missing = [...(h > 0 && each == null ? [NO_RATE] : []), ...(blank.length ? [`no cost for ${blank.join(', ')}`] : [])];
  return { kind: 'job', id: j.id, date: j.finishedOn ?? j.date, contactId: j.contactId, label: `${j.number} · ${j.title}`, amount: money(p(h * (each ?? 0)) + used.reduce((t, m) => t + p((Number(m.quantity) || 0) * (m.unitCost ?? 0)), 0)), ...(missing.length ? { missing: missing.join(', and ') } : {}) };
}
/** Pay is left out. So are refunds, which come off the invoice, and repaid expenses, which are counted from the claim. */
const isCost = (b: CostBill) => b.type === 'outgoing' && (b.category === 'Supplier Payable' || b.category === 'Shipping Courier');

/** Everything that could belong to a project, newest first. */
export function itemsOf(r: Records, rate?: number): Item[] {
  return [
    ...r.invoices.filter((i) => i.status !== 'void').map((i): Item => ({ kind: 'invoice', id: i.id, date: i.issueDate ?? day(i.createdAt), contactId: i.contactId, label: `${i.number || 'Draft'} · ${i.customerName}`, amount: invoiceWorth(i, r.credits), ...(i.status === 'draft' ? { draft: true } : {}) })),
    ...r.jobs.filter((j) => j.status !== 'cancelled').map((j) => jobItem(j, rate)),
    ...r.bills.filter(isCost).map((b): Item => ({ kind: 'bill', id: b.id, date: day(b.invoiceDate || b.timestamp), label: [b.counterparty || 'Unnamed', b.invoiceNumber || b.reference].filter(Boolean).join(' · '), amount: money(b.netAmount != null ? p(b.netAmount) : p(b.grossAmount) - p(b.vatAmount)) })),
    ...r.claims.filter((c) => c.status === 'approved').flatMap((c) => c.lines.map((l): Item => ({ kind: 'expense', id: `${c.id}/${l.id}`, date: l.date, label: `${l.description || 'Expense'} · ${c.employeeName}`, amount: money(p(l.gross) - p(l.vat)) }))),
    ...r.time.map((t): Item => ({ kind: 'time', id: t.id, date: t.date, contactId: t.contactId, label: [t.employeeName, `${hours(t.minutes)} hours`, t.note].filter(Boolean).join(' · '), amount: money(p(hours(t.minutes) * (rate ?? 0))), ...(rate == null ? { missing: NO_RATE } : {}) })),
  ].sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label));
}

const key = (kind: PartKind, id: string) => `${kind}/${id}`;
const listed = (x: ProjectCost, kind: PartKind) => (Array.isArray(x.parts?.[kind]) ? x.parts[kind]! : []);
/** Which project each thing's in. If two people added it to two at once, the older project has it. */
export function whoseParts(all: ProjectCost[]): Map<string, ProjectCost> {
  const by = new Map<string, ProjectCost>();
  for (const x of [...all].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) for (const kind of Object.keys(PART_LABEL) as PartKind[]) for (const id of listed(x, kind)) if (!by.has(key(kind, id))) by.set(key(kind, id), x);
  return by;
}
export const inProject = (whose: Map<string, ProjectCost>, i: Pick<Item, 'kind' | 'id'>) => whose.get(key(i.kind, i.id));

// ---------------------------------------------------------------- the sums

export interface ProjectSums {
  items: Item[];
  invoiced: number;
  /** Still to invoice of the agreed price. */
  toInvoice?: number;
  cost: Record<Exclude<PartKind, 'invoice'> | 'other', number>;
  total: number;
  /** The agreed price, or what's been invoiced if there isn't one. */
  worth: number;
  left: number;
  /** Per cent of the price that's left. */
  margin?: number;
  /** What'll be left if it costs what was expected. Not there once it's cost more than that. */
  likely?: number;
  over: boolean;
  /** What to look at, most serious first. */
  say: string[];
  missing: string[];
}
export function projectSums(x: ProjectCost, r: Records, all: ProjectCost[], gbp: (n: number) => string): ProjectSums {
  const whose = whoseParts(all.some((o) => o.id === x.id) ? all : [...all, x]), every = itemsOf(r, x.rate), items = every.filter((i) => inProject(whose, i)?.id === x.id);
  // A job's own invoice comes with it, unless somebody's put that invoice in another project.
  const billed = new Set(r.jobs.filter((j) => j.invoiceId && items.some((i) => i.kind === 'job' && i.id === j.id)).map((j) => j.invoiceId));
  items.push(...every.filter((i) => i.kind === 'invoice' && billed.has(i.id) && !inProject(whose, i)));
  const sum = (kind: PartKind) => items.reduce((t, i) => t + (i.kind === kind && !i.draft ? p(i.amount) : 0), 0);
  const cost = { job: sum('job'), bill: sum('bill'), expense: sum('expense'), time: sum('time'), other: x.other.reduce((t, o) => t + p(o.amount), 0) };
  const total = Object.values(cost).reduce((a, b) => a + b, 0), invoiced = sum('invoice'), worth = x.price != null ? p(x.price) : invoiced, left = worth - total;
  const missing = [...new Set(items.flatMap((i) => (i.missing ? [i.kind === 'job' ? `${i.label}: ${i.missing}` : `Time: ${i.missing}`] : [])))];
  const say: string[] = [];
  if (worth > 0 && left < 0) say.push(`It’s cost ${gbp(money(-left))} more than ${x.price != null ? 'the price' : 'you’ve invoiced'}.`);
  if (x.expected && total > p(x.expected)) say.push(`It’s cost ${gbp(money(total - p(x.expected)))} more than you expected.`);
  else if (x.expected && !x.finished && total >= p(x.expected) * 0.9) say.push(`It’s used ${Math.round((total / p(x.expected)) * 100)}% of what you expected it to cost.`);
  if (x.price != null && invoiced > p(x.price)) say.push(`You’ve invoiced ${gbp(money(invoiced - p(x.price)))} more than the price. If there was extra work, change the price.`);
  if (x.finished && x.price != null && invoiced < p(x.price)) say.push(`It’s finished, with ${gbp(money(p(x.price) - invoiced))} of the price not invoiced.`);
  return {
    items, invoiced: money(invoiced), ...(x.price != null ? { toInvoice: money(Math.max(0, p(x.price) - invoiced)) } : {}),
    cost: Object.fromEntries(Object.entries(cost).map(([k, v]) => [k, money(v)])) as ProjectSums['cost'],
    total: money(total), worth: money(worth), left: money(left), ...(worth > 0 ? { margin: Math.round((left / worth) * 1000) / 10 } : {}),
    ...(x.expected && x.price != null && !x.finished && total < p(x.expected) ? { likely: money(p(x.price) - p(x.expected)) } : {}),
    over: worth > 0 && left < 0, say, missing,
  };
}

// ---------------------------------------------------------------- saving

export interface NewProject { name: string; contactId?: number; customerName?: string; price?: number; expected?: number; rate?: number }
function problem(n: NewProject): string | null {
  if (!n.name.trim()) return 'Give the project a name.';
  for (const [what, v] of [['price', n.price], ['expected cost', n.expected], ['cost of an hour', n.rate]] as const) if (v != null && !(Number.isFinite(v) && v >= 0)) return `The ${what} has to be a number, or leave it empty.`;
  return null;
}
export async function saveProject(n: NewProject, id?: string): Promise<ProjectCost> {
  const no = problem(n);
  if (no) throw new Error(no);
  return db.transaction('rw', db.projectCosts, async () => {
    const was = id ? await db.projectCosts.get(id) : undefined;
    if (id && !was) throw new Error('That project isn’t here any more.');
    const row: ProjectCost = { ...(was ?? { id: newRecordId(), parts: {}, other: [], createdAt: now() }), ...n, name: n.name.trim(), updatedAt: now() };
    await db.projectCosts.put(row);
    return row;
  });
}
async function change(id: string, f: (x: ProjectCost) => Partial<ProjectCost> | Promise<Partial<ProjectCost>>): Promise<void> {
  await db.transaction('rw', db.projectCosts, async () => {
    const x = await db.projectCosts.get(id);
    if (!x) throw new Error('That project isn’t here any more.');
    await db.projectCosts.put({ ...x, ...(await f(x)), updatedAt: now() });
  });
}
/** Puts things in a project, or takes them out. Something in another project has to come out of that one first. */
export const setParts = (id: string, kind: PartKind, ids: string[], on: boolean) => change(id, async (x) => {
  const had = listed(x, kind);
  if (!on) return { parts: { ...x.parts, [kind]: had.filter((i) => !ids.includes(i)) } };
  const whose = whoseParts((await db.projectCosts.toArray()).filter((o) => o.id !== id));
  for (const i of ids) { const other = inProject(whose, { kind, id: i }); if (other) throw new Error(`That’s in ${other.name}. Take it out of there first.`); }
  return { parts: { ...x.parts, [kind]: [...new Set([...had, ...ids])] } };
});
export const addCost = (id: string, c: Omit<OtherCost, 'id'>) => change(id, (x) => {
  if (!c.what.trim()) throw new Error('Say what it was for.');
  if (!Number.isFinite(c.amount) || c.amount === 0) throw new Error('Give an amount. Use a minus for money back.');
  if (!isDay(c.on)) throw new Error('Choose the day.');
  return { other: [...x.other, { id: newRecordId(), what: c.what.trim(), amount: money(p(c.amount)), on: c.on }] };
});
export const removeCost = (id: string, costId: string) => change(id, (x) => ({ other: x.other.filter((o) => o.id !== costId) }));
export const finishProject = (id: string, on: string | undefined) => change(id, () => ({ finished: on }));
/** Only the list goes. The invoices, bills and jobs that were on it stay where they are. */
export const deleteProject = (id: string) => db.projectCosts.delete(id);

export const projectRows = (list: { x: ProjectCost; s: ProjectSums }[]): unknown[][] => [
  ['Project', 'Customer', 'Price', 'Invoiced', 'Jobs', 'Bills', 'Expenses', 'Time', 'Other', 'Cost so far', 'Left', 'Left %', 'Expected cost', 'Finished', 'Costs missing'],
  ...list.map(({ x, s }) => [x.name, x.customerName ?? '', x.price ?? '', s.invoiced, s.cost.job, s.cost.bill, s.cost.expense, s.cost.time, s.cost.other, s.total, s.left, s.margin ?? '', x.expected ?? '', x.finished ?? '', s.missing.join('; ')]),
];
