// packages/storage/src/plannedJobs.ts
//
// Jobs the business is thinking of adding, and what they'd cost this year and
// in a full one. A step before a vacancy (recruitment.ts).
//
// It says what somebody would be paid, so `plannedJobs` must never be added to
// SYNCED_TABLES (tests/peopleTools.test.ts checks). It stays on this computer
// and in its backups.

import { newRecordId } from './contract/ids';
import { db } from './db';
import { newVacancy } from './recruitment';
import { monthAfter } from './whatIf';

export type JobState = 'idea' | 'agreed' | 'filled' | 'dropped';
export const JOB_STATE: Record<JobState, string> = { idea: 'Thinking about it', agreed: 'Agreed', filled: 'Filled', dropped: 'Not going ahead' };
export interface PlannedJob {
  id: string;
  title: string;
  department: string;
  /** The month they'd start. */
  from: string;
  /** A year, before tax. */
  pay: number;
  /** A year, on top of pay: employer's tax and pension. */
  extra?: number;
  /** Once: finding them, and kit. */
  once?: number;
  why?: string;
  state: JobState;
  agreedBy?: string;
  agreedAt?: string;
  vacancyId?: string;
  createdAt: string;
  updatedAt: string;
}
export type NewJob = Pick<PlannedJob, 'title' | 'department' | 'from' | 'pay' | 'extra' | 'once' | 'why'>;
const p = (n: unknown) => Math.round((Number(n) || 0) * 100), now = () => new Date().toISOString();
const ok = (n: number | undefined) => n === undefined || (Number.isFinite(n) && n >= 0);

export function jobProblem(j: NewJob): string | null {
  if (!j.title.trim()) return 'Say what the job is.';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(j.from)) return 'Choose the month they’d start.';
  if (!Number.isFinite(j.pay) || j.pay <= 0) return 'Say what it would pay a year.';
  if (!ok(j.extra) || !ok(j.once)) return 'The other costs have to be numbers, or empty.';
  return null;
}
export const fullYear = (j: Pick<PlannedJob, 'pay' | 'extra'>) => (p(j.pay) + p(j.extra)) / 100;
/** What it adds to a business year that starts on this day. A month they start in counts as a whole one. */
export function costIn(j: Pick<PlannedJob, 'from' | 'pay' | 'extra' | 'once'>, yearStart: string): number {
  const first = yearStart.slice(0, 7), last = monthAfter(first, 11);
  if (j.from > last) return 0;
  const from = j.from < first ? first : j.from, months = (Number(last.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(last.slice(5)) - Number(from.slice(5)) + 1;
  return Math.round(((p(j.pay) + p(j.extra)) * months) / 12 + (j.from >= first ? p(j.once) : 0)) / 100;
}
/** Filled ones are in the wages already, so they aren't counted. */
export function plannedTotals(jobs: PlannedJob[], yearStart: string): Record<'idea' | 'agreed', { jobs: number; thisYear: number; fullYear: number }> {
  const of = (s: JobState) => { const mine = jobs.filter((j) => j.state === s); return { jobs: mine.length, thisYear: mine.reduce((t, j) => t + p(costIn(j, yearStart)), 0) / 100, fullYear: mine.reduce((t, j) => t + p(fullYear(j)), 0) / 100 }; };
  return { idea: of('idea'), agreed: of('agreed') };
}

export async function saveJob(j: NewJob, id?: string): Promise<PlannedJob> {
  const no = jobProblem(j);
  if (no) throw new Error(no);
  return db.transaction('rw', db.plannedJobs, async () => {
    const was = id ? await db.plannedJobs.get(id) : undefined;
    if (id && !was) throw new Error('That isn’t here any more.');
    const row: PlannedJob = { ...(was ?? { id: newRecordId(), state: 'idea' as const, createdAt: now() }), ...j, title: j.title.trim(), why: j.why?.trim() || undefined, updatedAt: now() };
    // Agreed was for what it said then.
    if (was?.state === 'agreed' && (['from', 'pay', 'extra', 'once'] as const).some((k) => was[k] !== row[k])) Object.assign(row, { state: 'idea', agreedBy: undefined, agreedAt: undefined });
    await db.plannedJobs.put(row);
    return row;
  });
}
export async function setJobState(id: string, state: JobState, by: string): Promise<void> {
  await db.transaction('rw', db.plannedJobs, async () => {
    const j = await db.plannedJobs.get(id);
    if (!j) throw new Error('That isn’t here any more.');
    await db.plannedJobs.put({ ...j, state, ...(state === 'agreed' ? { agreedBy: by, agreedAt: now() } : state === 'idea' ? { agreedBy: undefined, agreedAt: undefined } : {}), updatedAt: now() });
  });
}
export const deleteJob = (id: string) => db.plannedJobs.delete(id);
/** A vacancy to fill in. The pay isn't put on it: what to say in an advert is its own decision. */
export async function makeVacancy(id: string, business: string): Promise<string> {
  return db.transaction('rw', db.plannedJobs, db.vacancies, async () => {
    const j = await db.plannedJobs.get(id);
    if (!j) throw new Error('That isn’t here any more.');
    if (j.state !== 'agreed') throw new Error('Agree the job first.');
    if (j.vacancyId && (await db.vacancies.get(j.vacancyId))) throw new Error('It already has a vacancy.');
    const v = { ...newVacancy(business), title: j.title };
    await db.vacancies.add(v);
    await db.plannedJobs.update(id, { vacancyId: v.id, updatedAt: now() });
    return v.id;
  });
}
