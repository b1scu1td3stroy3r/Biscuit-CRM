import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { areaFromAnswers, cleanTerritories, leadPicker, splitAreas, territoriesProblem, Territory, territoryFinder } from '../packages/storage/src/territories';
import { planShareOut, shareOut } from '../packages/storage/src/territoryStore';
import { saveStructure } from '../packages/storage/src/approvals';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { newWebForm, receive } from '../packages/storage/src/webFormStore';

const t = (name: string, areas: string, people = ['Priya'], rest = false): Territory => ({ id: name, name, areas: splitAreas(areas), people, ...(rest ? { rest } : {}) });
const where = (list: Territory[]) => { const f = territoryFinder(list); return (a: string) => f(a)?.name ?? null; };

describe('matching an address', () => {
  it('reads postcodes by district, not by their first letters', () => {
    const f = where([t('one', 'WA1'), t('west', 'W'), t('w1', 'W1'), t('ranges', 'M1-M9, CH1 to 4'), t('sector', 'SW1A 1')]);
    expect(f('1 High St, Warrington, WA1 1AA')).toBe('one');
    expect(f('1 High St, wa11aa')).toBe('one');
    expect(f('WA11 0AA')).toBeNull();
    expect(f('WA12 8AB')).toBeNull();
    expect(f('W2 1AA')).toBe('west');
    expect(f('W1A 1AA')).toBe('w1');
    expect(f('W12 7RJ')).toBe('west');
    expect([f('M9 4AB'), f('M11 1AA'), f('M111AE'), f('CH4 8AA'), f('CH5 1AA')]).toEqual(['ranges', null, null, 'ranges', null]);
    expect([f('SW1A 1AA'), f('SW1A 2AA')]).toEqual(['sector', null]);
    expect(f('WA1')).toBe('one');
  });
  it('gives it to the smallest area that fits, whatever the order', () => {
    const list = [t('all WA', 'WA'), t('town', 'Warrington'), t('district', 'WA4'), t('street', 'WA4 6AB')];
    for (const l of [list, [...list].reverse()]) {
      const f = where(l);
      expect(['2 Rd, Widnes, WA8 1AA', '2 Rd, Warrington, WA1 1AA', '2 Rd, Warrington, WA4 1AA', '2 Rd, Warrington, WA4 6AB'].map(f)).toEqual(['all WA', 'town', 'district', 'street']);
    }
  });
  it('matches whole places, so a road named after a town doesn’t count', () => {
    const f = where([t('bath', 'Bath'), t('wales', 'Cardiff, Ynys Môn'), t('france', 'France')]);
    expect(f('12 Bath Road, London, N1 1AA')).toBeNull();
    expect([f('12 High St\nBath\nBA1 1AA'), f('12 High St, Bath BA1 1AA'), f('3 Quay Street Cardiff'), f('4 Rd, Ynys Mon'), f('Lyon, FRANCE')]).toEqual(['bath', 'bath', 'wales', 'wales', 'france']);
  });
  it('sends what’s left, and anyone with no address, to whoever takes the rest', () => {
    const f = where([t('a', 'WA'), t('rest', '', ['Sam'], true)]);
    expect([f('WA1 1AA'), f('E1 1AA'), f(''), where([t('a', 'WA')])('')]).toEqual(['a', 'rest', 'rest', null]);
  });
});

describe('setting them up', () => {
  it('says what’s wrong', () => {
    expect(territoriesProblem([t('a', 'WA')])).toBeNull();
    expect(territoriesProblem([t('', 'WA')])).toMatch(/name/);
    expect(territoriesProblem([t('a', '')])).toMatch(/areas/);
    expect(territoriesProblem([t('a', 'WA', [])])).toMatch(/who looks after/);
    expect(territoriesProblem([t('a', 'wa1'), t('b', 'WA1')])).toMatch(/both a and b/);
    expect(territoriesProblem([t('a', '', ['x'], true), t('b', '', ['x'], true)])).toMatch(/only one/);
    expect(validateStructure({ ...preset('flat'), territories: [t(' ', 'WA')] })).toHaveLength(1);
  });
  it('reads damaged ones safely and leaves a business without any alone', () => {
    expect(cleanTerritories([null, 4, { id: 'a', name: 7, areas: 'WA', people: [null, 'P', 'P'], rest: 'yes' }, { id: 'a' }])).toEqual([{ id: 'a', name: '', areas: [], people: ['P'] }]);
    expect(normaliseStructure({}).territories).toBeUndefined();
    expect(normaliseStructure({ territories: [t('a', 'WA')] } as any).territories).toEqual([t('a', 'WA')]);
  });
  it('reads where someone is from a form, not from their message', () => {
    const a = (key: string, label: string, value: string) => ({ key, label, value });
    expect(areaFromAnswers([a('name', 'Your name', 'Jo'), a('postcode', 'Your postcode', ' WA1  1AA ')])).toBe('WA1 1AA');
    expect(areaFromAnswers([a('x1', 'Which town are you in?', 'Bath')])).toBe('Bath');
    expect(areaFromAnswers([a('x1', 'Anything else?', 'We moved, M1 1AE now')])).toBe('We moved, M1 1AE now');
    expect(areaFromAnswers([a('email', 'Email address', 'jo@x.test'), a('message', 'How can we help?', 'My mum is at WA1 1AA')])).toBe('');
  });
});

const staff = (id: number, name: string, o = {}) => ({ id, name, tier: 'junior', department: 'Sales', role: 'Rep', email: `${name}@x.test`, status: 'Active', ...o } as any);
describe('choosing who', () => {
  const today = '2026-12-28';
  const pick = (o = {}) => leadPicker({ territories: [t('a', 'WA', ['Ann', 'Bob'])], roster: [staff(1, 'Ann'), staff(2, 'Bob')], leave: [], contacts: [], today, ...o });
  const wa = { billingAddress: 'WA1 1AA', stage: 'Lead' as const };
  it('takes turns by who has the fewest open leads', () => {
    const p = pick({ contacts: [{ accountManager: 'ann', stage: 'Lead' }, { accountManager: 'Bob', stage: 'Customer Service' }, { accountManager: 'Bob', stage: 'Lead', isDeleted: true }] });
    expect([p(wa), p(wa), p(wa)].map((g) => g!.person.name)).toEqual(['Bob', 'Ann', 'Bob']);
  });
  it('passes over someone on leave, unless nobody else is there', () => {
    const off = (id: number, status = 'Approved') => ({ employeeId: id, status, startDate: '2026-12-24', endDate: '2026-12-28' });
    expect(pick({ leave: [off(1)] })(wa)!.person.name).toBe('Bob');
    expect(pick({ leave: [off(1, 'Pending')] })(wa)!.person.name).toBe('Ann');
    expect(pick({ leave: [off(1), off(2)] })(wa)!.person.name).toBe('Ann');
    expect(pick({ roster: [staff(1, 'Ann', { status: 'Dormant' })] })(wa)).toBeNull();
  });
});

describe('customers', () => {
  const add = (o = {}) => db.contacts.add({ accountNumber: 'A', name: 'Jo', email: '', stage: 'Lead', ...o } as any) as Promise<number>;
  beforeEach(async () => {
    await Promise.all([db.contacts, db.settings, db.employees, db.leaveRequests, db.auditLogs, db.outbox, db.webForms, db.enquiries].map((x: any) => x.clear()));
    await db.employees.bulkPut([staff(1, 'Ann'), staff(2, 'Bob'), staff(3, 'Cy')]);
    await saveStructure({ ...preset('flat'), territories: [t('a', 'WA', ['Ann']), t('b', 'M', ['Bob', 'Cy'])] });
  });
  const form = newWebForm('Contact us');
  const send = (id: string, email: string, extra: any[] = []) => receive({ id, receivedAt: '2026-12-28T09:00:00.000Z', body: JSON.stringify({ form: form.id, answers: [{ key: 'name', label: 'Name', value: 'Jo' }, { key: 'email', label: 'Email', value: email }, ...extra] }) });
  it('gives a website lead to whoever covers their postcode', async () => {
    await db.webForms.put(form);
    const e = await send('e1', 'jo@x.test', [{ key: 'postcode', label: 'Your postcode', value: 'WA1 1AA' }]);
    expect(await db.contacts.get(e!.contactId!)).toMatchObject({ accountManager: 'Ann', ownerId: 1, leadArea: 'WA1 1AA' });
    const none = await send('e2', 'al@x.test');
    expect((await db.contacts.get(none!.contactId!))!.accountManager).toBeUndefined();
    // Anyone can type a customer's email, so an existing one never changes hands.
    const id = await add({ email: 'known@x.test', accountManager: 'Cy' });
    await send('e3', 'known@x.test', [{ key: 'postcode', label: 'Your postcode', value: 'WA1 1AA' }]);
    expect((await db.contacts.get(id))!.accountManager).toBe('Cy');
  });
  it('shares out only people nobody has, or everyone outside their area', async () => {
    const lost = await add({ billingAddress: 'WA1 1AA', accountManager: 'Left Last Year' });
    const none = await add({ billingAddress: 'M1 1AE' });
    const wrong = await add({ billingAddress: 'M2 1AE', accountManager: 'Ann' });
    const right = await add({ billingAddress: 'M3 1AE', accountManager: 'cy' });
    await add({ billingAddress: 'E1 1AA' });
    await add({ billingAddress: 'WA1 1AA', isDeleted: true });
    const a = await planShareOut('unowned');
    expect(a.moves.map((m) => [m.id, m.to])).toEqual([[lost, 'Ann'], [none, 'Bob']]);
    expect(a.noArea).toBe(1);
    expect((await planShareOut('all')).moves.map((m) => m.id)).toEqual([lost, none, wrong]);
    // Someone took one on while the list was on screen.
    await db.contacts.update(none, { accountManager: 'Cy' });
    expect(await shareOut(a.moves, 'Boss')).toBe(1);
    expect(await db.contacts.get(lost)).toMatchObject({ accountManager: 'Ann', ownerId: 1, synced: false });
    expect((await db.contacts.get(none))!.accountManager).toBe('Cy');
    expect((await db.contacts.get(right))!.accountManager).toBe('cy');
    expect((await db.auditLogs.toArray())[0].details).toBe('Shared out 1 customer by area: Ann 1');
  });
});
