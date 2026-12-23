import { describe, it, expect, beforeEach } from 'vitest';

// The test environment has no browser storage; a small stand-in is enough.
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
(globalThis as any).window ??= globalThis;
import { db } from '../packages/storage/src/db';
import { ensureSelfProfile } from '../packages/storage/src/selfProfile';

beforeEach(async () => { await db.employees.clear(); localStorage.clear(); });

describe('own profile', () => {
  it('is made once from the sign-in, even when asked for twice at the same time', async () => {
    localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: 'terry@gmail.com', name: 'Terry', personal: true, role: 'MD', roleSource: 'personal' }));
    const [a, b] = await Promise.all([ensureSelfProfile('Terry'), ensureSelfProfile('Terry')]);
    expect(a.id).toBe(b.id);
    expect(await db.employees.count()).toBe(1);
    expect(a.department).toBe('MD');
    expect(a.clearanceLevel).toBe(5);
  });
  it('never borrows someone else on the roster', async () => {
    await db.employees.add({ name: 'Boss', department: 'MD', tier: 'Director', role: 'MD', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, clearanceLevel: 5 } as any);
    localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'microsoft', email: 'sam@co.uk', name: 'Sam', personal: false, role: 'Sales', roleSource: 'jobTitle' }));
    const me = await ensureSelfProfile('Sam');
    expect(me.name).toBe('Sam');
    expect(me.department).toBe('Sales');
    expect(me.clearanceLevel).toBe(1);
  });
});
