import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { cancelClocking, checkWeek, clockIn, clockOut, Clocking, dayRow, endBreak, fixTimes, forgot, hoursRows, mayCheck, startBreak, timeAt, weekRows, worked } from '../packages/storage/src/clock';
import { db } from '../packages/storage/src/db';

const at = (t: string) => Date.parse(`2027-01-${t}:00Z`);
const who = (id: number, tier: string, o: any = {}): any => ({ id, name: `P${id}`, role: '', department: 'Sales', tier, status: 'Active', xp: 0, level: 1, ...o });
const lead = who(1, 'Team Leader'), ann = who(2, 'Staff', { name: 'Ann', primaryManagerId: 1 }), bob = who(3, 'Staff', { name: 'Bob' }), dir = who(4, 'Director');
const shift = (o: any = {}): any => ({ id: 's', employeeId: 2, date: '2027-01-05', start: '09:00', end: '17:00', breakMinutes: 30, publishedAt: 'x', createdAt: '', updatedAt: '', ...o });
const times = (o: any = {}) => ({ date: '2027-01-05', start: '09:00', end: '17:00', breakMinutes: 30, ...o });
const NOW = at('08T12:00');
const all = () => db.clockings.toArray();
beforeEach(async () => { await db.clockings.clear(); await db.employees.clear(); await db.employees.bulkAdd([lead, ann, bob, dir]); });

it('writes the time the way the rota and a time box do, in summer too', () => expect(['2027-01-05T00:05:00Z', '2027-01-05T23:59:00Z', '2027-07-05T08:00:00Z'].map(timeAt)).toEqual(['00:05', '23:59', '09:00']));

describe('clocking', () => {
  it('counts from in to out, without breaks', async () => {
    await clockIn(ann, at('05T09:00'));
    await expect(clockIn(ann, at('05T09:01'))).rejects.toThrow('already clocked in, since 09:00');
    await startBreak(2, at('05T12:00'));
    await expect(startBreak(2, at('05T12:01'))).rejects.toThrow(/already on a break/);
    expect(worked((await all())[0], at('05T12:20'))).toBe(180);
    await endBreak(2, at('05T12:30'));
    await expect(endBreak(2, at('05T12:31'))).rejects.toThrow(/aren’t on a break/);
    const c = await clockOut(2, at('05T17:00'));
    expect([worked(c), c.breakMinutes, c.date]).toEqual([450, 30, '2027-01-05']);
    await expect(clockOut(2, at('05T17:01'))).rejects.toThrow(/aren’t clocked in/);
  });
  it('ends the break when somebody goes home on one, and keeps people apart', async () => {
    await clockIn(ann, at('05T09:00')); await clockIn(bob, at('05T09:00'));
    await startBreak(2, at('05T12:00'));
    expect(await clockOut(2, at('05T12:45'))).toMatchObject({ breakMinutes: 45, breakFrom: undefined });
    expect((await all()).filter((c) => !c.out)).toHaveLength(1);
  });
  it('notices a forgotten clock-out, and wants the real time instead of guessing', async () => {
    const c = await clockIn(ann, at('05T09:00'));
    expect([forgot(c, at('06T01:00')), forgot(c, at('06T01:01'))]).toEqual([false, true]);
    await expect(clockOut(2, at('06T09:00'))).rejects.toThrow(/Say when you finished/);
    await expect(clockIn(ann, at('06T09:00'))).rejects.toThrow(/didn’t clock out/);
    await fixTimes(ann, 2, times(), 'Forgot to clock out', c.id, at('06T09:00'));
    await clockIn(ann, at('06T09:01'));
    expect((await db.clockings.get(c.id))!.fixes[0].was).toEqual({ in: '2027-01-05T09:00:00.000Z', breakMinutes: 0 });
  });
});

describe('putting it right', () => {
  it('needs a reason, keeps what it said, and won’t overlap or be in the future', async () => {
    await expect(fixTimes(ann, 2, times(), ' ', undefined, NOW)).rejects.toThrow(/why/);
    const c = await fixTimes(ann, 2, times(), 'Broken laptop', undefined, NOW);
    expect(c.fixes).toMatchObject([{ by: 'Ann', why: 'Broken laptop', was: null }]);
    await expect(fixTimes(ann, 2, times({ start: '16:59', end: '18:00' }), 'x', undefined, NOW)).rejects.toThrow(/already time from 09:00 to 17:00/);
    await fixTimes(ann, 2, times({ start: '17:00', end: '18:00' }), 'x', undefined, NOW);
    await expect(fixTimes(ann, 2, times({ date: '2027-01-08', end: '12:01' }), 'x', undefined, NOW)).rejects.toThrow(/hasn’t happened/);
    for (const bad of [{ start: '' }, { end: '09:00' }, { breakMinutes: 480 }, { breakMinutes: -1 }, { date: 'x' }]) await expect(fixTimes(ann, 2, times(bad), 'x', undefined, NOW)).rejects.toThrow();
  });
  it('runs past midnight', async () => expect(worked(await fixTimes(ann, 2, times({ start: '22:00', end: '06:00' }), 'x', undefined, NOW))).toBe(450));
  it('is only for somebody’s own, or their manager', async () => {
    await expect(fixTimes(bob, 2, times(), 'x', undefined, NOW)).rejects.toThrow(/isn’t in your team/);
    await expect(fixTimes(lead, 3, times(), 'x', undefined, NOW)).rejects.toThrow(/isn’t in your team/);
    expect((await fixTimes(lead, 2, times(), 'x', undefined, NOW))).toMatchObject({ employeeId: 2, employeeName: 'Ann', fixes: [{ by: 'P1' }] });
  });
  it('is closed to them once it’s been checked, and has to be checked again after a change', async () => {
    const c = await fixTimes(ann, 2, times(), 'x', undefined, NOW);
    expect(await checkWeek(lead, 2, '2027-01-07', NOW)).toBe(1);
    await expect(fixTimes(ann, 2, times({ end: '18:00' }), 'x', c.id, NOW)).rejects.toThrow('P1 has checked this');
    await expect(cancelClocking(ann, c.id, 'x', NOW)).rejects.toThrow(/has checked this/);
    await fixTimes(lead, 2, times({ end: '16:00' }), 'x', c.id, NOW);
    expect((await db.clockings.get(c.id))!.checkedAt).toBeUndefined();
  });
  it('keeps one that’s taken out, but not its hours', async () => {
    const c = await fixTimes(ann, 2, times(), 'x', undefined, NOW);
    await expect(cancelClocking(ann, c.id, '')).rejects.toThrow(/why/);
    await cancelClocking(ann, c.id, 'Wrong day', NOW);
    const [r] = weekRows([ann], [], await all(), '2027-01-05', NOW);
    expect([r.minutes, r.days[1].clockings.length, r.toCheck, hoursRows([r]).length]).toEqual([0, 1, 0, 1]);
    await fixTimes(ann, 2, times(), 'Now it’s right', undefined, NOW);
  });
});

describe('who checks', () => {
  it('nobody checks their own, unless there’s nobody else', async () => {
    const staff = [lead, ann, bob, dir];
    expect([mayCheck(lead, 2, staff), mayCheck(lead, 3, staff), mayCheck(ann, 2, staff), mayCheck(lead, 1, staff), mayCheck(dir, 4, staff), mayCheck(dir, 1, staff)]).toEqual([true, false, false, false, true, true]);
    expect(mayCheck(dir, 4, [...staff, who(5, 'Director')])).toBe(false);
    expect(mayCheck(dir, 4, [...staff, who(5, 'Director', { status: 'Dormant' })])).toBe(true);
    await fixTimes(ann, 2, times(), 'x', undefined, NOW);
    await expect(checkWeek(ann, 2, '2027-01-05', NOW)).rejects.toThrow(/Somebody else/);
    await expect(checkWeek(bob, 2, '2027-01-05', NOW)).rejects.toThrow();
  });
  it('leaves one that’s still going', async () => { await clockIn(ann, at('08T09:00')); expect(await checkWeek(lead, 2, '2027-01-08', NOW)).toBe(0); });
});

describe('against the rota', () => {
  const c = (i: string, o?: string, x: any = {}): Clocking => ({ id: i, employeeId: 2, employeeName: 'Ann', date: '2027-01-05', in: new Date(at(i)).toISOString(), out: o && new Date(at(o)).toISOString(), breakMinutes: 30, fixes: [], updatedAt: '', ...x });
  const notes = (s: any[], cs: Clocking[], now = NOW) => dayRow('2027-01-05', s, cs, now).notes;
  it('says nothing within five minutes, and how far off after that', () => {
    expect(notes([shift()], [c('05T09:05', '05T16:55')])).toEqual([]);
    expect(notes([shift()], [c('05T09:12', '05T17:20')])).toEqual(['Started 12 minutes after the rota says.', 'Finished 20 minutes after the rota says.']);
    expect(notes([shift()], [c('05T08:54', '05T16:54')])).toEqual(['Started 6 minutes before the rota says.', 'Finished 6 minutes before the rota says.']);
  });
  it('points out a day with nothing clocked, once it’s over, and one that wasn’t on the rota', () => {
    expect(notes([shift()], [])).toEqual(['On the rota, with nothing clocked.']);
    expect(notes([shift()], [], at('05T16:00'))).toEqual([]);
    expect(notes([shift({ publishedAt: undefined })], [])).toEqual([]);
    expect(notes([], [c('05T09:00', '05T12:00')])).toEqual(['Not on the rota.']);
  });
  it('doesn’t mention the rota in a week nobody’s on one', () => {
    const cs = [c('05T09:00', '05T12:00')], days = (s: any[]) => weekRows([ann], s, cs, '2027-01-05', NOW)[0].notes;
    expect([days([]), days([shift({ publishedAt: undefined })]), days([shift({ employeeId: 3, date: '2027-01-06' })])]).toEqual([0, 0, 1]);
  });
  it('points out a short break and a long week', () => {
    expect(notes([], [c('05T09:00', '05T15:01', { breakMinutes: 19 })])[1]).toMatch(/20 minutes/);
    expect(notes([], [c('05T09:00', '05T15:00', { breakMinutes: 19 })])).toHaveLength(1);
    const week = ['04', '05', '06', '07'].map((d) => ({ ...c(`${d}T08:00`, `${d}T20:31`), date: `2027-01-${d}` }));
    expect(weekRows([ann], [], week, '2027-01-05', NOW)[0]).toMatchObject({ minutes: 2884, over48: true });
    expect(weekRows([ann], [shift()], week, '2027-01-12', NOW)[0]).toMatchObject({ minutes: 0, planned: 0, over48: false });
  });
});
