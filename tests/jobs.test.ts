import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { clashes, Job, jobCosting, jobLines, JobMaterial, jobPrice, jobsToBill } from '../packages/storage/src/jobs';
import { addPhoto, bookJob, cancelJob, draftFromJob, finishJob, rebookJob, reopenJob, startJob } from '../packages/storage/src/jobStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const cafe = { id: 5, name: 'Cafe', email: 'c@example.com' } as any;
const booking = { contactId: 5, customerName: 'Cafe', title: 'Fit worktop', address: '1 Example Road', date: '2026-12-01', startTime: '09:00', plannedMinutes: 120, employeeId: 1, employeeName: 'Jo', pricing: 'time' as const, rate: 40, costRate: 15 };
const mat = (p: Partial<JobMaterial> = {}): JobMaterial => ({ id: Math.random().toString(36), description: 'Oak board', quantity: 2, unitPrice: 25, unitCost: 10, ...p });
const finish = { minutes: 90, materials: [] as JobMaterial[], finishedOn: '2026-12-02', by: 'Jo' };
const opts = { termsDays: 30, vatCode: 'standard' as const };
const oak = async () => (await db.inventory.toArray())[0];

beforeEach(async () => {
  for (const t of db.tables) await t.clear();
  await db.inventory.add({ sku: 'OAK', name: 'Oak board', category: 'x', binLocation: '', onHand: 5, reserved: 2, availableToSell: 3, status: 'Healthy', updatedAt: '' });
});

describe('booking', () => {
  it('says what’s missing', async () => {
    for (const [p, r] of [[{ contactId: undefined }, /customer/], [{ title: ' ' }, /what the job is/], [{ address: '' }, /address/], [{ startTime: '25:00' }, /start time/], [{ plannedMinutes: 0 }, /how long/], [{ rate: -1 }, /less than nothing/]] as const) await expect(bookJob({ ...booking, ...p })).rejects.toThrow(r);
  });
  it('warns about overlaps and leave, but not back-to-back, closed or other people’s jobs', () => {
    const j = { ...booking, id: 'a', number: 'JOB-A', status: 'booked' } as Job;
    const other = (p: Partial<Job>) => clashes(j, [{ ...j, id: 'b', ...p }], []);
    expect(other({ startTime: '10:30' })).toHaveLength(1);
    expect(other({ date: '2026-11-30', startTime: '23:00', plannedMinutes: 700 })).toHaveLength(1); // runs past midnight
    expect([other({ startTime: '11:00' }), other({ status: 'done' }), other({ employeeId: 2 }), clashes(j, [j], [])]).toEqual([[], [], [], []]);
    const leave = { employeeId: 1, status: 'Approved', startDate: '2026-11-30', endDate: '2026-12-01' } as any;
    expect(clashes(j, [], [leave])).toEqual(['Jo has approved leave that day.']);
    expect(clashes(j, [], [{ ...leave, status: 'Pending' }])).toEqual([]);
  });
  it('only moves the way it should', async () => {
    const j = await bookJob(booking);
    await startJob(j.id);
    await expect(startJob(j.id)).rejects.toThrow();
    await cancelJob(j.id);
    await expect(finishJob(j.id, finish)).rejects.toThrow(/closed/);
    await expect(bookJob(booking, j.id)).rejects.toThrow(/closed/);
    await rebookJob(j.id);
    await finishJob(j.id, finish);
    await expect(cancelJob(j.id)).rejects.toThrow();
  });
});

describe('finishing', () => {
  it('takes free stock only, all or nothing, and puts it back if reopened', async () => {
    const j = await bookJob(booking);
    await expect(finishJob(j.id, { ...finish, materials: [mat({ sku: 'OAK', quantity: 4 })] })).rejects.toThrow(/3 of Oak board free/); // 2 are kept for an order
    await expect(finishJob(j.id, { ...finish, materials: [mat({ sku: 'OAK', quantity: 1 }), mat({ sku: 'GONE', quantity: 1 })] })).rejects.toThrow(/GONE/);
    expect((await oak()).onHand).toBe(5);
    await finishJob(j.id, { ...finish, materials: [mat({ sku: 'OAK' }), mat({ sku: 'oak', quantity: 1 })], signature: { name: 'Al', at: '2026-12-02', data: PNG } });
    expect([(await oak()).onHand, (await oak()).reserved]).toEqual([2, 2]);
    await reopenJob(j.id);
    const again = (await db.jobs.get(j.id))!;
    expect([(await oak()).onHand, again.status, again.signature, again.materials.length]).toEqual([5, 'started', undefined, 2]);
    expect((await db.stockMovements.toArray()).reduce((t, m) => t + m.onHandDelta, 0)).toBe(0);
  });
  it('refuses a bad signature, photo, time or material', async () => {
    const j = await bookJob(booking);
    await expect(finishJob(j.id, { ...finish, minutes: 0 })).rejects.toThrow(/how long/);
    await expect(finishJob(j.id, { ...finish, materials: [mat({ sku: 'OAK', quantity: 1.5 })] })).rejects.toThrow(/whole/);
    await expect(finishJob(j.id, { ...finish, signature: { name: '', at: '', data: PNG } })).rejects.toThrow(/name/);
    await expect(finishJob(j.id, { ...finish, signature: { name: 'Al', at: '', data: 'data:text/html,x' } })).rejects.toThrow();
    await expect(addPhoto(j.id, 'before', 'data:image/svg+xml;base64,AAAA')).rejects.toThrow(/photo/);
    await addPhoto(j.id, 'before', PNG);
    expect(await db.jobPhotos.count()).toBe(1);
  });
  it('works out what a job made', async () => {
    const j = await finishJob((await bookJob(booking)).id, { ...finish, materials: [mat(), mat({ description: 'Glue', quantity: 1, unitPrice: 5, unitCost: undefined }), mat({ description: '' })] });
    expect(jobCosting(j)).toEqual({ price: 115, labour: 22.5, materials: 20, cost: 42.5, profit: 72.5, missing: ['Glue'] });
    const fixed: Job = { ...j, pricing: 'fixed', fixedPrice: 30 };
    expect([jobPrice(fixed), jobCosting(fixed).profit, jobLines(fixed, 'standard').length]).toEqual([30, -12.5, 1]);
  });
});

describe('billing', () => {
  it('bills once, matches the price shown, and can bill again after a void', async () => {
    const j = await finishJob((await bookJob(booking)).id, { ...finish, materials: [mat()] });
    expect(jobsToBill([j], [])).toHaveLength(1);
    const inv = await draftFromJob(j.id, cafe, opts);
    expect([inv.id, invoiceTotals(inv).net, jobPrice(j), inv.supplyDate, inv.status]).toEqual([`job-${j.id}`, 110, 110, '2026-12-02', 'draft']);
    await expect(draftFromJob(j.id, cafe, opts)).rejects.toThrow(/already/);
    await expect(reopenJob(j.id)).rejects.toThrow(/invoice/);
    expect(jobsToBill(await db.jobs.toArray(), await db.invoices.toArray())).toEqual([]);
    await db.invoices.update(inv.id, { status: 'void' });
    const second = await draftFromJob(j.id, cafe, opts);
    expect(second.id).not.toBe(inv.id);
    expect((await db.invoices.get(inv.id))!.status).toBe('void');
  });
  it('won’t bill unfinished work, nothing, or the wrong customer', async () => {
    const j = await bookJob(booking);
    await expect(draftFromJob(j.id, cafe, opts)).rejects.toThrow(/finished/);
    await finishJob(j.id, finish);
    await expect(draftFromJob(j.id, { ...cafe, id: 6 }, opts)).rejects.toThrow(/different/);
    const free = await finishJob((await bookJob({ ...booking, rate: 0 })).id, finish);
    expect(jobsToBill([free], [])).toEqual([]);
    await expect(draftFromJob(free.id, cafe, opts)).rejects.toThrow(/nothing to charge/);
  });
});

it('jobs and repeat invoices point at people by their shared ID', () => {
  const refs = (t: string) => Object.keys(SYNCED_TABLES.find((s) => s.table === t)!.refs ?? {});
  expect([refs('jobs'), refs('recurringInvoices'), refs('jobPhotos')]).toEqual([['contactId', 'employeeId'], ['contactId'], []]);
});
