import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { claimProblems, claimTotal, ExpenseLine, mileageAmount, mileageRates, possibleRepeats, priceClaim, receiptKind } from '../packages/storage/src/expenses';
import { addReceipt, approveClaim, deleteClaim, newClaim, newLine, paymentIdFor, saveClaim, submitClaim, withdrawClaim } from '../packages/storage/src/expenseStore';
import { decideApproval, pendingFor } from '../packages/storage/src/approvals';
import { autoMatch, importBankLines, settleSupplierBill } from '../packages/storage/src/bankMatchStore';
import { parseBankCsv } from '../packages/storage/src/bankMatch';
import { ledgerStatements } from '../packages/storage/src/ledger';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ACCOUNTS, computeVatReturn } from '../packages/storage/src/vat';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const staff = { id: 1, name: 'Jo Bell', department: 'Sales', tier: 'Staff', primaryManagerId: 2 } as any;
const boss = { id: 2, name: 'Sam Reed', department: 'Sales', tier: 'Manager', primaryManagerId: 3 } as any;
const md = { id: 3, name: 'Ada Cole', department: 'MD', tier: 'Director' } as any;
const receipt = (p: Partial<ExpenseLine> = {}): ExpenseLine => ({ ...newLine('receipt'), id: Math.random().toString(36), date: '2026-12-01', description: 'Train to Leeds', gross: 60, vat: 0, ...p });
const drive = (miles: number, p: Partial<ExpenseLine> = {}): ExpenseLine => ({ ...newLine('mileage'), id: Math.random().toString(36), date: '2026-12-01', description: 'Office to site', miles, ...p });

beforeEach(async () => {
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  for (const t of db.tables) await t.clear();
  await db.employees.bulkAdd([staff, boss, md].map((p) => ({ ...p, status: 'Active' })));
  const s = await loadInvoiceSettings();
  await saveInvoiceSettings({ ...s, company: { ...s.company, vatNumber: 'GB123456789' } });
});
const claimWith = async (lines: ExpenseLine[], who = staff) => saveClaim({ ...newClaim(who, 'December'), lines });
const total = async (account: string) => Math.round((await db.journalEntries.toArray()).reduce((t, e) => t + (e.debitAccount === account ? e.amount : 0) - (e.creditAccount === account ? e.amount : 0), 0) * 100) / 100;

describe('mileage', () => {
  it('uses the approved rate for the tax year the journey was in', () => {
    expect(mileageRates('car', '2026-04-05')).toEqual({ first: 45, after: 25 });
    expect(mileageRates('car', '2026-04-06')).toEqual({ first: 55, after: 25 });
    expect(mileageRates('car', '2027-04-05')).toEqual({ first: 55, after: 25 });
    expect(mileageRates('car', '2027-04-06')).toEqual({ first: 55, after: 35 });
    expect(mileageAmount('motorcycle', '2026-12-01', 100)).toBe(24);
    expect(mileageAmount('bicycle', '2026-12-01', 12.5)).toBe(2.5);
  });
  it('changes rate part-way through a journey at 10,000 miles, and starts again each tax year', () => {
    expect(mileageAmount('car', '2026-12-01', 100, 9950)).toBe(40); // 50 at 55p, 50 at 25p
    const earlier = { ...newClaim(staff), id: 'x', status: 'approved' as const, lines: [drive(9950)] };
    const c = priceClaim({ ...newClaim(staff), lines: [drive(100), drive(100, { date: '2027-04-06' }), drive(10, { vehicle: 'bicycle' })] }, [earlier]);
    expect(c.lines.map((l) => l.gross)).toEqual([40, 55, 2]);
  });
  it('comes to the same whichever claim is approved first', async () => {
    const amounts = async (order: number[]) => {
      await db.expenseClaims.clear();
      const cs = [await claimWith([drive(1900), drive(1900), drive(1900), drive(1900)]), await claimWith([drive(1900), drive(1900)])];
      for (const c of cs) await submitClaim(c.id, staff);
      let sum = 0;
      for (const i of order) sum += claimTotal(await approveClaim(cs[i].id, 'Sam'));
      return Math.round(sum * 100) / 100;
    };
    expect(await amounts([0, 1])).toBe(5850); // 10,000 at 55p and 1,400 at 25p
    expect(await amounts([1, 0])).toBe(5850);
  });
});

describe('checks before a claim is sent', () => {
  it('says what is missing or wrong', () => {
    const c = (l: ExpenseLine[]) => claimProblems({ ...newClaim(staff), lines: l }, '2026-12-27');
    expect(c([])).toHaveLength(1);
    expect(c([receipt({ gross: 0 })])[0]).toMatch(/amount/);
    expect(c([receipt({ date: '2026-12-28' })])[0]).toMatch(/future/);
    expect(c([receipt({ gross: 60, vat: 12 })])[0]).toMatch(/more than 20%/);
    expect(c([receipt({ gross: 60, vat: 10 })])).toEqual([]);
    expect(c([drive(0)])[0]).toMatch(/miles/);
  });
  it('spots the same receipt or journey claimed before', async () => {
    const first = await claimWith([receipt()]);
    await submitClaim(first.id, staff);
    const again = { ...newClaim(staff), lines: [receipt({ description: 'Leeds train' }), receipt({ gross: 61 })] };
    expect(possibleRepeats(again, await db.expenseClaims.toArray())).toHaveLength(1);
    expect(possibleRepeats({ ...again, employeeId: 2, employeeName: 'Sam Reed' }, await db.expenseClaims.toArray())).toHaveLength(0);
  });
  it('only takes pictures and PDFs, so nothing in a receipt can run', async () => {
    expect(receiptKind(JPG)).toBe('image');
    expect(receiptKind('data:application/pdf;base64,JVBERi0=')).toBe('pdf');
    for (const bad of ['data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/x.jpg', 'javascript:alert(1)', `${JPG}"onload="x`, null, 7]) expect(receiptKind(bad)).toBeNull();
    await expect(addReceipt('c', 'x', 'data:text/html;base64,PHNjcmlwdD4=')).rejects.toThrow();
  });
});

describe('approval', () => {
  it('goes to the manager, not the person claiming, and a manager’s own goes higher', async () => {
    const mine = await claimWith([receipt()]);
    expect((await submitClaim(mine.id, staff)).request!.approverIds).toEqual([2, 3]); // the manager, or whoever is above them
    const [r] = await pendingFor(boss);
    expect(r.kind).toBe('expense');
    await expect(decideApproval(r.id, staff, true)).rejects.toThrow();
    const theirs = await claimWith([receipt()], boss);
    expect((await submitClaim(theirs.id, boss)).request!.approverIds).toEqual([3]);
    // Nobody above the MD.
    const top = await claimWith([receipt()], md);
    const done = await submitClaim(top.id, md);
    expect([done.request, done.claim.status]).toEqual([null, 'approved']);
  });
  it('once approved waits with the bills, once, however many times it is approved', async () => {
    const c = await claimWith([receipt({ gross: 60, vat: 10 }), drive(100)]);
    await submitClaim(c.id, staff);
    await decideApproval((await pendingFor(boss))[0].id, boss, true);
    await expect(approveClaim(c.id, 'Ada')).rejects.toThrow();
    const bills = await db.table('financialTransactions').toArray();
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ id: paymentIdFor(c.id), status: 'Pending', grossAmount: 115, vatAmount: 10, counterparty: 'Jo Bell' });
    expect(await db.journalEntries.count()).toBe(0); // nothing in the ledger until it's repaid
  });
  it('sent back: can be changed and sent again. Sent or approved: can’t be changed or deleted', async () => {
    const c = await claimWith([receipt()]);
    await submitClaim(c.id, staff);
    await expect(saveClaim({ ...c, title: 'x' })).rejects.toThrow();
    await expect(deleteClaim(c.id)).rejects.toThrow();
    await decideApproval((await pendingFor(boss))[0].id, boss, false, 'Which client?');
    expect(await db.expenseClaims.get(c.id)).toMatchObject({ status: 'declined', decisionNote: 'Which client?' });
    await saveClaim({ ...c, title: 'Smith job' });
    await submitClaim(c.id, staff);
    await withdrawClaim(c.id);
    expect(await pendingFor(boss)).toHaveLength(0);
    await submitClaim(c.id, staff);
    await approveClaim(c.id, 'Sam');
    await expect(withdrawClaim(c.id)).rejects.toThrow();
  });
  it('a decision on a claim that hasn’t arrived here leaves the request waiting', async () => {
    const c = await claimWith([receipt()]);
    await submitClaim(c.id, staff);
    await db.expenseClaims.clear();
    const [r] = await pendingFor(boss);
    await expect(decideApproval(r.id, boss, true)).rejects.toThrow(/next sync/);
    expect(await pendingFor(boss)).toHaveLength(1);
  });
});

describe('repaying', () => {
  const approved = async (lines: ExpenseLine[]) => { const c = await claimWith(lines); await submitClaim(c.id, staff); return approveClaim(c.id, 'Sam'); };
  const mixed = () => [receipt({ gross: 60, vat: 10, type: 'office' }), receipt({ gross: 48, vat: 8, type: 'entertaining' }), receipt({ gross: 21, vat: 1, type: 'other' }), drive(100)];

  it.each(['invoice', 'cash'] as const)('on %s basis: costs by kind, VAT back only where it’s allowed, and nothing left owing', async (basis) => {
    const c = await approved(mixed());
    await settleSupplierBill(paymentIdFor(c.id), '2026-12-20', basis);
    await expect(settleSupplierBill(paymentIdFor(c.id), '2026-12-20', basis)).rejects.toThrow(/already repaid/);
    const entries = await db.journalEntries.toArray();
    expect([await total(ACCOUNTS.bank), await total(ACCOUNTS.creditors), await total(ACCOUNTS.inputVat)]).toEqual([-184, 0, 11]);
    expect([await total('7504 Office Supplies'), await total('7403 Customer Entertaining'), await total('7690 Other Expenses'), await total('7401 Mileage')]).toEqual([50, 48, 20, 55]);
    expect(entries.find((e) => e.debitAccount === '7690 Other Expenses')!.vatCode).toBe('reduced');
    const s = ledgerStatements(entries);
    expect([s.expenses, s.netAssets === s.shareholdersFunds]).toEqual([173, true]);
    const v = computeVatReturn(entries);
    expect([v.box4, v.box7, v.unclassified]).toEqual([11, 118, 0]); // mileage isn't a purchase from a supplier
  });
  it('not VAT registered: the whole cost counts and no VAT is reclaimed', async () => {
    const s = await loadInvoiceSettings();
    await saveInvoiceSettings({ ...s, company: { ...s.company, vatNumber: '' } });
    const c = await approved(mixed());
    await settleSupplierBill(paymentIdFor(c.id), '2026-12-20', 'invoice');
    expect(await total(ACCOUNTS.inputVat)).toBe(0);
    expect(ledgerStatements(await db.journalEntries.toArray()).expenses).toBe(184);
    expect(computeVatReturn(await db.journalEntries.toArray()).box7).toBe(0);
  });
  it('matches its line on the bank statement by itself, with the VAT right', async () => {
    const c = await approved(mixed());
    await importBankLines(parseBankCsv(`Date,Description,Paid out,Paid in\n20/12/2026,JO BELL ${c.number},184.00,\n`));
    expect((await autoMatch('invoice')).matched).toBe(1);
    expect((await db.table('financialTransactions').get(paymentIdFor(c.id))).status).toBe('Settled');
    expect([await total(ACCOUNTS.bank), await total(ACCOUNTS.inputVat)]).toEqual([-184, 11]);
  });
});

describe('what team sync shares', () => {
  const spec = (t: string) => SYNCED_TABLES.find((s) => s.table === t)!;
  it('a claim and its receipts only once they’re sent, and still when it’s sent back', async () => {
    const draft = newClaim(staff);
    const r = await addReceipt(draft.id, 'train.jpg', JPG);
    const c = await saveClaim({ ...draft, lines: [receipt({ receiptId: r.id })] });
    const hidden = async () => [spec('expenseClaims').isPrivate!((await db.expenseClaims.get(c.id)) as any), spec('expenseReceipts').isPrivate!((await db.expenseReceipts.get(r.id)) as any)];
    expect(await hidden()).toEqual([true, true]);
    await submitClaim(c.id, staff);
    expect(await hidden()).toEqual([false, false]);
    await withdrawClaim(c.id);
    expect(await hidden()).toEqual([false, false]);
  });
  it('a receipt taken off a claim, or a deleted claim’s, isn’t kept', async () => {
    const draft = newClaim(staff);
    const r = await addReceipt(draft.id, 'a.jpg', JPG);
    await saveClaim({ ...draft, lines: [receipt({ receiptId: r.id })] });
    await saveClaim({ ...draft, lines: [receipt()] });
    expect(await db.expenseReceipts.count()).toBe(0);
    await addReceipt(draft.id, 'b.jpg', JPG);
    await deleteClaim(draft.id);
    expect([await db.expenseReceipts.count(), await db.expenseClaims.count()]).toEqual([0, 0]);
  });
});
