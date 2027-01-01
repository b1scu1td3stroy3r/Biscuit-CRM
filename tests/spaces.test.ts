import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { answerBooking, bookSpace, cancelBooking, careOf, doubleBooked, freeSpaces, onDay, saveSpace, Space, SpaceBooking, stopSpace } from '../packages/storage/src/spaces';

const p = (id: number, tier: string) => ({ id, name: `P${id}`, tier, department: 'Sales' }) as unknown as EmployeeProfile, man = p(1, 'Manager'), ann = p(2, 'Staff'), bob = p(3, 'Staff'), lead = p(4, 'Team Leader');
const NOW = '2026-12-30T10:00'; let room: Space;
const b = (o = {}) => ({ spaceId: room.id, from: '2027-01-04T09:00', to: '2027-01-04T10:00', what: 'Stand-up', ...o });
beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([man, ann, bob, lead]); room = await saveSpace(lead, { name: 'Big room', kind: 'room', seats: 6 }); });

describe('booking', () => {
  it('goes to one person at a time, end to end', async () => {
    await bookSpace(ann, b(), NOW);
    for (const o of [{}, { from: '2027-01-04T09:59', to: '2027-01-04T11:00' }, { from: '2027-01-03T09:00', to: '2027-01-05T09:00' }]) expect((await bookSpace(bob, b(o), NOW)).clash.map((x) => x.byName)).toEqual(['P2']);
    for (const o of [{ from: '2027-01-04T10:00', to: '2027-01-04T11:00' }, { from: '2027-01-04T08:00', to: '2027-01-04T09:00' }]) expect((await bookSpace(bob, b(o), NOW)).booked).toHaveLength(1);
    expect(await db.spaceBookings.count()).toBe(3);
  });
  it('refuses what can’t be', async () => {
    for (const [o, m] of [[{ what: ' ' }, /what it’s for/], [{ to: '2027-01-04T09:00' }, /after it starts/], [{ from: '2026-12-29T09:00', to: '2026-12-30T10:00' }, /has gone/], [{ from: '2027-02-30T09:00' }, /starts and ends/], [{ from: '', to: '' }, /starts and ends/], [{ to: '2027-02-05T09:00' }, /31 days/], [{ from: '2028-02-01T09:00', to: '2028-02-01T10:00' }, /year ahead/], [{ people: 7 }, /up to 6/], [{ people: 0.5 }, /how many/], [{ weeks: 27 }, /26 weeks/], [{ weeks: NaN }, /26 weeks/], [{ to: '2027-01-12T09:00', weeks: 2 }, /longer than a week/]] as const) await expect(bookSpace(ann, b(o), NOW)).rejects.toThrow(m);
    await stopSpace(lead, room.id, true); await expect(bookSpace(ann, b(), NOW)).rejects.toThrow(/any more/);
    await expect(saveSpace(ann, { name: 'Den', kind: 'room' })).rejects.toThrow(/team leader/);
  });
  it('repeats, and books nothing if a week’s taken unless told to', async () => {
    await bookSpace(bob, b({ from: '2027-01-11T09:30', to: '2027-01-11T12:00' }), NOW);
    const no = await bookSpace(ann, b({ weeks: 4 }), NOW);
    expect([no.booked.length, no.clash.length, await db.spaceBookings.count()]).toEqual([0, 1, 1]);
    const yes = await bookSpace(ann, b({ weeks: 4, skip: true }), NOW);
    expect(yes.booked.map((x) => x.from.slice(0, 10))).toEqual(['2027-01-04', '2027-01-18', '2027-01-25']);
    expect(await cancelBooking(ann, yes.booked[1].id, NOW, true)).toBe(2);
    expect((await db.spaceBookings.get(yes.booked[0].id))!.state).toBe('booked');
  });
  it('is cancelled by whoever booked it or a manager, and not once it’s over', async () => {
    const x = (await bookSpace(ann, b(), NOW)).booked[0];
    await expect(cancelBooking(bob, x.id, NOW)).rejects.toThrow(/whoever booked/);
    await expect(cancelBooking(ann, x.id, '2027-01-04T10:00')).rejects.toThrow(/finished/);
    await cancelBooking(man, x.id, NOW); await expect(cancelBooking(ann, x.id, NOW)).rejects.toThrow(/already/);
    expect((await bookSpace(bob, b(), NOW)).booked).toHaveLength(1);
  });
});

describe('one a manager says yes to', () => {
  beforeEach(async () => { room = await saveSpace(lead, { name: 'Van', kind: 'vehicle', ask: true }); });
  it('is held while they decide, and never agreed by whoever asked', async () => {
    const x = (await bookSpace(ann, b(), NOW)).booked[0]; expect(x.state).toBe('asked');
    expect((await bookSpace(bob, b(), NOW)).clash).toHaveLength(1);
    for (const who of [ann, bob, lead]) await expect(answerBooking(who, x.id, true)).rejects.toThrow(/manager/);
    await answerBooking(man, x.id, false, 'MOT day'); await expect(answerBooking(man, x.id, true)).rejects.toThrow(/dealt with/);
    expect(await db.spaceBookings.get(x.id)).toMatchObject({ state: 'declined', note: 'MOT day' });
    expect((await bookSpace(man, b(), NOW)).booked[0].state).toBe('booked');
  });
  it('can’t be agreed by whoever asked, even once they’re a manager', async () => {
    const x = (await bookSpace(ann, b(), NOW)).booked[0];
    await expect(answerBooking({ ...ann, tier: 'Manager' } as EmployeeProfile, x.id, true)).rejects.toThrow(/manager/);
  });
  it('can’t be agreed over somebody else’s', async () => {
    const x = (await bookSpace(ann, b(), NOW)).booked[0]; await db.spaceBookings.add({ ...x, id: 'z', state: 'booked', byId: 3 });
    await expect(answerBooking(man, x.id, true)).rejects.toThrow(/Somebody else has it/);
  });
});

it('settles a double booking the same way on every computer', () => {
  const x = (id: string, createdAt: string, from: string, to: string, o = {}): SpaceBooking => ({ id, spaceId: 'r', spaceName: 'R', byId: 1, byName: id, what: '', from: `2027-01-04T${from}`, to: `2027-01-04T${to}`, state: 'booked', createdAt, updatedAt: '', ...o });
  const all = [x('late', '3', '09:00', '10:00'), x('early', '1', '09:30', '11:00'), x('next', '4', '10:00', '10:30'), x('gone', '0', '09:00', '12:00', { state: 'cancelled' }), x('other', '0', '09:00', '12:00', { spaceId: 'q' }), x('after', '5', '11:00', '12:00')];
  const say = (l: SpaceBooking[], at = NOW) => doubleBooked(l, at).map((d) => [d.mine.id, d.theirs.id]);
  expect(say(all)).toEqual([['late', 'early'], ['next', 'early']]); expect(say([...all].reverse())).toEqual(say(all));
  expect(say(all, '2027-01-04T12:00')).toEqual([]);
  // One that lost doesn't knock out another that would have been fine without it.
  expect(say([x('a', '1', '09:00', '10:00'), x('b', '2', '09:30', '11:00'), x('c', '3', '10:30', '11:30')])).toEqual([['b', 'a']]);
  expect(say([x('b', '1', '09:00', '10:00'), x('a', '1', '09:00', '10:00')])).toEqual([['b', 'a']]);
});

it('says what’s free, what’s on, and what isn’t fit to use', async () => {
  const den = await saveSpace(lead, { name: 'Den', kind: 'room', seats: 2 }), hall = await saveSpace(lead, { name: 'Hall', kind: 'room' });
  await expect(saveSpace(lead, { name: ' den ', kind: 'kit' })).rejects.toThrow(/called that/);
  await bookSpace(ann, b({ from: '2027-01-04T22:00', to: '2027-01-05T02:00' }), NOW);
  const all = await db.spaceBookings.toArray(), spaces = [hall, room, den], free = (n?: number) => freeSpaces(spaces, all, '2027-01-04T23:00', '2027-01-04T23:30', n).map((s) => s.name);
  expect([free(), free(3), freeSpaces(spaces, all, '2027-01-05T02:00', '2027-01-05T03:00', 3).map((s) => s.name)]).toEqual([['Den', 'Hall'], ['Hall'], ['Big room', 'Hall']]);
  expect(['2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06'].map((d) => onDay(all, room.id, d).length)).toEqual([0, 1, 1, 0]);
  const e: any = { id: 'e', name: 'Van', everyMonths: 12, firstDue: '2026-12-01' };
  expect([careOf({ ...room, equipmentId: 'e' }, [e], [], '2026-12-30'), careOf({ ...room, equipmentId: 'e' }, [e], [], '2026-12-01'), careOf(room, [e], [], '2026-12-30')]).toEqual(['Its service is overdue.', null, null]);
  await db.equipment.add({ ...e, retired: true }); const van = await saveSpace(lead, { name: 'Van', kind: 'vehicle', equipmentId: 'e' });
  await expect(bookSpace(ann, b({ spaceId: van.id }), NOW)).rejects.toThrow(/retired/);
});
