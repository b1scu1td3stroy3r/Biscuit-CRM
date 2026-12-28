import { describe, it, expect, beforeEach } from 'vitest';
import { accountLabel, biscuitAccount, detect, isoDate, mapBalances, mapContacts, mapInvoices, mapItems, money, openingEntries, parseCsv, toTable, vatCodeFrom, OPENING_ACCOUNT } from '../packages/storage/src/accountingImport';
import { invoiceTotals, nextInvoiceNumber } from '../packages/storage/src/invoicing';
import { db } from '../packages/storage/src/db';
import { saveContacts, saveInvoices, saveItems, saveOpeningBalances } from '../packages/storage/src/accountingImportStore';
import { findItem } from '../packages/storage/src/stockStore';

const XERO_CONTACTS = `*ContactName,EmailAddress,FirstName,LastName,POAddressLine1,POCity,POPostalCode,POCountry,PhoneNumber,TaxNumber,AccountNumber
Acme Widgets Ltd,ap@acme.co.uk,Sam,Lee,"5 Mill Lane, Unit 2",Leeds,LS1 1AA,UK,0113 496 0000,GB123456789,ACME01
"Bob's ""Best"" Bakes",,,,,,,,,,
`;

const XERO_INVOICES = `*ContactName,EmailAddress,*InvoiceNumber,Reference,*InvoiceDate,*DueDate,Total,TaxTotal,InvoiceAmountPaid,InvoiceAmountDue,InventoryItemCode,*Description,*Quantity,*UnitAmount,Discount,LineAmount,*AccountCode,*TaxType,TaxAmount,Currency,Status
Acme Widgets Ltd,ap@acme.co.uk,INV-0041,PO 77,01/11/2026,01/12/2026,180.00,30.00,0.00,180.00,W1,Widgets,10,10.00,,100.00,200,20% (VAT on Income),20.00,GBP,Awaiting Payment
Acme Widgets Ltd,ap@acme.co.uk,INV-0041,PO 77,01/11/2026,01/12/2026,180.00,30.00,0.00,180.00,,Fitting,1,50.00,,50.00,200,20% (VAT on Income),10.00,GBP,Awaiting Payment
New Customer Co,,INV-0042,,15/11/2026,15/12/2026,52.50,2.50,52.50,0.00,,Fuel,1,50.00,,50.00,200,5% (VAT on Income),2.50,GBP,Paid
Old Co,,INV-0040,,01/10/2026,01/11/2026,10.00,0,0,10.00,,Void me,1,10,,10,200,No VAT,0,GBP,Voided
`;

const QB_CUSTOMERS = `Biscuit Test Ltd
Customer Contact List
All Dates

Customer,Customer full name,Email,Phone,Bill street,Bill city,Bill state,Bill zip,Bill country
Zed Retail,Zoe Zed,zoe@zed.com,07700 900123,1 High St,Bath,,BA1 1AA,UK
`;

const QB_INVOICES = `Biscuit Test Ltd
Invoice List
January - December 2026

Date,Transaction type,No.,Customer,Due date,Amount,Open balance
03/11/2026,Invoice,1042,Zed Retail,03/12/2026,"1,200.00",200.00
04/11/2026,Payment,,Zed Retail,,-1000.00,
TOTAL,,,,,"1,200.00",200.00
`;

const QB_ITEMS = `Product/Service List
Product/Service,Type,Description,Sales price,Cost,Qty on hand,SKU
Blue Mug,Inventory,Speckled mug,12.00,4.50,30,MUG-B
Consulting,Service,Hourly,80,,,
`;

const XERO_TB = `Trial Balance
Biscuit Test Ltd
As at 30 November 2026
Account,Account Code,Debit - Year to date,Credit - Year to date
Business Current Account (090),090,"5,000.00",
Accounts Receivable (610),610,180.00,
Sales (200),200,,"4,500.00"
VAT (820),820,,30.00
Share Capital (970),970,,650.00
Total,,"5,180.00","5,180.00"
`;

describe('parsing', () => {
  it('handles quotes, embedded commas and doubled quotes', () => {
    const r = parseCsv(XERO_CONTACTS);
    expect(r[1][4]).toBe('5 Mill Lane, Unit 2');
    expect(r[2][0]).toBe('Bob\'s "Best" Bakes');
  });
  it('finds the header under QuickBooks title rows and drops totals', () => {
    const t = toTable(QB_INVOICES);
    expect(t.headers.slice(0, 3)).toEqual(['date', 'transactiontype', 'no']);
    expect(t.rows).toHaveLength(2);
  });
  it('reads money and dates', () => {
    expect(money('£1,234.50')).toBe(1234.5);
    expect(money('(12.00)')).toBe(-12);
    expect(isoDate('01/11/2026')).toBe('2026-11-01');
    expect(isoDate('11/30/2026')).toBe('2026-11-30');
    expect(isoDate('01/11/2026', true)).toBe('2026-01-11');
    expect(isoDate('2026-03-04')).toBe('2026-03-04');
  });
  it('reads every invoice date in a file the same way round, and refuses a file written both ways', () => {
    const file = (...d: string[]) => toTable('Date,Transaction Type,No.,Name,Due Date,Amount\n' + d.map((x, i) => `${x},Invoice,${i + 1},Acme,${x},10.00`).join('\n'));
    const read = (preferUS: boolean, ...d: string[]) => mapInvoices(file(...d), 'quickbooks', { preferUS });
    expect(read(true, '03/04/2026', '25/12/2026').invoices.map((i) => i.issueDate)).toEqual(['2026-04-03', '2026-12-25']);
    expect(read(false, '03/04/2026', '12/25/2026').invoices.map((i) => i.issueDate)).toEqual(['2026-03-04', '2026-12-25']);
    const both = read(false, '25/12/2026', '12/25/2026');
    expect(both.invoices).toEqual([]); expect(both.problems.join()).toMatch(/both ways/);
  });
  it('maps VAT names', () => {
    expect(vatCodeFrom('20% (VAT on Income)')).toBe('standard');
    expect(vatCodeFrom('5% (VAT on Income)')).toBe('reduced');
    expect(vatCodeFrom('Zero Rated Income')).toBe('zero');
    expect(vatCodeFrom('Exempt Income')).toBe('exempt');
    expect(vatCodeFrom('No VAT')).toBe('outside_scope');
  });
});

describe('detection', () => {
  it.each([
    [XERO_CONTACTS, 'contacts', 'xero'],
    [XERO_INVOICES, 'invoices', 'xero'],
    [QB_CUSTOMERS, 'contacts', 'quickbooks'],
    [QB_INVOICES, 'invoices', 'quickbooks'],
    [QB_ITEMS, 'items', 'quickbooks'],
    [XERO_TB, 'balances', 'xero'],
    ['foo,bar\n1,2', 'unknown', 'spreadsheet'],
  ])('%#', (csv, kind, source) => {
    expect(detect(toTable(csv))).toEqual({ kind, source });
  });
});

describe('mapping', () => {
  it('contacts', () => {
    const x = mapContacts(toTable(XERO_CONTACTS), 'xero');
    expect(x[0]).toMatchObject({ name: 'Sam Lee', company: 'Acme Widgets Ltd', email: 'ap@acme.co.uk', vatNumber: 'GB123456789', billingAddress: '5 Mill Lane, Unit 2, Leeds, LS1 1AA, UK' });
    const q = mapContacts(toTable(QB_CUSTOMERS), 'quickbooks');
    expect(q[0]).toMatchObject({ name: 'Zoe Zed', company: 'Zed Retail', email: 'zoe@zed.com', billingAddress: '1 High St, Bath, BA1 1AA, UK' });
  });
  it('Xero invoices: lines grouped, VAT kept, paid status, voids skipped', () => {
    const { invoices, problems } = mapInvoices(toTable(XERO_INVOICES), 'xero');
    expect(problems).toEqual([]);
    expect(invoices.map(i => i.number)).toEqual(['INV-0041', 'INV-0042']);
    const a = invoices[0];
    expect(a.lines).toHaveLength(2);
    expect(invoiceTotals(a)).toMatchObject({ net: 150, vat: 30, gross: 180, balance: 180 });
    expect([a.issueDate, a.dueDate, a.status, a.importedFrom]).toEqual(['2026-11-01', '2026-12-01', 'issued', 'xero']);
    expect(invoices[1]).toMatchObject({ status: 'paid' });
    expect(invoiceTotals(invoices[1]).vat).toBe(2.5);
    // Biscuit's own numbering carries on from the imported invoices.
    expect(nextInvoiceNumber(invoices)).toBe('INV-0043');
  });
  it('QuickBooks invoices: part paid from open balance, payments ignored', () => {
    const { invoices } = mapInvoices(toTable(QB_INVOICES), 'quickbooks');
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ number: '1042', status: 'part_paid', customerName: 'Zed Retail' });
    expect(invoiceTotals(invoices[0])).toMatchObject({ gross: 1200, balance: 200 });
  });
  it('items: stocked vs services', () => {
    const i = mapItems(toTable(QB_ITEMS), 'quickbooks');
    expect(i[0]).toMatchObject({ sku: 'MUG-B', name: 'Blue Mug', onHand: 30, unitPrice: 12, unitCost: 4.5, stocked: true });
    expect(i[1]).toMatchObject({ name: 'Consulting', stocked: false });
  });
  it('trial balance balances, maps control accounts, posts against opening balances', () => {
    const { balances, problems } = mapBalances(toTable(XERO_TB), 'xero');
    expect(problems).toEqual([]);
    expect(balances.map(b => b.account)).toContain('090 Business Current Account');
    expect(biscuitAccount('610 Accounts Receivable')).toBe('1100 Trade Debtors');
    expect(biscuitAccount('090 Business Current Account')).toBe('1200 Bank Current Account');
    expect(biscuitAccount('820 VAT')).toBe('2200 VAT on Sales (Output)');
    expect(biscuitAccount('200 Sales')).toBe('200 Sales');
    const e = openingEntries(balances, '2026-12-01');
    expect(e.find(x => x.debitAccount === '1100 Trade Debtors')?.amount).toBe(180);
    expect(e.every(x => x.debitAccount === OPENING_ACCOUNT || x.creditAccount === OPENING_ACCOUNT)).toBe(true);
    const dr = e.filter(x => x.creditAccount === OPENING_ACCOUNT).reduce((a, x) => a + x.amount, 0);
    const cr = e.filter(x => x.debitAccount === OPENING_ACCOUNT).reduce((a, x) => a + x.amount, 0);
    expect(dr).toBe(cr);
  });
  it('account labels', () => {
    expect(accountLabel('Sales (200)')).toBe('200 Sales');
    expect(accountLabel('4000 - Sales')).toBe('4000 Sales');
    expect(accountLabel('Sales', '4000')).toBe('4000 Sales');
  });
  it('flags an unbalanced trial balance', () => {
    const { problems } = mapBalances(toTable('Account,Debit,Credit\nBank,100,\nSales,,90\n'), 'xero');
    expect(problems[0]).toContain('£10.00');
  });
});

describe('saving (IndexedDB)', () => {
  beforeEach(async () => {
    await Promise.all([db.contacts.clear(), db.invoices.clear(), db.inventory.clear(), db.stockMovements.clear(), db.journalEntries.clear()]);
  });
  it('imports without duplicates, links invoices to customers, and refuses double opening balances', async () => {
    expect(await saveContacts(mapContacts(toTable(XERO_CONTACTS), 'xero'), 'Xero')).toEqual({ added: 2, skipped: 0 });
    expect(await saveContacts(mapContacts(toTable(XERO_CONTACTS), 'xero'), 'Xero')).toEqual({ added: 0, skipped: 2 });
    const inv = await saveInvoices(mapInvoices(toTable(XERO_INVOICES), 'xero').invoices, 'Xero');
    expect(inv).toEqual({ added: 2, skipped: 0, newCustomers: 1 });
    const acme = (await db.contacts.toArray()).find(c => c.email === 'ap@acme.co.uk')!;
    expect((await db.invoices.toArray()).find(i => i.number === 'INV-0041')!.contactId).toBe(acme.id);
    expect((await saveInvoices(mapInvoices(toTable(XERO_INVOICES), 'xero').invoices, 'Xero')).skipped).toBe(2);
    expect(await db.journalEntries.count()).toBe(0); // imported sales aren't posted again
    await saveItems(mapItems(toTable(QB_ITEMS), 'quickbooks'), 'QuickBooks');
    expect(await findItem('MUG-B')).toMatchObject({ onHand: 30, unitCost: 4.5 });
    expect(await saveOpeningBalances(mapBalances(toTable(XERO_TB), 'xero').balances, '2026-12-01')).toBe(5);
    await expect(saveOpeningBalances([], '2026-12-01')).rejects.toThrow('already');
  });
});
