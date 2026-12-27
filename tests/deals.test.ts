import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { loadStructure, saveStructure } from '../packages/storage/src/approvals';
import { normaliseStructure, validateStructure } from '../packages/storage/src/businessStructure';
import { db } from '../packages/storage/src/db';
import { boardOf, canSee, cleanDeal, comingUp, daysSince, Deal, dealProblem, renewalWorth } from '../packages/storage/src/deals';
import { addDeal, deleteDeal, editDeal, listDeals, loseDeal, moveDeal, reopenDeal, winDeal } from '../packages/storage/src/dealStore';
import { cleanPipelines, MAX_PIPELINES, MAX_STAGES, Pipeline, pipelinesProblem, TEMPLATES } from '../packages/storage/src/pipelines';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const NEW: Pipeline = { id: 'p1', name: 'New business', stages: [{ id: 'a', name: 'First', chance: 10 }, { id: 'b', name: 'Offer', chance: 50 }] }, REN: Pipeline = { id: 'p2', name: 'Renewals', stages: [{ id: 'c', name: 'Coming up', chance: 60 }] };
const T = '2026-12-27', at = '2026-12-20T10:00:00.000Z';
const D = (o: Partial<Deal> = {}): Deal => ({ id: 'd', pipelineId: 'p1', stageId: 'a', contactId: 1, title: 'Refit', value: 100, owner: 'Jo', state: 'open', stageAt: at, history: [], createdAt: at, createdBy: 'Jo', updatedAt: at, ...o });
const input = (o = {}) => ({ pipelineId: 'p1', stageId: 'a', contactId: 1, title: ' Refit ', value: 1000, owner: 'Jo', ...o });

describe('the pipelines a business sets up', () => {
  it('keeps what’s right and drops the rest', () => {
    expect(cleanPipelines([NEW, REN])).toEqual([NEW, REN]); expect([cleanPipelines('x'), cleanPipelines([null, 5, {}, { id: '' }])]).toEqual([[], []]);
    expect(cleanPipelines([NEW, { ...REN, id: 'p1' }]).length).toBe(1); expect(cleanPipelines([{ ...NEW, evil: 1, stages: [{ id: 'z', name: 5, chance: 900 }, { id: 'z' }] }])).toEqual([{ id: 'p1', name: 'New business', stages: [{ id: 'z', name: '', chance: 0 }] }]);
    const many = cleanPipelines(Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: 'x', stages: Array.from({ length: 20 }, (_, j) => ({ id: `${i}-${j}`, name: 'x', chance: 1 })) }))); expect([many.length, many[0].stages.length]).toEqual([MAX_PIPELINES, MAX_STAGES]);
  });
  it('says what’s wrong', () => {
    expect(pipelinesProblem([NEW, REN])).toBeNull(); for (const [p, s] of [[{ ...NEW, name: ' ' }, 'a name'], [{ ...NEW, name: 'customers' }, 'already used'], [{ ...NEW, name: ' RENEWALS' }, 'same name'], [{ ...NEW, stages: [] }, 'at least one'], [{ ...NEW, stages: [{ id: 'x', name: '', chance: 1 }] }, 'name every'], [{ ...NEW, stages: [{ id: 'x', name: 'A', chance: 1 }, { id: 'y', name: 'a ', chance: 1 }] }, 'twice']] as [Pipeline, string][]) expect(pipelinesProblem([p, REN]), s).toContain(s);
    for (const t of TEMPLATES) expect(pipelinesProblem([{ id: 'x', name: t.name, stages: t.stages.map(([name, chance], i) => ({ id: `${i}`, name, chance })) }])).toBeNull();
  });
  it('are saved and shared with the rest of the set-up', () => { expect(normaliseStructure({ pipelines: [NEW] }).pipelines).toEqual([NEW]); expect('pipelines' in normaliseStructure({})).toBe(false); expect(validateStructure(normaliseStructure({ pipelines: [{ ...NEW, name: '' }] })).join()).toContain('Pipelines'); expect(SYNCED_TABLES.find((s) => s.table === 'deals')).toMatchObject({ key: 'text', refs: { contactId: { entityType: 'contact' } } }); });
});

describe('a board', () => {
  it('adds up what’s open, what’s likely and what’s late', () => {
    const v = boardOf(NEW, [D({ id: '1', value: 0.1 }), D({ id: '2', value: 0.2, expected: '2026-12-26' }), D({ id: '3', stageId: 'b', value: 500, expected: T }), D({ id: '4', pipelineId: 'p2', stageId: 'c', value: 9999 })], T);
    expect([v.count, v.total, v.likely, v.late]).toEqual([3, 500.3, 250.03, 1]); expect(v.columns.map((c) => [c.stage!.id, c.total, c.deals.map((d) => d.id)])).toEqual([['a', 0.3, ['2', '1']], ['b', 500, ['3']]]);
  });
  it('never loses a deal whose stage was removed', () => { const v = boardOf(NEW, [D({ stageId: 'gone', value: 70 }), D({ id: 'x' })], T); expect(v.columns[0]).toMatchObject({ stage: null, total: 70 }); expect([v.count, v.total, v.likely]).toEqual([2, 170, 10]); });
  it('counts a year of won and lost', () => { const v = boardOf(NEW, [D({ state: 'won', closedOn: T }), D({ state: 'won', closedOn: '2025-12-27' }), D({ state: 'lost', closedOn: '2026-01-05' }), D({ state: 'won' })], T); expect([v.won, v.wonValue, v.lost, v.count, v.total]).toEqual([1, 100, 1, 0, 0]); });
  it('shows a deal to whoever can see the customer, or looks after it', () => { const s = new Set([1]); expect([canSee(D(), s, 'Al', false), canSee(D({ contactId: 2 }), s, 'Al', false), canSee(D({ contactId: 2 }), s, ' jo', false), canSee(D({ contactId: 2 }), s, 'Al', true), canSee(D({ contactId: undefined, owner: '' }), s, '', false)]).toEqual([true, false, true, true, false]); });
  it('counts days', () => expect([daysSince(at, T), daysSince('x', T), daysSince('2027-01-01', T)]).toEqual([7, 0, 0]));
  it('takes nothing in a shared record on trust', () => {
    expect([cleanDeal(null), cleanDeal({ id: 'x' }), cleanDeal({ id: 'x', pipelineId: 'p', stageId: 5 })]).toEqual([null, null, null]); const full = D({ expected: T, next: 'Ring', state: 'lost', closedOn: T, lostWhy: 'price', lostTo: 'Rival', contract: { id: 'k', endsOn: T }, history: [{ at, by: 'Jo', what: 'x' }] }); expect(cleanDeal(full)).toEqual(full);
    expect(cleanDeal({ ...D(), value: 'x', state: 'x', history: [null, { what: 5 }], expected: 'soon', lostWhy: 'constructor', contract: { id: 5 }, title: { a: 1 }, contactId: '1' })).toMatchObject({ value: 0, state: 'open', history: [], expected: undefined, lostWhy: undefined, contract: undefined, title: '', contactId: undefined });
    expect([cleanDeal({ ...D(), value: -5 })!.value, cleanDeal({ ...D(), value: Infinity })!.value]).toEqual([0, 0]);
  });
  it('says what’s wrong with a deal', () => { const P = (o: object) => dealProblem(input(o) as any, [NEW]); expect(P({})).toBeNull(); expect([P({ contactId: undefined }), P({ title: ' ' }), P({ value: NaN }), P({ value: -1 }), P({ value: 1e12 }), P({ stageId: 'c' }), P({ pipelineId: 'p9' }), P({ expected: '2026-02-30' })].every((x) => !!x)).toBe(true); });
});

describe('contracts coming to an end', () => {
  const K = (o = {}) => ({ id: 'k', side: 'customer', contactId: 1, status: 'signed', title: 'Care', end: '2027-01-31', ...o }) as any, ids = (cs: any[], ds: Deal[] = []) => comingUp(cs, ds, T).map((x) => `${x.contract.id} ${x.endsOn}`);
  it('lists the next 90 days, once for each term', () => {
    expect(ids([K()])).toEqual(['k 2027-01-31']); for (const o of [{ side: 'supplier' }, { status: 'draft' }, { status: 'locked' }, { contactId: undefined }, { end: undefined }, { end: '2027-03-28' }, { end: '2026-12-26' }, { ending: { lastDay: '2027-01-31' } }]) expect(ids([K(o)]), JSON.stringify(o)).toEqual([]);
    expect(ids([K({ end: '2027-03-27' })])).toEqual(['k 2027-03-27']); expect(ids([K()], [D({ contract: { id: 'k', endsOn: '2027-01-31' }, state: 'lost' })])).toEqual([]);
    // Next year's term is a new renewal.
    expect(ids([K({ end: '2026-01-31', renewMonths: 12, noticeDays: 30 })], [D({ contract: { id: 'k', endsOn: '2026-01-31' } })])).toEqual(['k 2027-01-31']);
  });
});

it('counts a renewal as everything the next term would bring in', () => { const W = (value: any, per: any, renewMonths?: number) => renewalWorth({ value, per, renewMonths }); expect([W(120, 'month'), W(120, 'month', 24), W(1200, 'year', 12), W(1200, 'year', 6), W(500, 'once', 12), W(99.99, 'month', 3), W(undefined, undefined)]).toEqual([1440, 2880, 1200, 600, 500, 299.97, 0]); });

describe('saving deals', () => {
  beforeEach(async () => { for (const t of [db.deals, db.contacts, db.settings]) await t.clear(); await db.contacts.bulkAdd([{ id: 1, name: 'Pat' }, { id: 2, name: 'Gone', isDeleted: true }] as any); await saveStructure({ ...(await loadStructure()), pipelines: [NEW, REN] }); });
  it('one customer in two pipelines at once, each moving on its own', async () => {
    const a = await addDeal(input(), 'Jo'), b = await addDeal(input({ pipelineId: 'p2', stageId: 'c', title: 'Yearly service' }), 'Jo'); await moveDeal(a.id, 'b', 'Al', a.updatedAt);
    const all = await listDeals(); expect(all.map((d) => [d.title, d.pipelineId, d.stageId]).sort()).toEqual([['Refit', 'p1', 'b'], ['Yearly service', 'p2', 'c']]); expect(all.find((d) => d.id === a.id)!.history.map((h) => `${h.what} (${h.by})`)).toEqual(['Added to New business, First (Jo)', 'Moved to Offer (Al)']);
    expect((await db.contacts.get(1))).toEqual({ id: 1, name: 'Pat' }); expect(b.history.length).toBe(1); // the customer's own place on the main board doesn't change
  });
  it('won’t write over a change someone hasn’t seen, even in the same moment', async () => {
    const a = await addDeal(input(), 'Jo'), both = await Promise.allSettled([moveDeal(a.id, 'b', 'Jo', a.updatedAt), winDeal(a.id, 'Al', a.updatedAt), editDeal(a.id, input({ value: 5 }), 'Cy', a.updatedAt)]);
    expect(both.filter((x) => x.status === 'fulfilled').length).toBe(1); expect(String((both.find((x) => x.status === 'rejected') as any).reason)).toContain('just changed this deal'); expect((await listDeals())[0].history.length).toBe(2);
  });
  it('is won, lost with a reason, and opened again', async () => {
    let d = await addDeal(input({ value: 10.005 }), 'Jo'); expect(d.value).toBe(10.01); d = await winDeal(d.id, 'Jo', d.updatedAt); expect(d).toMatchObject({ state: 'won', closedOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
    await expect(loseDeal(d.id, 'price', '', 'Jo', d.updatedAt)).rejects.toThrow('already'); await expect(moveDeal(d.id, 'b', 'Jo', d.updatedAt)).rejects.toThrow('settled'); d = await reopenDeal(d.id, 'Jo', d.updatedAt); expect([d.state, d.closedOn]).toEqual(['open', undefined]);
    await expect(loseDeal(d.id, '', '', 'Jo', d.updatedAt)).rejects.toThrow('why'); d = await loseDeal(d.id, 'timing', 'Rival', 'Jo', d.updatedAt); expect([d.lostWhy, d.lostTo]).toEqual(['timing', undefined]); d = await reopenDeal(d.id, 'Jo', d.updatedAt); d = await loseDeal(d.id, 'competitor', '  Rival  Ltd ', 'Jo', d.updatedAt); expect(d.lostTo).toBe('Rival Ltd'); await deleteDeal(d.id); expect(await listDeals()).toEqual([]);
  });
  it('writes down what changed, and nothing when nothing did', async () => {
    const d = await addDeal(input(), 'Jo'), same = await editDeal(d.id, input(), 'Jo', d.updatedAt); expect(same.updatedAt).toBe(d.updatedAt); const e = await editDeal(d.id, input({ pipelineId: 'p2', stageId: 'c', value: 2000, owner: '', next: 'Ring' }), 'Al', d.updatedAt);
    expect(e.history.slice(1).map((h) => h.what)).toEqual(['Moved to Renewals, Coming up', 'Value changed from £1,000.00 to £2,000.00', 'Nobody’s looking after it now', 'Details changed']); expect(e.stageAt).toBe(e.updatedAt); expect((await editDeal(d.id, input({ pipelineId: 'p2', stageId: 'c', value: 1, owner: '', next: 'Ring' }), 'Al', e.updatedAt)).stageAt).toBe(e.stageAt);
  });
  it('refuses a customer who’s gone, a stage that’s gone, and the same renewal twice', async () => {
    await expect(addDeal(input({ contactId: 2 }), 'Jo')).rejects.toThrow('customer'); await expect(addDeal(input({ contactId: 9 }), 'Jo')).rejects.toThrow('customer'); await expect(addDeal(input({ stageId: 'c' }), 'Jo')).rejects.toThrow('stage'); const r = input({ contract: { id: 'k', endsOn: T } }); await addDeal(r, 'Jo'); await expect(addDeal(r, 'Al')).rejects.toThrow('already added'); expect((await listDeals()).length).toBe(1);
    // A stage removed while a deal was in it: it can still be moved on.
    const d = (await listDeals())[0]; await saveStructure({ ...(await loadStructure()), pipelines: [{ ...NEW, stages: [NEW.stages[1]] }] }); expect((await moveDeal(d.id, 'b', 'Jo', d.updatedAt)).stageId).toBe('b');
  });
});
