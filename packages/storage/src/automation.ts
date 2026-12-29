// packages/storage/src/automation.ts
//
// Automations: when something happens to a customer, work through a list of
// steps (wait, check, email, add a task, move them along). Rules only; the
// database and mailbox side is automationRunner.ts.
//
// Biscuit has no server, so an automation runs on the one computer that
// switched it on, while Biscuit is open there. That also means two people's
// computers can't both email the same customer.

import { dayHere, locale } from './country';
import type { CallLog, Contact, CustomerTicket } from './db';
import { newRecordId } from './contract/ids';
import type { CustomerGroup } from './customerGroups';
import { belongsTo, daysOverdue, Invoice, isOpen } from './invoicing';
import { scoreLeads } from './leadScore';
import { marketingBlock, unknownMergeFields } from './marketing';
import type { Missed } from './missedCalls';
import type { Quote } from './quoting';
import { fieldsOn, fillWith, OwnField, showOwn } from './ownFields';
import type { Enquiry } from './webFormStore';
import { homeSign } from './homeCurrency';

export type TriggerKind = 'customer_added' | 'stage' | 'lead_hot' | 'quote_sent' | 'quote_accepted' | 'invoice_paid' | 'invoice_overdue' | 'ticket_resolved' | 'call_missed' | 'call_spoke' | 'joins_group' | 'by_hand';

export const TRIGGERS: { kind: TriggerKind; label: string; hint: string }[] = [
  { kind: 'customer_added', label: 'A customer or lead is added', hint: 'Not ones imported from a file.' },
  { kind: 'stage', label: 'Someone moves to a pipeline stage', hint: 'At most once every 30 days for each customer.' },
  { kind: 'lead_hot', label: 'A lead becomes hot', hint: 'They’ve said they’ll order, or accepted a quote. At most once every 30 days for each lead.' },
  { kind: 'quote_sent', label: 'A quote is sent', hint: 'Each version of a quote counts.' },
  { kind: 'quote_accepted', label: 'A quote is accepted', hint: '' },
  { kind: 'invoice_paid', label: 'An invoice is paid in full', hint: '' },
  { kind: 'invoice_overdue', label: 'An invoice goes overdue', hint: 'Payment reminders have their own setting in Invoices.' },
  { kind: 'ticket_resolved', label: 'A customer ticket is resolved', hint: '' },
  { kind: 'call_missed', label: 'You miss a customer’s call', hint: 'Only when your phone system says nobody answered, and the number is on their record. Needs the relay in Calls.' },
  { kind: 'call_spoke', label: 'Somebody speaks to a customer on the phone', hint: 'When the call’s logged. At most once every 30 days for each customer.' },
  { kind: 'joins_group', label: 'Someone comes into a group', hint: 'At most once every 30 days for each customer. People already in it don’t count: use Start for… for them.' },
  { kind: 'by_hand', label: 'I choose who', hint: 'Nothing starts it by itself. Once it’s on, use Start for… to pick a group or a customer.' },
];

export type Condition =
  | { kind: 'stage_is' | 'stage_is_not'; stage: Contact['stage'] }
  | { kind: 'source_is'; source: string }
  | { kind: 'in_group' | 'not_in_group'; groupId: string }
  | { kind: 'value_at_least'; amount: number }
  | { kind: 'quote_unanswered' }
  | { kind: 'invoice_unpaid' }
  | { kind: 'not_rung_back' }
  /** What a customer has done. About the quote or invoice that set it off, or else anything since they started. */
  | { kind: 'quote_accepted' | 'quote_declined' | 'invoice_paid' | 'bought' | 'in_touch' };

export type Step =
  | { id: string; kind: 'wait'; amount: number; unit: 'hours' | 'days' }
  | { id: string; kind: 'only_if'; condition: Condition }
  | { id: string; kind: 'email'; subject: string; body: string; /** About something they bought or asked for, so not marketing. */ service: boolean }
  | { id: string; kind: 'task'; title: string; dueInDays: number }
  | { id: string; kind: 'move'; stage: Contact['stage'] }
  /** Puts something in one of the business's own fields (ownFields.ts). For a date, a number of days from then. Empty clears it. */
  | { id: string; kind: 'fill'; field: string; value: string }
  /** Two ways to go. With `within`, it waits that long for it to happen, and takes the yes side as soon as it does. Both sides carry on to the steps after it. `readonly` because Dexie's types can't follow a list inside itself. */
  | { id: string; kind: 'split'; condition: Condition; within?: { amount: number; unit: 'hours' | 'days' }; yes: readonly Step[]; no: readonly Step[] }
  | { id: string; kind: 'finish' };

export interface Match { key: string; contactId: number; /** The quote, invoice or ticket that set it off. */ ref?: string }

/** What ends it early for someone. Only what's happened since they started counts. */
export type StopWhen = 'bought' | 'in_touch';
export const STOPS: { kind: StopWhen; label: string; hint: string }[] = [
  { kind: 'bought', label: 'they buy', hint: 'They accept a quote, or you issue them an invoice.' },
  { kind: 'in_touch', label: 'they get in touch', hint: 'A website form, booking or chat, a customer ticket, or a call you’ve logged where you spoke. Biscuit CRM can’t see email replies.' },
];

export interface Automation {
  id: string;
  name: string;
  enabled: boolean;
  trigger: { kind: TriggerKind; stage?: Contact['stage']; groupId?: string };
  stopWhen?: StopWhen[];
  /** The group's version when it was last looked at. If someone changes its rules, whoever that brings in is held for a person to decide. */
  groupAt?: string;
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
  /** A copy, so editing the automation doesn't change what someone part-way through gets. At a split, the side they took is put in after it, so this is always one list. */
  steps: Step[];
  at: number;
  status: RunStatus;
  dueAt: string;
  claimedAt?: string;
  /** Waiting at a split until then for something to happen. */
  deadline?: string;
  /** Someone has read this step's email and pressed Send. */
  approved?: boolean;
  /** The address they were shown when they pressed it. */
  approvedTo?: string;
  log: { at: string; text: string }[];
  startedAt: string;
  updatedAt: string;
}

export interface World { contacts: Contact[]; /** The business's own way of scoring leads. */ scoring?: import('./leadScoring').ScoreBook; quotes: Quote[]; invoices: Invoice[]; tickets: CustomerTicket[]; calls: CallLog[]; enquiries?: Enquiry[]; /** Callers nobody has got back to (missedCalls.ts). */ missed?: Missed[]; /** Who's in a group, or null if it's gone or has something wrong with it. */ inGroup?: (groupId: string) => Contact[] | null }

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
    case 'fill': return { id, kind, field: '', value: '' };
    case 'split': return { id, kind, condition: { kind: 'quote_accepted' }, within: { amount: 5, unit: 'days' }, yes: [], no: [] };
    case 'finish': return { id, kind };
  }
}

export function newAutomation(now = new Date().toISOString(), over: Partial<Pick<Automation, 'name' | 'trigger' | 'steps' | 'stopWhen'>> = {}): Automation {
  const key = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
  return { id: newRecordId(), name: '', enabled: false, trigger: { kind: 'customer_added' }, steps: [], review: true, includeBusinessUnknown: false, seen: [], held: [], unsubKey: key, createdAt: now, updatedAt: now, ...over };
}

type Draft = Step extends infer S ? S extends Step ? Omit<S, 'id'> : never : never;
const steps = (...list: Draft[]): Step[] => list.map(s => ({ ...s, id: newRecordId() }) as Step);

const letter = (text: string) => `Hi {{firstName|there}},\n\n${text}\n\nBest wishes,\n{{senderName}}`;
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

STARTERS.push({
  title: 'Three emails, then a call', about: 'For people you choose, such as a group. It stops for anyone who buys or gets in touch.',
  make: () => newAutomation(undefined, { name: 'Three emails, then a call', trigger: { kind: 'by_hand' }, stopWhen: ['bought', 'in_touch'], steps: steps(
    { kind: 'email', subject: 'It’s been a while', body: letter('It’s been a while since we last worked together, so I wanted to say hello. Is there anything you’re planning that we could help with?'), service: false },
    { kind: 'wait', amount: 5, unit: 'days' },
    { kind: 'email', subject: 'Anything we can help with?', body: letter('I wrote last week, and wondered if now’s a better time. If you tell me what you have in mind, I’ll let you know what it would cost.'), service: false },
    { kind: 'wait', amount: 7, unit: 'days' },
    { kind: 'email', subject: 'I’ll leave it there', body: letter('This is my last email about it, so I don’t fill up your inbox. If you need us, just reply and I’ll pick it up from there.'), service: false },
    { kind: 'wait', amount: 3, unit: 'days' },
    { kind: 'task', title: 'Call {{name}} to catch up', dueInDays: 2 },
  ) }),
});

STARTERS.push({
  title: 'Never lose a missed call', about: 'Email them to say sorry, add a task to ring back, and add an urgent one if nobody has after four hours.',
  make: () => newAutomation(undefined, { name: 'Never lose a missed call', trigger: { kind: 'call_missed' }, steps: steps(
    { kind: 'email', subject: 'Sorry we missed your call', body: letter('Sorry we missed your call just now. We’ll ring you back as soon as we can. If it’s easier, reply to this email and tell me what you need.'), service: true },
    { kind: 'task', title: 'Ring back {{name}}', dueInDays: 0 },
    { kind: 'wait', amount: 4, unit: 'hours' },
    { kind: 'only_if', condition: { kind: 'not_rung_back' } },
    { kind: 'task', title: 'URGENT: nobody has rung {{name}} back', dueInDays: 0 },
  ) }),
});

STARTERS.push({
  title: 'Thank or remind after a quote', about: 'If they accept within five days, thank them and remind you to book it in. If not, email them, then remind you to call.',
  make: () => newAutomation(undefined, { name: 'Thank or remind after a quote', trigger: { kind: 'quote_sent' }, steps: steps({
    kind: 'split', condition: { kind: 'quote_accepted' }, within: { amount: 5, unit: 'days' },
    yes: steps(
      { kind: 'email', subject: 'Thank you for going ahead', body: letter('Thanks for accepting our quote. I’ll be in touch soon to agree what happens next.'), service: true },
      { kind: 'task', title: 'Agree dates with {{name}}', dueInDays: 1 },
    ),
    no: steps(
      // So nobody who has turned it down is chased.
      { kind: 'only_if', condition: { kind: 'quote_unanswered' } },
      { kind: 'email', subject: 'Any questions about your quote?', body: letter('I wanted to check you’d had our quote. Is there anything you’d like changed or explained?'), service: true },
      { kind: 'wait', amount: 3, unit: 'days' },
      { kind: 'only_if', condition: { kind: 'quote_unanswered' } },
      { kind: 'task', title: 'Call {{name}} about their quote', dueInDays: 1 },
    ),
  }) }),
});

export const MAX_STEPS = 60, MAX_DEPTH = 3;
/** Every step, inside splits too, with where it is: "3", or "3, yes, 1". */
export function allSteps(list: readonly Step[], before = '', depth = 1): { step: Step; at: string; depth: number }[] {
  return list.flatMap((step, i) => {
    const at = `${before}${i + 1}`;
    return [{ step, at, depth }, ...(step.kind === 'split' ? [...allSteps(step.yes, `${at}, yes, `, depth + 1), ...allSteps(step.no, `${at}, no, `, depth + 1)] : [])];
  });
}
type Checks = Extract<Step, { kind: 'only_if' | 'split' }>;
const isCheck = (s: Step): s is Checks => s.kind === 'only_if' || s.kind === 'split';
/** Groups its checks ask about. */
export const groupsUsed = (list: readonly Step[]): string[] => allSteps(list).flatMap(({ step: s }) => (isCheck(s) && 'groupId' in s.condition ? [s.condition.groupId] : []));

/** Things that can happen while it waits. The rest are already so, or can only stop being so. */
const CAN_HAPPEN = new Set<Condition['kind']>(['quote_accepted', 'quote_declined', 'invoice_paid', 'bought', 'in_touch', 'stage_is', 'in_group', 'value_at_least']);
export const canWaitFor = (c: Condition) => CAN_HAPPEN.has(c.kind);

/** What stops an automation being switched on. `groups` are the ones that work; leave it out if they haven't been read. */
export function automationProblems(a: Automation, groups?: Pick<CustomerGroup, 'id'>[], fields?: OwnField[]): string[] {
  const out: string[] = [];
  const gone = (id?: string) => !id || (!!groups && !groups.some(g => g.id === id));
  if (a.trigger.kind === 'joins_group' && gone(a.trigger.groupId)) out.push('Choose the group that starts it.');
  if (!a.name.trim()) out.push('Give it a name.');
  if (a.trigger.kind === 'stage' && !a.trigger.stage) out.push('Choose the pipeline stage that starts it.');
  const every = allSteps(a.steps);
  if (every.length > MAX_STEPS) out.push(`Keep it to ${MAX_STEPS} steps.`);
  if (every.some(x => x.depth > MAX_DEPTH + 1)) out.push(`Keep splits inside splits to ${MAX_DEPTH} deep.`);
  if (!every.some(({ step: s }) => s.kind === 'email' || s.kind === 'task' || s.kind === 'move' || s.kind === 'fill')) out.push('Add an email, a task, a move or a field to fill in, so it does something.');
  every.forEach(({ step: s, at: place }) => {
    const at = `Step ${place}: `;
    if (s.kind === 'wait' && !(s.amount > 0 && s.amount <= 365)) out.push(`${at}wait between 1 and 365.`);
    if (s.kind === 'task' && !s.title.trim()) out.push(`${at}say what the task is.`);
    if (s.kind === 'task' && !(s.dueInDays >= 0 && s.dueInDays <= 365)) out.push(`${at}the task is due within 0 to 365 days.`);
    if (s.kind === 'fill') {
      const f = fieldsOn(fields, 'customer').find(x => x.id === s.field);
      if (!s.field || (fields && !f)) out.push(`${at}choose which of your fields to fill in.`);
      else if (f && fillWith(f, s.value, new Date()) === null) out.push(`${at}${f.type === 'date' ? 'say how many days from then' : `that can’t go in ${f.label}`}.`);
    }
    if (s.kind === 'email') {
      if (!s.subject.trim()) out.push(`${at}write a subject.`);
      if (s.body.replace(/\{\{[^}]*\}\}/g, '').trim().length < 20) out.push(`${at}write the message.`);
    }
    const bad = s.kind === 'email' ? [...unknownMergeFields(s.subject), ...unknownMergeFields(s.body)] : s.kind === 'task' ? unknownMergeFields(s.title) : [];
    if (bad.length) out.push(`${at}Biscuit CRM doesn’t know ${bad.map(b => `{{${b}}}`).join(', ')}.`);
    if (s.kind === 'split') {
      if (!s.yes.length && !s.no.length) out.push(`${at}add a step to the yes or the no side.`);
      if (s.within && !(s.within.amount > 0 && s.within.amount <= 365)) out.push(`${at}wait between 1 and 365.`);
      // Stopping early would end it for them before the yes side could run.
      const buys = s.condition.kind === 'bought' || s.condition.kind === 'quote_accepted';
      if (a.stopWhen?.includes('bought') && buys && s.yes.length) out.push(`${at}untick “stop early if they buy”, or its yes side would never run.`);
      if (a.stopWhen?.includes('in_touch') && s.condition.kind === 'in_touch' && s.yes.length) out.push(`${at}untick “stop early if they get in touch”, or its yes side would never run.`);
    }
    if (isCheck(s)) {
      if (s.condition.kind === 'quote_unanswered' && a.trigger.kind !== 'quote_sent') out.push(`${at}“no answer to the quote” needs the automation to start when a quote is sent.`);
      if (s.condition.kind === 'invoice_unpaid' && a.trigger.kind !== 'invoice_overdue') out.push(`${at}“invoice still unpaid” needs the automation to start when an invoice goes overdue.`);
      if (s.condition.kind === 'not_rung_back' && a.trigger.kind !== 'call_missed') out.push(`${at}“nobody has rung them back” needs the automation to start when you miss a call.`);
      if ((s.condition.kind === 'in_group' || s.condition.kind === 'not_in_group') && gone(s.condition.groupId)) out.push(`${at}choose a group.`);
      if (s.condition.kind === 'source_is' && !s.condition.source.trim()) out.push(`${at}choose a lead source.`);
    }
  });
  const dead = (list: readonly Step[]): boolean => list.some((s, i) => (s.kind === 'finish' && i < list.length - 1) || (s.kind === 'split' && (dead(s.yes) || dead(s.no))));
  if (dead(a.steps)) out.push('Steps after “Finish” never run, so move or remove them.');
  return out;
}

/** Everything that matches the trigger right now. The runner acts on what's new. */
export function matches(a: Pick<Automation, 'trigger'>, w: World, at: string): Match[] {
  const today = dayHere(at);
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
    case 'joins_group': for (const c of (a.trigger.groupId && w.inGroup?.(a.trigger.groupId)) || []) add(`group:${c.id}`, c.id); break;
    case 'by_hand': break;
    case 'lead_hot': for (const [id, s] of scoreLeads(live, w, Date.parse(at))) if (s.band === 'hot') add(`hot:${id}`, id); break;
    case 'quote_sent': for (const q of w.quotes) if (q.status === 'sent') add(`quote:${q.id}`, known(q.contactId), q.id); break;
    case 'quote_accepted': for (const q of w.quotes) if (q.status === 'accepted' || q.status === 'converted') add(`accepted:${q.id}`, known(q.contactId), q.id); break;
    case 'invoice_paid': for (const i of w.invoices) if (i.status === 'paid' && !i.importedFrom) add(`paid:${i.id}`, invoiced(i), i.id); break;
    case 'invoice_overdue': for (const i of w.invoices) if (daysOverdue(i, today) > 0) add(`overdue:${i.id}`, invoiced(i), i.id); break;
    case 'call_missed': for (const m of w.missed ?? []) if (m.sure) add(`missed:${m.key}`, known(m.contact?.id), m.key); break;
    // Two days is plenty to notice one in, and keeps the list of what's been seen short.
    case 'call_spoke': for (const l of w.calls) if (l.outcome === 'Spoke with DM' && Date.parse(l.timestamp) > Date.parse(at) - 2 * 86_400_000) add(`spoke:${l.id}`, known(l.contactId)); break;
    case 'ticket_resolved': for (const t of w.tickets) if (t.status === 'Resolved') add(`ticket:${t.id}`, known(t.contactId), t.id); break;
  }
  return out;
}

type Asked = Pick<AutomationRun, 'contactId' | 'startedAt' | 'ref'>;
const decided = (status: 'accepted' | 'declined') => (q: Quote) => q.status === status || (status === 'accepted' && q.status === 'converted');

/** Whether to carry on. A quote or invoice that has gone counts as no. */
export function holds(c: Condition, contact: Contact, run: Asked, w: World, trigger: Automation['trigger']): boolean {
  const { ref } = run, day = run.startedAt.slice(0, 10);
  switch (c.kind) {
    case 'stage_is': return contact.stage === c.stage;
    case 'stage_is_not': return contact.stage !== c.stage;
    case 'source_is': return (contact.leadSource || '') === c.source;
    // Not knowing who's in it is a no either way round, so nobody's contacted by mistake.
    case 'in_group': case 'not_in_group': { const l = w.inGroup?.(c.groupId); return !!l && l.some(x => x.id === contact.id) === (c.kind === 'in_group'); }
    case 'value_at_least': return (Number(contact.dealValue) || 0) >= c.amount;
    case 'quote_unanswered': return w.quotes.some(q => q.id === ref && q.status === 'sent');
    case 'not_rung_back': return !!w.missed?.some(m => m.key === ref);
    case 'invoice_unpaid': return w.invoices.some(i => i.id === ref && isOpen(i));
    case 'quote_accepted': case 'quote_declined': {
      const is = decided(c.kind === 'quote_accepted' ? 'accepted' : 'declined');
      if (trigger.kind === 'quote_sent' && ref) return w.quotes.some(q => q.id === ref && is(q));
      return w.quotes.some(q => q.contactId === run.contactId && is(q) && q.id !== ref && String(q.decidedOn || '') >= day && q.updatedAt > run.startedAt);
    }
    case 'invoice_paid': {
      if (trigger.kind === 'invoice_overdue' && ref) return w.invoices.some(i => i.id === ref && i.status === 'paid');
      return w.invoices.some(i => i.status === 'paid' && !i.importedFrom && i.id !== ref && belongsTo(i, contact as any) && i.payments.some(p => p.date >= day) && i.updatedAt > run.startedAt);
    }
    case 'bought': case 'in_touch': return !!stopReason({ stopWhen: [c.kind], trigger }, run, contact, w);
  }
}

/**
 * Why a split can't be answered, or null. "No" there means doing something, such
 * as sending a reminder, so not knowing must never be taken for no.
 */
export function cantTell(c: Condition, run: Asked, w: World, trigger: Automation['trigger']): string | null {
  if ((c.kind === 'in_group' || c.kind === 'not_in_group') && !w.inGroup?.(c.groupId)) return 'the group it asks about has gone';
  if (trigger.kind === 'quote_sent' && run.ref && (c.kind === 'quote_accepted' || c.kind === 'quote_declined' || c.kind === 'quote_unanswered')) {
    const q = w.quotes.find(x => x.id === run.ref);
    if (!q) return 'the quote has gone';
    // The new version set this off again, so carrying on would send everything twice.
    if (q.status === 'superseded') return 'the quote was replaced by a newer version';
  }
  if (trigger.kind === 'invoice_overdue' && run.ref && (c.kind === 'invoice_paid' || c.kind === 'invoice_unpaid')) {
    const i = w.invoices.find(x => x.id === run.ref);
    if (!i || i.status === 'void') return 'the invoice has gone';
  }
  return null;
}

/** Why this person can't get this email, or null. Marketing follows the same rules as campaigns. */
export function emailBlock(a: Pick<Automation, 'includeBusinessUnknown'>, step: Extract<Step, { kind: 'email' }>, contact: Contact, suppressed: Set<string>): string | null {
  if (!step.service) return marketingBlock(contact as any, suppressed, a.includeBusinessUnknown);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(contact.email || '').trim()) ? null : 'No valid email';
}

const span = (w: { amount: number; unit: 'hours' | 'days' }) => `${w.amount} ${w.amount === 1 ? w.unit.slice(0, -1) : w.unit}`;
export const waitMs = (s: { amount: number; unit: 'hours' | 'days' }) => s.amount * (s.unit === 'days' ? 86_400_000 : 3_600_000);

export function describeCondition(c: Condition, group: (id: string) => string = () => 'a group'): string {
  switch (c.kind) {
    case 'stage_is': return `they’re in ${c.stage}`;
    case 'stage_is_not': return `they’re not in ${c.stage}`;
    case 'source_is': return `their lead source is ${c.source || '…'}`;
    case 'in_group': return `they’re in ${group(c.groupId)}`;
    case 'not_in_group': return `they’re not in ${group(c.groupId)}`;
    case 'value_at_least': return `their deal is worth ${homeSign()}${c.amount.toLocaleString(locale())} or more`;
    case 'quote_unanswered': return 'they haven’t answered the quote';
    case 'invoice_unpaid': return 'the invoice is still unpaid';
    case 'not_rung_back': return 'nobody has rung them back';
    case 'quote_accepted': return 'they accept a quote';
    case 'quote_declined': return 'they turn a quote down';
    case 'invoice_paid': return 'they pay an invoice';
    case 'bought': return 'they buy';
    case 'in_touch': return 'they get in touch';
  }
}

export function describeStep(s: Step, group?: (id: string) => string, fields?: OwnField[]): string {
  switch (s.kind) {
    case 'wait': return `Wait ${span(s)}`;
    case 'only_if': return `Carry on only if ${describeCondition(s.condition, group)}`;
    case 'email': return `Email: ${s.subject || 'no subject yet'}`;
    case 'task': return `Add a task: ${s.title || 'no title yet'}`;
    case 'move': return `Move to ${s.stage}`;
    case 'fill': { const f = fields?.find(x => x.id === s.field), v = f && fillWith(f, s.value, new Date()); return `${s.value.trim() ? 'Fill in' : 'Empty'} ${f?.label ?? 'one of your fields'}${f && v != null ? `: ${f.type === 'date' ? `${s.value} days from then` : showOwn(f, { [f.id]: v })}` : ''}`; }
    case 'split': return `${s.within ? `Wait up to ${span(s.within)}, then split` : 'Split'}: if ${describeCondition(s.condition, group)}`;
    case 'finish': return 'Finish';
  }
}

// ---------------------------------------------------------------- stopping early, and starting by hand

const ABOUT_A_SALE = new Set<TriggerKind>(['quote_accepted', 'invoice_paid', 'invoice_overdue']);

/** Why someone's follow-up should end now, or null. Goes by what's happened since they started. */
export function stopReason(a: Pick<Automation, 'stopWhen' | 'trigger'>, run: Asked, contact: Contact, w: World): string | null {
  const from = run.startedAt, day = from.slice(0, 10), id = run.contactId;
  // The sale that set it off isn't a new one.
  const old = (x: string) => ABOUT_A_SALE.has(a.trigger.kind) && x === run.ref;
  if (a.stopWhen?.includes('bought')) {
    if (w.quotes.some(q => q.contactId === id && (q.status === 'accepted' || q.status === 'converted') && !old(q.id) && String(q.decidedOn || '') >= day && q.updatedAt > from)) return 'They accepted a quote';
    if (w.invoices.some(i => i.status !== 'draft' && i.status !== 'void' && !i.importedFrom && !old(i.id) && belongsTo(i, contact as any) && String(i.issueDate || '') >= day && i.updatedAt > from)) return 'They bought something';
  }
  if (a.stopWhen?.includes('in_touch')) {
    const e = w.enquiries?.find(x => x.contactId === id && x.status !== 'spam' && (x.via ? Array.isArray(x.said) && x.said.some((s) => s?.from === 'them' && s.at > from) : x.receivedAt > from));
    if (e) return e.via ? `They messaged you on ${e.formName}` : e.booking ? 'They booked a meeting' : 'They got in touch through your website';
    if (w.tickets.some(t => t.contactId === id && t.openedAt > from)) return 'They have a new ticket';
    if (w.calls.some(c => c.contactId === id && c.timestamp > from && c.outcome === 'Spoke with DM')) return 'Somebody spoke to them';
  }
  return null;
}

const GOING = new Set<RunStatus>(['waiting', 'working', 'review']);
/** Steps that ask about the quote or invoice that set it off, so it can't be started any other way. */
export const canStartByHand = (a: Pick<Automation, 'steps'>) => !allSteps(a.steps).some(({ step: s }) => isCheck(s) && (s.condition.kind === 'quote_unanswered' || s.condition.kind === 'invoice_unpaid' || s.condition.kind === 'not_rung_back'));

/** Who'd start if you chose these people, and why the rest wouldn't. */
export function whoStarts(a: Automation, chosen: Contact[], runs: AutomationRun[], suppressed: Set<string>, o: { busyToo: boolean }, now = Date.now()): { start: Contact[]; left: { contact: Contact; why: string }[]; noEmail: Contact[] } {
  const rest = new Date(now - STAGE_REST_DAYS * 86_400_000).toISOString();
  const byPerson = new Map<number, AutomationRun[]>();
  for (const r of runs) { const l = byPerson.get(r.contactId); if (l) l.push(r); else byPerson.set(r.contactId, [r]); }
  const list = allSteps(a.steps).map(x => x.step);
  const emails = list.filter((s): s is Extract<Step, { kind: 'email' }> => s.kind === 'email'), onlyEmails = emails.length > 0 && !list.some(s => s.kind === 'task' || s.kind === 'move' || s.kind === 'fill');
  const start: Contact[] = [], left: { contact: Contact; why: string }[] = [], seen = new Set<number>();
  for (const c of chosen) {
    if (c.id === undefined || c.isDeleted || seen.has(c.id)) continue;
    seen.add(c.id);
    const mine = byPerson.get(c.id) || [], here = mine.filter(r => r.automationId === a.id);
    const why = here.some(r => GOING.has(r.status)) ? 'Part-way through this already'
      : here.some(r => r.startedAt > rest) ? `Started this in the last ${STAGE_REST_DAYS} days`
      : !o.busyToo && mine.some(r => GOING.has(r.status)) ? 'Part-way through another follow-up'
      : onlyEmails && emails.every(s => emailBlock(a, s, c, suppressed)) ? emailBlock(a, emails[0], c, suppressed)! : null;
    if (why) left.push({ contact: c, why }); else start.push(c);
  }
  // They still get the calls and tasks, but nobody should think they've been emailed.
  const noEmail = emails.length ? start.filter(c => emails.every(s => emailBlock(a, s, c, suppressed))) : [];
  return { start, left, noEmail };
}
