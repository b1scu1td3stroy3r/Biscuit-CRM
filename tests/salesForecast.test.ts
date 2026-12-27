import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { bookQuote, draftFromJob, finishJob } from '../packages/storage/src/jobStore';
import { convertToInvoice, convertToOrder } from '../packages/storage/src/quoteStore';
import { ForecastRecords, range, salesForecast, withoutMoney } from '../packages/storage/src/salesForecast';

const today = '2026-12-10';
const line = (unitPrice: number) => ({ description: 'Work', quantity: 1, unitPrice, discountPct: 0, vatCode: 'S' });
let n = 0;
const quote = (p: any = {}): any => ({ id: `q${++n}`, number: `Q-${n}`, version: 1, customerName: 'Ann', lines: [line(p.net ?? 100)], status: 'sent', sentAt: '2026-12-01T09:00:00.000Z', createdAt: '2026-11-30T09:00:00.000Z', updatedAt: '', validUntil: '2027-01-15', ...p });
const invoice = (p: any = {}): any => ({ id: `i${++n}`, status: 'issued', customerName: 'Ann', issueDate: '2026-12-02', createdAt: '2026-12-02T09:00:00.000Z', lines: [line(p.net ?? 100)], payments: [], fxRate: 1, ...p });
const repeat = (p: any = {}): any => ({ id: `r${++n}`, customerName: 'Rep', lines: [line(50)], every: 1, unit: 'month', start: '2026-12-20', made: 0, status: 'active', termsDays: 30, ...p });
const run = (p: Partial<ForecastRecords>, day = today) => salesForecast({ quotes: [], invoices: [], contacts: [], orders: [], jobs: [], repeats: [], ...p }, day);
const answers = (yes: number, no: number, p: any = {}) => [
  ...Array.from({ length: yes }, () => quote({ status: 'converted', sentAt: '2026-06-01T09:00:00.000Z', decidedOn: '2026-06-11', ...p })),
  ...Array.from({ length: no }, () => quote({ status: 'declined', sentAt: '2026-06-01T09:00:00.000Z', decidedOn: '2026-06-05' })),
];
const col = (f: ReturnType<typeof run>, k: 'agreed' | 'likely' | 'most') => f.months.map((m) => m[k]);

describe('sales forecast', () => {
  it('covers this month and the next two, across the year end', () => {
    expect(run({}).months.map((m) => m.month)).toEqual(['2026-12', '2027-01', '2027-02']);
    expect(col(run({}), 'likely')).toEqual([0, 0, 0]);
  });

  it('won’t make up a win rate from too few answers', () => {
    const f = run({ quotes: [quote({ net: 1000 }), ...answers(5, 4)] });
    expect(f.rate).toBeNull();
    expect(f.answered).toBe(9);
    expect(f.months[1]).toMatchObject({ agreed: 0, likely: null, most: 1000 });
  });

  it('counts open quotes at the business’s own rate once there are enough', () => {
    const f = run({ quotes: [quote({ net: 1000 }), ...answers(6, 4)] });
    expect(f.rate).toMatchObject({ accepted: 6, answered: 10 });
    expect(f.months.reduce((a, m) => a + (m.likely || 0), 0)).toBe(600);
    expect(f.months.reduce((a, m) => a + m.most, 0)).toBe(1000);
  });

  it('treats a quote that ran out unanswered as a no, and doesn’t forecast it', () => {
    const gone = quote({ validUntil: '2026-12-05', net: 9999 });
    const f = run({ quotes: [gone, ...answers(5, 4)] });
    expect(f.rate).toMatchObject({ accepted: 5, answered: 10 });
    expect(col(f, 'most')).toEqual([0, 0, 0]);
  });

  it('ignores answers more than a year old, drafts and replaced versions', () => {
    const old = answers(10, 0, { sentAt: '2025-06-01T09:00:00.000Z' });
    const f = run({ quotes: [...old, quote({ status: 'draft', sentAt: undefined }), quote({ status: 'superseded' })] });
    expect(f.answered).toBe(0);
    expect(col(f, 'most')).toEqual([0, 0, 0]);
  });

  it('dates open quotes by how long a yes usually takes, or when they run out', () => {
    expect(run({ quotes: [quote()] }).months[1].most).toBe(100);
    const f = run({ quotes: [quote(), ...answers(10, 0)] });
    expect(f.days).toBe(10);
    expect(f.months[0].most).toBe(100); // sent 1 Dec + 10 days
  });

  it('doesn’t learn timing from imported quotes', () => {
    const at = '2026-06-01T09:00:00.000Z';
    expect(run({ quotes: answers(12, 0, { sentAt: at, createdAt: at, decidedOn: '2026-06-01' }) }).days).toBeNull();
  });

  it('counts jobs, orders and drafts until they’re billed, and not what’s cancelled or paid up front', () => {
    const job: any = { id: 'j1', number: 'JOB-1', customerName: 'Ann', date: '2027-01-08', status: 'booked', pricing: 'time', rate: 40, minutes: 0, plannedMinutes: 120, materials: [] };
    const order: any = { id: 'o1', orderNumber: 'O-1', customer: 'Ann', status: 'Reserved', paymentRoute: 'Invoice Terms', lineValues: [{ name: 'x', quantity: 2, unitPrice: 150 }] };
    expect(col(run({ jobs: [job], orders: [order], quotes: [quote({ status: 'accepted', net: 400 })] }), 'agreed')).toEqual([700, 80, 0]);
    expect(col(run({ jobs: [{ ...job, status: 'done', minutes: 60, date: '2026-11-20' }] }), 'agreed')).toEqual([40, 0, 0]);
    expect(col(run({ jobs: [{ ...job, status: 'cancelled' }], orders: [{ ...order, status: 'Cancelled' }, { ...order, paymentRoute: 'Card' }] }), 'agreed')).toEqual([0, 0, 0]);
    const inv = invoice();
    expect(col(run({ jobs: [{ ...job, invoiceId: inv.id }], orders: [{ ...order, invoiceId: inv.id }], invoices: [inv] }), 'agreed')).toEqual([0, 0, 0]);
    // A voided invoice frees them again.
    expect(col(run({ jobs: [{ ...job, invoiceId: inv.id }], orders: [{ ...order, invoiceId: inv.id }], invoices: [{ ...inv, status: 'void' }] }), 'agreed')).toEqual([300, 80, 0]);
    expect(run({ invoices: [invoice({ status: 'draft', net: 70, issueDate: undefined })] }).months[0]).toMatchObject({ agreed: 70, invoiced: 0 });
  });

  // Through the app's own functions, so a change to how they link records shows up here.
  describe('one sale, followed from yes to invoice', () => {
    beforeEach(async () => { vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); for (const t of db.tables) await t.clear(); await db.contacts.add({ id: 7, name: 'Ann', email: 'ann@example.com' } as any); });
    afterEach(() => vi.unstubAllGlobals());
    const now = new Date().toISOString().slice(0, 10);
    const all = async () => salesForecast({ quotes: await db.quotes.toArray(), invoices: await db.invoices.toArray(), contacts: await db.contacts.toArray(), orders: await db.table('dispatchOrders').toArray(), jobs: await db.jobs.toArray(), repeats: [] }, now).months[0];
    const won = async () => { const q = quote({ contactId: 7, status: 'accepted', net: 250, depositPct: 0, orderType: 'on_account', lines: [{ ...line(250), vatCode: 'standard' }] }); await db.quotes.add(q); return q.id as string; };
    const issue = async () => { const i = (await db.invoices.toArray())[0]; await db.invoices.put({ ...i, status: 'issued', issueDate: now }); };

    it('as a job', async () => {
      const id = await won();
      expect(await all()).toMatchObject({ agreed: 250, invoiced: 0 });
      const j = await bookQuote(id, { contactId: 7, customerName: 'Ann', title: 'Fit', address: '1 Example Road', date: now, startTime: '09:00', plannedMinutes: 60 } as any);
      expect(await all()).toMatchObject({ agreed: 250, invoiced: 0 });
      await finishJob(j.id, { minutes: 60, materials: [], finishedOn: now, by: 'Jo' });
      expect(await all()).toMatchObject({ agreed: 250, invoiced: 0 });
      await draftFromJob(j.id, { id: 7, name: 'Ann', email: 'ann@example.com' } as any, { termsDays: 30, vatCode: 'standard' });
      expect(await all()).toMatchObject({ agreed: 250, invoiced: 0 });
      await issue();
      expect(await all()).toMatchObject({ agreed: 0, invoiced: 250 });
    });
    it('as an order', async () => {
      await db.inventory.add({ sku: 'OAK', name: 'Work', category: 'x', binLocation: '', onHand: 5, reserved: 0, availableToSell: 5, status: 'Healthy', updatedAt: '' });
      const id = await won();
      await db.quotes.update(id, { lines: [{ ...line(250), sku: 'OAK', vatCode: 'standard' }] } as any);
      await convertToOrder(id, 'Jo');
      expect(await all()).toMatchObject({ agreed: 250, invoiced: 0 });
    });
    it('straight to an invoice', async () => {
      await convertToInvoice(await won());
      expect(await all()).toMatchObject({ agreed: 250, invoiced: 0 });
      await issue();
      expect(await all()).toMatchObject({ agreed: 0, invoiced: 250 });
    });
  });

  it('adds repeat invoices on their dates, and stops where they stop', () => {
    expect(col(run({ repeats: [repeat()] }), 'agreed')).toEqual([50, 50, 50]);
    expect(col(run({ repeats: [repeat({ end: '2027-01-31' })] }), 'agreed')).toEqual([50, 50, 0]);
    expect(col(run({ repeats: [repeat({ made: 1 })] }), 'agreed')).toEqual([0, 50, 50]);
    expect(col(run({ repeats: [repeat({ status: 'paused' })] }), 'agreed')).toEqual([0, 0, 0]);
  });

  it('counts someone who’s said yes at 95%, without a quote of theirs as well', () => {
    const lead: any = { id: 1, name: 'Bob', status: 'Lead', dealValue: 1000, saidYesAt: '2026-12-08T09:00:00.000Z' };
    expect(run({ contacts: [lead] }).months[0]).toMatchObject({ agreed: 0, likely: 950, most: 1000 });
    expect(run({ contacts: [lead], quotes: [quote({ contactId: 1, net: 1000, validUntil: '2026-12-30' })] }).months[0].most).toBe(1000);
    expect(run({ contacts: [lead], quotes: [quote({ contactId: 1, status: 'declined', updatedAt: '2026-12-09T09:00:00.000Z' })] }).months[0].most).toBe(0); // then changed their mind
    expect(run({ contacts: [lead], invoices: [invoice({ contactId: 1, status: 'draft', net: 1000 })] }).months[0].most).toBe(1000);
    const plain = run({ contacts: [{ ...lead, saidYesAt: undefined }] });
    expect(plain.uncounted).toEqual({ count: 1, value: 1000 });
    expect(col(plain, 'most')).toEqual([0, 0, 0]);
  });

  it('gives a usual month only after three whole ones, leaving out drafts and voided invoices', () => {
    const inv = [invoice({ issueDate: '2026-09-05', net: 300 }), invoice({ issueDate: '2026-11-05', net: 600 }), invoice({ issueDate: '2026-11-06', net: 999, status: 'void' }), invoice({ net: 40 })];
    const f = run({ invoices: inv });
    expect(f.usual).toBe(300);
    expect(f.months[0].invoiced).toBe(40);
    expect(run({ invoices: inv.slice(1) }).usual).toBeNull();
  });

  it('keeps the books from people who only see quotes', () => {
    const r: any = { quotes: [quote({ status: 'accepted', net: 5 })], contacts: [], repeats: [repeat()], orders: [], jobs: [], invoices: ['2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((issueDate) => invoice({ issueDate })).concat(invoice({ status: 'draft' })) };
    expect(salesForecast(r, today).usual).toBe(100);
    const f = withoutMoney(r, today);
    expect(f.usual).toBeNull();
    expect(f.months.map((m) => [m.invoiced, m.agreed])).toEqual([[0, 5], [0, 0], [0, 0]]);
  });

  it('says how unsure a rate is', () => {
    const r = range(7, 10);
    expect(r.low).toBeCloseTo(0.397, 2);
    expect(r.high).toBeCloseTo(0.892, 2);
  });
});
