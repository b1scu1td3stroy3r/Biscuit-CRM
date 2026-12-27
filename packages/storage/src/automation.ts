// packages/storage/src/automation.ts
//
// Automations: when something happens to a customer, work through a list of
// steps (wait, check, email, add a task, move them along). Rules only; the
// database and mailbox side is automationRunner.ts.
//
// Biscuit has no server, so an automation runs on the one computer that
// switched it on, while Biscuit is open there. That also means two people's
// computers can't both email the same customer.

import type { CallLog, Contact, CustomerTicket } from './db';
import { newRecordId } from './contract/ids';
import { belongsTo, daysOverdue, Invoice, isOpen } from './invoicing';
import { scoreLeads } from './leadScore';
import { marketingBlock, unknownMergeFields } from './marketing';
import type { Quote } from './quoting';

export type TriggerKind = 'customer_added' | 'stage' | 'lead_hot' | 'quote_sent' | 'quote_accepted' | 'invoice_paid' | 'invoice_overdue' | 'ticket_resolved';

export const TRIGGERS: { kind: TriggerKind; label: string; hint: string }[] = [
  { kind: 'customer_added', label: 'A customer or lead is added', hint: 'Not ones imported from a file.' },
  { kind: 'stage', label: 'Someone moves to a pipeline stage', hint: 'At most once every 30 days for each customer.' },
  { kind: 'lead_hot', label: 'A lead becomes hot', hint: 'They’ve said they’ll order, or accepted a quote. At most once every 30 days for each lead.' },
  { kind: 'quote_sent', label: 'A quote is sent', hint: 'Each version of a quote counts.' },
  { kind: 'quote_accepted', label: 'A quote is accepted', hint: '' },
  { kind: 'invoice_paid', label: 'An invoice is paid in full', hint: '' },
  { kind: 'invoice_overdue', label: 'An invoice goes overdue', hint: 'Payment reminders have their own setting in Invoices.' },
  { kind: 'ticket_resolved', label: 'A customer ticket is resolved', hint: '' },
];

export type Condition =
  | { kind: 'stage_is' | 'stage_is_not'; stage: Contact['stage'] }
  | { kind: 'source_is'; source: string }
  | { kind: 'value_at_least'; amount: number }
  | { kind: 'quote_unanswered' }
  | { kind: 'invoice_unpaid' };

export type Step =
  | { id: string; kind: 'wait'; amount: number; unit: 'hours' | 'days' }
  | { id: string; kind: 'only_if'; condition: Condition }
  | { id: string; kind: 'email'; subject: string; body: string; /** About something they bought or asked for, so not marketing. */ service: boolean }
  | { id: string; kind: 'task'; title: string; dueInDays: number }
  | { id: string; kind: 'move'; stage: Contact['stage'] };

export interface Match { key: string; contactId: number; /** The quote, invoice or ticket that set it off. */ ref?: string }

export interface Automation {
  id: string;
  name: string;
  enabled: boolean;
  trigger: { kind: TriggerKind; stage?: Contact['stage'] };
  steps: Step[];
  /** Hold each email for someone to read and send. On for new automations. */
  review: boolean;
  /** Marketing emails may go to company addresses with no consent recorded (PECR allows it unless they object). */
  includeBusinessUnknown: boolean;
  /** The computer it runs on, set when switched on. */
  deviceId?: string;
  enabledAt?: string;
  /** What already matched, so only new things set it off. */
  seen: string[];
  /** More matched at once than looks right, so someone decides first. */
  held: Match[];
  unsubKey: string;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = 'waiting' | 'working' | 'review' | 'done' | 'stopped' | 'failed';

export interface AutomationRun {
  id: string;
  automationId: string;
  automationName: string;
  contactId: number;
  contactName: string;
  ref?: string;
  /** A copy, so editing the automation doesn't change what someone part-way through gets. */
  steps: Step[];
  at: number;
  status: RunStatus;
  dueAt: string;
  claimedAt?: string;
  /** Someone has read this step's email and pressed Send. */
  approved?: boolean;
  /** The address they were shown when they pressed it. */
  approvedTo?: string;
  log: { at: string; text: string }[];
  startedAt: string;
  updatedAt: string;
}

export interface World { contacts: Contact[]; quotes: Quote[]; invoices: Invoice[]; tickets: CustomerTicket[]; calls: CallLog[] }

/** More new matches than this in one go is an import or a first sync, not a day's work. */
export const SURGE = 25;
export const STAGE_REST_DAYS = 30;

export function newStep(kind: Step['kind']): Step {
  const id = newRecordId();
  switch (kind) {
    case 'wait': return { id, kind, amount: 2, unit: 'days' };
    case 'only_if': return { id, kind, condition: { kind: 'stage_is', stage: 'Lead' } };
    case 'email': return { id, kind, subject: '', body: 'Hi {{firstName|there}},\n\n\n\nBest wishes,\n{{senderName}}', service: false };
    case 'task': return { id, kind, title: 'Call {{name}}', dueInDays: 1 };
    case 'move': return { id, kind, stage: 'Callback' };
  }
}

export function newAutomation(now = new Date().toISOString(), over: Partial<Pick<Automation, 'name' | 'trigger' | 'steps'>> = {}): Automation {
  const key = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
  return { id: newRecordId(), name: '', enabled: false, trigger: { kind: 'customer_added' }, steps: [], review: true, includeBusinessUnknown: false, seen: [], held: [], unsubKey: key, createdAt: now, updatedAt: now, ...over };
}

type Draft = Step extends infer S ? S extends Step ? Omit<S, 'id'> : never : never;
const steps = (...list: Draft[]): Step[] => list.map(s => ({ ...s, id: newRecordId() }) as Step);

export const STARTERS: { title: string; about: string; make: () => Automation }[] = [
  {
    title: 'Follow up a new lead', about: 'Email them, wait three days, then remind you to call if they’re still a lead.',
    make: () => newAutomation(undefined, { name: 'Follow up a new lead', trigger: { kind: 'customer_added' }, steps: steps(
      { kind: 'only_if', condition: { kind: 'stage_is', stage: 'Lead' } },
      { kind: 'email', subject: 'Thanks for getting in touch', body: 'Hi {{firstName|there}},\n\nThanks for your enquiry. Is there anything you’d like to know before we talk?\n\nBest wishes,\n{{senderName}}', service: true },
      { kind: 'wait', amount: 3, unit: 'days' },
      { kind: 'only_if', condition: { kind: 'stage_is', stage: 'Lead' } },
      { kind: 'task', title: 'Call {{name}} about their enquiry', dueInDays: 1 },
    ) }),
  },
  {
    title: 'Chase a quote', about: 'If there’s no answer after five days, email them, then remind you to call.',
    make: () => newAutomation(undefined, { name: 'Chase a quote', trigger: { kind: 'quote_sent' }, steps: steps(
      { kind: 'wait', amount: 5, unit: 'days' },
      { kind: 'only_if', condition: { kind: 'quote_unanswered' } },
      { kind: 'email', subject: 'Any questions about your quote?', body: 'Hi {{firstName|there}},\n\nI wanted to check you’d had our quote. Is there anything you’d like changed or explained?\n\nBest wishes,\n{{senderName}}', service: true },
      { kind: 'wait', amount: 3, unit: 'days' },
      { kind: 'only_if', condition: { kind: 'quote_unanswered' } },
      { kind: 'task', title: 'Call {{name}} about their quote', dueInDays: 1 },
    ) }),
  },
  {
    title: 'Win back a lost customer', about: 'A month after someone moves to Winback, remind you to get in touch.',
    make: () => newAutomation(undefined, { name: 'Win back a lost customer', trigger: { kind: 'stage', stage: 'Winback' }, steps: steps(
      { kind: 'wait', amount: 30, unit: 'days' },
      { kind: 'only_if', condition: { kind: 'stage_is', stage: 'Winback' } },
      { kind: 'task', title: 'Get back in touch with {{name}}', dueInDays: 2 },
    ) }),
  },
];

/** What stops an automation being switched on. */
export function automationProblems(a: Automation): string[] {
  const out: string[] = [];
  if (!a.name.trim()) out.push('Give it a name.');
  if (a.trigger.kind === 'stage' && !a.trigger.stage) out.push('Choose the pipeline stage that starts it.');
  if (!a.steps.some(s => s.kind === 'email' || s.kind === 'task' || s.kind === 'move')) out.push('Add an email, a task or a move, so it does something.');
  a.steps.forEach((s, i) => {
    const at = `Step ${i + 1}: `;
    if (s.kind === 'wait' && !(s.amount > 0 && s.amount <= 365)) out.push(`${at}wait between 1 and 365.`);
    if (s.kind === 'task' && !s.title.trim()) out.push(`${at}say what the task is.`);
    if (s.kind === 'task' && !(s.dueInDays >= 0 && s.dueInDays <= 365)) out.push(`${at}the task is due within 0 to 365 days.`);
    if (s.kind === 'email') {
      if (!s.subject.trim()) out.push(`${at}write a subject.`);
      if (s.body.replace(/\{\{[^}]*\}\}/g, '').trim().length < 20) out.push(`${at}write the message.`);
    }
    const bad = s.kind === 'email' ? [...unknownMergeFields(s.subject), ...unknownMergeFields(s.body)] : s.kind === 'task' ? unknownMergeFields(s.title) : [];
    if (bad.length) out.push(`${at}Biscuit doesn’t know ${bad.map(b => `{{${b}}}`).join(', ')}.`);
    if (s.kind === 'only_if') {
      if (s.condition.kind === 'quote_unanswered' && a.trigger.kind !== 'quote_sent') out.push(`${at}“no answer to the quote” needs the automation to start when a quote is sent.`);
      if (s.condition.kind === 'invoice_unpaid' && a.trigger.kind !== 'invoice_overdue') out.push(`${at}“invoice still unpaid” needs the automation to start when an invoice goes overdue.`);
      if (s.condition.kind === 'source_is' && !s.condition.source.trim()) out.push(`${at}choose a lead source.`);
    }
  });
  return out;
}

/** Everything that matches the trigger right now. The runner acts on what's new. */
export function matches(a: Pick<Automation, 'trigger'>, w: World, at: string): Match[] {
  const today = at.slice(0, 10);
  const live = w.contacts.filter(c => c.id !== undefined && !c.isDeleted);
  const byId = new Map(live.map(c => [c.id!, c]));
  const known = (id?: number) => (id !== undefined && byId.has(id) ? id : undefined);
  // Invoices from a colleague carry the customer's shared ID, not this computer's number.
  const invoiced = (i: Invoice) => live.find(c => belongsTo(i, c as any))?.id;
  const out: Match[] = [];
  const add = (key: string, contactId: number | undefined, ref?: string) => { if (contactId !== undefined) out.push({ key, contactId, ref }); };
  switch (a.trigger.kind) {
    case 'customer_added': for (const c of live) if (c.createdAt) add(`added:${c.id}`, c.id); break;
    case 'stage': for (const c of live) if (c.stage === a.trigger.stage) add(`stage:${c.id}`, c.id); break;
    case 'lead_hot': for (const [id, s] of scoreLeads(live, w, Date.parse(at))) if (s.band === 'hot') add(`hot:${id}`, id); break;
    case 'quote_sent': for (const q of w.quotes) if (q.status === 'sent') add(`quote:${q.id}`, known(q.contactId), q.id); break;
    case 'quote_accepted': for (const q of w.quotes) if (q.status === 'accepted' || q.status === 'converted') add(`accepted:${q.id}`, known(q.contactId), q.id); break;
    case 'invoice_paid': for (const i of w.invoices) if (i.status === 'paid' && !i.importedFrom) add(`paid:${i.id}`, invoiced(i), i.id); break;
    case 'invoice_overdue': for (const i of w.invoices) if (daysOverdue(i, today) > 0) add(`overdue:${i.id}`, invoiced(i), i.id); break;
    case 'ticket_resolved': for (const t of w.tickets) if (t.status === 'Resolved') add(`ticket:${t.id}`, known(t.contactId), t.id); break;
  }
  return out;
}

/** Whether to carry on. A quote or invoice that has gone counts as no. */
export function holds(c: Condition, contact: Contact, ref: string | undefined, w: Pick<World, 'quotes' | 'invoices'>): boolean {
  switch (c.kind) {
    case 'stage_is': return contact.stage === c.stage;
    case 'stage_is_not': return contact.stage !== c.stage;
    case 'source_is': return (contact.leadSource || '') === c.source;
    case 'value_at_least': return (Number(contact.dealValue) || 0) >= c.amount;
    case 'quote_unanswered': return w.quotes.some(q => q.id === ref && q.status === 'sent');
    case 'invoice_unpaid': return w.invoices.some(i => i.id === ref && isOpen(i));
  }
}

/** Why this person can't get this email, or null. Marketing follows the same rules as campaigns. */
export function emailBlock(a: Pick<Automation, 'includeBusinessUnknown'>, step: Extract<Step, { kind: 'email' }>, contact: Contact, suppressed: Set<string>): string | null {
  if (!step.service) return marketingBlock(contact as any, suppressed, a.includeBusinessUnknown);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(contact.email || '').trim()) ? null : 'No valid email';
}

export const waitMs = (s: Extract<Step, { kind: 'wait' }>) => s.amount * (s.unit === 'days' ? 86_400_000 : 3_600_000);

export function describeCondition(c: Condition): string {
  switch (c.kind) {
    case 'stage_is': return `they’re in ${c.stage}`;
    case 'stage_is_not': return `they’re not in ${c.stage}`;
    case 'source_is': return `their lead source is ${c.source || '…'}`;
    case 'value_at_least': return `their deal is worth £${c.amount.toLocaleString('en-GB')} or more`;
    case 'quote_unanswered': return 'they haven’t answered the quote';
    case 'invoice_unpaid': return 'the invoice is still unpaid';
  }
}

export function describeStep(s: Step): string {
  switch (s.kind) {
    case 'wait': return `Wait ${s.amount} ${s.amount === 1 ? s.unit.slice(0, -1) : s.unit}`;
    case 'only_if': return `Carry on only if ${describeCondition(s.condition)}`;
    case 'email': return `Email: ${s.subject || 'no subject yet'}`;
    case 'task': return `Add a task: ${s.title || 'no title yet'}`;
    case 'move': return `Move to ${s.stage}`;
  }
}
