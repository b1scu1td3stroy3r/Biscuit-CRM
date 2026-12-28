import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, JournalEntry } from '../packages/storage/src/db';
import { accountantSettings, addSuggested, answerItem, Books, buildBooks, entryProblem, invoiceState, newCode, openBooks, seal, startSharing, takeReply, tidyCode } from '../packages/storage/src/accountantFile';
import { feeFor, likelyPayout, recordPayout, STRIPE_BALANCE, waitingPayouts } from '../packages/storage/src/cardPayouts';
import { cashFlow } from '../packages/storage/src/cashFlow';
import { postingsForPayment } from '../packages/storage/src/invoicing';
import { posting, SOURCE } from '../packages/storage/src/postings';
import { settleLedger } from '../packages/storage/src/sync/ledgerSync';
import { computeVatReturn } from '../packages/storage/src/vat';

beforeAll(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} }); });
afterAll(() => vi.unstubAllGlobals());
const txs = () => db.table('financialTransactions');
beforeEach(async () => { await Promise.all([db.journalEntries.clear(), db.settings.clear(), db.invoices.clear(), db.bankLines.clear(), txs().clear()]); });
const e = (p: Partial<JournalEntry>) => ({ entryDate: '2026-05-01', reference: 'R', memo: 'm', debitAccount: '1200 Bank Current Account', creditAccount: '4000 Sales Revenue', amount: 100, reconciled: true, createdAt: '2026-05-01T00:00:00Z', ...p }) as JournalEntry;
const id = () => crypto.randomUUID();
const adj = { date: '2027-03-31', debit: '7600 Legal, Accountancy and Professional', credit: '2109 Accruals', amount: 450 };

describe('the locked file', () => {
  it('opens with the code however it’s typed, and not without it', async () => {
    const { code } = await startSharing();
    await db.journalEntries.add(e({}));
    const file = await seal('books', await buildBooks(4), code);
    expect(file).not.toContain('Sales');
    expect((await openBooks(file, code.toLowerCase().replace(/-/g, ' '))).entries).toHaveLength(1);
    await expect(openBooks(file, newCode())).rejects.toThrow('doesn’t open');
    await expect(openBooks(file, 'short')).rejects.toThrow('20 letters');
    const f = JSON.parse(file); f.data = `${f.data[0] === 'A' ? 'B' : 'A'}${f.data.slice(1)}`;
    await expect(openBooks(JSON.stringify(f), code)).rejects.toThrow('doesn’t open');
    await expect(openBooks(JSON.stringify({ ...JSON.parse(file), kind: 'reply' }), code)).rejects.toThrow();
    await expect(openBooks('{}', code)).rejects.toThrow('isn’t one of');
  });
  it('says how VAT is counted, and nothing about it in an older file', async () => {
    const { code } = await startSharing(), b = await buildBooks(4); expect(b.vatBasis).toBe('invoice');
    expect((await openBooks(await seal('books', b, code), code)).vatBasis).toBe('invoice');
    const { vatBasis: _, ...old } = b; expect((await openBooks(await seal('books', old, code), code)).vatBasis).toBeUndefined();
    expect((await openBooks(await seal('books', { ...b, vatBasis: 'guess' as any }, code), code)).vatBasis).toBeUndefined();
  });
  it('an invoice is overdue the day after it’s due, if anything’s owed', () => {
    const s = (status: string, due: string, owed: number) => invoiceState({ status, due, owed } as any, '2026-12-28');
    expect([s('sent', '2026-12-27', 5), s('part_paid', '2026-12-27', 5), s('sent', '2026-12-28', 5), s('part_paid', '2027-01-03', 5), s('paid', '2026-12-01', 0), s('void', '2026-12-01', 5), s('sent', '', 5)]).toEqual(['overdue', 'overdue, part paid', 'sent', 'part paid', 'paid', 'void', 'sent']);
  });
  it('codes read the letters people mix up, and don’t repeat', () => {
    expect(tidyCode('OIL0-AAAA-AAAA-AAAA-AAAA')).toBe('0110AAAAAAAAAAAAAAAA');
    expect(new Set(Array.from({ length: 200 }, newCode)).size).toBe(200);
    expect(tidyCode(newCode())).toHaveLength(20);
  });
  it('holds the books and nothing private', async () => {
    await startSharing();
    await db.settings.put({ key: 'biscuit_invoice_settings', value: { company: { name: 'Acme', bank: 'SECRET-BANK', sortCode: 'SECRET-SORT' } }, updatedAt: '' });
    await db.invoices.bulkAdd([{ id: 'a', number: 'INV-1', customerName: 'Bo', customerEmail: 'SECRET@x.test', billingAddress: 'SECRET ROAD', notes: 'SECRET', currency: 'GBP', fxRate: 1, lines: [{ description: 'x', quantity: 1, unitPrice: 10, vatCode: 'zero' }], payments: [], reminders: [], status: 'sent' }, { id: 'b', number: '', customerName: 'SECRET draft', currency: 'GBP', fxRate: 1, lines: [], payments: [], reminders: [], status: 'draft' }] as any);
    await txs().bulkAdd([{ id: '1', category: 'Payroll', counterparty: 'SECRET Jo', grossAmount: 2000 }, { id: '2', category: 'Supplier Payable', counterparty: 'Timber', invoiceNumber: 'T1', netAmount: 100, vatAmount: 20, grossAmount: 104, cis: { billed: 120 }, status: 'Pending', notes: 'SECRET' }]);
    const b = await buildBooks(4);
    expect(JSON.stringify(b)).not.toContain('SECRET');
    expect(b.invoices).toEqual([expect.objectContaining({ number: 'INV-1', total: 10, owed: 10 })]);
    expect(b.bills).toEqual([expect.objectContaining({ supplier: 'Timber', total: 120, paid: false })]);
  });
});

describe('what comes back', () => {
  const send = async (items: any[], over: object = {}) => { const s = (await accountantSettings()) ?? await startSharing(); return seal('reply', { id: s.id, items, ...over } as any, s.code); };
  it('adds each thing once, and never undoes what the business decided', async () => {
    const q = { id: id(), text: 'What is this?', at: '', status: 'answered', answer: 'put words in their mouth' };
    const file = await send([q]);
    expect(await takeReply(file)).toBe(1);
    expect((await accountantSettings())!.items[0]).toMatchObject({ status: 'open' });
    expect((await accountantSettings())!.items[0].answer).toBeUndefined();
    await answerItem(q.id, 'A van');
    expect(await takeReply(file)).toBe(0);
    expect((await accountantSettings())!.items[0]).toMatchObject({ status: 'answered', answer: 'A van' });
    await expect(answerItem(q.id, 'again')).rejects.toThrow('already');
    expect((await openBooks(await seal('books', await buildBooks(4), (await accountantSettings())!.code), (await accountantSettings())!.code)).items[0].answer).toBe('A van');
  });
  it('refuses another business’s reply, and drops anything that isn’t right', async () => {
    await expect(takeReply(await send([], { id: id() }))).rejects.toThrow('different business');
    const bad = [{ ...adj, debit: '2200 VAT on Sales (Output)' }, { ...adj, amount: -5 }, { ...adj, amount: 1.005 }, { ...adj, date: '2027-02-30' }, { ...adj, credit: adj.debit }, { ...adj, debit: '<b>x</b>' }, { ...adj, amount: Infinity }];
    for (const b of bad) expect(entryProblem(b)).toBeTruthy();
    expect(await takeReply(await send([...bad.map((entry) => ({ id: id(), text: 't', entry })), { id: '__proto__', text: 't' }, { id: id(), text: '' }, null, 5]))).toBe(0);
  });
  it('puts an accepted entry in the ledger once, outside the VAT return, under the name already used', async () => {
    await db.journalEntries.add(e({ debitAccount: '2109 Accrued costs', creditAccount: '1200 Bank Current Account', amount: 1 }));
    const i = { id: id(), text: 'Year-end fee', entry: adj };
    await takeReply(await send([i]));
    await addSuggested(i.id);
    await expect(addSuggested(i.id)).rejects.toThrow('already');
    const l = (await db.journalEntries.toArray()).filter((x) => x.reference === 'ACCOUNTANT');
    expect(l).toEqual([expect.objectContaining({ creditAccount: '2109 Accrued costs', amount: 450, entryDate: '2027-03-31', source: `adjust:${i.id}`, reconciled: true })]);
    expect(computeVatReturn(l)).toMatchObject({ box1: 0, box4: 0, box6: 0, box7: 0, unclassified: 0 });
    expect(await settleLedger(new Set())).toBe(0);
  });
});

describe('Stripe payouts', () => {
  const paid = (n: number, date: string, amount: number) => posting([e({ entryDate: date, memo: `Payment received for INV-${n}`, reference: `INV-${n}`, debitAccount: STRIPE_BALANCE, creditAccount: '1100 Trade Debtors', amount, reconciled: false })], SOURCE.payment(`i${n}`, 'p'));
  const line = (amount: number, date = '2026-12-10') => db.bankLines.add({ date, description: 'STRIPE PAYMENTS UK', amount, type: 'CREDIT', status: 'PENDING', fingerprint: `${date}${amount}` } as any) as Promise<number>;
  const bal = async (a: string) => Math.round((await db.journalEntries.toArray()).reduce((t, x) => t + (x.debitAccount === a ? x.amount : 0) - (x.creditAccount === a ? x.amount : 0), 0) * 100) / 100;
  it('card money waits with Stripe, not in the bank', () => {
    const inv: any = { id: 'i', number: 'INV-1', customerName: 'B', currency: 'GBP', fxRate: 1, lines: [{ description: '', quantity: 1, unitPrice: 100, vatCode: 'zero' }], payments: [] };
    const to = (method: string) => postingsForPayment(inv, { id: 'p', date: '2026-12-01', amount: 100, amountGBP: 100, method } as any, 'invoice').map((x) => x.debitAccount);
    expect(to('Card (Stripe link)')).toEqual([STRIPE_BALANCE]);
    expect(to('Card (Stripe)')).toEqual([STRIPE_BALANCE]);
    expect(to('Card')).toEqual(['1200 Bank Current Account']);
  });
  it('finds the payments a payout covers and records the fee, once', async () => {
    await db.journalEntries.bulkAdd([...paid(1, '2026-12-01', 556.8), ...paid(2, '2026-12-02', 100), ...paid(3, '2026-12-09', 900)] as any);
    const id1 = await line(646.75, '2026-12-05');
    const guess = likelyPayout((await db.bankLines.get(id1))!, waitingPayouts(await db.journalEntries.toArray()))!;
    expect(guess.map((w) => w.source)).toEqual(['pay:i1:p', 'pay:i2:p']);
    expect(feeFor(guess, 646.75)).toBe(10.05);
    expect(await recordPayout(id1, guess.map((w) => w.source))).toBe(10.05);
    expect([await bal('1200 Bank Current Account'), await bal('7901 Bank and Card Charges'), await bal(STRIPE_BALANCE)]).toEqual([646.75, 10.05, 900]);
    expect(waitingPayouts(await db.journalEntries.toArray()).map((w) => w.source)).toEqual(['pay:i3:p']);
    await expect(recordPayout(id1, ['pay:i3:p'])).rejects.toThrow('already');
    await expect(recordPayout(await line(500), ['pay:i1:p'])).rejects.toThrow('already been paid out');
    await expect(recordPayout(await line(950), ['pay:i3:p'])).rejects.toThrow('less than');
    await expect(recordPayout(await line(300), ['pay:i3:p'])).rejects.toThrow('too much');
  });
  it('shows what’s with Stripe in the forecast', () => {
    expect(cashFlow({ today: '2026-12-27', start: 0, invoices: [], bills: [], plan: [], withStripe: 90 }).weeks[0].close).toBe(90);
  });
});
