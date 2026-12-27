import { beforeEach, describe, expect, it } from 'vitest';
import { applyMatch, loadPayables, settleSupplierBill } from '../packages/storage/src/bankMatchStore';
import { planMatches } from '../packages/storage/src/bankMatch';
import { db, JournalEntry } from '../packages/storage/src/db';
import { FX_ACCOUNT } from '../packages/storage/src/invoicing';
import { undoPosting } from '../packages/storage/src/postings';
import { billPostings, inPounds, SupplierBill } from '../packages/storage/src/supplierBills';
import { waitingToPay } from '../packages/storage/src/supplierPayments';
import { ACCOUNTS, computeVatReturn } from '../packages/storage/src/vat';

const txs = () => db.table('financialTransactions');
beforeEach(async () => { await Promise.all([db.journalEntries.clear(), db.bankLines.clear(), db.settings.clear(), txs().clear()]); });
const bill = { id: 'b1', type: 'outgoing', category: 'Supplier Payable', status: 'Pending', reference: 'EU-77 [PO: Direct]', invoiceNumber: 'EU-77', counterparty: 'Atelier Legno', currency: 'EUR', fxRate: 0.85, foreignAmount: 1000, netAmount: 850, vatAmount: 0, grossAmount: 850, vatCode: 'zero' } as any;
const bal = async (a: string) => Math.round((await db.journalEntries.toArray()).reduce((t, e) => t + (e.debitAccount === a ? e.amount : 0) - (e.creditAccount === a ? e.amount : 0), 0) * 100) / 100;

describe('a bill in another currency', () => {
  it('goes in the books in pounds, to the penny', () => {
    expect(inPounds(1000, 0, 0.8567)).toEqual({ net: 856.7, vat: 0, gross: 856.7 });
    expect(inPounds(99.99, 20, 0.8567)).toEqual({ net: 85.66, vat: 17.13, gross: 102.79 });
    expect(() => inPounds(1, 0, 0)).toThrow('exchange rate');
  });
  it.each([['more', 871.4, 21.4], ['less', 838.2, -11.8], ['the same', 850, 0]])('costs %s than expected: clears the supplier and records the difference', async (_n, paidGBP, diff) => {
    await db.journalEntries.bulkAdd(billPostings(bill, '2026-12-01'));
    await txs().add(bill);
    await settleSupplierBill('b1', '2026-12-20', 'invoice', { paidGBP });
    expect([await bal(ACCOUNTS.creditors), await bal(ACCOUNTS.bank), await bal(FX_ACCOUNT)]).toEqual([0, -(paidGBP as number), diff]);
    expect(computeVatReturn(await db.journalEntries.toArray())).toMatchObject({ box1: 0, box4: 0, box6: 0, box7: 850 });
    expect((await txs().get('b1')).paidGBP).toBe(paidGBP);
  });
  it('can’t be marked as paid without saying what it cost, and stays unpaid', async () => {
    await txs().add(bill);
    await expect(settleSupplierBill('b1', '2026-12-20', 'cash')).rejects.toThrow('left your bank');
    expect((await txs().get('b1')).status).toBe('Pending');
    expect(await db.journalEntries.count()).toBe(0);
  });
  it('is suggested for a bank line near the amount, never matched alone on that, and takes what the bank says', async () => {
    await txs().add(bill);
    const line = { id: 0, date: '2026-12-20', description: 'ATELIER LEGNO SRL', amount: 866.12, type: 'DEBIT' as const, status: 'PENDING', fingerprint: 'x' };
    const id = await db.bankLines.add({ ...line, id: undefined } as any) as number;
    const plan = planMatches([{ ...line, id }] as any, [], await loadPayables());
    expect(plan.auto).toHaveLength(0);
    expect(plan.suggestions.get(id)![0]).toMatchObject({ id: 'b1', reasons: expect.arrayContaining(['about the EUR amount in pounds']) });
    expect(planMatches([{ ...line, id, amount: 990 }] as any, [], await loadPayables()).suggestions.size).toBe(0);
    await applyMatch(id, plan.suggestions.get(id)![0], 'cash');
    expect([await bal(ACCOUNTS.creditors), await bal(ACCOUNTS.bank), await bal(FX_ACCOUNT)]).toEqual([0, -866.12, 16.12]);
  });
  it('never goes in a Bacs file, which only pays pounds', () => {
    expect(waitingToPay(bill)).toBe(false);
    expect(waitingToPay({ ...bill, currency: 'GBP' })).toBe(true);
    expect(waitingToPay({ ...bill, currency: undefined })).toBe(true);
  });
});

describe('reverse charge', () => {
  const v = (reverseCharge: SupplierBill['reverseCharge']) => { const e = billPostings({ ...bill, vatCode: 'standard', reverseCharge }, '2026-12-01') as JournalEntry[]; return { e, r: computeVatReturn(e) }; };
  it('a service from abroad is in boxes 1, 4, 6 and 7 (HMRC Notice 741A, 5.2)', () => expect(v('abroad').r).toMatchObject({ box1: 170, box4: 170, box5: 0, box6: 850, box7: 850 }));
  it('UK building work isn’t in box 6 (Notice 700/12, 4.6)', () => expect(v(true).r).toMatchObject({ box1: 170, box4: 170, box5: 0, box6: 0, box7: 850 }));
  it('cancelled, it leaves every box empty', () => {
    const { e } = v('abroad'), p = e.map((x, line) => ({ ...x, posting: 'p', line, source: 's' }));
    expect(computeVatReturn([...p, ...undoPosting(p, 0)])).toMatchObject({ box1: 0, box4: 0, box6: 0, box7: 0 });
  });
  it('isn’t counted as income', () => expect(v('abroad').e.some((x) => x.creditAccount.startsWith('4'))).toBe(false));
});
