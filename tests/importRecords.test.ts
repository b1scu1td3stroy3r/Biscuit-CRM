import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../packages/storage/src/db';
import { parseStaffCSV } from '../packages/storage/src/importUtils';
import { importQuotes, importStaff, importSuppliers, parseQuotesCSV, parseSuppliersCSV, ukDate } from '../packages/storage/src/importRecords';

describe('importing', () => {
  beforeEach(async () => { await Promise.all([db.employees.clear(), db.contacts.clear(), db.quotes.clear(), db.table('procurementVendors').clear()]); });

  it('staff: departments, positions, emails and managers', async () => {
    const csv = '\ufeffFull Name,Job Title,Department,Position,Email,Manager\nJo,MD,MD,Director,jo@x.test,\nBea,Buyer lead,Procurement,Team Leader,bea@x.test,Jo\nCal,Support,Customer Services,Staff,not-an-email,Bea\nDee,Deputy,Operations,Assistant Manager,dee@x.test,Nobody';
    const p = parseStaffCSV(csv);
    expect(p.valid.map((r) => [r.department, r.tier])).toEqual([['MD', 'Director'], ['Procurement', 'Team Leader'], ['Customer Services', 'Staff'], ['Operations', 'Assistant Manager']]);
    expect(p.errors.join()).toMatch(/not-an-email/);
    const r = await importStaff(p.valid as any);
    expect(r).toMatchObject({ added: 4, managersLinked: 2, managersMissing: ['Dee → nobody'] });
    const bea = (await db.employees.toArray()).find((e) => e.name === 'Bea')!;
    expect(bea).toMatchObject({ email: 'bea@x.test', xp: 0, level: 1, clearanceLevel: 2 });
    expect((await importStaff(p.valid as any)).added).toBe(0);
  });

  it('suppliers: statuses, skip repeats', async () => {
    const p = parseSuppliersCSV('Supplier,Contact,Email,VAT Number,Payment Terms,Status\nAcme Parts,Al,al@acme.test,GB1,Net 14,Approved\nOld Co,,,,,Dormant\n,No name,,,,');
    expect(p.valid.map((v) => v.status)).toEqual(['Approved', 'Dormant']);
    expect(p.valid[1].paymentTerms).toBe('Net 30');
    expect(p.errors).toHaveLength(1);
    expect((await importSuppliers(p.valid)).added).toBe(2);
    expect((await importSuppliers(p.valid)).skipped).toEqual(['Acme Parts', 'Old Co']);
  });

  it('quotes: rows grouped by number, matched to customers, UK dates', async () => {
    await db.contacts.add({ name: 'Ann', company: 'Acme Ltd', email: 'ann@acme.test', stage: 'Lead', accountNumber: 'A1', synced: true, updatedAt: '' } as any);
    const csv = 'Quote Number,Customer,Status,Valid Until,Description,Quantity,Unit Price,Discount %,VAT,Unit Cost\nQ-9001,Acme Ltd,Sent,31/01/2027,Widget,10,£100,5%,20%,60\nQ-9001,Acme Ltd,Sent,31/01/2027,Fitting,1,250,,Zero,\nQ-9002,Mystery Co,Accepted,2027-02-01,Thing,2,50,,,\nQ-9003,Acme Ltd,,,,1,1,,,';
    const p = parseQuotesCSV(csv);
    expect(p.valid).toHaveLength(2);
    expect(p.valid[0]).toMatchObject({ number: 'Q-9001', status: 'sent', validUntil: '2027-01-31' });
    expect(p.valid[0].lines[1]).toMatchObject({ vatCode: 'zero', discountPct: 0, unitCost: undefined });
    const r = await importQuotes(p.valid, { id: 1, name: 'Jo' });
    expect(r).toMatchObject({ added: 2, unmatched: ['Q-9002 (Mystery Co)'] });
    const q = (await db.quotes.toArray()).find((x) => x.number === 'Q-9001')!;
    expect(q.contactId).toBeTruthy();
    expect(q.approval?.decidedBy).toBe('Imported');
    expect((await importQuotes(p.valid, { id: 1, name: 'Jo' })).skipped).toEqual(['Q-9001', 'Q-9002']);
    expect(ukDate('5/3/2027')).toBe('2027-03-05');
  });
});
