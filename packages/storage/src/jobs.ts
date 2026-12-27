// packages/storage/src/jobs.ts
//
// Jobs at a customer's address: booked for a person and a time, started,
// finished with the hours, materials, photos and a signature, then billed.
// Pure rules here; saving is in jobStore.ts.

import type { LeaveRequest } from './db';
import { hours } from './timeTracking';
import { Invoice, InvoiceLine, lineNet } from './invoicing';
import { normaliseSku } from './stock';
import type { VatCode } from './vat';
import { occurrence, Unit } from './recurring';
import type { WorkKind } from './equipment';

export interface JobMaterial {
  id: string;
  /** Set if it comes out of stock when the job is finished. */
  sku?: string;
  description: string;
  quantity: number;
  /** What the customer pays for one, before VAT. */
  unitPrice: number;
  /** What one cost you, before VAT. */
  unitCost?: number;
}

/** A run of visits: this is number n, counting from 0, and later ones keep to the first one's date. */
export interface Repeat { id: string; start: string; n: number; every: number; unit: Unit; end?: string }

export type JobStatus = 'booked' | 'started' | 'done' | 'cancelled';

export interface Job {
  id: string;
  number: string;
  contactId?: number;
  customerName: string;
  phone?: string;
  title: string;
  address: string;
  details?: string;
  date: string;
  /** 24-hour, such as 09:30. */
  startTime: string;
  /** How long it's booked for. */
  plannedMinutes: number;
  employeeId?: number;
  employeeName?: string;
  status: JobStatus;
  startedAt?: string;
  finishedOn?: string;
  finishedBy?: string;
  /** How long it took. */
  minutes: number;
  /** 'quote' charges exactly what the customer accepted. */
  pricing: 'fixed' | 'time' | 'quote';
  quote?: { id: string; label: string; lines: InvoiceLine[]; depositPct: number; deposit: number };
  /** The visits after this one, booked as each is finished. */
  repeat?: Repeat;
  /** What's being serviced or repaired (equipment.ts). */
  equipmentId?: string;
  equipmentWork?: WorkKind;
  fixedPrice?: number;
  /** Pounds an hour charged, before VAT. */
  rate?: number;
  /** Pounds an hour it costs you. */
  costRate?: number;
  materials: JobMaterial[];
  /** What was done, for the customer and the next person. */
  workDone?: string;
  signature?: { name: string; at: string; data: string };
  invoiceId?: string;
  /** The business's own fields (ownFields.ts). A repeat visit starts with them empty. */
  customFields?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface JobPhoto { id: string; jobId: string; when: 'before' | 'after'; data: string; addedAt: string }

export const JOB_STATUS: Record<JobStatus, string> = { booked: 'Booked', started: 'Started', done: 'Finished', cancelled: 'Cancelled' };

const round = (n: number) => Math.round(n * 100) / 100;
const num = (n: unknown) => Number(n) || 0;

export function bookingProblem(j: Pick<Job, 'contactId' | 'title' | 'address' | 'date' | 'startTime' | 'plannedMinutes' | 'pricing' | 'fixedPrice' | 'rate' | 'costRate'> & Pick<Partial<Job>, 'repeat'>): string | null {
  if (j.contactId == null) return 'Choose the customer.';
  if (!j.title.trim()) return 'Say what the job is.';
  if (!j.address.trim()) return 'Add the address.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(j.date)) return 'Choose the day.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(j.startTime)) return 'Choose the start time.';
  if (!(j.plannedMinutes > 0) || j.plannedMinutes > 24 * 60) return 'Say how long it should take, such as 2:00, up to 24 hours.';
  if (num(j.fixedPrice) < 0 || num(j.rate) < 0 || num(j.costRate) < 0) return 'Prices can’t be less than nothing.';
  if (j.repeat && (!Number.isInteger(j.repeat.every) || j.repeat.every < 1 || j.repeat.every > 52)) return 'Say how often to go back, from 1 to 52.';
  if (j.repeat && j.pricing === 'quote') return 'A quoted job is billed once, so it can’t repeat. Book the visits as a separate job.';
  if (j.repeat?.end && j.repeat.end < j.date) return 'The visits stop before this one.';
  return null;
}

/** The visit after this one, or null if there isn't one. Any that would already have passed are skipped. */
export function nextVisit(j: Pick<Job, 'repeat' | 'date'>, after: string): { date: string; repeat: Repeat } | null {
  if (!j.repeat) return null;
  let n = j.repeat.n + 1;
  while (occurrence(j.repeat, n) <= after || occurrence(j.repeat, n) <= j.date) n++;
  const date = occurrence(j.repeat, n);
  return j.repeat.end && date > j.repeat.end ? null : { date, repeat: { ...j.repeat, n } };
}

/** Materials with nothing filled in are dropped rather than complained about. */
export const usedMaterials = (ms: JobMaterial[]) => ms.filter((m) => m.description.trim() || m.sku);

export function finishProblem(j: Pick<Job, 'minutes' | 'pricing' | 'fixedPrice' | 'rate' | 'materials'>): string | null {
  if (!(j.minutes > 0) || j.minutes > 7 * 24 * 60) return 'Say how long it took, such as 1:30.';
  for (const m of usedMaterials(j.materials)) {
    if (!m.description.trim()) return 'Say what each material was.';
    if (!(m.quantity > 0)) return `Say how many of ${m.description} you used.`;
    if (m.sku && !Number.isInteger(m.quantity)) return `${m.description} comes from stock, which is counted in whole numbers.`;
    if (num(m.unitPrice) < 0 || num(m.unitCost) < 0) return `Check the price of ${m.description}.`;
  }
  return null;
}

/** How many of each stock item a job used. */
export function stockUsed(j: Pick<Job, 'materials'>): Map<string, number> {
  const by = new Map<string, number>();
  for (const m of usedMaterials(j.materials)) if (m.sku) by.set(normaliseSku(m.sku), (by.get(normaliseSku(m.sku)) ?? 0) + num(m.quantity));
  return by;
}

/** What goes on the invoice. A fixed price is one line, so the customer isn't shown the hours. A quoted job has the quote's own lines and VAT. */
export function jobLines(j: Job, vatCode: VatCode): InvoiceLine[] {
  if (j.pricing === 'quote') return j.quote?.lines ?? [];
  if (j.pricing === 'fixed') return num(j.fixedPrice) > 0 ? [{ description: `${j.title} (${j.number})`, quantity: 1, unitPrice: num(j.fixedPrice), vatCode }] : [];
  const lines: InvoiceLine[] = num(j.rate) > 0 && j.minutes > 0 ? [{ description: `${j.title} (${j.number}), labour (hours)`, quantity: hours(j.minutes), unitPrice: num(j.rate), vatCode }] : [];
  for (const m of usedMaterials(j.materials)) if (num(m.unitPrice) > 0) lines.push({ description: m.description.trim(), quantity: num(m.quantity), unitPrice: num(m.unitPrice), vatCode });
  return lines;
}
export const jobPrice = (j: Job) => round(jobLines(j, 'outside_scope').reduce((t, l) => t + lineNet(l), 0));

export interface JobCosting { price: number; labour: number; materials: number; cost: number; profit: number; /** Costs left blank, so the profit is overstated. */ missing: string[] }
export function jobCosting(j: Job): JobCosting {
  const used = usedMaterials(j.materials);
  const labour = round(hours(j.minutes) * num(j.costRate));
  const materials = round(used.reduce((t, m) => t + round(num(m.quantity) * num(m.unitCost)), 0));
  const price = jobPrice(j);
  const cost = round(labour + materials);
  return { price, labour, materials, cost, profit: round(price - cost), missing: [...(j.costRate == null ? ['labour'] : []), ...used.filter((m) => m.unitCost == null).map((m) => m.description)] };
}

const minutesIn = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Why this person may not be free: another job at the same time, or approved leave. */
export function clashes(j: Pick<Job, 'id' | 'employeeId' | 'employeeName' | 'date' | 'startTime' | 'plannedMinutes'>, jobs: Job[], leave: LeaveRequest[]): string[] {
  if (j.employeeId == null || !j.date || !j.startTime) return [];
  // Minutes from midnight on the job's own day, so work that runs past midnight still counts.
  const from = (x: typeof j) => (Date.parse(`${x.date}T00:00:00Z`) - Date.parse(`${j.date}T00:00:00Z`)) / 60_000 + minutesIn(x.startTime);
  const a = from(j);
  const out = jobs
    .filter((x) => x.id !== j.id && x.employeeId === j.employeeId && (x.status === 'booked' || x.status === 'started') && from(x) < a + j.plannedMinutes && a < from(x) + x.plannedMinutes)
    .map((x) => `${x.number}, ${x.title} for ${x.customerName}, is booked at ${x.startTime}.`);
  if (leave.some((l) => l.status === 'Approved' && (l.employeeId != null ? l.employeeId === j.employeeId : l.employeeName === j.employeeName) && l.startDate <= j.date && j.date <= l.endDate)) out.push(`${j.employeeName || 'They'} has approved leave that day.`);
  return out;
}

export const jobBilled = (j: Pick<Job, 'invoiceId'>, invoices: Pick<Invoice, 'id' | 'status'>[]) => !!j.invoiceId && invoices.some((i) => i.id === j.invoiceId && i.status !== 'void');
/** Finished jobs with something to charge and no invoice yet, oldest first. */
export const jobsToBill = (jobs: Job[], invoices: Pick<Invoice, 'id' | 'status'>[]) =>
  jobs.filter((j) => j.status === 'done' && jobPrice(j) > 0 && !jobBilled(j, invoices)).sort((a, b) => (a.finishedOn || '').localeCompare(b.finishedOn || ''));
