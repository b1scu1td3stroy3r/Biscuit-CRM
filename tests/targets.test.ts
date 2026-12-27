import { describe, expect, it } from 'vitest';
import { achieved, METRICS, paceOf, period, progress, salesWon, targetFor, targetsOn, TargetRecords } from '../packages/storage/src/targets';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { newDraft } from '../packages/storage/src/invoicing';

const TODAY = '2026-12-16'; // a Wednesday
const WEEK = [1, 2, 3, 4, 5], none = new Set<string>();
const people = [
  { id: 1, name: 'Rita', department: 'Sales' }, { id: 2, name: 'Mo', department: 'Sales' }, { id: 3, name: 'Cal', department: 'Customer Services' }, { id: 4, name: 'Olu', department: 'MD' },
] as any[];
const contact = (id: number, o = {}) => ({ id, name: `C${id}`, stage: 'Lead', accountManager: 'Rita', ...o }) as any;
const quote = (id: string, o = {}) => ({ id, status: 'accepted', contactId: 1, createdBy: 'Mo', decidedOn: '2026-12-10', sentAt: '2026-12-05T10:00:00Z', createdAt: '2026-12-04T10:00:00Z', updatedAt: '2026-12-10T10:00:00Z', depositPct: 0, lines: [{ description: 'x', quantity: 2, unitPrice: 50, discountPct: 0, vatCode: 'standard' }], ...o }) as any;
const order = (n: string, o = {}) => ({ orderNumber: n, status: 'Ready for Picking', contactId: 1, recordedAt: '2026-12-11T10:00:00Z', lineValues: [{ quantity: 3, unitPrice: 20 }], ...o }) as any;
const invoice = (id: string, o = {}) => ({ ...newDraft({ customerName: 'x', customerEmail: '', contactId: 1, lines: [{ description: 'x', quantity: 1, unitPrice: 40, vatCode: 'standard' }] }), id, status: 'sent', issueDate: '2026-12-12', ...o }) as any;
const recs = (o: Partial<TargetRecords> = {}): TargetRecords => ({ quotes: [], orders: [], invoices: [], jobs: [], contacts: [contact(1)], calls: [], tickets: [], itTickets: [], people, ...o });
const target = (o = {}) => ({ id: 1, targetScope: 'Team', department: 'Sales', horizon: 'Monthly', metric: 'deals_closed', targetValue: 10, createdAt: '2026-12-01', ...o }) as any;
const count = (k: any, r: TargetRecords) => achieved(k, r, '2026-12-01', '2026-12-31');

describe('what counts as a sale', () => {
  it('never counts a customer for being edited, whatever stage they’re at', () => {
    expect(salesWon(recs({ contacts: [contact(1, { stage: 'Sales', dealValue: 9000, updatedAt: '2026-12-16T09:00:00Z' })] }))).toEqual([]);
  });
  it('counts one sale once, from quote to order to invoice', () => {
    const r = recs({ quotes: [quote('q', { status: 'converted', convertedTo: { kind: 'order', ref: 'O1' } })], orders: [order('O1', { fromQuote: 'Q-1 v1', invoiceId: 'i' })], invoices: [invoice('i')] });
    expect(salesWon(r)).toEqual([{ on: '2026-12-10', value: 100, contactId: 1, who: 'Rita' }]);
    expect(salesWon(recs({ quotes: [quote('q', { status: 'converted', convertedTo: { kind: 'invoice', ref: 'i' } })], invoices: [invoice('i')] }))).toHaveLength(1);
    expect(salesWon(recs({ quotes: [quote('q', { status: 'converted', convertedTo: { kind: 'job', ref: 'J1' } })], jobs: [{ number: 'J1', status: 'done', invoiceId: 'i', quote: {} } as any], invoices: [invoice('i')] }))).toHaveLength(1);
    expect(salesWon(recs({ orders: [order('O2', { invoiceId: 'i' })], invoices: [invoice('i')] }))).toEqual([{ on: '2026-12-11', value: 60, contactId: 1, who: 'Rita' }]);
  });
  it('counts an invoice with no quote or order, but not drafts, voids, imports or repeats', () => {
    expect(salesWon(recs({ invoices: [invoice('a'), invoice('b', { status: 'draft' }), invoice('c', { status: 'void' }), invoice('d', { importedFrom: 'Xero' }), invoice('rec-1-2026-12-01')] })).map((s) => s.value)).toEqual([40]);
  });
  it('drops cancelled orders and jobs, and quotes imported already accepted', () => {
    expect(salesWon(recs({
      quotes: [quote('a', { status: 'converted', convertedTo: { kind: 'order', ref: 'O1' } }), quote('b', { status: 'converted', convertedTo: { kind: 'job', ref: 'J1' } }), quote('c', { sentAt: '2026-12-04T10:00:00Z' }), quote('d', { status: 'declined' })],
      orders: [order('O1', { fromQuote: 'x', status: 'Cancelled' }), order('O2', { status: 'Cancelled' })], jobs: [{ number: 'J1', status: 'cancelled' } as any],
    }))).toEqual([]);
  });
});

describe('periods and pace', () => {
  it('starts a week on Monday and a month on the 1st', () => {
    expect(period('Weekly', '2026-12-20')).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(period('Weekly', '2026-12-21').from).toBe('2026-12-21');
    expect(period('Monthly', '2028-02-10').to).toBe('2028-02-29');
    expect(period('Daily', TODAY)).toEqual({ from: TODAY, to: TODAY });
  });
  it('leaves out weekends and bank holidays', () => {
    expect(paceOf('2026-12-01', '2026-12-31', TODAY, WEEK, new Set(['2026-12-25', '2026-12-28']))).toEqual({ gone: 11, all: 21, left: 10 });
  });
  it('says behind only when finished days say so', () => {
    const sold = (n: number) => recs({ invoices: Array.from({ length: n }, (_, i) => invoice(`i${i}`)) });
    const at = (n: number, today = TODAY) => progress(target(), sold(n), today, WEEK, none);
    expect(at(2)).toMatchObject({ state: 'behind', done: 2, pct: 20 });
    expect(at(6)).toMatchObject({ state: 'on_track' });
    expect(at(6).aDay).toBeCloseTo(4 / 12);
    expect(at(10)).toMatchObject({ state: 'met', pct: 100, aDay: null });
    expect(progress(target({ targetValue: 5 }), recs(), '2026-12-01', WEEK, none).state).toBe('on_track');
    expect(progress(target({ targetValue: 0 }), recs(), TODAY, WEEK, none).state).toBe('unknown');
    // A weekend day has no working days to be behind on.
    expect(progress(target({ horizon: 'Daily' }), recs(), '2026-12-19', WEEK, none)).toMatchObject({ state: 'on_track', aDay: null });
  });
  it('doesn’t count last month', () => { expect(count(target(), recs({ invoices: [invoice('a', { issueDate: '2026-11-30' })] }))).toBe(0); });
});

describe('whose target', () => {
  const call = (callerName: string, o = {}) => ({ callerName, direction: 'Outbound', outcome: 'Spoke with DM', timestamp: '2026-12-15T12:00:00Z', durationSeconds: 60, ...o }) as any;
  it('credits the account manager, or whoever quoted if there isn’t one', () => {
    const r = recs({ contacts: [contact(1), contact(2, { accountManager: '' })], quotes: [quote('a'), quote('b', { contactId: 2 })] });
    const one = (id: number, name: string) => count(target({ targetScope: 'Individual', targetEmployeeId: id, targetEmployeeName: name }), r);
    expect([one(1, 'Rita'), one(2, 'Mo'), one(3, 'Cal'), count(target(), r)]).toEqual([1, 1, 0, 2]);
    expect(count(target({ metric: 'revenue_booked' }), r)).toBe(200);
  });
  it('follows someone whose name has changed', () => {
    expect(count(target({ targetScope: 'Individual', targetEmployeeId: 1, targetEmployeeName: 'Old Name' }), recs({ quotes: [quote('a')] }))).toBe(1);
  });
  it('keeps other departments’ calls out of the sales team’s', () => {
    const r = recs({ calls: [call('Rita'), call('olu'), call('Not on the roster'), call('Cal'), call('Rita', { direction: 'Inbound' }), call('Rita', { outcome: 'Left Voicemail' }), call('Rita', { timestamp: '2026-11-15T12:00:00Z' })] });
    const c = (metric: string, department = 'Sales') => count(target({ metric, department }), r);
    expect([c('calls_logged'), c('outbound_dials'), c('decision_makers_spoken')]).toEqual([5, 4, 3]);
    expect([c('calls_logged', 'Customer Services'), c('calls_logged', 'MD')]).toEqual([1, 6]);
  });
  it('gives tickets to the desk they belong to', () => {
    const r = recs({ tickets: [{ status: 'Resolved', resolvedAt: '2026-12-10T10:00:00Z', assignedTo: 'Cal' }, { status: 'Open' }] as any[], itTickets: [{ status: 'Closed', closedAt: '2026-12-10T10:00:00Z' }] as any[] });
    expect(['Customer Services', 'IT', 'Sales', 'MD'].map((department) => count(target({ metric: 'tickets_resolved', department }), r))).toEqual([1, 1, 0, 2]);
  });
  it('shows someone’s own target before the team’s, and the newest', () => {
    const mine = target({ id: 2, targetScope: 'Individual', targetEmployeeId: 1, targetEmployeeName: 'Rita' }), newer = target({ id: 3, createdAt: '2026-12-09' }), whole = target({ id: 4, department: 'MD' });
    expect(targetFor([target(), mine, newer], 'deals_closed', 'rita', 'Sales')!.id).toBe(2);
    expect(targetFor([target(), mine, newer], 'deals_closed', 'Mo', 'Sales')!.id).toBe(3);
    expect(targetFor([whole], 'deals_closed', 'Mo', 'Sales')!.id).toBe(4);
    expect(targetFor([mine], 'deals_closed', 'Mo', 'Sales')).toBeUndefined();
    expect(targetsOn([target(), mine, whole], people[2]).map((k) => k.id)).toEqual([4]);
  });
  it('says when it can’t count something', () => {
    expect(count(target({ metric: 'slas_met' }), recs())).toBeNull();
    for (const metric of Object.keys(METRICS)) expect(count(target({ metric }), recs())).toBe(0);
  });
  it('is shared with the team', () => {
    expect(SYNCED_TABLES.find((s) => s.table === 'teamKpis')).toMatchObject({ key: 'auto', refs: { targetEmployeeId: { entityType: 'employee' } } });
    expect(ENTITY_LABELS.target).toBe('Target');
  });
});
