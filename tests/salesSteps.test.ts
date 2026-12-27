import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { cleanSteps, nextGuarded, NO_EVIDENCE, SalesStep, stepsForMove, stepsProblem, stepState } from '../packages/storage/src/salesSteps';
import { askToSkip, moveCustomer, stepsLeft, stepView, tickStep } from '../packages/storage/src/salesStepStore';
import { decideApproval, loadStructure, pendingFor, saveStructure } from '../packages/storage/src/approvals';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { advanceCustomer } from '../packages/storage/src/customerStage';
import { applyFollowUp, planFollowUp } from '../packages/storage/src/callFollowUp';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const step = (id: string, before: SalesStep['before'], kind: SalesStep['kind'] = 'tick', skip: SalesStep['skip'] = 2): SalesStep => ({ id, before, kind, label: id, skip });
const steps = [step('budget', 'Sales'), step('visit', 'Sales', 'visit', 1), step('reach', 'Lead', 'contact', 0)];
const person = (id: number, name: string, tier: string, primaryManagerId?: number) => ({ id, name, tier, department: 'Sales', email: `${name}@x.test`, role: 'x', status: 'Active', primaryManagerId } as any);
const rep = person(1, 'Rita', 'junior', 2), boss = person(2, 'Mo', 'manager');
const add = (o = {}) => db.contacts.add({ accountNumber: 'A1', name: 'Jo', email: 'jo@x.test', stage: 'Lead', ...o } as any) as Promise<number>;

beforeEach(async () => {
  await Promise.all([db.contacts, db.settings, db.approvals, db.employees, db.jobs, db.auditLogs, db.outbox, db.tasks].map((t: any) => t.clear()));
  await db.employees.bulkPut([rep, boss]);
  await saveStructure({ ...preset('hierarchical'), salesSteps: steps });
});

describe('the rules', () => {
  it('counts the steps of every stage passed, and none going back or to Winback', () => {
    const ids = (from: any, to: any) => stepsForMove(steps, from, to).map((s) => s.id);
    expect(ids('Prospect', 'Sales')).toEqual(['budget', 'visit', 'reach']);
    expect(ids('Lead', 'Callback')).toEqual([]);
    expect(ids('Callback', 'Logistics')).toEqual(['budget', 'visit']);
    expect(ids('Logistics', 'Lead')).toEqual([]);
    expect(ids('Prospect', 'Winback')).toEqual([]);
    expect(ids('Winback', 'Lead')).toEqual(['reach']);
    expect(nextGuarded(steps, 'Lead')?.to).toBe('Sales');
    expect(nextGuarded(steps, 'Sales')).toBeNull();
  });
  it('ignores what happened before they were won back', () => {
    const c = { stepsFrom: '2026-06-10T12:00:00.000Z', stepsDone: { budget: { by: 'R', at: '2026-01-01T00:00:00.000Z' } } } as any;
    expect(stepState(steps[0], c, NO_EVIDENCE).done).toBe(false);
    expect(stepState(steps[0], { ...c, stepsFrom: undefined }, NO_EVIDENCE).done).toBe(true);
    const visit = (createdAt: string, status = 'booked') => stepState(steps[1], c, { ...NO_EVIDENCE, jobs: [{ status, date: '2026-07-01', createdAt }] }).done;
    expect([visit('2026-05-01T00:00:00Z'), visit('2026-06-11T00:00:00Z'), visit('2026-06-11T00:00:00Z', 'cancelled')]).toEqual([false, true, false]);
    // A contract only says which day.
    expect(stepState(step('k', 'Sales', 'contract'), c, { ...NO_EVIDENCE, contracts: [{ status: 'signed', side: 'customer', signedOn: '2026-06-10' }] }).done).toBe(true);
  });
  it('reads damaged steps and ticks safely', () => {
    expect(cleanSteps([null, { id: 'a', before: 'Winback', kind: 'tick' }, { id: 'b', before: 'Sales', kind: 'constructor' }, { id: 'c', before: 'Sales', kind: 'tick', label: 4, skip: 9 }, { id: 'c', before: 'Sales', kind: 'tick' }])).toEqual([{ id: 'c', before: 'Sales', kind: 'tick', label: '', skip: 2 }]);
    expect(stepState(step('constructor', 'Sales'), { stepsDone: {} } as any, NO_EVIDENCE).done).toBe(false);
    expect(stepState(steps[0], { stepsDone: { budget: 'yes' } } as any, NO_EVIDENCE).done).toBe(false);
  });
  it('saves with the business set-up, which must name each step to tick', () => {
    expect(normaliseStructure({ salesSteps: steps } as any).salesSteps).toEqual(steps);
    expect(normaliseStructure({}).salesSteps).toBeUndefined();
    expect(validateStructure({ ...preset('flat'), salesSteps: [{ ...steps[0], label: ' ' }] })).toHaveLength(1);
    expect(stepsProblem([steps[0], { ...steps[0], id: 'z' }])).toMatch(/twice/);
  });
});

describe('moving on', () => {
  it('stays put until each step is done, then moves', async () => {
    const id = await add();
    expect(await moveCustomer(id, 'Sales', 'Rita')).toEqual({ moved: false, left: ['budget', 'visit'] });
    expect((await db.contacts.get(id))!.stage).toBe('Lead');
    expect(await db.outbox.count()).toBe(0);
    await tickStep(id, steps[0], true, 'Rita');
    await db.jobs.add({ id: 'j', contactId: id, status: 'booked', date: '2026-12-30', createdAt: new Date().toISOString() } as any);
    expect((await stepView(id))!.states[0]).toMatchObject({ done: true, by: 'Rita' });
    expect(await moveCustomer(id, 'Sales', 'Rita')).toEqual({ moved: true, left: [] });
    expect((await db.contacts.get(id))!.stage).toBe('Sales');
  });
  it('changes nothing for a business with no steps', async () => {
    await saveStructure(preset('flat'));
    const id = await add({ stage: 'Prospect' });
    expect(await stepView(id)).toBeNull();
    expect((await moveCustomer(id, 'Logistics', 'x')).moved).toBe(true);
  });
  it('lets an order move them, and writes down what was missed', async () => {
    const id = await add();
    expect(await advanceCustomer(id, 'bought')).toBe('Sales');
    expect((await db.contacts.get(id))!.stage).toBe('Sales');
    expect((await db.auditLogs.toArray())[0].details).toContain('without: budget, visit');
  });
  it('holds a call’s follow-up to the same steps, but keeps its task', async () => {
    const id = await add({ stage: 'Prospect', email: '' });
    const c = (await db.contacts.get(id))!;
    const done = await applyFollowUp(id, planFollowUp(c, 'quote', { today: '2026-12-28', assignee: 'Rita' }));
    expect(done).toMatchObject({ left: ['reach'] });
    expect(done.taskId).toBeTruthy();
    expect((await db.contacts.get(id))!.stage).toBe('Prospect');
  });
  it('starts again when they’re being won back', async () => {
    const id = await add();
    await tickStep(id, steps[0], true, 'Rita');
    await new Promise((r) => setTimeout(r, 5));
    await moveCustomer(id, 'Winback', 'Rita');
    expect((await stepsLeft(id, 'Sales')).map((s) => s.step.id)).toEqual(['budget', 'visit']);
  });
});

describe('skipping', () => {
  it('asks someone senior enough for the strictest step, and only counts once they agree', async () => {
    const id = await add({ dealValue: 500 });
    await expect(askToSkip(id, 'Sales', ' ', rep)).rejects.toThrow(/why/);
    expect(await askToSkip(id, 'Sales', 'Repeat buyer', rep)).toBe('asked');
    expect(await askToSkip(id, 'Sales', 'Repeat buyer, same site', rep)).toBe('asked');
    expect((await moveCustomer(id, 'Sales', 'Rita')).moved).toBe(false);
    expect(await pendingFor(rep)).toHaveLength(0);
    const [r, ...rest] = await pendingFor(boss);
    expect(rest).toHaveLength(0);
    expect(r).toMatchObject({ needRank: 2, contactId: id, steps: ['budget', 'visit'] });
    await decideApproval(r.id, boss, true);
    expect((await stepView(id))!.states.map((s) => s.skipped?.by)).toEqual(['Mo', 'Mo']);
    expect((await moveCustomer(id, 'Sales', 'Rita')).moved).toBe(true);
  });
  it('shows why it was sent back', async () => {
    const id = await add();
    await askToSkip(id, 'Sales', 'Busy', rep);
    await decideApproval((await pendingFor(boss))[0].id, boss, false, 'Visit them first');
    expect((await stepView(id))!.request).toMatchObject({ status: 'declined', note: 'Visit them first' });
    expect((await stepsLeft(id, 'Sales'))).toHaveLength(2);
  });
  it('lets a manager skip it themselves, keeping the reason, and a new step still counts', async () => {
    const id = await add();
    expect(await askToSkip(id, 'Sales', 'Known them years', boss)).toBe('skipped');
    expect(await stepsLeft(id, 'Sales')).toHaveLength(0);
    expect((await db.approvals.toArray())[0]).toMatchObject({ status: 'approved', decidedBy: 'Mo', note: 'Known them years' });
    await saveStructure({ ...(await loadStructure()), salesSteps: [...steps, step('new', 'Sales')] });
    expect((await stepsLeft(id, 'Sales')).map((s) => s.step.id)).toEqual(['new']);
  });
  it('one customer’s skip doesn’t count for another, on any computer', async () => {
    const a = await add(), b = await add({ accountNumber: 'A2' });
    await askToSkip(a, 'Sales', 'ok', boss);
    expect(await stepsLeft(b, 'Sales')).toHaveLength(2);
    // Local customer numbers differ between computers, so sync has to translate this one.
    expect(SYNCED_TABLES.find((t) => t.table === 'approvals')!.refs!.contactId).toEqual({ entityType: 'contact' });
  });
});
