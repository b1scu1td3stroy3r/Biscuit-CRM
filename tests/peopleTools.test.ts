import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { benefitSums, deleteBenefit, endBenefit, giveBenefit, leftWith, safeLink, saveBenefit } from '../packages/storage/src/benefits';
import { db } from '../packages/storage/src/db';
import { EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';
import { costIn, fullYear, jobProblem, makeVacancy, PlannedJob, plannedTotals, saveJob, setJobState } from '../packages/storage/src/plannedJobs';
import { FOLDER_OF } from '../packages/storage/src/sync/folders';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const job = (o: any = {}) => ({ title: 'Joiner', department: 'Operations', from: '2027-01', pay: 24000, extra: 3600, once: 500, why: '', ...o });
const YEAR = '2026-04-06';
beforeEach(async () => { await Promise.all([db.plannedJobs.clear(), db.vacancies.clear(), db.benefits.clear(), db.benefitsHeld.clear()]); });

describe('what’s private', () => {
  it('never shares pay, or who has which benefit, but does back them up', () => {
    for (const t of ['plannedJobs', 'benefitsHeld']) { expect(SYNCED_TABLES.some((s) => s.table === t)).toBe(false); expect(EXCLUDED_TABLES.has(t)).toBe(false); expect(db.tables.some((x) => x.name === t)).toBe(true); }
    for (const [type, table] of [['clocking', 'clockings'], ['shiftSwap', 'shiftSwaps'], ['benefit', 'benefits']]) { expect(SYNCED_TABLES.find((s) => s.entityType === type)?.table).toBe(table); expect(FOLDER_OF.get(type)).toBe('everyone'); expect(ENTITY_LABELS[type]).toBeTruthy(); }
  });
  it('turns every person’s number into their shared one', () => {
    expect(Object.keys(SYNCED_TABLES.find((s) => s.entityType === 'shiftSwap')!.refs!)).toEqual(['fromId', 'toId', 'takenById']);
    expect(Object.keys(SYNCED_TABLES.find((s) => s.entityType === 'clocking')!.refs!)).toEqual(['employeeId']);
  });
});

describe('planned jobs', () => {
  it('counts the months they’d be here this business year, and starting costs once', () => {
    expect(fullYear(job())).toBe(27600);
    expect([costIn(job(), YEAR), costIn(job({ from: '2027-03' }), YEAR), costIn(job({ from: '2027-04' }), YEAR), costIn(job({ from: '2025-01' }), YEAR)]).toEqual([7400, 2800, 0, 27600]);
  });
  it('adds up what’s agreed apart from ideas, and leaves out the rest', () => {
    const j = (state: string, o = {}) => ({ ...job(o), id: state, state }) as PlannedJob;
    expect(plannedTotals([j('idea'), j('agreed', { once: undefined }), j('filled'), j('dropped')], YEAR)).toEqual({ idea: { jobs: 1, thisYear: 7400, fullYear: 27600 }, agreed: { jobs: 1, thisYear: 6900, fullYear: 27600 } });
  });
  it('has to be agreed again if the money changes, not if the wording does', async () => {
    const j = await saveJob(job()); await setJobState(j.id, 'agreed', 'Mo');
    expect(await saveJob(job({ title: 'Senior joiner' }), j.id)).toMatchObject({ state: 'agreed', agreedBy: 'Mo' });
    expect(await saveJob(job({ pay: 30000 }), j.id)).toMatchObject({ state: 'idea', agreedBy: undefined });
    for (const bad of [{ title: ' ' }, { from: '2027-13' }, { pay: 0 }, { pay: NaN }, { extra: -1 }, { once: NaN }]) expect(jobProblem(job(bad))).toBeTruthy();
  });
  it('makes one vacancy, once agreed, without the pay on it', async () => {
    const j = await saveJob(job());
    await expect(makeVacancy(j.id, 'Oak Ltd')).rejects.toThrow(/Agree/);
    await setJobState(j.id, 'agreed', 'Mo');
    const id = await makeVacancy(j.id, 'Oak Ltd');
    expect(await db.vacancies.get(id)).toMatchObject({ title: 'Joiner', pay: '', business: 'Oak Ltd' });
    await expect(makeVacancy(j.id, 'Oak Ltd')).rejects.toThrow(/already has/);
    await db.vacancies.delete(id);
    expect(await makeVacancy(j.id, 'Oak Ltd')).not.toBe(id);
  });
});

describe('benefits', () => {
  const b = { name: 'Parking', what: 'A space', who: '', how: '', link: '' };
  it('only ever links to a web address', async () => {
    expect([safeLink('https://a.example/x'), safeLink('javascript:alert(1)'), safeLink('data:text/html,x'), safeLink('nope'), safeLink(undefined)]).toEqual(['https://a.example/x', undefined, undefined, undefined, undefined]);
    await expect(saveBenefit({ ...b, link: 'javascript:alert(1)' })).rejects.toThrow(/https/);
    await expect(saveBenefit({ ...b, what: ' ' })).rejects.toThrow(/what it is/);
  });
  it('gives each to somebody once at a time, and adds up what they cost', async () => {
    const x = await saveBenefit(b), give = (o: any = {}) => giveBenefit({ benefitId: x.id, employeeId: 1, employeeName: 'Ann', since: '2026-12-01', cost: 40, ...o });
    await give(); await expect(give()).rejects.toThrow('Ann already has that.');
    await give({ employeeId: 2, employeeName: 'Bob', cost: undefined }); await give({ employeeId: 3, employeeName: 'Cat', since: '2027-02-01' });
    await expect(give({ employeeId: 4, cost: -1 })).rejects.toThrow(/numbers/);
    const held = await db.benefitsHeld.toArray();
    expect(benefitSums(held, '2026-12-30')).toEqual({ people: 2, cost: 40, missing: 1 });
    expect(leftWith(held, [{ id: 1, status: 'Dormant' }, { id: 2, status: 'Active' }], '2026-12-30').map((h) => h.employeeName)).toEqual(['Ann']);
    const ann = held.find((h) => h.employeeId === 1)!;
    await expect(endBenefit(ann.id, '2026-11-30')).rejects.toThrow(/before it started/);
    await endBenefit(ann.id, '2026-12-31'); await give({ since: '2027-01-01' });
    await expect(deleteBenefit(x.id)).rejects.toThrow(/Stop offering/);
    const y = await saveBenefit(b); await deleteBenefit(y.id); expect(await db.benefits.count()).toBe(1);
  });
});
