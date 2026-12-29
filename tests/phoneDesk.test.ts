import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { parseCallEvent } from '../packages/storage/src/telephony';
import { addCaller, cleanSetup, keepPhoneEvent, loadPhoneSetup, missedCallers, notePerson, PhoneEvent, ringBackBy, savePhoneSetup, textLinks, tookMinutes } from '../packages/storage/src/missedCalls';
import { afterCall, callBlock, CallCampaign, CampaignPerson, campaignProblems, deleteCampaign, loadNext, newCampaign, nextToRing, progressOf, recordCampaignCall, saveCampaign, setNoCalls, setScreened, whoToRing } from '../packages/storage/src/callCampaigns';
import { callFigures, missedFigures, through } from '../packages/storage/src/callFigures';
import { inboxItems, giveItem } from '../packages/storage/src/customerInbox';
import { automationProblems, holds, matches, newAutomation, STARTERS } from '../packages/storage/src/automation';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const NOW = Date.parse('2026-12-29T12:00:00Z'), none = new Set<string>();
const person = (id: number, over: any = {}) => ({ id, accountNumber: `ACC-${id}`, name: `Person ${id}`, email: '', phone: `0770090012${id}`, stage: 'Lead', ...over }) as any;
const log = (contactId: number, timestamp: string, over: any = {}) => ({ contactId, contactName: '', phoneNumber: `0770090012${contactId}`, callerName: 'Sam', direction: 'Outbound', durationSeconds: 60, outcome: 'Spoke with DM', notes: '', timestamp, ...over }) as any;
const heard = async (body: any, at: string) => keepPhoneEvent(parseCallEvent(JSON.stringify(body))!, at);
const ring = (id: string, status: string, over: any = {}) => ({ CallSid: id, From: '+447700900121', CallStatus: status, Direction: 'inbound', ...over });
beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); });
const waiting = async (logs: any[] = [], contacts = [person(1)], now = NOW) => missedCallers(await db.phoneEvents.toArray(), logs, contacts, now);

describe('what phone systems say', () => {
  it.each(['no-answer', 'missed', 'unanswered', 'not answered', 'voicemail', 'abandoned', 'busy', 'canceled'])('%s is a missed call that’s over', (s) => {
    expect(parseCallEvent(`{"from":"07700900123","status":"${s}"}`)).toMatchObject({ status: 'ended', missed: true });
  });
  it('answered, completed and ringing aren’t', () => {
    for (const s of ['answered', 'completed', 'ringing']) expect(parseCallEvent(`{"from":"07700900123","status":"${s}"}`)!.missed).toBeUndefined();
  });
});

describe('missed calls', () => {
  it('lists one, keeps it one when it’s heard twice, and says who it was', async () => {
    for (let i = 0; i < 2; i++) { await heard(ring('A', 'ringing'), '2026-12-29T10:00:00Z'); await heard(ring('A', 'no-answer'), '2026-12-29T10:00:30Z'); }
    expect(await db.phoneEvents.count()).toBe(2);
    const { waiting: w } = await waiting();
    expect(w).toMatchObject([{ name: 'Person 1', sure: true, calls: ['id:a'], tries: 0 }]);
  });
  it('isn’t missed if any phone in the group picked up', async () => {
    await heard(ring('A', 'no-answer'), '2026-12-29T10:00:30Z'); await heard(ring('A', 'answered'), '2026-12-29T10:00:31Z');
    expect((await waiting()).waiting).toEqual([]);
  });
  it('says when it can’t be sure, and waits while it could still be ringing', async () => {
    await heard(ring('A', 'ringing'), '2026-12-29T11:58:00Z');
    expect((await waiting()).waiting).toEqual([]);
    expect((await waiting([], [], NOW + 10 * 60_000)).waiting).toMatchObject([{ sure: false, name: 'Unknown caller' }]);
    // Once a system is known to say “answered”, a call that ends without it was missed.
    await heard(ring('A', 'completed'), '2026-12-29T11:59:00Z');
    expect((await waiting()).waiting[0].sure).toBe(false);
    await heard(ring('B', 'answered', { From: '+447700900129' }), '2026-12-29T11:59:00Z');
    expect((await waiting()).waiting[0].sure).toBe(true);
  });
  it('outbound calls are never kept', async () => { await heard(ring('A', 'no-answer', { Direction: 'outbound-api' }), '2026-12-29T10:00:00Z'); expect(await db.phoneEvents.count()).toBe(0); });
  it('puts messages with no call ID together by number', async () => {
    const say = (status: string, at: string) => heard({ from: '07700900121', status }, at);
    await say('ringing', '2026-12-29T10:00:00Z'); await say('answered', '2026-12-29T10:00:10Z'); await say('completed', '2026-12-29T10:05:00Z');
    await say('ringing', '2026-12-29T10:30:00Z'); await say('missed', '2026-12-29T10:30:30Z');
    expect(new Set((await db.phoneEvents.toArray()).map((e) => e.call)).size).toBe(2);
    expect((await waiting()).waiting).toMatchObject([{ first: '2026-12-29T10:30:00.000Z', calls: [expect.any(String)] }]);
  });
  it('one caller who rings three times is one to ring back, and a logged call takes them off', async () => {
    for (const [i, t] of ['09', '10', '11'].entries()) await heard(ring(`C${i}`, 'missed'), `2026-12-29T${t}:00:00Z`);
    const tried = log(1, '2026-12-29T10:30:00Z', { outcome: 'Left Voicemail' });
    expect((await waiting([tried])).waiting).toMatchObject([{ calls: ['id:c0', 'id:c1', 'id:c2'], tries: 1 }]);
    const early = await waiting([log(1, '2026-12-29T09:30:00Z')]);
    expect([early.waiting[0].calls, early.back[0].calls, early.back[0].by]).toEqual([['id:c1', 'id:c2'], ['id:c0'], 'Sam']);
    const all = await waiting([log(1, '2026-12-29T11:20:00Z', { phoneNumber: '020 7946 0000' })]);
    expect([all.waiting.length, all.back[0].how]).toEqual([0, 'spoke']);
  });
  it('ringing again and getting through counts, and so does marking it dealt with', async () => {
    await heard(ring('A', 'missed'), '2026-12-29T09:00:00Z'); await heard(ring('B', 'answered'), '2026-12-29T09:10:00Z');
    expect((await waiting()).back[0]).toMatchObject({ how: 'rang_again', backAt: '2026-12-29T09:10:00.000Z' });
    await heard(ring('C', 'missed'), '2026-12-29T10:00:00Z');
    let m = (await waiting()).waiting[0];
    await notePerson(m, 'taken', 'Priya', new Date('2026-12-29T10:05:00Z')); await notePerson(m, 'texted', 'Priya', new Date('2026-12-29T10:06:00Z'));
    m = (await waiting()).waiting[0];
    expect(m).toMatchObject({ taken: { by: 'Priya' }, texted: '2026-12-29T10:06:00.000Z' });
    await notePerson(m, 'done', 'Priya', new Date('2026-12-29T10:07:00Z'));
    expect((await waiting()).back[0]).toMatchObject({ how: 'done', by: 'Priya' });
  });
  it('damaged records from a colleague are passed over', () => {
    expect(missedCallers([null, { id: 'x' }, { id: 'y', call: 'c', kind: 'constructor', phone: '+447700900121', at: 'x' }] as any, [{ timestamp: null }] as any, [person(1)], NOW)).toEqual({ waiting: [], back: [] });
    expect([cleanSetup({ hours: 'x', text: 4 }).hours, cleanSetup(null).hours]).toEqual([4, 4]);
  });
  it('counts working time only: Tuesday at 4pm plus four hours is Wednesday at noon', () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    expect(ringBackBy({ first: at(29, 16) }, 4, undefined, none)).toBe(Date.parse(at(30, 12)));
    expect(ringBackBy({ first: at(24, 16) }, 4, undefined, new Set(['2026-12-25', '2026-12-28']))).toBe(Date.parse(at(29, 12)));
    expect(tookMinutes({ first: at(29, 16), backAt: at(30, 10) }, undefined, none)).toBe(120);
  });
  it('links can’t carry anything but the number and the words', () => {
    expect(textLinks('+447700900121', 'Hi & bye?#')).toEqual({ sms: 'sms:+447700900121?&body=Hi%20%26%20bye%3F%23', whatsapp: 'https://wa.me/447700900121?text=Hi%20%26%20bye%3F%23' });
    expect(textLinks('javascript:1', 'x')).toBeNull();
  });
  it('settings are saved, and a new caller becomes a lead that came by phone', async () => {
    await savePhoneSetup({ hours: 2, text: ' Sorry ' }); expect(await loadPhoneSetup()).toMatchObject({ hours: 2, text: 'Sorry' });
    await expect(savePhoneSetup({ hours: 0, text: 'x' })).rejects.toThrow(/hours/);
    expect(await addCaller('+447700900129')).toMatchObject({ stage: 'Lead', leadSource: 'Phone call', name: 'New caller' });
  });
  it('sits in the shared inbox, where someone can take it', async () => {
    await heard(ring('A', 'missed'), '2026-12-29T09:00:00Z');
    const world = async () => ({ enquiries: [], tickets: [], responses: [], invites: [], portal: [], contacts: [person(1)], missed: (await waiting()).waiting });
    const [i] = inboxItems(await world());
    expect(i).toMatchObject({ kind: 'call', name: 'Person 1', about: 'Missed call', answered: false, contactId: 1 });
    // Real time: `taken` is stamped now, which is after the call.
    await giveItem(i, 'Priya', 'Sam');
    const e = (await db.phoneEvents.toArray()).find((x) => x.kind === 'taken')!;
    expect(e).toMatchObject({ call: 'id:a', by: 'Priya', phone: '+447700900121' });
  });
});

describe('automations', () => {
  const w = async (logs: any[] = []) => ({ contacts: [person(1)], quotes: [], invoices: [], tickets: [], calls: logs, missed: (await waiting(logs)).waiting });
  it('start on a missed call, and know if nobody has rung back', async () => {
    const a = { ...STARTERS.find((s) => s.title === 'Never lose a missed call')!.make() };
    expect(automationProblems(a)).toEqual([]);
    await heard(ring('A', 'missed'), '2026-12-29T09:00:00Z');
    const at = new Date(NOW).toISOString(), [m] = matches(a, await w(), at);
    expect(m).toEqual({ key: 'missed:id:a', contactId: 1, ref: 'id:a' });
    const run = { contactId: 1, startedAt: '2026-12-29T09:00:10Z', ref: m.ref };
    expect(holds({ kind: 'not_rung_back' }, person(1), run, await w(), a.trigger)).toBe(true);
    expect(holds({ kind: 'not_rung_back' }, person(1), run, await w([log(1, '2026-12-29T10:00:00Z')]), a.trigger)).toBe(false);
  });
  it('never says sorry for a call that may have been answered', async () => {
    await heard(ring('A', 'ringing'), '2026-12-29T09:00:00Z');
    expect(matches({ trigger: { kind: 'call_missed' } }, await w(), new Date(NOW).toISOString())).toEqual([]);
  });
  it('start when someone’s spoken to, but not for old calls', async () => {
    const logs = [log(1, '2026-12-29T09:00:00Z', { id: 5 }), log(1, '2026-12-01T09:00:00Z', { id: 6 }), log(1, '2026-12-29T09:00:00Z', { id: 7, outcome: 'Left Voicemail' })];
    expect(matches({ trigger: { kind: 'call_spoke' } }, await w(logs), new Date(NOW).toISOString()).map((m) => m.key)).toEqual(['spoke:5']);
    expect(automationProblems(newAutomation(undefined, { name: 'x', trigger: { kind: 'call_spoke' }, steps: [{ id: 'a', kind: 'only_if', condition: { kind: 'not_rung_back' } }, { id: 'b', kind: 'task', title: 'x', dueInDays: 1 }] })).join()).toMatch(/miss a call/);
  });
});

describe('campaigns', () => {
  const at = (d: number, h: number) => new Date(2026, 11, d, h);
  const base = (over: Partial<CallCampaign> = {}): CallCampaign => ({ ...newCampaign('Sam'), name: 'January', selling: false, state: 'running', ...over });
  const on = (contactId: number, over: Partial<CampaignPerson> = {}): CampaignPerson => ({ id: `p${contactId}`, campaignId: 'c', contactId, tries: 0, updatedAt: '', ...over });
  const people = new Map([1, 2, 3].map((n) => [n, person(n)]));
  const me = { id: 9, name: 'Sam' };

  it('leaves out people who can’t or shouldn’t be rung', () => {
    const list = [person(1), person(2, { noCalls: { at: '', by: 'Sam' } }), person(3, { phone: 'x' }), person(4, { marketingConsent: 'opted_out' }), person(5, { phone: '+44 7700 900121' }), person(6, { isDeleted: true }), person(7)];
    const r = whoToRing(list, { selling: true }, new Set([7]));
    expect(r.ring.map((c) => c.id)).toEqual([1]);
    expect(r.left.map((l) => l.why)).toEqual(['Asked not to be called', 'No number Biscuit CRM can ring', 'Said no to marketing', 'Same number as someone else on the list', 'No longer a customer', 'On a campaign that’s going on now']);
    // Ringing about their delivery isn't selling.
    expect(callBlock(list[1], { selling: false })).toBeNull();
  });
  it('warmest first, only your own, and never outside hours, at weekends or on a bank holiday', () => {
    const c = base({ id: 'c' }), all = [on(1), on(2), on(3, { agentId: 4, agentName: 'Priya' })], score = (id: number) => ({ 1: 10, 2: 60, 3: 90 })[id]!;
    expect(nextToRing(c, all, people, score, me, none, at(29, 10))).toMatchObject({ kind: 'ring', person: { id: 'p2' } });
    for (const [d, h] of [[29, 8], [29, 18], [27, 10]]) expect(nextToRing(c, all, people, score, me, none, at(d, h))).toMatchObject({ why: 'closed' });
    expect(nextToRing(c, all, people, score, me, new Set(['2026-12-29']), at(29, 10))).toMatchObject({ why: 'closed' });
    expect(nextToRing({ ...c, state: 'paused' }, all, people, score, me, none, at(29, 10))).toMatchObject({ why: 'paused' });
    expect(nextToRing(c, [on(1, { notBefore: '2026-12-30' })], people, score, me, none, at(29, 10))).toEqual({ kind: 'wait', why: 'later', from: '2026-12-30' });
    expect(nextToRing(c, [on(3, { agentId: 4, agentName: 'Priya' })], people, score, me, none, at(29, 10))).toMatchObject({ why: 'finished' });
  });
  it('won’t ring to sell until the numbers are checked, and again after 28 days', () => {
    const c = base({ id: 'c', selling: true }), go = (x: CallCampaign) => nextToRing(x, [on(1)], people, () => 0, me, none, at(29, 10));
    expect(go(c)).toMatchObject({ why: 'screen' });
    expect(go({ ...c, screened: { by: 'Sam', at: at(20, 9).toISOString() } })).toMatchObject({ kind: 'ring' });
    expect(go({ ...c, screened: { by: 'Sam', at: new Date(2026, 10, 30).toISOString() } })).toMatchObject({ why: 'screen' });
  });
  it('brings back no answers on a working day, and stops at the limit', () => {
    const c = { tries: 2, gapDays: 1, weekends: false };
    expect(afterCall(on(1), c, 'Busy / No Answer', {}, new Set(['2027-01-01']), at(31, 10))).toMatchObject({ tries: 1, notBefore: '2027-01-04' });
    expect(afterCall(on(1, { tries: 1 }), c, 'Left Voicemail', {}, none, at(29, 10))).toMatchObject({ result: 'no_answer' });
    expect(afterCall(on(1), c, 'Wrong Number', {}, none)).toMatchObject({ result: 'wrong_number' });
    expect(afterCall(on(1), c, 'Spoke with DM', { notInterested: true }, none)).toMatchObject({ result: 'not_interested' });
    expect(afterCall(on(1), c, 'Busy / No Answer', { noCalls: true }, none)).toMatchObject({ result: 'no_calls' });
  });
  it('saves, shares out, rings through and finishes', async () => {
    await db.contacts.bulkAdd([person(1), person(2), person(3)]);
    const c = base();
    expect(await saveCampaign(c, [1, 2, 3].map((n) => person(n)), [me, { id: 4, name: 'Priya' }])).toBe(3);
    expect((await db.callCampaignPeople.toArray()).map((p) => p.agentName).sort()).toEqual(['Priya', 'Sam', 'Sam']);
    // Saving again adds nobody twice, and another campaign can't take them.
    expect(await saveCampaign(c, [person(1)], [me])).toBe(0);
    await expect(saveCampaign(base(), [person(1)], [me])).rejects.toThrow(/nobody/);
    const rung: number[] = [];
    for (let i = 0; i < 5; i++) { const n = await loadNext(c.id, me, none, at(29, 10)); if (n.kind === 'wait') { expect(n.why).toBe('finished'); break; } rung.push(n.contact.id!); await recordCampaignCall(n.person.id, 'Spoke with DM', {}, none, at(29, 10)); }
    expect(rung.length).toBe(2);
    expect(progressOf(c.id, await db.callCampaignPeople.toArray())).toMatchObject({ all: 3, rung: 2, left: 1, by: { spoke: 2 } });
    await deleteCampaign(c.id); expect(await db.callCampaignPeople.count()).toBe(0);
  });
  it('“don’t call me” takes someone off every sales list, and is remembered', async () => {
    await db.contacts.bulkAdd([person(1), person(2)]);
    const sales = base({ selling: true, screened: { by: 'Sam', at: at(29, 9).toISOString() } });
    await saveCampaign(sales, [person(1), person(2)], []);
    // Adding people means checking again.
    expect(await loadNext(sales.id, me, none, at(29, 10))).toMatchObject({ why: 'screen' });
    await setScreened(sales.id, 'Sam', at(29, 9));
    await setNoCalls(1, true, 'Sam');
    expect((await db.callCampaignPeople.where('contactId').equals(1).first())!.result).toBe('no_calls');
    expect((await db.contacts.get(1))!.noCalls!.by).toBe('Sam');
    expect(await loadNext(sales.id, me, none, at(29, 10))).toMatchObject({ contact: { id: 2 } });
    expect(await db.outbox.count()).toBe(1);
    await setNoCalls(1, false, 'Sam'); expect((await db.contacts.get(1))!.noCalls).toBeUndefined();
  });
  it('says what’s wrong before saving', () => {
    expect(campaignProblems(base({ name: ' ', from: '18:00', to: '09:00', tries: 9, gapDays: 0, script: '{{nope}}' }))).toHaveLength(5);
  });
});

describe('figures', () => {
  const inv = (id: string, contactId: number, issueDate: string, price: number, over: any = {}) => ({ id, number: id, contactId, status: 'sent', issueDate, fxRate: 1, currency: 'GBP', payments: [], lines: [{ description: 'x', quantity: 1, unitPrice: price, vatCode: 'S' }], ...over }) as any;
  const w = {
    contacts: [person(1, { leadSource: 'Phone call' }), person(2)], quotes: [{ id: 'q', contactId: 1, createdAt: '2026-12-22T10:00:00Z', lines: [{ description: 'Van service' }] }] as any,
    logs: [log(1, '2026-12-20T10:00:00Z'), log(1, '2026-12-21T10:00:00Z', { callerName: 'Priya', durationSeconds: 120, campaignId: 'c' }), log(2, '2026-12-21T11:00:00Z', { outcome: 'Busy / No Answer' }), log(2, '2026-12-21T12:00:00Z', { direction: 'Inbound' }), log(2, '2026-10-01T10:00:00Z')],
    invoices: [inv('A', 1, '2026-12-23', 100), inv('B', 2, '2026-12-20', 50), inv('C', 1, '2026-12-24', 70, { status: 'draft' }), inv('D', 1, '2026-12-24', 30, { importedFrom: 'xero' })],
  };
  it('counts calls, and credits a sale to whoever spoke to them last before it', () => {
    const f = callFigures(w, '2026-12-01', '2026-12-31');
    expect(f.all).toEqual({ made: 3, taken: 1, spoke: 3, spokeOut: 2, seconds: 240, sales: 100, soldTo: 1 });
    expect(through(f.all)).toBe(67);
    expect(f.people.find((p) => p.name === 'Priya')).toMatchObject({ sales: 100, soldTo: 1 });
    expect(f.people.find((p) => p.name === 'Sam')).toMatchObject({ sales: 0 });
    expect(f.phoneLeads).toEqual({ n: 1, sales: 100 });
    expect(f.asked).toEqual([{ what: 'Van service', n: 1 }]);
  });
  it('can be one person’s, or one campaign’s, and copes with nothing', () => {
    expect(callFigures(w, '2026-12-01', '2026-12-31', { names: new Set(['Sam']) }).people.map((p) => p.name)).toEqual(['Sam']);
    expect(callFigures(w, '2026-12-01', '2026-12-31', { campaign: 'c' }).all).toMatchObject({ made: 1, sales: 100 });
    expect(through(callFigures({ logs: [], contacts: [], quotes: [], invoices: [] }, '2026-12-01', '2026-12-31').all)).toBeNull();
  });
  it('says how missed callers did', () => {
    const m = (first: string) => ({ first }) as any;
    expect(missedFigures({ waiting: [m('2026-12-29T09:00:00Z')], back: [m('2026-12-28T09:00:00Z'), m('2026-12-28T10:00:00Z'), m('2026-11-01T10:00:00Z')] }, '2026-12-01', '2026-12-31', (b) => (b.first.includes('T09') ? 30 : 300), 4, () => true)).toEqual({ callers: 3, back: 2, waiting: 1, middle: 30, late: 2 });
  });
});

it('all of it is shared with the team, by the customer’s and colleague’s shared IDs', () => {
  const spec = (t: string) => SYNCED_TABLES.find((s) => s.table === t)!;
  expect(spec('phoneEvents').matchBy).toBe('id');
  expect(Object.keys(spec('callCampaignPeople').refs!)).toEqual(['contactId', 'agentId']);
  expect([spec('callCampaigns'), spec('phoneSetup')].every(Boolean)).toBe(true);
});
