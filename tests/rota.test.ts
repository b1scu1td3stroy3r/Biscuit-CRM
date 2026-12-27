import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { hasDayOff, planCopy, rotaHtml, Shift, shiftHours, shiftProblem, shiftWarnings, weekOf } from '../packages/storage/src/rota';
import { copyWeek, deleteShift, publishWeek, rotaPeople, saveShift } from '../packages/storage/src/rotaStore';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

let n = 0;
const shift = (date: string, start = '09:00', end = '17:00', over: Partial<Shift> = {}): Shift => ({ id: `s${n++}`, employeeId: 1, employeeName: 'Ann', date, start, end, breakMinutes: 30, createdAt: '', updatedAt: '', ...over });
const ann = { id: 1, name: 'Ann' } as any;
const warn = (s: Shift, all: Shift[] = [], leave: any[] = [], p = ann) => shiftWarnings(s, all, p, leave);

describe('how long a shift is', () => {
  it('takes off the break, and runs past midnight', () => {
    expect([shiftHours(shift('2027-01-05')), shiftHours(shift('2027-01-05', '22:00', '06:00')), shiftHours(shift('2027-01-05', '18:00', '00:00', { breakMinutes: 0 }))]).toEqual([7.5, 7.5, 6]);
  });
  it('is an hour different on the nights the clocks change', () => {
    // Clocks go forward on 28 March 2027 and back on 31 October 2027.
    expect([shiftHours(shift('2027-03-27', '22:00', '06:00', { breakMinutes: 0 })), shiftHours(shift('2027-10-30', '22:00', '06:00', { breakMinutes: 0 })), shiftHours(shift('2027-07-10', '22:00', '06:00', { breakMinutes: 0 }))]).toEqual([7, 9, 8]);
  });
  it('has to make sense', () => {
    for (const bad of [{ date: '2027-02-30x' }, { start: '25:00' }, { end: '' }, { start: '09:00', end: '09:00' }, { breakMinutes: -5 }, { breakMinutes: 480 }, { breakMinutes: NaN }]) expect(shiftProblem(shift('2027-01-05', undefined, undefined, bad)), JSON.stringify(bad)).toBeTruthy();
    expect(shiftProblem(shift('2027-01-05'))).toBeNull();
  });
});

describe('what to look at before asking someone', () => {
  it('says nothing about an ordinary week', () => {
    const week = ['04', '05', '06', '07', '08'].map((d) => shift(`2027-01-${d}`));
    for (const s of week) expect(warn(s, week)).toEqual([]);
  });
  it('mentions leave, asked for or agreed, and only theirs', () => {
    const off = (o = {}) => ({ employeeId: 1, employeeName: 'Ann', startDate: '2027-01-05', endDate: '2027-01-06', status: 'Approved', ...o });
    expect(warn(shift('2027-01-05'), [], [off()])).toEqual(['Ann is on leave then.']);
    expect(warn(shift('2027-01-04', '22:00', '06:00'), [], [off()])).toEqual(['Ann is on leave then.']); // the night runs into it
    expect(warn(shift('2027-01-04', '16:00', '00:00'), [], [off()])).toEqual([]);
    expect(warn(shift('2027-01-05'), [], [off({ halfStart: true })])).toEqual(['Ann has half a day off then.']);
    expect(warn(shift('2027-01-05'), [], [off({ status: 'Pending' })])[0]).toContain('hasn’t been decided');
    for (const o of [{ status: 'Declined' }, { employeeId: 2, employeeName: 'Bob' }, { startDate: '2027-01-06' }]) expect(warn(shift('2027-01-05'), [], [off(o)])).toEqual([]);
  });
  it('wants 20 minutes’ break after 6 hours', () => {
    expect(warn(shift('2027-01-05', '09:00', '15:00', { breakMinutes: 0 }))).toEqual([]);
    expect(warn(shift('2027-01-05', '09:00', '15:01', { breakMinutes: 0 }))[0]).toContain('20 minutes');
    expect(warn(shift('2027-01-05', '09:00', '17:00', { breakMinutes: 20 }))).toEqual([]);
  });
  it('wants 11 hours between days, looking both ways, but allows a split shift', () => {
    const late = shift('2027-01-05', '14:00', '22:00'), early = shift('2027-01-06', '06:00', '14:00');
    expect([warn(early, [late]), warn(late, [early])]).toEqual([['Only 8 hours after finishing on Tuesday 5 January. It should be 11.'], ['Only 8 hours before starting on Wednesday 6 January. It should be 11.']]);
    expect(warn(shift('2027-01-06', '09:00', '17:00'), [late])).toEqual([]);
    expect(warn(shift('2027-01-05', '18:00', '21:00', { breakMinutes: 0 }), [shift('2027-01-05', '09:00', '12:00', { breakMinutes: 0 })])).toEqual([]);
  });
  it('adds up the week, and looks for a clear day', () => {
    const week = weekOf('2027-01-04').map((d) => shift(d, '09:00', '17:00'));
    const w = warn(week[3], week);
    expect([w.some((x) => x.startsWith('52.5 h that week')), w.some((x) => x.startsWith('No 24 hours clear'))]).toEqual([true, true]);
    expect(warn(week[3], week.slice(0, 6))).toEqual([]); // 45 hours and Sunday off
    expect(warn(week[3], week.map((s, i) => (i === 3 ? s : { ...s, employeeId: 2 })))).toEqual([]); // someone else's
  });
  it('finds a clear day that isn’t midnight to midnight', () => {
    // Off from 14:00 Saturday to 14:00 Sunday.
    const s = weekOf('2027-01-04').map((d, i) => (i === 5 ? shift(d, '06:00', '14:00') : i === 6 ? shift(d, '14:00', '22:00') : shift(d)));
    expect(hasDayOff(s, '2027-01-04')).toBe(true);
    expect(hasDayOff([...s.slice(0, 6), shift('2027-01-10', '13:59', '22:00')], '2027-01-04')).toBe(false);
  });
  it('says nothing about a shift nobody has', () => expect(warn(shift('2027-01-05', '09:00', '19:00', { employeeId: undefined, breakMinutes: 0 }))).toEqual([]));
});

const person = (id: number, name: string, tier: string, over = {}) => ({ id, name, role: '', department: 'Operations', tier, status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...over }) as any;
const boss = person(1, 'Ann', 'Director'), lead = person(2, 'Lee', 'Team Leader'), bob = person(3, 'Bob', 'Staff', { primaryManagerId: 2 }), cat = person(4, 'Cat', 'Staff', { primaryManagerId: 1, department: 'Sales' });
const day = (date: string, employeeId?: number, start = '09:00', end = '17:00', what?: string) => ({ employeeId, date, start, end, breakMinutes: 30, what });

describe('saving the rota', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, lead, bob, cat]); });

  it('lets managers write it for their own people, and nobody else', async () => {
    expect([rotaPeople(boss, [boss, lead, bob, cat]).length, rotaPeople(lead, [boss, lead, bob, cat]).map((p) => p.name).sort(), rotaPeople(bob, [boss, lead, bob, cat])]).toEqual([4, ['Bob', 'Lee'], []]);
    await expect(saveShift(bob, day('2027-01-05', 3))).rejects.toThrow('Only team leaders');
    await expect(saveShift(lead, day('2027-01-05', 4))).rejects.toThrow('isn’t in your team');
    const s = await saveShift(boss, day('2027-01-05', 4));
    await expect(saveShift(lead, day('2027-01-05', 3), s.id)).rejects.toThrow('isn’t in your team'); // can't take Cat's shift for Bob
    await expect(deleteShift(lead, s.id)).rejects.toThrow('isn’t in your team');
    // It goes by the roster, not what the screen was holding.
    await expect(saveShift({ ...bob, tier: 'Director' }, day('2027-01-05', 3))).rejects.toThrow('Only team leaders');
  });
  it('won’t put someone in two places, even across midnight', async () => {
    await saveShift(boss, day('2027-01-05', 3, '22:00', '06:00'));
    await expect(saveShift(boss, day('2027-01-06', 3, '05:00', '09:00'))).rejects.toThrow('Bob is already working 22:00 to 06:00');
    await saveShift(boss, day('2027-01-06', 3, '06:00', '09:00'));
    const s = await saveShift(boss, day('2027-01-07', 3));
    await saveShift(boss, day('2027-01-07', 3, '10:00', '16:00'), s.id); // not against itself
  });
  it('shows the team a shift only once it’s published, and keeps it published when it’s changed', async () => {
    const spec = SYNCED_TABLES.find((s) => s.table === 'shifts')!;
    const s = await saveShift(boss, day('2027-01-05', 3)); await saveShift(boss, day('2027-01-12', 3)); await saveShift(boss, day('2027-01-05'));
    expect(spec.isPrivate!(s)).toBe(true);
    expect([await publishWeek(boss, '2027-01-08'), await publishWeek(boss, '2027-01-08')]).toEqual([2, 0]);
    expect(spec.isPrivate!((await db.shifts.get(s.id))!)).toBe(false);
    expect((await saveShift(boss, day('2027-01-05', 3, '10:00', '18:00'), s.id)).publishedAt).toBeTruthy();
    expect((await db.shifts.toArray()).filter((x) => !x.publishedAt).map((x) => x.date)).toEqual(['2027-01-12']);
  });
  it('publishes only the team that person manages', async () => {
    await saveShift(boss, day('2027-01-05', 4)); await saveShift(boss, day('2027-01-05', 3));
    expect(await publishWeek(lead, '2027-01-05')).toBe(1);
  });
  it('copies a week once, as drafts, leaving out whoever can’t', async () => {
    for (const s of [day('2027-01-04', 3), day('2027-01-05', 4), day('2027-01-06', 2), day('2027-01-07', undefined, '09:00', '17:00', 'Van'), day('2027-01-07', undefined, '09:00', '17:00', 'Van')]) await saveShift(boss, s);
    await publishWeek(boss, '2027-01-04');
    await db.leaveRequests.add({ employeeId: 4, employeeName: 'Cat', department: 'Sales', startDate: '2027-01-12', endDate: '2027-01-12', days: 1, status: 'Approved' } as any);
    await db.employees.update(2, { status: 'Dormant' });
    const r = await copyWeek(boss, '2027-01-04', '2027-01-11');
    expect(r).toEqual({ added: 3, skipped: ['Cat on Tuesday 12 January (is off)', 'Lee on Wednesday 13 January (has left)'] });
    const now = (await db.shifts.where('date').above('2027-01-10').toArray());
    expect([now.map((s) => [s.date, s.employeeId]).sort(), now.some((s) => s.publishedAt)]).toEqual([[['2027-01-11', 3], ['2027-01-14', undefined], ['2027-01-14', undefined]], false]);
    expect((await copyWeek(boss, '2027-01-04', '2027-01-11')).added).toBe(0);
  });
  it('doesn’t copy over something they’re already doing', () => {
    const { add, skipped } = planCopy('2027-01-04', '2027-01-11', [shift('2027-01-04'), shift('2027-01-11', '12:00', '20:00')], [ann], []);
    expect([add, skipped]).toEqual([[], ['Ann on Monday 11 January (is already working then)']]);
  });
  it('prints only what’s published, as text', () => {
    const html = rotaHtml(weekOf('2027-01-04'), [{ id: 1, name: '<b>Ann</b>' }, { id: 2, name: 'Not working' }], [shift('2027-01-04', '09:00', '17:00', { publishedAt: 'x', what: '<script>1</script>' }), shift('2027-01-05', '10:00', '11:00')], 'A & B');
    expect([html.includes('&lt;b&gt;Ann'), html.includes('<script>'), html.includes('10:00'), html.includes('Not working'), html.includes('A &amp; B')]).toEqual([true, false, false, false, true]);
  });
  it('has names for what’s shared', () => { for (const t of ['shift', 'hireItem', 'hire']) expect(ENTITY_LABELS[t]).toBeTruthy(); });
});
