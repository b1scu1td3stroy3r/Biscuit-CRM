import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { cleanSharing, fits, LeadRule, leadSharer, LeadSharing, NO_SHARING, replies, sharingProblem, toPassOn } from '../packages/storage/src/leadSharing';
import { passLeadsOn } from '../packages/storage/src/leadSharingStore';
import { automationDevice } from '../packages/storage/src/automationRunner';
import { loadStructure, saveStructure } from '../packages/storage/src/approvals';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { newWebForm, receive } from '../packages/storage/src/webFormStore';
import { startingTargets } from '../packages/storage/src/ticketTargets';

const rule = (name: string, o: Partial<LeadRule> = {}): LeadRule => ({ id: name, name, words: [], people: ['Ann'], ...o });
const staff = (id: number, name: string, o = {}) => ({ id, name, tier: 'Staff', department: 'Sales', role: 'Rep', email: '', status: 'Active', xp: 0, level: 1, ...o } as any);
const roster = [staff(1, 'Ann'), staff(2, 'Bob'), staff(3, 'Cy')];
const today = '2026-12-29'; // a Tuesday
const team = (sharing: Partial<LeadSharing>, o = {}) => ({ sharing: { ...NO_SHARING, ...sharing }, territories: [], roster, leave: [], contacts: [], today, skilled: () => [], ...o });
const off = (employeeId: number) => ({ employeeId, status: 'Approved' as const, startDate: today, endDate: today });
const lead = { stage: 'Lead' as const };

describe('which rule fits', () => {
  it('looks for whole words, and their endings', () => {
    const r = rule('heat', { words: ['heat', 'Boiler', 'air con'] });
    expect(['New BOILERS please', 'heating is off', 'We need air-con', 'Wheat delivery', 'repair concrete', ''].map((t) => fits(r, {}, t))).toEqual([true, true, true, false, false, false]);
  });
  it('needs both parts if it has both, and never fits when it has neither', () => {
    const r = rule('big', { words: ['roof'], over: 5000 });
    expect([fits(r, { dealValue: 5000 }, 'a roof'), fits(r, { dealValue: 4999 }, 'a roof'), fits(r, { dealValue: 9000 }, 'a wall'), fits(rule('x'), {}, 'anything'), fits(rule('v', { over: 10 }), {}, '')]).toEqual([true, false, false, false, false]);
  });
});

describe('who gets it', () => {
  it('goes by rules in order, then area, then everyone else', () => {
    const territories = [{ id: 'n', name: 'North', areas: ['WA'], people: ['Bob'] }];
    const give = leadSharer(team({ rules: [rule('Roofs', { words: ['roof'] }), rule('Big', { over: 1000, people: ['Bob'] })], others: ['Cy'] }, { territories }));
    const said = [give({ ...lead, dealValue: 2000 }, 'roof'), give({ ...lead, dealValue: 2000 }), give({ ...lead, billingAddress: 'WA1 1AA' }), give(lead)];
    expect(said.map((g) => [g!.person.name, g!.why])).toEqual([['Ann', 'Roofs'], ['Bob', 'Big'], ['Bob', 'North'], ['Cy', 'Everyone else']]);
  });
  it('prefers one of the rule’s people who covers the area', () => {
    const territories = [{ id: 'n', name: 'North', areas: ['WA'], people: ['Cy'] }];
    const give = leadSharer(team({ rules: [rule('Roofs', { words: ['roof'], people: ['Ann', 'Cy'] })] }, { territories }));
    expect([give({ ...lead, billingAddress: 'WA1 1AA' }, 'roof')!.person.name, give(lead, 'roof')!.person.name]).toEqual(['Cy', 'Ann']);
  });
  it('takes strict turns from the records, whoever is busiest', () => {
    const contacts = [{ accountManager: 'Bob', stage: 'Lead', sharedOut: { to: 'Ann', at: '2026-12-28T10:00:00Z', why: '' } }, { accountManager: 'Bob', stage: 'Lead', sharedOut: { to: 'Bob', at: '2026-12-28T09:00:00Z', why: '' } }] as any;
    const names = (turns?: true) => { const g = leadSharer(team({ others: ['Ann', 'Bob', 'Cy'], turns }, { contacts }), Date.parse('2026-12-29T09:00:00Z')); return [g(lead), g(lead), g(lead), g(lead)].map((x) => x!.person.name); };
    expect(names(true)).toEqual(['Cy', 'Bob', 'Ann', 'Cy']);
    expect(names()).toEqual(['Ann', 'Cy', 'Ann', 'Cy']);
  });
  it('tries the next step when a rule’s people are all off, and still gives it to someone if everyone is', () => {
    const s = { rules: [rule('Roofs', { words: ['roof'] })], others: ['Bob'] };
    expect(leadSharer(team(s, { leave: [off(1)] }))(lead, 'roof')!.person.name).toBe('Bob');
    expect(leadSharer(team(s, { leave: [off(1), off(2)] }))(lead, 'roof')!.person.name).toBe('Ann');
    expect(leadSharer(team({ rules: [rule('Gas', { words: ['gas'], people: [], skill: 'Gas Safe' })] }, { skilled: (k: string) => (k === 'Gas Safe' ? ['Cy'] : []) }))(lead, 'gas')!.person.name).toBe('Cy');
    expect(leadSharer(team({ others: ['Left'] }))(lead)).toBeNull();
  });
});

describe('setting it up', () => {
  it('says what’s wrong', () => {
    const p = (s: Partial<LeadSharing>) => sharingProblem({ ...NO_SHARING, ...s });
    expect(p({})).toBeNull();
    expect(p({ rules: [rule(' ', { words: ['a'] })] })).toMatch(/name/);
    expect(p({ rules: [rule('a')] })).toMatch(/which leads/);
    expect(p({ rules: [rule('a', { words: ['x'], people: [] })] })).toMatch(/who gets/);
    expect(p({ rules: [rule('a', { words: ['x'], people: [], skill: 'Gas' })] })).toBeNull();
    expect(p({ reply: { hours: 0, since: today } })).toMatch(/hours/);
    expect(p({ cover: { device: 'd', by: '', late: true } })).toMatch(/how soon/);
    expect(validateStructure({ ...preset('flat'), leadSharing: { ...NO_SHARING, rules: [rule('')] } })).toHaveLength(1);
  });
  it('reads damaged ones safely, and keeps nothing for a business that has none', () => {
    expect([null, 4, {}, { rules: 'x', others: [] }].map(cleanSharing)).toEqual([undefined, undefined, undefined, undefined]);
    expect(cleanSharing({ rules: [null, { id: 'a', words: [1, 'x'], over: -3, people: 'Ann' }, { id: 'a' }], reply: { hours: 2, since: 'soon' }, cover: { device: 5 } })).toEqual({ rules: [{ id: 'a', name: '', words: ['x'], people: [] }], others: [] });
    expect(normaliseStructure({}).leadSharing).toBeUndefined();
  });
});

const at = (s: string) => new Date(`2026-12-${s}`).toISOString();
const hours = startingTargets(at('01T00:00:00'));
const got = (id: number, o: any = {}) => ({ id, accountNumber: `A${id}`, name: `L${id}`, email: '', stage: 'Lead', accountManager: 'Ann', createdAt: at('29T09:00:00'), sharedOut: { to: 'Ann', at: at('29T09:00:00'), why: 'x' }, ...o });
const none = { calls: [], enquiries: [], quotes: [] };
const reply = { hours: 2, since: at('01T00:00:00') };

describe('replying', () => {
  const see = (contacts: any[], r: any = {}, now = at('29T12:00:00')) => replies(contacts, { ...none, ...r }, reply, hours, new Set(), Date.parse(now));
  it('counts a call, an email, an answer or a quote, and nothing automatic', () => {
    const call = (contactId: number, o = {}) => ({ contactId, direction: 'Outbound', outcome: 'Busy / No Answer', timestamp: at('29T10:00:00'), ...o });
    const note = `[EMAIL ${at('29T10:00:00').slice(0, 16).replace('T', ' ')}]: Emailed them`;
    const r = see([got(1), got(2), got(3, { internalNotes: note }), got(4), got(5), got(6, { internalNotes: note.replace('EMAIL', 'NOTE') }), got(7)], {
      calls: [call(1), call(2, { direction: 'Inbound' }), call(7, { outcome: 'Wrong Number' })],
      enquiries: [{ contactId: 4, status: 'new', said: [{ from: 'us', at: at('29T10:30:00') }] }], quotes: [{ contactId: 5, sentAt: at('29T11:30:00') }],
    });
    expect(r.waiting.map((w) => w.contact.id)).toEqual([2, 6, 7]);
    // Four answered, one of them late; three late with nothing.
    expect(r.people).toEqual([{ name: 'Ann', met: 3, of: 7, middle: 75 }]);
  });
  it('counts only working hours, and only leads from when it was set', () => {
    // Christmas Eve at 4pm, with the 25th and 28th as holidays and a weekend between.
    const c = got(1, { createdAt: at('24T16:00:00') });
    const w = replies([c, got(2, { createdAt: '2026-11-01T09:00:00Z' })], none, reply, hours, new Set(['2026-12-25', '2026-12-28']), Date.parse(at('29T09:30:00'))).waiting;
    expect(w.map((x) => [x.contact.id, x.late, new Date(x.due).toISOString()])).toEqual([[1, false, at('29T10:00:00')]]);
  });
  it('includes an enquiry nobody has, and leaves out one that’s been dealt with or added by hand', () => {
    const w = see([got(1, { sharedOut: undefined, accountManager: undefined }), got(2), got(3, { sharedOut: undefined })], { enquiries: [{ contactId: 1, added: true, status: 'new' }, { contactId: 2, added: true, status: 'done' }] }).waiting;
    expect(w.map((x) => x.contact.id)).toEqual([1]);
  });
});

describe('passing on', () => {
  const pass = (contacts: any[], sharing: Partial<LeadSharing> = {}, o: any = {}, now = at('29T12:00:00')) =>
    toPassOn({ ...team({ others: ['Ann', 'Bob', 'Cy'], reply, ...sharing }, o), ...none, ...o, contacts, hours, holidays: new Set<string>() }, Date.parse(now)).map((p) => [p.id, p.to.name, p.reason]);
  it('moves a lead from someone who’s off, unless there’s been a reply', () => {
    expect(pass([got(1), got(2)], {}, { leave: [off(1)], calls: [{ contactId: 2, direction: 'Outbound', outcome: 'Left Voicemail', timestamp: at('29T10:00:00') }] })).toEqual([[1, 'Bob', 'off']]);
    expect(pass([got(1)])).toEqual([]);
  });
  it('leaves alone what a person decided, what was imported, and anyone further along', () => {
    const o = { leave: [off(1)] };
    expect(pass([got(1, { sharedOut: { to: 'Bob', at: at('29T09:00:00'), why: '' } }), got(2, { sharedOut: undefined }), got(3, { createdAt: undefined }), got(4, { stage: 'Sales' }), got(5, { isDeleted: true })], {}, o)).toEqual([]);
  });
  it('moves late ones only if asked, gives the next person the full time, and never goes round in circles', () => {
    const late = { cover: { device: 'd', by: '', late: true as const } };
    expect(pass([got(1)], late)).toEqual([[1, 'Bob', 'late']]);
    const bob = (h: string, had: string[]) => got(1, { accountManager: 'Bob', sharedOut: { to: 'Bob', at: at(`29T${h}`), why: '', had } });
    expect(pass([bob('11:00:00', ['Ann'])], late)).toEqual([]);
    expect(pass([bob('09:30:00', ['Ann'])], late)).toEqual([[1, 'Cy', 'late']]);
    expect(pass([bob('09:30:00', ['Ann', 'Cy'])], late)).toEqual([]);
    expect(pass([got(1)], late, { leave: [off(2), off(3)] })).toEqual([]);
  });
});

describe('on this computer', () => {
  const now = Date.now(), today_ = new Date().toLocaleDateString('sv-SE');
  beforeEach(async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    await Promise.all([db.contacts, db.settings, db.employees, db.leaveRequests, db.auditLogs, db.outbox, db.webForms, db.enquiries, db.callLogs, db.quotes, db.staffSkills].map((x: any) => x.clear()));
    await db.employees.bulkPut(roster);
  });
  it('gives a website lead to whoever its rule says, and passes it on when they’re off', async () => {
    const setup = (cover?: LeadSharing['cover']) => saveStructure({ ...preset('flat'), leadSharing: { rules: [rule('Roofs', { words: ['roof'] })], others: ['Bob'], ...(cover ? { cover } : {}) } });
    await setup();
    const form = newWebForm('Us');
    await db.webForms.put(form);
    const send = (id: string, name: string, message: string) => receive({ id, receivedAt: new Date(now).toISOString(), body: JSON.stringify({ form: form.id, answers: [{ key: 'name', label: 'Name', value: name }, { key: 'email', label: 'Email', value: `${id}@x.test` }, { key: 'message', label: 'Message', value: message }] }) });
    // A name isn't what they asked about.
    const a = (await send('e1', 'Jo', 'My roof leaks'))!.contactId!, b = (await send('e2', 'Mr Roof', 'A wall'))!.contactId!;
    expect(await db.contacts.get(a)).toMatchObject({ accountManager: 'Ann', ownerId: 1, sharedOut: { to: 'Ann', why: 'Roofs' } });
    expect((await db.contacts.get(b))!.accountManager).toBe('Bob');
    await db.leaveRequests.add({ employeeId: 1, employeeName: 'Ann', status: 'Approved', startDate: today_, endDate: today_ } as any);
    expect(await passLeadsOn()).toBe(0);
    await setup({ device: 'another', by: '' });
    expect(await passLeadsOn()).toBe(0);
    await setup({ device: automationDevice(), by: 'Boss' });
    expect((await loadStructure()).leadSharing?.cover?.device).toBe(automationDevice());
    expect(await passLeadsOn()).toBe(1);
    expect(await passLeadsOn()).toBe(0);
    expect(await db.contacts.get(a)).toMatchObject({ accountManager: 'Bob', ownerId: 2, synced: false, sharedOut: { to: 'Bob', had: ['Ann'] } });
    expect((await db.auditLogs.toArray()).map((l) => l.details)).toEqual(['Jo went from Ann to Bob: Ann is off, and nobody had replied.']);
  });
});
