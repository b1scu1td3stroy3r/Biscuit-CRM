import { describe, it, expect } from 'vitest';
import { DEFAULT_LEAVE_SETTINGS as S, approverFor, canDecide, checkRequest, entitlementFor, leaveBalance, leaveYear, orgTree, parseBankHolidays, workingDays } from '../packages/storage/src/leave';

const BH = new Set(['2026-12-25', '2026-12-28', '2027-01-01', '2026-05-04']);
const staff: any[] = [
  { id: 1, name: 'Mo Director', department: 'MD', tier: 'Director', status: 'Active' },
  { id: 2, name: 'Hana Head', department: 'Sales', tier: 'Manager', status: 'Active', primaryManagerId: 1 },
  { id: 3, name: 'Sam Seller', department: 'Sales', tier: 'Staff', status: 'Active', primaryManagerId: 2 },
  { id: 4, name: 'Pat Partime', department: 'Sales', tier: 'Staff', status: 'Active', workDays: [1, 2, 3] },
  { id: 5, name: 'Loopy A', department: 'IT', tier: 'Staff', status: 'Active', primaryManagerId: 6 },
  { id: 6, name: 'Loopy B', department: 'IT', tier: 'Staff', status: 'Active', primaryManagerId: 5 },
];

describe('working days', () => {
  it('skips weekends and bank holidays, and counts half days', () => {
    expect(workingDays('2026-12-21', '2027-01-01', { workDays: S.workDays, bankHolidays: BH })).toBe(7); // 21-24, 29-31
    expect(workingDays('2026-12-24', '2026-12-24', { workDays: S.workDays, halfStart: true })).toBe(0.5);
    expect(workingDays('2026-12-21', '2026-12-23', { workDays: S.workDays, halfStart: true, halfEnd: true })).toBe(2);
    expect(workingDays('2026-12-26', '2026-12-27', { workDays: S.workDays })).toBe(0);
    expect(workingDays('2026-12-21', '2026-12-25', { workDays: [1, 2, 3] })).toBe(3);
  });
  it('finds the leave year', () => {
    expect(leaveYear('2026-03-31', { yearStartMonth: 4, yearStartDay: 1 })).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(leaveYear('2026-04-01', { yearStartMonth: 4, yearStartDay: 1 })).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(leaveYear('2026-12-23', S)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });
});

describe('entitlement and balance', () => {
  it('pro-rates part-timers and respects overrides', () => {
    expect(entitlementFor(staff[2], S)).toBe(28);
    expect(entitlementFor(staff[3], S)).toBe(17); // 28 × 3/5 = 16.8 → nearest half day
    expect(entitlementFor({ name: 'x', holidayEntitlement: 33 }, S)).toBe(33);
  });
  it('works out taken, booked, pending and left', () => {
    const reqs: any[] = [
      { employeeId: 3, employeeName: 'Sam Seller', leaveType: 'Annual Leave', startDate: '2026-06-01', endDate: '2026-06-05', days: 5, status: 'Approved' },
      { employeeId: 3, employeeName: 'Sam Seller', leaveType: 'Annual Leave', startDate: '2026-12-29', endDate: '2026-12-31', days: 3, status: 'Approved' },
      { employeeId: 3, employeeName: 'Sam Seller', leaveType: 'Annual Leave', startDate: '2026-12-21', endDate: '2026-12-21', days: 1, status: 'Pending' },
      { employeeId: 3, employeeName: 'Sam Seller', leaveType: 'Sick Leave', startDate: '2026-02-02', endDate: '2026-02-03', days: 2, status: 'Approved' },
      { employeeId: 3, employeeName: 'Sam Seller', leaveType: 'Annual Leave', startDate: '2025-06-01', endDate: '2025-06-05', days: 5, status: 'Approved' },
    ];
    const b = leaveBalance({ ...staff[2], carriedOver: 9 }, reqs, S, BH, '2026-12-23');
    expect(b).toMatchObject({ entitlement: 28, carriedOver: 5, bankHolidays: 3, available: 30, taken: 5, booked: 3, pending: 1, remaining: 22 });
  });
});

describe('approvals', () => {
  it('goes to the manager, then a department head, then a director, never yourself', () => {
    expect(approverFor(staff[2], staff)?.name).toBe('Hana Head');
    expect(approverFor(staff[3], staff)?.name).toBe('Hana Head');
    expect(approverFor(staff[1], staff)?.name).toBe('Mo Director');
    expect(approverFor(staff[0], staff)).toBeNull();
  });
  it('only the right people can decide', () => {
    const r: any = { employeeId: 3, employeeName: 'Sam Seller', status: 'Pending' };
    expect(canDecide(staff[1], r, staff)).toBe(true);
    expect(canDecide(staff[0], r, staff)).toBe(true);
    expect(canDecide(staff[3], r, staff)).toBe(false);
    expect(canDecide(staff[2], r, staff)).toBe(false);
    expect(canDecide(staff[1], { ...r, status: 'Approved' }, staff)).toBe(false);
  });
  it('checks overlaps and the balance', () => {
    const reqs: any[] = [{ employeeId: 3, employeeName: 'Sam Seller', leaveType: 'Annual Leave', startDate: '2026-07-06', endDate: '2026-07-10', days: 5, status: 'Approved' }];
    expect(checkRequest(staff[2], { leaveType: 'Annual Leave', startDate: '2026-07-08', endDate: '2026-07-09' }, reqs, S, BH, '2026-06-01').problems[0]).toContain('overlaps');
    expect(checkRequest(staff[2], { leaveType: 'Annual Leave', startDate: '2026-08-03', endDate: '2026-09-30' }, reqs, S, BH, '2026-06-01').problems[0]).toContain('left this leave year');
    expect(checkRequest(staff[2], { leaveType: 'Sick Leave', startDate: '2026-08-03', endDate: '2026-09-30' }, reqs, S, BH, '2026-06-01').problems).toEqual([]);
    expect(checkRequest(staff[2], { leaveType: 'Annual Leave', startDate: '2026-12-26', endDate: '2026-12-28' }, [], S, BH, '2026-06-01').problems[0]).toContain('non-working');
  });
});

describe('org chart', () => {
  it('builds the tree and breaks loops', () => {
    const t = orgTree(staff);
    const top = t.find(n => n.person.id === 1)!;
    expect(top.reports.map(r => r.person.name)).toEqual(['Hana Head']);
    expect(top.reports[0].reports.map(r => r.person.name)).toEqual(['Sam Seller']);
    const names = t.map(n => n.person.name);
    expect(names).toContain('Pat Partime');
    expect(names).toContain('Loopy A');
    expect(names).toContain('Loopy B');
  });
});

it('reads gov.uk bank holidays', () => {
  expect(parseBankHolidays({ 'england-and-wales': { events: [{ date: '2026-12-25' }, { date: 'bad' }] } }, 'england-and-wales')).toEqual(['2026-12-25']);
  expect(parseBankHolidays({}, 'scotland')).toEqual([]);
});

it('ignores half-typed dates', () => {
  expect(workingDays('20211-12-21', '2026-12-24', { workDays: S.workDays })).toBe(0);
  expect(checkRequest(staff[2], { leaveType: 'Annual Leave', startDate: '0002-12-21', endDate: '2026-12-24' }, [], S, BH, '2026-06-01').problems).toContain('Choose the dates.');
  expect(leaveYear('nonsense', S).from).toMatch(/^\d{4}-01-01$/);
});
