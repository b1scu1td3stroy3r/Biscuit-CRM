import { describe, it, expect } from 'vitest';
import { candidatesFor, confidentMatch, nameScore, parseBankCsv, parseBankFile, parseOfx, planMatches, refInText, Payable } from '../packages/storage/src/bankMatch';
import { Invoice, newDraft } from '../packages/storage/src/invoicing';

function inv(number: string, customerName: string, unitPrice: number, p: Partial<Invoice> = {}): Invoice {
  return { ...newDraft({ customerName, customerEmail: 'a@b.co', lines: [{ description: 'x', quantity: 1, unitPrice, vatCode: 'zero' }] }), id: number, number, status: 'sent', issueDate: '2026-11-01', dueDate: '2026-12-01', ...p } as Invoice;
}

describe('reading statements', () => {
  it('reads paid in / paid out CSV (Barclays-style)', () => {
    const l = parseBankCsv('Date,Description,Paid out,Paid in,Balance\n03/12/2026,ACME LTD INV-0042,,120.00,500\n04/12/2026,TESCO STORES,15.20,,484.80\n');
    expect(l.map(x => [x.date, x.type, x.amount])).toEqual([['2026-12-03', 'CREDIT', 120], ['2026-12-04', 'DEBIT', 15.2]]);
  });
  it('reads a signed amount column and keeps identical lines apart', () => {
    const l = parseBankCsv('Date,Amount,Description\n2026-12-03,-9.99,Spotify\n2026-12-03,-9.99,Spotify\n');
    expect(l).toHaveLength(2);
    expect(l[0].fingerprint).not.toBe(l[1].fingerprint);
    expect(l[0].type).toBe('DEBIT');
  });
  it('reads OFX and uses the bank ID', () => {
    const ofx = '<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261203120000<TRNAMT>120.00<FITID>ABC1<NAME>ACME LTD<MEMO>INV0042</STMTTRN><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261204<TRNAMT>-15.20<FITID>ABC2<NAME>TESCO</STMTTRN></BANKTRANLIST></OFX>';
    const l = parseOfx(ofx);
    expect(l.map(x => [x.date, x.type, x.amount, x.fingerprint])).toEqual([['2026-12-03', 'CREDIT', 120, 'ofx:ABC1'], ['2026-12-04', 'DEBIT', 15.2, 'ofx:ABC2']]);
    expect(parseBankFile('statement.ofx', ofx)).toHaveLength(2);
  });
});

describe('clues', () => {
  it('reads every date in a file the same way round, and refuses one written both ways', () => {
    const file = (...d: string[]) => 'Date,Description,Amount\n' + d.map((x, i) => `${x},Payment ${i},1.00`).join('\n');
    const days = (us: boolean, ...d: string[]) => parseBankCsv(file(...d), us).map((l) => l.date);
    // One day after the 12th settles it for the whole file, whatever the country usually does.
    expect(days(true, '03/04/2026', '25/12/2026')).toEqual(['2026-04-03', '2026-12-25']);
    expect(days(false, '03/04/2026', '12/25/2026')).toEqual(['2026-03-04', '2026-12-25']);
    expect(days(true, '03/04/2026')).toEqual(['2026-03-04']);
    expect(days(false, '03/04/2026')).toEqual(['2026-04-03']);
    expect(days(true, '25/12/2026 10:22', '03/04/2026 09:00')).toEqual(['2026-12-25', '2026-04-03']);
    for (const us of [true, false]) expect(() => days(us, '25/12/2026', '12/25/2026')).toThrow(/both ways/);
    // A heading row isn't needed for that, as in HSBC's.
    expect(parseBankCsv('03/04/2026,Rent,-5.00\n25/04/2026,Rent,-5.00', true).map((l) => l.date)).toEqual(['2026-04-03', '2026-04-25']);
  });
  it('finds references with the punctuation dropped', () => {
    expect(refInText('INV-0042', 'FASTER PAYMENT ACME INV0042')).toBe(true);
    expect(refInText('INV-0042', 'acme ref 42')).toBe(true);
    expect(refInText('INV-0042', 'acme ref 420')).toBe(false);
  });
  it('scores names, ignoring Ltd and the like', () => {
    expect(nameScore('Acme Widgets Ltd', 'FPI ACME WIDGETS')).toBe(1);
    expect(nameScore('Acme Widgets Ltd', 'TESCO')).toBe(0);
  });
});

describe('matching', () => {
  const invoices = [inv('INV-0042', 'Acme Widgets Ltd', 120), inv('INV-0043', 'Brightside Cafe', 120), inv('INV-0044', 'Clarke & Sons', 300)];
  const payables: Payable[] = [{ id: 'p1', reference: 'SUP-778 [PO-2026-0003]', counterparty: 'Northern Paper Co', grossAmount: 480, status: 'Pending' }];

  it('settles an exact amount with the reference by itself', () => {
    const c = candidatesFor({ date: '2026-12-03', description: 'ACME WIDGETS INV-0042', amount: 120, type: 'CREDIT' }, invoices, []);
    expect(confidentMatch(c)?.id).toBe('INV-0042');
  });
  it('only suggests when two invoices fit the amount and nothing else tells them apart', () => {
    const c = candidatesFor({ date: '2026-12-03', description: 'FASTER PAYMENT', amount: 120, type: 'CREDIT' }, invoices, []);
    expect(c).toHaveLength(2);
    expect(confidentMatch(c)).toBeNull();
  });
  it('treats a smaller amount with the reference as a part payment, never automatic', () => {
    const c = candidatesFor({ date: '2026-12-03', description: 'CLARKE INV-0044 PART', amount: 100, type: 'CREDIT' }, invoices, []);
    expect(c[0].partial).toBe(true);
    expect(c[0].amount).toBe(100);
    expect(confidentMatch(c)).toBeNull();
  });
  it('suggests a part payment from the customer name alone', () => {
    const c = candidatesFor({ date: '2026-12-03', description: 'FASTER PAYMENT BRIGHTSIDE', amount: 60, type: 'CREDIT' }, invoices, []);
    expect(c.map(x => x.id)).toEqual(['INV-0043']);
    expect(c[0].partial).toBe(true);
    expect(confidentMatch(c)).toBeNull();
  });
  it('ignores money arriving before the invoice existed', () => {
    const c = candidatesFor({ date: '2026-10-01', description: 'FASTER PAYMENT', amount: 300, type: 'CREDIT' }, invoices, []);
    expect(c).toHaveLength(0);
  });
  it('matches supplier payments out', () => {
    const c = candidatesFor({ date: '2026-12-05', description: 'NORTHERN PAPER SUP-778', amount: 480, type: 'DEBIT' }, [], payables);
    expect(confidentMatch(c)?.id).toBe('p1');
  });
  it('never lets two lines claim the same invoice', () => {
    const lines = [
      { id: 1, date: '2026-12-03', description: 'ACME INV-0042', amount: 120, type: 'CREDIT' as const, fingerprint: 'a' },
      { id: 2, date: '2026-12-04', description: 'ACME INV-0042', amount: 120, type: 'CREDIT' as const, fingerprint: 'b' },
    ];
    const plan = planMatches(lines, invoices, payables);
    expect(plan.auto.map(a => a.lineId)).toEqual([1]);
    expect(plan.suggestions.get(2)?.some(s => s.id === 'INV-0042')).toBeFalsy();
  });
});
