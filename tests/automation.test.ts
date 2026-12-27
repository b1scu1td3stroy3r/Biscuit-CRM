import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mail = vi.hoisted(() => ({ sent: [] as any[], canSend: true, fail: null as Error | null, during: null as null | (() => Promise<void>) }));
vi.mock('../packages/storage/src/mailer', async (real) => ({
  ...(await real() as object),
  mailStatus: async () => ({ provider: 'google', canSend: mail.canSend, from: 'me@gmail.com' }),
  sendMail: async (m: any) => { if (mail.during) await mail.during(); if (mail.fail) throw mail.fail; mail.sent.push(m); return { provider: 'google' }; },
}));

import { db } from '../packages/storage/src/db';
import { Automation, automationProblems, matches, newAutomation, newStep, STARTERS, Step, SURGE } from '../packages/storage/src/automation';
import { newGroup, Rule } from '../packages/storage/src/customerGroups';
import { stopReason, whoStarts } from '../packages/storage/src/automation';
import { approveEmail, draftEmail, automationDevice, retryRun, startFor, runAutomations, settleHeld, skipEmail, stopRun, switchOff, switchOn } from '../packages/storage/src/automationRunner';
import { buildSnapshot, restoreSnapshot } from '../packages/storage/src/driveBackup';
import { applyUnsubscribeEvent, suppress } from '../packages/storage/src/unsubscribes';
import { unsubscribeUrl } from '../packages/storage/src/marketing';

const store = new Map<string, string>();
const T0 = new Date('2027-01-04T09:00:00Z');
const after = (days: number, minutes = 0) => new Date(T0.getTime() + days * 86_400_000 + minutes * 60_000);
const email = (over: object = {}): Step => ({ ...newStep('email'), subject: 'Hello {{firstName}}', body: 'Thanks for getting in touch with us today.', service: true, ...over }) as Step;
const wait = (amount: number): Step => ({ ...newStep('wait'), amount }) as Step;
const task = (): Step => ({ ...newStep('task'), title: 'Call {{name}}' }) as Step;

async function make(steps: Step[], over: Partial<Automation> = {}, on = true) {
  const a = { ...newAutomation(T0.toISOString(), { name: 'Test', steps }), review: false, ...over };
  await db.automations.put(a);
  if (on) await switchOn(a.id, T0);
  return a.id;
}
let n = 0;
const customer = (over: object = {}) => db.contacts.add({ accountNumber: `A${++n}`, name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', createdAt: after(0, 1).toISOString(), ...over } as any) as Promise<number>;
const runs = () => db.automationRuns.toArray();
const last = async () => { const r = (await runs())[0]; return [r.status, r.log.at(-1)!.text]; };

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  Object.assign(mail, { sent: [], canSend: true, fail: null, during: null });
  await Promise.all(db.tables.map(t => t.clear()));
});
afterEach(() => vi.unstubAllGlobals());

describe('what sets an automation off', () => {
  it('leaves out everyone who was there before it was switched on, and imports', async () => {
    await customer({ createdAt: '2026-12-01T09:00:00Z' });
    await make([email()]);
    await customer({ name: 'Imported', createdAt: undefined });
    await runAutomations(after(0, 2));
    expect(mail.sent).toEqual([]);
    await customer({ name: 'New Person', email: 'new@example.com' });
    await runAutomations(after(0, 3));
    await runAutomations(after(0, 4));
    expect(mail.sent.map(m => [m.to[0], m.subject])).toEqual([['new@example.com', 'Hello New']]);
  });

  it('starts when someone moves to the stage, but not again within 30 days', async () => {
    const id = await customer();
    await make([task()], { trigger: { kind: 'stage', stage: 'Winback' } });
    for (const [day, stage] of [[1, 'Winback'], [2, 'Lead'], [3, 'Winback'], [4, 'Lead'], [40, 'Winback']] as const) {
      await db.contacts.update(id, { stage });
      await runAutomations(after(day));
      expect(await db.tasks.count(), `day ${day}`).toBe(day < 40 ? 1 : 2);
    }
  });

  it('two automations that move someone back and forth don’t go round for ever', async () => {
    const id = await customer({ stage: 'Prospect' });
    const move = (stage: string) => ({ ...newStep('move'), stage }) as Step;
    await make([move('Callback')], { trigger: { kind: 'stage', stage: 'Lead' } });
    await make([move('Lead')], { trigger: { kind: 'stage', stage: 'Callback' } });
    await db.contacts.update(id, { stage: 'Lead' });
    for (let i = 0; i < 10; i++) await runAutomations(after(0, i + 1));
    expect(await db.automationRuns.count()).toBe(2);
  });

  it('holds back a flood until someone decides', async () => {
    const id = await make([email()]);
    for (let i = 0; i <= SURGE; i++) await customer({ email: `p${i}@example.com` });
    await runAutomations(after(0, 2));
    await runAutomations(after(0, 3));
    expect([mail.sent.length, (await db.automations.get(id))!.held.length]).toEqual([0, SURGE + 1]);
    await settleHeld(id, true, after(0, 4));
    await runAutomations(after(0, 5));
    expect([mail.sent.length, (await db.automations.get(id))!.held.length]).toEqual([SURGE + 1, 0]);
  });

  it('knows a colleague’s invoice by the customer’s shared ID', () => {
    const w = { contacts: [{ id: 7, syncId: 'shared' }], quotes: [], tickets: [], invoices: [{ id: 'i1', status: 'paid', contactSyncId: 'shared' }, { id: 'i2', status: 'paid', contactSyncId: 'shared', importedFrom: 'Xero' }] } as any;
    expect(matches({ trigger: { kind: 'invoice_paid' } }, w, '2027-01-04')).toEqual([{ key: 'paid:i1', contactId: 7, ref: 'i1' }]);
  });
});

describe('working through the steps', () => {
  it('waits, checks, then carries on', async () => {
    await make([wait(3), { ...newStep('only_if') } as Step, task()]);
    await customer();
    await runAutomations(after(0, 2));
    await runAutomations(after(3));
    expect(await db.tasks.count()).toBe(0);
    await runAutomations(after(3, 3));
    expect((await db.tasks.toArray()).map(t => [t.title, t.dueDate])).toEqual([['Call Pat Jones', '2027-01-08']]);
    expect((await runs())[0].status).toBe('done');
  });

  it('stops at a check that doesn’t match', async () => {
    await make([wait(3), { ...newStep('only_if') } as Step, email()]);
    const id = await customer();
    await runAutomations(after(0, 2));
    await db.contacts.update(id, { stage: 'Sales' });
    await runAutomations(after(4));
    expect(mail.sent).toEqual([]);
    expect(await last()).toEqual(['done', 'Finished here: the check didn’t match']);
  });

  it('stops chasing a quote once it’s answered', async () => {
    const a = STARTERS.find(s => s.title === 'Chase a quote')!.make();
    await db.automations.put({ ...a, review: false });
    await switchOn(a.id, T0);
    const id = await customer();
    await db.quotes.bulkAdd([{ id: 'q1', contactId: id, status: 'sent' }, { id: 'q2', contactId: id, status: 'sent' }] as any);
    await runAutomations(after(0, 1));
    await db.quotes.update('q1', { status: 'accepted' });
    await runAutomations(after(6));
    await runAutomations(after(10));
    expect([mail.sent.length, await db.tasks.count()]).toEqual([1, 1]);
  });

  it('editing it doesn’t change what someone part-way through gets', async () => {
    const id = await make([wait(1), email({ subject: 'Old' })]);
    await customer();
    await runAutomations(after(0, 2));
    await db.automations.update(id, { steps: [email({ subject: 'New' })] });
    await runAutomations(after(2));
    expect(mail.sent.map(m => m.subject)).toEqual(['Old']);
  });

  it('switching off stops people part-way, and switching on again doesn’t restart them', async () => {
    const id = await make([wait(1), email()]);
    await customer();
    await runAutomations(after(0, 2));
    await switchOff(id, after(0, 3));
    await runAutomations(after(2));
    await switchOn(id, after(3));
    await runAutomations(after(4));
    expect(mail.sent).toEqual([]);
    expect((await last())[0]).toBe('stopped');
  });

  it('switching off during a send keeps the send on record and goes no further', async () => {
    const id = await make([email(), email()]);
    await customer();
    mail.during = () => switchOff(id, after(0, 2));
    await runAutomations(after(0, 2));
    expect(mail.sent).toHaveLength(1);
    const r = (await runs())[0];
    expect([r.status, r.at, r.log.some(l => l.text.startsWith('Emailed'))]).toEqual(['stopped', 1, true]);
  });

  it('stops for a customer who’s been deleted', async () => {
    await make([wait(1), email()]);
    const id = await customer();
    await runAutomations(after(0, 2));
    await db.contacts.update(id, { isDeleted: true });
    await runAutomations(after(2));
    expect([mail.sent.length, (await last())[0]]).toEqual([0, 'stopped']);
  });
});

describe('an email never goes twice', () => {
  it('to two tabs working at once', async () => {
    await make([email()]);
    await customer();
    vi.resetModules();
    const tab2 = await import('../packages/storage/src/automationRunner');
    expect(tab2.runAutomations).not.toBe(runAutomations);
    mail.during = () => new Promise(r => setTimeout(r, 10));
    await Promise.all([runAutomations(after(0, 2)), tab2.runAutomations(after(0, 2))]);
    await Promise.all([runAutomations(after(0, 3)), tab2.runAutomations(after(0, 3))]);
    expect(mail.sent).toHaveLength(1);
    expect(await db.automationRuns.count()).toBe(1);
  });

  it('after Biscuit closes mid-send: it asks someone to look', async () => {
    await make([email()]);
    const id = await customer();
    await runAutomations(after(0, 2));
    const [r] = await runs();
    await db.automationRuns.put({ ...r, contactId: id, status: 'working', at: 0, claimedAt: after(0, 2).toISOString() });
    await runAutomations(after(0, 4));
    expect((await runs())[0].status).toBe('working');
    await runAutomations(after(0, 20));
    expect(mail.sent).toHaveLength(1);
    expect((await last())[0]).toBe('failed');
    expect((await last())[1]).toMatch(/Sent folder/);
  });

  it('from another computer, or after restoring a backup', async () => {
    await make([wait(1), email()]);
    await customer();
    await runAutomations(after(0, 2));
    const snapshot = await buildSnapshot();
    const here = automationDevice();
    store.set('biscuit_automation_device', 'another-computer');
    await runAutomations(after(2));
    expect(mail.sent).toHaveLength(0);
    store.set('biscuit_automation_device', here);
    await runAutomations(after(2));
    expect(mail.sent).toHaveLength(1);
    await restoreSnapshot(snapshot);
    await runAutomations(after(3));
    expect(mail.sent).toHaveLength(1);
    expect([(await db.automations.toArray())[0].enabled, (await last())[0]]).toEqual([false, 'stopped']);
  });
});

describe('who can be emailed', () => {
  it('marketing needs consent, is checked again right before sending, and carries an unsubscribe line', async () => {
    await make([wait(1), email({ service: false })]);
    await customer({ email: 'a@gmail.com' });
    await customer({ email: 'b@gmail.com', marketingConsent: 'opted_in' });
    await customer({ email: 'c@gmail.com', marketingConsent: 'opted_in' });
    await runAutomations(after(0, 2));
    await suppress('c@gmail.com', 'manual');
    await runAutomations(after(2));
    expect(mail.sent.map(m => m.to[0])).toEqual(['b@gmail.com']);
    expect(mail.sent[0].text).toMatch(/unsubscribe/i);
    expect(mail.sent[0].headers['List-Unsubscribe']).toContain('mailto:');
  });

  it('an unsubscribe link in an automation’s email works, and a forged one doesn’t', async () => {
    const id = await make([email({ service: false })]);
    const a = (await db.automations.get(id))!;
    const query = (await unsubscribeUrl('https://relay.example', a, 'pat@example.com')).split('?')[1];
    expect(await applyUnsubscribeEvent(query.replace(/.$/, c => (c === '0' ? '1' : '0')), after(1).toISOString())).toBe(false);
    expect(await applyUnsubscribeEvent(query, after(1).toISOString())).toBe(true);
    expect(await db.marketingSuppressions.get('pat@example.com')).toBeTruthy();
  });

  it('waits for someone to check each email when asked to', async () => {
    await make([email(), task()], { review: true });
    await customer(); await customer({ email: 'skip@example.com' });
    await runAutomations(after(0, 2));
    const [one, two] = await runs();
    expect([mail.sent.length, one.status, two.status]).toEqual([0, 'review', 'review']);
    await approveEmail(one.id, after(0, 3)); await skipEmail(two.id, after(0, 3));
    await runAutomations(after(0, 4));
    expect([mail.sent.length, await db.tasks.count()]).toEqual([1, 2]);
  });
});

describe('when sending doesn’t work', () => {
  it('waits, without filling the history, until email is allowed', async () => {
    mail.canSend = false;
    await make([email()]);
    await customer();
    for (const h of [0, 2, 4]) await runAutomations(after(0, 2 + h * 60));
    expect((await runs())[0].log).toHaveLength(2);
    mail.canSend = true;
    await runAutomations(after(0, 400));
    expect(mail.sent).toHaveLength(1);
  });

  it('backs off when told to slow down, and fails plainly otherwise', async () => {
    await make([email()]);
    await customer();
    mail.fail = new Error('Gmail would not send it (429).');
    await runAutomations(after(0, 2));
    expect((await last())[0]).toBe('waiting');
    mail.fail = new Error('Gmail would not send it (400). Bad address');
    await runAutomations(after(0, 70));
    expect(await last()).toEqual(['failed', 'Email not sent: Gmail would not send it (400). Bad address']);
    mail.fail = null;
    await runAutomations(after(0, 80));
    expect(mail.sent).toHaveLength(0);
    await retryRun((await runs())[0].id, after(0, 81));
    await runAutomations(after(0, 82));
    expect(mail.sent).toHaveLength(1);
  });

  it('can be stopped for one person', async () => {
    await make([wait(1), email()]);
    await customer();
    await runAutomations(after(0, 2));
    await stopRun((await runs())[0].id, after(0, 3));
    await runAutomations(after(2));
    expect(mail.sent).toHaveLength(0);
  });
});

describe('before it can be switched on', () => {
  it('says what’s missing, and the starters are ready to go', async () => {
    const p = (steps: Step[], over = {}) => automationProblems({ ...newAutomation(undefined, { name: 'x', steps }), ...over }).join(' ');
    expect(p([wait(1)])).toMatch(/so it does something/);
    expect(p([email({ body: '{{nope}} is long enough to be a message' })])).toMatch(/\{\{nope\}\}/);
    expect(p([{ ...newStep('only_if'), condition: { kind: 'quote_unanswered' } } as Step, task()])).toMatch(/when a quote is sent/);
    for (const s of STARTERS) expect(automationProblems(s.make()), s.title).toEqual([]);
    const id = await make([wait(1)], {}, false);
    await expect(switchOn(id)).rejects.toThrow(/so it does something/);
  });
});

const group = async (rules: Rule[], id = 'g1', at = T0.toISOString()) => { await db.customerGroups.put({ ...newGroup({ name: 'Group', rules }, at), id }); return id; };
const leads: Rule[] = [{ kind: 'stage', is: true, stage: 'Lead' }];
const byHand = (steps: Step[], over: Partial<Automation> = {}) => make(steps, { trigger: { kind: 'by_hand' }, ...over });
const logs = async () => (await runs()).map(r => `${r.contactName}: ${r.status}, ${r.log.at(-1)!.text}`).sort();
const invoice = (contactId: number, over: object = {}) => db.invoices.add({ id: `inv${++n}`, contactId, number: 'INV-1', customerName: 'x', status: 'issued', issueDate: after(1).toISOString().slice(0, 10), createdAt: after(1).toISOString(), updatedAt: after(1).toISOString(), lines: [], payments: [], fxRate: 1, ...over } as any);

describe('starting for people you choose', () => {
  it('starts nobody by itself, then only the ones picked, once', async () => {
    const [a, b] = [await customer({ name: 'Ann A', email: 'a@example.com' }), await customer({ name: 'Bob B', email: 'b@example.com' })];
    const id = await byHand([email(), wait(3), email({ subject: 'Second' })]);
    await customer({ name: 'New' }); await runAutomations(after(0, 5));
    expect(mail.sent).toEqual([]);
    expect(await startFor(id, [a, a], { busyToo: false }, after(0, 6))).toBe(1);
    expect(await startFor(id, [a], { busyToo: true }, after(0, 7))).toBe(0); // part-way through
    await runAutomations(after(0, 8)); await runAutomations(after(3, 9));
    expect(mail.sent.map(m => [m.to[0], m.subject])).toEqual([['a@example.com', 'Hello Ann'], ['a@example.com', 'Second']]);
    expect(await startFor(id, [a, b], { busyToo: false }, after(20))).toBe(1); // Ann had it 20 days ago
    expect(await startFor(id, [a], { busyToo: false }, after(31))).toBe(1);
  });

  it('won’t put someone through two at once unless you say so', async () => {
    const a = await customer();
    const one = await byHand([email(), wait(5), email()]), two = await byHand([email()]);
    await startFor(one, [a], { busyToo: false }, after(0, 1)); await runAutomations(after(0, 2));
    expect(await startFor(two, [a], { busyToo: false }, after(0, 3))).toBe(0);
    expect(await startFor(two, [a], { busyToo: true }, after(0, 4))).toBe(1);
  });

  it('says who’s left out and why, and never starts someone it can’t write to', async () => {
    const ids = [await customer({ name: 'Yes', marketingConsent: 'opted_in' }), await customer({ name: 'No', email: 'no@example.com', marketingConsent: 'opted_out' }), await customer({ name: 'Stopped', email: 'stop@example.com', marketingConsent: 'opted_in' }), await customer({ name: 'Blank', email: '' }), await customer({ name: 'Gone', isDeleted: true })];
    await suppress('stop@example.com', 'manual');
    const steps = [email({ service: false })], id = await byHand(steps), a = (await db.automations.get(id))!;
    const people = await db.contacts.toArray(), stopped = new Set((await db.marketingSuppressions.toArray()).map(s => s.id));
    const r = whoStarts(a, people, [], stopped, { busyToo: false });
    expect([r.start.map(c => c.name), r.left.map(l => l.contact.name)]).toEqual([['Yes'], ['No', 'Stopped', 'Blank']]);
    expect(await startFor(id, ids, { busyToo: false }, after(0, 1))).toBe(1);
    // With a call at the end there's still something to do for them.
    const w = whoStarts({ ...a, steps: [...steps, task()] }, people, [], stopped, { busyToo: false });
    expect([w.start.length, w.noEmail.map(c => c.name)]).toEqual([4, ['No', 'Stopped', 'Blank']]);
  });

  it('needs it to be on, here', async () => {
    const a = await customer(), id = await byHand([email()]);
    await switchOff(id); await expect(startFor(id, [a], { busyToo: false })).rejects.toThrow(/Switch it on/);
    await db.automations.update(id, { enabled: true, deviceId: 'another computer' }); await expect(startFor(id, [a], { busyToo: false })).rejects.toThrow(/Switch it on/);
  });
});

describe('when someone comes into a group', () => {
  const joins = (steps: Step[], over: Partial<Automation> = {}) => make(steps, { trigger: { kind: 'joins_group', groupId: 'g1' }, ...over });
  it('leaves out who’s in it already, and starts whoever comes in', async () => {
    await group(leads); await customer({ name: 'Already' }); const later = await customer({ name: 'Later', stage: 'Sales', email: 'later@example.com' });
    await joins([email()]); await runAutomations(after(0, 1));
    expect(mail.sent).toEqual([]);
    await db.contacts.update(later, { stage: 'Lead' }); await runAutomations(after(0, 2)); await runAutomations(after(0, 3));
    expect(mail.sent.map(m => m.to[0])).toEqual(['later@example.com']);
    // Out and back in within 30 days.
    await db.contacts.update(later, { stage: 'Sales' }); await runAutomations(after(1)); await db.contacts.update(later, { stage: 'Lead' }); await runAutomations(after(2));
    expect(mail.sent).toHaveLength(1);
  });

  it('starts people who come in just because time has passed', async () => {
    await group([{ kind: 'bought', is: true, days: null }, { kind: 'bought', is: false, days: 30 }]);
    const a = await customer(); await invoice(a, { issueDate: '2026-12-20', createdAt: '2026-12-20T09:00:00Z', updatedAt: '2026-12-20T09:00:00Z' });
    await joins([email()]); await runAutomations(after(1)); expect(mail.sent).toHaveLength(0);
    await runAutomations(after(20)); expect(mail.sent).toHaveLength(1);
  });

  it('changing the rules never emails the people that brings in until you say', async () => {
    await group(leads); await customer({ name: 'A', stage: 'Sales' }); await customer({ name: 'B', stage: 'Sales' });
    const id = await joins([email()]);
    await group([{ kind: 'stage', is: true, stage: 'Sales' }], 'g1', after(1).toISOString());
    await runAutomations(after(1, 1)); await runAutomations(after(1, 2));
    expect(mail.sent).toEqual([]); expect((await db.automations.get(id))!.held).toHaveLength(2);
    await settleHeld(id, false, after(1, 3)); await customer({ name: 'C', stage: 'Sales', email: 'c@example.com' }); await runAutomations(after(1, 4));
    expect(mail.sent.map(m => m.to[0])).toEqual(['c@example.com']); // back to normal
  });

  it('a group that goes and comes back just as it was starts nobody', async () => {
    await group(leads); await customer(); await joins([email()]);
    await db.customerGroups.delete('g1'); await runAutomations(after(0, 1));
    await group(leads); await runAutomations(after(0, 2));
    expect(mail.sent).toEqual([]); expect(await runs()).toEqual([]);
  });

  it('deleting the group, or breaking it, and putting it back starts nobody', async () => {
    await group(leads); await customer(); await joins([email()]);
    await db.customerGroups.delete('g1'); await runAutomations(after(0, 1));
    await db.customerGroups.put({ ...newGroup({ name: 'Group', rules: [] }), id: 'g1' }); await runAutomations(after(0, 2));
    await group(leads); await runAutomations(after(0, 3)); await runAutomations(after(0, 4));
    expect(mail.sent).toEqual([]);
  });

  it('can’t be switched on without a group that works', async () => {
    await expect(joins([email()])).rejects.toThrow(/Choose the group/);
    await db.customerGroups.put({ ...newGroup({ name: 'Empty' }), id: 'g1' });
    await expect(joins([email()])).rejects.toThrow(/Choose the group/);
  });

  it('checks who’s in a group part-way, and not knowing means stopping', async () => {
    await group(leads); const a = await customer(), b = await customer({ name: 'Sales', email: 's@example.com', stage: 'Sales' });
    const check = (kind: 'in_group' | 'not_in_group') => ({ ...newStep('only_if'), condition: { kind, groupId: 'g1' } }) as Step;
    const yes = await byHand([check('in_group'), email()]), no = await byHand([check('not_in_group'), email({ subject: 'Not' })]);
    for (const id of [yes, no]) await startFor(id, [a, b], { busyToo: true }, after(0, 1));
    await db.customerGroups.delete('g1'); const held = await db.automationRuns.count(); expect(held).toBe(4);
    await runAutomations(after(0, 2)); expect(mail.sent).toEqual([]);
    await group(leads); await db.automationRuns.clear();
    for (const id of [yes, no]) await startFor(id, [a, b], { busyToo: true }, after(0, 3));
    await runAutomations(after(0, 4)); expect(mail.sent.map(m => [m.to[0], m.subject]).sort()).toEqual([['pat@example.com', 'Hello Pat'], ['s@example.com', 'Not']]);
  });
});

describe('stopping early', () => {
  const both: Partial<Automation> = { stopWhen: ['bought', 'in_touch'] };
  const later = after(1).toISOString();
  const signs: [string, (id: number) => Promise<unknown>, RegExp][] = [
    ['an invoice', id => invoice(id), /bought something/],
    ['a quote accepted', id => db.quotes.add({ id: 'q1', contactId: id, status: 'accepted', decidedOn: later.slice(0, 10), updatedAt: later, createdAt: later, lines: [] } as any), /accepted a quote/],
    ['a website enquiry', id => db.enquiries.add({ id: 'e1', formId: 'f', formName: 'f', receivedAt: later, name: 'x', answers: [], marketing: '', contactId: id, added: false, status: 'new', updatedAt: later }), /through your website/],
    ['a booking', id => db.enquiries.add({ id: 'e2', formId: 'f', formName: 'f', receivedAt: later, name: 'x', answers: [], marketing: '', contactId: id, added: false, status: 'new', updatedAt: later, booking: { start: later, end: later, where: '', link: '' } }), /booked a meeting/],
    ['a ticket', id => db.customerTickets.add({ id: 't1', contactId: id, status: 'New', openedAt: later, updatedAt: later, history: [] } as any), /new ticket/],
    ['a call', id => db.callLogs.add({ contactId: id, outcome: 'Spoke with DM', timestamp: later } as any), /spoke to them/],
  ];
  for (const [what, happen, says] of signs) it(`ends it after ${what}, and only for them`, async () => {
    const [a, b] = [await customer({ name: 'Ann', email: 'a@example.com' }), await customer({ name: 'Bob', email: 'b@example.com' })];
    const id = await byHand([wait(2), email()], both), plain = await byHand([wait(2), email({ subject: 'No rule' })]);
    await startFor(id, [a, b], { busyToo: true }, after(0, 1)); await startFor(plain, [a], { busyToo: true }, after(0, 1)); await runAutomations(after(0, 2));
    await happen(a); await runAutomations(after(1, 5));
    expect((await runs()).find(r => r.contactId === a && r.automationId === id)!.log.at(-1)!.text).toMatch(says); // straight away, not when the next step is due
    await runAutomations(after(3));
    expect(mail.sent.map(m => [m.to[0], m.subject]).sort()).toEqual([['a@example.com', 'No rule'], ['b@example.com', 'Hello Bob']]);
  });

  it('isn’t set off by anything from before, spam, a missed call or a draft', async () => {
    const a = await customer(), old = '2027-01-03T09:00:00Z';
    await invoice(a, { issueDate: '2027-01-03', createdAt: old, updatedAt: old }); await invoice(a, { status: 'draft', issueDate: undefined });
    await db.enquiries.bulkAdd([['e1', old, 'new'], ['e2', later, 'spam']].map(([id, receivedAt, status]) => ({ id, formId: 'f', formName: 'f', receivedAt, name: 'x', answers: [], marketing: '', contactId: a, added: false, status, updatedAt: later }) as any));
    await db.callLogs.add({ contactId: a, outcome: 'Busy / No Answer', timestamp: later } as any);
    const id = await byHand([wait(2), email()], both); await startFor(id, [a], { busyToo: false }, after(0, 1)); await runAutomations(after(0, 2)); await runAutomations(after(3));
    expect(mail.sent).toHaveLength(1);
  });

  it('takes an email off the list to check', async () => {
    const a = await customer(), id = await byHand([email()], { ...both, review: true });
    await startFor(id, [a], { busyToo: false }, after(0, 1)); await runAutomations(after(0, 2)); expect((await last())[0]).toBe('review');
    await invoice(a); await runAutomations(after(1, 1)); expect((await last())[0]).toBe('done'); expect(mail.sent).toEqual([]);
  });

  it('notices someone buying while the others are being emailed', async () => {
    const both2 = [await customer({ name: 'Ann', email: 'a@example.com' }), await customer({ name: 'Bob', email: 'b@example.com' })];
    const id = await byHand([email()], both); await startFor(id, both2, { busyToo: false }, after(1));
    // As the first one goes, they both buy. The second is due in the same run, and must not go.
    mail.during = async () => { mail.during = null; for (const c of both2) await invoice(c, { updatedAt: after(1, 1).toISOString() }); };
    await runAutomations(after(1, 2)); await runAutomations(after(1, 3));
    expect(mail.sent).toHaveLength(1);
  });

  it('the sale that set it off isn’t a new one', () => {
    const inv = { id: 'i1', contactId: 1, status: 'paid', issueDate: '2027-01-04', updatedAt: '2027-01-04T10:00:00Z' } as any, c = { id: 1 } as any, run = { contactId: 1, startedAt: '2027-01-04T09:59:00Z', ref: 'i1' };
    const w = { contacts: [c], quotes: [], invoices: [inv], tickets: [], calls: [] };
    expect(stopReason({ stopWhen: ['bought'], trigger: { kind: 'invoice_paid' } }, run, c, w)).toBeNull();
    expect(stopReason({ stopWhen: ['bought'], trigger: { kind: 'invoice_paid' } }, { ...run, ref: 'i0' }, c, w)).toBe('They bought something');
  });
});

it('an email with no mailbox yet doesn’t end with a blank address', async () => {
  const id = await customer({ marketingConsent: 'opted_in' }), a = newAutomation(), step = email({ service: false }) as Extract<Step, { kind: 'email' }>;
  expect((await draftEmail(a, step, (await db.contacts.get(id))!)).text).toMatch(/in the subject\.$/);
  expect((await draftEmail(a, step, (await db.contacts.get(id))!, 'me@example.com')).text).toMatch(/or email me@example\.com\.$/);
});

it('every starter is ready to switch on', () => { for (const s of STARTERS) expect(automationProblems(s.make()), s.title).toEqual([]); });
