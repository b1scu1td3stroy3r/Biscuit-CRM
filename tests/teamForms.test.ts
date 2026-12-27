import { beforeEach, describe, expect, it } from 'vitest';
import { decideApproval, pendingFor } from '../packages/storage/src/approvals';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { agreersFor, asking, cleanTeamForm, formProblem, readAnswers, Step, stepApplies, sumOf, TeamForm, titleFor } from '../packages/storage/src/teamForms';
import { deleteTeamForm, loadForms, saveTeamForm, sendForm, standing, takeBack } from '../packages/storage/src/teamFormStore';
import { addItem, deleteItem, deleteWorkBoard, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { Field, WorkBoard } from '../packages/storage/src/workBoards';

const P = (id: number, name: string, tier: string, over: object = {}) => ({ id, syncId: `s${id}`, name, tier, department: 'Operations', status: 'Active', email: `${name}@example.com`, ...over }) as unknown as EmployeeProfile;
const BOSS = P(1, 'Ann', 'Director', { department: 'MD' }), MGR = P(2, 'Ben', 'Manager', { primaryManagerId: 1 }), LEAD = P(3, 'Cat', 'Team Leader', { primaryManagerId: 2 }), STAFF = P(4, 'Dan', 'Staff', { primaryManagerId: 3 }), SALES = P(5, 'Eve', 'Staff', { department: 'Sales', primaryManagerId: 1 });
const ALL = [BOSS, MGR, LEAD, STAFF, SALES];
const opt = (id: string, label: string, over: object = {}) => ({ id, label, tone: 'grey' as const, ...over });
const FIELDS: Field[] = [
  { id: 'state', name: 'Status', type: 'status', options: [opt('ask', 'Asked for'), opt('yes', 'Approved', { manager: true }), opt('no', 'Declined')] },
  { id: 'cost', name: 'Cost', type: 'money' }, { id: 'kind', name: 'Kind', type: 'status', options: [opt('tool', 'Tool'), opt('other', 'Other'), opt('vip', 'Special', { manager: true })] },
  { id: 'what', name: 'What kind', type: 'text' }, { id: 'safe', name: 'Safe', type: 'tick' }, { id: 'when', name: 'When', type: 'date' }, { id: 'van', name: 'Van', type: 'item', boardId: 'vans' },
];
const step = (who: Step['who'], over?: Step['over'], id = JSON.stringify(who).replace(/\W/g, '').slice(0, 60)): Step => ({ id, who, ...(over ? { over } : {}) });
const MANAGER = step({ kind: 'manager' }), DIRECTOR = step({ kind: 'rank', rank: 3 });
let board: WorkBoard;
const F = (p: Partial<TeamForm> = {}): TeamForm => ({ id: 'f1', boardId: board?.id ?? 'b', name: 'Buy something', scope: 'company', questions: [{ field: 'cost', must: true }, { field: 'kind' }], steps: [], updatedAt: '', updatedBy: '', ...p });
const out = { field: 'state', yes: 'yes', no: 'no' };
let n = 0;
const send = (who: EmployeeProfile, answers: any = { cost: '100' }, over: object = {}) => sendForm(who, { id: `i${++n}`, formId: 'f1', answers, ...over });
const item = async (id: string) => (await db.workItems.get(id))!;
const waiting = async (who: EmployeeProfile) => (await pendingFor(who)).map((r) => r.id);
const how = async (id: string) => { const i = await item(id); return standing(i, await db.approvals.where('ref').equals(id).toArray(), ALL); };
beforeEach(async () => {
  for (const t of db.tables) await t.clear();
  await db.employees.bulkAdd(ALL.map((p) => ({ ...p })) as any); n = 0;
  board = await saveWorkBoard(BOSS, { name: 'Requests', scope: 'company', fields: FIELDS });
});

describe('making a form', () => {
  it('says what’s wrong with one', () => {
    const p = (o: Partial<TeamForm>, b: any = { fields: FIELDS, scope: 'company' }) => formProblem(F(o), b);
    expect(p({})).toBeNull();
    expect(p({}, { fields: FIELDS, scope: 'personal:1' })).toMatch(/only yours/);
    expect(p({ name: ' ' })).toMatch(/name/);
    expect(p({ questions: [] })).toMatch(/something to ask/); expect(p({ questions: [], title: 'What happened?' })).toBeNull();
    expect(p({ questions: [{ field: 'what', when: { field: 'kind', is: 'other' } }, { field: 'kind' }] })).toMatch(/come before/);
    expect(p({ questions: [{ field: 'kind' }, { field: 'what', when: { field: 'kind', is: 'gone' } }] })).toMatch(/which answer/);
    expect(p({ questions: [{ field: 'cost' }, { field: 'what', when: { field: 'cost', is: 'yes' } }] })).toMatch(/which answer/);
    expect(p({ questions: [{ field: 'kind' }, { field: 'what', when: { field: 'kind', is: 'other' } }] })).toBeNull();
    expect(p({ steps: [step({ kind: 'manager' }, { field: 'when', amount: 1 })] })).toMatch(/number the form asks/);
    expect(p({ questions: [{ field: 'when' }], steps: [step({ kind: 'manager' }, { field: 'when', amount: 1 })] })).toMatch(/number the form asks/);
    expect(p({ questions: [{ field: 'kind' }], steps: [step({ kind: 'manager' }, { field: 'cost', amount: 1 })] })).toMatch(/number the form asks/);
    expect(p({ outcome: out })).toMatch(/who has to agree/);
    expect(p({ steps: [MANAGER], outcome: { ...out, no: 'yes' } })).toMatch(/two different/); expect(p({ steps: [MANAGER], outcome: { ...out, no: 'gone' } })).toMatch(/two different/);
    expect(p({ steps: [MANAGER], outcome: out, questions: [{ field: 'state' }] })).toMatch(/can’t ask for Status/);
  });
  it('one from another computer with a step it can’t read isn’t used at all', () => {
    const c = (o: any) => cleanTeamForm({ ...F(), ...o });
    expect(c({ steps: [MANAGER, DIRECTOR] })!.steps).toHaveLength(2);
    for (const steps of [[MANAGER, { id: 'x', who: { kind: 'robot' } }], [null], 'none', {}, [{ id: 'x', who: { kind: 'rank', rank: 9 } }], [{ id: 'x', who: { kind: 'person', person: 'Bob' } }], Array(6).fill(MANAGER)]) expect(c({ steps }), JSON.stringify(steps)).toBeNull();
    expect(c({ scope: 'personal:1' })).toBeNull(); expect(c({ id: '__proto__' })).toBeNull(); expect(cleanTeamForm(null)).toBeNull();
    expect(c({ questions: [{ field: 'cost' }, { field: 'cost' }, { field: '__proto__' }, null] })!.questions).toEqual([{ field: 'cost' }]);
  });
  it('only by someone who can design the board, and never to hand out an approval they can’t give', async () => {
    await expect(saveTeamForm(STAFF, F())).rejects.toThrow(/person who made this board/);
    const mine = await saveWorkBoard(STAFF, { name: 'Mine', scope: 'company', fields: FIELDS.map((f) => ({ ...f, options: f.options?.map(({ manager: _m, ...o }: any) => o) })) });
    await saveTeamForm(STAFF, F({ boardId: mine.id, steps: [MANAGER], outcome: out }));
    await saveWorkBoard(BOSS, { name: 'Mine', scope: 'company', fields: FIELDS }, mine.id);
    await expect(saveTeamForm(STAFF, F({ boardId: mine.id, steps: [step({ kind: 'person', person: { id: 's5', name: 'Eve' } })], outcome: out }))).rejects.toThrow(/Only a manager/);
    await expect(saveTeamForm(STAFF, F({ boardId: mine.id }))).rejects.toThrow(/Only a manager/);
    await expect(saveTeamForm(BOSS, F({ boardId: board.id }))).rejects.toThrow(/moved/);
    await expect(saveTeamForm(STAFF, F({ id: 'f2', boardId: mine.id, scope: 'Sales' }))).rejects.toThrow(/that group/);
    await expect(deleteTeamForm(SALES, 'f1')).rejects.toThrow(/can delete/);
    expect(SYNCED_TABLES.some((s) => s.table === 'teamForms')).toBe(true);
  });
});

describe('answers', () => {
  const q = { questions: [{ field: 'kind', must: true }, { field: 'what', must: true, when: { field: 'kind', is: 'other' } }, { field: 'safe' }, { field: 'when', when: { field: 'safe', is: 'no' } }] };
  const b = { fields: FIELDS };
  it('asks only what applies, and drops what no longer does', () => {
    const ids = (a: any, form: any = q, bb = b) => asking(form, bb, a).map((x) => x.f.id);
    expect(ids({})).toEqual(['kind', 'safe', 'when']); expect(ids({ kind: 'other', safe: true })).toEqual(['kind', 'what', 'safe']);
    expect(readAnswers(F(q), b, { kind: 'tool', what: 'left over', safe: true, when: '2027-01-01' })).toEqual({ values: { kind: 'tool', safe: true }, problems: [] });
    // Hangs on one that wasn't asked itself.
    expect(ids({ kind: 'tool', what: 'x' }, { questions: [{ field: 'kind' }, { field: 'safe', when: { field: 'kind', is: 'other' } }, { field: 'when', when: { field: 'safe', is: 'no' } }] })).toEqual(['kind']);
    // The column it hangs on was deleted: ask anyway.
    expect(ids({}, q, { fields: FIELDS.filter((f) => f.id !== 'kind') })).toEqual(['what', 'safe', 'when']);
  });
  it('says what’s missing or doesn’t fit', () => {
    const p = (a: any, form = F(q)) => readAnswers(form, b, a).problems.map((x) => `${x.field}: ${x.why}`);
    expect(p({ kind: 'other', what: ' ', when: 'soon' })).toEqual(['what: This one’s needed.', 'when: That isn’t a date.']);
    expect(p({ kind: 'vip', safe: true })).toEqual(['kind: Only a manager can choose that.']);
    expect(p({ kind: 'nope', safe: true })).toEqual(['kind: Choose one from the list.']);
    expect(p({ cost: 'lots' }, F())).toEqual(['cost: Give a number.']);
    expect(p({}, F({ questions: [{ field: 'safe', must: true }] }))).toEqual(['safe: This has to be ticked.']);
    expect(readAnswers(F(), b, { cost: 0 }).problems).toEqual([]);
  });
  it('names each one', () => {
    expect([titleFor(F(), 'ignored', 'Dan', '2027-01-04'), titleFor(F({ title: 'What?' }), ' Drill ', 'Dan', '2027-01-04')]).toEqual(['Buy something, Dan, 04/01/2027', 'Drill']);
  });
});

describe('sending', () => {
  it('puts it on the board once, even from someone who can’t open it', async () => {
    const hr = await saveWorkBoard(BOSS, { name: 'Private', scope: 'HR', fields: FIELDS });
    await saveTeamForm(BOSS, F({ boardId: hr.id }));
    await Promise.all([1, 2].map(() => sendForm(STAFF, { id: 'same', formId: 'f1', answers: { cost: '12.505', kind: 'tool', state: 'yes', hack: 1 } })));
    expect(await db.workItems.count()).toBe(1);
    expect(await item('same')).toMatchObject({ boardId: hr.id, createdBy: 'Dan', form: { id: 'f1' }, sentBy: { id: 's4', name: 'Dan' }, values: { state: 'ask', cost: 12.51, kind: 'tool' } });
    expect((await item('same')).values).not.toHaveProperty('hack');
    const mine = await loadForms(STAFF);
    expect([mine.forms.map((f) => f.form.id), mine.sent.map((s) => s.item.id)]).toEqual([['f1'], ['same']]);
    expect((await loadForms(SALES)).sent).toEqual([]);
  });
  it('refuses the wrong person, a missing answer, or a form that’s broken or gone', async () => {
    await saveTeamForm(BOSS, F({ scope: 'Sales' }));
    await expect(send(STAFF)).rejects.toThrow(/isn’t for you/); expect((await loadForms(STAFF)).forms).toEqual([]);
    await expect(send(SALES, {})).rejects.toThrow(/Cost: This one’s needed/); await send(SALES);
    await saveTeamForm(BOSS, F({ title: 'What is it?' })); await expect(send(STAFF)).rejects.toThrow(/What is it/);
    await saveTeamForm(BOSS, F({ steps: [MANAGER], outcome: out })); await saveWorkBoard(BOSS, { name: 'R', scope: 'company', fields: FIELDS.filter((f) => f.id !== 'state') }, board.id);
    await expect(send(STAFF)).rejects.toThrow(/needs putting right/);
    await deleteTeamForm(BOSS, 'f1'); await expect(send(STAFF)).rejects.toThrow(/no longer in use/);
  });
  it('offers names from another board only when the form asks for them', async () => {
    const vans = await saveWorkBoard(BOSS, { name: 'Vans', scope: 'HR', fields: [] }); await addItem(BOSS, vans.id, 'Van 10'); await addItem(BOSS, vans.id, 'Van 2');
    await saveWorkBoard(BOSS, { name: 'R', scope: 'company', fields: FIELDS.map((f) => (f.id === 'van' ? { ...f, boardId: vans.id } : f)) }, board.id);
    await saveTeamForm(BOSS, F()); expect((await loadForms(STAFF)).forms[0].lists).toEqual({});
    await saveTeamForm(BOSS, F({ questions: [{ field: 'van' }] })); expect((await loadForms(STAFF)).forms[0].lists.van.map((x) => x.name)).toEqual(['Van 2', 'Van 10']);
  });
});

describe('who can agree', () => {
  const who = (s: Step, sender = STAFF, people = ALL, done: number[] = []) => agreersFor(s, sender, people, done);
  it('finds the right people', () => {
    expect(who(MANAGER).ids).toEqual([3]); expect(who(step({ kind: 'rank', rank: 2 })).ids).toEqual([2, 1]); expect(who(DIRECTOR).ids).toEqual([1]);
    expect(who(step({ kind: 'person', person: { id: 's5', name: 'Eve' } })).ids).toEqual([5]);
    // Gone, away for good, or the sender themselves: a director instead.
    for (const id of ['s9', 's4']) expect(who(step({ kind: 'person', person: { id, name: 'X' } })).ids).toEqual([1]);
    expect(who(step({ kind: 'person', person: { id: 's5', name: 'Eve' } }), STAFF, ALL.map((p) => (p.id === 5 ? { ...p, status: 'Dormant' } : p)) as any).ids).toEqual([1]);
    expect(who({ ...MANAGER }, { ...STAFF, primaryManagerId: undefined }).ids).toEqual([2, 3]);
  });
  it('never the sender, however senior, and never the same person twice', () => {
    expect(who(step({ kind: 'rank', rank: 2 }), MGR).ids).toEqual([1]);
    expect(who(step({ kind: 'rank', rank: 1 }), LEAD).ids).toEqual([2, 1]);
    expect(who(step({ kind: 'rank', rank: 1 }), BOSS).ids).not.toContain(1);
    expect(who(DIRECTOR, STAFF, ALL, [1])).toEqual({ ids: [], alone: false });
    expect(who(MANAGER, STAFF, ALL, [3]).ids).toEqual([2]);
  });
  it('knows when there’s truly nobody to ask', () => {
    expect(who(DIRECTOR, BOSS)).toEqual({ ids: [], alone: true });
    expect(who(DIRECTOR, BOSS, [...ALL, P(6, 'Fay', 'Director')]).ids).toEqual([6]);
    // The other director has agreed already, so there was somebody to ask: it isn't waved through.
    expect(who(DIRECTOR, BOSS, [...ALL, P(6, 'Fay', 'Director')], [6])).toEqual({ ids: [], alone: false });
    expect(who(MANAGER, STAFF, [STAFF, SALES])).toEqual({ ids: [], alone: false });
  });
  it('a step for big ones applies if the number can’t be read', () => {
    const s = step({ kind: 'manager' }, { field: 'cost', amount: 500 });
    expect([500, 500.01, undefined, '9'].map((cost) => stepApplies(s, { cost }))).toEqual([false, true, true, true]);
  });
});

describe('agreeing', () => {
  const two = () => saveTeamForm(BOSS, F({ steps: [MANAGER, step({ kind: 'rank', rank: 3 }, { field: 'cost', amount: 500 })], outcome: out }));
  it('goes to each in turn, then sets the choice', async () => {
    await two(); const { id } = await send(STAFF, { cost: 900 });
    expect([await waiting(LEAD), await waiting(MGR), await waiting(STAFF)]).toEqual([['form-i1-0'], [], []]);
    expect(await how(id)).toMatchObject({ state: 'waiting', text: 'Waiting for Cat, step 1 of 2' });
    expect((await db.approvals.get('form-i1-0'))!.said).toEqual([{ q: 'Cost', a: '£900.00' }, { q: 'Kind', a: 'Not answered' }]);
    await expect(decideApproval('form-i1-0', SALES, true)).rejects.toThrow(/can’t decide/); await expect(decideApproval('form-i1-0', STAFF, true)).rejects.toThrow(/can’t decide/);
    await decideApproval('form-i1-0', LEAD, true, 'Fine');
    expect((await item(id)).values.state).toBe('ask'); expect(await waiting(BOSS)).toEqual(['form-i1-1']);
    await expect(decideApproval('form-i1-0', BOSS, true)).rejects.toThrow(/already been decided/);
    await decideApproval('form-i1-1', BOSS, true);
    expect((await item(id)).values.state).toBe('yes'); expect(await how(id)).toMatchObject({ state: 'agreed', text: 'Agreed by Cat and Ann', changed: false });
    expect((await db.workComments.toArray()).map((c) => `${c.by.name}: ${c.text}`).sort()).toEqual(['Ann: Agreed step 2 of 2.', 'Cat: Agreed step 1 of 2. Fine']);
  });
  it('a small one only needs the first', async () => { await two(); const { id } = await send(STAFF, { cost: 500 }); await decideApproval(`form-${id}-0`, LEAD, true); expect((await item(id)).values.state).toBe('yes'); expect(await db.approvals.count()).toBe(1); });
  it('two people agreeing at once moves it on once', async () => {
    await two(); const { id } = await send(STAFF, { cost: 900 });
    const r = await Promise.allSettled([decideApproval(`form-${id}-0`, LEAD, true), decideApproval(`form-${id}-0`, BOSS, false, 'No')]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected']); expect(await db.approvals.count()).toBe(2);
  });
  it('a director can step in, but not for both steps', async () => {
    await db.employees.add({ ...P(6, 'Fay', 'Director') } as any); await two(); const { id } = await send(STAFF, { cost: 900 });
    await decideApproval(`form-${id}-0`, BOSS, true);
    expect(await waiting(BOSS)).toEqual([]); await expect(decideApproval(`form-${id}-1`, BOSS, true)).rejects.toThrow(/already agreed/);
    expect((await loadForms(BOSS)).waiting).toEqual([]);
    await decideApproval(`form-${id}-1`, P(6, 'Fay', 'Director'), true); expect((await item(id)).values.state).toBe('yes');
  });
  it('stops, with nothing half done, if nobody’s left to agree', async () => {
    await two(); const { id } = await send(STAFF, { cost: 900 });
    await expect(decideApproval(`form-${id}-0`, BOSS, true)).rejects.toThrow(/Nobody on the team list can agree step 2/);
    expect((await db.approvals.get(`form-${id}-0`))!.status).toBe('pending'); expect(await db.workComments.count()).toBe(0);
    await db.employees.bulkDelete([1, 2, 3]); await expect(send(STAFF)).rejects.toThrow(/Nobody on the team list can agree step 1/); expect(await db.workItems.count()).toBe(1);
  });
  it('the owner’s own goes through, and says why', async () => { await saveTeamForm(BOSS, F({ steps: [DIRECTOR], outcome: out })); const { id } = await send(BOSS); expect((await item(id)).values.state).toBe('yes'); expect((await db.workComments.toArray())[0].text).toMatch(/passed over: Ann runs the business/); });
  it('turning it down needs a reason and ends it', async () => {
    await two(); const { id } = await send(STAFF, { cost: 900 });
    await expect(decideApproval(`form-${id}-0`, LEAD, false, ' ')).rejects.toThrow(/Say why/);
    await decideApproval(`form-${id}-0`, LEAD, false, 'Too dear'); expect((await item(id)).values.state).toBe('no'); expect(await how(id)).toMatchObject({ state: 'refused', text: 'Turned down by Cat: Too dear' }); expect(await db.approvals.count()).toBe(1);
  });
  it('can’t be changed on the quiet, before or after', async () => {
    await two(); const { id } = await send(STAFF, { cost: 50 });
    await setItem(STAFF, id, { field: 'cost', value: 5000 });
    await expect(decideApproval(`form-${id}-0`, LEAD, true)).rejects.toThrow(/changed since this was sent/); expect((await how(id)).changed).toBe(true);
    await setItem(STAFF, id, { field: 'cost', value: 50 }); await setItem(MGR, id, { field: 'what', value: 'Ordered from Mill' });
    await decideApproval(`form-${id}-0`, LEAD, true); expect((await how(id)).changed).toBe(false);
    await setItem(STAFF, id, { name: 'Something else' }); expect(await how(id)).toMatchObject({ state: 'agreed', changed: true });
    expect(sumOf({ name: 'a', values: { x: { id: '1', name: 'Old' } } }, ['x'])).toBe(sumOf({ name: 'a', values: { x: { id: '1', name: 'New' } } }, ['x']));
  });
  it('keeps to who had to agree when it was sent', async () => {
    await two(); const { id } = await send(STAFF, { cost: 900 }); await saveTeamForm(BOSS, F({ steps: [MANAGER], outcome: out }));
    await decideApproval(`form-${id}-0`, LEAD, true); expect((await item(id)).values.state).toBe('ask'); expect(await waiting(BOSS)).toEqual([`form-${id}-1`]);
  });
  it('a later step can’t go ahead if an earlier one ends up turned down', async () => {
    await two(); const { id } = await send(STAFF, { cost: 900 }); await decideApproval(`form-${id}-0`, LEAD, true);
    // A colleague's computer said no to step 1 at the same time, and that's the answer that was kept.
    await db.approvals.update(`form-${id}-0`, { status: 'declined' });
    expect(await waiting(BOSS)).toEqual([]); await expect(decideApproval(`form-${id}-1`, BOSS, true)).rejects.toThrow(/earlier step/);
  });
  it('can be taken back, only by whoever sent it', async () => {
    await two(); const { id } = await send(STAFF); await expect(takeBack(LEAD, id)).rejects.toThrow(/Only the person/); await takeBack(STAFF, id);
    expect(await waiting(LEAD)).toEqual([]); expect((await how(id)).state).toBe('back'); await expect(takeBack(STAFF, id)).rejects.toThrow(/already been decided/);
  });
  it('isn’t asked for once what it’s about is deleted', async () => {
    await two(); const a = await send(STAFF), b = await send(STAFF); await deleteItem(BOSS, a.id); expect(await waiting(LEAD)).toEqual([`form-${b.id}-0`]);
    await deleteWorkBoard(BOSS, board.id); expect(await waiting(LEAD)).toEqual([]); expect(await db.teamForms.count()).toBe(0);
  });
});
