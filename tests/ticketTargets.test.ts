import { beforeEach, describe, expect, it, vi } from 'vitest';
import { moment } from '../packages/storage/src/booking';
import { CustomerTicket, db } from '../packages/storage/src/db';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { giveTicket, moveTicket, openTicket, recordReply, setWaiting } from '../packages/storage/src/customerTickets';
import { afterMinutes, alertsFor, cleanTargets, nextClock, openMinutes, results, share, showDue, standing, startingTargets, targetsProblem } from '../packages/storage/src/ticketTargets';

// UK times throughout, whatever the computer running this is set to, because a business in the UK goes by UK time.
const at = (d: number, h = 0, m = 0, month = 1) => moment(new Date(Date.UTC(2027, month - 1, d)).toISOString().slice(0, 10), h * 60 + m);
const iso = (n: number) => new Date(n).toISOString();
const T = startingTargets(iso(at(1)));
const none = new Set<string>();
const ticket = (p: Partial<CustomerTicket> = {}): CustomerTicket => ({ id: 't', ticketNumber: 'T1', customerName: 'Cafe', type: 'General', priority: 'High', status: 'New', description: 'x', history: [], openedAt: iso(at(4, 9)), updatedAt: '', ...p });
// 4 January 2027 is a Monday. High: reply in 4 hours, sorted out in 16.

describe('counting open hours', () => {
  it('skips nights, weekends and bank holidays', () => {
    expect(openMinutes(at(8, 16), at(11, 10), T, none)).toBe(120); // Friday 4pm to Monday 10am
    expect(openMinutes(at(8, 16), at(12, 10), T, new Set(['2027-01-11']))).toBe(120);
    expect(openMinutes(at(9, 10), at(10, 12), T, none)).toBe(0);
    expect(openMinutes(at(5), at(4), T, none)).toBe(0);
    expect(openMinutes(at(9), at(10), { ...T, always: true }, none)).toBe(1440);
  });
  it('finds when the time runs out', () => {
    expect(afterMinutes(at(8, 16), 120, T, none)).toBe(at(11, 10));
    expect(afterMinutes(at(9, 13), 60, T, none)).toBe(at(11, 10)); // opened on a Saturday
    expect(afterMinutes(at(4, 7), 480, T, none)).toBe(at(4, 17)); // before opening, and exactly closing time
    for (const [a, m] of [[at(4, 8), 1], [at(6, 16, 59), 700], [at(9), 2400]] as const) expect(openMinutes(a, afterMinutes(a, m, T, none), T, none)).toBeCloseTo(m, 6);
  });
  it('a day is still 9 to 5 when the clocks change', () => {
    // UK clocks go forward on 28 March 2027 and back on 31 October.
    for (const [m, d] of [[3, 26], [10, 29]] as const) expect(openMinutes(at(d, 9, 0, m), at(d + 3, 17, 0, m), T, none)).toBe(960);
  });
});

describe('one ticket', () => {
  it('asks for the reply first, then the fix', () => {
    expect(nextClock(standing(ticket(), T, none, at(4, 10))!)).toEqual({ what: 'reply', due: at(4, 13), mark: 'ok' });
    expect(standing(ticket(), T, none, at(4, 12))!.reply.mark).toBe('soon');
    expect(standing(ticket(), T, none, at(4, 13, 1))!.reply.mark).toBe('late');
    const r = ticket({ repliedAt: iso(at(4, 12, 59)) });
    expect(nextClock(standing(r, T, none, at(4, 14))!)).toEqual({ what: 'fix', due: at(5, 17), mark: 'ok' });
    expect(standing({ ...r, repliedAt: iso(at(4, 13, 1)) }, T, none, at(4, 14))!.reply.mark).toBe('missed');
    expect(standing(ticket({ status: 'Resolved', resolvedAt: iso(at(4, 10)) }), T, none, at(20))).toMatchObject({ reply: { mark: 'met' }, fix: { mark: 'met' } });
  });
  it('stops while waiting for the customer, and carries on with what was left', () => {
    const w = (to?: number) => ticket({ repliedAt: iso(at(4, 10)), waits: [{ from: iso(at(4, 11)), ...(to ? { to: iso(to) } : {}) }] });
    expect(standing(w(), T, none, at(25, 12))).toMatchObject({ paused: true, fix: { mark: 'paused' } });
    expect(standing(w(at(6, 11)), T, none, at(6, 12))!.fix).toEqual({ due: at(7, 17), mark: 'ok' }); // two working days later than it was
    // Already late when the waiting started: it doesn't become on time.
    expect(standing(ticket({ repliedAt: iso(at(4, 10)), waits: [{ from: iso(at(6, 12)) }] }), T, none, at(8, 12))!.fix.mark).toBe('late');
    // Waiting never covers a slow first reply.
    expect(standing(ticket({ waits: [{ from: iso(at(4, 9)) }] }), T, none, at(5, 12))!.reply.mark).toBe('late');
  });
  it('one that comes back gets a new clock for the fix', () => {
    expect(standing(ticket({ status: 'Ongoing', repliedAt: iso(at(4, 10)), reopenedAt: iso(at(18, 9)) }), T, none, at(18, 10))!.fix).toEqual({ due: at(19, 17), mark: 'ok' });
  });
  it('isn’t judged without targets, from before them, or if its record is broken', () => {
    expect(standing(ticket(), undefined, none)).toBeNull();
    expect(standing(ticket({ openedAt: '2026-12-31T10:00:00Z' }), T, none)).toBeNull();
    expect(standing(ticket({ openedAt: {} as any }), T, none)).toBeNull();
    expect(standing(ticket({ priority: 'toString' as any }), T, none)).toBeNull();
    expect(() => standing(ticket({ waits: [null, { from: 7 }, { from: 'x' }] as any, repliedAt: {} as any }), T, none, at(5))).not.toThrow();
  });
});

describe('who’s told', () => {
  const p = (id: number, name: string, department: string, tier: string, primaryManagerId?: number): any => ({ id, name, department, tier, primaryManagerId, status: 'Active' });
  const md = p(1, 'Mia', 'MD', 'Director'), boss = p(2, 'Bo', 'Customer Services', 'Manager', 1), cam = p(3, 'Cam', 'Customer Services', 'Staff', 2), dee = p(4, 'Dee', 'Customer Services', 'Staff', 2), sal = p(5, 'Sal', 'Sales', 'Manager', 1);
  const all = [md, boss, cam, dee, sal];
  const told = (t: CustomerTicket, now: number, people = all) => people.filter((x) => alertsFor(x, [t], people, T, none, now).length).map((x) => x.name).join();
  const mine = ticket({ assignedTo: ' cam ' });
  it('goes from the person, to their manager, to directors', () => {
    expect([told(mine, at(4, 10)), told(mine, at(4, 12, 30)), told(mine, at(4, 14)), told(mine, at(5, 13, 1))]).toEqual(['', 'Cam', 'Bo,Cam', 'Mia,Bo,Cam']);
    expect(told(ticket(), at(4, 12, 30))).toBe('Bo,Cam,Dee'); // nobody has it
  });
  it('directors hear straight away if there’s nobody in between', () => {
    expect(told(mine, at(4, 14), [md, p(3, 'Cam', 'Customer Services', 'Staff')])).toBe('Mia,Cam');
    expect(told(ticket(), at(4, 12, 30), [md])).toBe('Mia');
  });
  it('says nothing about ones that are resolved, waiting, or without targets', () => {
    expect(told(ticket({ status: 'Resolved', resolvedAt: iso(at(20)) }), at(20))).toBe('');
    expect(told(ticket({ assignedTo: 'Cam', repliedAt: iso(at(4, 10)), waits: [{ from: iso(at(4, 11)) }] }), at(20))).toBe('');
    expect(alertsFor(cam, [mine], all, undefined, none, at(20))).toEqual([]);
  });
});

describe('results', () => {
  it('counts what’s finished or already late, not what’s still going', () => {
    const r = results([
      ticket({ status: 'Resolved', repliedAt: iso(at(4, 10)), resolvedAt: iso(at(5, 10)) }),
      ticket({ status: 'Resolved', repliedAt: iso(at(4, 16)), resolvedAt: iso(at(8, 10)), priority: 'Urgent' }),
      ticket({ openedAt: iso(at(8, 9)) }),
      ticket({ openedAt: iso(at(5, 9)) }),
    ], T, none, 30, at(8, 10));
    expect([r.reply, r.fix, r.late, r.by.Urgent.fix]).toEqual([{ met: 1, of: 3 }, { met: 1, of: 3 }, 1, { met: 0, of: 1 }]);
    expect([share(r.reply), share({ met: 0, of: 0 })]).toEqual([33, null]);
    expect(results([ticket()], T, none, 2, at(20)).fix.of).toBe(0);
  });
  it('says when in words', () => {
    expect([showDue(at(4, 14, 30), at(4, 9)), showDue(at(5, 9, 15), at(4, 9)), showDue(at(3, 9), at(4, 9)), showDue(at(11, 10), at(4, 9))]).toEqual(['today 14:30', 'tomorrow 09:15', 'yesterday 09:00', expect.stringMatching(/^Mon,? 11 Jan, 10:00$/)]);
  });
});

describe('settings', () => {
  it('are off until set, survive sharing, and nonsense can’t break them', () => {
    expect(normaliseStructure(preset('flat')).tickets).toBeUndefined();
    expect(normaliseStructure({ ...preset('flat'), tickets: T }).tickets).toEqual(T);
    expect(cleanTargets({ since: 'x' })).toBeUndefined();
    expect(cleanTargets({ since: T.since, reply: { Urgent: -1, High: 'x', Normal: 3 }, days: [9, 'x'], opens: '18:00', closes: '09:00', directorsAfter: Infinity })).toEqual({ ...T, reply: { ...T.reply, Normal: 3 } });
  });
  it('say what’s wrong', () => {
    expect(targetsProblem(T)).toBeNull();
    expect(targetsProblem({ ...T, reply: { ...T.reply, High: 50 } })).toMatch(/High tickets should be answered before/);
    expect(targetsProblem({ ...T, opens: '18:00' })).toMatch(/open before/);
    expect(targetsProblem({ ...T, days: [] })).toMatch(/days/);
    expect(validateStructure({ ...preset('flat'), tickets: { ...T, fix: { ...T.fix, Normal: 0 } } })).toEqual([expect.stringMatching(/hours/)]);
  });
});

describe('working a ticket', () => {
  beforeEach(async () => { await db.customerTickets.clear(); });
  it('reply, wait, hand over, resolve, reopen', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: at(4, 9) });
    try {
      const { id } = await openTicket({ customerName: 'Cafe', type: 'General', priority: 'High', description: 'Cold tea' }, 'Cam');
      await expect(setWaiting(id, true, 'Cam')).rejects.toThrow(/reply first/);
      vi.setSystemTime(at(4, 10));
      expect(await recordReply(id, 'Cam', ' On it ')).toMatchObject({ status: 'Ongoing', repliedAt: iso(at(4, 10)), assignedTo: 'Cam' });
      vi.setSystemTime(at(4, 11));
      expect((await recordReply(id, 'Dee')).repliedAt).toBe(iso(at(4, 10)));
      await setWaiting(id, true, 'Cam'); await setWaiting(id, true, 'Cam');
      expect((await giveTicket(id, 'Dee', 'Cam')).assignedTo).toBe('Dee');
      vi.setSystemTime(at(5, 11));
      const done = await moveTicket(id, 'Resolved', 'Dee', 'New pot');
      expect(done.waits).toEqual([{ from: iso(at(4, 11)), to: iso(at(5, 11)) }]);
      expect(done.history.map((h) => h.text)).toEqual(['Opened', 'Replied to the customer: On it', 'Replied to the customer', 'Waiting for the customer', 'Given to Dee', 'Resolved: New pot']);
      await expect(recordReply(id, 'Dee')).rejects.toThrow(/Reopen/);
      vi.setSystemTime(at(6, 9));
      expect(await moveTicket(id, 'Ongoing', 'Dee')).toMatchObject({ reopenedAt: iso(at(6, 9)), resolvedAt: undefined });
    } finally { vi.useRealTimers(); }
  });
});
