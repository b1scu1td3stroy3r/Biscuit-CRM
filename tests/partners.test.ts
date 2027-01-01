import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { agreePartner, lastDayFor, linesFor, markPaid, paidOn, Partner, PartnerBooks, partnerLink, partnerMonth, savePartner, setPartner, statementText, undoPartner } from '../packages/storage/src/partners';
import { setReferrer } from '../packages/storage/src/referralStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const pay = (date: string, amount: number, method = 'Bank Transfer') => ({ id: date + amount, date, amount, amountGBP: amount, method });
const inv = (id: string, contactId: number, net: number, payments: any[], o: any = {}): any => ({ id, number: id, contactId, customerName: `C${contactId}`, issueDate: '2026-10-01', status: 'sent', currency: 'GBP', fxRate: 1, updatedAt: '2026-10-01', lines: [{ description: 'x', quantity: 1, unitPrice: net, vatCode: 'standard' }], payments, ...o });
const cust = (id: number, o: any = {}): any => ({ id, accountNumber: `A${id}`, name: `C${id}`, email: '', stage: 'Lead', partnerId: 'jo', partnerOn: '2026-10-05', ...o });
const jo = (o: Partial<Partner> = {}): Partner => ({ id: 'jo', name: 'Jo', code: 'jo', rate: 10, createdAt: '', updatedAt: '', ...o });
const books = (o: Partial<PartnerBooks> = {}): PartnerBooks => ({ contacts: [cust(1)], invoices: [], credits: [], pay: [], ...o });
const refund = (invoiceNumber: string, refundDue: number, date: string): any => ({ invoiceNumber, refundDue, amount: refundDue / 1.2, grossAmount: refundDue, date, issuedAt: date });
const boss: any = { name: 'Mo', tier: 'Director', department: 'MD' }, T = '2026-12-30';
beforeEach(async () => { for (const t of db.tables) await t.clear(); });
const fill = async (invoices: any[], o: Partial<Partner> = {}, contacts = [cust(1)]) => { await db.partners.put(jo(o)); await db.contacts.bulkPut(contacts); await db.invoices.bulkPut(invoices); };

describe('what counts', () => {
  it('is what’s been paid from the day they came, before VAT', () => {
    const i = inv('I1', 1, 100, [pay('2026-10-04', 24), pay('2026-10-05', 60), pay('2026-11-02', 36), pay('2026-10-06', 0, 'Credit note')]);
    expect([paidOn(i, '2026-10-05', undefined, [], '2026-10-31'), paidOn(i, '2026-10-05', undefined, [], '2026-11-30')]).toEqual([5000, 8000]);
    for (const o of [{ status: 'draft' }, { importedFrom: 'Xero' }, { status: 'void', voidedAt: '2026-10-20' }]) expect(paidOn({ ...i, ...o }, '2026-10-05', undefined, [], '2026-11-30')).toBe(0);
    expect(paidOn({ ...i, payments: [pay('2026-10-06', 120, 'Credit note')] }, '2026-10-05', undefined, [], '2026-11-30')).toBe(0);
    expect(paidOn({ ...i, fxRate: 0.5 }, '2026-10-05', undefined, [], '2026-11-30')).toBe(4000);
  });
  it('stops when their months are up, but a refund after that still comes off', () => {
    expect([lastDayFor('2026-10-05', 3), lastDayFor('2026-01-31', 1), lastDayFor('2026-10-05')]).toEqual(['2027-01-04', '2026-02-27', undefined]);
    const i = inv('I1', 1, 200, [pay('2026-11-04', 120), pay('2026-11-05', 120)]);
    expect(paidOn(i, '2026-10-05', lastDayFor('2026-10-05', 1), [], '2026-12-31')).toBe(10000);
    expect(paidOn(i, '2026-10-05', lastDayFor('2026-10-05', 1), [refund('I1', 60, '2026-12-10')], '2026-12-31')).toBe(5000);
  });
  it('is only their customers’', () => {
    const b = books({ contacts: [cust(1), cust(2, { partnerId: 'al' }), cust(3, { partnerId: undefined })], invoices: [1, 2, 3].map((n) => inv(`I${n}`, n, 100, [pay('2026-11-02', 120)])) });
    expect(linesFor(jo(), '2026-11', b)).toEqual([{ invoiceId: 'I1', contactId: 1, number: 'I1', customer: 'C1', value: 100 }]);
  });
});

describe('a month', () => {
  it('is agreed once, by a director, when it’s over, earliest first', async () => {
    await fill([inv('I1', 1, 100, [pay('2026-10-10', 60), pay('2026-11-10', 60)])]);
    await expect(agreePartner({ ...boss, tier: 'Manager', department: 'Sales' }, 'jo', '2026-10', T)).rejects.toThrow(/director/);
    await expect(agreePartner(boss, 'jo', '2026-12', T)).rejects.toThrow(/over/);
    await expect(agreePartner(boss, 'jo', '2026-11', T)).rejects.toThrow(/earlier month/);
    expect(await agreePartner(boss, 'jo', '2026-10', T)).toMatchObject({ id: 'partner-jo-2026-10', sales: 50, due: 5 });
    await expect(agreePartner(boss, 'jo', '2026-10', T)).rejects.toThrow(/already agreed/);
    expect(await agreePartner(boss, 'jo', '2026-11', T)).toMatchObject({ sales: 50, due: 5 });
    await expect(agreePartner(boss, 'jo', '2026-09', T)).rejects.toThrow(/later month/);
  });
  it('puts late payments and refunds right the next time, and never rewrites', async () => {
    await fill([inv('I1', 1, 1000, [pay('2026-10-10', 1200)])]);
    const oct = await agreePartner(boss, 'jo', '2026-10', T);
    await db.table('creditNotes').add({ id: 'n', creditNoteNumber: 'n', contactId: 1, ...refund('I1', 1200, '2026-11-03') });
    const nov = await agreePartner(boss, 'jo', '2026-11', T);
    expect([oct.due, nov.sales, nov.due, nov.carriedOut]).toEqual([100, -1000, 0, -100]);
    await db.invoices.add(inv('I2', 1, 1500, [pay('2026-12-05', 1800)]));
    const b = { contacts: await db.contacts.toArray(), invoices: await db.invoices.toArray(), credits: await db.table('creditNotes').toArray(), pay: await db.partnerPay.toArray() };
    expect(partnerMonth(jo(), '2026-12', b)).toMatchObject({ sales: 1500, carriedIn: -100, due: 50, carriedOut: 0 });
    expect((await db.partnerPay.get(oct.id))!.due).toBe(100);
  });
  it('can be undone until they’ve been paid, last one first', async () => {
    await fill([inv('I1', 1, 100, [pay('2026-10-10', 60), pay('2026-11-10', 60)])]);
    const a = await agreePartner(boss, 'jo', '2026-10', T), b = await agreePartner(boss, 'jo', '2026-11', T);
    await expect(undoPartner(a.id)).rejects.toThrow(/later month/);
    await undoPartner(b.id); await markPaid(a.id, '2026-12-01');
    await expect(undoPartner(a.id)).rejects.toThrow(/been paid/);
  });
  it('tells them how much, and never who', async () => {
    await fill([inv('I1', 1, 100, [pay('2026-10-10', 120)], { customerName: 'Secret Café' })]);
    const text = statementText(await agreePartner(boss, 'jo', '2026-10', T), 'Oak Ltd', (n) => `£${n}`, 'October 2026');
    expect(text).toContain('To pay: £10'); expect(text).toContain('(1 customer)'); expect(text).not.toMatch(/Secret|I1/);
  });
});

describe('whose customer it is', () => {
  beforeEach(async () => { await db.contacts.bulkPut([cust(1, { partnerId: undefined, partnerOn: undefined }), cust(2, { partnerId: undefined, partnerOn: undefined })]); await db.partners.bulkPut([jo(), jo({ id: 'al', name: 'Al', code: 'al' })]); });
  it('can’t be a referral and a partner’s as well', async () => {
    await setReferrer(1, { name: 'A friend' });
    await expect(setPartner(1, 'jo', T)).rejects.toThrow(/pay twice/);
    await setPartner(2, 'jo', T);
    expect(await db.contacts.get(2)).toMatchObject({ partnerId: 'jo', partnerOn: T, leadSource: 'Partner' });
    await expect(setReferrer(2, { name: 'A friend' })).rejects.toThrow(/pay twice/);
    await setReferrer(2, {});
  });
  it('stays with whoever’s been paid for it', async () => {
    await setPartner(1, 'jo', '2026-10-01'); await setPartner(1, 'al', '2026-10-01'); await setPartner(1, 'jo', '2026-10-01');
    await db.invoices.add(inv('I1', 1, 100, [pay('2026-10-10', 120)]));
    await agreePartner(boss, 'jo', '2026-10', T);
    await expect(setPartner(1, 'al', T)).rejects.toThrow('Jo has been paid for this customer');
    await expect(setPartner(1, 'jo', T)).rejects.toThrow(/can’t change now/);
    await expect(setPartner(1, undefined, T)).rejects.toThrow(/can’t change now/);
  });
  it('can have its day put right until then', async () => {
    await setPartner(1, 'jo', T); await setPartner(1, 'jo', '2026-10-01');
    expect((await db.contacts.get(1))!.partnerOn).toBe('2026-10-01');
  });
  it('never takes back what was agreed by counting fewer months', async () => {
    await setPartner(1, 'jo', '2026-10-01'); await savePartner({ name: 'Jo', rate: 10, months: 6 }, 'jo');
    await db.invoices.add(inv('I1', 1, 100, [pay('2026-10-10', 120)]));
    await agreePartner(boss, 'jo', '2026-10', T);
    await expect(savePartner({ name: 'Jo', rate: 10, months: 3 }, 'jo')).rejects.toThrow(/up but not down/);
    expect(await savePartner({ name: 'Jo', rate: 8, months: 12 }, 'jo')).toMatchObject({ months: 12, rate: 8 });
    await savePartner({ name: 'Jo', rate: 8 }, 'jo');
    await expect(savePartner({ name: 'Jo', rate: 8, months: 12 }, 'jo')).rejects.toThrow(/up but not down/);
  });
});

it('gives each partner their own link, which never changes', async () => {
  const a = await savePartner({ name: 'Bee & Co', rate: 5 }), b = await savePartner({ name: 'Bee  Co!', rate: 5 }), c = await savePartner({ name: '株式会社', rate: 5 });
  expect([a.code, b.code, c.code]).toEqual(['bee-co', 'bee-co-2', 'partner']);
  expect((await savePartner({ name: 'Renamed', rate: 7 }, a.id)).code).toBe('bee-co');
  expect(partnerLink('https://r.test/f/1', a)).toBe('https://r.test/f/1?from=p-bee-co');
  expect((await savePartner({ name: 'x'.repeat(120), rate: 5 })).code.length).toBeLessThanOrEqual(30);
  for (const bad of [{ name: ' ' }, { rate: 0 }, { rate: 101 }, { rate: NaN }, { months: 0 }, { months: 1.5 }, { email: 'nope' }]) await expect(savePartner({ name: 'A', rate: 5, ...bad })).rejects.toThrow();
  for (const t of ['partners', 'partnerPay', 'pointsUsed']) expect(SYNCED_TABLES.some((s) => s.table === t)).toBe(true);
});
