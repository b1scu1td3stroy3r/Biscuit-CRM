import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { checkedIn, HealthRecords, mightLeave } from '../packages/storage/src/customerHealth';
import { db } from '../packages/storage/src/db';

const T = '2026-12-30', ago = (d: number) => new Date(Date.parse(`${T}T00:00:00Z`) - d * 86_400_000).toISOString().slice(0, 10);
let n = 0;
const inv = (days: number, net = 100, o: any = {}): any => ({ id: `i${++n}`, number: `N${n}`, contactId: 1, customerName: 'C', issueDate: ago(days), dueDate: ago(days - 14), status: 'paid', fxRate: 1, currency: 'GBP', payments: [], lines: [{ quantity: 1, unitPrice: net, vatCode: 'zero' }], ...o });
const run = (o: Partial<HealthRecords>) => mightLeave({ contacts: [{ id: 1, name: 'Pat' }] as any, invoices: [], quotes: [], tickets: [], invites: [], answers: [], contracts: [], today: T, money: true, ...o });
const signs = (o: Partial<HealthRecords>) => run(o).flatMap((r) => r.signs.map((s) => `${s.bad ? '!' : ''}${s.text}`));
const ticket = (days: number, o: any = {}): any => ({ id: `t${++n}`, contactId: 1, type: 'Complaint', status: 'Open', openedAt: ago(days), ...o });

describe('customers who might leave', () => {
  it('goes by how often they usually buy', () => {
    const every30 = (last: number) => [inv(last), inv(last + 30), inv(last + 60)];
    expect(signs({ invoices: every30(52) })).toEqual([]); expect(signs({ invoices: every30(53) })).toEqual(['8 weeks since they last bought. It’s usually about 4 weeks']);
    expect(signs({ invoices: every30(90) })[0]).toMatch(/^!3 months/); expect(signs({ invoices: [inv(200), inv(230)] })).toEqual([]);
    expect(signs({ invoices: [inv(200, 100, { id: 'rec-1' }), inv(230, 100, { id: 'rec-2' }), inv(260, 100, { id: 'rec-3' })] })).toEqual([]);
  });
  it('says nothing about money to somebody who can’t see it', () => {
    const invoices = [inv(5, 100), inv(10, 100), inv(190, 900), inv(200, 900), inv(60, 10, { status: 'sent', dueDate: ago(40) })];
    expect(signs({ invoices })).toEqual([expect.stringMatching(/^Spending is down 88%/), 'An invoice is 40 days overdue']); expect(run({ invoices })[0].year).toBe(2010);
    expect(run({ invoices, money: false })).toEqual([]);
  });
  it('listens to complaints, low scores and notice', () => {
    const one = [inv(5)], invites = [{ id: 'a', contactId: 1 }] as any, answer = (o: any = {}) => [{ id: 'a', score: 2, receivedAt: ago(5), ...o }] as any;
    expect(signs({ invoices: one, tickets: [ticket(5)] })).toEqual(['A complaint is still open']); expect(signs({ invoices: one, tickets: [ticket(5), ticket(80, { status: 'Resolved' })] })).toEqual(['!2 complaints in the last 90 days']); expect(signs({ invoices: one, tickets: [ticket(5, { status: 'Resolved' }), ticket(5, { type: 'General' })] })).toEqual([]);
    expect(signs({ invoices: one, invites, answers: answer() })).toEqual(['!Gave you 2 out of 5']); expect(signs({ invoices: one, invites, answers: answer({ handled: true }) })).toEqual(['Gave you 2 out of 5, and it’s been followed up']); expect(signs({ invoices: one, invites, answers: answer({ score: 3 }) })).toEqual([]);
    const c = { id: 'c', side: 'customer', contactId: 1, title: 'Cleaning', status: 'signed', start: ago(300), end: '2027-01-29' } as any;
    expect(signs({ contracts: [c] })).toEqual(['Nothing’s agreed after Cleaning, which ends in 30 days']); expect(signs({ contracts: [{ ...c, ending: { on: T, by: 'them', lastDay: '2027-01-29' } }] })[0]).toMatch(/^!They’ve given notice/); expect(signs({ contracts: [{ ...c, side: 'supplier' }] })).toEqual([]);
  });
  it('leaves out people who’ve never bought, and anyone just spoken to', async () => {
    expect(run({ tickets: [ticket(1), ticket(2)] })).toEqual([]);
    const o = { invoices: [inv(5)], tickets: [ticket(1)] }; expect(run({ ...o, contacts: [{ id: 1, name: 'P', checkedIn: { at: ago(29) } }] as any })).toEqual([]); expect(run({ ...o, contacts: [{ id: 1, name: 'P', checkedIn: { at: ago(30) } }] as any })).toHaveLength(1);
    await db.contacts.clear(); await db.contacts.add({ id: 1, name: 'P', internalNotes: 'Old' } as any); await expect(checkedIn(1, 'Ann', ' ')).rejects.toThrow('how it went');
    await checkedIn(1, 'Ann', 'All fine'); expect(await db.contacts.get(1)).toMatchObject({ checkedIn: { by: 'Ann', note: 'All fine' }, internalNotes: expect.stringMatching(/^\[CHECKED IN .*Ann\] All fine\nOld$/) });
  });
  it('puts the worst and the biggest first', () => {
    const contacts = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }] as any, invoices = [inv(5, 10), inv(5, 99, { contactId: 2 }), inv(5, 1, { contactId: 3 })];
    expect(run({ contacts, invoices, tickets: [ticket(1), ticket(1, { contactId: 2 }), ticket(1, { contactId: 3 }), ticket(2, { contactId: 3 })] }).map((r) => [r.contact.id, r.level])).toEqual([[3, 'risk'], [2, 'watch'], [1, 'watch']]);
  });
});
