import { describe, expect, it } from 'vitest';
import { bacsText, buildPaymentCsv, buildStandard18, checkBatch, normaliseAccountNumber, normaliseSortCode, PayerAccount, referenceProblem, SupplierPayment } from '../packages/storage/src/bacs';

const payer: PayerAccount = { accountName: 'Acme Biscuits Ltd', sortCode: '60-16-13', accountNumber: '31926819' };
const pay = (over: Partial<SupplierPayment> = {}): SupplierPayment => ({
  id: '3WM-1',
  payeeName: 'Northern Flour Co',
  sortCode: '20 00 00',
  accountNumber: '55779911',
  amount: 1234.5,
  reference: 'PO-2026-0042',
  ...over,
});

describe('bank detail checks', () => {
  it('normalises sort codes and account numbers', () => {
    expect(normaliseSortCode('12-34-56')).toBe('123456');
    expect(normaliseSortCode('12 34 5')).toBeNull();
    expect(normaliseAccountNumber('1234567')).toBe('01234567');
    expect(normaliseAccountNumber('123456789')).toBeNull();
    expect(normaliseAccountNumber('1234abcd')).toBeNull();
  });

  it('keeps names and references to Bacs characters, upper case, padded to 18', () => {
    expect(bacsText('Café & Co., "Ltd"')).toBe('CAF & CO. LTD     ');
    expect(bacsText('x'.repeat(30))).toHaveLength(18);
  });

  it('rejects references Bacs would refuse', () => {
    expect(referenceProblem('INV1')).toMatch(/at least 6/);
    expect(referenceProblem('AAAAAAA')).toMatch(/same character/);
    expect(referenceProblem('PO-2026-0042')).toBeNull();
  });

  it('lists every problem in a batch', () => {
    const problems = checkBatch({ accountName: '', sortCode: '1', accountNumber: 'x' }, [pay({ sortCode: '', accountNumber: '', amount: 0, reference: 'X' }), pay({ id: '3WM-2', sortCode: payer.sortCode, accountNumber: payer.accountNumber })]);
    expect(problems).toEqual(
      expect.arrayContaining([
        'Your account name is missing.',
        'Your sort code must be 6 digits.',
        'Your account number must be 8 digits.',
        'Northern Flour Co: the sort code must be 6 digits.',
        'Northern Flour Co: the account number must be 8 digits.',
        'Northern Flour Co: the amount must be more than £0.',
        'Northern Flour Co: the reference needs at least 6 letters or numbers.',
      ]),
    );
    expect(checkBatch(payer, [pay({ sortCode: payer.sortCode, accountNumber: payer.accountNumber })])).toContain('Northern Flour Co: this pays your own account.');
    expect(checkBatch(payer, [])).toContain('There are no payments in this batch.');
    expect(checkBatch(payer, [pay()])).toEqual([]);
  });
});

describe('Standard 18 file', () => {
  it('writes one 100-character record per payment and a balancing contra', () => {
    const { content, count, totalPence } = buildStandard18(payer, [pay(), pay({ id: '3WM-2', payeeName: 'Kent Sugar Ltd', sortCode: '401234', accountNumber: '1234567', amount: 99.99, reference: 'INV 88821' })]);
    const lines = content.split('\r\n').filter(Boolean);
    expect(count).toBe(2);
    expect(totalPence).toBe(123450 + 9999);
    expect(lines).toHaveLength(3);
    for (const l of lines) expect(l).toHaveLength(100);

    const [first, second, contra] = lines;
    expect(first.slice(0, 6)).toBe('200000'); // destination sort code
    expect(first.slice(6, 14)).toBe('55779911'); // destination account
    expect(first.slice(14, 15)).toBe('0');
    expect(first.slice(15, 17)).toBe('99'); // Bacs credit
    expect(first.slice(17, 23)).toBe('601613'); // originating sort code
    expect(first.slice(23, 31)).toBe('31926819'); // originating account
    expect(first.slice(35, 46)).toBe('00000123450'); // pence
    expect(first.slice(46, 64)).toBe('ACME BISCUITS LTD ');
    expect(first.slice(64, 82)).toBe('PO-2026-0042      ');
    expect(first.slice(82, 100)).toBe('NORTHERN FLOUR CO ');
    expect(second.slice(6, 14)).toBe('01234567'); // 7-digit account padded

    expect(contra.slice(0, 14)).toBe('60161331926819'); // debits the payer
    expect(contra.slice(15, 17)).toBe('17');
    expect(Number(contra.slice(35, 46))).toBe(totalPence);
    expect(contra.slice(64, 82).trim()).toBe('CONTRA');
  });

  it('never uses the old placeholder account', () => {
    const { content } = buildStandard18(payer, [pay()]);
    expect(content).not.toContain('20000012345678');
  });

  it('refuses to build a file with bad details', () => {
    expect(() => buildStandard18({ ...payer, sortCode: '' }, [pay()])).toThrow('Your sort code must be 6 digits.');
  });
});

describe('payment CSV', () => {
  it('quotes every cell and defuses spreadsheet formulas', () => {
    const { content } = buildPaymentCsv(payer, [pay({ payeeName: '=HYPERLINK("x")', reference: 'PO-2026-0042' })]);
    const [header, row] = content.trim().split('\r\n');
    expect(header).toBe('"Payee name","Sort code","Account number","Amount","Reference"');
    expect(row).toBe('"HYPERLINK X","200000","55779911","1234.50","PO-2026-0042"');
  });
});
