import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../packages/storage/src/db';
import { parseBankCsv, refInText } from '../packages/storage/src/bankMatch';
import { applyMatch, autoMatch, importBankLines, postUnmatched, ignoreLine, settleSupplierBill, supplierPaymentPostings, tickOffRecorded } from '../packages/storage/src/bankMatchStore';
import { payInvoice } from '../packages/storage/src/invoiceStore';
import { ACCOUNTS, computeVatReturn } from '../packages/storage/src/vat';
import { newDraft } from '../packages/storage/src/invoicing';

beforeEach(async () => {
  await Promise.all([db.bankLines.clear(), db.invoices.clear(), db.journalEntries.clear(), db.table('financialTransactions').clear()]);
  await db.invoices.put({ ...newDraft({ customerName: 'Acme Widgets Ltd', customerEmail: 'a@b.co', lines: [{ description: 'x', quantity: 1, unitPrice: 100, vatCode: 'standard' }] }), id: 'i1', number: 'INV-0042', status: 'sent', issueDate: '2026-11-01', dueDate: '2026-12-01' } as any);
  await db.table('financialTransactions').put({ id: 't1', type: 'outgoing', status: 'Pending', category: 'Supplier Payable', reference: 'SUP-778', counterparty: 'Northern Paper Co', netAmount: 400, vatAmount: 80, grossAmount: 480, date: '2026-11-20' });
});

const csv = 'Date,Description,Paid out,Paid in\n03/12/2026,ACME WIDGETS INV-0042,,120.00\n05/12/2026,NORTHERN PAPER SUP-778,480.00,\n06/12/2026,TESCO STORES,15.20,\n07/12/2026,TRANSFER TO SAVINGS,500.00,\n';

describe('bank matching store', () => {
  it('imports once, settles what it is sure of, and leaves the rest', async () => {
    expect(await importBankLines(parseBankCsv(csv))).toEqual({ added: 4, skipped: 0 });
    expect(await importBankLines(parseBankCsv(csv))).toEqual({ added: 0, skipped: 4 });
    const r = await autoMatch('invoice');
    expect(r.matched).toBe(2);
    const invoice: any = await db.invoices.get('i1');
    expect(invoice.status).toBe('paid');
    expect((await db.table('financialTransactions').get('t1')).status).toBe('Settled');
    const pending = await db.bankLines.where('status').equals('PENDING').toArray();
    expect(pending.map(p => p.description)).toEqual(['TESCO STORES', 'TRANSFER TO SAVINGS']);
    // The bank account moves by exactly what the statement shows: +120 in, -480 out.
    const j: any[] = await db.journalEntries.toArray();
    const bank = j.reduce((s, e) => s + (/^1200/.test(e.debitAccount) ? e.amount : 0) - (/^1200/.test(e.creditAccount) ? e.amount : 0), 0);
    expect(Math.round(bank * 100) / 100).toBe(-360);
    // Supplier invoice was already in creditors, so paying it only clears creditors.
    expect(j.filter(e => e.reference === 'SUP-778').map(e => [e.debitAccount.slice(0, 4), e.creditAccount.slice(0, 4), e.amount])).toEqual([['2100', '1200', 480]]);
  });
  it('posts or ignores the leftovers', async () => {
    await importBankLines(parseBankCsv(csv));
    const [tesco, transfer] = (await db.bankLines.toArray()).slice(2);
    await postUnmatched(tesco.id!, 'standard', 'Office milk');
    await ignoreLine(transfer.id!);
    expect((await db.bankLines.get(tesco.id!))!.status).toBe('RECONCILED');
    expect((await db.bankLines.get(transfer.id!))!.status).toBe('IGNORED');
    await expect(postUnmatched(tesco.id!, 'standard')).rejects.toThrow();
  });

  const bankTotal = async () => Math.round((await db.journalEntries.toArray()).reduce((t, e) => t + (e.debitAccount === ACCOUNTS.bank ? e.amount : 0) - (e.creditAccount === ACCOUNTS.bank ? e.amount : 0), 0) * 100) / 100;
  const pending = () => db.bankLines.where('status').equals('PENDING').toArray();
  const one = (row: string) => importBankLines(parseBankCsv(`Date,Description,Paid out,Paid in\n${row}\n`));

  it('ticks off a payment already recorded instead of adding it twice', async () => {
    await payInvoice('i1', { date: '2026-12-02', amount: 120, amountGBP: 120, method: 'Bank transfer' });
    await one('03/12/2026,ACME INV-0042,,120.00');
    expect((await autoMatch('invoice')).matched).toBe(1);
    expect(await bankTotal()).toBe(120);
    expect((await db.journalEntries.toArray()).every(e => e.reconciled)).toBe(true);
    expect(await pending()).toHaveLength(0);
  });
  it('does not settle the rest of an invoice with a part payment already recorded', async () => {
    await payInvoice('i1', { date: '2026-12-02', amount: 60, amountGBP: 60, method: 'Bank transfer' });
    await one('03/12/2026,ACME WIDGETS INV-0042,,60.00');
    await autoMatch('invoice');
    expect((await db.invoices.get('i1'))!.status).not.toBe('paid');
    expect(await bankTotal()).toBe(60);
  });
  it('asks first when the line does not quote the reference, and ticks each payment off once', async () => {
    await payInvoice('i1', { date: '2026-12-02', amount: 120, amountGBP: 120, method: 'Bank transfer' });
    await one('03/12/2026,ACME,,120.00\n04/12/2026,ACME,,120.00');
    expect(await autoMatch('invoice')).toEqual({ matched: 0, suggested: 2 });
    const [a, b] = await pending();
    await tickOffRecorded(a.id!);
    await expect(tickOffRecorded(b.id!)).rejects.toThrow('already been ticked off');
    expect(await bankTotal()).toBe(120);
  });
  it('matching a line twice at once pays the invoice once', async () => {
    await one('03/12/2026,ACME,,50.00');
    const [l] = await pending();
    const m = { kind: 'invoice' as const, id: 'i1', label: '', score: 1, reasons: [], amount: 50 };
    const r = await Promise.allSettled([applyMatch(l.id!, m, 'invoice'), applyMatch(l.id!, m, 'invoice')]);
    expect(r.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    expect(await bankTotal()).toBe(50);
  });
  it('a bill paid from Payables clears what we owe, and its bank line is ticked off', async () => {
    const paid = await Promise.allSettled([settleSupplierBill('t1', '2026-12-04', 'invoice'), settleSupplierBill('t1', '2026-12-04', 'invoice')]);
    expect(paid.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    await one('05/12/2026,NORTHERN PAPER SUP-778,480.00,');
    expect((await autoMatch('invoice')).matched).toBe(1);
    expect(await bankTotal()).toBe(-480);
  });
  it('cash basis reclaims the VAT on the bill, once, whatever its rate', async () => {
    const bill = { reference: 'MIX-1 [PO: 9]', counterparty: 'Mixed Goods', netAmount: 400, vatAmount: 45, grossAmount: 445 };
    const entries = await supplierPaymentPostings(bill, '2026-12-04', 'cash', false);
    expect(computeVatReturn(entries, { from: '2026-10-01', to: '2026-12-31' }).box4).toBe(45);
    // Counted when it arrived, before a switch to cash accounting.
    await db.journalEntries.add({ entryDate: '2026-11-01', reference: 'MIX-1', memo: 'Supplier invoice from Mixed Goods', debitAccount: ACCOUNTS.purchases, creditAccount: ACCOUNTS.creditors, amount: 400, reconciled: false, createdAt: '' } as any);
    expect(await supplierPaymentPostings(bill, '2026-12-04', 'cash', false)).toHaveLength(1);
  });
  it('tells similar invoice numbers apart', () => {
    expect(refInText('INV-0012', 'ACME INV-00123')).toBe(false);
    expect(refInText('INV-K7Q-0012', 'ACME INV-0012')).toBe(false);
    expect(refInText('INV-K7Q-0012', 'ACME INVK7Q0012')).toBe(true);
  });
});
