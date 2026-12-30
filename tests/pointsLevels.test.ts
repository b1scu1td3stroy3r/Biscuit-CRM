import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadStructure, saveStructure } from '../packages/storage/src/approvals';
import { db } from '../packages/storage/src/db';
import { cleanLoyalty, levelOf, Loyalty, loyaltyProblem, pointsOf, standing } from '../packages/storage/src/loyalty';
import { giveLoyaltyReward, undoPoints, usePoints } from '../packages/storage/src/loyaltyStore';

const T = '2026-12-30', c: any = { id: 1, name: 'Pat', accountNumber: 'A1' };
const inv = (id: string, net: number, issueDate = '2026-06-01', o: any = {}): any => ({ id, number: id, contactId: 1, customerName: 'Pat', issueDate, status: 'paid', currency: 'GBP', fxRate: 1, lines: [{ description: 'x', quantity: 1, unitPrice: net, vatCode: 'standard' }], payments: [{ id: 'p', date: issueDate, amount: net * 1.2, method: 'Bank Transfer' }], ...o });
const l = (o: Partial<Loyalty> = {}): Loyalty => ({ spend: 500, off: 10, days: 90, since: '2026-01-01', ...o });
const points = { per: 2, rewards: [{ id: 'coffee', name: 'Coffee', points: 50 }, { id: 'lunch', name: 'Lunch', points: 500 }] };
const levels = [{ id: 'g', name: 'Gold', spend: 1000, gets: 'Free delivery' }, { id: 's', name: 'Silver', spend: 200, gets: '' }];
beforeEach(async () => {
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  for (const t of db.tables) await t.clear();
});

describe('levels', () => {
  const at = (...is: any[]) => { const v = levelOf(c, is, [], l({ levels }), T); return [v.level?.name, v.next?.name, v.more]; };
  it('go by what’s been paid in the last 12 months', () => {
    expect([at(), at(inv('a', 199)), at(inv('a', 200)), at(inv('a', 1000))]).toEqual([[undefined, 'Silver', 200], [undefined, 'Silver', 1], ['Silver', 'Gold', 800], ['Gold', undefined, 0]]);
    expect(at(inv('a', 900), inv('b', 100, '2025-12-31'))[0]).toBe('Gold');
    expect(at(inv('a', 900), inv('b', 100, '2025-12-30'))[0]).toBe('Silver');
    expect(at(inv('a', 1000, '2026-06-01', { status: 'sent', payments: [] }))[0]).toBeUndefined();
  });
});

describe('points', () => {
  const set = async (o: Partial<Loyalty> = {}) => { const s = await loadStructure(); await saveStructure({ ...s, loyalty: l({ points, ...o }) }); await db.contacts.put(c); };
  it('are earned on what’s been paid, whole ones only', () => {
    const has = (net: number, used: any[] = []) => pointsOf(c, net, used, l({ points })).left;
    expect([has(0), has(100), has(10.49), has(10.5), has(0.29)]).toEqual([0, 200, 20, 21, 0]);
    const u = (o = {}) => ({ id: 'u', contactId: 1, what: 'Coffee', points: 50, by: 'Jo', at: '2026-05-01T00:00:00Z', updatedAt: '', ...o });
    expect([has(100, [u()]), has(100, [u({ undoneBy: 'Jo' })]), has(100, [u({ contactId: 2 })]), has(100, [u({ at: '2025-05-01T00:00:00Z' })]), has(10, [u()])]).toEqual([150, 200, 200, 200, -30]);
  });
  it('can’t be spent twice, or on more than they’ve got', async () => {
    await set(); await db.invoices.add(inv('a', 40));
    await expect(usePoints(1, 'lunch', 'Jo')).rejects.toThrow('Lunch takes 500 points, and they have 80.');
    const u = await usePoints(1, 'coffee', 'Jo');
    await expect(usePoints(1, 'coffee', 'Jo')).rejects.toThrow('they have 30');
    await undoPoints(u.id, 'Mo');
    await usePoints(1, 'coffee', 'Jo');
    expect((await db.pointsUsed.toArray()).filter((x) => x.undoneBy)).toHaveLength(1);
    await expect(usePoints(1, 'gone', 'Jo')).rejects.toThrow(/isn’t offered/);
  });
  it('replace codes, so nobody’s rewarded twice', async () => {
    await set(); await db.invoices.add(inv('a', 5000));
    expect(standing(c, [inv('a', 5000)], [], [], l({ points })).due).toBe(0);
    expect(standing(c, [inv('a', 5000)], [], [], l()).due).toBe(10);
    await expect(giveLoyaltyReward(1, 'Jo', T)).rejects.toThrow(/points now/);
  });
});

describe('setting it up', () => {
  it('keeps what it knows, and says what’s wrong', () => {
    expect(cleanLoyalty(l({ points, levels }))).toEqual(l({ points, levels }));
    expect(cleanLoyalty({ ...l(), levels: 'x', points: 'y' })).toEqual(l());
    for (const [o, m] of [[{ levels: [{ ...levels[0], name: ' ' }] }, /name/], [{ levels: [{ ...levels[0], spend: NaN }] }, /spending/], [{ levels: [levels[0], { ...levels[1], spend: 1000 }] }, /same spending/], [{ points: { per: NaN, rewards: points.rewards } }, /points for each/], [{ points: { per: 1, rewards: [] } }, /spent on/], [{ points: { per: 1, rewards: [{ id: 'a', name: 'A', points: 1.5 }] } }, /whole number/]] as const) expect(loyaltyProblem(cleanLoyalty(l(o as any))!)).toMatch(m);
    expect(loyaltyProblem(l({ points, levels }))).toBeNull();
  });
});
