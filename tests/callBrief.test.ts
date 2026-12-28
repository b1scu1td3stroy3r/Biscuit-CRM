import { describe, expect, it } from 'vitest';
import { BriefRecords, callBrief, Sees } from '../packages/storage/src/callBrief';

const today = '2026-12-29';
const all: Sees = { money: true, quotes: true, jobs: true };
const jo: any = { id: 1, name: 'Jo', company: 'Cafe', email: 'jo@x.test', stage: 'Lead', accountManager: 'Ann', createdAt: '2026-12-19T09:00:00Z', leadSource: 'Website' };
const none = (p: any = {}): BriefRecords => ({ enquiries: [], tickets: [], responses: [], invites: [], portal: [], contacts: [], calls: [], quotes: [], invoices: [], jobs: [], tasks: [], deals: [], reviews: [], competitors: [], ...p });
const brief = (p: any = {}, c: any = {}, sees = all) => callBrief({ ...jo, ...c }, none(p), sees, today);
const line = { description: 'x', quantity: 1, unitPrice: 100, vatCode: 'standard', discountPct: 0 };
const quote = (p: any = {}) => ({ id: 'q', number: 'Q-0001', contactId: 1, status: 'sent', sentAt: '2026-12-22T09:00:00Z', validUntil: '2027-01-20', depositPct: 0, lines: [line], ...p });
const invoice = (p: any = {}) => ({ id: 'i', contactId: 1, status: 'issued', dueDate: '2026-12-09', issueDate: '2026-11-09', fxRate: 1, payments: [], lines: [line], ...p });
const call = (day: string, p: any = {}) => ({ contactId: 1, timestamp: `2026-12-${day}T10:00:00Z`, direction: 'Outbound', outcome: 'Spoke with DM', callerName: 'Ann', ...p });
const review = (p: any = {}) => ({ id: 'r', contactId: 1, at: '2026-12-28T10:00:00Z', actions: [], marks: [], ...p });

describe('before you ring', () => {
  it('says who they are, and what to ask someone new', () => {
    const b = brief();
    expect(b.who).toBe('Hasn’t bought yet, added 10 days ago, with Ann, came from Website');
    expect([b.careful, b.open, b.past, b.promised]).toEqual([[], [], [], { us: [], them: [] }]);
    expect(b.ask).toEqual(['What’s made you look at this now?']);
    expect(brief({}, { email: '', stage: 'Sales', accountManager: '' })).toMatchObject({ who: expect.stringMatching(/^Customer, .*nobody looks after them/), ask: [expect.stringMatching(/email address/)] });
  });
  it('puts their problems before anything to sell', () => {
    const b = brief({ tickets: [{ id: 't', contactId: 1, ticketNumber: 'T-1', type: 'Complaint', status: 'Open', openedAt: '2026-12-27T09:00:00Z', description: 'Arrived broken' }, { id: 'u', contactId: 1, status: 'Resolved', openedAt: '2026-12-01T09:00:00Z' }], invoices: [invoice(), invoice({ id: 'k', dueDate: '2026-12-28' }), invoice({ id: 'l', status: 'draft' })], invites: [{ id: 's', contactId: 1 }], responses: [{ id: 's', score: 1, answers: [], receivedAt: '2026-12-20T09:00:00Z' }, { id: 'z', score: 1, answers: [], receivedAt: '2026-12-20T09:00:00Z' }], quotes: [quote()] });
    expect(b.careful).toEqual(['Open complaint T-1, 2 days ago: Arrived broken', 'Scored you 1 out of 5, and nobody’s followed it up', 'Owes £240.00 that’s overdue, the oldest by 20 days']);
    expect(b.ask[0]).toMatch(/sorted out/);
  });
  it('keeps back what someone has no screen for', () => {
    const p = { invoices: [invoice()], quotes: [quote()], jobs: [{ contactId: 1, status: 'booked', date: today, title: 'Fit it' }], deals: [{ contactId: 1, state: 'open', title: 'Renewal', value: 500 }] };
    expect(JSON.stringify(brief(p, { creditHold: true }))).toMatch(/£120.*hold.*Q-0001.*£500.*Fit it/);
    const b = brief(p, { creditHold: true }, { money: false, quotes: false, jobs: false });
    expect(b.careful).toEqual([]);
    expect(b.open).toEqual(['Renewal']);
    expect(JSON.stringify(b)).not.toMatch(/£|Q-0001|Fit it|hold/);
  });
  it('lists what was promised once, as a task or in their words', () => {
    const b = brief({
      reviews: [review({ id: 'old', at: '2026-12-01T10:00:00Z', actions: [{ by: 'us', text: 'I’ll do an old thing' }] }), review({ actions: [{ by: 'us', text: 'I’ll send the brochure' }, { by: 'us', text: 'I’ll book it', taskId: 'k1' }, { by: 'us', text: 'I’ll measure up', taskId: 'k2' }, { by: 'them', text: 'I’ll ask my partner' }] })],
      tasks: [{ id: 'k1', title: 'Book the survey', status: 'Backlog', dueDate: '2026-12-28', assignee: 'Ann' }, { id: 'k2', title: 'Measure', status: 'Done' }, { id: 'k3', title: 'Send a quote to Jo (Cafe)', status: 'Backlog', dueDate: '2027-01-04', assignee: '' }, { id: 'k4', title: 'Call back Billy Jo (Cafe)', status: 'Backlog' }, { id: 'k5', title: 'Call back Sam', status: 'Backlog' }],
    });
    expect(b.promised).toEqual({ us: ['Book the survey, was due 28/12/2026 (Ann)', 'Send a quote to Jo (Cafe), due 04/01/2027', 'I’ll send the brochure'], them: ['I’ll ask my partner'] });
  });
  it('asks about what worried them, and never what they’ve been asked before', () => {
    const b = brief({ calls: [call('28', { risks: ['price', 'decider', 'constructor'] })], reviews: [review({ marks: [{ id: 'needs', result: 'yes' }, { id: 'budget', result: 'no' }, { id: 'decision', result: 'yes' }] })] });
    expect(b.careful).toEqual(['On your last call, yesterday: worried about price, someone else decides']);
    expect(b.ask).toEqual(['Is it the price itself, or whether it’s worth it?', 'Besides you, who else needs to be happy with this?', 'Have you got a figure in mind for this?']);
  });
  it('notices calls that aren’t getting through, up to the last time they spoke', () => {
    const out = (d: string) => call(d, { outcome: 'Left Voicemail' });
    expect(brief({ calls: [out('28'), out('27'), out('26'), call('20'), out('19')] }).careful).toEqual(['3 calls in a row without getting through. Try another time of day, or email']);
    expect(brief({ calls: [out('28'), out('27'), call('26'), out('19')] }).careful).toEqual([]);
  });
  it('says what’s open, what to say about a rival, and what happened last', () => {
    const b = brief({ quotes: [quote(), quote({ number: 'Q-0002', validUntil: '2026-12-20' }), quote({ number: 'Q-3', status: 'accepted' }), quote({ number: 'Q-4', status: 'accepted', convertedTo: { kind: 'job', ref: 'x' } })], competitors: [{ id: 'c', name: 'Acme', notes: 'We’re local' }], calls: [call('28', { notes: 'Liked it' })] }, { rivals: ['acme', 'Other'] });
    expect(b.open).toEqual(['Quote Q-0001, £100.00 before VAT, sent 7 days ago, good until 20/01/2027', 'Quote Q-0002, £100.00 before VAT, ran out on 20/12/2026 with no answer', 'Said yes to Q-3, and it isn’t an order, job or invoice yet']);
    expect(b.careful).toEqual(['Also talking to acme: We’re local', 'Also talking to Other']);
    expect(b.past).toEqual([{ at: '2026-12-28T10:00:00Z', what: 'Ann rang, spoke', text: 'Liked it' }]);
  });
  it('includes a call added from a transcript, but not one that’s in the call log twice', () => {
    const b = brief({ calls: [call('20')], reviews: [review({ employeeName: 'Ann', summary: 'Wants two', callLogId: undefined }), review({ id: 'b', at: '2026-12-20T10:00:00Z', callLogId: 4, summary: 'Same call' })] });
    expect(b.past.map((p) => p.what)).toEqual(['Call with Ann', 'Ann rang, spoke']);
  });
  it('never mixes in another customer', () => {
    const other = { contactId: 2 };
    expect(brief({ quotes: [quote(other)], calls: [call('28', { ...other, risks: ['price'] })], reviews: [review({ ...other, actions: [{ by: 'us', text: 'I’ll send it' }] })], invoices: [invoice(other)], tickets: [{ ...other, status: 'Open', openedAt: '2026-12-27T09:00:00Z', description: 'x' }] })).toEqual(brief());
  });
});
