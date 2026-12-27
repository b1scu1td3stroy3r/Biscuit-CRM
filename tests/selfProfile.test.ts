import { describe, it, expect, beforeEach } from 'vitest';

// The test environment has no browser storage; a small stand-in is enough.
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
(globalThis as any).window ??= globalThis;
import { canManageUsers } from '../lib/permissions';
import { db } from '../packages/storage/src/db';
import { ensureSelfProfile } from '../packages/storage/src/selfProfile';

beforeEach(async () => { await db.employees.clear(); localStorage.clear(); });

describe('own profile', () => {
  it('is made once from the sign-in, even when asked for twice at the same time', async () => {
    localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: 'alex@gmail.com', name: 'Alex', personal: true, role: 'MD', roleSource: 'personal' }));
    const [a, b] = await Promise.all([ensureSelfProfile('Alex'), ensureSelfProfile('Alex')]);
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
  const ghost = { name: 'Managing Director', role: 'Sales team', department: 'Sales', tier: 'Staff', clearanceLevel: 1, status: 'Active', xp: 20, level: 1, dealsClosed: 0, handoverActive: false } as any;
  const signInAs = (o: object) => localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'microsoft', email: 'boss@outlook.com', name: 'Bo Boss', personal: true, role: 'MD', roleSource: 'personal', ...o }));

  it('is not made before anyone has signed in or chosen a role', async () => {
    await expect(ensureSelfProfile('Managing Director')).rejects.toThrow('signed in');
    signInAs({ role: null });
    await expect(ensureSelfProfile('Bo Boss')).rejects.toThrow('signed in');
    expect(await db.employees.count()).toBe(0);
  });
  it.each(['Bo Boss', 'Managing Director'])('takes over the entry older versions made before sign-in (shown as %s)', async (name) => {
    const id = await db.employees.add(ghost);
    signInAs({});
    const me = await ensureSelfProfile(name);
    // The placeholder screen name is never used: the entry takes the signed-in name.
    expect(me).toMatchObject({ id, name: 'Bo Boss', email: 'boss@outlook.com', department: 'MD', clearanceLevel: 5, xp: 20 });
    expect(canManageUsers(await db.employees.get(id))).toBe(true);
    expect(await db.employees.count()).toBe(1);
  });
  it('is the entry the business made, if signing in had made a second one', async () => {
    const base = { name: 'Rajan Mistry', department: 'Finance', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, clearanceLevel: 1 };
    await db.employees.add({ ...base, role: 'Finance team', tier: 'Staff', email: '' } as any);
    const real = await db.employees.add({ ...base, role: 'Finance Director', tier: 'Director' } as any);
    localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'local', email: '', name: 'Rajan Mistry', personal: false, role: 'Finance', roleSource: 'picked' }));
    expect((await ensureSelfProfile('Rajan Mistry')).id).toBe(real);
    expect(await db.employees.count()).toBe(2);
  });
});
