import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { withCosts, withoutCosts, costsOn } from '../packages/storage/src/costs';
import { db } from '../packages/storage/src/db';
import { MONEY_TABLES } from '../packages/storage/src/inMoney';
import { addCost, deleteProject, finishProject, invoiceWorth, itemsOf, ProjectCost, projectRows, projectSums, Records, removeCost, saveProject, setParts, whoseParts } from '../packages/storage/src/projectCosts';
import { folderOf } from '../packages/storage/src/sync/folders';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const gbp = (n: number) => `£${n}`;
const inv = (id: string, net: number, o: any = {}): any => ({ id, number: id, contactId: 1, customerName: 'Acme', issueDate: '2026-11-01', status: 'sent', currency: 'GBP', fxRate: 1, lines: [{ description: 'Work', quantity: 1, unitPrice: net, vatCode: 'standard' }], payments: [], createdAt: '2026-11-01', updatedAt: '2026-11-01', ...o });
const job = (id: string, o: any = {}): any => ({ id, number: id, title: 'Fit it', contactId: 1, customerName: 'Acme', date: '2026-11-02', status: 'done', minutes: 120, pricing: 'fixed', materials: [], ...o });
const bill = (id: string, net: number, o: any = {}): any => ({ id, type: 'outgoing', category: 'Supplier Payable', counterparty: 'Timber Ltd', invoiceNumber: 'T1', invoiceDate: '2026-11-03', netAmount: net, vatAmount: net * 0.2, grossAmount: net * 1.2, ...o });
const time = (id: string, minutes: number): any => ({ id, employeeName: 'Ann', contactId: 1, date: '2026-11-04', minutes, note: 'Drawings', billable: true, rate: 90 });
const none: Records = { invoices: [], credits: [], jobs: [], bills: [], claims: [], time: [] };
const proj = (o: Partial<ProjectCost> = {}): ProjectCost => ({ id: 'p1', name: 'Kitchen', parts: {}, other: [], createdAt: '2026-11-01', updatedAt: '2026-11-01', ...o });
const sums = (x: ProjectCost, r: Partial<Records>, all = [x]) => projectSums(x, { ...none, ...r }, all, gbp);

describe('what each thing comes to', () => {
  it('counts an invoice before VAT, in the business’s own money, less what was credited or refunded', () => {
    expect(invoiceWorth(inv('A', 100), [])).toBe(100);
    expect(invoiceWorth(inv('A', 100, { fxRate: 0.5 }), [])).toBe(50);
    expect(invoiceWorth(inv('A', 100, { payments: [{ id: 'c', date: '2026-11-05', amount: 60, method: 'Credit note' }] }), [])).toBe(50);
    expect(invoiceWorth(inv('A', 100), [{ invoiceNumber: 'A', refundDue: 24, amount: 20, grossAmount: 24 }])).toBe(80);
    expect(invoiceWorth(inv('A', 100, { status: 'void' }), [])).toBe(0);
  });
  it('costs a job from its own hourly cost, or the project’s, and says what’s blank', () => {
    const at = (j: any, rate?: number) => itemsOf({ ...none, jobs: [j] }, rate)[0];
    expect(at(job('J', { costRate: 20, materials: [{ id: 'm', description: 'Oak', quantity: 3, unitPrice: 9, unitCost: 5 }] }), 99)).toMatchObject({ amount: 55 });
    expect(at(job('J'), 15).amount).toBe(30);
    expect(at(job('J')).missing).toMatch(/hour/);
    expect(at(job('J', { costRate: 20, materials: [{ id: 'm', description: 'Oak', quantity: 3, unitPrice: 9 }] })).missing).toBe('no cost for Oak');
  });
  it('puts half a penny up', () => {
    expect(itemsOf({ ...none, time: [time('T', 90)] }, 23.45)[0].amount).toBe(35.18); // 35.175
    expect(itemsOf({ ...none, time: [time('T', 90)] }, 23.44)[0].amount).toBe(35.16);
  });
  it('leaves out pay, refunds, repaid expenses, cancelled jobs, void invoices and claims nobody’s approved', () => {
    const bills = [bill('ok', 10), bill('post', 5, { category: 'Shipping Courier' }), bill('pay', 9, { category: 'Payroll' }), bill('ref', 9, { category: 'Customer Refund' }), bill('exp', 9, { category: 'Expense Claim' }), bill('in', 9, { type: 'incoming' })];
    const claim = (id: string, status: string): any => ({ id, status, employeeName: 'Ann', lines: [{ id: 'l', date: '2026-11-01', description: 'Train', gross: 12, vat: 2 }] });
    const got = itemsOf({ ...none, bills, claims: [claim('a', 'approved'), claim('b', 'submitted')], jobs: [job('J', { status: 'cancelled' })], invoices: [inv('V', 1, { status: 'void' })] });
    expect(got.map((i) => i.id).sort()).toEqual(['a/l', 'ok', 'post']);
    expect(got.find((i) => i.id === 'a/l')!.amount).toBe(10);
  });
});

describe('the sums', () => {
  it('takes everything it’s cost off the price', () => {
    const x = proj({ price: 1000, expected: 700, rate: 20, parts: { invoice: ['A'], job: ['J'], bill: ['B'], time: ['T'] }, other: [{ id: 'o', what: 'Skip', amount: 60, on: '2026-11-01' }] });
    const s = sums(x, { invoices: [inv('A', 400), inv('Z', 999)], jobs: [job('J')], bills: [bill('B', 300), bill('Y', 999)], time: [time('T', 90)] });
    expect(s.cost).toEqual({ job: 40, bill: 300, expense: 0, time: 30, other: 60 });
    expect(s).toMatchObject({ invoiced: 400, toInvoice: 600, total: 430, left: 570, margin: 57, likely: 300, over: false, say: [], missing: [] });
  });
  it('goes by what’s been invoiced when there’s no price, and doesn’t count a draft', () => {
    const s = sums(proj({ parts: { invoice: ['A', 'D'], bill: ['B'] } }), { invoices: [inv('A', 200), inv('D', 500, { status: 'draft' })], bills: [bill('B', 250)] });
    expect(s).toMatchObject({ worth: 200, left: -50, over: true, invoiced: 200 });
    expect(s.say[0]).toBe('It’s cost £50 more than you’ve invoiced.');
    expect(sums(proj({ parts: { bill: ['B'] } }), { bills: [bill('B', 250)] })).toMatchObject({ over: false, say: [] });
  });
  it('warns before and after it goes over what was expected', () => {
    const at = (net: number, o = {}) => sums(proj({ price: 1000, expected: 100, parts: { bill: ['B'] }, ...o }), { bills: [bill('B', net)] });
    expect(at(89).say).toEqual([]);
    expect(at(90).say).toEqual(['It’s used 90% of what you expected it to cost.']);
    expect(at(120).say).toEqual(['It’s cost £20 more than you expected.']);
    expect([at(99).likely, at(120).likely]).toEqual([900, undefined]);
    expect(at(95, { finished: '2026-11-09' }).say).toEqual(['It’s finished, with £1000 of the price not invoiced.']);
    expect(sums(proj({ price: 100, parts: { invoice: ['A'] } }), { invoices: [inv('A', 130)] }).say[0]).toMatch(/£30 more than the price/);
  });
  it('brings a job’s own invoice with it, unless it’s in another project', () => {
    const r = { invoices: [inv('A', 400)], jobs: [job('J', { invoiceId: 'A', costRate: 1 })] }, x = proj({ price: 500, parts: { job: ['J'] } });
    expect(sums(x, r).invoiced).toBe(400);
    expect(sums({ ...x, parts: { job: ['J'], invoice: ['A'] } }, r).invoiced).toBe(400);
    expect(sums(x, r, [x, proj({ id: 'p2', parts: { invoice: ['A'] } })]).invoiced).toBe(0);
  });
  it('counts something two people put in two projects once, in the older one', () => {
    const a = proj({ parts: { bill: ['B'] } }), b = proj({ id: 'p2', createdAt: '2026-12-01', parts: { bill: ['B'] } }), r = { bills: [bill('B', 10)] };
    expect([sums(a, r, [b, a]).total, sums(b, r, [b, a]).total]).toEqual([10, 0]);
    expect(whoseParts([proj({ parts: { bill: 'nonsense' } as any })]).size).toBe(0);
  });
});

describe('saving', () => {
  beforeEach(async () => { await db.projectCosts.clear(); });
  it('keeps what’s in it when it’s changed, and can empty a figure', async () => {
    const x = await saveProject({ name: ' Kitchen ', price: 100, rate: 5 });
    await setParts(x.id, 'bill', ['B', 'B'], true);
    await saveProject({ name: 'Kitchen', price: undefined, rate: 5 }, x.id);
    expect(await db.projectCosts.get(x.id)).toMatchObject({ name: 'Kitchen', parts: { bill: ['B'] }, price: undefined });
    await expect(saveProject({ name: ' ' })).rejects.toThrow(/name/);
    await expect(saveProject({ name: 'x', price: NaN })).rejects.toThrow(/price/);
    await expect(saveProject({ name: 'x' }, 'gone')).rejects.toThrow(/any more/);
  });
  it('won’t put one thing in two projects', async () => {
    const a = await saveProject({ name: 'A' }), b = await saveProject({ name: 'B' });
    await setParts(a.id, 'bill', ['B1'], true);
    await expect(setParts(b.id, 'bill', ['B2', 'B1'], true)).rejects.toThrow('That’s in A.');
    expect((await db.projectCosts.get(b.id))!.parts).toEqual({});
    await setParts(a.id, 'bill', ['B1'], false);
    await setParts(b.id, 'bill', ['B1'], true);
    expect((await db.projectCosts.get(b.id))!.parts.bill).toEqual(['B1']);
  });
  it('adds and removes other costs, finishes, reopens and deletes', async () => {
    const x = await saveProject({ name: 'A' });
    await expect(addCost(x.id, { what: 'Skip', amount: 0, on: '2026-11-01' })).rejects.toThrow(/amount/);
    await addCost(x.id, { what: 'Skip', amount: 60.005, on: '2026-11-01' });
    await addCost(x.id, { what: 'Money back', amount: -10, on: '2026-11-02' });
    const got = (await db.projectCosts.get(x.id))!;
    expect(got.other.map((o) => o.amount)).toEqual([60.01, -10]);
    await removeCost(x.id, got.other[0].id);
    await finishProject(x.id, '2026-11-09');
    expect(await db.projectCosts.get(x.id)).toMatchObject({ finished: '2026-11-09', other: [{ what: 'Money back' }] });
    await finishProject(x.id, undefined);
    expect((await db.projectCosts.get(x.id))!.finished).toBeUndefined();
    expect(projectRows([{ x, s: sums(x, {}) }])[1]).toHaveLength(projectRows([])[0].length);
    await deleteProject(x.id);
    expect(await db.projectCosts.count()).toBe(0);
  });
});

describe('who sees it', () => {
  it('is shared with the books, never with everyone', () => {
    expect(folderOf('projectCost')).toBe('money');
    expect(MONEY_TABLES).toContain('projectCosts');
    expect(SYNCED_TABLES.find((t) => t.entityType === 'projectCost')).toMatchObject({ table: 'projectCosts', refs: { contactId: { entityType: 'contact' } } });
    expect(ENTITY_LABELS.projectCost).toBeTruthy();
  });
  it('has its costs taken off for people who can’t see them, and put back', () => {
    const x = proj({ price: 100, expected: 70, rate: 20, other: [{ id: 'o', what: 'Skip', amount: 60, on: '2026-11-01' }] }), bare = withoutCosts('projectCost', x);
    expect(bare).toMatchObject({ price: 100, other: [{ id: 'o', what: 'Skip' }] });
    expect(JSON.stringify(bare)).not.toMatch(/"rate"|"expected"|"amount"/);
    expect(withCosts('projectCost', bare, costsOn('projectCost', x))).toEqual(x);
  });
});
