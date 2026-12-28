import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { canOpen, certificateHtml, dueACheck, fillGaps, gaps, lessonProblems, lessonsDone, minutesToRead, nextLesson } from '../packages/storage/src/courses';
import { db } from '../packages/storage/src/db';
import { renderBody } from '../packages/storage/src/helpArticles';
import { STARTER_COURSES } from '../packages/storage/src/starterCourses';
import { validateModule } from '../packages/storage/src/training';
import { complete, finishLesson, reopen, saveModule, savePic, startFrom, tidyPics } from '../packages/storage/src/trainingStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const ask = { q: 'Which?', options: ['No', 'Yes'], answer: 1, why: 'Because.' };
const L = (id: string, check?: typeof ask) => ({ id, title: `Lesson ${id}`, body: 'Words', ...(check ? { check } : {}) });
const course = (x: object = {}) => ({ title: 'Ladders', summary: '', body: '', lessons: [L('a'), L('b', ask), L('c')], quiz: [ask, { ...ask, q: 'Second?' }], passMark: 80, xp: 0, audience: {}, status: 'published' as const, createdBy: 'Sam', ...x });
const give = async (moduleId: string, id = 'as1') => { await db.trainingAssignments.put({ id, moduleId, employeeId: 1, employeeName: 'Ali Khan', assignedBy: 'Sam', assignedAt: '2026-01-01', status: 'assigned', cycle: 0 }); return id; };
const row = async (id = 'as1') => (await db.trainingAssignments.get(id))!;
const doAll = async (id: string) => { await finishLesson(id, 'a'); await finishLesson(id, 'b', 1); await finishLesson(id, 'c'); };

beforeEach(async () => { await Promise.all([db.trainingModules, db.trainingAssignments, db.trainingPics, db.employees].map((t: any) => t.clear())); });

describe('doing a course', () => {
  it('goes in order and keeps the place', async () => {
    const m = await saveModule(course()), id = await give(m.id);
    await expect(finishLesson(id, 'b', 1)).rejects.toThrow(/before this one/);
    expect(await finishLesson(id, 'a')).toEqual({ right: true, why: undefined });
    expect(await finishLesson(id, 'b', 0)).toEqual({ right: false, why: 'Because.' });
    expect(await finishLesson(id, 'b')).toMatchObject({ right: false });
    expect((await row()).done).toEqual(['a']);
    expect(nextLesson(m, await row())?.id).toBe('b');
    await finishLesson(id, 'b', 1);
    expect(lessonsDone(m, await row())).toBe(2);
    expect(canOpen(m, await row(), 'a')).toBe(true);
    expect(canOpen(m, await row(), 'c')).toBe(true);
    expect(canOpen(m, { done: [] }, 'c')).toBe(false);
  });
  it('won’t finish early, and says which answers were wrong', async () => {
    const m = await saveModule(course()), id = await give(m.id);
    await expect(complete(id, [1, 1])).rejects.toThrow(/every lesson/);
    await doAll(id);
    expect(await complete(id, [1, 0])).toMatchObject({ passed: false, score: 50, wrong: [1] });
    expect((await row()).status).toBe('assigned');
    expect(await complete(id, [1, 1])).toMatchObject({ passed: true, score: 100, wrong: [] });
    expect(await row()).toMatchObject({ status: 'completed', cycle: 1, doneTitle: 'Ladders' });
  });
  it('pressing twice counts once', async () => {
    const m = await saveModule(course()), id = await give(m.id);
    await Promise.all([finishLesson(id, 'a'), finishLesson(id, 'a')]);
    expect((await row()).done).toEqual(['a']);
    await finishLesson(id, 'b', 1); await finishLesson(id, 'c');
    const r = await Promise.allSettled([complete(id, [1, 1]), complete(id, [1, 1])]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await row()).cycle).toBe(1);
  });
  it('a lesson added part way still has to be done, and one taken out doesn’t', async () => {
    const m = await saveModule(course()), id = await give(m.id);
    await doAll(id);
    const more = await saveModule({ ...m, lessons: [...m.lessons!, L('d')] });
    await expect(complete(id, [1, 1])).rejects.toThrow(/every lesson/);
    await saveModule({ ...more, lessons: m.lessons!.slice(0, 2) });
    expect((await complete(id, [1, 1])).passed).toBe(true);
    await expect(finishLesson(id, 'd')).rejects.toThrow(/taken out/);
  });
  it('doing it again starts over, and the old time isn’t lost', async () => {
    const m = await saveModule(course({ renewMonths: 12 })), id = await give(m.id);
    await doAll(id); await complete(id, [1, 1]);
    const first = await row();
    await saveModule({ ...m, title: 'Ladders and steps' });
    await reopen(id);
    const again = await row();
    expect(again).toMatchObject({ status: 'assigned', dueOn: first.expiresOn });
    expect(again.done).toBeUndefined();
    expect(again.before).toEqual([{ on: first.completedOn, title: 'Ladders', score: 100, expiresOn: first.expiresOn }]);
    await reopen(id);
    expect((await row()).before).toHaveLength(1);
  });
  it('training with no lessons still works as it did', async () => {
    const m = await saveModule(course({ lessons: undefined, body: 'Read this', quiz: undefined })), id = await give(m.id);
    expect((await complete(id)).passed).toBe(true);
  });
});

describe('writing one', () => {
  it('checks every lesson', () => {
    expect(lessonProblems([L('a'), L('a')])).toEqual([expect.stringMatching(/mixed up/)]);
    expect(lessonProblems([{ id: 'x', title: '', body: '' }])).toHaveLength(2);
    expect(lessonProblems([{ ...L('a'), link: 'javascript:alert(1)' }])[0]).toMatch(/https/);
    expect(lessonProblems([L('a', { ...ask, answer: 5 })])[0]).toMatch(/correct answer/);
    expect(lessonProblems([{ ...L('a'), body: 'x'.repeat(10_001) }])[0]).toMatch(/too long/);
    expect(lessonProblems(Array.from({ length: 31 }, (_, i) => L(String(i))))[0]).toMatch(/30 lessons/);
    expect(validateModule(course({ lessons: [{ id: 'x', title: '', body: 'Words' }] }))).toEqual([expect.stringMatching(/needs a title/)]);
    expect(validateModule(course({ lessons: [] })).length).toBeGreaterThan(0);
  });
  it('finds gaps once each, and fills them everywhere', () => {
    const m = course({ title: 'Hi [name]', lessons: [{ ...L('a', { ...ask, why: 'Ask [boss].' }), body: '[boss] and [name]' }], quiz: [{ ...ask, options: ['[boss]', 'x'] }] });
    expect(gaps(m)).toEqual(['name', 'boss']);
    const f = fillGaps(m, { boss: ' Jo [x] ', name: ' ' });
    expect(gaps(f)).toEqual(['name']);
    expect(fillGaps(m, { name: 'Al' }).title).toBe('Hi Al');
    expect(f.lessons![0]).toMatchObject({ body: 'Jo x and [name]', check: { why: 'Ask Jo x.' } });
    expect(f.quiz![0].options[0]).toBe('Jo x');
  });
  it('won’t publish a ready-made one with gaps, but a business’s own brackets are fine', async () => {
    const d = await startFrom(STARTER_COURSES[0], 'Sam');
    expect(d.status).toBe('draft');
    await expect(saveModule({ ...d, status: 'published' })).rejects.toThrow(/square brackets/);
    const full = fillGaps(d, Object.fromEntries(gaps(d).map((g) => [g, 'Done'])));
    expect((await saveModule({ ...full, status: 'published' })).status).toBe('published');
    expect(validateModule(course({ lessons: [{ ...L('a'), body: 'Press [Enter] now' }] }))).toEqual([]);
  });
  it('pictures: only pictures, always described, and cleared up when unused', async () => {
    const jpg = 'data:image/jpeg;base64,AAAA';
    await expect(savePic('m', 'data:image/svg+xml;base64,AAAA', 'x')).rejects.toThrow(/couldn’t be used/);
    await expect(savePic('m', jpg, ' ')).rejects.toThrow(/what’s in/);
    const keep = await savePic('m', jpg, 'A ladder'), drop = await savePic('m', jpg, 'A step'), other = await savePic('n', jpg, 'Else');
    await saveModule({ ...course({ lessons: [{ ...L('a'), picId: keep }] }), id: 'm' } as any);
    await tidyPics('m');
    expect((await db.trainingPics.toArray()).map((p) => p.id).sort()).toEqual([keep, other].sort());
    expect(await db.trainingPics.get(drop)).toBeUndefined();
    expect(SYNCED_TABLES.some((t) => t.table === 'trainingPics')).toBe(true);
  });
});

describe('the ready-made courses', () => {
  it.each(STARTER_COURSES.map((c) => [c.id, c] as const))('%s is complete', async (_, c) => {
    const m = await startFrom(c, 'Sam');
    expect(validateModule(m)).toEqual([]);
    expect(m.origin).toEqual({ id: c.id, checked: c.checked, sources: c.sources });
    for (const l of c.lessons) { const h = renderBody(l.body); expect(h).not.toMatch(/\*\*|^#|\n#/); expect(l.body).not.toMatch(/^[ \t]+\S/m); }
    for (const x of [...c.quiz, ...c.lessons.flatMap((l) => (l.check ? [l.check] : []))]) { expect(x.why).toBeTruthy(); expect(new Set(x.options).size).toBe(x.options.length); }
    // Always the same place would give the answers away.
    expect(new Set(c.quiz.map((x) => x.answer)).size).toBeGreaterThan(1);
    for (const s of c.sources) expect(s.url).toMatch(/^https:\/\//);
  });
  it('the ones about the law say where it comes from', () => {
    for (const id of ['gdpr', 'scams', 'safety', 'respect']) expect(STARTER_COURSES.find((c) => c.id === id)!.sources.length).toBeGreaterThan(1);
    expect(STARTER_COURSES.find((c) => c.id === 'gdpr')!.caution).toMatch(/legally qualified/);
    expect(STARTER_COURSES.find((c) => c.id === 'safety')!.caution).toMatch(/no health and safety professional has checked it/);
  });
  it('nobody passes the safety one without the answers that save lives', () => {
    const c = STARTER_COURSES.find((x) => x.id === 'safety')!, all = [...c.quiz, ...c.lessons.map((l) => l.check!)], right = (q: RegExp) => { const x = all.find((y) => q.test(y.q))!; return x.options[x.answer]; };
    expect(right(/damaged cable/)).toBe('Switch off the power'); expect(right(/grey board/)).toMatch(/^Stop/); expect(right(/burn your hand/)).toMatch(/20 minutes/); expect(right(/bleach/)).toMatch(/harmful gas/); expect(right(/alarm goes off/)).toBe('Leave it'); expect(right(/serious danger/)).toMatch(/^Refuse/);
  });
  it('the respect one names two people to tell, and never promises secrecy', () => {
    const c = STARTER_COURSES.find((x) => x.id === 'respect')!, all = c.lessons.map((l) => l.body).join('\n');
    expect(c.caution).toMatch(/nobody legally qualified has checked it/); expect(c.caution).toMatch(/all reasonable steps/);
    expect(all).toContain('[who to tell about bullying or harassment]'); expect(all).toContain('[someone else to tell]'); expect(all).toContain('30 October 2026');
    expect(all).toMatch(/can't always promise to keep it secret/); expect(all).toMatch(/usually 6 months, less a day, and 3 months for anything before October 2026/); expect(all).toContain('ring 999');
    // Help after a sexual assault, for each place the course says it covers.
    for (const n of ['0808 500 2222', '08088 01 03 02', '0800 148 88 88']) expect(all).toContain(n);
  });
  it('asks for the facts to be looked at again after a year', () => {
    expect(dueACheck({ checked: '2026-12-27' }, '2027-12-27')).toBe(false);
    expect(dueACheck({ checked: '2026-12-27' }, '2027-12-29')).toBe(true);
    expect(dueACheck(undefined, '2030-01-01')).toBe(false);
    expect(minutesToRead([{ body: 'word '.repeat(1500) }])).toBe(15);
  });
});

it('the certificate says what happened and nothing more', () => {
  const h = certificateHtml({ name: '<b>Ali', course: 'Ladders', business: 'Oak & Co', on: '2026-12-27', score: 90, expiresOn: '2027-12-27' });
  expect(h).not.toContain('<b>'); expect(h).toContain('Oak &amp; Co'); expect(h).toContain('27 December 2026, with 90% in the quiz'); expect(h).toContain('done again by 27 December 2027'); expect(h).toContain('isn’t a qualification');
  expect(certificateHtml({ name: 'A', course: 'B', business: '', on: '2026-12-27' })).not.toMatch(/quiz|again| at </);
});
