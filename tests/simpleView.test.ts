import { describe, expect, it } from 'vitest';
import { issue, newDraft, recordPayment, postingsForIssue, postingsForPayment } from '../packages/storage/src/invoicing';
import { customerRows, groupTasks, moneySummary, screenFor, startsSimple, taxYearStart } from '../packages/storage/src/simpleView';
import { ACCOUNTS } from '../packages/storage/src/vat';

const contact = (id: number, name: string, p: object = {}) => ({ id, name, company: '', email: `${name}@example.com`, stage: 'Sales', accountNumber: `ACC-${id}`, ...p }) as any;
const invoice = (id: number, net: number, issued: string, terms = 30) => issue(newDraft({ customerName: `C${id}`, customerEmail: 'c@example.com', contactId: id, termsDays: terms, lines: [{ description: 'Work', quantity: 1, unitPrice: net, vatCode: 'standard' }] }), [], issued);

describe('who starts on the simple view', () => {
  it('someone running a business alone, unless they chose otherwise', () => {
    const me = { role: 'MD', personal: true, staff: 1, choice: null };
    expect(startsSimple(me)).toBe(true);
    expect(startsSimple({ ...me, staff: 2 })).toBe(false); // they've taken someone on
    expect(startsSimple({ ...me, personal: false })).toBe(false); // a work account
    expect(startsSimple({ ...me, choice: 'full' })).toBe(false);
    expect(startsSimple({ ...me, staff: 9, personal: false, choice: 'simple' })).toBe(true);
    expect(startsSimple({ ...me, role: 'Sales', choice: 'simple' })).toBe(false);
  });
  it('a link to a screen the other view has still goes somewhere', () => {
    expect(['kanban', 'table', 'finance', 'quotes'].map((v) => screenFor(v, true))).toEqual(['customers', 'customers', 'finance', 'quotes']);
    expect(['customers', 'invoices', 'money', 'tasks'].map((v) => screenFor(v, false))).toEqual(['kanban', 'finance', 'finance', 'tasks']);
  });
});

describe('customers', () => {
  const people = [contact(1, 'Zed'), contact(2, 'Amy', { company: 'Amy Ltd' }), contact(3, 'Lee', { stage: 'Lead' }), contact(4, 'Gone', { isDeleted: true })];
  const bills = [invoice(1, 100, '2026-11-01'), invoice(2, 50, '2026-12-20')];
  const names = (...a: [string?, any?]) => customerRows(people, bills, '2026-12-26', ...a).map((r) => r.name);
  it('shows what each owes, with the overdue first', () => {
    const rows = customerRows(people, bills, '2026-12-26');
    expect(rows.map((r) => [r.name, r.owed, r.overdue])).toEqual([['Zed', 120, true], ['Amy Ltd', 60, false], ['Lee', 0, false]]);
  });
  it('searches and filters', () => {
    expect(names('amy')).toEqual(['Amy Ltd']);
    expect(names('acc-3')).toEqual(['Lee']);
    expect(names('', 'leads')).toEqual(['Lee']);
    expect(names('', 'customers')).toEqual(['Zed', 'Amy Ltd']);
    expect(names('', 'owing')).toEqual(['Zed', 'Amy Ltd']);
  });
  it('somebody who’s been invoiced has bought something, whatever their stage says', () => {
    const lead = (i: any) => customerRows([contact(3, 'Lee', { stage: 'Lead' })], [i], '2026-12-26')[0].lead;
    const sent = invoice(3, 69, '2026-12-20');
    expect(lead(sent)).toBe(false);
    expect(lead({ ...sent, status: 'paid' })).toBe(false);
    expect(lead({ ...sent, status: 'draft' })).toBe(true);
    expect(lead({ ...sent, status: 'void' })).toBe(true);
    expect(lead(invoice(1, 69, '2026-12-20'))).toBe(true); // somebody else's
  });
});

describe('money', () => {
  it('adds up what is owed, what moved this month and the profit since 6 April', () => {
    const paid = recordPayment(invoice(1, 100, '2026-12-01'), { date: '2026-12-10', amount: 120, amountGBP: 120, method: 'Bank transfer' });
    const late = invoice(2, 50, '2026-10-01');
    const e = (entryDate: string, debitAccount: string, creditAccount: string, amount: number, p: object = {}) => ({ entryDate, debitAccount, creditAccount, amount, reference: 'x', ...p });
    const ledger = [
      ...postingsForIssue(paid), ...postingsForPayment(paid, paid.payments[0], 'invoice'), ...postingsForIssue(late),
      e('2026-12-05', ACCOUNTS.purchases, ACCOUNTS.bank, 30),
      e('2026-12-01', ACCOUNTS.bank, '3000 Opening balances', 5000, { source: 'opening', posting: 'o1' }),
      e('2026-12-01', ACCOUNTS.bank, '3999 Opening Balance Adjustments', 800, { reference: 'OPENING' }), // imported before entries had a source
      // Recorded by mistake and cancelled: it never happened.
      e('2026-12-06', ACCOUNTS.bank, ACCOUNTS.sales, 999, { source: 'manual', posting: 'p1' }), e('2026-12-06', ACCOUNTS.sales, ACCOUNTS.bank, 999, { source: 'undo', posting: 'u1', undoes: 'p1' }),
      e('2026-04-05', ACCOUNTS.bank, ACCOUNTS.sales, 700), // last tax year
      e('2027-01-02', ACCOUNTS.bank, ACCOUNTS.sales, 400), // dated ahead
    ] as any[];
    expect(moneySummary([paid, late], ledger, '2026-12-26')).toMatchObject({ owed: 60, overdue: 60, monthIn: 120, monthOut: 30, profit: 120, taxYearFrom: '2026-04-06' });
    expect(moneySummary([paid, late], ledger, '2026-12-26').late).toEqual([expect.objectContaining({ customer: 'C2', amount: 60, days: 56 })]);
  });
  it('knows when the tax year starts', () => {
    expect([taxYearStart('2027-04-05'), taxYearStart('2027-04-06'), taxYearStart('2027-01-01')]).toEqual(['2026-04-06', '2027-04-06', '2026-04-06']);
  });
});

it('sorts tasks into late, today, later and done', () => {
  const t = (title: string, dueDate: string, status = 'Backlog') => ({ id: title, title, dueDate, status }) as any;
  const g = groupTasks([t('b', '2026-12-28'), t('a', '2026-12-26'), t('c', '2026-12-01'), t('d', ''), t('e', '2026-12-02', 'Done')], '2026-12-26');
  expect([g.late, g.today, g.later, g.done].map((x) => x.map((y) => y.title))).toEqual([['c'], ['a'], ['b', 'd'], ['e']]);
});
