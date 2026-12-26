import { describe, expect, it } from 'vitest';
import { canDecide, DEFAULT_LEAVE_SETTINGS as S, leaveBalance } from '../packages/storage/src/leave';
import { leaverHoliday, leaverPrivateDays } from '../packages/storage/src/peopleOps';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, buildRefIndex, LocalTable, recordLocalChanges, Row } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const SPEC = SYNCED_TABLES.find((t) => t.table === 'leaveRequests')!;

class Table implements LocalTable {
  rows = new Map<number, Row>();
  constructor(private next: number) {}
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(row: Row) { const id = this.next++; this.rows.set(id, { ...row, id }); return id; }
  async update(key: any, c: Row) { const m: Row = { ...this.rows.get(key), ...c }; for (const k of Object.keys(c)) if (c[k] === undefined) delete m[k]; this.rows.set(key, m); }
  async remove(key: any) { this.rows.delete(key); }
}

function team() {
  const cloud = new MemoryCloud();
  cloud.createSpace('co', 'Company', { sam: 'write', mia: 'write' });
  // Staff have different numbers on each computer.
  const dev = (user: string, start: number, samId: number, miaId: number) => {
    const t = new Table(start), meta: BridgeMeta = { known: {} }, engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user));
    const ix = buildRefIndex({ employee: [{ id: samId, syncId: 'emp-sam' }, { id: miaId, syncId: 'emp-mia' }] });
    return { t, engine, one: () => [...t.rows.values()][0], sync: async () => {
      await recordLocalChanges(engine, t, SPEC, 'co', meta, ix); await engine.sync('co'); await applyRemoteChanges(engine, t, SPEC, 'co', meta, ix);
    } };
  };
  return { sam: dev('sam', 1, 3, 4), mia: dev('mia', 50, 71, 72), sent: () => [...cloud.spaces.get('co')!.files.values()].map((f) => f.body).join('') };
}
const request = {
  employeeName: 'Sam', employeeId: 3, department: 'Sales', leaveType: 'Sick Leave', startDate: '2026-06-01', endDate: '2026-06-03', days: 3,
  notes: 'knee operation', reason: 'surgery', calendarEventId: 'cal-sam', status: 'Pending', approverId: 4, approverName: 'Mia', createdAt: '2026-05-01T09:00:00Z',
};
const miasStaff: any[] = [{ id: 71, name: 'Sam', department: 'Sales', tier: 'Staff', primaryManagerId: 72 }, { id: 72, name: 'Mia', department: 'Sales', tier: 'Manager' }];

describe('leave through team sync', () => {
  it('reaches the approver, and the decision comes back without losing the type or note', async () => {
    const { sam, mia, sent } = team();
    await sam.t.add(request);
    await sam.sync(); await mia.sync();
    const got = mia.one();
    expect(got).toMatchObject({ employeeName: 'Sam', employeeId: 71, approverId: 72, startDate: '2026-06-01', endDate: '2026-06-03', days: 3, status: 'Pending' });
    expect(canDecide(miasStaff[1], got as any, miasStaff)).toBe(true);

    await mia.t.update(got.id, { status: 'Approved', reviewedBy: 'Mia', reviewedAt: '2026-05-02T09:00:00Z', decisionNote: 'get well soon' });
    await mia.sync(); await sam.sync(); await mia.sync();
    expect(sam.one()).toMatchObject({ status: 'Approved', reviewedBy: 'Mia', leaveType: 'Sick Leave', notes: 'knee operation', calendarEventId: 'cal-sam', employeeId: 3 });
    expect(mia.one().decisionNote).toBe('get well soon');
    expect([...sam.engine.conflicts(), ...mia.engine.conflicts()]).toEqual([]);
    for (const secret of ['Sick', 'knee', 'surgery', 'get well', 'cal-sam', 'leaveType', 'notes']) expect(sent(), secret).not.toContain(secret);
  });

  it('keeps any field nobody has listed private, and refuses one sent by another copy', async () => {
    const { sam, mia, sent } = team();
    await sam.t.add({ ...request, doctorsLetter: 'letter.pdf' });
    await sam.sync();
    expect(sent()).not.toContain('letter.pdf');
    const r = sam.engine.list('leaveRequest')[0];
    sam.engine.put('co', 'leaveRequest', r.id, { ...r.data, leaveType: 'Sick Leave', days: 2 });
    await sam.engine.sync('co'); await mia.sync();
    expect(mia.one().days).toBe(2);
    expect(mia.one()).not.toHaveProperty('leaveType');
  });

  it('cancelling takes it off the approver’s computer', async () => {
    const { sam, mia } = team();
    const id = await sam.t.add(request);
    await sam.sync(); await mia.sync();
    await sam.t.remove(id);
    await sam.sync(); await mia.sync();
    expect(mia.t.rows.size).toBe(0);
  });

  it('leave of a private type is reported, not guessed to be holiday', () => {
    const e: any = { id: 71, name: 'Sam' }, off: any = { employeeId: 71, employeeName: 'Sam', startDate: '2026-06-01', endDate: '2026-06-03', days: 3, status: 'Approved', synced: true };
    const b = leaveBalance(e, [off], S, new Set(), '2026-07-01');
    expect([b.taken, b.booked, b.typePrivate]).toEqual([0, 0, 3]);
    expect(leaveBalance(e, [{ ...off, leaveType: 'Annual Leave' }], S, new Set(), '2026-07-01')).toMatchObject({ taken: 3, typePrivate: 0 });
    // Older records made here without a type still count as holiday.
    expect(leaveBalance(e, [{ ...off, synced: undefined }], S, new Set(), '2026-07-01')).toMatchObject({ taken: 3, typePrivate: 0 });
    expect(leaverPrivateDays(e, [off], S, new Set(), '2026-06-02')).toBe(2);
    expect(leaverHoliday(e, [off], S, new Set(), '2026-07-01')).toBe(leaverHoliday(e, [], S, new Set(), '2026-07-01'));
  });
});
