import { DEFAULT_LEAVE_SETTINGS } from '../packages/storage/src/leave';
import { describe, it, expect, beforeEach } from 'vitest';
import { buildChecklist, completeChecklist, complianceState, currentRecords, holidayOwedOnLeaving, itemState, leaverHoliday, progress, reminders, toggleItem, ComplianceRecord } from '../packages/storage/src/peopleOps';
import { db } from '../packages/storage/src/db';
import { cancelChecklist, finishChecklist, saveCompliance, startChecklist, tickItem } from '../packages/storage/src/peopleOpsStore';

const rec = (p: Partial<ComplianceRecord>): ComplianceRecord => ({ id: Math.random().toString(36), employeeId: 1, employeeName: 'Sam', kind: 'training', title: 'First aid', createdAt: '2026-01-01', updatedAt: '2026-01-01', ...p });

describe('checklists', () => {
  const c = buildChecklist('onboarding', { id: 1, name: 'Sam' }, '2027-01-04', 'c1');
  it('dates each step from the start date', () => {
    expect(c.items.find(i => i.key === 'rtw')!.dueDate).toBe('2027-01-03');
    expect(c.items.find(i => i.key === 'probation')!.dueDate).toBe('2027-04-04');
  });
  it('only completes once every required step is done', () => {
    expect(() => completeChecklist(c)).toThrow(/required/);
    let x = c;
    for (const i of c.items.filter(i => i.required)) x = toggleItem(x, i.key, 'HR');
    expect(progress(x).requiredLeft).toBe(0);
    expect(completeChecklist(x).status).toBe('complete');
  });
  it('unticks on a second click', () => {
    const x = toggleItem(toggleItem(c, 'rtw', 'HR'), 'rtw', 'HR');
    expect(x.items.find(i => i.key === 'rtw')!.doneAt).toBeUndefined();
  });
  it('knows what is overdue', () => {
    expect(itemState(c.items[0], '2027-01-05')).toBe('overdue');
    expect(itemState(c.items[0], '2026-12-30')).toBe('due_soon');
    expect(itemState(c.items[0], '2026-11-01')).toBe('later');
  });
});

describe('compliance', () => {
  it('warns earlier for right-to-work follow-ups', () => {
    expect(complianceState({ kind: 'right_to_work', expiresOn: '2027-02-15' }, '2026-12-23').state).toBe('expiring');
    expect(complianceState({ kind: 'training', expiresOn: '2027-02-15' }, '2026-12-23').state).toBe('ok');
    expect(complianceState({ kind: 'training', expiresOn: '2026-12-01' }, '2026-12-23').state).toBe('expired');
    expect(complianceState({ kind: 'training' }, '2026-12-23').state).toBe('no_expiry');
  });
  it('only the latest record per course counts', () => {
    const old = rec({ completedOn: '2023-01-01', expiresOn: '2026-01-01' });
    const fresh = rec({ completedOn: '2026-01-02', expiresOn: '2029-01-02' });
    expect(currentRecords([old, fresh]).map(r => r.expiresOn)).toEqual(['2029-01-02']);
    expect(reminders([], [old, fresh], '2026-12-23')).toEqual([]);
  });
  it('lists overdue first and skips leavers', () => {
    const r = reminders(
      [buildChecklist('offboarding', { id: 2, name: 'Jo' }, '2026-12-31', 'c2')],
      [rec({ expiresOn: '2027-01-10' }), rec({ employeeId: 3, employeeName: 'Gone', expiresOn: '2026-01-01' })],
      '2026-12-23', new Set([1, 2]));
    expect(r[0].severity).toBe('overdue');
    expect(r.some(x => x.text.startsWith('Gone'))).toBe(false);
    expect(r.some(x => x.text === 'Sam: First aid expires 10 January 2027')).toBe(true);
  });
});

describe('holiday on leaving', () => {
  it('accrues pro rata and subtracts days taken', () => {
    // 28 days a year, leaves halfway through having taken 10.
    expect(holidayOwedOnLeaving(28, '2026-01-01', '2026-07-02', 10)).toBe(4);
    expect(holidayOwedOnLeaving(28, '2026-01-01', '2026-03-31', 10)).toBeLessThan(0);
    // Joined in July, left at the end of the year: only half a year earned.
    expect(holidayOwedOnLeaving(28, '2026-01-01', '2026-12-31', 0, '2026-07-02')).toBe(14);
  });
});

describe('store', () => {
  beforeEach(async () => { await db.peopleChecklists.clear(); await db.complianceRecords.clear(); await db.employees.clear(); });
  it('offboarding flags handover, finishing makes the account dormant, records kept', async () => {
    const id = await db.employees.add({ name: 'Jo', role: 'Rep', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false } as any);
    const emp = (await db.employees.get(id))!;
    const c = await startChecklist('offboarding', emp, '2026-12-31');
    expect((await startChecklist('offboarding', emp, '2026-12-31')).id).toBe(c.id); // no duplicates
    expect((await db.employees.get(id))!.handoverActive).toBe(true);
    await expect(finishChecklist(c.id)).rejects.toThrow();
    for (const i of c.items.filter(i => i.required)) await tickItem(c.id, i.key, 'HR');
    await finishChecklist(c.id);
    const after = (await db.employees.get(id))!;
    expect(after.status).toBe('Dormant');
    expect(after.name).toBe('Jo');
  });
  it('cancelling an offboarding clears the handover flag', async () => {
    const id = await db.employees.add({ name: 'Al', role: 'Rep', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false } as any);
    const c = await startChecklist('offboarding', (await db.employees.get(id))!, '2026-12-31');
    await cancelChecklist(c.id);
    expect((await db.employees.get(id))!.handoverActive).toBe(false);
  });
  it('rejects an expiry before the completion date', async () => {
    await expect(saveCompliance({ employeeId: 1, employeeName: 'Sam', kind: 'training', title: 'First aid', completedOn: '2026-05-01', expiresOn: '2026-04-01' })).rejects.toThrow(/before/);
  });
});

describe('holiday owed to a leaver', () => {
  const S = { ...DEFAULT_LEAVE_SETTINGS, bankHolidaysIncluded: false };
  const off = (startDate: string, endDate: string, days: number) => ({ employeeId: 1, employeeName: 'Lee', leaveType: 'Annual Leave', status: 'Approved', startDate, endDate, days }) as any;
  const owed = (lastDay: string, leave: any[] = []) => leaverHoliday({ id: 1, name: 'Lee' }, leave, S, new Set(), lastDay);
  it('is the whole year when they leave on its last day, not zero', () => {
    expect(owed('2026-12-31')).toBe(28);
    expect(owed('2026-12-30')).toBeCloseTo(27.9, 1);
  });
  it('takes off leave up to and including the last day, but not leave booked after it', () => {
    expect(owed('2026-12-31', [off('2026-12-28', '2026-12-31', 4)])).toBe(24);
    expect(owed('2026-07-02', [off('2026-06-01', '2026-06-05', 5), off('2026-08-03', '2026-08-07', 5)])).toBe(9);
    expect(owed('2026-07-02', [off('2026-06-29', '2026-07-10', 10)])).toBe(10);
  });
});
