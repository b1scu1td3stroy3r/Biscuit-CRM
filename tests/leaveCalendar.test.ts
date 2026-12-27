import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { calendarNeedsWork, removeLeaveEntry, syncLeaveCalendar, CalendarAccess } from '../packages/storage/src/leaveCalendar';

const google: CalendarAccess = { provider: 'google', token: 't' };
const microsoft: CalendarAccess = { provider: 'microsoft', token: 't' };
const leave = (over: object = {}): any => ({ employeeName: 'Pat', department: 'Sales', leaveType: 'Annual Leave', startDate: '2027-02-08', endDate: '2027-02-10', days: 3, status: 'Approved', ...over });

/** A stand-in calendar: holds entries, and refuses deletes with `refuse` when set. */
function calendar(refuse?: number | 'offline') {
  const entries = new Set<string>();
  const state = { entries, refuse, deletes: 0, onAdd: async () => {} };
  let n = 0;
  vi.stubGlobal('fetch', async (url: string, o: any) => {
    await new Promise(r => setTimeout(r, 5));
    if (o.method === 'DELETE') {
      state.deletes++;
      if (state.refuse === 'offline') throw new TypeError('Failed to fetch');
      if (state.refuse) return { ok: false, status: state.refuse };
      return { ok: entries.delete(url.split('/').pop()!), status: 404 };
    }
    const id = `e${++n}`;
    entries.add(id);
    await state.onAdd();
    return { ok: true, status: 200, json: async () => ({ id }) };
  });
  return state;
}
const all = () => db.leaveRequests.toArray();

beforeEach(async () => { await db.leaveRequests.clear(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('taking leave out of the calendar', () => {
  it.each([401, 403, 429, 500, 'offline'] as const)('says so when the calendar refuses (%s)', async (why) => {
    calendar(why);
    for (const cal of [google, microsoft]) expect(await removeLeaveEntry(cal, 'e1')).toBe(false);
  });

  it('is done when the entry goes, or had already gone', async () => {
    const c = calendar();
    c.entries.add('e1');
    expect(await removeLeaveEntry(google, 'e1')).toBe(true);
    expect(c.entries.size).toBe(0);
    for (const cal of [google, microsoft]) expect(await removeLeaveEntry(cal, 'e1')).toBe(true);
  });

  it('isn’t done when there’s no calendar signed in', async () => {
    const c = calendar();
    expect(await removeLeaveEntry(null, 'e1')).toBe(false);
    expect(c.deletes).toBe(0);
  });

  it.each([google, microsoft])('remembers a declined entry until the calendar lets it go ($provider)', async (cal) => {
    const c = calendar(403);
    c.entries.add('e9');
    await db.leaveRequests.add(leave({ status: 'Declined', calendarEventId: 'e9' }));
    await syncLeaveCalendar(await all(), 'Pat', async () => cal);
    expect((await all())[0].calendarEventId).toBe('e9');
    expect(calendarNeedsWork(await all())).toBe(true);

    c.refuse = undefined;
    await syncLeaveCalendar(await all(), 'Pat', async () => cal);
    expect((await all())[0].calendarEventId).toBeUndefined();
    expect(c.entries.size).toBe(0);
    expect(calendarNeedsWork(await all())).toBe(false);
  });
});

describe('putting approved leave in the calendar', () => {
  it('adds each booking once, even when a save sets off another run', async () => {
    const c = calendar();
    await db.leaveRequests.bulkAdd([leave(), leave({ startDate: '2027-03-01', endDate: '2027-03-02' }), leave({ startDate: '2027-04-01', endDate: '2027-04-01' })]);
    const before = await all();
    const first = syncLeaveCalendar(before, 'Pat', async () => google);
    await new Promise(r => setTimeout(r, 8));
    await Promise.all([first, syncLeaveCalendar(before, 'Pat', async () => google), syncLeaveCalendar(await all(), 'Pat', async () => google)]);
    expect(c.entries.size).toBe(3);
    expect(new Set((await all()).map(r => r.calendarEventId)).size).toBe(3);
  });

  it('takes the entry back out if the leave was cancelled meanwhile', async () => {
    const c = calendar();
    const id = await db.leaveRequests.add(leave());
    c.onAdd = async () => { await db.leaveRequests.delete(id); };
    await syncLeaveCalendar(await all(), 'Pat', async () => google);
    expect(c.entries.size).toBe(0);
  });

  it('leaves pending leave alone, and leave asked for on another computer', async () => {
    const c = calendar();
    await db.leaveRequests.bulkAdd([leave({ status: 'Pending' }), leave({ leaveType: undefined, synced: true })]);
    expect(calendarNeedsWork(await all())).toBe(false);
    await syncLeaveCalendar(await all(), 'Pat', async () => google);
    expect(c.entries.size).toBe(0);
  });
});
