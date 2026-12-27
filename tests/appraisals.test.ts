import { beforeEach, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { readdirSync, readFileSync } from 'node:fs';
import { db } from '../packages/storage/src/db';
import { addNote, Appraisal, appraisalRows, deleteAppraisal, Draft, finishAppraisal, handOver, matchPerson, missing, monthsOn, readHandover, saveDraft, shareGoal, startAppraisal, takeHandover } from '../packages/storage/src/appraisals';
import { appraisalFileName, appraisalPdf, parts } from '../packages/storage/src/appraisalPdf';
import { newCode, sealFile } from '../packages/storage/src/lockedFile';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const person = (id: number, name: string, tier: string, over = {}) => ({ id, name, role: 'Fitter', email: `${name.toLowerCase()}@example.com`, department: 'Operations', tier, status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...over }) as any;
const boss = person(1, 'Ann', 'Director'), lead = person(2, 'Lee', 'Team Leader', { primaryManagerId: 1 }), bob = person(3, 'Bob', 'Staff', { primaryManagerId: 2 }), cat = person(4, 'Cat', 'Staff', { primaryManagerId: 1, department: 'Sales' });
const T = '2027-03-10';
const words = (o: Partial<Draft> = {}): Draft => ({ from: '2026-03-10', to: T, metOn: T, nextDue: '2028-03-10', past: [], next: [], wentWell: 'Kept every job on time.', improve: '', support: '', summary: '', theirs: '', ...o });
const full = async (me = lead, id = 3, o: Partial<Draft> = {}, day = T) => { const a = await startAppraisal(me, id, day), s = await saveDraft(me, a.id, words({ from: a.from, to: a.to, metOn: a.to, ...o }), a.updatedAt); return finishAppraisal(me, a.id, s.updatedAt); };

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, lead, bob, cat]); });

describe('private', () => {
  it('is never shared by team sync', () => {
    expect(SYNCED_TABLES.some((s) => s.table === 'appraisals' || /appraisal/i.test(s.entityType))).toBe(false);
    // Nor by anything else in the sync folder, by any route.
    for (const f of readdirSync('packages/storage/src/sync')) if (f.endsWith('.ts')) expect(readFileSync(`packages/storage/src/sync/${f}`, 'utf8').toLowerCase().includes('appraisal'), f).toBe(false);
  });
  it('shows managers their own team, and nobody their own', async () => {
    await full(lead, 3); await full(boss, 2); await full(boss, 4);
    const names = async (me: any) => (await appraisalRows(me)).map((r) => `${r.name}:${r.all.length}`).sort();
    expect([await names(boss), await names(lead), await names(bob), await names(cat)]).toEqual([['Bob:1', 'Cat:1', 'Lee:1'], ['Bob:1'], [], []]);
    // It goes by the roster, not what the screen was holding.
    expect(await names({ ...bob, tier: 'Director' })).toEqual([]);
  });
  it('never shows someone their own, even the owner, or one they somehow wrote', async () => {
    const owner = person(5, 'Oz', 'Staff', { department: 'MD' }); await db.employees.add(owner);
    expect((await appraisalRows(owner)).map((r) => r.name).sort()).toEqual(['Ann', 'Bob', 'Cat', 'Lee']);
    const a = await full(lead, 3); await db.appraisals.update(a.id, { employeeId: 2 });
    expect((await appraisalRows(lead)).flatMap((r) => r.all)).toEqual([]);
    await expect(deleteAppraisal(lead, a.id)).rejects.toThrow('isn’t here');
  });
  it('refuses every action on someone else’s team, or on their own', async () => {
    const a = await full(boss, 4), mine = await full(boss, 2), d = await startAppraisal(boss, 4, '2027-09-01');
    for (const [who, x] of [[lead, a], [bob, a], [lead, mine], [cat, a]] as const) {
      await expect(addNote(who, x.id, 'hi')).rejects.toThrow('isn’t here'); await expect(deleteAppraisal(who, x.id)).rejects.toThrow('isn’t here');
      await expect(shareGoal(who, x.id, 0)).rejects.toThrow('isn’t here'); await expect(handOver(who, x.employeeId, newCode())).rejects.toThrow('aren’t any');
    }
    await expect(saveDraft(lead, d.id, words(), d.updatedAt)).rejects.toThrow('isn’t here'); await expect(finishAppraisal(lead, d.id, d.updatedAt)).rejects.toThrow('isn’t here');
    for (const [who, id] of [[lead, 4], [lead, 2], [boss, 1], [bob, 3]] as const) await expect(startAppraisal(who, id, T)).rejects.toThrow('isn’t in your team');
    expect(await db.appraisals.count()).toBe(3);
  });
  it('keeps what a manager wrote about someone who’s moved, so they can hand it over', async () => {
    const a = await full(lead, 3); await db.employees.update(3, { primaryManagerId: 1 });
    expect(await appraisalRows(lead)).toMatchObject([{ name: 'Bob', inTeam: false, last: { id: a.id }, due: undefined }]);
    await expect(startAppraisal(lead, 3, T)).rejects.toThrow('isn’t in your team');
    await deleteAppraisal(lead, a.id); expect(await appraisalRows(lead)).toEqual([]);
  });
});

describe('writing one', () => {
  it('starts from their goals the first time, and from what was agreed after that', async () => {
    const g = (id: string, o: any) => ({ id, employeeId: 3, title: id, progress: 0, status: 'active', setBy: 'Lee', createdAt: '2025-01-01', updatedAt: '2025-01-01', ...o });
    await db.goals.bulkAdd([g('Tidy van', { measure: 'weekly check' }), g('Old one', { status: 'done' }), g('This year', { status: 'done', updatedAt: '2026-12-01T09:00:00Z' }), g('Given up', { status: 'dropped' }), g('Cat’s', { employeeId: 4 })]);
    const a = await startAppraisal(lead, 3, T);
    expect([a.from, a.to, a.nextDue, a.past.map((p) => p.text).sort()]).toEqual(['2026-03-10', T, '2028-03-10', ['This year', 'Tidy van (weekly check)']]);
    expect((await startAppraisal(lead, 3, T)).id).toBe(a.id); // one draft at a time
    const s = await saveDraft(lead, a.id, words({ next: [{ text: 'Gas Safe', measure: 'pass it', by: '2027-12-01' }, { text: '  ' }] }), a.updatedAt); await finishAppraisal(lead, a.id, s.updatedAt);
    const b = await startAppraisal(lead, 3, '2028-03-12');
    expect([b.from, b.past]).toEqual([T, [{ text: 'Gas Safe (pass it)' }]]);
  });
  it('makes one draft when two tabs start it together', async () => {
    const [a, b] = await Promise.all([startAppraisal(lead, 3, T), startAppraisal(lead, 3, T)]);
    expect([a.id === b.id, await db.appraisals.count()]).toEqual([true, 1]);
  });
  it('won’t let one tab undo another', async () => {
    const a = await startAppraisal(lead, 3, T); const s = await saveDraft(lead, a.id, words({ improve: 'First' }), a.updatedAt);
    await expect(saveDraft(lead, a.id, words({ improve: 'Second' }), a.updatedAt)).rejects.toThrow('another tab'); await expect(finishAppraisal(lead, a.id, a.updatedAt)).rejects.toThrow('another tab');
    expect((await db.appraisals.get(a.id))!.improve).toBe('First'); expect(s.updatedAt > a.updatedAt).toBe(true);
  });
  it('says what’s missing', async () => {
    expect([missing(words()), missing(words({ metOn: undefined })), missing(words({ wentWell: ' ' })), missing(words({ wentWell: '', summary: 'Good' })), missing(words({ past: [{ text: 'x' }] })), missing(words({ past: [{ text: ' ' }] }))].map((x) => x?.slice(0, 12) ?? null)).toEqual([null, 'Add the day ', 'Say what wen', null, 'Say how each', null]);
    const a = await startAppraisal(lead, 3, T); await expect(finishAppraisal(lead, a.id, a.updatedAt)).rejects.toThrow('Add the day');
    for (const bad of [{ from: '' }, { to: '2026-01-01' }, { to: '2027-02-31' }]) await expect(saveDraft(lead, a.id, words(bad), a.updatedAt)).rejects.toThrow();
  });
  it('can be added to but not changed once it’s finished', async () => {
    const a = await full(); await expect(saveDraft(lead, a.id, words({ wentWell: 'Rewritten' }), a.updatedAt)).rejects.toThrow('can’t be changed');
    await expect(finishAppraisal(lead, a.id, a.updatedAt)).rejects.toThrow('already');
    await expect(addNote(lead, a.id, '  ')).rejects.toThrow('Write'); await addNote(lead, a.id, 'Bob agreed.');
    expect((await db.appraisals.get(a.id))).toMatchObject({ wentWell: 'Kept every job on time.', added: [{ by: 'Lee', text: 'Bob agreed.' }] });
    const d = await startAppraisal(lead, 3, '2027-09-01'); await expect(addNote(lead, d.id, 'x')).rejects.toThrow('Finish it first');
  });
  it('shares only the goals picked, once each', async () => {
    const a = await full(lead, 3, { improve: 'Secret worry', next: [{ text: 'Gas Safe', by: '2027-12-01' }, { text: 'Keep quiet' }] });
    await Promise.all([shareGoal(lead, a.id, 0), shareGoal(lead, a.id, 0)]);
    const goals = await db.goals.toArray();
    expect(goals).toMatchObject([{ title: 'Gas Safe', employeeId: 3, dueOn: '2027-12-01' }]); expect(JSON.stringify(goals).includes('Secret')).toBe(false); expect(goals.length).toBe(1);
  });
  it('puts whoever’s most overdue first', async () => {
    await full(boss, 4, { nextDue: '2027-06-01' }); await full(boss, 2, { nextDue: '2027-05-01' });
    expect((await appraisalRows(boss)).map((r) => [r.name, r.due])).toEqual([['Lee', '2027-05-01'], ['Cat', '2027-06-01'], ['Bob', undefined]]);
  });
  it('counts months to the end of a short one', () => expect([monthsOn('2027-08-31', 6), monthsOn('2027-03-10', 12), monthsOn('2028-02-29', 12), monthsOn('2027-01-15', -12)]).toEqual(['2028-02-29', '2028-03-10', '2029-02-28', '2026-01-15']));
});

describe('handing them over', () => {
  it('needs the code, and arrives whole, once', async () => {
    const a = await full(lead, 3, { improve: 'Timekeeping', next: [{ text: 'Gas Safe' }] }); await addNote(lead, a.id, 'Agreed'); await shareGoal(lead, a.id, 0); await startAppraisal(lead, 3, '2027-09-01');
    const code = newCode(), file = await handOver(lead, 3, code);
    // In quotes, as they'd be if they weren't locked: random letters spell "Bob" by themselves now and then.
    expect(['Timekeeping', '"Bob"', '"Lee"', code].some((x) => file.includes(x))).toBe(false);
    await expect(readHandover(file, newCode())).rejects.toThrow('doesn’t open'); await expect(readHandover(file.replace(/"data":"./, '"data":"A').replace(/"data":"A./, '"data":"Bz'), code)).rejects.toThrow('doesn’t open');
    // On another computer, where Bob has another number.
    for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, { ...bob, id: 33, primaryManagerId: 1 }]);
    const h = await readHandover(file, code); expect([h.name, h.appraisals.length, matchPerson(h, await db.employees.toArray())?.id]).toEqual(['Bob', 1, 33]); // the draft stays behind
    expect([await takeHandover(boss, h, 33), await takeHandover(boss, h, 33)]).toEqual([1, 0]);
    expect((await db.appraisals.toArray())).toMatchObject([{ id: a.id, employeeId: 33, managerName: 'Lee', improve: 'Timekeeping', status: 'done', added: [{ text: 'Agreed' }], next: [{ text: 'Gas Safe' }] }]);
    const got = (await db.appraisals.toArray())[0]; expect([got.managerId, got.next[0].goalId]).toEqual([undefined, undefined]);
  });
  it('can’t be added to someone outside your team, or to yourself', async () => {
    await full(lead, 3); const c = newCode(), h = await readHandover(await handOver(lead, 3, c), c);
    for (const id of [4, 2, 99]) await expect(takeHandover(lead, h, id)).rejects.toThrow('isn’t in your team');
  });
  it('trusts nothing in the file', async () => {
    const c = newCode(), k = { format: 'biscuit-appraisals', version: 1, kind: 'one-person' }, ok = { id: 'abcdefgh1', from: '2026-01-01', to: '2026-12-31', status: 'draft', managerId: 1, employeeId: 1, overall: '__proto__', past: [{ text: 5, result: 'constructor' }, null, 'x'], next: 'x', added: [{ at: 'nope', by: {}, text: ['a'] }], wentWell: 'a'.repeat(9000), extra: 1 };
    const h = await readHandover(await sealFile(k, { name: 7, appraisals: [ok, ok, { ...ok, id: 'a' }, { ...ok, id: 'abcdefgh2', to: '2025-01-01' }, null, 4] }, c), c);
    expect(h.appraisals.length).toBe(1); const [a] = h.appraisals as any[];
    expect([h.name, a.status, a.managerId, a.employeeId, a.overall, a.past, a.next, a.added[0].by, a.added[0].text, a.wentWell.length, 'extra' in a]).toEqual(['Unnamed', 'done', undefined, undefined, undefined, [{ text: '', result: undefined, note: undefined }], [], 'Someone', '', 5000, false]);
    for (const bad of [{}, { appraisals: 'x' }, { appraisals: [] }, null]) await expect(readHandover(await sealFile(k, bad, c), c)).rejects.toThrow('aren’t any');
    for (const f of ['', '{}', '[]', 'null', '{"format":"biscuit-accountant","data":"x"}']) await expect(readHandover(f, c)).rejects.toThrow('isn’t a file');
  });
  it('only guesses who it’s about when it’s plain', () => {
    const two = [bob, { ...bob, id: 9, email: 'b2@example.com' }];
    expect([matchPerson({ name: 'BOB ' }, [bob])?.id, matchPerson({ name: 'Bob' }, two), matchPerson({ name: 'Bob', email: 'B2@example.com' }, two)?.id, matchPerson({ name: '', email: '' }, [{ ...bob, email: '', name: '' }])]).toEqual([3, undefined, 9, undefined]);
  });
});

describe('their copy', () => {
  const a = { ...words({ past: [{ text: 'Tidy van', result: 'met', note: 'Every week' }], next: [{ text: 'Gas Safe', measure: 'pass it', by: '2027-12-01' }], improve: 'Timekeeping', support: 'Course', summary: 'Good year', overall: 'met', theirs: 'Fair' }), id: 'x', employeeId: 3, employeeName: 'Bob', managerName: 'Lee', status: 'done', added: [{ at: '2027-06-10T23:30:00Z', by: 'Lee', text: 'Agreed' }], createdAt: '', updatedAt: '' } as Appraisal;
  it('has everything that was written in it', () => {
    const all = JSON.stringify(parts(a)); for (const s of ['Tidy van: met. Every week', 'Gas Safe (pass it), by', 'Timekeeping', 'Course', 'Good year', 'As expected', 'Fair', 'Kept every job', '11 June 2027, Lee: Agreed']) expect(all, s).toContain(s);
  });
  it('makes a PDF, however long', async () => {
    const pdf = await PDFDocument.load(await appraisalPdf({ ...a, summary: 'A long line about the year that wraps. '.repeat(400) }, 'Example Ltd'));
    expect([pdf.getPageCount() > 2, pdf.getTitle()]).toEqual([true, 'Appraisal: Bob']);
    expect([appraisalFileName({ ...a, employeeName: 'Bob / O’Hill' }), appraisalFileName({ ...a, status: 'draft' })]).toEqual(['Appraisal Bob OHill 2027-03-10.pdf', 'Appraisal Bob 2027-03-10 draft.pdf']);
  });
});
