// packages/storage/src/callFollowUp.ts
// What happens after a call: the next step someone chose turns into a task on
// the task board and, where it makes sense, moves the contact along the
// pipeline. Rules here; the call screens only collect the choice.

import { db, BoardTask, CallLog, Contact } from './db';
import { moveCustomer } from './salesStepStore';
import { newRecordId } from './contract/ids';

export type NextStep = 'none' | 'said_yes' | 'callback' | 'quote' | 'email' | 'not_interested';

export const NEXT_STEPS: { value: NextStep; label: string }[] = [
  { value: 'none', label: 'Nothing for now' },
  { value: 'said_yes', label: 'Has the price, will order, no objections' },
  { value: 'callback', label: 'Call back' },
  { value: 'quote', label: 'Send a quote' },
  { value: 'email', label: 'Send information by email' },
  { value: 'not_interested', label: 'Not interested' },
];

/** The next step most people pick for each call outcome. */
export function suggestedNextStep(outcome: CallLog['outcome']): NextStep {
  switch (outcome) {
    case 'Spoke with DM': return 'quote';
    case 'Left Voicemail':
    case 'Busy / No Answer':
    case 'Gatekeeper Block': return 'callback';
    default: return 'none';
  }
}

export interface FollowUpPlan {
  task: Omit<BoardTask, 'id'> | null;
  stage: Contact['stage'] | null;
  /** Whether they've agreed to order. Left out when the call didn't settle it. */
  saidYes?: boolean;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(iso.slice(0, 10)) + n * 86400000).toISOString().slice(0, 10);

/**
 * Works out the follow-up for a call. Pure, so it can be tested and shown
 * before anything is saved. `dueOn` defaults to the next working day: not a
 * weekend, nor one of `bankHolidays`.
 */
export function planFollowUp(
  contact: Pick<Contact, 'name' | 'company' | 'stage'>,
  step: NextStep,
  opts: { today: string; dueOn?: string; assignee: string; department?: string; bankHolidays?: Set<string> },
): FollowUpPlan {
  if (step === 'none') return { task: null, stage: null };
  const who = contact.company ? `${contact.name} (${contact.company})` : contact.name;
  let due = opts.dueOn || addDays(opts.today, 1);
  const closed = (d: string) => [0, 6].includes(new Date(Date.parse(d)).getUTCDay()) || !!opts.bankHolidays?.has(d);
  if (!opts.dueOn) while (closed(due)) due = addDays(due, 1);
  const titles: Record<Exclude<NextStep, 'none' | 'not_interested'>, string> = {
    said_yes: `Get the order from ${who}`,
    callback: `Call back ${who}`,
    quote: `Send a quote to ${who}`,
    email: `Email information to ${who}`,
  };
  const early: Contact['stage'][] = ['Prospect', 'Lead', 'Callback', 'Winback'];
  if (step === 'not_interested') {
    // Only early-stage contacts drop back; a customer saying "not now" on one call isn't lost.
    return { task: null, stage: early.includes(contact.stage) && contact.stage !== 'Winback' ? 'Winback' : null, saidYes: false };
  }
  const stage: Contact['stage'] | null =
    step === 'callback' && (contact.stage === 'Prospect' || contact.stage === 'Lead') ? 'Callback'
    : (step === 'quote' || step === 'said_yes') && (contact.stage === 'Prospect' || contact.stage === 'Callback') ? 'Lead'
    : null;
  return {
    task: {
      projectId: (opts.department || 'sales').toLowerCase(),
      title: titles[step],
      assignee: opts.assignee,
      status: 'Backlog',
      startDate: opts.today.slice(0, 10),
      dueDate: due,
      priority: step === 'quote' || step === 'said_yes' ? 'High' : 'Medium',
      progress: 0,
      dependencies: [],
      durationDays: 1,
    },
    stage,
    ...(step === 'said_yes' ? { saidYes: true } : {}),
  };
}

/** Records that they've had the price, said they'll order and have no objections, or that it's no longer so. */
export async function recordYes(contactId: number, yes: boolean, now = new Date().toISOString()): Promise<void> {
  const c = await db.contacts.get(contactId);
  if (!c || (!yes && !c.saidYesAt)) return;
  const change = { saidYesAt: yes ? now : '', updatedAt: now };
  await db.contacts.update(contactId, { ...change, synced: false });
  await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, ...change }, timestamp: Date.parse(now) });
}

/** `left`: sales steps still to do, so they weren't moved. */
export interface FollowUpDone { taskId?: string; stage?: Contact['stage']; left?: string[] }

/** Saves the plan: adds the task and moves the contact. Returns what changed. */
export async function applyFollowUp(contactId: number, plan: FollowUpPlan): Promise<FollowUpDone> {
  const out: FollowUpDone = {};
  if (plan.task) {
    const id = newRecordId();
    await db.tasks.put({ ...plan.task, id });
    out.taskId = id;
  }
  // First, because it can be a sales step.
  if (plan.saidYes !== undefined) await recordYes(contactId, plan.saidYes);
  if (plan.stage) {
    const { moved, left } = await moveCustomer(contactId, plan.stage, plan.task?.assignee || 'Someone');
    if (moved) out.stage = plan.stage;
    else out.left = left;
  }
  return out;
}
