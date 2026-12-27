// packages/storage/src/selfProfile.ts
// The signed-in person's own roster entry, made from their sign-in the first
// time they use Biscuit. Never borrow someone else's entry.

import { db, EmployeeProfile } from './db';
import { loadIdentity } from './identity';

/** Still just as signing in made it: nobody has given them a job title. */
export const asSignedIn = (p: Partial<EmployeeProfile>) => p.role === (p.department === 'MD' ? 'Managing Director' : `${p.department} team`);
/** Made by signing in without an email address. */
export const madeBySigningIn = (p: Partial<EmployeeProfile>) => !p.email?.trim() && !!p.name && asSignedIn(p);
const sameName = (a?: string, b?: string) => !!a?.trim() && a.trim().toLowerCase() === b?.trim().toLowerCase();

/**
 * Whether two roster entries are one person when there's no email to go by:
 * someone who signed in with only a name, and the entry their business made for
 * them. 'theirs' means this device's entry gives way to the other, 'ours' that it
 * stays as it is. Without this they'd be on the roster twice, and anything sent to
 * one of them, such as a claim to approve, would never reach the other.
 */
export function samePersonByName(mine: Partial<EmployeeProfile>, theirs: Partial<EmployeeProfile>): 'ours' | 'theirs' | null {
  if (!sameName(mine.name, theirs.name)) return null;
  if (madeBySigningIn(theirs)) return 'ours';
  if (madeBySigningIn(mine)) return 'theirs';
  // The entry they took over, coming back from their own computer.
  return !mine.email?.trim() && !theirs.email?.trim() && mine.role === theirs.role && mine.department === theirs.department && mine.tier === theirs.tier ? 'ours' : null;
}

export function findSelf(roster: EmployeeProfile[], name: string, email?: string): EmployeeProfile | undefined {
  const e = (email || '').trim().toLowerCase();
  return (e && roster.find(p => (p.email || '').trim().toLowerCase() === e)) || named(roster, name);
}

/** The entry the business made for them, over one made by signing in. */
function named(roster: EmployeeProfile[], name: string) {
  const all = roster.filter((p) => sameName(p.name, name));
  return all.find((p) => !madeBySigningIn(p)) ?? all[0];
}

const inFlight = new Map<string, Promise<EmployeeProfile>>();

/** Safe to call from several screens at once: only one entry is ever made. */
export function ensureSelfProfile(name: string, dealsClosed = 0): Promise<EmployeeProfile> {
  // The screen starts with a placeholder name until the sign-in loads; never make an entry under it.
  const signedIn = loadIdentity()?.name?.trim();
  if (name === 'Managing Director' && signedIn) name = signedIn;
  const key = name.trim().toLowerCase();
  let p = inFlight.get(key);
  if (!p) {
    p = makeSelf(name, dealsClosed).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
  }
  return p;
}

/**
 * Earlier versions made this entry when Biscuit was opened, before anyone had
 * signed in: a "Managing Director" with junior Sales access.
 */
function isPlaceholder(p: EmployeeProfile): boolean {
  return p.name === 'Managing Director' && !p.email && p.department === 'Sales' && p.role === 'Sales team' && p.clearanceLevel === 1;
}

async function makeSelf(name: string, dealsClosed: number): Promise<EmployeeProfile> {
  const who = loadIdentity();
  if (!who?.role) throw new Error('Nobody has signed in yet.');
  const roster = await db.employees.toArray();
  const placeholder = roster.find(isPlaceholder);
  const found = findSelf(roster.filter((p) => p !== placeholder), name, who.email);
  if (found) {
    // Earlier versions named everyone "Managing Director"; take the real name from the sign-in.
    if (found.name === 'Managing Director' && name.trim() && name !== found.name && found.id != null) {
      await db.employees.update(found.id, { name: name.trim() });
      return { ...found, name: name.trim() };
    }
    return found;
  }
  const dept = who.role as EmployeeProfile['department'];
  const mine = {
    name,
    email: who.email,
    role: who.jobTitle || (dept === 'MD' ? 'Managing Director' : `${dept} team`),
    department: dept,
    tier: (dept === 'MD' ? 'Director' : 'Staff') as EmployeeProfile['tier'],
    clearanceLevel: (dept === 'MD' ? 5 : 1) as EmployeeProfile['clearanceLevel'],
  };
  if (placeholder?.id) {
    // It was theirs all along, so keep its number and any points earned.
    await db.employees.update(placeholder.id, mine);
    return { ...placeholder, ...mine };
  }
  const initial: EmployeeProfile = { ...mine, status: 'Active', xp: 0, level: 1, dealsClosed, handoverActive: false };
  const id = await db.employees.add(initial);
  return { ...initial, id };
}
