import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { billedTo, chargedTo, daysLate, freeBetween, Hire, HireItem, hireDays, hireLines, hirePrice, hireProblem, hireTotal, overbooked } from '../packages/storage/src/hire';
import { cancelHire, handOver, invoiceHire, returnDeposit, saveHire, saveHireItem, takeBack } from '../packages/storage/src/hireStore';
import { invoiceTotals } from '../packages/storage/src/invoicing';

const T = '2027-03-10';
const digger: HireItem = { id: 'd', name: 'Digger', quantity: 2, dayRate: 100, weekRate: 400, createdAt: '', updatedAt: '' };
let n = 0;
const hire = (from: string, to: string, quantity = 1, over: Partial<Hire> = {}): Hire => ({ id: `h${n++}`, number: 'H', contactId: 1, customerName: 'Pat', lines: [{ itemId: 'd', name: 'Digger', quantity, dayRate: 100, weekRate: 400 }], from, to, status: 'booked', bills: [], createdAt: '', updatedAt: '', ...over });

describe('what it costs', () => {
  it('counts both days, and never charges more for part of a week than all of it', () => {
    expect(hireDays('2027-03-01', '2027-03-05')).toBe(5);
    expect(hireDays('2027-03-27', '2027-03-29')).toBe(3); // over the clocks changing
    expect([0, 1, 3, 4, 5, 7, 8, 11, 12, 14].map((d) => hirePrice(digger, d))).toEqual([0, 100, 300, 400, 400, 400, 500, 800, 800, 800]);
    expect(hirePrice({ dayRate: 9.99 }, 30)).toBe(299.7);
    for (let d = 1; d < 60; d++) expect(hirePrice(digger, d + 1)).toBeGreaterThanOrEqual(hirePrice(digger, d));
  });
  it('charges for late days, but not less for coming back early', () => {
    const h = hire('2027-03-01', '2027-03-05');
    expect(chargedTo({ ...h, status: 'out' }, '2027-03-03')).toBe('2027-03-05');
    expect([chargedTo({ ...h, status: 'out' }, T), daysLate({ ...h, status: 'out' }, T), daysLate(h, T)]).toEqual([T, 5, 0]);
    expect([chargedTo({ ...h, status: 'back', backOn: '2027-03-03' }, T), chargedTo({ ...h, status: 'back', backOn: '2027-03-07' }, T)]).toEqual(['2027-03-05', '2027-03-07']);
    expect(hireTotal(hire('2027-03-01', '2027-03-08', 2), '2027-03-08')).toBe(1000);
  });
});

describe('what’s free', () => {
  it('goes by the busiest day, not the total', () => {
    const hires = [hire('2027-03-11', '2027-03-12'), hire('2027-03-14', '2027-03-15'), hire('2027-03-15', '2027-03-16')];
    expect(freeBetween(digger, '2027-03-11', '2027-03-14', hires, T)).toEqual({ free: 1, on: '2027-03-11' });
    expect(freeBetween(digger, '2027-03-11', '2027-03-20', hires, T)).toEqual({ free: 0, on: '2027-03-15' });
    expect(freeBetween(digger, '2027-03-13', '2027-03-13', hires, T).free).toBe(2);
  });
  it('agrees with counting every day, whatever’s booked', () => {
    let seed = 7; const rnd = (m: number) => (seed = (seed * 16807) % 2147483647) % m, d = (i: number) => new Date(Date.UTC(2027, 2, 1 + i)).toISOString().slice(0, 10);
    for (let run = 0; run < 300; run++) {
      const hires = Array.from({ length: 6 }, () => { const a = rnd(20); return hire(d(a), d(a + rnd(6)), 1 + rnd(2), { status: (['booked', 'out', 'back', 'cancelled'] as const)[rnd(4)] }); });
      const a = rnd(20), b = a + rnd(8), item = { ...digger, quantity: 5 };
      const each = Array.from({ length: b - a + 1 }, (_, i) => d(a + i)).map((day) => 5 - hires.reduce((n, h) => n + ((h.status === 'booked' && h.from <= day && h.to >= day) || (h.status === 'out' && h.from <= day && (h.to < T ? T : h.to) >= day) ? h.lines[0].quantity : 0), 0));
      expect(freeBetween(item, d(a), d(b), hires, T).free).toBe(Math.min(...each));
    }
  });
  it('counts something late back as still out, until today', () => {
    const late = hire('2027-03-01', '2027-03-05', 2, { status: 'out' });
    expect([freeBetween(digger, T, T, [late], T).free, freeBetween(digger, '2027-03-11', '2027-03-11', [late], T).free]).toEqual([0, 2]);
    expect(freeBetween(digger, T, T, [{ ...late, status: 'back' }], T).free).toBe(2);
  });
  it('says which day is the trouble', () => {
    const ask = (q: number) => hireProblem({ contactId: 1, customerName: 'P', lines: hire('', '', q).lines, from: '2027-03-11', to: '2027-03-15' }, [digger], [hire('2027-03-13', '2027-03-20')], T);
    expect([ask(1), ask(2), ask(3)]).toEqual([null, 'Only 1 of Digger is free on 13 March.', 'Only 1 of Digger is free on 13 March.']);
    expect(hireProblem({ contactId: 1, customerName: 'P', lines: [...hire('', '').lines, ...hire('', '', 2).lines], from: '2027-04-01', to: '2027-04-01' }, [digger], [], T)).toContain('Only 2'); // the same thing on two lines
  });
  it('points out what two computers have both promised', () => {
    expect(overbooked([digger], [hire('2027-03-12', '2027-03-14', 2), hire('2027-03-14', '2027-03-16')], T)).toEqual([{ item: digger, on: '2027-03-14', short: 1 }]);
    expect(overbooked([digger], [hire('2027-03-01', '2027-03-09', 2), hire('2027-03-01', '2027-03-09', 2)], T)).toEqual([]); // over and gone
  });
});

describe('from booking to invoice', () => {
  let item: HireItem;
  const book = (over = {}, id?: string) => saveHire({ contactId: 1, customerName: 'Pat', lines: [{ itemId: item.id, name: 'x', quantity: 1, dayRate: 0 }], from: '2027-03-10', to: '2027-03-12', ...over }, id, T);
  const VAT = { termsDays: 30, vatCode: 'standard' as const };
  beforeEach(async () => {
    for (const t of db.tables) await t.clear();
    await db.contacts.add({ id: 1, syncId: 's1', name: 'Pat', email: 'pat@example.com', accountNumber: 'A', stage: 'Sales' } as any);
    item = await saveHireItem({ name: ' Digger ', quantity: 1, dayRate: 100, weekRate: 400 });
  });

  it('lets only one of two take the last one, at the price on the list', async () => {
    const r = await Promise.allSettled([book(), book()]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [h] = await db.hires.toArray();
    expect([h.lines[0].dayRate, h.lines[0].name, hireTotal(h, h.to)]).toEqual([100, 'Digger', 300]);
    await saveHireItem({ ...item, dayRate: 999 }, item.id);
    expect((await book({ to: '2027-03-11' }, h.id)).lines[0].dayRate).toBe(100); // as it was when they booked
    await cancelHire(h.id); expect((await book()).lines[0].dayRate).toBe(999);
  });
  it('invoices the hire once, then only the extra days', async () => {
    const h = await book(); await handOver(h.id, {}, T);
    const first = await invoiceHire(h.id, VAT, T);
    expect([invoiceTotals(first).net, first.lines[0].description, first.contactSyncId]).toEqual([300, 'Hire of Digger, 10 March to 12 March, 3 days', 's1']);
    await expect(invoiceHire(h.id, VAT, T)).rejects.toThrow('nothing left');
    await takeBack(h.id, { backOn: '2027-03-17' }, '2027-03-17');
    const extra = await invoiceHire(h.id, VAT, '2027-03-17');
    expect([invoiceTotals(extra).net, extra.lines[0].description]).toEqual([200, 'Hire of Digger, 13 March to 17 March, 5 days (extra)']); // 8 days is £500 in all
    // A voided invoice doesn't count, so it can be billed again.
    await db.invoices.update(first.id, { status: 'void' }); await db.invoices.update(extra.id, { status: 'void' });
    expect(invoiceTotals(await invoiceHire(h.id, VAT, '2027-03-17')).net).toBe(500);
    expect(billedTo((await db.hires.get(h.id))!, await db.invoices.toArray())).toBe('2027-03-17');
  });
  it('charges nothing extra for late days inside a week they’ve paid for', async () => {
    const h = await book({ to: '2027-03-14' }); await handOver(h.id, {}, T); await invoiceHire(h.id, VAT, T); // 5 days is a full week's £400
    await takeBack(h.id, { backOn: '2027-03-16' }, '2027-03-16');
    expect(hireLines((await db.hires.get(h.id))!, '2027-03-14', '2027-03-16', 'standard')).toEqual([]);
  });
  it('makes the same invoice if two people do it apart', async () => {
    const h = await book(), a = await invoiceHire(h.id, VAT, T);
    await db.invoices.clear(); await db.hires.put(h);
    expect((await invoiceHire(h.id, VAT, T)).id).toBe(a.id);
  });
  it('starts early if it’s free, and not if it isn’t', async () => {
    const h = await book({ from: '2027-03-15', to: '2027-03-16' });
    const other = await book({ from: '2027-03-12', to: '2027-03-13' });
    await expect(handOver(h.id, {}, T)).rejects.toThrow('all out on 12 March');
    await cancelHire(other.id);
    expect(await handOver(h.id, { depositTaken: true }, T)).toMatchObject({ status: 'out', from: T, depositTaken: true });
    await expect(handOver(h.id, {}, T)).rejects.toThrow('already gone out');
  });
  it('only goes one way', async () => {
    const h = await book();
    await expect(takeBack(h.id, { backOn: T }, T)).rejects.toThrow('isn’t out');
    await handOver(h.id, {}, T);
    await expect(cancelHire(h.id)).rejects.toThrow('hasn’t gone out'); await expect(book({}, h.id)).rejects.toThrow('hasn’t gone out');
    for (const backOn of ['2027-03-09', '2027-03-11', 'x']) await expect(takeBack(h.id, { backOn }, T)).rejects.toThrow('Choose the day');
    await takeBack(h.id, { backOn: T, notes: 'Scratched' }, T);
    expect(await returnDeposit(h.id)).toMatchObject({ status: 'back', notes: 'Scratched', depositReturned: true });
  });
  it('won’t change dates that have been invoiced', async () => {
    const h = await book({ from: '2027-03-12', to: '2027-03-14' }), inv = await invoiceHire(h.id, VAT, T);
    await expect(book({ to: '2027-03-20' }, h.id)).rejects.toThrow('Void that invoice');
    await expect(handOver(h.id, {}, T)).rejects.toThrow('been invoiced');
    await db.invoices.update(inv.id, { status: 'void' }); await book({ from: '2027-03-12', to: '2027-03-20' }, h.id);
    expect((await handOver(h.id, {}, T)).from).toBe(T);
  });
  it('checks what’s typed', async () => {
    for (const bad of [{ name: ' ' }, { quantity: 0 }, { quantity: 1.5 }, { dayRate: NaN }, { dayRate: -1 }, { weekRate: -1 }]) await expect(saveHireItem({ ...item, ...bad })).rejects.toThrow();
    for (const bad of [{ contactId: undefined }, { from: '' }, { to: '2027-03-01' }, { to: '2030-01-01' }, { lines: [] }, { lines: [{ itemId: 'gone', name: '', quantity: 1, dayRate: 0 }] }, { lines: [{ itemId: item.id, name: '', quantity: 0, dayRate: 0 }] }, { deposit: -1 }]) await expect(book(bad), JSON.stringify(bad)).rejects.toThrow();
    expect(await db.hires.count()).toBe(0);
  });
});
