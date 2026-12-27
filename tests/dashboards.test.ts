import { describe, expect, it } from 'vitest';
import { bankBalance } from '../packages/storage/src/cashFlow';
import { allowedTiles, boardChart, cleanDashboards, MAX_TILES, Records, starter, TILES, tileKind } from '../packages/storage/src/dashboards';
import { salesForecast } from '../packages/storage/src/salesForecast';
import { gbp } from '../packages/storage/src/dashboards';
import { moneySummary } from '../packages/storage/src/simpleView';
import { cleanBoard, cleanItem } from '../packages/storage/src/workBoards';

const today = '2026-05-20';
const invoice = (p: any) => ({ id: p.number, number: 'INV-1', status: 'issued', customerName: 'Cafe', issueDate: today, dueDate: '2026-06-20', createdAt: today, currency: 'GBP', fxRate: 1, payments: [], reminders: [], lines: [{ description: 'x', quantity: 1, unitPrice: 100, vatCode: 'standard' }], ...p });
const entry = (entryDate: string, debitAccount: string, creditAccount: string, amount: number) => ({ entryDate, debitAccount, creditAccount, amount, reference: 'r', memo: '', reconciled: false, createdAt: entryDate });
const sam: any = { id: 2, name: 'Sam', status: 'Active' };
const board = cleanBoard({ id: 'b', scope: 'company', name: 'Sites', fields: [{ id: 's', name: 'Stage', type: 'status', options: [{ id: 'a', label: 'Open' }, { id: 'z', label: 'Empty' }, { id: 'd', label: 'Done', done: true }] }, { id: 'w', name: 'Who', type: 'person' }, { id: 'm', name: 'Budget', type: 'money' }, { id: 't', name: 'Due', type: 'date', deadline: true }] })!;
const item = (id: string, values: any) => cleanItem({ id, boardId: 'b', name: id, values, createdAt: id }, board.fields)!;
const items = [item('one', { s: 'a', m: 100.1, t: '2026-05-01', w: { id: 'S', name: 'Sam' } }), item('two', { s: 'd', m: 50, w: { id: 'S', name: 'Sam' } }), item('three', { m: 7 })];
const records = (p: Partial<Records> = {}): Records => ({ quotes: [], invoices: [], contacts: [], orders: [], jobs: [], repeats: [], ledger: [], stock: [], tickets: [], boards: [{ board, items }], team: [sam], leave: [], work: [], pattern: { workDays: [1, 2, 3, 4, 5], hoursPerDay: 8, bankHolidays: new Set() }, ...p } as any);
const show = (id: string, r: Records) => tileKind(id)!.show(r, today) as any;

describe('tiles', () => {
  it('every one copes with a business that has nothing in it', () => {
    for (const t of TILES) expect(() => t.show(records({ boards: [], team: [] }), today), t.id).not.toThrow();
    expect(new Set(TILES.map((t) => t.id)).size).toBe(TILES.length);
  });
  it('money says the same as the screens it comes from', () => {
    const r = records({
      invoices: [invoice({ number: '1' }), invoice({ number: '2', issueDate: '2026-04-02', dueDate: '2026-05-10', customerName: 'Shop' }), invoice({ number: '3', status: 'draft' }), invoice({ number: '4', status: 'void' })] as any,
      ledger: [entry('2026-04-10', '1200 Bank Account', '4000 Sales Revenue', 500), entry('2026-05-02', '5000 Cost of Sales', '1200 Bank Account', 700)] as any,
    });
    const s = moneySummary(r.invoices, r.ledger, today);
    expect(show('invoiced', r)).toMatchObject({ text: '£100', note: 'Before VAT. All of last month: £100.' });
    expect(show('profit', r).text).toBe(gbp(s.profit));
    expect(show('owed', r)).toMatchObject({ text: gbp(s.owed), note: `${gbp(s.overdue)} is overdue.`, warn: true });
    expect(show('bank', r).text).toBe(gbp(bankBalance(r.ledger, today)));
    expect(show('forecast', r).text).toBe(gbp(salesForecast(r, today).months[0].agreed));
    const months = show('profit-months', r).rows;
    expect([months.length, months[10].value, months[11].value]).toEqual([12, 500, -700]);
    expect(show('sales-months', r).rows.slice(-2).map((x: any) => x.value)).toEqual([100, 100]);
    expect(show('overdue', r).rows).toEqual([{ label: 'Shop', text: '£120, 10 days late' }]);
    expect(show('best-customers', r).rows.map((x: any) => x.label)).toEqual(['Cafe', 'Shop']);
  });
  it('stock says when a cost is missing', () => {
    const r = records({ stock: [{ name: 'Shelf', onHand: 10, reserved: 9, reorderPoint: 2, unitCost: 3 }, { name: 'Bracket', onHand: 5, reserved: 0 }] as any });
    expect(show('stock-value', r)).toMatchObject({ text: '£30', note: 'At cost. 1 item left out, with no cost recorded.' });
    expect(show('reorder', r).rows).toEqual([{ label: 'Shelf', text: '1 left' }]);
  });
  it('delivery, team and tickets', () => {
    const r = records({
      jobs: [{ status: 'booked', date: '2026-05-26' }, { status: 'booked', date: '2026-05-27' }, { status: 'started', date: '2026-05-19' }, { status: 'done', date: today }] as any,
      work: [{ personId: 2, what: 'x', from: 'Task', hours: 60, start: '2026-05-25', due: '2026-06-12' }, { personId: 2, what: 'y', from: 'Task' }] as any,
      tickets: [{ status: 'New', priority: 'Urgent', customerName: 'Cafe', type: 'Complaint', openedAt: '2026-05-18T10:00:00Z' }, { status: 'Resolved', openedAt: '2026-01-01' }] as any,
    });
    expect(show('jobs-week', r)).toMatchObject({ text: '1', note: '1 earlier job not finished.' });
    expect(show('boards', r).rows).toEqual([{ label: 'Sites', value: 33, text: '33%, 1 late' }]);
    expect(show('late-items', r).rows).toEqual([{ label: 'one', text: 'Sites, due 01/05/2026' }].map((x) => expect.objectContaining(x)));
    expect(show('capacity', r)).toMatchObject({ rows: [{ label: 'Sam', value: 50 }], note: expect.stringContaining('1 piece of work not counted') });
    expect([show('tickets', r).text, show('oldest-tickets', r).rows[0].text]).toEqual(['1', 'Complaint, 2 days']);
  });
});

describe('charts of a board', () => {
  const boards = [{ board, items }];
  it('counts or adds up, and shows empty choices and blanks', () => {
    const rows = (c: any) => (boardChart({ boardId: 'b', by: 's', ...c }, boards)!.shown as any).rows.map((r: any) => [r.label, r.text]);
    expect(rows({})).toEqual([['Open', '1'], ['Empty', '0'], ['Done', '1'], ['Not set', '1']]);
    expect(rows({ sum: 'm' })).toEqual([['Open', '£100.10'], ['Empty', '£0.00'], ['Done', '£50.00'], ['Not set', '£7.00']]);
    expect(rows({ by: 'w', open: true })).toEqual([['Not set', '1'], ['Sam', '1']]);
    expect(boardChart({ boardId: 'b', by: 's', sum: 'm' }, boards)!.title).toBe('Sites: budget by stage');
  });
  it('is nothing, not wrong, once the board or column has gone', () => {
    expect([boardChart({ boardId: 'x', by: 's' }, boards), boardChart({ boardId: 'b', by: 'gone' }, boards), boardChart({ boardId: 'b', by: 's', sum: 'gone' }, boards), boardChart({ boardId: 'b', by: 'm' }, boards)]).toEqual([null, null, null, null]);
  });
});

describe('layouts', () => {
  it('money is only offered to people who can see it', () => {
    let n = 0; const id = () => `t${++n}`;
    expect(allowedTiles(false).some((t) => t.money)).toBe(false);
    expect(starter(false, id).tiles.some((t) => 'kind' in t && tileKind(t.kind)!.money)).toBe(false);
    for (const m of [true, false]) expect(cleanDashboards([starter(m, id)])[0].tiles.length).toBe(starter(m, id).tiles.length);
  });
  it('a damaged or old layout still opens', () => {
    expect(cleanDashboards('x')).toEqual([]);
    expect(cleanDashboards([null, { id: 1 }, { id: 'a', name: {}, tiles: [null, { id: 't', kind: 'gone' }, { id: 'u', kind: 'owed' }, { id: 'v', chart: { boardId: 'b' } }, { id: 'w', chart: { boardId: 'b', by: 's', open: 'yes' } }] }, { id: 'a' }]))
      .toEqual([{ id: 'a', name: 'Dashboard', tiles: [{ id: 'u', kind: 'owed' }, { id: 'w', chart: { boardId: 'b', by: 's' } }] }]);
    expect(cleanDashboards([{ id: 'a', tiles: Array.from({ length: 99 }, (_, i) => ({ id: `${i}`, kind: 'owed' })) }])[0].tiles.length).toBe(MAX_TILES);
  });
});
