// packages/storage/src/salesStepStore.ts
//
// Moving customers between stages, checked against the business's sales steps.
// Everything that changes a stage goes through moveCustomer, so there's one
// answer to "can they move on yet?".

import { db, Contact, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { loadLocks, ownDetail } from './locks';
import { approversFor } from './businessStructure';
import { ApprovalRequest, loadStructure, requestApproval } from './approvals';
import { Evidence, nextGuarded, outstanding, SalesStep, Stage, stepLabel, stepsForMove, stepState, StepState } from './salesSteps';

/** A step that asks for a locked field can't be checked by people who can't see it, so it's left out for everyone. */
const stepsInUse = async (): Promise<SalesStep[]> => { const [setup, locks] = await Promise.all([loadStructure(), loadLocks()]); return (setup.salesSteps ?? []).filter((s) => !s.field || !locks.has(ownDetail(s.field))); };

export async function evidenceFor(contactId: number): Promise<Evidence> {
  const [calls, jobs, quotes, contracts, skips] = await Promise.all([
    db.callLogs.where('contactId').equals(contactId).toArray(),
    db.jobs.where('contactId').equals(contactId).toArray(),
    db.quotes.where('contactId').equals(contactId).toArray(),
    db.contracts.where('contactId').equals(contactId).toArray(),
    skipRequests(contactId),
  ]);
  return { calls, jobs, quotes, contracts, skips };
}

const skipRequests = (contactId: number): Promise<ApprovalRequest[]> =>
  db.approvals.filter((a) => a.kind === 'sales_steps' && a.contactId === contactId).toArray();

async function check(c: Contact, wanted: (steps: SalesStep[]) => SalesStep[]): Promise<StepState[]> {
  const steps = wanted(await stepsInUse());
  if (!steps.length || c.id == null) return [];
  const e = await evidenceFor(c.id);
  return steps.map((s) => stepState(s, c, e));
}

/** What's still to do before this customer can move there. */
export async function stepsLeft(contactId: number, to: Stage): Promise<StepState[]> {
  const c = await db.contacts.get(contactId);
  return c ? outstanding(await check(c, (all) => stepsForMove(all, c.stage, to))) : [];
}

export interface StepView { to: Stage; states: StepState[]; /** The latest request to skip, if it's waiting or was sent back. */ request?: ApprovalRequest }
export async function stepView(contactId: number): Promise<StepView | null> {
  const c = await db.contacts.get(contactId);
  const next = c && nextGuarded(await stepsInUse(), c.stage);
  if (!next) return null;
  const from = typeof c.stepsFrom === 'string' ? c.stepsFrom : '';
  const request = (await skipRequests(contactId)).filter((r) => r.status !== 'withdrawn' && r.createdAt >= from).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return { to: next.to, states: await check(c, () => next.steps), request: request && request.status !== 'approved' ? request : undefined };
}

async function saveContact(contactId: number, change: Partial<Contact>, now: string) {
  await db.contacts.update(contactId, { ...change, synced: false, updatedAt: now });
  await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, ...change, updatedAt: now }, timestamp: Date.parse(now) });
}

/**
 * Moves a customer, unless a step is still to do; then nothing changes and those
 * steps come back. `because` is for what has already happened, such as an order:
 * the customer moves anyway, and the steps missed go in the audit log.
 */
export async function moveCustomer(contactId: number, to: Stage, by: string, because?: string): Promise<{ moved: boolean; left: string[] }> {
  const c = await db.contacts.get(contactId);
  if (!c) return { moved: false, left: [] };
  const left = (await stepsLeft(contactId, to)).map((s) => stepLabel(s.step));
  if (left.length && !because) return { moved: false, left };
  const now = new Date().toISOString();
  // Being won back starts the steps again.
  await saveContact(contactId, { stage: to, ...(to === 'Winback' && c.stage !== 'Winback' ? { stepsFrom: now } : {}) }, now);
  if (left.length) await log(by, c, `${because}: moved to "${to}" without: ${left.join(', ')}`, now);
  return { moved: true, left };
}

const log = (actor: string, c: Contact, details: string, timestamp = new Date().toISOString()) =>
  db.auditLogs.add({ timestamp, actor: actor || 'Someone', action: 'SALES_STEPS', entityId: `Contact_${c.id}`, details: `${c.name} [${c.accountNumber}]: ${details}` });

export async function tickStep(contactId: number, step: SalesStep, done: boolean, by: string): Promise<void> {
  if (step.kind !== 'tick') return;
  await db.transaction('rw', db.contacts, db.outbox, async () => {
    const c = await db.contacts.get(contactId);
    if (!c) return;
    const { [step.id]: _, ...rest } = (c.stepsDone && typeof c.stepsDone === 'object' ? c.stepsDone : {}) as Record<string, unknown>;
    const now = new Date().toISOString();
    await saveContact(contactId, { stepsDone: done ? { ...rest, [step.id]: { by: by || 'Someone', at: now } } : rest }, now);
  });
}

/**
 * Asks to skip what's still to do. Someone senior enough skips it themselves,
 * and their reason is kept just the same.
 */
export async function askToSkip(contactId: number, to: Stage, reason: string, me: EmployeeProfile): Promise<'skipped' | 'asked'> {
  const why = reason.trim();
  if (!why) throw new Error('Say why it’s fine to skip.');
  const c = await db.contacts.get(contactId);
  const left = await stepsLeft(contactId, to);
  if (!c || !left.length) throw new Error('There’s nothing left to skip.');
  const rank = Math.max(...left.map((s) => s.step.skip)) as 0 | 1 | 2 | 3;
  const what = left.map((s) => stepLabel(s.step));
  const extra = { contactId, steps: left.map((s) => s.step.id) };
  const title = `${c.company || c.name}, to move to ${to}`;
  const reasons = [...what.map((w) => `Not done: ${w}`), `Why: ${why}`];
  // The customer's local number differs between computers, so requests are matched on contactId, which team sync translates.
  for (const r of await skipRequests(contactId)) if (r.status === 'pending') await db.approvals.update(r.id, { status: 'withdrawn' });
  const { selfApproves } = approversFor(rank, me, await db.employees.toArray());
  if (!selfApproves) {
    await requestApproval('sales_steps', newRecordId(), title, Number(c.dealValue) || 0, { rank, reasons }, me, extra);
    return 'asked';
  }
  const now = new Date().toISOString();
  await db.approvals.put({
    id: newRecordId(), kind: 'sales_steps', ref: newRecordId(), title, amount: Number(c.dealValue) || 0, reasons, needRank: rank, ...extra,
    requestedBy: me.name, requestedById: me.id, approverIds: [], status: 'approved', decidedBy: me.name, decidedAt: now, note: why, createdAt: now,
  });
  await log(me.name, c, `skipped before "${to}": ${what.join(', ')}. ${why}`, now);
  return 'skipped';
}
