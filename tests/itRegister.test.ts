import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';
import { addStep, Change, decide, decideBy, Device, finishChange, giveBack, hoursToReport, Incident, itemProblem, ItItem, lastRun, OtherBackup, recordRun, removeAccess, sameAccessAs, saveIncident, saveItem, Software, whatNeedsDoing, whatTheyHave, yearlyCost } from '../packages/storage/src/itRegister';
import { incomingData, outgoingData } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const T = '2026-12-30', base = { createdAt: 'x', updatedAt: 'x' };
const device = (o: Partial<Device> = {}): Device => ({ id: 'd', kind: 'device', name: 'Laptop 1', type: 'Laptop', state: 'use', ...base, ...o });
const soft = (o: Partial<Software> = {}): Software => ({ id: 's', kind: 'software', name: 'Email', peopleIds: [], ...base, ...o });
const backup = (o: Partial<OtherBackup> = {}): OtherBackup => ({ id: 'b', kind: 'backup', name: 'Server', everyDays: 1, runs: [], ...base, ...o });
const ask = (o: Partial<Change> = {}): Change => ({ id: 'c', kind: 'change', name: 'Router', why: 'Old', undo: 'Put it back', state: 'asked', by: 'Ann', ...base, ...o });
const inc = (o: Partial<Incident> = {}): Incident => ({ id: 'i', name: 'Lost phone', foundAt: '2026-12-29T12:00:00.000Z', what: '', personalData: 'unsure', report: 'undecided', state: 'open', steps: [], ...base, ...o });
const person = (id: number, o: object = {}) => ({ id, name: `P${id}`, status: 'Active', ...o });
const run = (on: string, what: 'ran' | 'restored' = 'ran', ok = true) => ({ id: `${on}${what}${ok}`, on, what, ok });
const todo = (items: ItItem[], people: any[] = [], incidents: Incident[] = [], now = Date.parse('2026-12-30T12:00:00Z')) => whatNeedsDoing(items, incidents, people, T, now);

beforeEach(async () => { await db.itItems.clear(); await db.securityIncidents.clear(); });

describe('people', () => {
  it('says what somebody has, without what’s spare or ended', () => {
    const h = whatTheyHave([device({ holderId: 1 }), device({ id: 'x', holderId: 2 }), device({ id: 'y', holderId: 1, state: 'gone' }), soft({ peopleIds: [1, 2] }), soft({ id: 'z', peopleIds: [1], ended: true })], 1);
    expect([h.devices.map((d) => d.id), h.software.map((s) => s.id)]).toEqual([['d'], ['s']]);
  });
  it('chases leavers, and harder once they’ve gone', () => {
    const items = [device({ holderId: 1 }), soft({ peopleIds: [1] })];
    expect(todo(items, [person(1)])).toEqual([]);
    expect(todo(items, [person(1, { handoverActive: true })])).toMatchObject([{ urgent: false, personId: 1, text: 'P1 is leaving and has 1 device and access to 1 system' }]);
    expect(todo(items, [person(1, { status: 'Dormant' })])).toMatchObject([{ urgent: true, where: 'people' }]);
    expect(todo([], [person(1, { status: 'Dormant' })])).toEqual([]);
  });
  it('takes kit and access back', async () => {
    await db.itItems.bulkPut([{ ...device({ holderId: 1 }), syncId: 'keep', syncRefs: { holderId: { $ref: 'gone' } } } as any, soft({ peopleIds: [1, 2] })]);
    await giveBack('d'); await removeAccess('s', 1);
    const d = (await db.itItems.get('d')) as any;
    expect(d).toMatchObject({ state: 'spare', syncId: 'keep' }); expect(d.holderId).toBeUndefined(); expect(d.syncRefs).toBeUndefined();
    expect(await db.itItems.get('s')).toMatchObject({ peopleIds: [2] });
    await expect(giveBack('s')).rejects.toThrow('isn’t here');
  });
  it('gives a starter a colleague’s systems, once, and no kit', async () => {
    await db.itItems.bulkPut([device({ holderId: 1 }), soft({ peopleIds: [1] }), soft({ id: 'e', name: 'Old', peopleIds: [1], ended: true })]);
    expect(await sameAccessAs(1, 2)).toEqual(['Email']); expect(await sameAccessAs(1, 2)).toEqual([]);
    expect(await db.itItems.get('s')).toMatchObject({ peopleIds: [1, 2] }); expect(await db.itItems.get('d')).toMatchObject({ holderId: 1 });
    await expect(sameAccessAs(1, 1)).rejects.toThrow();
  });
});

describe('saving', () => {
  it('refuses what can’t be right', () => {
    expect(itemProblem(device())).toBeNull();
    expect(itemProblem(device({ name: ' ' }))).toMatch('name');
    expect(itemProblem(device({ state: 'gone', holderId: 1 }))).toMatch('Take it back');
    expect(itemProblem(device({ updatesEnd: '2026-02-30' }))).toMatch('date');
    expect(itemProblem(soft({ seats: 0 }))).toMatch('whole number');
    expect(itemProblem(soft({ cost: NaN }))).toMatch('number');
    expect(itemProblem(backup({ everyDays: undefined as any }))).toMatch('how often');
    expect(itemProblem(ask({ undo: '' }))).toMatch('undo');
  });
  it('keeps who made it and when', async () => {
    const a = await saveItem({ ...device(), id: '', createdAt: '' }, 'Ann'); const b = await saveItem({ ...a, name: ' New ' }, 'Bob');
    expect(b).toMatchObject({ id: a.id, by: 'Ann', name: 'New', createdAt: a.createdAt });
  });
});

describe('software', () => {
  it('adds up a year', () => expect(yearlyCost([soft({ cost: 10.1 }), soft({ cost: 100, every: 'year' }), soft({ cost: 5, ended: true }), soft()])).toBe(221.2));
  it('counts down to the last day to cancel, not the renewal', () => {
    expect(decideBy({ renewsOn: '2027-03-01', noticeDays: 30 })).toBe('2027-01-30');
    expect(todo([soft({ renewsOn: '2027-03-01', noticeDays: 30 })])).toEqual([]); // 31 days
    expect(todo([soft({ renewsOn: '2027-02-28', noticeDays: 30 })])[0]).toMatchObject({ urgent: false, text: expect.stringContaining('30 days left') });
    expect(todo([soft({ renewsOn: '2027-01-06' })])[0].urgent).toBe(true);
    expect(todo([soft({ renewsOn: '2027-01-06', noticeDays: 30 })])[0].text).toMatch('too late to cancel');
    expect(todo([soft({ renewsOn: '2026-12-29' })])[0].text).toMatch('has passed');
    expect(todo([soft({ renewsOn: '2027-01-06', ended: true })])).toEqual([]);
  });
  it('notices more people than it’s paid for', () => { expect(todo([soft({ seats: 1, peopleIds: [1, 2] })])[0].text).toMatch('paid for 1'); expect(todo([soft({ seats: 2, peopleIds: [1, 2] })])).toEqual([]); });
});

describe('kit', () => {
  it('warns about updates, encryption and warranties', () => {
    expect(todo([device({ updatesEnd: '2026-12-29' })])).toMatchObject([{ urgent: true }]);
    expect(todo([device({ updatesEnd: T })])).toMatchObject([{ urgent: false }]);
    expect(todo([device({ updatesEnd: '2027-03-31' })])).toEqual([]); // 91 days
    expect(todo([device({ updatesChecked: '2026-10-31' })])).toEqual([]); // 60 days
    expect(todo([device({ updatesChecked: '2026-10-30' })])).toHaveLength(1);
    expect(todo([device({ encrypted: 'no' })])).toHaveLength(1); expect(todo([device({ encrypted: 'no', type: 'Printer' })])).toEqual([]);
    expect(todo([device({ warrantyUntil: '2027-01-29' })])).toHaveLength(1); expect(todo([device({ warrantyUntil: '2026-12-29' })])).toEqual([]);
    expect(todo([device({ state: 'gone', updatesEnd: '2020-01-01', encrypted: 'no' })])).toEqual([]);
  });
});

describe('backups', () => {
  it('doesn’t trust one that failed, is late, or was never restored', () => {
    const fine = [run('2026-12-29'), run('2026-12-01', 'restored')];
    expect(todo([backup({ runs: fine })])).toEqual([]);
    expect(todo([backup()])).toMatchObject([{ urgent: true, text: expect.stringContaining('no backup recorded') }]);
    expect(todo([backup({ runs: [...fine, run(T, 'ran', false)] })])).toMatchObject([{ urgent: true, text: expect.stringContaining('failed') }]);
    expect(todo([backup({ runs: [run('2026-12-28'), fine[1]] })])[0].text).toMatch('2 days since');
    expect(todo([backup({ runs: [fine[0]] })])).toMatchObject([{ urgent: false, text: expect.stringContaining('never tested') }]);
    expect(todo([backup({ runs: [fine[0], run('2026-06-01', 'restored')] })])[0].text).toMatch('six months');
    expect(todo([backup({ runs: [...fine, run(T, 'restored', false)] })])).toMatchObject([{ urgent: true, text: expect.stringContaining('last try at restoring') }]);
    expect(todo([backup({ stopped: true })])).toEqual([]);
  });
  it('keeps the restore when lots of runs come after it', async () => {
    await db.itItems.put(backup()); await recordRun('b', { on: '2026-01-01', what: 'restored', ok: true }, T);
    for (let i = 0; i < 40; i++) await recordRun('b', { on: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10), what: 'ran', ok: true }, T);
    const b = (await db.itItems.get('b')) as OtherBackup;
    expect(b.runs).toHaveLength(31); expect(lastRun(b, 'restored')?.on).toBe('2026-01-01'); expect(lastRun(b, 'ran')?.on).toBe('2026-12-10');
    await expect(recordRun('b', { on: '2026-12-31', what: 'ran', ok: true }, T)).rejects.toThrow('hasn’t happened');
  });
});

describe('changes', () => {
  it('needs somebody else to agree, unless you’re on your own', async () => {
    await db.itItems.put(ask());
    await expect(decide('c', true, 'Ann', 2)).rejects.toThrow('Somebody other'); await expect(finishChange('c', true, '')).rejects.toThrow('agreed first');
    await decide('c', true, 'Bob', 2); expect(await db.itItems.get('c')).toMatchObject({ state: 'agreed', decidedBy: 'Bob' });
    await expect(decide('c', false, 'Cat', 2)).rejects.toThrow('already');
    await finishChange('c', false, ' Lost wifi '); expect(await db.itItems.get('c')).toMatchObject({ state: 'undone', result: 'Lost wifi' });
    await db.itItems.put(ask()); await decide('c', true, 'Ann', 1);
  });
});

describe('incidents', () => {
  it('counts 72 hours from finding out, until it’s decided', () => {
    const at = (iso: string) => Date.parse(iso);
    expect(hoursToReport(inc(), at('2026-12-29T12:00:00Z'))).toBe(72);
    expect(hoursToReport(inc(), at('2027-01-01T11:30:00Z'))).toBe(0); expect(hoursToReport(inc(), at('2027-01-01T12:00:01Z'))).toBe(-1);
    expect(hoursToReport(inc({ personalData: 'no' }))).toBeNull(); expect(hoursToReport(inc({ report: 'reported' }))).toBeNull();
    expect(todo([], [], [inc()])[0]).toMatchObject({ urgent: true, text: 'Lost phone: decide whether to report it, 48 hours left' });
    expect(todo([], [], [inc({ state: 'closed' })])).toEqual([]);
  });
  it('can’t be closed or waved through without a reason', async () => {
    await expect(saveIncident(inc({ state: 'closed' }))).rejects.toThrow('personal details'); await expect(saveIncident(inc({ state: 'closed', personalData: 'yes' }))).rejects.toThrow('reporting');
    await expect(saveIncident(inc({ report: 'not_needed' }))).rejects.toThrow('why'); await expect(saveIncident(inc({ foundAt: '2999-01-01T00:00:00Z' }))).rejects.toThrow('hasn’t happened');
    await saveIncident(inc()); await addStep('i', 'Wiped it', 'Ann'); expect((await db.securityIncidents.get('i'))!.steps).toMatchObject([{ text: 'Wiped it', by: 'Ann' }]);
  });
  it('is backed up, and never shared', () => {
    expect(SYNCED_TABLES.map((t) => t.table)).toContain('itItems'); expect(SYNCED_TABLES.map((t) => t.table)).not.toContain('securityIncidents');
    expect(EXCLUDED_TABLES.has('securityIncidents')).toBe(false);
  });
});

it('means the same people on a colleague’s computer, whose numbers are different', () => {
  const spec = SYNCED_TABLES.find((t) => t.table === 'itItems')!;
  const ix = (m: Record<string, number>) => ({ toSync: (_t: string, id: unknown) => Object.keys(m).find((k) => m[k] === id), toLocal: (_t: string, s: string) => m[s] }) as any;
  const sent = outgoingData(spec, soft({ peopleIds: [1, 2] }) as any, ix({ ann: 1, bob: 2 }));
  expect(JSON.stringify(sent)).toContain('ann');
  expect(incomingData(spec, sent, ix({ ann: 7, bob: 3 })).row.peopleIds).toEqual([7, 3]);
  expect(incomingData(spec, outgoingData(spec, device({ holderId: 2 }) as any, ix({ ann: 1, bob: 2 })), ix({ ann: 7, bob: 3 })).row.holderId).toBe(3);
});
