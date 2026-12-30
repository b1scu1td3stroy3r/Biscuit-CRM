import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { agreeMonth, Books, CommissionRow, countsTo, linesFor, looseRefunds, markGiven, mayAgree, monthEnd, monthRows, nextMonth, nobodys, Plan, planProblem, savePlan, saveSplit, sharesOf, Statement, sums, undoMonth } from '../packages/storage/src/commission';
import { db } from '../packages/storage/src/db';
import { EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const T = '2026-12-30', boss: any = { id: 1, name: 'Mo', tier: 'MD', department: 'MD', status: 'Active' }, dir: any = { id: 4, name: 'Di', tier: 'Director', department: 'Sales', status: 'Active' };
const ann: any = { id: 2, name: 'Ann', tier: 'Staff', department: 'Sales', status: 'Active' }, bob: any = { ...ann, id: 3, name: 'Bob' };
const plan = (o: Partial<Plan> = {}): Plan => ({ id: `plan-${o.employeeId ?? 2}`, kind: 'plan', employeeId: 2, rate: 10, when: 'paid', repeats: false, since: '2026-10-01', updatedAt: 'x', ...o });
const pay = (date: string, amount: number, method = 'Bank Transfer') => ({ id: date + amount + method, date, amount, amountGBP: amount, method });
let n = 0;
/** 20% VAT, so 120 paid is 100 of sales. */
const inv = (net: number, payments: any[] = [], o: any = {}): any => ({ id: `i${++n}`, number: `INV-${n}`, contactId: 10, customerName: 'Café', issueDate: '2026-11-02', fxRate: 1, currency: 'GBP', status: 'sent', updatedAt: 'x', lines: [{ description: 'x', quantity: 1, unitPrice: net, vatCode: 'standard' }], payments, ...o });
const books = (invoices: any[], rows: CommissionRow[] = [plan()], o: Partial<Books> = {}): Books => ({ invoices, credits: [], contacts: [{ id: 10, name: 'Café', accountManager: 'Ann' }] as any, quotes: [], staff: [boss, ann, bob], rows, ...o });
const said = (month: string, lines: any[], o: any = {}): Statement => ({ id: `statement-2-${month}`, kind: 'statement', employeeId: 2, employeeName: 'Ann', month, lines, carriedOut: 0, ...o });
const values = (p: Plan, m: string, b: Books) => linesFor(p, m, b).map((l) => [l.number, l.value]);

describe('what counts', () => {
  it('is what’s been paid, before VAT, by the end of the month', () => {
    const i = inv(100, [pay('2026-11-10', 60), pay('2026-12-05', 60)]);
    expect([countsTo(i, plan(), [], '2026-11-30'), countsTo(i, plan(), [], '2026-12-31')]).toEqual([5000, 10000]);
    expect(countsTo(i, plan({ since: '2026-12-01' }), [], '2026-12-31')).toBe(5000);
    expect(countsTo({ ...i, fxRate: 0.5 }, plan(), [], '2026-12-31')).toBe(5000);
  });
  it('leaves out drafts, voids, imports, credits and repeats', () => {
    const paid = [pay('2026-11-10', 120)];
    for (const o of [{ status: 'draft' }, { status: 'void', voidedAt: '2026-11-20' }, { importedFrom: 'Xero' }, { id: 'rec-1' }]) expect(countsTo(inv(100, paid, o), plan(), [], '2026-12-31')).toBe(0);
    expect(countsTo(inv(100, paid, { id: 'rec-1' }), plan({ repeats: true }), [], '2026-12-31')).toBe(10000);
    expect(countsTo(inv(100, [pay('2026-11-10', 120, 'Credit note')]), plan(), [], '2026-12-31')).toBe(0);
    expect(countsTo(inv(100, [pay('2026-11-10', 60, 'Credit note')]), plan({ when: 'invoiced' }), [], '2026-12-31')).toBe(5000);
  });
  it('takes a refund off its own invoice, and points out one that names none', () => {
    const i = inv(100, [pay('2026-11-10', 120)]), credit = (o = {}) => ({ creditNoteNumber: 'C1', customerName: 'Café', invoiceNumber: i.number, refundDue: 60, amount: 50, grossAmount: 60, date: '2026-12-02', issuedAt: '2026-12-02', ...o });
    expect([countsTo(i, plan(), [credit()], '2026-11-30'), countsTo(i, plan(), [credit()], '2026-12-31')]).toEqual([10000, 5000]);
    const b = books([i], [plan()], { credits: [credit({ invoiceNumber: undefined })] }); expect(looseRefunds('2026-12', b)).toHaveLength(1); expect(looseRefunds('2026-11', b)).toEqual([]);
  });
});

describe('who it’s for', () => {
  it('is a split, or whoever it was counted for, or whoever looks after them', () => {
    const i = inv(100), quote: any = { convertedTo: { kind: 'invoice', ref: i.id }, createdById: 3 };
    expect(sharesOf(i, books([i]))).toMatchObject({ how: 'manager', shares: [{ employeeId: 2, pct: 100 }] });
    const moved = books([i], [plan(), said('2026-11', [{ invoiceId: i.id, pct: 100, value: 50 }])], { contacts: [{ id: 10, accountManager: 'Bob' }] as any }); expect(sharesOf(i, moved)).toMatchObject({ how: 'counted', shares: [{ employeeId: 2 }] });
    expect(sharesOf(i, { ...moved, rows: [...moved.rows, { id: 'split-x', kind: 'split', invoiceId: i.id, shares: [{ employeeId: 3, pct: 100 }], by: 'Mo', updatedAt: 'x' }] }).shares).toEqual([{ employeeId: 3, pct: 100 }]);
    expect(sharesOf(i, books([i], [], { contacts: [{ id: 10 }] as any, quotes: [quote] })).how).toBe('quote');
    expect(sharesOf(i, books([i], [], { contacts: [{ id: 10, accountManager: 'Zed' }] as any, quotes: [quote] })).note).toMatch('staff list');
    const twins = books([i], [], { staff: [boss, ann, { ...bob, name: 'ann ' }] }); expect(sharesOf(i, twins)).toMatchObject({ how: 'nobody', note: expect.stringContaining('more than one') });
    expect(sharesOf(i, { ...twins, contacts: [{ id: 10, accountManager: 'Ann', ownerId: 3 }] as any }).shares[0].employeeId).toBe(3);
  });
  it('lists sales nobody’s credited with', () => { const i = inv(100, [pay('2026-11-10', 120)]); const b = books([i], [plan()], { contacts: [] }); expect(nobodys('2026-11', b)).toMatchObject([{ value: 100 }]); expect(nobodys('2026-12', b)).toEqual([]); });
});

describe('a month', () => {
  it('counts only what hasn’t been counted, so late payments and refunds put themselves right', () => {
    const i = inv(100, [pay('2026-11-10', 60), pay('2026-11-28', 60)]), rows = [plan(), said('2026-11', [{ invoiceId: i.id, pct: 100, value: 50 }])]; // the second was typed in late
    expect(values(plan(), '2026-12', books([i], rows))).toEqual([[i.number, 50]]);
    expect(values(plan(), '2026-12', books([{ ...i, status: 'void', voidedAt: '2026-12-03' }], rows))).toEqual([[i.number, -50]]);
  });
  it('looks only at months before it, and an old sale’s refund never takes money back', () => {
    const i = inv(100, [pay('2026-11-10', 120)]), rows = [plan(), said('2026-11', [{ invoiceId: i.id, pct: 100, value: 100 }])];
    expect(values(plan(), '2026-11', books([i], rows))).toEqual([[i.number, 100]]);
    const old = inv(100, [pay('2026-05-10', 120)]), credits: any = [{ creditNoteNumber: 'C', customerName: 'x', invoiceNumber: old.number, refundDue: 120, amount: 100, grossAmount: 120, date: '2026-11-20', issuedAt: '2026-11-20' }];
    expect(values(plan(), '2026-11', books([old], [plan()], { credits }))).toEqual([]);
  });
  it('moves money between people when a split changes, and adds up to the same', () => {
    const i = inv(100, [pay('2026-11-10', 120)]), split: CommissionRow = { id: 's', kind: 'split', invoiceId: i.id, shares: [{ employeeId: 2, pct: 60 }, { employeeId: 3, pct: 40 }], by: 'Mo', updatedAt: 'x' };
    const b = books([i], [plan(), plan({ employeeId: 3 }), said('2026-11', [{ invoiceId: i.id, pct: 100, value: 100 }]), split]);
    expect([values(plan(), '2026-12', b), values(plan({ employeeId: 3 }), '2026-12', b)]).toEqual([[[i.number, -40]], [[i.number, 40]]]);
  });
  it('uses the better rate only for what’s over, and carries a loss forward', () => {
    const l = (value: number) => [{ invoiceId: 'a', number: '1', customer: 'c', pct: 100, value }], p = { rate: 5, over: 1000, overRate: 10, bonusAt: 1500, bonus: 50 };
    expect(sums(p, l(1500), 0)).toMatchObject({ commission: 100, bonus: 50, pay: 150, carriedOut: 0 }); expect(sums(p, l(1499.99), 0)).toMatchObject({ bonus: 0, commission: 100 });
    expect(sums(p, l(-200), 0)).toMatchObject({ commission: -10, pay: 0, carriedOut: -10 }); expect(sums(p, l(100), -10, 2)).toMatchObject({ due: -3, pay: 0, carriedOut: -3 }); expect(sums(p, l(33.33), 0).commission).toBe(1.67);
  });
  it('knows its dates', () => expect([monthEnd('2028-02'), nextMonth('2026-12'), nextMonth('2026-01', -1)]).toEqual(['2028-02-29', '2027-01', '2025-12']));
  it('asks for an earlier month first', () => { const b = books([inv(100, [pay('2026-10-10', 120)])]); expect(monthRows('2026-11', b)[0].first).toBe('2026-10'); expect(monthRows('2026-10', b)[0].first).toBeUndefined(); });
});

describe('agreeing it', () => {
  const i = () => inv(100, [pay('2026-11-10', 120)]);
  beforeEach(async () => {
    await Promise.all(['commission', 'employees', 'invoices', 'contacts', 'quotes', 'creditNotes'].map((t) => db.table(t).clear()));
    await db.employees.bulkAdd([boss, ann, bob]); await db.contacts.add({ id: 10, name: 'Café', accountManager: 'Ann' } as any); await db.invoices.add(i());
    const { id: _i, kind: _k, updatedAt: _u, ...x } = plan({ since: '2026-11-01' }); await savePlan(boss, x);
  });
  it('fixes the month, and nothing later changes it', async () => {
    await expect(agreeMonth(boss, 2, '2026-12', T, 0)).rejects.toThrow('isn’t over'); await expect(agreeMonth(boss, 2, '2026-11', T, 9)).rejects.toThrow('just changed');
    const s = await agreeMonth(boss, 2, '2026-11', T, 10, 2.5, 'Missed last time'); expect(s).toMatchObject({ pay: 12.5, adjust: 2.5, agreedBy: 'Mo', employeeName: 'Ann' });
    await expect(agreeMonth(boss, 2, '2026-11', T, 10)).rejects.toThrow('already been agreed');
    const { id: _i, kind: _k, updatedAt: _u, ...x } = plan({ rate: 50, since: '2026-11-01' }); await savePlan(boss, x); expect(await db.commission.get(s.id)).toMatchObject({ pay: 12.5, plan: { rate: 10 } });
  });
  it('can be undone until payroll has it', async () => {
    const s = await agreeMonth(boss, 2, '2026-11', T, 10); await undoMonth(boss, s.id); const again = await agreeMonth(boss, 2, '2026-11', T, 10); await markGiven(boss, again.id, T); await expect(undoMonth(boss, again.id)).rejects.toThrow('Payroll already');
  });
  it('is only for directors, and never their own if there’s another', async () => {
    await expect(agreeMonth(ann, 2, '2026-11', T, 10)).rejects.toThrow('for directors'); await expect(agreeMonth({ ...ann, tier: 'MD', department: 'MD' }, 2, '2026-11', T, 10)).rejects.toThrow('for directors'); // it goes by the staff list
    expect([mayAgree(boss, 1, [boss, ann]), mayAgree(boss, 1, [boss, dir]), mayAgree(boss, 1, [boss, { ...dir, status: 'Dormant' }]), mayAgree(dir, 1, [boss, dir])]).toEqual([true, false, true, true]);
    await expect(agreeMonth(boss, 2, '2026-11', T, 10, 5)).rejects.toThrow('Say why');
    const { id: _i, kind: _k, updatedAt: _u, ...x } = plan({ employeeId: 1, since: '2026-11-01' }); await savePlan(boss, x); await db.contacts.update(10, { accountManager: 'Mo' });
    await db.employees.add(dir); await expect(agreeMonth(boss, 1, '2026-11', T, 10)).rejects.toThrow('Another director'); await expect(savePlan(boss, x)).rejects.toThrow('Another director');
    expect(await agreeMonth(dir, 1, '2026-11', T, 10)).toMatchObject({ agreedBy: 'Di', pay: 10 });
  });
  it('checks a split and a plan', async () => {
    await expect(saveSplit(boss, 'x', [{ employeeId: 2, pct: 60 }])).rejects.toThrow('60%'); await expect(saveSplit(boss, 'x', [{ employeeId: 2, pct: 50 }, { employeeId: 2, pct: 50 }])).rejects.toThrow('twice'); await expect(saveSplit(ann, 'x', [])).rejects.toThrow('directors');
    await saveSplit(boss, 'x', [{ employeeId: 2, pct: 33.33 }, { employeeId: 3, pct: 66.67 }]); await saveSplit(boss, 'x', []); expect(await db.commission.get('split-x')).toBeUndefined();
    const bad = (o: any) => planProblem({ ...plan(), ...o }); expect([bad({ rate: 101 }), bad({ over: 5 }), bad({ bonus: 5 }), bad({ since: '' }), bad({ rate: 0 })].every(Boolean)).toBe(true); expect(bad({})).toBeNull();
  });
});

it('is never shared by team sync, but is backed up', () => {
  expect(SYNCED_TABLES.some((s) => s.table === 'commission' || /commission/i.test(s.entityType))).toBe(false); expect(EXCLUDED_TABLES.has('commission')).toBe(false); expect(db.tables.map((t) => t.name)).toContain('commission');
});
