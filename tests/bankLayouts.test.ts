import { describe, expect, it } from 'vitest';
import { isoDate } from '../packages/storage/src/accountingImport';
import { parseBankFile } from '../packages/storage/src/bankMatch';

// The layouts UK banks export, each holding the same two payments: [file, name, what should be read].
const F: Record<string, [string, string, string]> = {
  'Barclays': ['Number,Date,Account,Amount,Subcategory,Memo\n ,23/12/2026,20-00-00 12345678,1200.00,Counter Credit,ACME LTD\tINV-0001 BGC\n ,22/12/2026,20-00-00 12345678,-60.00,Debit,TESCO STORES 123\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'HSBC (no heading row)': ['23/12/2026,ACME LTD INV-0001 CR,"1,200.00"\n22/12/2026,TESCO STORES,-60.00\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Lloyds': ['Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance\n23/12/2026,FPI,\'30-00-00,12345678,ACME LTD INV-0001,,1200.00,5000.00\n22/12/2026,DEB,\'30-00-00,12345678,TESCO STORES,60.00,,3800.00\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'NatWest': ['Date, Type, Description, Value, Balance, Account Name, Account Number\n23/12/2026,BAC,"\'ACME LTD INV-0001",1200.00,5000.00,"\'BISCUIT","\'600000-12345678"\n22/12/2026,POS,"\'TESCO STORES",-60.00,3800.00,"\'BISCUIT","\'600000-12345678"\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Nationwide': ['"Account Name:","FlexAccount ****12345"\n"Account Balance:","£5,000.00"\n"Available Balance: ","£5,000.00"\n\n"Date","Transaction type","Description","Paid out","Paid in","Balance"\n"23 Dec 2026","Bank credit","ACME LTD INV-0001","","£1,200.00","£5,000.00"\n"22 Dec 2026","Visa purchase","TESCO STORES","£60.00","","£3,800.00"\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Monzo': ['Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In\ntx_1,23/12/2026,09:00:00,Faster payment,ACME LTD,,Income,1200.00,GBP,1200.00,GBP,,,,INV-0001,,,1200.00\ntx_2,22/12/2026,09:00:00,Card payment,Tesco,,Groceries,-60.00,GBP,-60.00,GBP,,,,TESCO STORES,,-60.00,\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Starling': ['Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category,Notes\n23/12/2026,ACME LTD,INV-0001,FASTER PAYMENT,1200.00,5000.00,INCOME,\n22/12/2026,Tesco,TESCO STORES,CONTACTLESS,-60.00,3800.00,GROCERIES,\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Revolut Business': ['Date started (UTC),Date completed (UTC),ID,Type,State,Description,Reference,Payer,Card number,Card label,Card state,Orig currency,Orig amount,Payment currency,Amount,Total amount,Exchange rate,Fee,Fee currency,Balance,Account,Beneficiary account number,Beneficiary sort code or routing number,Beneficiary IBAN,Beneficiary BIC,MCC,Related transaction id,Spend program\n2026-12-23,2026-12-23,a1,TOPUP,COMPLETED,Money added from ACME LTD,INV-0001,,,,,GBP,1200.00,GBP,1200.00,1200.00,,0.00,GBP,5000.00,Main,,,,,,,\n2026-12-22,2026-12-22,a2,CARD_PAYMENT,COMPLETED,TESCO STORES,,Me,1234,,ACTIVE,GBP,-60.00,GBP,-60.00,-60.00,,0.00,GBP,3800.00,Main,,,,,,,\n2026-12-21,,a3,CARD_PAYMENT,REVERTED,DECLINED SHOP,,Me,1234,,ACTIVE,GBP,-99.00,GBP,-99.00,-99.00,,0.00,GBP,3800.00,Main,,,,,,,\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Santander (positive amounts, DR/CR)': ['Date,Description,Amount,Type\n23/12/2026,ACME LTD INV-0001,1200.00,CR\n22/12/2026,TESCO STORES,60.00,DR\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'OFX': ['OFXHEADER:100\n<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261223000000[0:GMT]<TRNAMT>1200.00<FITID>1<NAME>ACME &amp; CO<MEMO>INV-0001</STMTTRN><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261222<TRNAMT>-60.00<FITID>2<NAME>TESCO</STMTTRN></BANKTRANLIST></OFX>', 'a.ofx', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Excel-saved CSV with BOM, semicolons': ['\ufeffDate;Description;Paid out;Paid in\r\n23/12/2026;ACME LTD INV-0001;;1200.00\r\n22/12/2026;TESCO STORES;60.00;\r\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Two-digit year': ['Date,Description,Amount\n23/12/26,ACME LTD INV-0001,1200.00\n22/12/26,TESCO,-60.00\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
  'Date like 23-Dec-26': ['Date,Details,Money out,Money in\n23-Dec-26,ACME LTD INV-0001,,1200.00\n22-Dec-26,TESCO,60.00,\n', 'a.csv', '2026-12-23 +1200 | 2026-12-22 -60'],
};

describe('bank statement layouts', () => {
  it.each(Object.entries(F))('reads %s', (_bank, [text, name, want]) => {
    const lines = parseBankFile(name, text);
    expect(lines.map((l) => `${l.date} ${l.type === 'CREDIT' ? '+' : '-'}${l.amount}`).join(' | ')).toBe(want);
    expect(lines[0].description).toContain('ACME'); // who paid
    expect(lines[0].description).toContain('INV-0001'); // and what for, whichever column it's in
  });
  it('keeps dates on the right day in British Summer Time', () => {
    const was = process.env.TZ;
    process.env.TZ = 'Europe/London';
    try {
      expect(isoDate('1 Jul 2026')).toBe('2026-07-01');
    } finally {
      process.env.TZ = was;
    }
  });
});
