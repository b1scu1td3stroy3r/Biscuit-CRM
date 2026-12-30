// packages/storage/src/teamFormStore.ts
//
// Saves forms, what's sent on them, and who's agreed (teamForms.ts). Someone
// who can fill in a form may not be able to open its board, and nor may whoever
// agrees it, so these write to the board without asking for access to it.

import { ApprovalRequest, canDecideApproval } from './approvals';
import { newRecordId } from './contract/ids';
import { db, EmployeeProfile } from './db';
import { agreersFor, cleanTeamForm, askedBefore, canAskOutside, formProblem, inTheWay, inWords, readAnswers, sayWho, stepApplies, stepOf, sumOf, TeamForm, titleFor } from './teamForms';
import { canApprove, canDesign, canOpen, findRef, marks, refTo } from './workBoardStore';
import { inCharge, inGroup, isLocked, isOn, knowGroups } from './privateApps';
import { outsideNow, OpenForm } from './outsideFormStore';
import { isLinkType } from './boardLinks';
import { linkRows } from './boardLinkStore';
import { wrongWith } from './boardSums';
import { cleanBoard, cleanItem, MAX_ITEMS, Ref, showValue, WorkBoard, WorkItem } from './workBoards';

/** Whether a form is really for a board. Someone taken out of a group knows its boards' IDs, so they could send an ordinary form that says it's for one. */
export const formOn = (form: Pick<TeamForm, 'scope'>, b: Pick<WorkBoard, 'scope'>) => (isLocked(b.scope) ? form.scope === b.scope : !isLocked(form.scope));
/** Who could agree something: only its group, if it's in a private app. */
const canBeAsked = (people: EmployeeProfile[], locked: string | undefined) => (locked ? people.filter((p) => inGroup(locked, p)) : people);

const now = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString('sv-SE');
const tables = () => [db.teamForms, db.workBoards, db.workItems, db.workComments, db.employees, db.approvals];

export async function saveTeamForm(me: EmployeeProfile, form: TeamForm): Promise<TeamForm> {
  return db.transaction('rw', tables(), async () => {
    const b = cleanBoard(await db.workBoards.get(form.boardId)), people = await db.employees.toArray(), was = await db.teamForms.get(form.id);
    if (!b) throw new Error('That board no longer exists.');
    if (!canOpen(b.scope, me, people) || !canDesign(b, me)) throw new Error('Only the person who made this board, or a manager, can change its forms.');
    if (was && was.boardId !== b.id) throw new Error('A form can’t be moved to another board.');
    if (form.scope !== was?.scope && !canOpen(form.scope, me, people)) throw new Error('You can’t make a form for that group.');
    const problem = formProblem(form, b);
    if (problem) throw new Error(problem);
    for (const s of form.steps) if (isLocked(b.scope) && s.who.kind === 'person' && !findRef(canBeAsked(people, b.scope), s.who.person)) throw new Error(`${s.who.person.name} isn’t in the group this app is locked for, so they can’t agree anything in it.`);
    if (!!form.open !== !!was?.open && !inCharge(b.scope, me)) throw new Error('Only whoever made the group can let people outside it send a form, or stop them.');
    // Otherwise someone could make a form that hands out an approval they can't give themselves.
    if (!canApprove(me)) for (const o of [form.outcome, was?.outcome]) if (o && b.fields.find((f) => f.id === o.field)?.options?.some((x) => x.manager && (x.id === o.yes || x.id === o.no))) throw new Error('Only a manager can say who agrees something that needs a manager.');
    const next = cleanTeamForm({ ...form, questions: form.questions.filter((q) => b.fields.some((f) => f.id === q.field)), createdById: was?.createdById ?? me.id, updatedAt: now(), updatedBy: me.name });
    if (!next) throw new Error('Check who has to agree. One of the steps isn’t finished.');
    await db.teamForms.put(next);
    return next;
  });
}
export async function deleteTeamForm(me: EmployeeProfile, id: string): Promise<void> {
  await db.transaction('rw', tables(), async () => {
    const f = await db.teamForms.get(id), b = f && cleanBoard(await db.workBoards.get(f.boardId));
    if (!f) return;
    if (b && (!canOpen(b.scope, me, await db.employees.toArray()) || !canDesign(b, me))) throw new Error('Only the person who made this board, or a manager, can delete its forms.');
    await db.teamForms.delete(id);
  });
}

/** `once` names one that two computers could make at the same moment, so they make the same one. */
const note = (i: WorkItem, name: string, text: string, once?: { id: string; at?: string }) => db.workComments.put({ id: once ? `${i.id}-${once.id}` : newRecordId(), boardId: i.boardId, itemId: i.id, by: { id: 'approval', name }, text: text.slice(0, 2000), at: once?.at ?? now(), ...(i.locked ? { locked: i.locked } : {}) });
const requestId = (itemId: string, step: number) => `form-${itemId}-${step}`;
const forItem = (i: Pick<WorkItem, 'id' | 'locked'>) => db.approvals.where('ref').equals(i.id).filter((r) => r.kind === 'form' && r.locked === i.locked).toArray();

type Start = Pick<ApprovalRequest, 'title' | 'requestedBy' | 'requestedById' | 'chain' | 'said' | 'asked' | 'sum' | 'outcome'>;
/** Asks whoever's next, or finishes. Says who couldn't be found, so nothing is half done. */
async function askNext(i: WorkItem, from: number, r: Start, sender: EmployeeProfile, done: number[], by: string): Promise<void> {
  const chain = r.chain ?? [], everyone = await db.employees.toArray(), people = canBeAsked(everyone, i.locked);
  for (let n = from; n < chain.length; n++) {
    const s = chain[n];
    if (!stepApplies(s, i.values)) continue;
    const { ids, alone: nobody } = agreersFor(s, sender, people, done);
    // The most senior in the group isn't running the business, if there's somebody outside it.
    const alone = nobody && (!i.locked || !!agreersFor(s, sender, everyone, done).alone);
    if (alone) { await note(i, by, `Step ${n + 1} (${sayWho(s.who)}) was passed over: ${sender.name} runs the business, and there’s nobody else to ask.`, { id: `over-${n}` }); continue; }
    if (!ids.length) throw new Error(`Nobody ${i.locked ? 'in the group' : 'on the team list'} can agree step ${n + 1} (${sayWho(s.who)}). It has to be someone other than ${sender.name}${done.length ? ' and whoever has already agreed' : ''}.`);
    // One ID for each step, so two computers moving it on make the same request.
    const had = await db.approvals.get(requestId(i.id, n));
    if (had && had.locked === i.locked) return;
    const { at, of } = stepOf(chain, n, i.values);
    await db.approvals.put({ id: requestId(i.id, n), kind: 'form', ...(i.locked ? { locked: i.locked } : {}), ref: i.id, ...r, amount: 0, reasons: [of > 1 ? `Step ${at} of ${of}: ${sayWho(s.who)}` : sayWho(s.who)], needRank: s.who.kind === 'rank' ? s.who.rank : 3, approverIds: ids, step: n, status: 'pending', createdAt: now() });
    return;
  }
  await decided(i, r, true);
}
/** Makes the choice on the board, if it's still there to make. */
async function decided(i: WorkItem, r: Start, yes: boolean) {
  const b = cleanBoard(await db.workBoards.get(i.boardId)), o = r.outcome, want = o && (yes ? o.yes : o.no);
  if (!b || !o || !b.fields.find((f) => f.id === o.field)?.options?.some((x) => x.id === want)) return;
  const fresh = (await db.workItems.get(i.id))!;
  await db.workItems.put({ ...fresh, values: { ...(fresh.values && typeof fresh.values === 'object' ? fresh.values : {}), [o.field]: want! }, updatedAt: now() });
}

export interface Sending { /** Made when the form's opened, so pressing twice sends it once. */ id: string; formId: string; title?: string; answers: Record<string, unknown> }
export async function sendForm(me: EmployeeProfile, s: Sending): Promise<WorkItem> {
  if (me.id == null) throw new Error('Add yourself to the team list first.');
  const sentBy = await refTo('person', me.id);
  return db.transaction('rw', tables(), async () => {
    const had = await db.workItems.get(s.id);
    if (had) return had;
    const form = cleanTeamForm(await db.teamForms.get(s.formId)), b = form && cleanBoard(await db.workBoards.get(form.boardId)), people = await db.employees.toArray();
    if (!form || !b) throw new Error('This form is no longer in use.');
    if (!canOpen(form.scope, me, people)) throw new Error('This form isn’t for you.');
    const wrong = formProblem(form, b);
    if (wrong) throw new Error(`This form needs putting right by whoever made it. ${wrong}`);
    const { values, problems } = readAnswers(form, b, s.answers);
    if (form.title && !s.title?.trim()) throw new Error(`${form.title}: this one’s needed.`);
    if (problems.length) { const p = problems[0], q = form.questions.find((x) => x.field === p.field); throw new Error(`${q?.ask || b.fields.find((f) => f.id === p.field)!.name}: ${p.why}`); }
    if (b.checks && Object.values(b.checks).some((c) => c.once)) {
      const twin = wrongWith(b, { id: s.id, values }, (await db.workItems.where('boardId').equals(b.id).toArray()).map((i) => cleanItem(i, b.fields)).filter((i): i is WorkItem => !!i), showValue).find((w) => !w.empty);
      // Not which item: whoever fills this in may not be able to open the board.
      if (twin) throw new Error(`${form.questions.find((q) => q.field === twin.field)?.ask || b.fields.find((f) => f.id === twin.field)!.name}: that’s been used already.`);
    }
    if (await db.workItems.where('boardId').equals(b.id).count() >= MAX_ITEMS) throw new Error('The board this goes on is full. Tell whoever looks after it.');
    const first = b.fields.find((f) => f.type === 'status'), start = first?.options?.find((o) => !o.manager && o.id !== form.outcome?.yes && o.id !== form.outcome?.no), at = now();
    const item = cleanItem({ id: s.id, boardId: b.id, name: titleFor(form, s.title, me.name, today()), values: { ...(first && start && !form.questions.some((q) => q.field === first.id) ? { [first.id]: start.id } : {}), ...values }, form: { id: form.id, name: form.name }, sentBy, createdBy: me.name, createdAt: at, updatedAt: at }, b.fields)!;
    Object.assign(item, marks(b.scope));
    await db.workItems.add(item);
    if (form.steps.length) {
      const asked = form.questions.map((q) => q.field);
      await askNext(item, 0, { title: item.name, requestedBy: me.name, requestedById: me.id, chain: form.steps, said: inWords(form, b, values), asked, sum: sumOf(item, asked), outcome: form.outcome }, me, [], me.name);
    }
    return item;
  });
}

export interface FromOutside { item: string; form: string; title?: string; answers: Record<string, unknown>; /** The same in words, in case the form's changed since. */ said: { q: string; a: string }[]; at: string }
/**
 * Puts something sent from outside a private app on its board. False if there's
 * nowhere for it to go, and then it's left where it is. Nothing sent is ever
 * dropped because the form has changed: whatever doesn't fit goes in a comment.
 */
export async function placeFromOutside(x: FromOutside, scope: string, who: { ref?: Ref; name: string }): Promise<boolean> {
  const placed = await db.transaction('rw', tables(), async () => {
    const form = cleanTeamForm(await db.teamForms.get(x.form)), b = form && cleanBoard(await db.workBoards.get(form.boardId));
    if (form?.open === undefined || !b || form.scope !== scope || b.scope !== scope || await db.workItems.get(x.item) || await db.workItems.where('boardId').equals(b.id).count() >= MAX_ITEMS) return null;
    const may = b.fields.filter(canAskOutside), { values } = readAnswers(form, { ...b, fields: may }, x.answers), fits = Object.keys(x.answers).every((f) => values[f] !== undefined);
    const first = b.fields.find((f) => f.type === 'status'), start = first?.options?.find((o) => !o.manager && o.id !== form.outcome?.yes && o.id !== form.outcome?.no);
    const item = cleanItem({ id: x.item, boardId: b.id, name: titleFor(form, x.title || (form.title ? form.name : undefined), who.name, x.at.slice(0, 10)), values: { ...(first && start && !form.questions.some((q) => q.field === first.id) ? { [first.id]: start.id } : {}), ...values }, form: { id: form.id, name: form.name }, ...(who.ref ? { sentBy: who.ref } : {}), createdBy: who.name, createdAt: x.at, updatedAt: x.at }, b.fields)!;
    Object.assign(item, marks(b.scope));
    await db.workItems.add(item);
    if (!fits) { const all = `Sent as:\n${x.said.map((s) => `${s.q}: ${s.a}`).join('\n')}`; for (let i = 0; i < all.length; i += 1900) await note(item, who.name, all.slice(i, i + 1900), { id: `sent-${i}`, at: x.at }); }
    return { form, item, values, b };
  });
  if (!placed) return false;
  const { form, item, values, b } = placed;
  // On its own, so something wrong with who agrees it doesn't lose what was sent.
  if (form.steps.length) try {
    await db.transaction('rw', tables(), async () => {
      const people = await db.employees.toArray(), sender = (who.ref && findRef(people, who.ref)) ?? ({ id: -1, name: who.name, tier: 'Staff', department: '' } as unknown as EmployeeProfile), asked = form.questions.map((q) => q.field);
      await askNext(item, 0, { title: item.name, requestedBy: who.name, requestedById: sender.id === -1 ? undefined : sender.id, chain: form.steps, said: inWords(form, b, values), asked, sum: sumOf(item, asked), outcome: form.outcome }, sender, [], who.name);
    });
  } catch (e) { await note(item, 'Biscuit CRM', `Nobody’s been asked to agree this. ${e instanceof Error ? e.message : ''}`, { id: 'nobody', at: x.at }); }
  return true;
}

export const hasChanged = (r: Pick<ApprovalRequest, 'sum' | 'asked'>, i: Pick<WorkItem, 'name' | 'values'>) => !!r.sum && sumOf(i, r.asked ?? []) !== r.sum;

export async function decideForm(id: string, me: EmployeeProfile, agree: boolean, why?: string): Promise<ApprovalRequest> {
  return db.transaction('rw', tables(), async () => {
    const r = await db.approvals.get(id);
    if (r?.kind !== 'form') throw new Error('That request no longer exists.');
    if (r.status !== 'pending') throw new Error('This has already been decided.');
    if (!canDecideApproval(me, r)) throw new Error('You can’t decide this one.');
    const i = await db.workItems.get(r.ref);
    if (i && i.locked !== r.locked) throw new Error('That request isn’t from the group this is locked for, so it can’t be used.');
    const all = await forItem({ id: r.ref, locked: r.locked }), stop = inTheWay(r, all, me);
    if (stop) throw new Error(stop);
    if (!agree && !why?.trim()) throw new Error('Say why, so they know what to do.');
    if (!i) throw new Error('What this was about hasn’t arrived on this computer, or has been deleted.');
    if (agree && hasChanged(r, i)) throw new Error('The answers have been changed since this was sent. Send it back, and ask them to send it again.');
    const done: ApprovalRequest = { ...r, status: agree ? 'approved' : 'declined', decidedBy: me.name, decidedById: me.id, decidedAt: now(), note: why?.trim() || undefined };
    await db.approvals.put(done);
    const { at, of } = stepOf(r.chain ?? [], r.step ?? 0, i.values), many = of > 1 ? ` step ${at} of ${of}` : ' this';
    await note(i, me.name, `${agree ? 'Agreed' : 'Turned down'}${many}.${done.note ? ` ${done.note}` : ''}`);
    if (!agree) { await decided(i, r, false); return done; }
    const people = await db.employees.toArray();
    // If they've left since, what's left is worked out as for anyone with no manager.
    const sender = people.find((p) => p.id === r.requestedById) ?? ({ id: -1, name: r.requestedBy, tier: 'Staff', department: '' } as unknown as EmployeeProfile);
    const before = askedBefore(r, all).flatMap((x) => x.decidedById ?? []);
    await askNext(i, (r.step ?? 0) + 1, { title: r.title, requestedBy: r.requestedBy, requestedById: r.requestedById, chain: r.chain, said: r.said, asked: r.asked, sum: r.sum, outcome: r.outcome }, sender, [...before, me.id!], me.name);
    return done;
  });
}

/** Taken back by whoever sent it. What they sent stays on the board. */
export async function takeBack(me: EmployeeProfile, itemId: string): Promise<void> {
  await db.transaction('rw', tables(), async () => {
    const i = await db.workItems.get(itemId), r = (await forItem(i ?? { id: itemId })).find((x) => x.status === 'pending');
    if (!r) throw new Error('This has already been decided.');
    if (r.requestedById !== me.id) throw new Error('Only the person who sent it can take it back.');
    await db.approvals.put({ ...r, status: 'withdrawn', decidedAt: now() });
    if (i) await note(i, me.name, 'Taken back before it was decided.');
  });
}

export type Standing = { state: 'none' | 'waiting' | 'agreed' | 'refused' | 'back'; text: string; changed?: boolean };
/** How something sent on a form stands. */
export function standing(i: Pick<WorkItem, 'name' | 'values' | 'locked'>, requests: ApprovalRequest[], people: Pick<EmployeeProfile, 'id' | 'name'>[]): Standing {
  const rs = requests.filter((r) => r.kind === 'form' && r.locked === i.locked).sort((a, b) => (a.step ?? 0) - (b.step ?? 0));
  if (!rs.length) return { state: 'none', text: '' };
  const no = rs.find((r) => r.status === 'declined'), back = rs.find((r) => r.status === 'withdrawn'), wait = rs.find((r) => r.status === 'pending'), changed = hasChanged(rs[0], i);
  const names = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? 'someone');
  if (no) return { state: 'refused', text: `Turned down by ${no.decidedBy}${no.note ? `: ${no.note}` : ''}` };
  if (back) return { state: 'back', text: 'Taken back' };
  if (wait) { const { at, of } = stepOf(wait.chain ?? [], wait.step ?? 0, i.values), who = wait.approverIds.flatMap((x) => people.find((p) => p.id === x)?.name ?? []); return { state: 'waiting', text: `Waiting for ${who.length > 3 ? `one of ${who.length} people` : who.length > 1 ? `${who.slice(0, -1).join(', ')} or ${who.at(-1)}` : who[0] ?? 'someone'}${of > 1 ? `, step ${at} of ${of}` : ''}`, changed }; }
  return { state: 'agreed', text: `Agreed by ${names(rs.map((r) => r.decidedBy || 'someone'))}`, changed };
}

export interface FormHere { form: TeamForm; board: WorkBoard; /** Set if it can't be used until someone changes it. */ problem: string | null; /** Items on other boards it asks people to choose from. */ lists: Record<string, Ref[]> }
export interface FormsData { forms: FormHere[]; waiting: ApprovalRequest[]; sent: { item: WorkItem; standing: Standing; form: string }[]; people: EmployeeProfile[]; /** From private apps this person isn't in. */ open: OpenForm[]; /** When each thing they've sent to one was sent, if nobody's collected it yet. */ uncollected: string[] }
export async function loadForms(me: EmployeeProfile): Promise<FormsData> {
  await knowGroups();
  const [forms, boards, items, people, approvals] = await Promise.all([db.teamForms.toArray(), db.workBoards.toArray(), db.workItems.toArray(), db.employees.toArray(), db.approvals.where('kind').equals('form').toArray()]);
  const mine = people.find((p) => p.id === me.id) ?? me, outside = await outsideNow();
  const asked = new Set(forms.map((f) => f.boardId)), rows = await linkRows(boards.filter((b) => asked.has(b.id)).flatMap((b) => cleanBoard(b) ?? []));
  return {
    ...outside,
    people: people.filter((p) => p.status !== 'Dormant'),
    forms: forms.flatMap((x) => {
      const form = cleanTeamForm(x), board = form && cleanBoard(boards.find((b) => b.id === form.boardId));
      if (!form || !board || !formOn(form, board) || !canOpen(form.scope, me, people)) return [];
      const lists: FormHere['lists'] = {};
      // Only the names, and only from boards the form was made to ask about.
      for (const q of form.questions) { const f = board.fields.find((y) => y.id === q.field); if (f?.type === 'item' && f.boardId) lists[f.id] = items.filter((i) => i.boardId === f.boardId && !i.personal && isOn(String(boards.find((y) => y.id === f.boardId)?.scope), i) && typeof i.name === 'string').map((i) => ({ id: i.id, name: i.name })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); else if (f && isLinkType(f.type)) lists[f.id] = rows[f.type].filter((r) => !r.old).map((r) => ({ id: r.key, name: r.label })); }
      return [{ form, board, problem: formProblem(form, board), lists }];
    }).sort((a, b) => a.form.name.localeCompare(b.form.name)),
    waiting: approvals.filter((r) => canDecideApproval(me, r) && !inTheWay(r, approvals, me)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    sent: items.filter((i) => i.form && i.sentBy && findRef([mine], i.sentBy)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 50).flatMap((x) => { const b = cleanBoard(boards.find((y) => y.id === x.boardId)), item = b && isOn(b.scope, x) && canOpen(isLocked(b.scope) ? b.scope : 'company', me, people) && cleanItem(x, b.fields); return item ? [{ item, form: item.form!.name, standing: standing(item, approvals.filter((r) => r.ref === item.id), people) }] : []; }),
  };
}
