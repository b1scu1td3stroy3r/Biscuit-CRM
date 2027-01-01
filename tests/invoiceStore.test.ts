import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, JournalEntry } from '../packages/storage/src/db';
import { toIsoDate } from '../packages/storage/src/dates';
import { parseBankCsv } from '../packages/storage/src/bankMatch';
import {
  CREDIT_METHOD, duplicateNumbers, FX_ACCOUNT, Invoice, invoiceTotals, isAlreadyInvoiced, isOpen, issue, newDraft, nextInvoiceNumber,
  postingsForIssue, postingsForPayment, recordPayment, DEFAULT_REMINDERS, startingVat, vatProblem,
} from '../packages/storage/src/invoicing';
import { claimReminder, creditInvoices, invoiceForContact, invoiceSeries, issueInvoice, markSent, mirrorToContact, payInvoice, releaseReminder, voidInvoice } from '../packages/storage/src/invoiceStore';
import { findRecordedBankEntries, ledgerStatements } from '../packages/storage/src/ledger';
import { localDocs } from '../packages/storage/src/localDocs';
import { ACCOUNTS, computeVatReturn, postingsForBankLine, postingsForPurchaseInvoice } from '../packages/storage/src/vat';

const store = new Map<string, string>();
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.spyOn(localDocs, 'getItem').mockImplementation((k: string) => store.get(k) ?? null);
  await Promise.all([db.invoices.clear(), db.journalEntries.clear(), db.contacts.clear()]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const registered = () => store.set('biscuit_crm_hmrc_settings', JSON.stringify({ vrn: '123456789' }));
const scheme = (s: 'Cash Accounting' | 'Standard Accrual') => store.set('biscuit_crm_hmrc_settings', JSON.stringify({ accountingScheme: s }));
const draft = (p: Partial<Invoice> = {}, price = 1000): Invoice => ({ ...newDraft({ customerName: 'Acme Ltd', customerEmail: 'ap@acme.test', contactId: 1, lines: [{ description: 'Work', quantity: 1, unitPrice: price, vatCode: 'standard' }] }), ...p });
const ledger = () => db.journalEntries.toArray();
const balance = (entries: Partial<JournalEntry>[], account: string) =>
  Math.round(entries.reduce((a, e) => a + (e.debitAccount === account ? e.amount! : 0) - (e.creditAccount === account ? e.amount! : 0), 0) * 100) / 100;
// Open-ended, because some of these are dated the day the test is run.
const q4 = { from: '2026-10-01', to: '2099-12-31' };
const vat = async () => computeVatReturn(await ledger(), q4);
const pay = (amount: number, amountGBP = amount) => ({ date: '2026-12-10', amount, amountGBP, method: 'Bank transfer' });
const addContact = async (p: object = {}) => {
  const id = (await db.contacts.add({ accountNumber: 'ACC-1', name: 'Pat', company: 'Acme Ltd', email: 'ap@acme.test', stage: 'Won', dealValue: 1000, updatedAt: '', ...p } as any)) as number;
  return (await db.contacts.get(id))!;
};

describe('one sale reaches the ledger once', () => {
  it('whichever screens issue it', async () => {
    registered();
    const c = await addContact();
    const a = (await invoiceForContact(c))!;
    const b = (await invoiceForContact(c))!; // the other button, with the same out-of-date contact
    expect(b.number).toBe(a.number);
    expect(await db.invoices.count()).toBe(1);
    expect((await vat()).box1).toBe(200);
    expect(isAlreadyInvoiced((await db.contacts.get(c.id!))!, await db.invoices.toArray())).toBe(true);
  });
  it('even if Issue is pressed twice at once', async () => {
    const d = draft();
    await db.invoices.put(d);
    const [a, b] = await Promise.all([issueInvoice(d, { today: '2026-12-01' }), issueInvoice(d, { today: '2026-12-01' })]);
    expect(a.number).toBe(b.number);
    expect((await vat()).box1).toBe(200);
  });
  it('and a deal invoiced before invoices had records is not invoiced again', async () => {
    const c = await addContact({ invoiceStatus: 'Issued', invoiceNumber: 'INV-ACC-1-20261201' });
    expect(await invoiceForContact(c)).toBeNull();
    expect(isAlreadyInvoiced(c as any, [])).toBe(true);
    expect(await db.journalEntries.count()).toBe(0);
  });
  it('is still posted when a supplier used the same invoice number', async () => {
    await db.journalEntries.bulkAdd(postingsForPurchaseInvoice({ date: '2026-12-01', reference: 'INV-0001', memo: 'Supplier invoice from Bits Ltd', net: 50, code: 'standard' }));
    await issueInvoice(draft(), { today: '2026-12-01' });
    expect(await vat()).toMatchObject({ box1: 200, box4: 10 });
  });
  it('does not need an email address from the older screens, but the editor still asks for one', async () => {
    const c = await addContact({ email: '' });
    expect((await invoiceForContact(c))!.number).toBe('INV-0001');
    await expect(issueInvoice(draft({ customerEmail: '' }))).rejects.toThrow('valid customer email');
  });
});

describe('invoice numbers', () => {
  it('are unique when invoices are issued at the same moment', async () => {
    const done = await Promise.all([draft(), draft(), draft()].map((d) => issueInvoice(d)));
    expect(done.map((i) => i.number).sort()).toEqual(['INV-0001', 'INV-0002', 'INV-0003']);
  });
  it('have their own run on each device once team sync is on', () => {
    expect(invoiceSeries('INV')).toBe('INV');
    store.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 's', spaceName: 'S' }));
    const mine = invoiceSeries('INV');
    expect(mine).toMatch(/^INV-[A-Z][A-Z0-9]{2}$/);
    expect(invoiceSeries('INV')).toBe(mine);
    expect(nextInvoiceNumber([{ number: `${mine}-0004`, status: 'paid' }, { number: 'INV-0050', status: 'paid' }], mine)).toBe(`${mine}-0005`);
  });
  it('points out numbers already used twice', () => {
    expect(duplicateNumbers([{ number: 'INV-0001', status: 'paid' }, { number: 'INV-0001', status: 'issued' }, { number: 'INV-0002', status: 'void' }])).toEqual(['INV-0001']);
  });
});

describe('payments', () => {
  it.each(['invoice', 'cash'] as const)('clear the debt exactly in a foreign currency (%s basis)', (basis) => {
    const inv = issue(draft({ currency: 'EUR', fxRate: 0.86 }), [], '2026-12-01');
    const paid = recordPayment(inv, pay(1200, 1010));
    const all = [...(basis === 'invoice' ? postingsForIssue(inv) : []), ...postingsForPayment(paid, paid.payments[0], basis)];
    expect(balance(all, ACCOUNTS.debtors)).toBe(0);
    expect(balance(all, ACCOUNTS.bank)).toBe(1010);
    expect(balance(all, FX_ACCOUNT)).toBe(22);
    // The exchange loss isn't a purchase, so it isn't in Box 7 and raises no warning.
    expect(computeVatReturn(all, q4)).toMatchObject({ box1: 172, box6: 860, box7: 0, warnings: [] });
  });
  it('in parts add up to exactly the VAT on the invoice', () => {
    for (const [price, parts] of [[99.99, [40, 40, 39.99]], [0.03, [0.01, 0.01, 0.02]], [33.33, [10, 10, 10, 10]]] as [number, number[]][]) {
      let inv = issue(draft({ lines: [{ description: 'a', quantity: 1, unitPrice: price, vatCode: 'standard' }, { description: 'b', quantity: 1, unitPrice: 0, vatCode: 'reduced' }] }), [], '2026-12-01');
      const all: any[] = [];
      for (const p of parts) {
        inv = recordPayment(inv, pay(p));
        all.push(...postingsForPayment(inv, inv.payments[inv.payments.length - 1], 'cash'));
      }
      expect(inv.status).toBe('paid');
      expect(balance(all, ACCOUNTS.debtors)).toBe(0);
      expect(computeVatReturn(all, q4).box1).toBe(invoiceTotals(inv).vat);
    }
  });
  it('do not count the sale again if the VAT scheme changed after issue', async () => {
    const inv = await issueInvoice(draft(), { today: '2026-12-01' });
    scheme('Cash Accounting');
    await payInvoice(inv.id, pay(1200));
    expect((await vat()).box1).toBe(200);
  });
  it('recognise VAT when paid on cash basis', async () => {
    scheme('Cash Accounting');
    const inv = await issueInvoice(draft(), { today: '2026-12-01' });
    expect((await vat()).box1).toBe(0);
    await payInvoice(inv.id, pay(600));
    expect((await vat()).box1).toBe(100);
  });
  it('cannot be recorded twice from an out-of-date screen', async () => {
    const inv = await issueInvoice(draft());
    await payInvoice(inv.id, pay(1200));
    await expect(payInvoice(inv.id, pay(1200))).rejects.toThrow('not open');
    expect(balance(await ledger(), ACCOUNTS.bank)).toBe(1200);
  });
  it('keep a payment made while the invoice email was sending', async () => {
    const inv = await issueInvoice(draft());
    await payInvoice(inv.id, pay(1200));
    expect(await markSent(inv.id, 'ap@acme.test')).toMatchObject({ status: 'paid', sentTo: 'ap@acme.test' });
  });
});

describe('a business with no VAT number', () => {
  it('is never put down as charging VAT unless someone chooses it', async () => {
    const inv = (await invoiceForContact(await addContact()))!;
    expect(invoiceTotals(inv)).toMatchObject({ net: 1000, vat: 0, gross: 1000 });
    expect((await vat()).box1).toBe(0);
    expect(startingVat({ vatNumber: ' ' })).toBe('outside_scope');
    expect(startingVat({ vatNumber: 'GB123456789' })).toBe('standard');
    expect(vatProblem([{ vatCode: 'standard', quantity: 1, unitPrice: 10 }], { vatNumber: '' })).toContain('no VAT number');
    expect(vatProblem([{ vatCode: 'standard', quantity: 1, unitPrice: 10 }], { vatNumber: 'GB1' })).toBeNull();
    expect(vatProblem([{ vatCode: 'outside_scope', quantity: 1, unitPrice: 10 }], {})).toBeNull();
    expect(vatProblem([{ vatCode: 'outside_scope', quantity: 1, unitPrice: 10 }], { vatNumber: 'GB1' })).toContain('no VAT on it');
    expect(vatProblem([{ vatCode: 'zero', quantity: 1, unitPrice: 10 }], { vatNumber: 'GB1' })).toBeNull();
  });
});

describe('voiding', () => {
  it('reverses the sale and frees the deal to be invoiced again', async () => {
    registered();
    const c = await addContact();
    const inv = (await invoiceForContact(c))!;
    await mirrorToContact(await voidInvoice(inv.id), [c]);
    expect((await vat()).box1).toBe(0);
    const again = (await invoiceForContact((await db.contacts.get(c.id!))!))!;
    expect(again.number).toBe('INV-0002');
    expect((await vat()).box1).toBe(200);
  });
  it('posts nothing for an imported invoice, whose sale is in the old books', async () => {
    const inv = { ...issue(draft(), [], '2026-12-01'), importedFrom: 'Xero' };
    await db.invoices.put(inv);
    await voidInvoice(inv.id);
    expect(await vat()).toMatchObject({ box1: 0, box6: 0 });
    expect(await db.journalEntries.count()).toBe(0);
  });
  it('works for invoices issued before this version', async () => {
    const inv = issue(draft(), [], '2026-12-01');
    await db.invoices.put(inv);
    await db.journalEntries.bulkAdd(postingsForIssue(inv) as any);
    await voidInvoice(inv.id, '2026-12-05');
    expect((await vat()).box1).toBe(0);
  });
});

describe('credit notes', () => {
  it('come off what is owed, oldest first, without counting as money received', async () => {
    const c = await addContact();
    const old = await issueInvoice(draft({ contactId: c.id }, 100), { today: '2026-11-01' });
    const recent = await issueInvoice(draft({ contactId: c.id }, 100), { today: '2026-12-01' });
    const before = await db.journalEntries.count();
    const { changed, left } = await creditInvoices(c, 150, 'CRN-1');
    expect(changed.map((i) => [i.id, i.status])).toEqual([[old.id, 'paid'], [recent.id, 'part_paid']]);
    expect(left).toBe(0);
    expect(invoiceTotals((await db.invoices.get(recent.id))!).balance).toBe(90);
    expect(await db.journalEntries.count()).toBe(before);
    const inv = (await db.invoices.get(recent.id))!;
    expect(postingsForPayment(inv, inv.payments.find((p) => p.method === CREDIT_METHOD)!, 'cash')).toEqual([]);
  });
});

describe('reminders', () => {
  const rules = DEFAULT_REMINDERS;
  it('are not sent to someone who has just paid, and never undo the payment', async () => {
    const inv = await issueInvoice(draft({ termsDays: 0 }), { today: '2026-10-01' });
    const claim = (await claimReminder(inv.id, rules, '2026-12-23'))!;
    await payInvoice(inv.id, pay(1200)); // recorded while the email was sending, which then failed
    await releaseReminder(claim);
    expect(await db.invoices.get(inv.id)).toMatchObject({ status: 'paid', reminders: [] });
    expect(await claimReminder(inv.id, rules, '2026-12-23')).toBeNull();
  });
  it('go once when two tabs try together', async () => {
    const inv = await issueInvoice(draft({ termsDays: 0 }), { today: '2026-10-01' });
    const got = await Promise.all([claimReminder(inv.id, rules, '2026-12-23'), claimReminder(inv.id, rules, '2026-12-23')]);
    expect(got.filter(Boolean)).toHaveLength(1);
  });
  it('skip an invoice paid part-way through an automatic run', async () => {
    const first = await issueInvoice(draft({ id: 'a', termsDays: 0 }), { today: '2026-10-01' });
    const second = await issueInvoice(draft({ id: 'b', termsDays: 0 }), { today: '2026-10-01' });
    vi.resetModules();
    const sent: string[] = [];
    vi.doMock('../packages/storage/src/invoicePdf', () => ({ invoicePdf: async () => new Uint8Array(1), invoiceFileName: () => 'x.pdf' }));
    vi.doMock('../packages/storage/src/invoiceSettings', () => ({ loadInvoiceSettings: async () => ({ autoSendReminders: true, reminders: rules, company: { name: 'C' } }) }));
    vi.doMock('../packages/storage/src/mailer', () => ({ mailStatus: async () => ({ canSend: true }), sendMail: async (m: any) => { sent.push(m.subject); if (sent.length === 1) await payInvoice(second.id, pay(1200)); } }));
    const { sendDueReminders } = await import('../packages/storage/src/invoiceChaser');
    expect(await sendDueReminders(new Date('2026-12-23T12:00:00Z'))).toEqual({ sent: 1, failed: 0 });
    expect(sent[0]).toContain(first.number);
    expect(await db.invoices.get(second.id)).toMatchObject({ status: 'paid', reminders: [] });
    for (const m of ['invoicePdf', 'invoiceSettings', 'mailer']) vi.doUnmock(`../packages/storage/src/${m}`);
  });
});

describe('bank lines', () => {
  it.each([
    ['23/12/2026', '2026-12-23'], ['3/1/26', '2026-01-03'], ['23-12-2026', '2026-12-23'], ['2026-12-23', '2026-12-23'], ['2026-12-23T10:00:00Z', '2026-12-23'],
    ['23 Dec 2026', '2026-12-23'], ['1st December 2026', '2026-12-01'], ['23-Dec-26', '2026-12-23'], ['20261223120000', '2026-12-23'], ['23/12/2026 09:15', '2026-12-23'],
    ['31/02/2026', ''], ['12/23/2026', ''], ['tomorrow', ''], ['', ''],
  ])('reads the date %s', (given, iso) => expect(toIsoDate(given)).toBe(iso));
  it('with UK dates are counted in the VAT period, including ones already saved', () => {
    expect(parseBankCsv('Date,Description,Amount\n23/12/2026,ACME,120.00')[0].date).toBe('2026-12-23');
    const saved = postingsForBankLine({ date: '23/12/2026', description: 'x', amount: 120, type: 'CREDIT' }, 'standard', 'R');
    expect(computeVatReturn(saved, q4).box1).toBe(20);
    expect(computeVatReturn(saved, { from: '2026-07-01', to: '2026-09-30' }).box1).toBe(0);
  });
  it('with dates that cannot be read are pointed out, not dropped quietly', () => {
    const bad = postingsForBankLine({ date: 'soon', description: 'x', amount: 120, type: 'CREDIT' }, 'standard', 'R');
    expect(computeVatReturn(bad, q4).warnings[0]).toContain("date Biscuit CRM can't read");
  });
  it('are matched to a payment already recorded, including one with an exchange gain', async () => {
    const inv = await issueInvoice(draft({ currency: 'EUR', fxRate: 0.8 }), { today: '2026-12-01' });
    await payInvoice(inv.id, pay(1200, 1000));
    const line = { date: '11/12/2026', description: 'ACME', amount: 1000, type: 'CREDIT' as const };
    expect(findRecordedBankEntries(line, await ledger())).toHaveLength(2);
    expect(findRecordedBankEntries({ ...line, amount: 999 }, await ledger())).toBeNull();
    expect(findRecordedBankEntries({ ...line, date: '2027-02-01' }, await ledger())).toBeNull();
    expect(findRecordedBankEntries({ ...line, type: 'DEBIT' }, await ledger())).toBeNull();
  });
});

describe('statements', () => {
  it('come from both sides of the ledger, and balance', async () => {
    const inv = await issueInvoice(draft(), { today: '2026-12-01' });
    await payInvoice(inv.id, pay(1200));
    await db.journalEntries.bulkAdd(postingsForPurchaseInvoice({ date: '2026-12-02', reference: 'S1', memo: 'Supplier invoice', net: 300, code: 'standard' }));
    await db.journalEntries.add({ entryDate: '2026-12-01', reference: 'OPENING', memo: '', debitAccount: ACCOUNTS.bank, creditAccount: '3999 Opening Balance Adjustments', amount: 50, reconciled: true, createdAt: '' });
    const s = ledgerStatements(await ledger());
    expect(s).toMatchObject({ revenue: 1000, cogs: 300, netProfit: 700, assets: 1250, liabilities: 500, netAssets: 750, equity: 50, shareholdersFunds: 750 });
  });
});

it('reclaims the VAT a supplier actually charged', () => {
  const e = postingsForPurchaseInvoice({ date: '2026-12-01', reference: 'S', memo: '', net: 100, vat: 5, code: 'reduced' });
  expect(computeVatReturn(e, q4)).toMatchObject({ box4: 5, box7: 100 });
});
