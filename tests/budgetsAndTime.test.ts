import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { budgetRows, yearStart } from '../packages/storage/src/budgets';
import { deleteTime, draftFromTime, hours, isBilled, parseTime, saveTime, showTime, toBill } from '../packages/storage/src/timeTracking';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { ACCOUNTS } from '../packages/storage/src/vat';

const entry = (entryDate: string, debitAccount: string, creditAccount: string, amount: number) => ({ entryDate, debitAccount, creditAccount, amount }) as any;

describe('budgets', () => {
  it('compares this month and the year so far, and shows what wasn’t planned', () => {
    const rows = budgetRows([
      entry('2026-03-31', '7400 Travel', ACCOUNTS.bank, 999), entry('2026-04-01', '7400 Travel', ACCOUNTS.bank, 500), entry('2026-12-02', '7400 Travel', ACCOUNTS.bank, 60),
      entry('2026-12-03', ACCOUNTS.debtors, ACCOUNTS.sales, 1000), entry('2026-12-04', ACCOUNTS.sales, ACCOUNTS.debtors, 100), entry('2026-12-05', '7510 Training', ACCOUNTS.bank, 20), entry('2027-01-01', '7400 Travel', ACCOUNTS.bank, 5),
    ], { startMonth: 4, monthly: { '7400': { account: '7400 Travel', amount: 50 }, '4000': { account: ACCOUNTS.sales, amount: 200 } } }, '2026-12-27');
    expect(rows.map((r) => [r.code, r.month.actual, r.year.actual, r.year.planned, r.behind, r.unplanned])).toEqual([
      ['4000', 900, 900, 1800, true, false], ['7400', 60, 560, 450, true, false], ['7510', 20, 20, 0, false, true],
    ]);
  });
  it('knows when the year began', () => {
    expect([yearStart('2026-12-27', 4), yearStart('2027-02-01', 4), yearStart('2026-04-01', 4), yearStart('2026-12-27', 1)]).toEqual(['2026-04-01', '2026-04-01', '2026-04-01', '2026-01-01']);
  });
});

describe('time', () => {
  const base = { employeeId: 1, employeeName: 'Jo', contactId: 5, customerName: 'Cafe', date: '2026-12-01', minutes: 90, note: 'Fitting', billable: true, rate: 40 };
  const cafe = { id: 5, name: 'Cafe', email: 'c@example.com' } as any;
  const opts = { termsDays: 30, vatCode: 'standard' as const };
  beforeEach(async () => { await db.timeEntries.clear(); await db.invoices.clear(); });

  it('reads the ways people write it', () => {
    expect(['1:30', '1.5', '90m', '1h 30m', '1h30', '45 min', '2h', '0:05', 'x', '', '1:75'].map(parseTime)).toEqual([90, 90, 90, 90, null, 45, 120, 5, null, null, null]);
    expect([showTime(65), hours(20)]).toEqual(['1:05', 0.33]);
  });
  it('says what’s missing', async () => {
    await expect(saveTime({ ...base, contactId: undefined })).rejects.toThrow(/customer/);
    await expect(saveTime({ ...base, rate: 0 })).rejects.toThrow(/rate/);
    await expect(saveTime({ ...base, date: '2999-01-01' })).rejects.toThrow(/future/);
    await saveTime({ ...base, contactId: undefined, billable: false, rate: undefined });
  });
  it('bills once, matches what was shown, and is billable again if the draft goes', async () => {
    await saveTime(base); await saveTime({ ...base, minutes: 20, note: 'Snagging' }); await saveTime({ ...base, billable: false, note: 'Travel' }); await saveTime({ ...base, contactId: 6, customerName: 'Other' });
    const shown = toBill(await db.timeEntries.toArray(), []).find((x) => x.contactId === 5)!;
    expect(shown).toMatchObject({ minutes: 110, amount: 73.2 });
    const draft = await draftFromTime(cafe, opts);
    expect([draft.lines.length, invoiceTotals(draft).net, draft.status]).toEqual([2, 73.2, 'draft']);
    await expect(draftFromTime(cafe, opts)).rejects.toThrow(/no unbilled/);
    const billed = (await db.timeEntries.toArray()).find((e) => e.invoiceId)!;
    await expect(deleteTime(billed.id)).rejects.toThrow();
    await expect(saveTime({ ...billed, minutes: 5 })).rejects.toThrow();
    expect(isBilled(billed, [{ id: draft.id, status: 'void' }])).toBe(false);
    await db.invoices.delete(draft.id);
    expect((await draftFromTime(cafe, opts)).lines).toHaveLength(2);
  });
});
