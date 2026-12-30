import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { backOut, decideSwap, live, mayDecide, offerShift, swapWarnings, takeShift } from '../packages/storage/src/shiftSwaps';

const NOW = Date.parse('2027-01-04T12:00:00Z');
const who = (id: number, name: string, tier = 'Staff', o: any = {}): any => ({ id, name, role: '', department: 'Sales', tier, status: 'Active', xp: 0, level: 1, ...o });
const lead = who(1, 'Lee', 'Team Leader'), ann = who(2, 'Ann', 'Staff', { primaryManagerId: 1 }), bob = who(3, 'Bob', 'Staff', { primaryManagerId: 1 }), cat = who(4, 'Cat'), dir = who(5, 'Di', 'Director');
const shift = (id: string, employeeId: number, date: string, o: any = {}): any => ({ id, employeeId, employeeName: { 1: 'Lee', 2: 'Ann', 3: 'Bob', 4: 'Cat' }[employeeId], date, start: '09:00', end: '17:00', breakMinutes: 30, publishedAt: 'x', createdAt: '', updatedAt: '', ...o });
const owner = async (id: string) => (await db.shifts.get(id))!.employeeId;
beforeEach(async () => { await db.shifts.clear(); await db.shiftSwaps.clear(); await db.employees.clear(); await db.employees.bulkAdd([lead, ann, bob, cat, dir]); await db.shifts.bulkAdd([shift('a', 2, '2027-01-06'), shift('b', 3, '2027-01-07')]); });

describe('asking', () => {
  it('is for your own shift, that’s been published and hasn’t started, once', async () => {
    await db.shifts.bulkAdd([shift('draft', 2, '2027-01-08', { publishedAt: undefined }), shift('gone', 2, '2027-01-04')]);
    for (const [id, m] of [['b', /isn’t your shift/], ['draft', /published/], ['gone', /started/], ['none', /isn’t your/]] as const) await expect(offerShift(ann, id, {}, NOW)).rejects.toThrow(m);
    await offerShift(ann, 'a', {}, NOW);
    await expect(offerShift(ann, 'a', {}, NOW)).rejects.toThrow(/already asked/);
    expect(await owner('a')).toBe(2);
  });
  it('can be to one person', async () => {
    const s = await offerShift(ann, 'a', { toId: 3 }, NOW);
    await expect(takeShift(cat, s.id, undefined, NOW)).rejects.toThrow(/somebody else/);
    await expect(takeShift(ann, s.id, undefined, NOW)).rejects.toThrow(/own shift/);
    expect((await takeShift(bob, s.id, undefined, NOW)).state).toBe('taken');
    await expect(takeShift(bob, s.id, undefined, NOW)).rejects.toThrow(/already dealt/);
  });
});

describe('agreeing', () => {
  it('changes nothing until it’s agreed, then moves the shift', async () => {
    const s = await offerShift(ann, 'a', {}, NOW); await takeShift(bob, s.id, undefined, NOW);
    expect(await owner('a')).toBe(2);
    await decideSwap(lead, s.id, true, '', NOW);
    expect(await db.shifts.get('a')).toMatchObject({ employeeId: 3, employeeName: 'Bob' });
    await expect(decideSwap(lead, s.id, true, '', NOW)).rejects.toThrow(/already dealt/);
  });
  it('moves both when one was given in return', async () => {
    const s = await offerShift(ann, 'a', {}, NOW); await takeShift(bob, s.id, 'b', NOW); await decideSwap(lead, s.id, true, '', NOW);
    expect([await owner('a'), await owner('b')]).toEqual([3, 2]);
  });
  it('can swap two shifts at the same time of day, but nobody ends up in two places', async () => {
    await db.shifts.bulkPut([shift('b', 3, '2027-01-06', { start: '10:00', end: '18:00' })]);
    const s = await offerShift(ann, 'a', {}, NOW);
    await expect(takeShift(bob, s.id, undefined, NOW)).rejects.toThrow('Bob is already working 10:00 to 18:00 then.');
    await takeShift(bob, s.id, 'b', NOW);
    await db.shifts.add(shift('late', 2, '2027-01-06', { start: '17:30', end: '20:00' }));
    await expect(decideSwap(lead, s.id, true, '', NOW)).rejects.toThrow('Ann is already working 17:30 to 20:00 then.');
    expect([await owner('a'), await owner('b')]).toEqual([2, 3]);
  });
  it('won’t agree one that’s changed since', async () => {
    const s = await offerShift(ann, 'a', {}, NOW); await takeShift(bob, s.id, 'b', NOW);
    await db.shifts.update('b', { end: '18:00' });
    await expect(decideSwap(lead, s.id, true, '', NOW)).rejects.toThrow(/changed since/);
    await db.shifts.update('b', { end: '17:00' }); await db.shifts.update('a', { employeeId: 4 });
    await expect(decideSwap(lead, s.id, true, '', NOW)).rejects.toThrow(/changed since/);
    expect(live((await db.shiftSwaps.get(s.id))!, await db.shifts.toArray(), NOW)).toBe(false);
    expect((await decideSwap(lead, s.id, false, 'Start again', NOW))).toMatchObject({ state: 'declined', note: 'Start again' });
    expect(await owner('a')).toBe(4);
  });
  it('only gives back a shift that’s theirs, now and when it’s agreed', async () => {
    await db.shifts.bulkAdd([shift('cats', 4, '2027-01-08'), shift('draft', 3, '2027-01-08', { publishedAt: undefined })]);
    const s = await offerShift(ann, 'a', {}, NOW);
    for (const id of ['cats', 'draft', 'none']) await expect(takeShift(bob, s.id, id, NOW)).rejects.toThrow(/shift of your own/);
    await takeShift(bob, s.id, 'b', NOW);
    await db.shifts.update('b', { employeeId: 4, employeeName: 'Cat' });
    await expect(decideSwap(lead, s.id, true, '', NOW)).rejects.toThrow(/changed since/);
    expect([await owner('a'), await owner('b')]).toEqual([2, 4]);
  });
  it('is for whoever writes both people’s rota, and not one of the two', async () => {
    const s = await offerShift(ann, 'a', {}, NOW), t = await takeShift(cat, s.id, undefined, NOW), staff = [lead, ann, bob, cat, dir];
    expect([lead, ann, cat, dir].map((p) => mayDecide(p, t, staff))).toEqual([false, false, false, true]);
    await expect(decideSwap(lead, s.id, true, '', NOW)).rejects.toThrow(/both people/);
    const own = { ...t, takenById: 1 };
    expect([mayDecide(lead, own, staff), mayDecide(lead, own, [lead, ann, bob]), mayDecide(dir, own, staff)]).toEqual([false, true, true]);
  });
  it('warns about leave and rest', async () => {
    const s = await offerShift(ann, 'a', {}, NOW), t = await takeShift(bob, s.id, undefined, NOW), leave: any[] = [{ employeeId: 3, employeeName: 'Bob', startDate: '2027-01-06', endDate: '2027-01-06', status: 'Approved' }];
    expect(swapWarnings(t, await db.shifts.toArray(), [ann, bob], leave)).toEqual(['Bob is on leave then.']);
    await db.shifts.add(shift('night', 3, '2027-01-05', { start: '18:00', end: '23:30' }));
    expect(swapWarnings(t, await db.shifts.toArray(), [ann, bob], [])[0]).toMatch(/^Bob: Only 9.5 hours/);
  });
});

it('either of them can change their mind first', async () => {
  const s = await offerShift(ann, 'a', {}, NOW); await takeShift(bob, s.id, 'b', NOW);
  await expect(backOut(cat, s.id, NOW)).rejects.toThrow(/isn’t yours/);
  expect(await backOut(bob, s.id, NOW)).toMatchObject({ state: 'asked', takenById: undefined, forShiftId: undefined });
  expect((await backOut(ann, s.id, NOW)).state).toBe('withdrawn');
  await expect(takeShift(bob, s.id, undefined, NOW)).rejects.toThrow(/already dealt/);
  await offerShift(ann, 'a', {}, NOW);
});
