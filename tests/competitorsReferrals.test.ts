import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { cleanCompetitors, cleanNames, competitorsProblem, namesInUse } from '../packages/storage/src/competitors';
import { setLostWhy, setRivals } from '../packages/storage/src/competitorStore';
import { outOf, wonAndLost } from '../packages/storage/src/winLoss';
import { cleanReward, firstPaid, referrals, rewardProblem, saysReward } from '../packages/storage/src/referrals';
import { giveReward, setReferrer, undoReward } from '../packages/storage/src/referralStore';
import { markAccepted, markDeclined, revise } from '../packages/storage/src/quoteStore';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { newDraft } from '../packages/storage/src/invoicing';
import { CONTACT_SPEC } from '../packages/storage/src/sync/contactBridge';
import { buildRefIndex, incomingData, outgoingData } from '../packages/storage/src/sync/tableBridge';

const TODAY = '2026-12-27';
const soon = '2099-01-01';
const quote = (id: string, status: string, o: any = {}) => ({
  id, number: `Q-${id}`, version: 1, customerName: 'Jo', customerEmail: '', depositPct: 0, orderType: 'on_account', createdBy: 'R', validUntil: soon, status,
  lines: [{ description: 'x', quantity: 1, unitPrice: 100, discountPct: 0, vatCode: 'standard' }], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z', ...o,
} as any);
const person = (id: number, o: any = {}) => ({ id, accountNumber: `A${id}`, name: `P${id}`, email: '', stage: 'Lead', ...o } as any);
const add = (o = {}) => db.contacts.add({ accountNumber: 'A1', name: 'Jo', email: 'jo@x.test', stage: 'Lead', ...o } as any) as Promise<number>;
const get = (id: number) => db.contacts.get(id) as Promise<any>;
const invoice = (id: string, contactId: number, net: number, o: any = {}) => ({
  ...newDraft({ customerName: 'x', customerEmail: '', contactId, lines: [{ description: 'x', quantity: 1, unitPrice: net, vatCode: 'standard' }] }), id, number: id, status: 'paid',
  payments: [{ id: 'p', date: '2026-12-05', amount: net * 1.2, amountGBP: net * 1.2, method: 'Bank transfer' }], ...o,
} as any);

beforeEach(async () => { await Promise.all([db.contacts, db.quotes, db.outbox, db.auditLogs, db.settings].map((t: any) => t.clear())); });

describe('competitors: the names', () => {
  it('tidies them, once each, and copes with damage', () => {
    expect(cleanNames(['  Acme   Ltd ', 'acme ltd', '', null, 4, { a: 1 }, 'Bolt'])).toEqual(['Acme Ltd', 'Bolt']);
    expect(cleanNames('Acme')).toEqual([]);
    expect(cleanCompetitors([null, { id: 'a', name: 4 }, { id: 'a', name: 'again' }, { name: 'no id' }])).toEqual([{ id: 'a', name: '', notes: '' }]);
    expect(namesInUse([{ id: '1', name: 'Acme', notes: '' }], [{ rivals: ['acme', 'Bolt'] }], [{ rivals: ['Cog'] }])).toEqual(['Acme', 'Bolt', 'Cog']);
  });
  it('saves with the business set-up, which needs a name for each', () => {
    const list = [{ id: '1', name: 'Acme', notes: 'Slow to deliver' }];
    expect(normaliseStructure({ competitors: list } as any).competitors).toEqual(list);
    expect(normaliseStructure({}).competitors).toBeUndefined();
    expect(competitorsProblem([...list, { id: '2', name: ' ACME ', notes: '' }])).toMatch(/twice/);
    expect(validateStructure({ ...preset('flat'), competitors: [{ id: '1', name: ' ', notes: '' }] })).toHaveLength(1);
  });
});

describe('competitors: quotes', () => {
  it('keeps who it was against on the quote, and lets the customer go', async () => {
    const id = await add();
    await setRivals(id, ['Acme']);
    await db.quotes.put(quote('1', 'sent', { contactId: id }));
    expect((await markAccepted('1')).rivals).toEqual(['Acme']);
    expect((await get(id)).rivals).toEqual([]);
    await setRivals(id, ['Bolt']);
    expect((await db.quotes.get('1'))!.rivals).toEqual(['Acme']);
  });
  it('keeps them on the customer while another quote is out', async () => {
    const id = await add({ rivals: ['Acme'] });
    await db.quotes.bulkPut([quote('1', 'sent', { contactId: id }), quote('2', 'sent', { contactId: id })]);
    await markDeclined('1');
    expect((await get(id)).rivals).toEqual(['Acme']);
  });
  it('brings them back when a refused quote is revised, with no old reason on the new one', async () => {
    const id = await add({ rivals: ['Acme'] });
    await db.quotes.put(quote('1', 'sent', { contactId: id }));
    await markDeclined('1');
    await setLostWhy('1', 'competitor', ' Acme ');
    expect((await get(id)).rivals).toEqual([]);
    const next = await revise('1', { id: 1, name: 'R' } as any);
    expect([next.rivals, next.lostWhy, next.lostTo]).toEqual([undefined, undefined, undefined]);
    expect((await get(id)).rivals).toEqual(['Acme']);
  });
  it('only takes a reason for a quote they turned down, and drops who they chose when it doesn’t apply', async () => {
    await db.quotes.bulkPut([quote('1', 'sent'), quote('2', 'declined')]);
    await expect(setLostWhy('1', 'price')).rejects.toThrow(/turned down/);
    await expect(setLostWhy('2', 'toString' as any)).rejects.toThrow(/reason/);
    expect((await setLostWhy('2', 'timing', 'Acme')).lostTo).toBeUndefined();
  });
  it('answers a quote with no customer on it', async () => {
    await db.quotes.put(quote('1', 'sent'));
    expect(await markDeclined('1')).toMatchObject({ status: 'declined', rivals: undefined });
  });
});

describe('won and lost', () => {
  const list = [{ id: '1', name: 'Acme', notes: 'n' }];
  it('adds up each answered quote once', () => {
    const w = wonAndLost([
      quote('1', 'converted', { rivals: ['ACME'], decidedOn: '2026-12-01' }),
      quote('2', 'declined', { rivals: ['acme', 'Bolt'], lostWhy: 'competitor', lostTo: 'Acme', decidedOn: '2026-12-02' }),
      quote('3', 'declined', { decidedOn: '2026-12-03' }),
      quote('4', 'superseded', { rivals: ['Acme'] }), quote('5', 'draft', { rivals: ['Acme'] }),
    ], [], list, TODAY);
    expect(w).toMatchObject({ won: 1, lost: 2, wonValue: 100, lostValue: 200 });
    expect(w.why).toEqual([{ why: 'competitor', count: 1, value: 100 }, { why: null, count: 1, value: 100 }]);
    expect(w.rivals).toEqual([
      { name: 'Acme', notes: 'n', open: 0, openValue: 0, won: 1, lost: 1, toThem: 1, toThemValue: 100 },
      { name: 'Bolt', notes: '', open: 0, openValue: 0, won: 0, lost: 1, toThem: 0, toThemValue: 0 },
    ]);
  });
  it('counts one that ran out as lost, but not one that was never sent', () => {
    const w = wonAndLost([quote('1', 'sent', { contactId: 1, validUntil: '2026-12-01' }), quote('2', 'approved', { contactId: 1, validUntil: '2026-12-01' })], [person(1, { rivals: ['Acme'] })], [], TODAY);
    expect(w).toMatchObject({ lost: 1, why: [{ why: 'no_reply', count: 1 }] });
    expect(w.rivals[0]).toMatchObject({ lost: 1, open: 0 });
  });
  it('counts who you’re up against now, at the quote’s worth if there is one', () => {
    const w = wonAndLost([quote('1', 'sent', { contactId: 2 })], [
      person(1, { rivals: ['Acme'], dealValue: 40 }), person(2, { rivals: ['Acme'], dealValue: 9, stage: 'Sales' }),
      person(3, { rivals: ['Acme'], stage: 'Sales', dealValue: 7 }), person(4, { rivals: ['Acme'], isDeleted: true }),
    ], list, TODAY);
    expect(w.rivals[0]).toMatchObject({ open: 2, openValue: 140 });
  });
  it('looks back only as far as asked, and gives no percentage without enough answers', () => {
    expect(wonAndLost([quote('1', 'accepted', { decidedOn: '2024-01-01' })], [], [], TODAY, '2025-12-27').won).toBe(0);
    expect([outOf(0, 0), outOf(4, 2), outOf(7, 3)]).toEqual(['None yet', '4 of 6', '7 of 10 (70%)']);
  });
});

describe('referrals', () => {
  const reward = { kind: 'percent' as const, value: 10 };
  it('is due once an invoice is really paid, less anything credited', () => {
    const run = (inv: any[], credits: any[] = []) => referrals([person(1), person(2, { referredById: 1, referredBy: 'P1' })], inv, credits, reward)[0].people[0];
    expect(run([invoice('A', 2, 500, { status: 'sent', payments: [] })])).toMatchObject({ state: 'waiting', reward: 0, sales: 500 });
    expect(run([invoice('A', 2, 500)])).toMatchObject({ state: 'due', reward: 50, invoice: 'A', paidOn: '2026-12-05' });
    expect(run([invoice('A', 2, 500)], [{ invoiceNumber: 'A', amount: 200 }])).toMatchObject({ reward: 30, sales: 300 });
    expect(run([invoice('A', 2, 500)], [{ invoiceNumber: 'A', amount: 500 }])).toMatchObject({ state: 'waiting' });
    expect(run([invoice('A', 2, 500, { payments: [{ id: 'p', date: '2026-12-05', amount: 600, amountGBP: 600, method: 'Credit note' }] })])).toMatchObject({ state: 'waiting' });
    expect(run([invoice('A', 2, 500, { importedFrom: 'Xero' })]).state).toBe('waiting');
  });
  it('uses the first one paid, not the first one sent', () => {
    const late = invoice('A', 2, 100, { payments: [{ id: 'p', date: '2026-12-20', amount: 120, amountGBP: 120, method: 'Bank transfer' }] });
    expect(firstPaid([late, invoice('B', 2, 300)], [])!.net).toBe(300);
  });
  it('groups by whoever sent them, customer or not, and survives their record going', () => {
    const rows = referrals([person(1), person(2, { referredById: 1, referredBy: 'P1' }), person(3, { referredBy: 'Sam ' }), person(4, { referredBy: 'sam' }), person(5, { referredById: 99, referredBy: 'Old Co' }), person(6, { referredById: 6 }), person(7)], [], [], undefined);
    expect(rows.map((r) => [r.name, r.people.length]).sort()).toEqual([['Old Co', 1], ['P1', 1], ['Sam', 2], ['Someone no longer in Biscuit CRM', 1]]);
    expect(rows[0].people[0].state).toBe('none');
  });
  it('saves who sent them, and the reward once', async () => {
    const a = await add({ name: 'Ann', company: 'Ann Ltd' }), b = await add({ name: 'Bob' });
    await expect(setReferrer(b, { id: b })).rejects.toThrow(/themselves/);
    await expect(giveReward(b, 5, 'R')).rejects.toThrow(/Nobody/);
    await setReferrer(b, { id: a });
    expect(await get(b)).toMatchObject({ referredById: a, referredBy: 'Ann Ltd', leadSource: 'Referral', synced: false });
    await expect(giveReward(b, NaN, 'R')).rejects.toThrow(/0 if/);
    await giveReward(b, 25.005, 'Rita', ' Gift card ');
    expect((await get(b)).referralReward).toMatchObject({ amount: 25.01, by: 'Rita', note: 'Gift card' });
    await expect(giveReward(b, 25, 'Mo')).rejects.toThrow(/already/);
    await expect(setReferrer(b, {})).rejects.toThrow(/already been given/);
    await undoReward(b, 'Mo');
    await setReferrer(b, {});
    expect((await get(b)).referredById).toBeUndefined();
    expect((await db.auditLogs.toArray()).map((l) => l.action)).toEqual(['REFERRAL', 'REFERRAL']);
  });
  it('keeps where a lead came from if it’s already known', async () => {
    const a = await add(), b = await add({ leadSource: 'Event' });
    await setReferrer(b, { name: 'A friend' });
    expect([(await get(b)).leadSource, (await get(a)).leadSource]).toEqual(['Event', undefined]);
  });
  it('checks the reward in the set-up', () => {
    expect(cleanReward({ kind: 'gift', value: 4 })).toBeUndefined();
    expect(normaliseStructure({ referralReward: reward } as any).referralReward).toEqual(reward);
    expect([rewardProblem({ kind: 'percent', value: 101 }), rewardProblem({ kind: 'amount', value: 0 }), rewardProblem(reward)].map(Boolean)).toEqual([true, true, false]);
    expect([saysReward({ kind: 'amount', value: 25 }), saysReward({ kind: 'amount', value: 12.5 })]).toEqual(['£25', '£12.50']);
  });
  it('points at the same customer on a colleague’s computer, whatever its number there', () => {
    const mine = buildRefIndex({ contact: [{ id: 1, syncId: 'ann' }, { id: 2, syncId: 'bob' }] }), theirs = buildRefIndex({ contact: [{ id: 7, syncId: 'ann' }] });
    const sent = outgoingData(CONTACT_SPEC, { id: 2, name: 'Bob', referredById: 1, referredBy: 'Ann' }, mine);
    expect(sent.referredById).toEqual({ $ref: 'ann' });
    expect(incomingData(CONTACT_SPEC, sent, theirs).row.referredById).toBe(7);
    const early = incomingData(CONTACT_SPEC, sent, buildRefIndex({ contact: [] }));
    expect([early.row.referredById, early.pending]).toEqual([null, { referredById: { $ref: 'ann' } }]);
  });
});
