import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayAfter, syncLeaveToGoogleCalendar, syncLeaveToMicrosoftCalendar } from '../packages/storage/src/calendarSync';

afterEach(() => vi.unstubAllGlobals());
const leave = { employeeName: 'Pat', startDate: '2027-02-08', endDate: '2027-02-10', leaveType: 'Sick Leave', notes: 'private' } as any;
const sent = async (f: typeof syncLeaveToGoogleCalendar) => {
  let body = '';
  vi.stubGlobal('fetch', async (_: string, o: any) => { body = o.body; return { ok: true, json: async () => ({ id: 'e' }) }; });
  await f('t', leave);
  return body;
};

describe('leave in the calendar', () => {
  it('covers the last day in Google, which leaves out the end date', async () => {
    expect(JSON.parse(await sent(syncLeaveToGoogleCalendar))).toMatchObject({ start: { date: '2027-02-08' }, end: { date: '2027-02-11' } });
    expect([dayAfter('2027-02-28'), dayAfter('2028-02-28'), dayAfter('2026-12-31'), dayAfter('2027-03-28')]).toEqual(['2027-03-01', '2028-02-29', '2027-01-01', '2027-03-29']);
  });
  it('says only that the person is away, not why', async () => {
    for (const f of [syncLeaveToGoogleCalendar, syncLeaveToMicrosoftCalendar]) expect(await sent(f)).not.toMatch(/sick|private/i);
  });
});
