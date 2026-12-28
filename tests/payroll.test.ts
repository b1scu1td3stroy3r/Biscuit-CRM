import { beforeEach, describe, expect, it } from 'vitest';
import { db, JournalEntry } from '../packages/storage/src/db';
import { importBankLines, postUnmatched, tickOffRecorded } from '../packages/storage/src/bankMatchStore';
import { cashFlow } from '../packages/storage/src/cashFlow';
import { NO_SETTINGS, invoicedRecords, paidRecords, quarterlyUpdate, quartersOf } from '../packages/storage/src/incomeTax';
import { ledgerStatements } from '../packages/storage/src/ledger';
import { alsoPosted, EMPLOYER_NI_ACCOUNT, EMPLOYER_PENSION_ACCOUNT, listPayments, listRuns, OWED, owedTo, payeDue, payrollPaid, PayRun, pensionDue, recordPaid, recordRun, runProblem, runTotals, stillOwed, takeBack } from '../packages/storage/src/payroll';
import { settleLedger } from '../packages/storage/src/sync/ledgerSync';
import { computeVatReturn } from '../packages/storage/src/vat';

const today = '2026-12-27';
const run: PayRun = { date: '2026-11-30', gross: 5000, tax: 500, ni: 250, loan: 50, pension: 200, other: 40, net: 3960, employerNi: 600, employerPension: 150, allowance: 0, relief: 100 };
const ledger = () => db.journalEntries.toArray() as Promise<JournalEntry[]>;
const balance = (es: JournalEntry[], a: string) => Math.round(es.reduce((t, e) => t + (e.debitAccount === a ? e.amount : 0) - (e.creditAccount === a ? e.amount : 0), 0) * 100) / 100;
beforeEach(async () => { await Promise.all([db.journalEntries.clear(), db.bankLines.clear(), db.settings.clear(), db.invoices.clear(), db.table('financialTransactions').clear()]); });

describe('a payday', () => {
  it('adds up, and says so when it doesn’t', () => {
    expect(runTotals(run)).toEqual({ takeHome: 3960, hmrc: 1300, pension: 350, cost: 5650 });
    expect(runProblem(run, today)).toBeNull();
    expect(runProblem({ ...run, net: 3950 }, today)).toContain('£3,960.00');
    expect(runProblem({ ...run, gross: 0 }, today)).toBeTruthy();
    expect(runProblem({ ...run, tax: -1 }, today)).toBeTruthy();
    expect(runProblem({ ...run, tax: NaN }, today)).toBeTruthy();
    expect(runProblem({ ...run, date: '2027-02-28' }, today)).toBeTruthy();
    expect(runProblem({ ...run, date: '' }, today)).toBeTruthy();
  });
  it('puts the whole cost in profit, and what’s owed on the balance sheet', async () => {
    await recordRun(run, today);
    const es = await ledger();
    expect(ledgerStatements(es)).toMatchObject({ expenses: 5650, liabilities: 5650 });
    expect([balance(es, OWED.staff.account), balance(es, OWED.hmrc.account), balance(es, OWED.pension.account), balance(es, OWED.other.account)]).toEqual([-3960, -1300, -350, -40]);
    expect(listRuns(es)[0]).toMatchObject({ staff: 3960, hmrc: 1300, pension: 350, other: 40, cost: 5650 });
  });
  it('has what the employer pays on top in accounts of its own, with Employment Allowance off the National Insurance', async () => {
    await recordRun({ ...run, other: 0, net: 4000, allowance: 600, relief: 0 }, today);
    const es = await ledger(), rows = Object.fromEntries(['7050 Wages and Salaries', EMPLOYER_NI_ACCOUNT, EMPLOYER_PENSION_ACCOUNT].map((a) => [a, [es.filter((e) => e.debitAccount === a), es.filter((e) => e.creditAccount === a)].map((l) => l.reduce((t, e) => t + e.amount, 0))]));
    expect(Object.values(rows)).toEqual([[5000, 0], [600, 600], [150, 0]]);
    expect([balance(es, OWED.hmrc.account), balance(es, OWED.pension.account)]).toEqual([-800, -350]); expect(ledgerStatements(es).expenses).toBe(5150);
    expect(stillOwed(es).find((o) => o.to === 'hmrc')).toEqual({ to: 'hmrc', due: '2026-12-22', amount: 800 });
    await takeBack(listRuns(es)[0].source); const after = await ledger(); expect([EMPLOYER_NI_ACCOUNT, EMPLOYER_PENSION_ACCOUNT, '7050 Wages and Salaries'].map((a) => balance(after, a))).toEqual([0, 0, 0]);
  });
  it('statutory pay kept back still comes off wages', async () => {
    await recordRun(run, today); const es = await ledger(); expect([balance(es, '7050 Wages and Salaries'), balance(es, EMPLOYER_NI_ACCOUNT)]).toEqual([4900, 600]);
  });
  it('stays out of the VAT return', async () => {
    await recordRun(run, today);
    expect(computeVatReturn(await ledger())).toMatchObject({ box4: 0, box7: 0, unclassified: 0 });
  });
  it('refuses one that doesn’t add up, and records nothing', async () => {
    await expect(recordRun({ ...run, net: 1 }, today)).rejects.toThrow('add up');
    expect(await db.journalEntries.count()).toBe(0);
  });
  it('can be taken back once, and stays that way after team sync settles', async () => {
    await recordRun(run, today);
    const { source } = listRuns(await ledger())[0];
    await takeBack(source); await takeBack(source);
    expect(await settleLedger(new Set())).toBe(0);
    const es = await ledger();
    expect(listRuns(es)).toEqual([]);
    expect(stillOwed(es)).toEqual([]);
    expect(ledgerStatements(es)).toMatchObject({ expenses: 0, liabilities: 0 });
    await expect(takeBack('issue:1')).rejects.toThrow();
  });
});

describe('when it’s due', () => {
  it('PAYE follows tax months, or tax quarters', () => {
    expect([payeDue('2026-12-05', false), payeDue('2026-12-06', false), payeDue('2026-12-31', false)]).toEqual(['2026-12-22', '2027-01-22', '2027-01-22']);
    expect([payeDue('2026-04-06', true), payeDue('2026-07-05', true), payeDue('2026-07-06', true), payeDue('2026-12-31', true), payeDue('2027-01-06', true)]).toEqual(['2026-07-22', '2026-07-22', '2026-10-22', '2027-01-22', '2027-04-22']);
  });
  it('pensions are the 22nd of the next month', () => expect([pensionDue('2026-11-30'), pensionDue('2026-12-31')]).toEqual(['2026-12-22', '2027-01-22']));
  it('lists the oldest first, and payments clear the oldest', async () => {
    await recordRun(run, today); await recordRun({ ...run, date: '2026-12-24' }, today);
    expect(stillOwed(await ledger()).filter((o) => o.to === 'hmrc')).toEqual([{ to: 'hmrc', due: '2026-12-22', amount: 1300 }, { to: 'hmrc', due: '2027-01-22', amount: 1300 }]);
    expect(stillOwed(await ledger(), true).filter((o) => o.to === 'hmrc')).toEqual([{ to: 'hmrc', due: '2027-01-22', amount: 2600 }]);
    await recordPaid('hmrc', 1500, '2026-12-20');
    expect(stillOwed(await ledger()).filter((o) => o.to === 'hmrc')).toEqual([{ to: 'hmrc', due: '2027-01-22', amount: 1100 }]);
    expect(stillOwed(await ledger()).find((o) => o.to === 'other')).toEqual({ to: 'other', amount: 80 });
  });
  it('takes more relief than was owed off the next month', async () => {
    await recordRun({ ...run, relief: 1500 }, today); await recordRun({ ...run, date: '2026-12-24' }, today);
    expect(stillOwed(await ledger()).filter((o) => o.to === 'hmrc')).toEqual([{ to: 'hmrc', due: '2027-01-22', amount: 1200 }]);
  });
});

describe('paying it', () => {
  it('never records more than is owed', async () => {
    await expect(recordPaid('staff', 1, today)).rejects.toThrow('Nothing is owed');
    await recordRun(run, today);
    await expect(recordPaid('staff', 3960.01, today)).rejects.toThrow('£3,960.00');
  });
  it('is ticked off by the bank line that follows, and then can’t be taken back', async () => {
    await recordRun(run, today); await recordPaid('hmrc', 1300, '2026-12-20');
    await importBankLines([{ date: '2026-12-21', description: 'HMRC CUMBERNAULD', amount: 1300, type: 'DEBIT', fingerprint: 'a' }]);
    await tickOffRecorded((await db.bankLines.toArray())[0].id!);
    const [p] = listPayments(await ledger());
    expect(p.onBank).toBe(true);
    await expect(takeBack(p.source)).rejects.toThrow('bank statement');
  });
  it('taken back, it’s owed again and never offered to a bank line', async () => {
    await recordRun(run, today); await recordPaid('hmrc', 1300, '2026-12-20');
    await takeBack(listPayments(await ledger())[0].source);
    expect(stillOwed(await ledger()).find((o) => o.to === 'hmrc')?.amount).toBe(1300);
    await importBankLines([{ date: '2026-12-21', description: 'HMRC', amount: 1300, type: 'DEBIT', fingerprint: 'a' }]);
    await expect(tickOffRecorded((await db.bankLines.toArray())[0].id!)).rejects.toThrow();
  });
  it('two people’s bank lines clear the wages without counting them again', async () => {
    await recordRun(run, today);
    await importBankLines([{ date: '2026-11-30', description: 'JO', amount: 2000, type: 'DEBIT', fingerprint: 'a' }, { date: '2026-11-30', description: 'SAM', amount: 1960, type: 'DEBIT', fingerprint: 'b' }]);
    for (const l of await db.bankLines.toArray()) await postUnmatched(l.id!, 'standard', undefined, OWED.staff.account);
    const es = await ledger();
    expect(stillOwed(es).some((o) => o.to === 'staff')).toBe(false);
    expect(ledgerStatements(es).expenses).toBe(5650);
    expect(computeVatReturn(es)).toMatchObject({ box4: 0, box7: 0 });
    expect(payrollPaid(es, () => true)).toBe(3960);
    expect(alsoPosted(es, run.date)).toBe(0);
  });
  it('warns about wages already posted from the bank', async () => {
    await importBankLines([{ date: '2026-12-01', description: 'JO', amount: 2000, type: 'DEBIT', fingerprint: 'a' }]);
    await postUnmatched((await db.bankLines.toArray())[0].id!, 'outside_scope', undefined, '7050 Wages and Salaries');
    expect(alsoPosted(await ledger(), run.date)).toBe(2000);
    expect(alsoPosted(await ledger(), '2026-10-01')).toBe(0);
  });
  it('knows its own accounts only', () => expect([owedTo('2221 anything'), owedTo('2210 CIS Tax Owed to HMRC'), owedTo('__proto__'), owedTo(undefined)]).toEqual(['hmrc', undefined, undefined, undefined]));
});

describe('elsewhere', () => {
  it('a sole trader’s Income Tax counts it as each part is paid', async () => {
    await recordRun(run, today); await recordPaid('staff', 3960, '2026-11-30');
    const q = quartersOf(2026, 'standard')[2], staff = (es: JournalEntry[]) => quarterlyUpdate(paidRecords(es), q, NO_SETTINGS).figures.staff;
    expect(staff(await ledger())).toBe(3960);
    await recordPaid('hmrc', 1300, '2026-12-20');
    expect(staff(await ledger())).toBe(5260);
    await takeBack(listPayments(await ledger())[0].source);
    expect(staff(await ledger())).toBe(3960);
    expect(quarterlyUpdate(invoicedRecords(await ledger()), q, NO_SETTINGS).figures.staff).toBe(5650);
  });
  it('is in the cash flow on the day it’s due, and late ones now', () => {
    const f = cashFlow({ today, start: 0, invoices: [], bills: [], plan: [], pay: [{ label: 'PAYE', due: '2027-01-22', amount: 10 }, { label: 'Pension', due: '2026-12-22', amount: 5 }] });
    expect(f.weeks.flatMap((w) => w.items).map((i) => [i.label, i.date, !!i.late])).toEqual([['Pension', today, true], ['PAYE', '2027-01-22', false]]);
  });
});
