// packages/storage/src/courses.ts
//
// Courses: training made of several lessons, done in order (training.ts has
// the rest). Rules only; saving is in trainingStore.ts.

import { here, locale } from './country';
import type { LessonDraft } from './starterCourses';
import type { QuizQuestion, TrainingAssignment, TrainingModule } from './training';

export interface Lesson {
  id: string;
  title: string;
  body: string;
  /** A video or page elsewhere. It opens in a new tab. */
  link?: string;
  /** One picture (trainingPics). */
  picId?: string;
  /** A question to get right before moving on. */
  check?: QuizQuestion;
}
export interface TrainingPic { id: string; moduleId: string; data: string; /** What's in it, for people who can't see it. */ alt: string }
/** Where a ready-made course came from, and when its facts were last looked up. */
export interface Origin { id: string; checked: string; sources: { name: string; url: string }[] }

export const MAX_LESSONS = 30, MAX_LESSON = 10_000;

export function questionProblem(q: QuizQuestion, name: string): string[] {
  const out: string[] = [];
  if (!q.q.trim()) out.push(`${name} is empty.`);
  if (q.options.filter((o) => o.trim()).length < 2) out.push(`${name} needs at least two answers.`);
  if (!(q.answer >= 0 && q.answer < q.options.length) || !q.options[q.answer]?.trim()) out.push(`${name} needs a correct answer.`);
  return out;
}

export function lessonProblems(lessons: Lesson[]): string[] {
  const out: string[] = [];
  if (lessons.length > MAX_LESSONS) out.push(`A course can have ${MAX_LESSONS} lessons. Split it into two.`);
  if (new Set(lessons.map((l) => l.id)).size !== lessons.length) out.push('Two lessons are mixed up. Take one out and add it again.');
  lessons.forEach((l, i) => {
    const name = l.title.trim() ? `“${l.title.trim()}”` : `Lesson ${i + 1}`;
    if (!l.title.trim()) out.push(`${name} needs a title.`);
    if (!l.body.trim() && !l.link?.trim() && !l.picId) out.push(`${name} has nothing in it yet.`);
    if (l.body.length > MAX_LESSON) out.push(`${name} is too long. Split it into two lessons.`);
    if (l.link?.trim() && !/^https:\/\//i.test(l.link.trim())) out.push(`The link in ${name} must start with https://.`);
    if (l.check) out.push(...questionProblem(l.check, `The question in ${name}`));
  });
  return out;
}

// ------------------------------------------------- the parts to fill in

type Worded = Pick<TrainingModule, 'title' | 'summary' | 'body' | 'lessons' | 'quiz'>;
export const GAP = /\[([^\]\n]{2,120})\]/g;
const words = (q?: QuizQuestion) => (q ? [q.q, ...q.options, q.why ?? ''] : []);
/** What a ready-made course leaves for the business to say, in square brackets, in the order they come up. */
export function gaps(m: Worded): string[] {
  const text = [m.title, m.summary, m.body, ...(m.lessons ?? []).flatMap((l) => [l.title, l.body, ...words(l.check)]), ...(m.quiz ?? []).flatMap(words)].join('\n');
  return [...new Set([...text.matchAll(GAP)].map((x) => x[1]))];
}
/** Fills gaps in everywhere they appear. One left empty stays a gap. */
export function fillGaps<T extends Worded>(m: T, answers: Record<string, string>): T {
  const put = (s: string) => s.replace(GAP, (whole, name: string) => answers[name]?.trim().replace(/[[\]]/g, '') || whole);
  const ask = (q: QuizQuestion): QuizQuestion => ({ ...q, q: put(q.q), options: q.options.map(put), ...(q.why ? { why: put(q.why) } : {}) });
  return { ...m, title: put(m.title), summary: put(m.summary), body: put(m.body), lessons: m.lessons?.map((l) => ({ ...l, title: put(l.title), body: put(l.body), ...(l.check ? { check: ask(l.check) } : {}) })), quiz: m.quiz?.map(ask) };
}

// --------------------------------------------------------- doing a course

type Doing = Pick<TrainingAssignment, 'done'>;
export const lessonsDone = (m: Pick<TrainingModule, 'lessons'>, a: Doing) => (m.lessons ?? []).filter((l) => a.done?.includes(l.id)).length;
/** The first one not done yet. A lesson added part way through still has to be done. */
export const nextLesson = (m: Pick<TrainingModule, 'lessons'>, a: Doing): Lesson | undefined => (m.lessons ?? []).find((l) => !a.done?.includes(l.id));
/** One already done can be read again. Nothing later than the next one can be opened. */
export function canOpen(m: Pick<TrainingModule, 'lessons'>, a: Doing, lessonId: string): boolean {
  return !!a.done?.includes(lessonId) || nextLesson(m, a)?.id === lessonId;
}

/** Sources go out of date. After a year, someone should look again. */
export const dueACheck = (o: Pick<Origin, 'checked'> | undefined, today: string) => !!o && Date.parse(today) - Date.parse(o.checked) > 365 * 86_400_000;

export const minutesToRead = (lessons: Pick<LessonDraft, 'body'>[]) => Math.max(5, Math.round(lessons.reduce((t, l) => t + l.body.split(/\s+/).length, 0) / 150 / 5) * 5 + 5);

// ------------------------------------------------------------ certificate

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const long = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export interface Finished { name: string; course: string; business: string; on: string; score?: number; expiresOn?: string }
/** It says what happened and nothing more, so nobody takes it for a qualification. */
export function certificateHtml(c: Finished): string {
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(c.course)}, ${esc(c.name)}</title><style>@page{size:${here().paper} landscape;margin:15mm}body{font-family:Georgia,serif;color:#111;margin:0}main{border:3px double #92400e;min-height:165mm;box-sizing:border-box;padding:18mm;display:flex;flex-direction:column;justify-content:center;text-align:center}h1{font-size:34px;margin:0 0 10mm;font-weight:400}.n{font-size:30px;margin:4mm 0}.c{font-size:24px;margin:4mm 0;font-weight:700}p{font-size:16px;margin:2mm 0}small{display:block;margin-top:12mm;font:12px system-ui;color:#444}</style></head><body><main>
<h1>Certificate of completion</h1><p>This is to record that</p><p class="n">${esc(c.name)}</p><p>finished the course</p><p class="c">${esc(c.course)}</p><p>${c.business.trim() ? `at ${esc(c.business)} ` : ''}on ${long(c.on)}${c.score !== undefined ? `, with ${c.score}% in the quiz` : ''}.</p>${c.expiresOn ? `<p>To be done again by ${long(c.expiresOn)}.</p>` : ''}
<small>A record of training given at work. It isn’t a qualification or a licence.</small></main></body></html>`;
}
