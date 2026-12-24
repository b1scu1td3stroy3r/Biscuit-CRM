import { describe, it, expect, beforeEach } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { approvalNeeded, approversFor, normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { allowedActions, isExpired, nextQuoteNumber, Quote, quoteProblems, quoteTotals, toInvoiceLines } from '../packages/storage/src/quoting';
import { canDecideApproval, decideApproval, pendingFor, requestApproval, saveStructure, STRUCTURE_KEY } from '../packages/storage/src/approvals';
import { convertToInvoice, markAccepted, markSent, newQuote, revise, submitQuote } from '../packages/storage/src/quoteStore';
import { attentionList, myActions, myGoals, saveGoal, saveOneToOne, teamOverview, toggleMyAction, updateMyGoal } from '../packages/storage/src/management';
import { bounds, canUseBoard, deleteItems, inRect, makeItem, moveItems, routeConnectors, sanitiseItems } from '../packages/storage/src/whiteboard';
import { createBoard, migrateStickyNotes, saveBoard } from '../packages/storage/src/boardStore';

const emp = (p: Partial<EmployeeProfile>): EmployeeProfile => ({ name: 'X', role: 'r', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p } as EmployeeProfile);
const people = [
  emp({ id: 1, name: 'Dee', tier: 'Director', department: 'MD' }),
  emp({ id: 2, name: 'Mo', tier: 'Manager', department: 'Sales', primaryManagerId: 1 }),
  emp({ id: 3, name: 'Tia', tier: 'Team Leader', department: 'Sales', primaryManagerId: 2 }),
  emp({ id: 4, name: 'Sam', department: 'Sales', primaryManagerId: 3 }),
];
const line = (p: Partial<Quote['lines'][0]> = {}) => ({ description: 'Widget', quantity: 10, unitPrice: 100, discountPct: 0, vatCode: 'standard' as const, unitCost: 60, ...p });

describe('business structure', () => {
  it('presets suit each shape', () => {
    expect(preset('sole_trader').rules).toEqual([]);
    expect(preset('flat').rules.every((r) => r.rank === 3)).toBe(true);
    expect(preset('multi_site').sites).toEqual(['Head office']);
    expect(normaliseStructure({ shape: 'matrix' } as any).rules.length).toBeGreaterThan(0);
    expect(normaliseStructure(null).shape).toBe('hierarchical');
  });
  it('validates', () => {
    const s = preset('multi_site');
    expect(validateStructure({ ...s, sites: [], orders: { ...s.orders, types: [] } })).toHaveLength(2);
  });
  it('works out the most senior approval needed', () => {
    const rules = preset('hierarchical').rules;
    expect(approvalNeeded(rules, { discountPct: 5, value: 1000, marginPct: 40 }).rank).toBe(0);
    expect(approvalNeeded(rules, { discountPct: 12 }).rank).toBe(1);
    const big = approvalNeeded(rules, { discountPct: 25, value: 30000, marginPct: 10 });
    expect(big.rank).toBe(3);
    expect(big.reasons).toHaveLength(4);
    expect(approvalNeeded(rules, { poValue: 5000 }).rank).toBe(2);
  });
  it('finds approvers up the chain, falling back for small businesses', () => {
    expect(approversFor(1, people[3], people).approvers.map((p) => p.name)).toEqual(['Tia', 'Mo', 'Dee']);
    expect(approversFor(2, people[3], people).approvers.map((p) => p.name)).toEqual(['Mo', 'Dee']);
    expect(approversFor(2, people[1], people).selfApproves).toBe(true);
    const owner = emp({ id: 9, name: 'Own', tier: 'Director' });
    const solo = emp({ id: 10, name: 'Helper', primaryManagerId: undefined });
    expect(approversFor(3, solo, [owner, solo]).approvers.map((p) => p.name)).toEqual(['Own']);
    expect(approversFor(3, solo, [solo]).selfApproves).toBe(true); // nobody more senior exists
  });
});

describe('quotes', () => {
  const q = (p: Partial<Quote> = {}): Quote => ({ id: 'q1', number: 'Q-0001', version: 1, customerName: 'Acme', customerEmail: 'a@acme.test', lines: [line()], validUntil: '2027-01-31', depositPct: 25, orderType: 'on_account', status: 'draft', createdBy: 'Sam', createdAt: '', updatedAt: '', ...p });
  it('totals, discount, margin and deposit', () => {
    const t = quoteTotals(q({ lines: [line({ discountPct: 10 })] }));
    expect(t).toMatchObject({ list: 1000, discount: 100, net: 900, vat: 180, total: 1080, discountPct: 10, cost: 600, deposit: 270 });
    expect(t.marginPct).toBeCloseTo(33.3, 1);
    expect(quoteTotals(q({ lines: [line({ unitCost: undefined })] })).marginPct).toBeNull();
  });
  it('checks problems, numbers and actions', () => {
    expect(quoteProblems(q({ customerName: '', lines: [] }))).toHaveLength(2);
    expect(nextQuoteNumber([{ number: 'Q-0009' }, { number: 'X-0100' }], 'Q')).toBe('Q-0010');
    expect(allowedActions(q({ status: 'sent' }), '2027-01-01')).toEqual(['accept', 'decline', 'revise']);
    expect(isExpired(q({ status: 'sent', validUntil: '2026-12-01' }), '2027-01-01')).toBe(true);
    expect(allowedActions(q({ status: 'sent', validUntil: '2026-12-01' }), '2027-01-01')).toEqual(['revise']);
  });
  it('folds discounts into invoice prices', () => {
    expect(toInvoiceLines(q({ lines: [line({ discountPct: 10 })] }))[0]).toMatchObject({ unitPrice: 90, quantity: 10, description: 'Widget (10% discount)' });
  });
});

describe('quote and approval flow', () => {
  beforeEach(async () => {
    await Promise.all([db.employees.clear(), db.quotes.clear(), db.approvals.clear(), db.invoices.clear(), db.settings.delete(STRUCTURE_KEY)]);
    await db.employees.bulkPut(people.map((p) => ({ ...p })));
    await saveStructure(preset('hierarchical'));
  });
  it('a 15% discount goes to the team leader', async () => {
    const draft = await newQuote(people[3], { name: 'Acme', email: 'a@acme.test' });
    const r = await submitQuote({ ...draft, lines: [line({ discountPct: 15 })] }, people[3]);
    expect(r.waitingFor).toEqual(['Tia', 'Mo', 'Dee']);
    const t = await submitQuote({ ...(await newQuote(people[2], { name: 'B', email: 'b@b.test' })), lines: [line({ discountPct: 15 })] }, people[2]);
    expect(t.quote.status).toBe('approved'); // within the team leader's own limit
  });
  it('a small discount is approved straight away', async () => {
    const draft = await newQuote(people[3], { name: 'Acme', email: 'a@acme.test' });
    const r = await submitQuote({ ...draft, lines: [line({ discountPct: 5 })] }, people[3]);
    expect(r.quote.status).toBe('approved');
    expect(r.quote.number).toBe('Q-0001');
  });
  it('a 25% discount waits for a manager, who approves; then send, accept, invoice', async () => {
    const draft = await newQuote(people[3], { name: 'Acme', email: 'a@acme.test' });
    const r = await submitQuote({ ...draft, lines: [line({ discountPct: 25 })] }, people[3]);
    expect(r.quote.status).toBe('awaiting_approval');
    expect(r.waitingFor).toEqual(['Mo', 'Dee']);
    const [req] = await db.approvals.toArray();
    expect(canDecideApproval(people[2], req)).toBe(false); // team leader isn't senior enough
    expect(canDecideApproval(people[3], req)).toBe(false); // can't approve your own
    await expect(decideApproval(req.id, people[1], false, '')).rejects.toThrow(/why/);
    await decideApproval(req.id, people[1], true);
    expect((await db.quotes.get(draft.id))!.status).toBe('approved');
    await markSent(draft.id);
    await markAccepted(draft.id);
    const invId = await convertToInvoice(draft.id);
    const inv = await db.invoices.get(invId);
    expect(inv).toMatchObject({ status: 'draft', customerName: 'Acme' });
    expect(inv!.lines[0].unitPrice).toBe(75);
    expect((await db.quotes.get(draft.id))!.convertedTo).toEqual({ kind: 'invoice', ref: invId });
  });
  it('declining sends it back to draft; revising makes version 2', async () => {
    const draft = await newQuote(people[3], { name: 'Acme', email: 'a@acme.test' });
    await submitQuote({ ...draft, lines: [line({ discountPct: 15 })] }, people[3]);
    const [req] = await db.approvals.toArray();
    await decideApproval(req.id, people[1], false, 'Too much discount');
    expect((await db.quotes.get(draft.id))!.status).toBe('draft');
    const ok = await submitQuote({ ...(await db.quotes.get(draft.id))!, lines: [line({ discountPct: 5 })] }, people[3]);
    await markSent(ok.quote.id);
    const v2 = await revise(ok.quote.id, people[3]);
    expect(v2).toMatchObject({ number: 'Q-0001', version: 2, status: 'draft' });
    expect((await db.quotes.get(draft.id))!.status).toBe('superseded');
  });
});

describe('purchase order approval', () => {
  it('a big PO waits as a draft until a director approves it', async () => {
    await Promise.all([db.employees.clear(), db.approvals.clear(), db.table('purchaseOrders').clear()]);
    await db.employees.bulkPut(people.map((p) => ({ ...p })));
    await db.table('purchaseOrders').put({ id: 'po-1', poNumber: 'PO-0001', status: 'Draft', amount: 15000 });
    const need = approvalNeeded(preset('hierarchical').rules, { poValue: 15000 });
    expect(need.rank).toBe(3);
    const req = await requestApproval('purchase_order', 'po-1', 'PO-0001', 15000, need, people[1]);
    expect(req!.approverIds).toEqual([1]);
    expect(await pendingFor(people[1])).toHaveLength(0);
    expect(await pendingFor(people[0])).toHaveLength(1);
    await decideApproval(req!.id, people[0], true);
    expect(await db.table('purchaseOrders').get('po-1')).toMatchObject({ status: 'Approved', approvedBy: 'Dee' });
    expect(await requestApproval('purchase_order', 'po-2', 'PO-0002', 15000, need, people[0])).toBeNull(); // directors approve their own
  });
});

describe('management', () => {
  beforeEach(async () => {
    await Promise.all([db.employees.clear(), db.oneToOnes.clear(), db.goals.clear()]);
    await db.employees.bulkPut(people.map((p) => ({ ...p })));
  });
  it('team overview and what needs attention', () => {
    const rows = teamOverview(people[2], people, {
      leave: [{ employeeName: 'Sam', employeeId: 4, department: 'Sales', startDate: '2026-12-22', endDate: '2026-12-24', days: 3, status: 'Approved' }],
      tasks: [{ id: 't', projectId: 'p', title: 'Call', assignee: 'sam', status: 'In Progress', startDate: '', dueDate: '2026-12-01', priority: 'Low', progress: 50, dependencies: [], durationDays: 1 }],
      training: [], compliance: [{ id: 'c', employeeId: 4, employeeName: 'Sam', kind: 'training', title: 'First aid', expiresOn: '2026-12-01', createdAt: '', updatedAt: '' }],
      oneToOnes: [], goals: [],
    }, '2026-12-23');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ overdueTasks: 1, complianceLapsed: 1 });
    expect(rows[0].away).toBeTruthy();
    const att = attentionList(rows, '2026-12-23');
    expect(att[0].level).toBe('high');
    expect(att.map((a) => a.what).join(' ')).toMatch(/No 1:1/);
  });
  it('1:1s and goals only for your own team', async () => {
    await expect(saveOneToOne(people[2], { employeeId: 1, date: '2026-12-23', notes: 'x', actions: [] })).rejects.toThrow(/team/);
    const o = await saveOneToOne(people[2], { employeeId: 4, date: '2026-12-23', notes: 'Good month', actions: [{ text: 'Book training', done: false, owner: 'manager' }, { text: ' ', done: false, owner: 'employee' }] });
    expect(o.actions).toHaveLength(1);
    const g = await saveGoal(people[2], { employeeId: 4, title: 'Close 5 deals', progress: 120, status: 'active' });
    expect(g).toMatchObject({ progress: 100, status: 'done', setBy: 'Tia' });
  });
  it('staff see their own goals and actions, and can update only their own', async () => {
    const sam = people[3];
    const other = people.find((p) => p.id !== sam.id && p.id !== people[2].id)!;
    const o = await saveOneToOne(people[2], { employeeId: 4, date: '2026-12-23', notes: 'Catch-up', actions: [{ text: 'Book training', done: false, owner: 'manager' }, { text: 'Send the Harlow quote', done: false, owner: 'employee' }] });
    const g = await saveGoal(people[2], { employeeId: 4, title: 'Close 5 deals', progress: 20, status: 'active' });
    expect((await myGoals(4)).map((x) => x.title)).toEqual(['Close 5 deals']);
    expect((await myActions(4)).map((a) => a.text).sort()).toEqual(['Book training', 'Send the Harlow quote']);
    expect(await myGoals(other.id!)).toEqual([]);
    const ticked = await toggleMyAction(sam, o.id, 1);
    expect(ticked.actions[1].done).toBe(true);
    await expect(toggleMyAction(sam, o.id, 0)).rejects.toThrow(/manager/);
    await expect(toggleMyAction(other, o.id, 1)).rejects.toThrow(/isn’t yours/);
    expect((await updateMyGoal(sam, g.id, 60)).progress).toBe(60);
    expect((await updateMyGoal(sam, g.id, 150))).toMatchObject({ progress: 100, status: 'done' });
    await expect(updateMyGoal(other, g.id, 10)).rejects.toThrow(/isn’t yours/);
    expect((await myActions(4))[0].done).toBe(false);
  });
});

describe('whiteboard', () => {
  it('connectors follow the boxes they join', () => {
    const a = makeItem('rect', 0, 0), b = makeItem('rect', 400, 0);
    const arrow = makeItem('arrow', 0, 0, { points: [0, 0, 1, 1], fromId: a.id, toId: b.id });
    let items = routeConnectors([a, b, arrow]);
    expect(items[2].points).toEqual([200, 60, 400, 60]);
    items = moveItems(items, [b.id], 0, 100);
    expect(items[2].points![3]).toBeGreaterThan(60);
    expect(deleteItems(items, [a.id])).toHaveLength(1);
  });
  it('selection, bounds and cleaning untrusted data', () => {
    const s = makeItem('sticky', 10, 10);
    expect(inRect([s], { x: 0, y: 0, w: 300, h: 300 })).toEqual([s.id]);
    expect(inRect([s], { x: 50, y: 0, w: 300, h: 300 })).toEqual([]);
    expect(bounds([s])).toEqual({ x: 10, y: 10, w: 180, h: 140 });
    const dirty = sanitiseItems([{ id: 'x', type: 'sticky', x: 'a', y: 1e9, w: 10, h: 10, color: 'red;}', text: 'a'.repeat(5000) }, { id: 1, type: 'bad' }]);
    expect(dirty).toHaveLength(1);
    expect(dirty[0]).toMatchObject({ x: 0, y: 1e6, color: '#94a3b8' });
    expect(dirty[0].text!.length).toBe(1000);
  });
  it('who can use which board', () => {
    expect(canUseBoard('company', people[3], people)).toBe(true);
    expect(canUseBoard('team:3', people[3], people)).toBe(true);
    expect(canUseBoard('team:3', people[1], people)).toBe(true); // Tia's manager
    expect(canUseBoard('Operations', people[3], people)).toBe(false);
    expect(canUseBoard('personal:4', people[2], people)).toBe(false);
    expect(canUseBoard('personal:4', people[0], people)).toBe(true);
  });
  it('saves without overwriting someone else\'s changes, and moves old sticky notes over', async () => {
    await Promise.all([db.employees.clear(), db.boards.clear(), db.whiteboardNotes.clear(), db.settings.delete('biscuit_whiteboard_migrated')]);
    await db.employees.bulkPut(people.map((p) => ({ ...p })));
    const b = await createBoard(people[3], 'Plan', 'team:3');
    const first = await saveBoard(people[3], { ...b, items: [makeItem('sticky', 0, 0)] }, b.updatedAt);
    expect(first.ok).toBe(true);
    const stale = await saveBoard(people[2], { ...b, items: [] }, b.updatedAt);
    expect(stale.ok).toBe(false);
    await db.whiteboardNotes.bulkAdd([{ author: 'Sam', title: 'Idea', content: 'Bake more', createdAt: '' }]);
    expect(await migrateStickyNotes('Sam')).toBe(1);
    expect(await migrateStickyNotes('Sam')).toBe(0);
    const company = (await db.boards.toArray()).find((x) => x.scope === 'company')!;
    expect(company.items[0].text).toBe('Idea\nBake more');
  });
});
