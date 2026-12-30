import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { changeFault, dueState, Fault, fixDone, keepsHappening, lookAgain, mayLook, needsDoing, NewFault, notWrittenDown, onTime, others, planFix, raiseFault, setDueBy, supplierRecords } from '../packages/storage/src/faults';

const T = '2026-12-30';
const nf = (o: Partial<NewFault> = {}): NewFault => ({ what: 'Cracked shelf', serious: false, from: 'delivery', foundOn: '2026-12-29', ...o });
const f = (o: Partial<Fault> = {}): Fault => ({ ...nf(), id: 'f', number: 'F1', looks: [], state: 'open', by: 'Ann', createdAt: 'x', updatedAt: 'x', ...o });
const plan = { why: 'Thin box', fix: 'Double box', ownerId: 1, fixBy: '2027-01-10' };
beforeEach(async () => { await db.faults.clear(); await db.table('purchaseOrders').clear(); });

describe('a fault', () => {
  it('goes from found to fixed to checked, and only then closes', async () => {
    const { id } = await raiseFault(nf({ what: ' Cracked shelf ', sku: 'oak 1' }), 'Ann', T);
    expect(await db.faults.get(id)).toMatchObject({ what: 'Cracked shelf', sku: 'OAK-1', state: 'open', by: 'Ann' });
    await expect(fixDone(id, { on: T, by: 'Ann' }, T)).rejects.toThrow('finding out why');
    await planFix(id, plan); await planFix(id, { ...plan, fix: 'Triple box' }); // it can be changed until it's done
    expect(await fixDone(id, { on: T, by: 'Bob' }, T)).toMatchObject({ state: 'watching', lookOn: '2027-01-29', fix: 'Triple box' });
    await expect(planFix(id, plan)).rejects.toThrow('moved this on');
    await expect(lookAgain(id, { worked: true, by: 'Bob', people: 2 }, '2027-01-29')).rejects.toThrow('Somebody other');
    await expect(lookAgain(id, { worked: true, by: 'Ann', people: 2 }, '2027-01-28')).rejects.toThrow('too soon');
    expect(await lookAgain(id, { worked: true, by: 'Ann', people: 2 }, '2027-01-29')).toMatchObject({ state: 'closed', looks: [{ worked: true, by: 'Ann' }] });
    await expect(changeFault(id, nf(), T)).rejects.toThrow('closed');
  });
  it('opens again if it comes back, and remembers what was tried', async () => {
    const { id } = await raiseFault(nf(), 'Ann', T); await planFix(id, plan); await fixDone(id, { on: T, by: 'Ann' }, T);
    await expect(lookAgain(id, { worked: false, by: 'Ann', people: 1 }, T)).rejects.toThrow('what you found');
    const x = await lookAgain(id, { worked: false, note: 'Again today', by: 'Ann', people: 1 }, T); // early is fine if it's bad news
    expect(x).toMatchObject({ state: 'open', why: 'Thin box', looks: [{ worked: false, note: 'Again today' }] }); expect([x.fixedOn, x.lookOn, x.fixBy]).toEqual([undefined, undefined, undefined]);
  });
  it('refuses a plan with nothing in it, and days that can’t be', async () => {
    const { id } = await raiseFault(nf(), 'Ann', T);
    for (const [o, m] of [[{ why: ' ' }, 'why it happened'], [{ fix: '' }, 'stop it'], [{ ownerId: undefined }, 'who'], [{ fixBy: '' }, 'done by']] as const) await expect(planFix(id, { ...plan, ...o } as any)).rejects.toThrow(m);
    await planFix(id, plan);
    await expect(fixDone(id, { on: '2026-12-31', by: 'A' }, T)).rejects.toThrow('which day'); await expect(fixDone(id, { on: T, lookOn: T, by: 'A' }, T)).rejects.toThrow('later day');
    await expect(raiseFault(nf({ foundOn: '2026-12-31' }), 'A', T)).rejects.toThrow('future'); await expect(raiseFault(nf({ what: '' }), 'A', T)).rejects.toThrow('went wrong'); await expect(raiseFault(nf({ cost: NaN }), 'A', T)).rejects.toThrow('cost');
  });
  it('is only written down once for one delivery, even after its details change', async () => {
    const x = await raiseFault(nf({ sourceId: 'check:1' }), 'Ann', T); await changeFault(x.id, nf({ what: 'Snapped' }), T);
    expect(await db.faults.get(x.id)).toMatchObject({ what: 'Snapped', sourceId: 'check:1' });
    await expect(raiseFault(nf({ sourceId: 'check:1' }), 'Bob', T)).rejects.toThrow(x.number);
  });
  it('lets one person alone check their own', () => { const w = f({ state: 'watching', fixedBy: 'Ann' }); expect([mayLook(w, 'Ann', 1), mayLook(w, 'Ann', 2), mayLook(w, 'Bob', 2), mayLook(f(), 'Bob', 2)]).toEqual([true, false, true, false]); });
});

describe('what’s due', () => {
  it('chases serious ones sooner', () => {
    expect(dueState(f({ foundOn: '2026-12-28', serious: true }), T).due).toBe('late'); expect(dueState(f({ foundOn: '2026-12-17' }), T).due).toBe('none'); expect(dueState(f({ foundOn: '2026-12-16' }), T).due).toBe('late');
    expect(dueState(f({ state: 'fixing', fixBy: '2026-12-29' }), T)).toEqual({ due: 'late', text: '1 day late' }); expect(dueState(f({ state: 'fixing', fixBy: T }), T)).toEqual({ due: 'soon', text: 'Due today' });
    expect(dueState(f({ state: 'watching', lookOn: T }), T).due).toBe('look'); expect(dueState(f({ state: 'watching', lookOn: '2026-12-31' }), T).due).toBe('none');
    expect(needsDoing([f({ state: 'fixing', fixBy: '2026-12-01' }), f({ state: 'closed', foundOn: '2026-01-01' }), f()], T)).toBe(1);
  });
  it('finds what keeps happening in the last year', () => {
    const a = f({ id: 'a', sku: 'S', item: 'Shelf', vendor: 'Oak Co', cost: 10.1 }), all = [a, f({ id: 'b', sku: 'S', item: 'Shelf', cost: 5 }), f({ id: 'c', sku: 'S', foundOn: '2025-12-01' }), f({ id: 'd', vendor: 'oak co' })];
    expect(keepsHappening(all, T)).toEqual([{ name: 'Shelf', count: 2, cost: 15.1 }]);
    const o = others(a, all, T); expect([o.item.map((x) => x.id), o.vendor.map((x) => x.id)]).toEqual([['b'], ['d']]);
  });
  it('points out what nobody has written down, but not a change of mind', () => {
    const got = notWrittenDown({
      faults: [f({ sourceId: 'check:done' })],
      checks: [{ id: 'c1', status: 'done', failed: 2, quantity: 5, name: 'Mug', sku: 'MUG', vendorName: 'Pots', poNumber: 'PO1', reason: 'Chipped', outcome: 'return', decidedAt: '2026-12-20T10:00:00Z' }, { id: 'done', status: 'done', failed: 1, quantity: 1, name: 'x', decidedAt: '2026-12-20T10:00:00Z' }, { id: 'ok', status: 'done', failed: 0, decidedAt: '2026-12-20T10:00:00Z' }, { id: 'old', status: 'done', failed: 1, decidedAt: '2026-10-01T10:00:00Z' }] as any,
      back: [{ id: 'g1', why: 'Faulty', name: 'Mug', qty: 1, orderNumber: 'O1', customer: 'Pat', arrivedAt: '2026-12-22T10:00:00Z' }, { id: 'g2', why: 'Not wanted', arrivedAt: '2026-12-22T10:00:00Z' }] as any,
      tickets: [{ id: 't1', ticketNumber: 'T1', customerName: 'Sam', type: 'Complaint', description: 'Late again\nmore', openedAt: '2026-12-21T10:00:00Z' }, { id: 't2', type: 'General', description: 'Hi', openedAt: '2026-12-21T10:00:00Z' }] as any,
    }, T);
    expect(got.map((x) => [x.sourceId, x.what])).toEqual([['back:g1', '1 × Mug sent back: faulty'], ['ticket:t1', 'Late again'], ['check:c1', '2 of 5 × Mug failed: Chipped']]);
    expect(got[2]).toMatchObject({ vendor: 'Pots', qty: 2, doneNow: 'Going back to the supplier' });
  });
});

describe('suppliers', () => {
  const po = (o: any = {}) => ({ id: 'p', poNumber: 'P', vendorName: 'Pots', status: 'Received', dueBy: '2026-12-10', receivedAt: '2026-12-10T18:00:00Z', lines: [{ name: 'Mug', quantity: 1, unitCost: 1, receivedQty: 1 }], ...o });
  it('only judges an order that had a promise, once it’s here or late', () => {
    expect([po(), po({ receivedAt: '2026-12-11T00:00:00Z' }), po({ dueBy: undefined }), po({ status: 'Sent' }), po({ status: 'Sent', dueBy: T }), po({ status: 'Cancelled' })].map((p) => onTime(p, T))).toEqual([true, false, null, false, null, null]);
  });
  it('adds up the last year, worst first', () => {
    const r = supplierRecords([po(), po({ receivedAt: '2026-12-20T00:00:00Z' }), po({ vendorName: 'pots ', dueBy: '2025-01-01', receivedAt: '2025-02-01T00:00:00Z' }), po({ vendorName: 'Good' })], [{ status: 'done', vendorName: 'POTS', quantity: 10, failed: 1, decidedAt: '2026-12-20' }] as any, [f({ vendor: 'Pots' })], T);
    expect(r).toEqual([{ vendor: 'Pots', promised: 2, late: 1, checked: 10, failed: 1, faults: 1 }, { vendor: 'Good', promised: 1, late: 0, checked: 0, failed: 0, faults: 0 }]);
  });
  it('saves a promised day without touching the rest', async () => {
    await db.table('purchaseOrders').put(po({ dueBy: undefined, syncId: 'k' })); await setDueBy('p', '2027-01-05'); expect(await db.table('purchaseOrders').get('p')).toMatchObject({ dueBy: '2027-01-05', syncId: 'k', status: 'Received' });
    await setDueBy('p', ''); expect((await db.table('purchaseOrders').get('p')).dueBy).toBeUndefined(); await expect(setDueBy('p', '2027-02-31')).rejects.toThrow('day');
  });
});
