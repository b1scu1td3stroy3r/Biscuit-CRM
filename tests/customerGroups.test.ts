import { describe, expect, it } from 'vitest';
import { CustomerGroup, groupFinder, groupProblems, GroupRecords, newGroup, Rule, ruleProblem, RULES, sayGroup, STARTERS } from '../packages/storage/src/customerGroups';
import { segmentContacts } from '../packages/storage/src/marketing';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const c = (id: number, p: any = {}): any => ({ id, name: `c${id}`, email: `c${id}@example.com`, stage: 'Sales', ...p });
let n = 0;
const inv = (contactId: number, issueDate: string, p: any = {}): any => ({ id: `i${++n}`, contactId, status: 'paid', issueDate, createdAt: `${issueDate}T09:00:00Z`, fxRate: 1, lines: [{ description: p.item || 'Oak Table', quantity: 1, unitPrice: 100, vatCode: 'outside_scope' }], payments: p.paid === undefined ? [{ date: issueDate, amount: 100, amountGBP: 100, method: 'Bank' }] : p.paid, ...p });
const run = (people: any[], rules: Rule[], r: Partial<GroupRecords> = {}, match: 'all' | 'any' = 'all') => groupFinder(people, { calls: [], quotes: [], invoices: [], invites: [], responses: [], ...r }, NOW)({ match, rules }).map((x) => x.id);

describe('who’s in a group', () => {
  // 1 bought lately, 2 lapsed, 3 never, 4 only has a draft and a voided one.
  const people = [c(1), c(2), c(3), c(4)], invoices = [inv(1, '2026-12-01'), inv(1, '2025-06-01'), inv(2, '2026-03-01'), inv(4, '2026-12-01', { status: 'draft' }), inv(4, '2026-12-01', { status: 'void' })];
  const go = (...rules: Rule[]) => run(people, rules, { invoices });

  it('goes by real purchases', () => {
    expect(go({ kind: 'bought', is: true, days: 180 })).toEqual([1]);
    expect(go({ kind: 'bought', is: true, days: null })).toEqual([1, 2]);
    expect(go({ kind: 'bought', is: false, days: null })).toEqual([3, 4]);
    expect(go({ kind: 'bought', is: false, days: 180 })).toEqual([2, 3, 4]);
    expect(go(...STARTERS[0].rules)).toEqual([2]); // bought before, but not for six months
    expect(go(...STARTERS[2].rules)).toEqual([2]); // bought once
    expect(go({ kind: 'times', at: 'least', count: 2, days: null })).toEqual([1]);
    expect(go({ kind: 'times', at: 'most', count: 0, days: null })).toEqual([3, 4]);
  });

  it('includes the first day of a period and not the one before', () => {
    const days = (d: string) => run([c(1)], [{ kind: 'bought', is: true, days: 30 }], { invoices: [inv(1, d)] });
    expect([days('2026-11-29'), days('2026-11-28')]).toEqual([[1], []]);
  });

  it('a sale taken back in full isn’t a purchase, and a credit note isn’t money', () => {
    const credit = (amount: number) => [{ date: '2026-12-02', amount, amountGBP: amount, method: 'Credit note' }];
    const r = { invoices: [inv(1, '2026-12-01', { paid: credit(100) }), inv(2, '2026-12-01', { paid: [...credit(40), { date: '2026-12-03', amount: 60, amountGBP: 60, method: 'Bank' }] })] };
    expect(run([c(1), c(2)], [{ kind: 'bought', is: true, days: null }], r)).toEqual([2]);
    expect(run([c(1), c(2)], [{ kind: 'paid', at: 'least', amount: 60, days: null }], r)).toEqual([2]);
    expect(run([c(1), c(2)], [{ kind: 'paid', at: 'least', amount: 60.01, days: null }], r)).toEqual([]);
  });

  it('counts money by the day it came in', () => {
    const r = { invoices: [inv(1, '2025-01-01', { paid: [{ date: '2025-01-05', amount: 90, amountGBP: 90, method: 'Bank' }, { date: '2026-12-20', amount: 10, amountGBP: 10, method: 'Bank' }] })] };
    expect(run([c(1)], [{ kind: 'paid', at: 'least', amount: 50, days: 365 }], r)).toEqual([]);
    expect(run([c(1)], [{ kind: 'paid', at: 'most', amount: 10, days: 365 }], r)).toEqual([1]);
  });

  it('knows what they bought, owe and have to answer', () => {
    const owing = inv(1, '2026-11-01', { status: 'sent', dueDate: '2026-12-01', paid: [] }), later = inv(2, '2026-12-20', { status: 'sent', dueDate: '2027-01-20', paid: [], item: 'Chair' });
    const r = { invoices: [owing, later], quotes: [{ contactId: 3, status: 'sent', validUntil: '2027-01-01', sentAt: '2026-12-20' }, { contactId: 1, status: 'sent', validUntil: '2026-12-01', sentAt: '2026-11-01' }] as any };
    const people = [c(1), c(2), c(3)];
    expect(run(people, [{ kind: 'item', is: true, text: ' oak  TABLE ' }], r)).toEqual([1]);
    expect(run(people, [{ kind: 'item', is: false, text: 'oak table' }], r)).toEqual([2, 3]);
    expect(run(people, [{ kind: 'owes', what: 'anything' }], r)).toEqual([1, 2]);
    expect(run(people, [{ kind: 'owes', what: 'overdue' }], r)).toEqual([1]);
    expect(run(people, [{ kind: 'owes', what: 'nothing' }], r)).toEqual([3]);
    expect(run(people, [{ kind: 'quote', is: true }], r)).toEqual([3]); // the other ran out
  });

  it('knows where they are, came from and what they said', () => {
    const people = [c(1, { stage: 'Lead', leadSource: 'Website', shippingAddress: '1 Example Road\nWarrington', createdAt: '2026-12-20T09:00:00Z' }), c(2, { billingAddress: 'Leeds' }), c(3, { isDeleted: true, stage: 'Lead' })];
    const reply = (id: string, contactId: number, score: number, receivedAt: string) => ({ invites: { id, contactId }, responses: { id, score, receivedAt } });
    const all = [reply('a', 1, 1, '2026-10-01'), reply('b', 1, 5, '2026-12-01'), reply('d', 2, 2, '2026-12-01')], r = { invites: all.map((x) => x.invites) as any, responses: all.map((x) => x.responses) as any };
    expect(run(people, [{ kind: 'stage', is: true, stage: 'Lead' }])).toEqual([1]);
    expect(run(people, [{ kind: 'source', is: false, source: 'Website' }])).toEqual([2]);
    expect(run(people, [{ kind: 'place', is: true, text: 'warrington' }])).toEqual([1]);
    expect(run(people, [{ kind: 'added', is: true, days: 30 }])).toEqual([1]);
    expect(run(people, [{ kind: 'added', is: false, days: 30 }])).toEqual([2]); // no date: here before dates were kept
    expect(run(people, [{ kind: 'survey', said: 'happy' }], r)).toEqual([1]); // the latest is what counts
    expect(run(people, [{ kind: 'survey', said: 'unhappy' }], r)).toEqual([2]);
    expect((['hot', 'warm', 'cold'] as const).map((band) => run(people, [{ kind: 'score', band }]))).toEqual([[], [1], []]); // only open leads have one
  });

  it('matches every rule, or any', () => {
    const two: Rule[] = [{ kind: 'bought', is: true, days: 180 }, { kind: 'bought', is: false, days: null }];
    expect(run(people, two, { invoices })).toEqual([]);
    expect(run(people, two, { invoices }, 'any')).toEqual([1, 3, 4]);
  });

  it('goes by the shared customer ID when there is one, and counts an invoice once', () => {
    const shared = [inv(9, '2026-12-01', { contactSyncId: 's1' }), inv(2, '2026-12-01', { contactSyncId: 'other' })];
    expect(run([c(1, { syncId: 's1' }), c(2, { syncId: 's2' })], [{ kind: 'bought', is: true, days: null }], { invoices: shared })).toEqual([1]);
    expect(run([c(9, { syncId: 's1' })], [{ kind: 'times', at: 'most', count: 1, days: null }, { kind: 'bought', is: true, days: null }], { invoices: shared })).toEqual([9]);
  });
});

describe('a group that isn’t right means nobody, never everybody', () => {
  const people = [c(1), c(2)];
  it('empty, unfinished, unknown or missing', () => {
    expect(run(people, [])).toEqual([]);
    const bad: any[] = [{ kind: 'item', is: false, text: ' ' }, { kind: 'stage', is: false, stage: '' }, { kind: 'source', is: false, source: '' }, { kind: 'place', is: false, text: '' }, { kind: 'paid', at: 'most', amount: NaN, days: null }, { kind: 'times', at: 'most', count: NaN, days: null }, { kind: 'bought', is: false, days: NaN }, { kind: 'added', is: false, days: null }, { kind: 'from-the-future' }];
    for (const r of bad) {
      expect(ruleProblem(r), JSON.stringify(r)).toBeTruthy();
      expect(run(people, [r]), JSON.stringify(r)).toEqual([]);
      expect(run(people, [{ kind: 'owes', what: 'nothing' }, r], {}, 'any'), JSON.stringify(r)).toEqual([]);
    }
    expect(groupFinder(people, { calls: [], quotes: [], invoices: [], invites: [], responses: [] }, NOW)(undefined)).toEqual([]);
  });

  it('never gets round someone’s wishes', () => {
    const all = [c(1, { marketingConsent: 'opted_in' }), c(2, { marketingConsent: 'opted_out' }), c(3, { marketingConsent: 'opted_in' }), c(4)];
    const inGroup = groupFinder(all, { calls: [], quotes: [], invoices: [], invites: [], responses: [] }, NOW)({ match: 'all', rules: [{ kind: 'owes', what: 'nothing' }] });
    expect(inGroup).toHaveLength(4);
    expect(segmentContacts(inGroup, { stages: [], leadSources: [], includeBusinessUnknown: false }, [{ id: 'c3@example.com', reason: 'unsubscribed', at: '' }]).included.map((x) => x.id)).toEqual([1]);
  });
});

describe('saving one', () => {
  it('says what’s missing, and reads back in plain words', () => {
    expect(groupProblems(newGroup())).toHaveLength(2);
    for (const s of STARTERS) expect(groupProblems(newGroup(s))).toEqual([]);
    expect(sayGroup(STARTERS[0])).toBe('People who have bought before, and haven’t bought in the last 180 days');
    for (const r of RULES) expect(sayGroup({ match: 'all', rules: [r.start] })).not.toMatch(/undefined|NaN|doesn’t know/);
  });
  it('a starter can be changed without changing the starter', () => {
    const g: CustomerGroup = newGroup(STARTERS[1]); (g.rules[0] as any).amount = 5;
    expect((STARTERS[1].rules[0] as any).amount).toBe(1000);
  });
  it('is shared with the team', () => { expect(SYNCED_TABLES.some((s) => s.table === 'customerGroups')).toBe(true); });
});
