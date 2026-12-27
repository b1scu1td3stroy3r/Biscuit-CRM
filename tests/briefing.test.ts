import { beforeEach, describe, expect, it } from 'vitest';
import { briefing, briefingText, cleanLater, isOff, putOff } from '../packages/storage/src/briefing';
import type { Records } from '../packages/storage/src/dashboards';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { cleanBoard, cleanItem, fromColumns } from '../packages/storage/src/workBoards';
import { addItem, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { ruleProblem } from '../packages/storage/src/boardRules';
import { APPS, planApp } from '../packages/storage/src/boardApps';

const today = '2026-05-20', now = Date.parse('2026-05-20T10:00:00Z');
const invoice = (p: any) => ({ id: p.number, number: '1', status: 'issued', customerName: 'Cafe', issueDate: '2026-04-01', dueDate: '2026-06-20', createdAt: today, currency: 'GBP', fxRate: 1, payments: [], reminders: [], lines: [{ description: 'x', quantity: 1, unitPrice: 100, vatCode: 'standard' }], ...p });
const quote = (p: any) => ({ id: p.number, status: 'sent', customerName: 'Cafe', validUntil: '2026-07-01', sentAt: '2026-05-18T09:00:00Z', depositPct: 0, lines: [{ description: 'x', quantity: 1, unitPrice: 100, vatCode: 'standard' }], ...p });
const sam: any = { id: 2, name: 'Sam', status: 'Active' };
const records = (p: any = {}): Records => ({ quotes: [], invoices: [], contacts: [], orders: [], jobs: [], repeats: [], ledger: [], stock: [], tickets: [], boards: [], team: [], leave: [], work: [], pattern: { workDays: [1, 2, 3, 4, 5], hoursPerDay: 8, bankHolidays: new Set() }, ...p } as any);
const ids = (r: Records, money = true) => briefing(r, today, money, now).map((p) => p.id);

describe('what needs attention', () => {
  it('has nothing to say about an empty business', () => { expect(briefing(records(), today, true, now)).toEqual([]); expect(briefingText([], today)).toContain('Nothing.'); });
  it('adds up each late payer in pounds, biggest first', () => {
    const r = records({ invoices: [invoice({ number: 'a', dueDate: '2026-05-19' }), invoice({ number: 'b', dueDate: '2026-04-10' }), invoice({ number: 'c', dueDate: '2026-05-10', customerName: 'Shop', fxRate: 5 }), invoice({ number: 'd' }), invoice({ number: 'e', status: 'draft', createdAt: '2026-05-13T10:00:00Z' }), invoice({ number: 'f', status: 'draft' }), invoice({ number: 'g', status: 'void', dueDate: '2026-01-01' })] });
    const p = briefing(r, today, true, now);
    expect(p.map((x) => x.id)).toEqual(['owed:Shop', 'owed:Cafe', 'drafts']);
    expect([p[0].what, p[1].what, p[1].why]).toEqual(['Shop owes £600', 'Cafe owes £240', '2 invoices are overdue, the oldest by 40 days.']);
    expect([p[0].next, p[1].next]).toEqual(['Ring them and agree a date.', expect.stringMatching(/holding new orders/)]);
  });
  it('finds quotes going cold, and yeses nobody acted on', () => {
    const r = records({ quotes: [quote({ number: 'fresh' }), quote({ number: 'quiet', sentAt: '2026-05-06' }), quote({ number: 'ending', validUntil: '2026-05-25' }), quote({ number: 'short', validUntil: '2026-05-22', sentAt: '2026-05-20' }), quote({ number: 'gone', validUntil: '2026-05-19', sentAt: '2026-01-01' }), quote({ number: 'yes', status: 'accepted', decidedOn: '2026-05-17' }), quote({ number: 'yes2', status: 'accepted', decidedOn: '2026-05-18' }), quote({ number: 'done', status: 'accepted', decidedOn: '2026-05-01', convertedTo: { kind: 'order', ref: 'x' } })] });
    expect(ids(r)).toEqual(['yes:yes', 'ending:ending', 'quiet:quiet']);
  });
  it('keeps money from people who don’t see it', () => {
    const r = records({ ledger: [{ entryDate: '2026-05-01', debitAccount: '5000 Cost of Sales', creditAccount: '1200 Bank Account', amount: 70 }], invoices: [invoice({ number: 'a', dueDate: '2026-05-01' })], quotes: [quote({ number: 'q', sentAt: '2026-05-01' })] });
    expect(ids(r)).toEqual(['bank', 'owed:Cafe', 'quiet:q']); expect(ids(r, false)).toEqual(['quiet:q']);
    expect(briefingText(briefing(r, today, false, now), today)).not.toMatch(/£/);
  });
  it('covers boards, jobs, stock, tickets and people', () => {
    const board = cleanBoard({ id: 'b', scope: 'company', name: 'Vans', fields: [{ id: 't', name: 'MOT', type: 'date', deadline: true }] })!;
    const r = records({
      boards: [{ board, items: [cleanItem({ id: 'v', boardId: 'b', name: 'Transit', values: { t: '2026-05-01' } }, board.fields)!] }],
      jobs: [{ status: 'booked', date: '2026-05-19', customerName: 'Cafe' }, { status: 'done', date: '2026-05-19' }, { status: 'booked', date: today }],
      stock: [{ name: 'Shelf', onHand: 2, reserved: 2, reorderPoint: 2 }, { name: 'Peg', onHand: 1, reserved: 0, reorderPoint: 5 }, { name: 'Fine', onHand: 9, reserved: 0, reorderPoint: 5 }],
      tickets: [{ id: 'old', status: 'New', priority: 'High', customerName: 'Cafe', openedAt: '2026-05-10T10:00:00Z' }, { id: 'new', status: 'New', priority: 'High', customerName: 'Cafe', openedAt: '2026-05-19T10:00:00Z' }, { id: 'ok', status: 'Resolved', openedAt: '2026-01-01' }],
      team: [sam], work: [{ personId: 2, what: 'x', from: 'Task', hours: 60, start: '2026-05-25', due: '2026-05-29' }],
    });
    expect(ids(r)).toEqual(['board:b', 'jobs', 'stock-out', 'ticket:old', 'stock-low', 'load:2']);
  });
  it('puts one off for a week, then it’s back', () => {
    const later = putOff({ old: '2026-05-01' }, 'x', today);
    expect(later).toEqual({ x: '2026-05-27' });
    expect([isOff(later, 'x', '2026-05-26'), isOff(later, 'x', '2026-05-27'), isOff(later, 'constructor', today)]).toEqual([true, false, false]);
    expect([cleanLater([]), cleanLater('x'), cleanLater({ a: 5, b: '2026-05-01' })]).toEqual([{}, {}, { b: '2026-05-01' }]);
  });
});

describe('choices only a manager can make', () => {
  const person = (id: number, name: string, p: any = {}): EmployeeProfile => ({ id, name, role: 'IC', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p });
  const boss = person(1, 'Mia', { department: 'MD', tier: 'Director' }), staff = person(2, 'Sam');
  let n = 0;
  const fields = (tone = '^purple') => fromColumns([['Status', 'status', [`Approved:${tone}`, 'Asked for:grey', 'Done:!green']]], () => `m${++n}`);
  beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...boss }, { ...staff }]); });
  it('refuses staff, records who approved, and never starts an item approved', async () => {
    const b = await saveWorkBoard(boss, { name: 'Repairs', scope: 'company', fields: fields() }), f = b.fields[0], yes = f.options![0].id, i = await addItem(staff, b.id, 'Clutch');
    expect(i.values[f.id]).toBe(f.options![1].id);
    await expect(setItem(staff, i.id, { field: f.id, value: yes })).rejects.toThrow(/Only a manager/);
    await expect(addItem(staff, b.id, 'Sneaky', { [f.id]: yes })).rejects.toThrow(/Only a manager/);
    await setItem(boss, i.id, { field: f.id, value: yes }); await setItem(boss, i.id, { field: f.id, value: yes });
    expect((await db.workComments.toArray()).map((c) => [c.by.name, c.text])).toEqual([['Mia', 'Set Status to Approved.']]);
    await setItem(staff, i.id, { field: f.id, value: f.options![2].id });
    expect(ruleProblem({ when: { kind: 'added' }, then: [{ id: 'a', kind: 'choose', field: f.id, option: yes }] }, b, [{ board: b, items: [] }])).toMatch(/needs a manager/);
  });
  it('can’t be unlocked by the person who made the board', async () => {
    const mine = await saveWorkBoard(staff, { name: 'Mine', scope: 'company', fields: fields('purple') });
    const locked = mine.fields.map((f) => ({ ...f, options: f.options!.map((o, k) => (k ? o : { ...o, manager: true })) }));
    await expect(saveWorkBoard(staff, { ...mine, fields: locked }, mine.id)).rejects.toThrow(/Only a manager/);
    await saveWorkBoard(boss, { ...mine, fields: locked }, mine.id);
    await expect(saveWorkBoard(staff, { ...mine, fields: mine.fields }, mine.id)).rejects.toThrow(/Only a manager/);
    await expect(saveWorkBoard(staff, { ...mine, fields: [] }, mine.id)).rejects.toThrow(/Only a manager/);
    await expect(saveWorkBoard(staff, { ...mine, name: 'Renamed', fields: locked }, mine.id)).resolves.toMatchObject({ name: 'Renamed' });
  });
  it('is on Approved in Vehicle maintenance', () => {
    const plan = planApp(APPS.find((a) => a.name === 'Vehicle maintenance')!, { scope: 'company', taken: [], newId: () => `p${++n}`, at: '', by: '', byId: 1 } as any);
    expect(plan.boards.flatMap((b) => b.fields.flatMap((f) => (f.options ?? []).filter((o) => o.manager).map((o) => [o.label, o.tone])))).toEqual([['Approved', 'purple']]);
  });
});
