// packages/storage/src/automationRunner.ts
//
// Runs automations (automation.ts) once a minute while Biscuit is open on the
// computer that switched them on.
//
// An email must never go twice. Each step is claimed in a database transaction
// before it's done, so a second tab finds it taken. If Biscuit closes part-way
// through a send, nobody can tell whether it went, so that run stops and asks
// a person to look in their Sent folder instead of trying again.

import { dayHere } from './country';
import { moveCustomer } from './salesStepStore';
import { db, BoardTask, Contact } from './db';
import { newRecordId } from './contract/ids';
import { workspaceIsCurrent } from './workspace';
import { loadIdentity } from './identity';
import { loadInvoiceSettings } from './invoiceSettings';
import { mailStatus, sendMail } from './mailer';
import { fillMerge, mergeValues, MergeContext, renderCampaignEmail, unsubscribeUrl } from './marketing';
import { countSend, dailyLimit, sentToday } from './campaignSender';
import { loadRelaySettings } from './relayClient';
import { groupFinder, groupProblems } from './customerGroups';
import { missedCallers } from './missedCalls';
import { fillWith, ownValue } from './ownFields';
import { ownFields, saveOwn, scoreBook } from './ownFieldStore';
import { scoreFields } from './leadScoring';
import {
  Automation, AutomationRun, automationProblems, cantTell, describeCondition, emailBlock, holds, Match, matches, STAGE_REST_DAYS, Step, stopReason, SURGE, waitMs, whoStarts, World,
} from './automation';

const DEVICE_KEY = 'biscuit_automation_device';
const HOUR = 3_600_000;
const STUCK_MS = 5 * 60_000;

/** This browser's own ID. Kept out of the database so a restored backup can't start the same automations on a second computer. */
export function automationDevice(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) localStorage.setItem(DEVICE_KEY, (id = newRecordId()));
  return id;
}

export const runsHere = (a: Automation) => a.enabled && a.deviceId === automationDevice();

async function world(now: Date): Promise<World> {
  const [contacts, quotes, invoices, tickets, calls, enquiries, groups, invites, responses, scoring, phone] = await Promise.all([db.contacts.toArray(), db.quotes.toArray(), db.invoices.toArray(), db.customerTickets.toArray(), db.callLogs.toArray(), db.enquiries.toArray(), db.customerGroups.toArray(), db.surveyInvites.toArray(), db.surveyResponses.toArray(), scoreBook(), db.phoneEvents.toArray()]);
  const fields = scoreFields(scoring);
  let find: ReturnType<typeof groupFinder> | null = null; // only worked out if something asks
  const inGroup = (id: string) => { const g = groups.find(x => x.id === id); return g && !groupProblems(g, fields).length ? (find ??= groupFinder(contacts, { calls, quotes, invoices, invites, responses, fields, scoring }, now.getTime()))(g) : null; };
  return { contacts, quotes, invoices, tickets, calls, enquiries, scoring, inGroup, missed: missedCallers(phone, calls, contacts, now.getTime()).waiting };
}
/** Everything `world` reads, for a transaction. */
const WORLD = () => [db.contacts, db.quotes, db.invoices, db.customerTickets, db.callLogs, db.enquiries, db.customerGroups, db.surveyInvites, db.surveyResponses, db.settings, db.phoneEvents];

/** Switches it on here. Only what happens from now on sets it off. */
export async function switchOn(id: string, now = new Date()): Promise<void> {
  const a = await db.automations.get(id);
  if (!a) throw new Error('That automation no longer exists.');
  const fields = await ownFields('customer'), all = scoreFields(await scoreBook()), groups = (await db.customerGroups.toArray()).filter(g => !groupProblems(g, all).length);
  const problems = automationProblems(a, groups, fields);
  if (problems.length) throw new Error(problems.join(' '));
  const at = now.toISOString();
  const seen = matches(a, await world(now), at).map(m => m.key);
  await db.automations.update(id, { enabled: true, deviceId: automationDevice(), enabledAt: at, seen, held: [], groupAt: groups.find(g => g.id === a.trigger.groupId)?.updatedAt, updatedAt: at });
}

/** Switches it off, and stops everyone part-way through. */
export async function switchOff(id: string, now = new Date()): Promise<void> {
  const at = now.toISOString();
  await db.transaction('rw', db.automations, db.automationRuns, async () => {
    await db.automations.update(id, { enabled: false, held: [], updatedAt: at });
    for (const r of await db.automationRuns.where('automationId').equals(id).toArray()) {
      if (r.status === 'waiting' || r.status === 'review') await db.automationRuns.put(ended(r, 'stopped', 'The automation was switched off', at));
    }
  });
}

export async function deleteAutomation(id: string): Promise<void> {
  await db.transaction('rw', db.automations, db.automationRuns, async () => {
    await db.automationRuns.where('automationId').equals(id).delete();
    await db.automations.delete(id);
  });
}

const note = (r: AutomationRun, text: string, at: string): AutomationRun => ({ ...r, updatedAt: at, log: [...r.log, { at, text }] });
const ended = (r: AutomationRun, status: 'done' | 'stopped' | 'failed', text: string, at: string): AutomationRun => ({ ...note(r, text, at), status, claimedAt: undefined });

async function startRuns(a: Automation, list: Match[], at: string): Promise<number> {
  let n = 0;
  const rest = new Date(Date.parse(at) - STAGE_REST_DAYS * 86_400_000).toISOString();
  for (const m of list) {
    const c = await db.contacts.get(m.contactId);
    if (!c || c.isDeleted) continue;
    // Stages and scores go up and down, and one automation can move someone into another's trigger.
    if (['stage', 'lead_hot', 'call_spoke', 'joins_group'].includes(a.trigger.kind) && await db.automationRuns.where('automationId').equals(a.id).filter(r => r.contactId === m.contactId && r.startedAt > rest).count()) continue;
    await db.automationRuns.add({
      id: newRecordId(), automationId: a.id, automationName: a.name, contactId: m.contactId, contactName: c.name, ref: m.ref,
      steps: a.steps, at: 0, status: 'waiting', dueAt: at, log: [{ at, text: m.key === 'by-hand' ? 'You started it' : 'Started' }], startedAt: at, updatedAt: at,
    });
    n++;
  }
  return n;
}

/** Looks for anything new that sets an automation off. */
async function look(now: Date): Promise<number> {
  const at = now.toISOString();
  let started = 0;
  for (const { id } of await db.automations.toArray()) {
    started += await db.transaction('rw', [db.automations, db.automationRuns, ...WORLD()], async () => {
      const a = await db.automations.get(id);
      if (!a || !runsHere(a) || a.trigger.kind === 'by_hand') return 0;
      const w = await world(now);
      const group = a.trigger.kind === 'joins_group' ? await db.customerGroups.get(a.trigger.groupId || '') : undefined;
      // A deleted or broken group has nobody in it. Leave what's been seen alone, or putting it right would start everyone in it.
      if (a.trigger.kind === 'joins_group' && !w.inGroup!(a.trigger.groupId || '')) return 0;
      const changed = !!group && group.updatedAt !== a.groupAt;
      const all = matches(a, w, at);
      const seen = new Set(a.seen), keys = all.map(m => m.key);
      const fresh = all.filter(m => !seen.has(m.key));
      if (!fresh.length && keys.length === seen.size && !changed) return 0;
      const surge = fresh.length > SURGE || (changed && fresh.length > 0) || (fresh.length > 0 && a.held.length > 0);
      await db.automations.update(id, { seen: keys, ...(changed ? { groupAt: group!.updatedAt } : {}), ...(surge ? { held: [...a.held, ...fresh] } : {}) });
      return surge ? 0 : startRuns(a, fresh, at);
    });
  }
  return started;
}

/** Start for everyone held back, or leave them out. */
export async function settleHeld(id: string, start: boolean, now = new Date()): Promise<number> {
  return db.transaction('rw', db.automations, db.automationRuns, db.contacts, async () => {
    const a = await db.automations.get(id);
    if (!a) return 0;
    await db.automations.update(id, { held: [] });
    return start && a.enabled ? startRuns(a, a.held, now.toISOString()) : 0;
  });
}

/** Starts it for people you've picked. Checked again here, so pressing twice can't start anyone twice. */
export async function startFor(id: string, contactIds: number[], o: { busyToo: boolean }, now = new Date()): Promise<number> {
  return db.transaction('rw', db.automations, db.automationRuns, db.contacts, db.marketingSuppressions, async () => {
    const a = await db.automations.get(id);
    if (!a || !runsHere(a)) throw new Error('Switch it on here first.');
    const [found, runs, stopped] = await Promise.all([db.contacts.bulkGet(contactIds), db.automationRuns.toArray(), db.marketingSuppressions.toArray()]);
    const { start } = whoStarts(a, found.filter((c): c is Contact => !!c), runs, new Set(stopped.map(s => s.id)), o, now.getTime());
    // The 30-day rest has been checked, whatever usually sets it off.
    return startRuns({ ...a, trigger: { kind: 'by_hand' } }, start.map(c => ({ key: 'by-hand', contactId: c.id! })), now.toISOString());
  });
}

/** Ends it for anyone who's bought or been in touch since they started, including those with an email waiting to be checked. */
async function stopEarly(now: Date): Promise<void> {
  const mine = (await db.automations.toArray()).filter(a => runsHere(a) && a.stopWhen?.length);
  if (!mine.length) return;
  const at = now.toISOString();
  await db.transaction('rw', [db.automations, db.automationRuns, ...WORLD()], async () => {
    const w = await world(now), people = new Map(w.contacts.map(c => [c.id!, c]));
    for (const a of mine) for (const r of await db.automationRuns.where('automationId').equals(a.id).toArray()) {
      const c = people.get(r.contactId);
      if ((r.status !== 'waiting' && r.status !== 'review') || !c) continue;
      const why = stopReason(a, r, c, w);
      if (why) await db.automationRuns.put(ended(r, 'done', `${why}, so it stopped here`, at));
    }
  });
}

/** Anyone waiting at a split for something that has now happened goes on without waiting out the time. */
async function noticeSplits(now: Date): Promise<void> {
  const at = now.toISOString();
  const waiting = (r: AutomationRun) => r.status === 'waiting' && !!r.deadline && r.dueAt > at;
  if (!(await db.automationRuns.where('status').equals('waiting').filter(waiting).count())) return;
  await db.transaction('rw', [db.automations, db.automationRuns, ...WORLD()], async () => {
    const w = await world(now), people = new Map(w.contacts.map(c => [c.id!, c]));
    const autos = new Map((await db.automations.toArray()).filter(runsHere).map(a => [a.id, a]));
    for (const r of await db.automationRuns.where('status').equals('waiting').filter(waiting).toArray()) {
      const a = autos.get(r.automationId), c = people.get(r.contactId), step = r.steps[r.at];
      if (a && c && step?.kind === 'split' && holds(step.condition, c, r, w, a.trigger)) await db.automationRuns.update(r.id, { dueAt: at });
    }
  });
}

/** Takes the next step for this tab, or null if there's none due or another tab has it. */
async function claim(runId: string, at: string): Promise<{ run: AutomationRun; automation: Automation } | null> {
  return db.transaction('rw', db.automationRuns, db.automations, async () => {
    const run = await db.automationRuns.get(runId);
    const automation = run && await db.automations.get(run.automationId);
    if (!run || !automation || !runsHere(automation) || run.status !== 'waiting' || run.dueAt > at) return null;
    const mine: AutomationRun = { ...run, status: 'working', claimedAt: at };
    await db.automationRuns.put(mine);
    return { run: mine, automation };
  });
}

/** Someone may have switched it off or deleted it while a step was under way. That wins, but keep what was done. */
async function save(next: AutomationRun): Promise<AutomationRun | null> {
  return db.transaction('rw', db.automationRuns, db.automations, async () => {
    if (!(await db.automationRuns.get(next.id))) return null;
    const a = await db.automations.get(next.automationId);
    const kept = (next.status === 'waiting' || next.status === 'review') && !a?.enabled ? ended(next, 'stopped', 'The automation was switched off', next.updatedAt) : next;
    await db.automationRuns.put(kept);
    return kept;
  });
}

/** Steps left by a tab that closed. Tasks and moves are safe to do again; an email isn't. */
async function recover(now: Date): Promise<void> {
  const at = now.toISOString(), stuck = new Date(now.getTime() - STUCK_MS).toISOString();
  await db.transaction('rw', db.automationRuns, async () => {
    for (const r of await db.automationRuns.where('status').equals('working').toArray()) {
      if (!r.claimedAt || r.claimedAt > stuck) continue;
      await db.automationRuns.put(r.steps[r.at]?.kind === 'email'
        ? ended(r, 'failed', 'Biscuit CRM closed while sending this email. Check your Sent folder before trying again', at)
        : { ...r, status: 'waiting', claimedAt: undefined });
    }
  });
}

export async function mergeContext(): Promise<MergeContext> {
  const s = await loadInvoiceSettings();
  return { senderName: loadIdentity()?.name || '', businessName: s.company.name || '', businessAddress: s.company.address || '' };
}

/** The email as the customer will get it. */
export async function draftEmail(a: Automation, step: Extract<Step, { kind: 'email' }>, contact: Contact, from = ''): Promise<{ subject: string; text: string; html?: string; headers: Record<string, string> }> {
  const ctx = await mergeContext();
  if (step.service) {
    const v = mergeValues(contact as any, ctx);
    return { subject: fillMerge(step.subject, v).replace(/[\r\n]+/g, ' ').trim(), text: fillMerge(step.body, v).trim(), headers: {} };
  }
  const relay = loadRelaySettings();
  const url = relay ? await unsubscribeUrl(relay.url, a, contact.email, relay.storageKey) : undefined;
  const mailto = `mailto:${from}?subject=Unsubscribe`;
  const headers: Record<string, string> = { 'List-Unsubscribe': url ? `<${url}>, <${mailto}>` : `<${mailto}>` };
  if (url) headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  return { ...renderCampaignEmail(step, contact as any, { ...ctx, unsubscribeUrl: url, unsubscribeMailto: mailto }), headers };
}

async function doStep(run: AutomationRun, a: Automation, now: Date): Promise<AutomationRun> {
  const at = now.toISOString();
  const contact = await db.contacts.get(run.contactId);
  if (!contact || contact.isDeleted) return ended(run, 'stopped', 'The customer was deleted', at);
  const step = run.steps[run.at];
  const on = (text: string, wait = 0): AutomationRun => {
    const next: AutomationRun = { ...note(run, text, at), at: run.at + 1, status: 'waiting', claimedAt: undefined, approved: undefined, approvedTo: undefined, deadline: undefined, dueAt: new Date(now.getTime() + wait).toISOString() };
    return next.at >= run.steps.length ? { ...next, status: 'done' } : next;
  };
  const later = (text: string): AutomationRun => ({ ...(run.log.at(-1)?.text === text ? run : note(run, text, at)), status: 'waiting', claimedAt: undefined, dueAt: new Date(now.getTime() + HOUR).toISOString() });

  switch (step.kind) {
    case 'wait': return on(`Waiting ${step.amount} ${step.amount === 1 ? step.unit.slice(0, -1) : step.unit}`, waitMs(step));
    case 'only_if': {
      return holds(step.condition, contact, run, await world(now), a.trigger) ? on('Checked, and carried on') : ended(run, 'done', 'Finished here: the check didn’t match', at);
    }
    case 'split': {
      const w = await world(now), lost = cantTell(step.condition, run, w, a.trigger);
      if (lost) return ended(run, 'stopped', `Stopped here: ${lost}`, at);
      const yes = holds(step.condition, contact, run, w, a.trigger);
      if (!yes && step.within) {
        const deadline = run.deadline || new Date(now.getTime() + waitMs(step.within)).toISOString();
        if (deadline > at) return { ...(run.deadline ? run : note(run, `Waiting to see if ${describeCondition(step.condition)}`, at)), status: 'waiting', claimedAt: undefined, deadline, dueAt: deadline };
      }
      // The side they take goes in after the split, so it's one list again.
      const ahead = [...run.steps.slice(0, run.at), { ...step, yes: [], no: [] }, ...(yes ? step.yes : step.no), ...run.steps.slice(run.at + 1)];
      const next = on(`Checked if ${describeCondition(step.condition)}: ${yes ? 'yes' : 'no'}`);
      return { ...next, steps: ahead, status: next.at >= ahead.length ? 'done' : 'waiting' };
    }
    case 'finish': return ended(run, 'done', 'Finished', at);
    case 'task': {
      const today = dayHere(at);
      const task: BoardTask = {
        // Same ID if this step is ever done again, so there's only one task.
        id: `${run.id}-${step.id}`, projectId: 'sales', title: fillMerge(step.title, mergeValues(contact as any, await mergeContext())), assignee: contact.accountManager || loadIdentity()?.name || '',
        status: 'Backlog', startDate: today, dueDate: new Date(Date.parse(today) + step.dueInDays * 86_400_000).toISOString().slice(0, 10), priority: 'Medium', progress: 0, dependencies: [], durationDays: 1,
      };
      if (!(await db.tasks.get(task.id))) await db.tasks.add(task);
      return on(`Added a task: ${task.title}`);
    }
    case 'move': {
      if (contact.stage === step.stage) return on(`Already in ${step.stage}`);
      const { moved, left } = await moveCustomer(run.contactId, step.stage, 'An automation');
      if (!moved) return on(`Not moved to ${step.stage}: ${left.join(', ')} still to do`);
      globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
      return on(`Moved to ${step.stage}`);
    }
    case 'fill': {
      const f = (await ownFields('customer')).find(x => x.id === step.field), v = f && fillWith(f, step.value, now);
      if (!f || v === null) return on('A field wasn’t filled in: it’s been changed or taken away');
      if (ownValue(f, contact.customFields) === v) return on(`${f.label} was already right`);
      await saveOwn('customer', run.contactId, { [f.id]: v });
      return on(v === undefined ? `Emptied ${f.label}` : `Filled in ${f.label}`);
    }
    case 'email': {
      // Sending to a lot of people takes a while, so this is checked for each one as well as at the start.
      const why = a.stopWhen?.length ? stopReason(a, run, contact, await world(now)) : null;
      if (why) return ended(run, 'done', `${why}, so it stopped here`, at);
      // Checked right before sending: they may have unsubscribed while this was waiting.
      const suppressed = new Set((await db.marketingSuppressions.toArray()).map(s => s.id));
      const block = emailBlock(a, step, contact, suppressed);
      if (block) return on(`Email not sent: ${block.toLowerCase()}`);
      // Approved for one address: if it has changed since (a colleague's edit, say), a person looks again.
      const moved = !!run.approvedTo && run.approvedTo !== contact.email.trim();
      if (a.review && (!run.approved || moved)) return { ...note(run, moved ? 'Their email address changed, so check this again' : 'Email ready for you to check', at), status: 'review', claimedAt: undefined, approved: undefined, approvedTo: undefined };
      const status = await mailStatus();
      if (!status.canSend) return later('Waiting: allow Biscuit CRM to send email first');
      if (sentToday(dayHere(at)) >= dailyLimit(status.provider, status.from)) return later('Waiting: today’s sending limit for your mailbox is used up');
      const mail = await draftEmail(a, step, contact, status.from);
      if (!workspaceIsCurrent()) return { ...run, status: 'waiting', claimedAt: undefined };
      try {
        await sendMail({ to: [contact.email.trim()], ...mail });
      } catch (e: any) {
        const why = String(e?.message || 'Failed').slice(0, 200);
        if (/\(429\)|\(403\)|\brate\b|quota|\blimit/i.test(why)) return later('Waiting: your mailbox asked Biscuit CRM to slow down');
        return ended(run, 'failed', `Email not sent: ${why}`, at);
      }
      countSend(dayHere(at));
      return on(`Emailed ${contact.email.trim()}: ${mail.subject}`);
    }
  }
}

let busy = false;

/** One pass: look for new work, then do every step that's due. */
export async function runAutomations(now = new Date()): Promise<{ started: number; steps: number }> {
  if (busy || !workspaceIsCurrent()) return { started: 0, steps: 0 };
  busy = true;
  try {
    await recover(now);
    await stopEarly(now);
    await noticeSplits(now);
    const started = await look(now);
    const at = now.toISOString();
    let done = 0;
    for (const { id } of await db.automationRuns.where('status').equals('waiting').toArray()) {
      // Straight through the steps until one has to wait.
      for (;;) {
        if (!workspaceIsCurrent()) return { started, steps: done };
        const got = await claim(id, at);
        if (!got) break;
        let next: AutomationRun;
        try {
          next = await doStep(got.run, got.automation, now);
        } catch (e: any) {
          next = ended(got.run, 'failed', `Something went wrong: ${String(e?.message || e).slice(0, 200)}`, at);
        }
        await save(next);
        done++;
      }
    }
    return { started, steps: done };
  } finally {
    busy = false;
  }
}

async function change(id: string, from: RunStatusFrom, to: (r: AutomationRun, at: string) => AutomationRun, now: Date): Promise<void> {
  await db.transaction('rw', db.automationRuns, async () => {
    const r = await db.automationRuns.get(id);
    if (r && from.includes(r.status)) await db.automationRuns.put(to(r, now.toISOString()));
  });
}
type RunStatusFrom = AutomationRun['status'][];

/** Someone has read the email and wants it to go. It goes on the next pass, after the usual checks. */
export const approveEmail = (id: string, now = new Date(), to?: string) => change(id, ['review'], (r, at) => ({ ...r, status: 'waiting', approved: true, approvedTo: to?.trim(), dueAt: at, updatedAt: at }), now);
/** Leaves this email out and carries on with the rest. */
export const skipEmail = (id: string, now = new Date()) => change(id, ['review'], (r, at) => ({ ...note(r, 'You skipped this email', at), at: r.at + 1, status: r.at + 1 >= r.steps.length ? 'done' : 'waiting', dueAt: at }), now);
export const stopRun = (id: string, now = new Date()) => change(id, ['waiting', 'review'], (r, at) => ended(r, 'stopped', 'You stopped it', at), now);
export const retryRun = (id: string, now = new Date()) => change(id, ['failed'], (r, at) => ({ ...note(r, 'You tried again', at), status: 'waiting', dueAt: at }), now);

/** Every minute while Biscuit is open. Returns a function that stops it. */
export function startAutomations(everyMs = 60_000): () => void {
  const run = () => { runAutomations().catch(() => {}); };
  const first = setTimeout(run, 10_000), timer = setInterval(run, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
