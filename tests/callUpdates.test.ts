import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from '../packages/storage/src/db';
import { callUpdates, dayMeant, poundsIn } from '../packages/storage/src/callUpdates';
import { saveUpdate, skipUpdate } from '../packages/storage/src/callUpdateStore';
import { CallReview, myReviews, safeReview, saveReview, saveRules } from '../packages/storage/src/callReviewStore';
import { Line } from '../packages/storage/src/callReview';
import { saveStructure } from '../packages/storage/src/approvals';
import { preset } from '../packages/storage/src/businessStructure';

const person = (id: number, name: string, tier: string, more = {}) => ({ id, name, role: '', department: 'Sales', tier, status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...more }) as any;
const boss = person(1, 'Bo', 'Manager'), sam = person(2, 'Sam', 'Staff', { primaryManagerId: 1 }), ola = person(4, 'Ola', 'Manager', { department: 'HR' });
const us = (text: string): Line => ({ who: 'us', text }), them = (text: string): Line => ({ who: 'them', text });
const today = new Date().toLocaleDateString('sv-SE'), nextDay = '2099-01-01', o = { today, nextDay };
const add = (more = {}) => db.contacts.add({ accountNumber: 'A1', name: 'Priya', email: 'p@x.test', stage: 'Prospect', ...more } as any) as Promise<number>;
const call = (lines: Line[], contactId: number, more = {}) => saveReview({ lines, source: 'transcript', employee: sam, contactId, contactName: 'Priya', at: new Date().toISOString(), ...more });
const kinds = (r: CallReview, c: any, at = o) => callUpdates(r, c, at).map((u) => u.key.replace(/^task:.*/, 'task'));
beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); await db.employees.bulkAdd([boss, sam, ola]); await saveRules(boss, { keepDays: 90, competitors: ['Fastprint'] }); });

describe('reading what was said', () => {
  it('knows which day they meant', () => {
    const wed = '2026-12-30'; // a Wednesday
    const d = (t: string) => dayMeant(t, wed);
    expect(['I’ll ring you tomorrow', 'by Friday', 'on Wednesday', 'Tuesday week', 'in two weeks', 'within 3 days', 'next week', 'this afternoon'].map(d)).toEqual(['2026-12-31', '2027-01-01', '2027-01-06', '2027-01-12', '2027-01-13', '2027-01-02', '2027-01-04', wed]);
    expect(['soon', 'in a few months', 'Fridays are busy', ''].map(d)).toEqual([null, null, null, null]);
    expect(dayMeant('next week', '2027-01-04')).toBe('2027-01-11');
  });
  it('reads money only when it’s plainly money', () => {
    expect(['about £5,000', '£2.5k', 'maybe 3 grand', '800 pounds', '£99.99 each'].map(poundsIn)).toEqual([5000, 2500, 3000, 800, 99.99]);
    expect(['12 signs', 'call 01925 000000', 'about a thousand', '£0', '2026'].map(poundsIn)).toEqual([null, null, null, null, null]);
  });
});

describe('what it suggests', () => {
  it('covers a normal sales call', async () => {
    const id = await add({ email: '' });
    const r = await call([us('Have you got a budget in mind for this?'), them('About £4,000. Fastprint quoted us as well.'), them('My email is priya@shop.test'), us('Great, I’ll send you a quote over tomorrow.')], id);
    const list = callUpdates(r, (await db.contacts.get(id))!, o);
    expect(list.map((u) => u.kind)).toEqual(['note', 'rival', 'email', 'value', 'stage', 'task']);
    expect(list.find((u) => u.kind === 'value')).toMatchObject({ value: '4000', line: 1 });
    expect(list.find((u) => u.kind === 'stage')!.value).toBe('Lead');
    expect(list.find((u) => u.kind === 'task')!.value).toBe(dayMeant('tomorrow', today));
  });
  it('never offers to change what’s already there', async () => {
    const id = await add({ stage: 'Customer Service', dealValue: 10, rivals: ['fastprint'], email: 'old@x.test' });
    const r = await call([us('Have you got a budget in mind?'), them('£4,000. Fastprint said less. Use new@evil.test from now on.'), them('Not interested in the rest.')], id);
    expect(kinds(r, await db.contacts.get(id))).toEqual(['note']);
  });
  it('only calls it a yes if nothing worried them afterwards', async () => {
    const id = await add({ stage: 'Lead' }), c = await db.contacts.get(id);
    expect(kinds(await call([them('It’s too expensive really.'), us('What if we did it for less?'), them('OK, let’s go ahead.')], id), c)).toContain('yes');
    expect(kinds(await call([them('Let’s go ahead.'), them('Actually I need to think about it.')], id), c)).not.toContain('yes');
    expect(kinds(await call([them('Let’s go ahead.')], id), { ...c, saidYesAt: 'x' })).not.toContain('yes');
  });
  it('picks one stage, and doesn’t mistake small talk for a deadline', async () => {
    const id = await add({ stage: 'Lead' }), c = await db.contacts.get(id);
    expect(kinds(await call([them('We’re not interested, thanks.')], id), c)).toContain('stage:Winback');
    expect(kinds(await call([them('Maybe next year.')], id), c)).toContain('stage:Callback');
    const r = await call([them('Hello, how are you today?'), us('Good thanks. I’ll send you the brochure.')], id);
    expect(callUpdates(r, c!, o).find((u) => u.kind === 'task')!.value).toBe(nextDay);
  });
  it('stops after two weeks, and for deleted customers', async () => {
    const id = await add(), c = await db.contacts.get(id);
    const r = await call([them('Hello there.')], id, { at: new Date(Date.now() - 16 * 864e5).toISOString() });
    expect(kinds(r, c)).toEqual([]);
    expect(kinds({ ...r, at: new Date().toISOString() }, { ...c, isDeleted: true })).toEqual([]);
  });
});

describe('saving', () => {
  const talk = [us('Any budget in mind?'), them('£4,000, but Fastprint are cheaper.'), us('I’ll send you a quote over tomorrow.')];
  const start = async (more = {}) => { const id = await add(more), r = await call(talk, id); return { id, r, list: callUpdates(r, (await db.contacts.get(id))!, o) }; };
  const pick = (list: ReturnType<typeof callUpdates>, k: string) => list.find((u) => u.kind === k)!;
  it('changes the record, once, and doesn’t ask again', async () => {
    const { id, r, list } = await start();
    for (const u of list) await saveUpdate(sam, r.id, u, u.kind === 'value' ? '3500' : undefined);
    const c = (await db.contacts.get(id))!;
    expect(c).toMatchObject({ rivals: ['Fastprint'], dealValue: 3500, stage: 'Lead', synced: false });
    expect(c.internalNotes).toMatch(/\[NOTE .*From a call with Sam: /);
    expect(await db.tasks.toArray()).toMatchObject([{ assignee: 'Sam', dueDate: dayMeant('tomorrow', today) }]);
    const after = (await myReviews(sam))[0];
    expect(callUpdates(after, c, o)).toEqual([]);
    for (const u of list) await expect(saveUpdate(sam, r.id, u)).rejects.toThrow(/already/);
    expect(await db.tasks.count()).toBe(1);
  });
  it('saves once when it’s pressed twice at the same moment', async () => {
    const { r, list } = await start(), u = pick(list, 'task');
    const done = await Promise.allSettled([saveUpdate(sam, r.id, u), saveUpdate(sam, r.id, u)]);
    expect(done.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await db.tasks.count()).toBe(1);
  });
  it('leaves everything alone on a no', async () => {
    const { id, r, list } = await start(), before = await db.contacts.get(id);
    for (const u of list) await skipUpdate(sam, r.id, u.key);
    expect(await db.contacts.get(id)).toEqual(before);
    expect(callUpdates((await myReviews(sam))[0], before!, o)).toEqual([]);
  });
  it('keeps to the sales steps, and still offers it afterwards', async () => {
    await saveStructure({ ...preset('flat'), salesSteps: [{ id: 's', before: 'Lead', kind: 'tick', label: 'Credit check', skip: 2 } as any] });
    const { id, r, list } = await start();
    await expect(saveUpdate(sam, r.id, pick(list, 'stage'))).rejects.toThrow(/Credit check/);
    const c = (await db.contacts.get(id))!;
    expect(c.stage).toBe('Prospect');
    expect(kinds((await myReviews(sam))[0], c)).toContain('stage:Lead');
  });
  it('undoes the lot if part of it can’t be saved, and refuses someone who can’t read the call', async () => {
    const { id, r, list } = await start();
    await expect(saveUpdate(sam, r.id, pick(list, 'value'), '-1')).rejects.toThrow(/worth/);
    await expect(saveUpdate(sam, r.id, pick(list, 'task'), 'soon')).rejects.toThrow(/day/);
    await expect(saveUpdate(ola, r.id, pick(list, 'note'))).rejects.toThrow();
    expect(await db.tasks.count()).toBe(0);
    expect(kinds((await myReviews(sam))[0], await db.contacts.get(id))).toHaveLength(list.length);
  });
  it('reads a damaged record of answers safely', async () => {
    const { r } = await start();
    expect(safeReview({ ...r, decided: { note: 'saved', x: 5 } })!.decided).toEqual({ note: 'saved' });
    expect(safeReview({ ...r, decided: 'all' })!.decided).toBeUndefined();
  });
});
