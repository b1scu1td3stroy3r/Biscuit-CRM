import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { dueDates, makeDueInvoices, monthlyValue, nextDate, occurrence, RecurringInvoice, saveRecurring, setRecurringStatus } from '../packages/storage/src/recurring';

const TODAY = '2027-01-15';
const line = { description: 'Care plan', quantity: 1, unitPrice: 50, vatCode: 'standard' as const };
const base = { contactId: 5, customerName: 'Cafe', lines: [line], every: 1, unit: 'month' as const, start: '2026-12-01', termsDays: 14 };
const rec = (p: Partial<RecurringInvoice> = {}) => ({ id: 'r', made: 0, status: 'active', createdAt: '', updatedAt: '', ...base, ...p }) as RecurringInvoice;
const only = async () => (await db.recurringInvoices.toArray())[0];

beforeEach(async () => {
  for (const t of db.tables) await t.clear();
  await db.contacts.add({ id: 5, name: 'Cafe', email: 'c@example.com' } as any);
});

describe('dates', () => {
  it('keep the day of the month, or the last one', () => {
    const r = { start: '2027-01-31', every: 1, unit: 'month' as const };
    expect([0, 1, 2, 3, 13].map((n) => occurrence(r, n))).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2028-02-29']);
    expect(occurrence({ start: '2028-02-29', every: 1, unit: 'year' }, 1)).toBe('2029-02-28');
    expect(occurrence({ start: '2026-12-28', every: 2, unit: 'week' }, 1)).toBe('2027-01-11');
  });
  it('are due up to today, and stop at the end', () => {
    expect(dueDates(rec(), TODAY)).toEqual(['2026-12-01', '2027-01-01']);
    expect(dueDates(rec({ end: '2026-12-31' }), TODAY)).toEqual(['2026-12-01']);
    expect(dueDates(rec({ status: 'paused' }), TODAY)).toEqual([]);
    expect(nextDate(rec({ made: 1, end: '2026-12-31' }))).toBeNull();
  });
  it('give an average month', () => {
    expect(monthlyValue([rec(), rec({ unit: 'year', lines: [{ ...line, unitPrice: 120 }] }), rec({ unit: 'week', every: 2, lines: [{ ...line, unitPrice: 12 }] }), rec({ status: 'paused' }), rec({ start: '2028-01-01' })], TODAY)).toBe(86);
  });
});

describe('making invoices', () => {
  it('makes one draft for each period, once, with the period on it', async () => {
    await saveRecurring(base, TODAY);
    const { made, problems } = await makeDueInvoices(TODAY);
    expect(problems).toEqual([]);
    expect(made.map((i) => [i.lines[0].description, i.status, i.termsDays, invoiceTotals(i).gross])).toEqual([['Care plan, 1 December 2026 to 31 December 2026', 'draft', 14, 60], ['Care plan, 1 January 2027 to 31 January 2027', 'draft', 14, 60]]);
    expect((await makeDueInvoices(TODAY)).made).toEqual([]);
    await db.invoices.clear(); // a deleted draft stays deleted
    expect((await makeDueInvoices(TODAY)).made).toEqual([]);
  });
  it('makes the same thing on another computer, and leaves one already issued alone', async () => {
    await saveRecurring(base, TODAY);
    const before = await only();
    const first = await makeDueInvoices(TODAY);
    await db.invoices.update(first.made[0].id, { status: 'paid', number: 'INV-1' });
    await db.recurringInvoices.put(before); // the other computer hasn't heard yet
    await makeDueInvoices(TODAY);
    expect((await db.invoices.get(first.made[0].id))!.status).toBe('paid');
    await db.invoices.clear(); await db.recurringInvoices.put(before);
    expect((await makeDueInvoices(TODAY)).made).toEqual(first.made);
  });
  it('says if the customer has gone, and doesn’t skip their turn', async () => {
    await saveRecurring(base, TODAY);
    await db.contacts.update(5, { isDeleted: true });
    expect((await makeDueInvoices(TODAY)).problems[0]).toMatch(/Cafe/);
    expect((await only()).made).toBe(0);
  });
});

describe('changing one', () => {
  it('checks it, and only lets the price and end change once it has billed', async () => {
    await expect(saveRecurring({ ...base, contactId: undefined }, TODAY)).rejects.toThrow(/customer/);
    await expect(saveRecurring({ ...base, lines: [{ ...line, unitPrice: 0 }] }, TODAY)).rejects.toThrow(/price/);
    await expect(saveRecurring({ ...base, start: '2020-01-01' }, TODAY)).rejects.toThrow(/year ago/);
    await expect(saveRecurring({ ...base, termsDays: NaN }, TODAY)).rejects.toThrow(/pay/);
    await saveRecurring(base, TODAY);
    await makeDueInvoices(TODAY);
    const { id } = await only();
    await expect(saveRecurring({ ...base, start: '2026-12-02' }, TODAY, id)).rejects.toThrow(/already billed/);
    await saveRecurring({ ...base, lines: [{ ...line, unitPrice: 70 }] }, '2028-12-15', id); // years on, still fine
    expect((await makeDueInvoices('2027-02-01')).made.map((i) => i.lines[0].unitPrice)).toEqual([70]);
  });
  it('doesn’t bill for a pause, and stays ended', async () => {
    await saveRecurring(base, TODAY);
    const { id } = await only();
    await setRecurringStatus(id, 'paused', TODAY);
    await setRecurringStatus(id, 'active', TODAY);
    expect(nextDate(await only())).toBe('2027-02-01');
    await setRecurringStatus(id, 'ended', TODAY);
    await expect(setRecurringStatus(id, 'active', TODAY)).rejects.toThrow(/ended/);
  });
});
