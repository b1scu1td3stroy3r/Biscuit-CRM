// packages/storage/src/selfProfile.ts
// The signed-in person's own roster entry, made from their sign-in the first
// time they use Biscuit. Never borrow someone else's entry.

import { db, EmployeeProfile } from './db';
import { loadIdentity } from './identity';

export function findSelf(roster: EmployeeProfile[], name: string, email?: string): EmployeeProfile | undefined {
  const e = (email || '').trim().toLowerCase();
  return (e && roster.find(p => (p.email || '').trim().toLowerCase() === e)) || roster.find(p => p.name.trim().toLowerCase() === name.trim().toLowerCase());
}

const inFlight = new Map<string, Promise<EmployeeProfile>>();

/** Safe to call from several screens at once: only one entry is ever made. */
export function ensureSelfProfile(name: string, dealsClosed = 0): Promise<EmployeeProfile> {
  const key = name.trim().toLowerCase();
  let p = inFlight.get(key);
  if (!p) {
    p = makeSelf(name, dealsClosed).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
  }
  return p;
}

async function makeSelf(name: string, dealsClosed: number): Promise<EmployeeProfile> {
  const who = loadIdentity();
  const roster = await db.employees.toArray();
  const found = findSelf(roster, name, who?.email);
  if (found) return found;
  const dept = (who?.role || 'Sales') as EmployeeProfile['department'];
  const initial: EmployeeProfile = {
    name,
    email: who?.email,
    role: who?.jobTitle || (dept === 'MD' ? 'Managing Director' : `${dept} team`),
    department: dept,
    tier: dept === 'MD' ? 'Director' : 'Staff',
    clearanceLevel: dept === 'MD' ? 5 : 1,
    status: 'Active',
    xp: 0,
    level: 1,
    dealsClosed,
    handoverActive: false,
  };
  const id = await db.employees.add(initial);
  return { ...initial, id };
}
