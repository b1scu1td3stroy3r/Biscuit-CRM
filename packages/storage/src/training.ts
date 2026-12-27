// packages/storage/src/training.ts
// The training area: modules the business writes (or links to), who must do
// them, quizzes, completion, renewal. Rules only; trainingStore.ts saves.

import { gaps, Lesson, lessonProblems, Origin, questionProblem } from './courses';
import { normaliseTier, rank, Tier } from './progression';

export interface QuizQuestion { q: string; options: string[]; answer: number; /** Shown once they've answered. */ why?: string }

export interface TrainingModule {
  id: string;
  title: string;
  summary: string;
  /** The material itself: plain text with blank lines between paragraphs. */
  body: string;
  /** Or an outside course (e.g. an e-learning provider). */
  link?: string;
  /** A course: done in order, one at a time (courses.ts). */
  lessons?: Lesson[];
  /** The ready-made course it began as. */
  origin?: Origin;
  minutes?: number;
  xp: number;
  /** Must be redone this many months after completion. Blank = once. */
  renewMonths?: number;
  /** Assigned automatically to people matching these; empty = nobody automatically. */
  audience: { everyone?: boolean; departments?: string[]; tiers?: Tier[] };
  quiz?: QuizQuestion[];
  /** Percentage needed to pass the quiz. */
  passMark?: number;
  status: 'draft' | 'published' | 'archived';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingAssignment {
  id: string;
  moduleId: string;
  employeeId: number;
  employeeName: string;
  assignedBy: string;
  assignedAt: string;
  dueOn?: string;
  status: 'assigned' | 'completed';
  completedOn?: string;
  score?: number;
  expiresOn?: string;
  /** How many times it has been completed (renewals count). */
  cycle: number;
  /** Lessons finished this time round. */
  done?: string[];
  /** What the course was called when they finished it. */
  doneTitle?: string;
  /** Earlier times they finished it. */
  before?: { on: string; title: string; score?: number; expiresOn?: string }[];
}

export type AssignmentState = 'due' | 'overdue' | 'done' | 'expiring' | 'expired';

export const MAX_TRAINING_XP = 200;

export function validateModule(m: Partial<TrainingModule>): string[] {
  const errs: string[] = [];
  if (!m.title?.trim()) errs.push('Give the module a title.');
  if (!m.body?.trim() && !m.link?.trim() && !m.lessons?.length) errs.push('Add the training material or a link to it.');
  if (m.link && !/^https:\/\//i.test(m.link.trim())) errs.push('Links must start with https://.');
  if (m.xp != null && (m.xp < 0 || m.xp > MAX_TRAINING_XP || !Number.isInteger(m.xp))) errs.push(`XP must be a whole number from 0 to ${MAX_TRAINING_XP}.`);
  if (m.renewMonths != null && (m.renewMonths < 1 || m.renewMonths > 120)) errs.push('Renewal must be between 1 and 120 months.');
  (m.quiz || []).forEach((q, i) => errs.push(...questionProblem(q, `Question ${i + 1}`)));
  if (m.lessons?.length) errs.push(...lessonProblems(m.lessons));
  // Only ready-made ones: a business may use square brackets in its own.
  const left = m.status === 'published' && m.origin ? gaps({ title: m.title ?? '', summary: m.summary ?? '', body: m.body ?? '', lessons: m.lessons, quiz: m.quiz }) : [];
  if (left.length) errs.push(`Fill in ${left.length === 1 ? 'the part' : `the ${left.length} parts`} in square brackets before you publish it.`);
  if (m.passMark != null && (m.passMark < 1 || m.passMark > 100)) errs.push('Pass mark must be 1 to 100%.');
  return errs;
}

/** Managers, directors and HR write modules; team leaders and assistant managers assign them to their team. */
export function canWriteModules(p: { tier: string; department: string }) {
  return rank(p.tier) >= 2 || p.department === 'HR' || p.department === 'MD';
}
export function canAssign(p: { tier: string; department: string }) {
  return rank(p.tier) >= 1 || p.department === 'HR' || p.department === 'MD';
}

export function matchesAudience(m: TrainingModule, p: { tier: string; department: string }) {
  const a = m.audience || {};
  if (a.everyone) return true;
  if (a.departments?.length && a.departments.includes(p.department)) return true;
  if (a.tiers?.length && a.tiers.includes(normaliseTier(p.tier))) return true;
  return false;
}

export function grade(m: TrainingModule, answers: number[]): { score: number; passed: boolean } {
  const qs = m.quiz || [];
  if (!qs.length) return { score: 100, passed: true };
  const right = qs.filter((q, i) => answers[i] === q.answer).length;
  const score = Math.round((right / qs.length) * 100);
  return { score, passed: score >= (m.passMark ?? 80) };
}

export function addMonths(isoDate: string, months: number): string {
  const [y, mo, d] = isoDate.slice(0, 10).split('-').map(Number);
  const target = new Date(Date.UTC(y, mo - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export function stateOf(a: TrainingAssignment, today: string, warnDays = 30): AssignmentState {
  if (a.status === 'completed') {
    if (a.expiresOn && a.expiresOn < today) return 'expired';
    if (a.expiresOn) {
      const warn = new Date(Date.parse(today) + warnDays * 86400000).toISOString().slice(0, 10);
      if (a.expiresOn <= warn) return 'expiring';
    }
    return 'done';
  }
  return a.dueOn && a.dueOn < today ? 'overdue' : 'due';
}

/** People who match a module's audience but have no assignment for it yet. */
export function missingAssignments<P extends { id?: number; tier: string; department: string; status?: string }>(m: TrainingModule, people: P[], existing: TrainingAssignment[]): P[] {
  if (m.status !== 'published') return [];
  const have = new Set(existing.filter((a) => a.moduleId === m.id).map((a) => a.employeeId));
  return people.filter((p) => p.id != null && p.status !== 'Dormant' && !have.has(p.id) && matchesAudience(m, p));
}
