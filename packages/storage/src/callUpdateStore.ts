// packages/storage/src/callUpdateStore.ts
//
// Saves what someone agreed to from a call (callUpdates.ts). Each one goes
// through the same code as doing it by hand, so sales steps still apply. It's
// all in one transaction: either it's saved and marked as answered, or neither.

import { recordYes } from './callFollowUp';
import { changeReview, makeTask, CallReview } from './callReviewStore';
import { callUpdates, Update } from './callUpdates';
import { cleanNames } from './competitors';
import { setRivals } from './competitorStore';
import { addCustomerNote } from './customerNotes';
import { db, Contact, EmployeeProfile } from './db';
import { isEmail } from './mailer';
import { moveCustomer } from './salesStepStore';

const today = () => new Date().toLocaleDateString('sv-SE');
const answered = (me: EmployeeProfile, id: string, key: string, as: 'saved' | 'no') => changeReview(me, id, (r) => ({ ...r, decided: { ...r.decided, [key]: as } }));

/** Leaves the record alone, and doesn't suggest it again. */
export const skipUpdate = (me: EmployeeProfile, id: string, key: string): Promise<CallReview> => answered(me, id, key, 'no');

async function set(id: number, change: Partial<Contact>) {
  const now = new Date().toISOString();
  await db.contacts.update(id, { ...change, synced: false, updatedAt: now });
  await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id, ...change, updatedAt: now }, timestamp: Date.parse(now) });
}

/** `value` is what's in the box, for a date or an amount somebody changed. */
export async function saveUpdate(me: EmployeeProfile, id: string, u: Update, value = u.value): Promise<void> {
  await db.transaction('rw', [db.callReviews, db.callScores, db.callLogs, db.employees, db.contacts, db.outbox, db.auditLogs, db.settings, db.jobs, db.quotes, db.contracts, db.approvals, db.tasks], async () => {
    const r = await changeReview(me, id, (x) => x), c = r.contactId == null ? undefined : await db.contacts.get(r.contactId);
    if (!c) throw new Error('That customer isn’t here any more.');
    // Worked out again: a colleague may have done it, or someone may have pressed twice.
    if (!callUpdates(r, c, { today: today(), nextDay: today() }).some((x) => x.key === u.key)) throw new Error('That’s already been dealt with.');
    switch (u.kind) {
      case 'note': await addCustomerNote(c.id!, `From a call with ${r.employeeName}: ${u.value}`); break;
      case 'rival': await setRivals(c.id!, [...cleanNames(c.rivals), u.value]); break;
      case 'email': if (!isEmail(u.value)) throw new Error('That isn’t an email address.'); await set(c.id!, { email: u.value }); break;
      case 'value': {
        const n = Math.round(Number(value) * 100) / 100;
        if (!(n > 0 && n <= 1e9)) throw new Error('Check what it’s worth.');
        await set(c.id!, { dealValue: n }); break;
      }
      case 'yes': await recordYes(c.id!, true); break;
      case 'stage': {
        const { moved, left } = await moveCustomer(c.id!, u.value as Contact['stage'], me.name);
        if (!moved) throw new Error(`They can’t move to ${u.value} yet. Still to do: ${left.join(', ')}.`);
        if (u.value === 'Winback') await recordYes(c.id!, false);
        break;
      }
      case 'task': {
        const i = r.actions.findIndex((a) => !a.taskId && a.by === 'us' && a.text === u.what);
        await makeTask(me, id, i, value); break;
      }
    }
    await answered(me, id, u.key, 'saved');
  });
}
