import { describe, expect, it } from 'vitest';
import { accountCode, computeVatReturn, defaultVatBasis, postingsForBankLine, postingsForCreditNote, postingsForPurchaseInvoice, postingsForSalesInvoice, postingsForSettlement, splitGross, splitNet } from '../packages/storage/src/vat';

describe('splitGross', () => {
  it.each([
    // [gross, code, net, vat]
    [120, 'standard', 100, 20],
    [100, 'standard', 83.33, 16.67],
    [0.01, 'standard', 0.01, 0],
    [105, 'reduced', 100, 5],
    [50, 'zero', 50, 0],
    [50, 'exempt', 50, 0],
    [50, 'outside_scope', 50, 0],
  ] as const)('%d at %s is %d net + %d VAT', (gross, code, net, vat) => {
    const r = splitGross(gross, code);
    expect(r).toEqual({ gross, net, vat });
    expect(Math.round((r.net + r.vat) * 100)).toBe(Math.round(gross * 100));
  });

  it('never loses a penny to floating point', () => {
    for (let p = 1; p <= 5000; p++) {
      const g = p / 100;
      const r = splitGross(g, 'standard');
      expect(Math.round(r.net * 100) + Math.round(r.vat * 100)).toBe(p);
    }
  });
});

describe('postingsForBankLine', () => {
  const sale = { date: '2026-02-10', description: 'Invoice 1', amount: 120, type: 'CREDIT' as const };
  const buy = { date: '2026-02-11', description: 'Supplier', amount: 60, type: 'DEBIT' as const };

  it('splits a standard-rated sale into sales and output VAT', () => {
    const [net, vat] = postingsForBankLine(sale, 'standard', 'R1');
    expect([net.debitAccount, net.creditAccount, net.amount]).toEqual(['1200 Bank Current Account', '4000 Sales Revenue', 100]);
    expect([vat.debitAccount, vat.creditAccount, vat.amount]).toEqual(['1200 Bank Current Account', '2200 VAT on Sales (Output)', 20]);
    expect(net.vatCode).toBe('standard');
  });

  it('splits a purchase into cost and input VAT', () => {
    const [net, vat] = postingsForBankLine(buy, 'standard', 'R2');
    expect([net.debitAccount, net.amount]).toEqual(['5000 Cost of Sales / Expense', 50]);
    expect([vat.debitAccount, vat.creditAccount, vat.amount]).toEqual(['2201 VAT on Purchases (Input)', '1200 Bank Current Account', 10]);
  });

  it('posts one entry when there is no VAT, and keeps outside-scope money off the sales line', () => {
    expect(postingsForBankLine(sale, 'zero', 'R')).toHaveLength(1);
    const [loan] = postingsForBankLine(sale, 'outside_scope', 'R');
    expect(loan.creditAccount).toBe('4900 Other Income (outside the scope of VAT)');
  });

  it('balances: debits equal credits for every line', () => {
    for (const code of ['standard', 'reduced', 'zero', 'exempt', 'outside_scope'] as const) {
      const total = postingsForBankLine(sale, code, 'R').reduce((s, e) => s + Math.round(e.amount * 100), 0);
      expect(total).toBe(12000);
    }
  });
});

describe('computeVatReturn', () => {
  // A worked quarter: two standard sales, one reduced sale, a zero-rated and an
  // exempt sale, a standard purchase, and a loan received (outside the scope).
  const q = [
    ...postingsForBankLine({ date: '2026-01-05', description: 'Sale A', amount: 1200, type: 'CREDIT' }, 'standard', 'A'),
    ...postingsForBankLine({ date: '2026-02-05', description: 'Sale B', amount: 600, type: 'CREDIT' }, 'standard', 'B'),
    ...postingsForBankLine({ date: '2026-02-06', description: 'Child seats', amount: 210, type: 'CREDIT' }, 'reduced', 'C'),
    ...postingsForBankLine({ date: '2026-02-07', description: 'Books', amount: 300, type: 'CREDIT' }, 'zero', 'D'),
    ...postingsForBankLine({ date: '2026-02-08', description: 'Training', amount: 400, type: 'CREDIT' }, 'exempt', 'E'),
    ...postingsForBankLine({ date: '2026-03-01', description: 'Stock', amount: 480, type: 'DEBIT' }, 'standard', 'F'),
    ...postingsForBankLine({ date: '2026-03-02', description: 'Bank loan', amount: 5000, type: 'CREDIT' }, 'outside_scope', 'G'),
    ...postingsForBankLine({ date: '2026-04-02', description: 'Next quarter', amount: 999, type: 'CREDIT' }, 'standard', 'H'),
  ];

  it('produces the right nine boxes for the quarter', () => {
    const r = computeVatReturn(q, { from: '2026-01-01', to: '2026-03-31' });
    // Output VAT: 200 + 100 + 10 = 310. Input VAT: 80.
    expect(r.box1).toBe(310);
    expect(r.box3).toBe(310);
    expect(r.box4).toBe(80);
    expect(r.box5).toBe(230);
    expect(r.payable).toBe(true);
    // Sales ex VAT: 1000 + 500 + 200 + 300 + 400 = 2400 (the loan is excluded).
    expect(r.box6).toBe(2400);
    expect(r.box7).toBe(400);
    expect([r.box2, r.box8, r.box9]).toEqual([0, 0, 0]);
    expect(r.warnings).toEqual([]);
  });

  it('shows a refund when input VAT is larger, with box 5 as a positive figure', () => {
    const r = computeVatReturn(postingsForBankLine({ date: '2026-01-02', description: 'Van', amount: 24000, type: 'DEBIT' }, 'standard', 'V'));
    expect(r.box5).toBe(4000);
    expect(r.payable).toBe(false);
  });

  it('warns about old entries with no VAT code instead of silently trusting them', () => {
    const legacy = { entryDate: '2026-01-10', debitAccount: '1200 Bank Current Account', creditAccount: '4000 Sales Revenue', amount: 120, reconciled: true, createdAt: '' };
    const r = computeVatReturn([...q, legacy], { from: '2026-01-01', to: '2026-03-31' });
    expect(r.unclassified).toBe(1);
    expect(r.warnings[0]).toMatch(/no VAT code/);
  });

  it('reads account codes from account names, which the old HMRC screen did not', () => {
    expect(accountCode('2200 VAT on Sales (Output)')).toBe('2200');
    expect(accountCode('2200')).toBe('2200');
    expect(accountCode('VAT')).toBe('');
  });

  it('keeps depreciation (outside the scope) out of box 7', () => {
    const dep = { entryDate: '2026-01-31', debitAccount: '7000 Depreciation Expense', creditAccount: '0020 Accumulated Depreciation', amount: 300, vatCode: 'outside_scope' as const };
    expect(computeVatReturn([dep]).box7).toBe(0);
  });
});

describe('invoice basis', () => {
  const sale = (date: string, net: number, code: any = 'standard', ref = 'INV') =>
    postingsForSalesInvoice({ date, reference: ref, memo: 'Sale', net, code });

  it('adds VAT to a net amount to the penny', () => {
    expect(splitNet(100, 'standard')).toEqual({ gross: 120, net: 100, vat: 20 });
    expect(splitNet(33.33, 'standard')).toEqual({ gross: 40, net: 33.33, vat: 6.67 });
    expect(splitNet(100, 'reduced')).toEqual({ gross: 105, net: 100, vat: 5 });
    expect(splitNet(100, 'exempt')).toEqual({ gross: 100, net: 100, vat: 0 });
  });

  it('posts a sales invoice to debtors, sales and output VAT, and it balances', () => {
    const e = sale('2026-03-30', 1000);
    expect(e.map((x) => [x.debitAccount, x.creditAccount, x.amount])).toEqual([
      ['1100 Trade Debtors', '4000 Sales Revenue', 1000],
      ['1100 Trade Debtors', '2200 VAT on Sales (Output)', 200],
    ]);
    expect(e.every((x) => x.grossAmount === 1200 && x.vatCode === 'standard')).toBe(true);
  });

  it('a business that isn’t VAT registered still has sales, and none of them on a VAT return', () => {
    const sold = postingsForSalesInvoice({ date: '2026-03-30', reference: 'I', memo: '', net: 100, code: 'outside_scope' });
    const back = postingsForCreditNote({ date: '2026-03-31', reference: 'C', memo: '', net: 40, code: 'outside_scope' });
    expect(sold.map((x) => [x.creditAccount, x.amount])).toEqual([['4000 Sales Revenue', 100]]);
    expect(back.map((x) => [x.debitAccount, x.amount])).toEqual([['4000 Sales Revenue', 40]]);
    expect(computeVatReturn([...sold, ...back])).toMatchObject({ box1: 0, box6: 0 });
  });

  it('counts VAT in the quarter the invoice is issued, not when it is paid', () => {
    const ledger = [
      ...sale('2026-03-30', 1000),
      // Paid in April: clears the debtor, no VAT.
      ...postingsForSettlement({ date: '2026-04-15', description: 'Paid INV', amount: 1200, type: 'CREDIT' }, 'R1'),
    ];
    const q1 = computeVatReturn(ledger, { from: '2026-01-01', to: '2026-03-31' });
    const q2 = computeVatReturn(ledger, { from: '2026-04-01', to: '2026-06-30' });
    expect([q1.box1, q1.box6]).toEqual([200, 1000]);
    expect([q2.box1, q2.box6, q2.entriesUsed]).toEqual([0, 0, 0]);
    expect(q1.warnings).toEqual([]);
  });

  it('cash basis counts the same sale in the quarter it is paid', () => {
    const ledger = postingsForBankLine({ date: '2026-04-15', description: 'Paid INV', amount: 1200, type: 'CREDIT' }, 'standard', 'R1');
    expect(computeVatReturn(ledger, { from: '2026-01-01', to: '2026-03-31' }).box1).toBe(0);
    expect(computeVatReturn(ledger, { from: '2026-04-01', to: '2026-06-30' }).box1).toBe(200);
  });

  it('reduces output VAT and sales for a credit note', () => {
    const ledger = [
      ...sale('2026-02-01', 1000),
      ...postingsForCreditNote({ date: '2026-02-20', reference: 'CRN-1', memo: 'Damaged', net: 250, code: 'standard' }),
    ];
    const r = computeVatReturn(ledger, { from: '2026-01-01', to: '2026-03-31' });
    expect([r.box1, r.box6]).toEqual([150, 750]);
  });

  it('reclaims input VAT when a supplier invoice is received, and paying it changes nothing', () => {
    const ledger = [
      ...postingsForPurchaseInvoice({ date: '2026-01-10', reference: 'SUP-9', memo: 'Stock', net: 400, code: 'standard' }),
      ...postingsForSettlement({ date: '2026-02-10', description: 'Pay SUP-9', amount: 480, type: 'DEBIT' }, 'R2'),
    ];
    const r = computeVatReturn(ledger, { from: '2026-01-01', to: '2026-03-31' });
    expect([r.box4, r.box7]).toEqual([80, 400]);
    expect(ledger[2]).toMatchObject({ debitAccount: '2100 Trade Creditors', creditAccount: '1200 Bank Current Account', amount: 480 });
  });

  it('works through a full quarter on invoice basis', () => {
    const ledger = [
      ...sale('2026-01-05', 1000),
      ...sale('2026-02-05', 200, 'reduced'),
      ...sale('2026-02-06', 300, 'zero'),
      ...sale('2026-02-07', 400, 'exempt'),
      ...postingsForCreditNote({ date: '2026-02-20', reference: 'CRN', memo: 'x', net: 100, code: 'standard' }),
      ...postingsForPurchaseInvoice({ date: '2026-03-01', reference: 'S', memo: 'x', net: 500, code: 'standard' }),
      ...sale('2026-04-01', 9999), // next quarter
    ];
    const r = computeVatReturn(ledger, { from: '2026-01-01', to: '2026-03-31' });
    // Output: 200 + 10 - 20 = 190. Input: 100. Sales: 1000 + 200 + 300 + 400 - 100 = 1800.
    expect([r.box1, r.box4, r.box5, r.box6, r.box7, r.payable]).toEqual([190, 100, 90, 1800, 500, true]);
  });

  it('picks invoice basis for a new ledger and keeps cash basis for an existing cash-basis ledger', () => {
    expect(defaultVatBasis([])).toBe('invoice');
    expect(defaultVatBasis(postingsForBankLine({ date: '2026-01-01', description: 'x', amount: 120, type: 'CREDIT' }, 'standard', 'R'))).toBe('cash');
    expect(defaultVatBasis(sale('2026-01-01', 100))).toBe('invoice');
  });
});
