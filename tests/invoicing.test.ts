import { describe, it, expect } from 'vitest';
import { invoiceGaps, lateInvoiceNote,
  Invoice, addDays, agedDebtors, canTakeOrder, creditStatus, daysOverdue, displayStatus, draftFromDeal, invoiceProblems, invoiceTotals,
  issue, newDraft, nextInvoiceNumber, postingsForIssue, postingsForPayment, recordPayment, reminderDue, reminderEmail, DEFAULT_REMINDERS, FX_ACCOUNT,
} from '../packages/storage/src/invoicing';
import { invoicePdf } from '../packages/storage/src/invoicePdf';
import { buildMime, isEmail, mailtoLink } from '../packages/storage/src/mailer';
import { parseRate } from '../lib/fx';
import { googleHasMail, microsoftHasMail } from '../lib/mailScope';

const company = { name: 'Biscuit Test Ltd', address: '1 High St\nAnytown', vatNumber: 'GB123456789', sortCode: '12-34-56', accountNumber: '12345678', bankName: 'Test Bank' };

function draft(p: Partial<Invoice> = {}): Invoice {
  return { ...newDraft({ customerName: 'Acme Ltd', customerEmail: 'ap@acme.co.uk', contactId: 7, lines: [{ description: 'Widgets', quantity: 10, unitPrice: 12.5, vatCode: 'standard' }] }), ...p };
}

describe('totals', () => {
  it('adds VAT per rate and rounds to the penny', () => {
    const t = invoiceTotals(draft({ lines: [
      { description: 'A', quantity: 3, unitPrice: 0.333, vatCode: 'standard' },
      { description: 'B', quantity: 1, unitPrice: 10, vatCode: 'reduced' },
      { description: 'C', quantity: 1, unitPrice: 5, vatCode: 'zero' },
    ] }));
    expect(t.net).toBe(16);
    expect(t.vat).toBe(0.7);
    expect(t.gross).toBe(16.7);
    expect(t.byVat.map(g => g.code).sort()).toEqual(['reduced', 'standard', 'zero']);
  });
  it('shows sterling for foreign currency', () => {
    const t = invoiceTotals(draft({ currency: 'EUR', fxRate: 0.85 }));
    expect(t.gross).toBe(150);
    expect(t.vatGBP).toBe(21.25);
    expect(t.grossGBP).toBe(127.5);
  });
});

describe('numbering and issuing', () => {
  it('runs a gap-free sequence and ignores drafts', () => {
    expect(nextInvoiceNumber([])).toBe('INV-0001');
    expect(nextInvoiceNumber([{ number: 'INV-0009', status: 'paid' }, { number: 'INV-0012', status: 'void' }, { number: 'INV-0099', status: 'draft' }])).toBe('INV-0013');
    expect(nextInvoiceNumber([{ number: 'ACME-0004', status: 'issued' }], 'ACME')).toBe('ACME-0005');
  });
  it('issues with dates and refuses incomplete invoices', () => {
    const done = issue(draft({ termsDays: 14 }), [], '2026-12-01');
    expect(done).toMatchObject({ number: 'INV-0001', status: 'issued', issueDate: '2026-12-01', dueDate: '2026-12-15' });
    expect(() => issue(draft({ customerEmail: 'nope' }), [], '2026-12-01')).toThrow('valid customer email');
    expect(invoiceProblems(draft({ currency: 'USD', fxRate: 0 }))).toContain('Enter the USD to GBP rate.');
  });
  it('drafts from a deal', () => {
    const d = draftFromDeal({ id: 3, syncId: 'c-3', name: 'Jo', company: 'Jo Co', email: 'jo@co.uk', dealValue: 999, leadSource: 'Spring campaign' }, 7);
    expect(d).toMatchObject({ contactId: 3, contactSyncId: 'c-3', customerName: 'Jo Co', termsDays: 7, source: 'Spring campaign' });
    expect(invoiceTotals(d).net).toBe(999);
  });
});

describe('ledger', () => {
  it('posts the sale in GBP at the invoice rate', () => {
    const inv = issue(draft({ currency: 'EUR', fxRate: 0.8 }), [], '2026-12-01');
    const e = postingsForIssue(inv);
    expect(e.reduce((a: number, x: any) => a + x.amount, 0)).toBeCloseTo(120); // 150 EUR gross × 0.8
  });
  it('records exchange gains and losses on payment', () => {
    const inv = issue(draft({ currency: 'EUR', fxRate: 0.8 }), [], '2026-12-01');
    const paid = recordPayment(inv, { date: '2026-12-10', amount: 150, amountGBP: 123, method: 'Bank transfer' });
    expect(paid.status).toBe('paid');
    const gain = postingsForPayment(paid, paid.payments[0], 'invoice') as any[];
    expect(gain.find(x => x.creditAccount === FX_ACCOUNT)?.amount).toBe(3);
    const lossInv = recordPayment(inv, { date: '2026-12-10', amount: 150, amountGBP: 118, method: 'x' });
    const loss = postingsForPayment(lossInv, lossInv.payments[0], 'invoice') as any[];
    expect(loss.find(x => x.debitAccount === FX_ACCOUNT)?.amount).toBe(2);
  });
  it('recognises VAT at payment on cash basis', () => {
    const inv = issue(draft(), [], '2026-12-01');
    const half = recordPayment(inv, { date: '2026-12-05', amount: 75, amountGBP: 75, method: 'x' });
    expect(half.status).toBe('part_paid');
    const e = postingsForPayment(half, half.payments[0], 'cash') as any[];
    expect(e.find(x => x.creditAccount.includes('Output'))?.amount).toBe(12.5);
  });
  it('refuses overpayment', () => {
    const inv = issue(draft(), [], '2026-12-01');
    expect(() => recordPayment(inv, { date: '2026-12-05', amount: 151, amountGBP: 151, method: 'x' })).toThrow('more than');
  });
});

describe('reminders', () => {
  const inv = issue(draft({ termsDays: 30 }), [], '2026-11-01'); // due 2026-12-01
  it('picks the right stage', () => {
    expect(reminderDue(inv, DEFAULT_REMINDERS, '2026-11-20')).toBeNull();
    expect(reminderDue(inv, DEFAULT_REMINDERS, '2026-11-28')).toBe('due_soon');
    expect(reminderDue(inv, DEFAULT_REMINDERS, '2026-12-02')).toBe('overdue_1');
    expect(reminderDue(inv, DEFAULT_REMINDERS, '2027-01-05')).toBe('final');
  });
  it('never repeats or goes backwards', () => {
    const sent = { ...inv, reminders: [{ stage: 'overdue_2' as const, sentAt: '', to: '' }] };
    expect(reminderDue(sent, DEFAULT_REMINDERS, '2026-12-20')).toBeNull();
    expect(reminderDue(sent, DEFAULT_REMINDERS, '2027-01-01')).toBe('final');
  });
  it('stops once paid', () => {
    const paid = recordPayment(inv, { date: '2026-12-01', amount: 150, amountGBP: 150, method: 'x' });
    expect(reminderDue(paid, DEFAULT_REMINDERS, '2027-01-05')).toBeNull();
    expect(displayStatus(paid, '2027-01-05')).toBe('paid');
  });
  it('writes a clear email', () => {
    const e = reminderEmail(inv, 'overdue_2', company, '2026-12-20');
    expect(e.subject).toContain('19 days overdue');
    expect(e.text).toContain('sort code 12-34-56');
  });
});

describe('credit holds', () => {
  const policy = { holdAfterDaysOverdue: 30 };
  const late = issue(draft({ termsDays: 0 }), [], '2026-10-01');
  it('holds after the overdue limit', () => {
    expect(daysOverdue(late, '2026-11-15')).toBe(45);
    const s = creditStatus({ id: 7 }, [late], policy, '2026-11-15');
    expect(s.onHold).toBe(true);
    expect(s.reasons[0]).toContain('45 days overdue');
  });
  it('enforces credit limits including the new order', () => {
    const ok = issue(draft({ termsDays: 30 }), [], '2026-12-01');
    expect(canTakeOrder({ id: 7, creditLimit: 200 }, [ok], policy, '2026-12-02', 10).ok).toBe(true);
    expect(canTakeOrder({ id: 7, creditLimit: 200 }, [ok], policy, '2026-12-02', 100).ok).toBe(false);
  });
  it('a manager release lifts automatic holds until a date', () => {
    expect(creditStatus({ id: 7, creditReleaseUntil: '2026-11-30' }, [late], policy, '2026-11-15').onHold).toBe(false);
    expect(creditStatus({ id: 7, creditReleaseUntil: '2026-11-30', creditHold: true }, [late], policy, '2026-11-15').onHold).toBe(true);
  });
  it('matches customers by sync ID across devices', () => {
    const synced = { ...late, contactId: 99, contactSyncId: 'abc' };
    expect(creditStatus({ id: 7, syncId: 'abc' }, [synced], policy, '2026-11-15').onHold).toBe(true);
  });
  it('ages debtors in GBP', () => {
    const eur = issue(draft({ currency: 'EUR', fxRate: 0.8, termsDays: 0 }), [], '2026-12-01');
    const a = agedDebtors([late, eur], '2026-12-15');
    expect(a.total).toBe(270);
    expect(a.d61_90).toBe(150);
    expect(a.d1_30).toBe(120);
  });
});

describe('what a UK invoice must show', () => {
  const pdfText = async (inv: any, co: any) => {
    // pdf-lib writes text as hex strings in compressed streams.
    const bytes = await invoicePdf(inv, co); const { inflateSync } = await import('node:zlib');
    const raw = Buffer.from(bytes); let out = '';
    for (let i = raw.indexOf('stream\n'); i >= 0; i = raw.indexOf('stream\n', i + 7)) {
      if (raw.subarray(i - 3, i).toString() === 'end') continue;
      try { out += inflateSync(raw.subarray(i + 7)).toString('latin1'); } catch { /* not compressed text */ }
    }
    return [...out.matchAll(/<([0-9A-F]+)> Tj/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('|');
  };
  it('the supply date, which is the invoice date unless you say otherwise', async () => {
    expect(issue(draft(), [], '2026-12-26').supplyDate).toBe('2026-12-26');
    const inv = issue(draft({ supplyDate: '2026-12-20' }), [], '2026-12-26');
    expect(inv.supplyDate).toBe('2026-12-20');
    const text = await pdfText(inv, company);
    expect(text).toContain('Supply date|20 December 2026');
    // One issued before Biscuit kept it doesn't claim a date nobody gave.
    expect(await pdfText({ ...inv, supplyDate: undefined }, company)).not.toContain('Supply date');
  });
  it('no VAT column at all for a business that isn’t registered', async () => {
    const plain = issue(draft({ lines: [{ description: 'Garden plan', quantity: 1, unitPrice: 300, vatCode: 'outside_scope' }] }), [], '2026-12-26');
    const text = await pdfText(plain, { ...company, vatNumber: '' });
    expect(text).toContain('Garden plan');
    expect(text).not.toMatch(/VAT|0%/);
    expect(await pdfText(plain, { ...company, vatNumber: 'GB123456789' })).toContain('VAT');
  });
  it('says what’s missing', () => {
    expect(invoiceGaps({ billingAddress: ' ' }, { name: 'Shah Garden Design' })).toEqual(['your address', 'your email or phone number', 'the customer’s address']);
    expect(invoiceGaps({ billingAddress: '2 Low St' }, { name: 'A', address: '1 High St', phone: '01632 960000' })).toEqual([]);
  });
  it('warns when VAT may belong to an earlier period', () => {
    const late = draft({ supplyDate: '2026-12-01' });
    expect(lateInvoiceNote(late, { vatNumber: 'GB1' }, '2026-12-15')).toBeNull();
    expect(lateInvoiceNote(late, { vatNumber: 'GB1' }, '2026-12-16')).toMatch(/14 days/);
    expect(lateInvoiceNote(late, {}, '2026-12-31')).toBeNull();
  });
});

describe('PDF', () => {
  it('makes a real PDF, including foreign currency and odd characters', async () => {
    const inv = issue(draft({ currency: 'EUR', fxRate: 0.85, notes: 'Thanks — “quotes” & ₹ symbol', lines: Array.from({ length: 40 }, (_, i) => ({ description: `Line ${i} with a long description that needs to wrap onto another line in the table`, quantity: 1, unitPrice: 1, vatCode: 'standard' as const })) }), [], '2026-12-01');
    const bytes = await invoicePdf(inv, company);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2000);
  });
});

describe('mail', () => {
  it('builds MIME with attachment and encoded subject', () => {
    const m = buildMime({ to: ['a@b.co'], subject: 'Invoice £100', text: 'Hi', attachments: [{ filename: 'x.pdf', contentType: 'application/pdf', data: new Uint8Array([1, 2, 3]) }] }, 'seed');
    expect(m).toContain('Subject: =?UTF-8?B?');
    expect(m).toContain('filename="x.pdf"');
    expect(m).toContain('AQID');
  });
  it('rejects bad addresses and header injection', () => {
    expect(() => buildMime({ to: ['bad'], subject: 's', text: 't' })).toThrow('not an email');
    expect(() => buildMime({ to: ['a@b.co'], subject: 's', text: 't', headers: { 'X-A': 'x\r\nBcc: evil@x.com' } })).toThrow('Invalid');
    expect(isEmail('a@b.co')).toBe(true);
  });
  it('mailto keeps spaces readable', () => {
    expect(mailtoLink({ to: ['a@b.co'], subject: 'Invoice 1', text: 'Hello there' })).toBe('mailto:a@b.co?subject=Invoice%201&body=Hello%20there');
  });
  it('detects granted send scopes', () => {
    expect(googleHasMail('openid https://www.googleapis.com/auth/gmail.send')).toBe(true);
    expect(googleHasMail('openid email')).toBe(false);
    expect(microsoftHasMail('openid https://graph.microsoft.com/Mail.Send User.Read')).toBe(true);
    expect(microsoftHasMail('User.Read')).toBe(false);
  });
});

describe('fx', () => {
  it('reads both answer shapes', () => {
    expect(parseRate([{ date: '2026-12-22', base: 'EUR', quote: 'GBP', rate: 0.84 }], 'EUR')).toBe(0.84);
    expect(parseRate({ rates: { GBP: 0.79 } }, 'USD')).toBe(0.79);
    expect(parseRate({ rates: {} }, 'USD')).toBeNull();
  });
});

it('addDays crosses months', () => {
  expect(addDays('2026-12-25', 10)).toBe('2027-01-04');
});
