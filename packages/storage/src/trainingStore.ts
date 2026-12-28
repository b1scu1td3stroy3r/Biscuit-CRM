// packages/storage/src/trainingStore.ts
// Saves training modules and assignments; completion pays XP once per cycle and
// records a training compliance entry so expiries show up in HR reminders.

import { dayHere } from './country';
import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { canOpen, Lesson, minutesToRead, nextLesson } from './courses';
import type { StarterCourse } from './starterCourses';
import { addMonths, grade, missingAssignments, QuizQuestion, TrainingAssignment, TrainingModule, validateModule } from './training';
import { awardXp } from './progressionStore';
import { saveCompliance } from './peopleOpsStore';

const now = () => new Date().toISOString();
const today = () => dayHere();

const tidy = (q: QuizQuestion): QuizQuestion => ({ ...q, q: q.q.trim(), options: q.options.map((o) => o.trim()), why: q.why?.trim() || undefined });

export async function saveModule(m: Omit<TrainingModule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<TrainingModule> {
  const errs = validateModule(m);
  if (errs.length) throw new Error(errs.join(' '));
  const prev = m.id ? await db.trainingModules.get(m.id) : undefined;
  const saved: TrainingModule = {
    ...m, id: m.id || newRecordId(), title: m.title.trim(), summary: (m.summary || '').trim(), link: m.link?.trim() || undefined,
    quiz: m.quiz?.length ? m.quiz.map(tidy) : undefined,
    lessons: m.lessons?.length ? m.lessons.map((l) => ({ ...l, title: l.title.trim(), body: l.body.trim(), link: l.link?.trim() || undefined, check: l.check && tidy(l.check) })) : undefined,
    createdAt: prev?.createdAt || now(), updatedAt: now(),
  };
  await db.trainingModules.put(saved);
  if (saved.status === 'published') await autoAssign(saved, 'Automatic');
  return saved;
}

/** Assigns a published module to everyone in its audience who doesn't have it yet. */
export async function autoAssign(m: TrainingModule, by: string) {
  const [people, existing] = await Promise.all([db.employees.toArray(), db.trainingAssignments.where('moduleId').equals(m.id).toArray()]);
  const add = missingAssignments(m, people, existing);
  await assign(m, add, by);
  return add.length;
}

export async function assign(m: TrainingModule, people: EmployeeProfile[], by: string, dueOn?: string) {
  if (m.status !== 'published') throw new Error('Publish the module before assigning it.');
  const existing = await db.trainingAssignments.where('moduleId').equals(m.id).toArray();
  const have = new Set(existing.map((a) => a.employeeId));
  const rows: TrainingAssignment[] = people.filter((p) => p.id != null && !have.has(p.id)).map((p) => ({
    id: newRecordId(), moduleId: m.id, employeeId: p.id!, employeeName: p.name, assignedBy: by, assignedAt: now(), dueOn, status: 'assigned', cycle: 0,
  }));
  if (rows.length) await db.trainingAssignments.bulkPut(rows);
  return rows.length;
}

/** Finishes a lesson. Its question has to be right first, and lessons go in order. */
export async function finishLesson(assignmentId: string, lessonId: string, answer?: number): Promise<{ right: boolean; why?: string }> {
  return db.transaction('rw', db.trainingAssignments, db.trainingModules, async () => {
    const a = await db.trainingAssignments.get(assignmentId), m = a && (await db.trainingModules.get(a.moduleId)), l = m?.lessons?.find((x) => x.id === lessonId);
    if (!a || !m) throw new Error('That training is no longer assigned.');
    if (!l) throw new Error('That lesson has been taken out. Go back and open the course again.');
    if (a.status === 'completed' || a.done?.includes(l.id)) return { right: true };
    if (!canOpen(m, a, l.id)) throw new Error('Finish the lessons before this one first.');
    if (l.check && answer !== l.check.answer) return { right: false, why: l.check.why };
    await db.trainingAssignments.put({ ...a, done: [...(a.done ?? []), l.id] });
    return { right: true, why: l.check?.why };
  });
}

/** Marks a module done for this person. Fails the quiz → nothing saved, so they can try again. */
export async function complete(assignmentId: string, answers: number[] = []) {
  // Saved in one go, so pressing twice can't finish it twice.
  const r = await db.transaction('rw', db.trainingAssignments, db.trainingModules, async () => {
    const a = await db.trainingAssignments.get(assignmentId);
    if (!a) throw new Error('That training is no longer assigned.');
    const m = await db.trainingModules.get(a.moduleId);
    if (!m) throw new Error('That module has been removed.');
    if (a.status === 'completed') throw new Error('You’ve already finished this.');
    if (nextLesson(m, a)) throw new Error('Finish every lesson first.');
    const { score, passed } = grade(m, answers), wrong = (m.quiz ?? []).flatMap((q, i) => (answers[i] === q.answer ? [] : [i]));
    const done = today(), expiresOn = m.renewMonths ? addMonths(done, m.renewMonths) : undefined, cycle = (a.cycle || 0) + 1;
    if (passed) await db.trainingAssignments.put({ ...a, status: 'completed', completedOn: done, score: m.quiz?.length ? score : undefined, expiresOn, cycle, doneTitle: m.title });
    return { a, m, score, passed, wrong, done, expiresOn, cycle };
  });
  const { a, m, score, passed, wrong, done, expiresOn, cycle } = r, out = { passed, score, passMark: m.passMark ?? 80, wrong };
  if (!passed) return out;
  if (m.xp > 0) await awardXp({ employeeId: a.employeeId, amount: m.xp, source: 'training', reason: `Training: ${m.title}`, key: `training:${a.id}:${cycle}` });
  await saveCompliance({ employeeId: a.employeeId, employeeName: a.employeeName, kind: 'training', title: m.title, completedOn: done, expiresOn, note: m.quiz?.length ? `Quiz score ${score}%` : undefined });
  return out;
}

/** Renewal: put an expired or expiring module back on someone's list, from the start. */
export async function reopen(assignmentId: string, dueOn?: string) {
  await db.transaction('rw', db.trainingAssignments, db.trainingModules, async () => {
    const a = await db.trainingAssignments.get(assignmentId);
    if (!a || a.status !== 'completed') return;
    const title = a.doneTitle ?? (await db.trainingModules.get(a.moduleId))?.title ?? '';
    await db.trainingAssignments.put({ ...a, status: 'assigned', dueOn: dueOn ?? a.expiresOn, done: undefined, before: [...(a.before ?? []), ...(a.completedOn ? [{ on: a.completedOn, title, score: a.score, expiresOn: a.expiresOn }] : [])] });
  });
}

/** A ready-made course as a draft of the business's own. */
export async function startFrom(c: StarterCourse, by: string): Promise<TrainingModule> {
  const lessons: Lesson[] = c.lessons.map((l) => ({ ...l, id: newRecordId() }));
  return saveModule({ title: c.title, summary: c.summary, body: '', lessons, quiz: c.quiz, passMark: 80, renewMonths: c.renewMonths, minutes: minutesToRead(c.lessons), xp: 50, audience: c.everyone ? { everyone: true } : {}, status: 'draft', createdBy: by, origin: { id: c.id, checked: c.checked, sources: c.sources } });
}

/** A lesson's picture. It's kept by itself, so opening the list of courses doesn't load them all. */
export async function savePic(moduleId: string, data: string, alt: string): Promise<string> {
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 2_000_000) throw new Error('That picture couldn’t be used. Try another.');
  if (!alt.trim()) throw new Error('Say what’s in the picture, for people who can’t see it.');
  const id = newRecordId();
  await db.trainingPics.add({ id, moduleId, data, alt: alt.trim().slice(0, 1000) });
  return id;
}
/** Takes away pictures no lesson uses any more. */
export async function tidyPics(moduleId: string): Promise<void> {
  await db.transaction('rw', db.trainingPics, db.trainingModules, async () => {
    const used = new Set((await db.trainingModules.get(moduleId))?.lessons?.map((l) => l.picId));
    for (const p of await db.trainingPics.where('moduleId').equals(moduleId).toArray()) if (!used.has(p.id)) await db.trainingPics.delete(p.id);
  });
}

export async function unassign(assignmentId: string) {
  await db.trainingAssignments.delete(assignmentId);
}
