// packages/storage/src/territoryStore.ts
// Handing customers to whoever covers their area (territories.ts).

import { dayHere } from './country';
import { db, Contact } from './db';
import { loadStructure } from './approvals';
import { Given, leadPicker, Territory } from './territories';

export type Picker = (c: Partial<Contact>) => Given | null;

/** Null for a business with no territories, so nothing else has to be read. */
export async function loadPicker(territories?: Territory[], contacts?: Contact[]): Promise<Picker | null> {
  const setup = await loadStructure(), list = territories ?? setup.territories ?? [];
  if (!list.length) return null;
  const [roster, leave, all] = await Promise.all([db.employees.toArray(), db.leaveRequests.toArray(), contacts ?? db.contacts.toArray()]);
  return leadPicker({ territories: list, roster, leave, contacts: all, today: dayHere(), turns: setup.leadSharing?.turns });
}

/** A person chose this, so Biscuit's own sharing out (leadSharing.ts) leaves it alone. */
export const givenTo = (g: Given): Pick<Contact, 'accountManager' | 'ownerId'> => ({ accountManager: g.person.name, ownerId: g.person.id });

/** 'unowned' has nobody, or somebody who isn't on the roster any more. */
export type Who = 'unowned' | 'all';
export interface Move { id: number; name: string; from: string; to: string; territory: string }

/** What sharing out would change. Nothing is saved. */
export async function planShareOut(who: Who, territories?: Territory[]): Promise<{ moves: Move[]; noArea: number }> {
  const [contacts, roster, structure] = await Promise.all([db.contacts.toArray(), db.employees.toArray(), loadStructure()]);
  const live = contacts.filter((c) => !c.isDeleted);
  const staff = new Set(roster.filter((p) => p.status !== 'Dormant').map((p) => p.name.trim().toLowerCase()));
  const owned = (c: Contact) => staff.has((c.accountManager || '').trim().toLowerCase());
  const list = territories ?? structure.territories ?? [];
  const todo = live.filter((c) => who === 'all' || !owned(c));
  // Whoever is being shared out doesn't count towards anyone's leads yet.
  const pick = await loadPicker(list, who === 'all' ? [] : live.filter(owned));
  const moves: Move[] = [];
  let noArea = 0;
  for (const c of todo) {
    const g = pick?.(c);
    if (!g) { noArea++; continue; }
    // Already with someone who covers it: moving them round the team would help nobody.
    if (owned(c) && g.territory.people.some((n) => n.trim().toLowerCase() === c.accountManager!.trim().toLowerCase())) continue;
    moves.push({ id: c.id!, name: c.company || c.name, from: c.accountManager || '', to: g.person.name, territory: g.territory.name });
  }
  return { moves, noArea };
}

/** Makes the moves that were shown, skipping anyone changed since. Returns how many moved. */
export async function shareOut(moves: Move[], by: string): Promise<number> {
  const roster = await db.employees.toArray();
  return db.transaction('rw', db.contacts, db.outbox, db.auditLogs, async () => {
    const now = new Date().toISOString();
    let done = 0;
    const each = new Map<string, number>();
    for (const m of moves) {
      const c = await db.contacts.get(m.id);
      const person = roster.find((p) => p.name === m.to);
      if (!c || !person || (c.accountManager || '') !== m.from) continue;
      const change = { accountManager: person.name, ownerId: person.id, updatedAt: now };
      await db.contacts.update(m.id, { ...change, synced: false });
      await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: m.id, ...change }, timestamp: Date.parse(now) });
      done++;
      each.set(m.to, (each.get(m.to) || 0) + 1);
    }
    if (done) await db.auditLogs.add({ timestamp: now, actor: by || 'Someone', action: 'TERRITORIES', entityId: 'Contacts', details: `Shared out ${done} customer${done === 1 ? '' : 's'} by area: ${[...each].map(([n, k]) => `${n} ${k}`).join(', ')}` });
    return done;
  });
}
