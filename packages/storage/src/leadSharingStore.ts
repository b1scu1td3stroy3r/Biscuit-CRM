// packages/storage/src/leadSharingStore.ts
//
// Gives new leads to people, and passes them on (leadSharing.ts). Passing on
// happens on one computer, named in the business set-up, while Biscuit is open
// on it: two doing it at once could give one lead to two people.

import { loadStructure } from './approvals';
import { automationDevice } from './automationRunner';
import { db, Contact } from './db';
import { leadHours, leadSharer, LeadTeam, NO_SHARING, Pass, Shared, toPassOn } from './leadSharing';
import { ourBankHolidays } from './leaveSettings';
import { holds, skillKey, skillsOf } from './skills';
import { workspaceIsCurrent } from './workspace';

const day = () => new Date().toLocaleDateString('sv-SE');

async function team(contacts?: Contact[]): Promise<(LeadTeam & { contacts: Contact[] }) | null> {
  const setup = await loadStructure(), sharing = setup.leadSharing ?? NO_SHARING, territories = setup.territories ?? [];
  if (!territories.length && !sharing.rules.length && !sharing.others.length) return null;
  const [roster, leave, all, skills, training, modules] = await Promise.all([db.employees.toArray(), db.leaveRequests.toArray(), contacts ?? db.contacts.toArray(), db.staffSkills.toArray(), db.trainingAssignments.toArray(), db.trainingModules.toArray()]);
  const today = day();
  return { sharing, territories, roster, leave, contacts: all, today, skilled: (s) => roster.filter((p) => p.status !== 'Dormant' && holds(skillsOf(p.id, skills, training, modules), skillKey(s), today)).map((p) => p.name) };
}

export type Sharer = (c: Partial<Contact>, asked?: string) => Shared | null;
/** Null for a business that hasn't said who gets leads. */
export async function loadSharer(contacts?: Contact[]): Promise<Sharer | null> {
  const t = await team(contacts);
  return t && leadSharer(t);
}
export const sharedTo = (g: Shared): Pick<Contact, 'accountManager' | 'ownerId' | 'sharedOut'> => ({ accountManager: g.person.name, ownerId: g.person.id, sharedOut: { to: g.person.name, at: g.at, why: g.why } });

const SAY: Record<Pass['reason'], string> = { off: 'is off', late: 'hadn’t replied in time' };
let busy = false;
/** One look for leads to pass on. Does nothing unless this is the computer that does it. */
export async function passLeadsOn(now = Date.now()): Promise<number> {
  if (busy || !workspaceIsCurrent()) return 0;
  busy = true;
  try {
    if ((await loadStructure()).leadSharing?.cover?.device !== automationDevice()) return 0;
    const t = await team();
    if (!t) return 0;
    const [calls, enquiries, quotes, setup, holidays] = await Promise.all([db.callLogs.toArray(), db.enquiries.toArray(), db.quotes.toArray(), loadStructure(), ourBankHolidays()]);
    const list = toPassOn({ ...t, calls, enquiries, quotes, hours: leadHours(setup.tickets), holidays }, now);
    if (!list.length || !workspaceIsCurrent()) return 0;
    return await db.transaction('rw', db.contacts, db.outbox, db.auditLogs, async () => {
      let done = 0;
      const at = new Date(now).toISOString();
      for (const p of list) {
        const c = await db.contacts.get(p.id);
        // Somebody may have taken it on while this was being worked out.
        if (!c || c.accountManager !== p.from || c.sharedOut?.to !== p.from) continue;
        const change = { accountManager: p.to.name, ownerId: p.to.id, sharedOut: { to: p.to.name, at: p.at, why: p.why, had: p.had }, updatedAt: at };
        await db.contacts.update(p.id, { ...change, synced: false });
        await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: p.id, ...change }, timestamp: now });
        await db.auditLogs.add({ timestamp: at, actor: 'Biscuit', action: 'LEAD_PASSED_ON', entityId: c.accountNumber, details: `${p.name} went from ${p.from} to ${p.to.name}: ${p.from} ${SAY[p.reason]}, and nobody had replied.` });
        done++;
      }
      return done;
    });
  } finally { busy = false; }
}

/** Every five minutes while Biscuit is open. Returns a function that stops it. */
export function startPassingOn(everyMs = 300_000): () => void {
  const run = () => { passLeadsOn().catch(console.warn); };
  const first = setTimeout(run, 20_000), timer = setInterval(run, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
