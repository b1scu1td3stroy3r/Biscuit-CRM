// packages/storage/src/trainingStore.ts
// Saves training modules and assignments; completion pays XP once per cycle and
// records a training compliance entry so expiries show up in HR reminders.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { addMonths, grade, missingAssignments, TrainingAssignment, TrainingModule, validateModule } from './training';
import { awardXp } from './progressionStore';
import { saveCompliance } from './peopleOpsStore';

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);

export async function saveModule(m: Omit<TrainingModule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<TrainingModule> {
  const errs = validateModule(m);
  if (errs.length) throw new Error(errs.join(' '));
  const prev = m.id ? await db.trainingModules.get(m.id) : undefined;
  const saved: TrainingModule = {
    ...m, id: m.id || newRecordId(), title: m.title.trim(), summary: (m.summary || '').trim(), link: m.link?.trim() || undefined,
    quiz: m.quiz?.length ? m.quiz.map((q) => ({ ...q, q: q.q.trim(), options: q.options.map((o) => o.trim()) })) : undefined,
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

/** Marks a module done for this person. Fails the quiz → nothing saved, so they can try again. */
export async function complete(assignmentId: string, answers: number[] = []) {
  const a = await db.trainingAssignments.get(assignmentId);
  if (!a) throw new Error('That training is no longer assigned.');
  const m = await db.trainingModules.get(a.moduleId);
  if (!m) throw new Error('That module has been removed.');
  const { score, passed } = grade(m, answers);
  if (!passed) return { passed, score, passMark: m.passMark ?? 80 };
  const done = today();
  const expiresOn = m.renewMonths ? addMonths(done, m.renewMonths) : undefined;
  const cycle = (a.cycle || 0) + 1;
  await db.trainingAssignments.put({ ...a, status: 'completed', completedOn: done, score, expiresOn, cycle });
  if (m.xp > 0) await awardXp({ employeeId: a.employeeId, amount: m.xp, source: 'training', reason: `Training: ${m.title}`, key: `training:${a.id}:${cycle}` });
  await saveCompliance({ employeeId: a.employeeId, employeeName: a.employeeName, kind: 'training', title: m.title, completedOn: done, expiresOn, note: m.quiz?.length ? `Quiz score ${score}%` : undefined });
  return { passed, score, passMark: m.passMark ?? 80 };
}

/** Renewal: put an expired or expiring module back on someone's list. */
export async function reopen(assignmentId: string, dueOn?: string) {
  const a = await db.trainingAssignments.get(assignmentId);
  if (!a) return;
  await db.trainingAssignments.put({ ...a, status: 'assigned', dueOn: dueOn ?? a.expiresOn });
}

export async function unassign(assignmentId: string) {
  await db.trainingAssignments.delete(assignmentId);
}
