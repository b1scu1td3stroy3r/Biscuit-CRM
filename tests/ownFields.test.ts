import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { loadStructure, saveStructure } from '../packages/storage/src/approvals';
import { automationProblems, newAutomation, newStep, Step } from '../packages/storage/src/automation';
import { runAutomations, switchOn } from '../packages/storage/src/automationRunner';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { groupFinder, groupProblems, newGroup, Rule, sayRule } from '../packages/storage/src/customerGroups';
import { toTable, withOwnFields } from '../packages/storage/src/accountingImport';
import { saveContacts } from '../packages/storage/src/accountingImportStore';
import { parseContactsCSV } from '../packages/storage/src/importUtils';
import { finishJob } from '../packages/storage/src/jobStore';
import { cleanOwnFields, fieldsOn, fillWith, newOwnId, OWN_ID, ownCells, OwnField, ownFieldsProblem, OwnTest, ownValue, readOwn, showOwn, spellOwn, startTest, stillToFill, testHolds, testProblem } from '../packages/storage/src/ownFields';
import { ownFields, saveOwn } from '../packages/storage/src/ownFieldStore';
import { cleanSteps, NO_EVIDENCE, stepsProblem, stepState } from '../packages/storage/src/salesSteps';
import { moveStock } from '../packages/storage/src/stockStore';
import { ownQuestion, receive } from '../packages/storage/src/webFormStore';
import { cleanForm, STANDARD_FIELDS } from '../packages/storage/src/webForms';

const id = (n: number | string) => `o${String(n).padStart(14, '0')}`;
const F = (n: number, type: OwnField['type'], label: string, p: Partial<OwnField> = {}): OwnField => ({ id: id(n), on: 'customer', type, label, ...p });
const SIZE = F(3, 'choice', 'Size', { options: [{ id: id(31), label: 'Small' }, { id: id(32), label: 'Large' }] });
const RENEW = F(1, 'date', 'Renewal'), SPEND = F(2, 'money', 'Budget'), VIP = F(4, 'tick', 'VIP'), GATE = F(5, 'text', 'Gate code');
const ALL = [RENEW, SPEND, SIZE, VIP, GATE];
const setUp = (fields: OwnField[], over: object = {}) => saveStructure({ ...preset('flat'), ownFields: fields, ...over });
const store = new Map<string, string>();
const T0 = new Date('2027-01-04T09:00:00Z');
const person = (over: object = {}) => db.contacts.add({ accountNumber: 'A1', name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', ...over } as any) as Promise<number>;
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  await Promise.all(db.tables.map((t) => t.clear()));
});
afterEach(() => vi.unstubAllGlobals());

describe('the fields', () => {
  it('keeps good ones and drops anything else from a backup or colleague', () => {
    expect(OWN_ID.test(newOwnId())).toBe(true);
    const out = cleanOwnFields([RENEW, RENEW, { ...SPEND, id: '__proto__' }, { ...SPEND, id: 'vatNumber' }, { ...SPEND, on: 'constructor' }, { ...SPEND, type: 'toString' }, null, 'x', { ...SIZE, options: [{ id: id(31), label: 'A' }, { id: id(31), label: 'B' }, { id: 'bad', label: 'C' }] }, { ...GATE, must: true }, { ...F(9, 'text', 'Meter'), on: 'job', must: true, off: true, extra: 1 }]);
    expect(out).toEqual([RENEW, { ...SIZE, options: [{ id: id(31), label: 'A' }] }, GATE, { ...F(9, 'text', 'Meter'), on: 'job', must: true, off: true }]);
    expect(cleanOwnFields('x')).toEqual([]);
    const many = Array.from({ length: 40 }, (_, n) => F(100 + n, 'text', `f${n}`));
    expect(cleanOwnFields(many).length).toBe(30);
    expect(fieldsOn(cleanOwnFields([...many.slice(0, 20).map((f) => ({ ...f, off: true })), ...many.slice(20)]), 'customer').length).toBe(20);
  });
  it('says what’s wrong before it’s saved', () => {
    expect(ownFieldsProblem(ALL)).toBeNull();
    expect(ownFieldsProblem([F(1, 'text', ' ')])).toMatch(/customers: give each one a name/);
    expect(ownFieldsProblem([RENEW, F(8, 'text', 'renewal ')])).toMatch(/same name/);
    expect(ownFieldsProblem([RENEW, F(8, 'text', 'Renewal', { off: true })])).toBeNull();
    expect(ownFieldsProblem([RENEW, F(8, 'text', 'Renewal', { on: 'job' })])).toBeNull();
    for (const labels of [['A'], ['A', ' ']]) expect(ownFieldsProblem([{ ...SIZE, options: labels.map((label, n) => ({ id: id(n), label })) }])).toMatch(/at least two/);
    expect(ownFieldsProblem([{ ...SIZE, options: ['A', 'a'].map((label, n) => ({ id: id(n), label })) }])).toMatch(/same choice twice/);
    expect(validateStructure({ ...preset('flat'), ownFields: [F(1, 'text', '')] })).toHaveLength(1);
  });
  it('are saved with the business set-up, which team sync shares', async () => {
    await setUp(ALL);
    expect((await loadStructure()).ownFields).toEqual(ALL);
    expect(normaliseStructure({ ownFields: [{ id: 'x' }] } as any).ownFields).toBeUndefined();
    expect(await ownFields('job')).toEqual([]);
  });
});

describe('what’s in them', () => {
  it('reads what people type', () => {
    const r = (f: OwnField, t: string) => readOwn(f, t);
    expect(['1,250.5', '£1,250.505', '-3', 'abc', '1,2', '1e5', ' '].map((t) => r(SPEND, t))).toEqual([1250.5, 1250.51, -3, null, null, null, undefined]);
    expect(['31/01/2027', '1.2.2027', '2027-02-28', '30/02/2027', '2027-13-01', 'soon'].map((t) => r(RENEW, t))).toEqual(['2027-01-31', '2027-02-01', '2027-02-28', null, null, null]);
    expect(['Yes', 'x', 'no', 'maybe'].map((t) => r(VIP, t))).toEqual([true, true, undefined, null]);
    expect(['large', id(31), 'Huge'].map((t) => r(SIZE, t))).toEqual([id(32), id(31), null]);
    const web = F(6, 'link', 'Site');
    expect([r(web, 'https://example.com/a'), r(web, 'javascript:alert(1)')]).toEqual(['https://example.com/a', null]);
    expect(r(GATE, ' a   b ')).toBe('a b');
  });
  it('shows nothing for a value that doesn’t fit, and never runs a link that isn’t one', () => {
    expect(ownValue(RENEW, { [RENEW.id]: '2027-02-30' })).toBeUndefined();
    expect(ownValue(SPEND, { [SPEND.id]: '5' })).toBeUndefined();
    expect(ownValue(SPEND, { [SPEND.id]: NaN })).toBeUndefined();
    expect(ownValue(SIZE, { [SIZE.id]: id(99) })).toBeUndefined();
    expect(ownValue(F(6, 'link', 'Site'), { [id(6)]: 'javascript:alert(1)' })).toBeUndefined();
    expect(ownValue(GATE, Object.create({ [GATE.id]: 'inherited' }))).toBeUndefined();
    const v = { [RENEW.id]: '2027-01-31', [SPEND.id]: 1250.5, [SIZE.id]: id(32), [VIP.id]: true };
    expect(ALL.map((f) => showOwn(f, v))).toEqual(['31 January 2027', '£1,250.50', 'Large', 'Yes', '']);
    expect(ownCells(ALL, v)).toEqual(['31 January 2027', '1250.5', 'Large', 'Yes', '']);
  });
  it('saves only what changed, on the record as it is now', async () => {
    await setUp(ALL); const c = await person({ customFields: { vatNumber: 'GB1', creativeSignoffs: { a: 1 } }, synced: true });
    await Promise.all([saveOwn('customer', c, { [GATE.id]: '1234' }), saveOwn('customer', c, { [SPEND.id]: 0 })]);
    expect(await db.contacts.get(c)).toMatchObject({ synced: false, customFields: { vatNumber: 'GB1', creativeSignoffs: { a: 1 }, [GATE.id]: '1234', [SPEND.id]: 0 } });
    expect(await db.outbox.count()).toBe(2);
    await saveOwn('customer', c, { [GATE.id]: undefined, [VIP.id]: false });
    expect((await db.contacts.get(c))!.customFields).toEqual({ vatNumber: 'GB1', creativeSignoffs: { a: 1 }, [SPEND.id]: 0 });
    await expect(saveOwn('customer', c, { vatNumber: 'GB2' })).rejects.toThrow(/taken away/);
    await expect(saveOwn('customer', c, { [SIZE.id]: 'Huge' })).rejects.toThrow(/Size: choose one/);
    await expect(saveOwn('customer', 999, { [GATE.id]: 'x' })).rejects.toThrow(/no longer exists/);
  });
  it('stock keeps its fields when it moves', async () => {
    await setUp([{ ...GATE, on: 'stock' }]); await moveStock({ sku: 'A', name: 'A', type: 'opening', onHandDelta: 5, reservedDelta: 0 });
    const i = (await db.inventory.toArray())[0]; await saveOwn('stock', i.id!, { [GATE.id]: 'x' });
    await moveStock({ sku: 'A', type: 'dispatch', onHandDelta: -1, reservedDelta: 0 });
    expect((await db.inventory.get(i.id!))).toMatchObject({ onHand: 4, customFields: { [GATE.id]: 'x' } });
  });
});

describe('jobs', () => {
  const METER = F(7, 'number', 'Meter reading', { on: 'job', must: true });
  it('can’t be finished until what’s needed is filled in', async () => {
    await setUp([METER, F(8, 'tick', 'Tested', { on: 'job', must: true }), F(9, 'text', 'Extra', { on: 'job' })]);
    expect(stillToFill([METER, { ...METER, id: id(77), off: true }], {}).length).toBe(1);
    expect(stillToFill([METER], { [METER.id]: 0 })).toEqual([]);
    await db.jobs.put({ id: 'j1', number: 'JOB-1', customerName: 'Pat', title: 'Service', address: '1 High St', date: '2027-01-04', startTime: '09:00', plannedMinutes: 60, status: 'started', minutes: 0, pricing: 'fixed', fixedPrice: 10, materials: [], createdAt: '', updatedAt: '' });
    const done = { minutes: 30, materials: [], finishedOn: '2027-01-04' }, key = 'j1';
    await expect(finishJob(key, done)).rejects.toThrow(/Fill in Meter reading, Tested first/);
    await saveOwn('job', key, { [METER.id]: 0, [id(8)]: true });
    expect((await finishJob(key, done)).status).toBe('done');
  });
});

describe('customer groups', () => {
  const now = T0.getTime(), T = (op: OwnTest['op'], f: OwnField, value?: any, is = true): Rule => ({ kind: 'own', field: f.id, op, is, value });
  const who = (rules: Rule[], values: any[], fields: OwnField[] | undefined = ALL, match: 'all' | 'any' = 'all') => groupFinder(values.map((v, n) => ({ id: n, name: 'x', email: 'x', customFields: v })) as any, { calls: [], quotes: [], invoices: [], invites: [], responses: [], fields }, now)({ match, rules }).map((c) => c.id);
  it('asks about each kind', () => {
    const d = (x: string) => ({ [RENEW.id]: x });
    expect(who([T('next', RENEW, 30)], [d('2027-01-04'), d('2027-02-03'), d('2027-02-04'), d('2027-01-03'), {}])).toEqual([0, 1]);
    expect(who([T('last', RENEW, 30)], [d('2027-01-04'), d('2026-12-05'), d('2026-12-04'), d('2027-01-05'), undefined])).toEqual([0, 1]);
    const m = (x: any) => ({ [SPEND.id]: x });
    expect(who([T('least', SPEND, 100)], [m(100), m(99.99), {}, m('500')])).toEqual([0]);
    expect(who([T('most', SPEND, 100)], [m(100), m(101), {}])).toEqual([0]);
    expect(who([T('choice', SIZE, id(31))], [{ [SIZE.id]: id(31) }, { [SIZE.id]: id(32) }, {}])).toEqual([0]);
    expect(who([T('choice', SIZE, id(31), false)], [{ [SIZE.id]: id(31) }, { [SIZE.id]: id(32) }, {}])).toEqual([1, 2]);
    expect(who([T('has', GATE, ' AB ')], [{ [GATE.id]: 'xaby' }, {}])).toEqual([0]);
    expect(who([T('filled', VIP, undefined, false)], [{ [VIP.id]: true }, {}])).toEqual([1]);
  });
  it('means nobody, never everybody, if the field’s gone or the rule isn’t finished', () => {
    const people = [{}, { [GATE.id]: 'x' }], not = T('filled', GATE, undefined, false), stage: Rule = { kind: 'stage', is: false, stage: 'Sales' };
    expect(who([not], people)).toEqual([0]);
    for (const fields of [[], [{ ...GATE, off: true }], [{ ...GATE, on: 'job' as const }]]) { expect(who([not], people, fields)).toEqual([]); expect(who([not, stage], people, fields, 'any')).toEqual([]); }
    expect(groupFinder([{ id: 1, customFields: {} }] as any, { calls: [], quotes: [], invoices: [], invites: [], responses: [] }, now)({ match: 'all', rules: [not] })).toEqual([]);
    for (const [t, why] of [[T('has', GATE, ' '), /words/], [T('least', SPEND, NaN), /number/], [T('next', RENEW, 1.5), /days/], [T('next', RENEW, -1), /days/], [T('choice', SIZE, id(99)), /list/], [T('least', GATE, 1), /what to ask/], [{ ...T('filled', GATE), field: '' }, /Choose one/], [T('wat' as any, GATE), /what to ask/]] as const) { expect(testProblem(t as any, ALL)).toMatch(why); expect(who([t as any], people)).toEqual([]); }
    expect(groupProblems({ ...newGroup({ name: 'G', rules: [not] }) }, [])).toEqual([expect.stringMatching(/taken away/)]);
    for (const f of ALL) expect(testProblem(startTest(f), ALL), f.type).toBeNull();
  });
  it('says them in words', () => {
    expect([T('next', RENEW, 30), T('choice', SIZE, id(32), false), T('filled', VIP), T('filled', GATE, undefined, false)].map((r) => sayRule(r, ALL))).toEqual(['have Renewal in the next 30 days', 'don’t have Size as Large', 'have VIP ticked', 'have Gate code empty']);
    expect(testHolds(T('filled', GATE) as any, GATE, undefined, now)).toBe(false);
  });
});

describe('sales steps', () => {
  const step = { id: 's', before: 'Sales' as const, kind: 'own' as const, label: 'Budget is filled in', skip: 2 as const, field: SPEND.id };
  it('are done once the field is filled in', () => {
    const done = (customFields: any) => stepState(step, { customFields }, NO_EVIDENCE).done;
    expect([done({ [SPEND.id]: 5 }), done({ [SPEND.id]: 0 }), done({ [SPEND.id]: '' }), done({ [SPEND.id]: false }), done({}), done(undefined)]).toEqual([true, true, false, false, false, false]);
    expect(stepState({ ...step, field: undefined }, { customFields: { undefined: 1 } }, NO_EVIDENCE).done).toBe(false);
  });
  it('can’t be saved without a field that’s there', () => {
    expect(stepsProblem([step], ALL)).toBeNull();
    expect(stepsProblem([step], [])).toMatch(/choose which/);
    expect(stepsProblem([step], [{ ...SPEND, off: true }])).toMatch(/choose which/);
    expect(cleanSteps([step, { ...step, id: 't', field: '__proto__' }]).map((s) => s.field)).toEqual([SPEND.id, '']);
  });
});

describe('automations', () => {
  const fill = (f: OwnField, value: string): Step => ({ ...newStep('fill'), field: f.id, value }) as Step;
  it('fill in a field, and say when one has gone', async () => {
    await setUp(ALL);
    const a = { ...newAutomation(T0.toISOString(), { name: 'T', steps: [fill(VIP, 'yes'), fill(RENEW, '365'), fill(SIZE, id(32)), fill(GATE, '')] }), review: false };
    await db.automations.put(a); await switchOn(a.id, T0);
    const c = await person({ createdAt: new Date(T0.getTime() + 60_000).toISOString(), customFields: { [GATE.id]: 'old' } });
    await runAutomations(new Date(T0.getTime() + 120_000));
    expect((await db.contacts.get(c))!.customFields).toEqual({ [VIP.id]: true, [RENEW.id]: '2028-01-04', [SIZE.id]: id(32) });
    expect((await db.automationRuns.toArray())[0].status).toBe('done');
    await setUp([{ ...VIP, off: true }]);
    const d = await person({ createdAt: new Date(T0.getTime() + 180_000).toISOString(), email: 'b@example.com' });
    await runAutomations(new Date(T0.getTime() + 240_000));
    expect((await db.contacts.get(d))!.customFields).toBeUndefined();
    expect((await db.automationRuns.toArray()).find((r) => r.contactId === d)!.log.map((l) => l.text).join()).toMatch(/taken away/);
  });
  it('start when a date comes near', async () => {
    await setUp(ALL);
    const g = newGroup({ name: 'Renewing', rules: [{ kind: 'own', field: RENEW.id, op: 'next', is: true, value: 30 }] }); await db.customerGroups.put(g);
    const a = { ...newAutomation(T0.toISOString(), { name: 'T', steps: [{ ...newStep('task'), title: 'Ring {{name}}' } as Step], trigger: { kind: 'joins_group', groupId: g.id } }), review: false };
    await db.automations.put(a); await person({ customFields: { [RENEW.id]: '2027-02-04' } }); await switchOn(a.id, T0);
    await runAutomations(new Date(T0.getTime() + 60_000)); expect(await db.tasks.count()).toBe(0);
    await runAutomations(new Date(T0.getTime() + 864e5 + 60_000)); expect(await db.tasks.count()).toBe(1);
  });
  it('don’t carry on past “not in the group” when the group’s field has gone', async () => {
    await setUp(ALL);
    const g = newGroup({ name: 'VIPs', rules: [{ kind: 'own', field: VIP.id, op: 'filled', is: true }] }); await db.customerGroups.put(g);
    const a = { ...newAutomation(T0.toISOString(), { name: 'T', steps: [{ ...newStep('only_if'), condition: { kind: 'not_in_group', groupId: g.id } } as Step, { ...newStep('task'), title: 'Ring {{name}}' } as Step] }), review: false };
    await db.automations.put(a); await switchOn(a.id, T0);
    const at = (m: number) => new Date(T0.getTime() + m * 60_000);
    await person({ createdAt: at(1).toISOString() }); await runAutomations(at(2)); expect(await db.tasks.count()).toBe(1);
    await setUp([{ ...VIP, off: true }]);
    await person({ createdAt: at(3).toISOString(), email: 'b@example.com', customFields: { [VIP.id]: true } }); await runAutomations(at(4)); expect(await db.tasks.count()).toBe(1);
  });
  it('check what they’re given', () => {
    const p = (s: Step, fields?: OwnField[]) => automationProblems(newAutomation(T0.toISOString(), { name: 'T', steps: [s] }), [], fields).join(' ');
    expect(p(fill(VIP, 'yes'), ALL)).toBe('');
    expect(p(fill(VIP, 'yes'), [])).toMatch(/which of your fields/);
    expect(p({ ...newStep('fill') } as Step)).toMatch(/which of your fields/);
    expect(p(fill(RENEW, 'soon'), ALL)).toMatch(/how many days/);
    expect(p(fill(SPEND, 'lots'), ALL)).toMatch(/can’t go in Budget/);
    expect([fillWith(RENEW, '-1', T0), fillWith(RENEW, '', T0), fillWith(RENEW, '1.5', T0)]).toEqual(['2027-01-03', undefined, null]);
  });
});

describe('getting them in', () => {
  it('imports columns with a field’s name, and says what didn’t fit', () => {
    const r = parseContactsCSV('Name,Email,RENEWAL ,size,Budget,VIP\nPat,p@example.com,31/01/2027,Large,"£1,200",yes\nSam,s@example.com,soon,Huge,,no', ALL);
    expect(r.valid.map((c) => c.customFields)).toEqual([{ [RENEW.id]: '2027-01-31', [SIZE.id]: id(32), [SPEND.id]: 1200, [VIP.id]: true }, undefined]);
    expect(r.errors).toEqual(['Row 3: “soon” doesn’t fit Renewal, so it was left empty.', 'Row 3: “Huge” doesn’t fit Size, so it was left empty.']);
    // A field called the same as something Biscuit already reads doesn't take it over.
    expect(parseContactsCSV('Name,Phone\nPat,123', [F(8, 'text', 'Phone')]).valid[0]).toMatchObject({ phone: '123' });
    expect(parseContactsCSV('Name,Phone\nPat,123', [F(8, 'text', 'Phone')]).valid[0].customFields).toBeUndefined();
  });
  it('the Xero and QuickBooks import fills them in too, and reads US dates when told', async () => {
    const t = toTable('Name,Company,Email,Renewal,Size,Phone\nPat,Pat Co,p@example.com,03/04/2027,Large,123\nSam,Sam Co,s@example.com,soon,Huge,\n'), own = [...ALL, F(8, 'text', 'Phone')];
    const r = withOwnFields(t, 'spreadsheet', own);
    expect([r.found, r.bad]).toEqual([['Renewal', 'Size'], 2]);
    expect(r.list.map((c) => c.customFields)).toEqual([{ [RENEW.id]: '2027-04-03', [SIZE.id]: id(32) }, undefined]);
    expect(withOwnFields(t, 'spreadsheet', own, true).list[0].customFields![RENEW.id]).toBe('2027-03-04');
    await saveContacts([{ ...r.list[0], vatNumber: 'GB1' }], 'a spreadsheet');
    expect((await db.contacts.toArray())[0].customFields).toEqual({ vatNumber: 'GB1', [RENEW.id]: '2027-04-03', [SIZE.id]: id(32) });
  });
  it('website forms fill them in for new people, and never change a customer', async () => {
    await setUp(ALL);
    const q = [SIZE, SPEND, GATE].map((f) => ownQuestion(f)!);
    expect([RENEW, VIP].map(ownQuestion)).toEqual([null, null]);
    expect(cleanForm({ title: 'T', business: 'B', fields: [...STANDARD_FIELDS, ...q] }).problems).toEqual([]);
    const form = '019b0000-0000-7000-8000-000000000001';
    const send = (n: number, email: string, extra: [string, string][]) => receive({ id: `e${n}`, receivedAt: T0.toISOString(), body: JSON.stringify({ kind: 'form', type: 'form', form, answers: [['name', 'Pat'], ['email', email], ...extra].map(([key, value]) => ({ key, label: key, value })) }) } as any);
    await send(1, 'new@example.com', [[SIZE.id, 'Large'], [SPEND.id, 'lots'], [GATE.id, '99'], ['vatnumber', 'GB1']]);
    const c = (await db.contacts.toArray())[0];
    expect(c.customFields).toEqual({ [SIZE.id]: id(32), [GATE.id]: '99' });
    await send(2, 'new@example.com', [[GATE.id, 'hacked']]);
    expect(await db.contacts.count()).toBe(1);
    expect((await db.contacts.get(c.id!))!.customFields[GATE.id]).toBe('99');
    expect((await db.enquiries.toArray()).length).toBe(2);
  });
});

it('shows two people’s versions by name, not by ID', () => {
  const [gate, by] = [{ id: newOwnId(), on: 'customer', label: 'Gate code', type: 'text' }, { id: newOwnId(), on: 'customer', label: 'name', type: 'date' }] as OwnField[];
  expect(spellOwn({ name: 'Pat', customFields: { [gate.id]: '4821', [by.id]: '2027-01-06', old: 'x' } }, [gate, by])).toEqual({ name: 'Pat', 'Gate code': '4821', 'name (your field)': '6 January 2027', old: 'x' });
  expect(spellOwn({ name: 'Pat' }, [gate])).toEqual({ name: 'Pat' });
});

it('puts the minus before the pound sign, and reads it back', () => {
  const f = { id: 'x', label: 'Left', type: 'money' } as any;
  expect([showOwn(f, { x: -69.55 }), showOwn(f, { x: 1234.5 }), showOwn(f, { x: 0 })]).toEqual(['-£69.55', '£1,234.50', '£0.00']); expect(readOwn(f, '-£69.55')).toBe(-69.55);
});
