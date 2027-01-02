// packages/storage/src/memberCourse.ts
//
// A course as customers see it: what can be published, and its pages. Used by
// the members' area (members.ts) and, later, by Biscuit's preview, so it's kept
// free of the database. The design is in docs/customer-courses.md.

import { MAX_LESSON, MAX_LESSONS, questionProblem } from './courses';
import { cleanSale, type CourseSale } from './courseSale';
import { safeLink } from './funnels';
import { renderBody } from './helpArticles';
import { cleanPlace, sayer, type Place } from './portalHtml';
import { PORTAL_ID, toB64Url } from './portalKeys';
import { esc, line, long } from './webForms';

export interface CustomerLesson { id: string; title: string; body: string; /** A video or page elsewhere. */ link?: string;
  /** A JPEG, by the fingerprint of what's in it. `alt` is for people who can't see it. */
  pic?: { id: string; alt: string };
  /** To download. */
  files?: LessonFile[];
  /** To get right before moving on. The answer never goes in a page until they have. */
  check?: LessonQuestion }
export interface LessonFile { id: string; name: string; size: number }
export interface LessonQuestion { q: string; options: string[]; answer: number; why: string }
export const MAX_COURSE_FILE = 5 * 1024 * 1024, MAX_LESSON_FILES = 5, MAX_FILES = 60;
/** A file's name is what's in it, so one that's been swapped can't pass for the one that was published. */
export const fileId = async (bytes: Uint8Array<ArrayBuffer>) => toB64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).subarray(0, 16));
export const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
/** Every file a course needs. */
export const filesIn = (c: { lessons: CustomerLesson[] }): string[] => [...new Set(c.lessons.flatMap((l) => [...(l.pic ? [l.pic.id] : []), ...(l.files ?? []).map((f) => f.id)]))];
export interface CustomerCourse {
  business: string;
  title: string;
  about: string;
  /** Each lesson has to be done before the next one opens. */
  inOrder: boolean;
  /** Where the business is, for dates. Nothing said is the UK. */
  place: Place;
  lessons: CustomerLesson[];
  /** Anybody can buy it. Without this, only people the business adds can open it. */
  sale?: CourseSale;
  /** Whether they can make a certificate once every lesson's done. */
  certificate?: true;
}

/** The parts of a lesson that not every one has. Only what's named here is kept. */
function extras(x: any): Pick<CustomerLesson, 'pic' | 'files' | 'check'> {
  const files = (Array.isArray(x?.files) ? x.files : []).slice(0, MAX_LESSON_FILES).filter((f: any) => PORTAL_ID.test(String(f?.id)) && Number.isSafeInteger(f?.size) && f.size > 0 && f.size <= MAX_COURSE_FILE).map((f: any): LessonFile => ({ id: f.id, name: line(f.name, 120) || 'file', size: f.size })), q = x?.check;
  return { ...(PORTAL_ID.test(String(x?.pic?.id)) ? { pic: { id: x.pic.id, alt: line(x.pic.alt, 1000) } } : {}), ...(files.length ? { files } : {}), ...(q && typeof q === 'object' ? { check: { q: line(q.q, 500), options: (Array.isArray(q.options) ? q.options : []).slice(0, 6).map((o: unknown) => line(o, 300)), answer: Number.isInteger(q.answer) ? q.answer : -1, why: line(q.why, 500) } } : {}) };
}
/** A course fit to publish, or why it isn't. It keeps the fields named here and nothing else, so a note or an answer can't go out by accident. */
export function cleanCourse(raw: unknown): { course: CustomerCourse; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, problems: string[] = [];
  const all = Array.isArray(r.lessons) ? r.lessons : [];
  const lessons = all.slice(0, MAX_LESSONS).map((x: any, i): CustomerLesson => {
    const link = safeLink(x?.link), l = { id: String(x?.id ?? ''), title: line(x?.title, 140), body: long(x?.body, MAX_LESSON), ...(link ? { link } : {}), ...extras(x) };
    const name = l.title ? `“${l.title}”` : `Lesson ${i + 1}`;
    if (!PORTAL_ID.test(l.id)) problems.push(`${name} has no proper ID.`);
    if (!l.title) problems.push(`${name} needs a title.`);
    if (l.pic && !l.pic.alt) problems.push(`Say what’s in the picture in ${name}, for people who can’t see it.`);
    if (l.check) problems.push(...questionProblem(l.check, `The question in ${name}`));
    if (Array.isArray(x?.files) && x.files.length > MAX_LESSON_FILES) problems.push(`${name} can have ${MAX_LESSON_FILES} files.`);
    if (!l.body && !link && !l.pic && !l.files) problems.push(`${name} has nothing in it yet.`);
    if (typeof x?.body === 'string' && x.body.trim().length > MAX_LESSON) problems.push(`${name} is too long. Split it into two lessons.`);
    if (x?.link && !link) problems.push(`The link in ${name} must start with https://.`);
    return l;
  });
  const sold = r.sale ? cleanSale(r.sale, undefined, cleanPlace(r.place)) : null;
  problems.push(...(sold?.problems ?? []));
  const course: CustomerCourse = { business: line(r.business, 120), title: line(r.title, 140), about: long(r.about, 1500), inOrder: r.inOrder === true, place: cleanPlace(r.place), lessons, ...(sold ? { sale: sold.sale } : {}), ...(r.certificate === true ? { certificate: true as const } : {}) };
  if (filesIn(course).length > MAX_FILES) problems.push(`A course can have ${MAX_FILES} pictures and files. Split it into two.`);
  if (!course.business) problems.push('Add your business name in Finance → Invoices → Settings, so people know whose course it is.');
  if (!course.title) problems.push('Give the course a title.');
  if (!lessons.length) problems.push('Add a lesson.');
  if (all.length > MAX_LESSONS) problems.push(`A course can have ${MAX_LESSONS} lessons. Split it into two.`);
  if (new Set(lessons.map((l) => l.id)).size !== lessons.length) problems.push('Two lessons are mixed up. Take one out and add it again.');
  return { course, problems };
}

/** Says exactly what was published, so Biscuit can tell if it's been changed since. */
export async function coursePrint(c: CustomerCourse): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([c.business, c.title, c.about, c.inOrder, c.place, c.lessons.map((l) => [l.id, l.title, l.body, l.link ?? '', ...(l.pic || l.files || l.check ? [[l.pic ?? null, l.files ?? [], l.check ?? null]] : [])]), ...(c.sale ? [c.sale] : []), ...(c.certificate ? ['certificate'] : [])])));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

type Listed = { id: string; title: string };
/** Whether a lesson can be opened yet. One that's done can always be read again. */
export function lessonOpens(c: { inOrder: boolean; lessons: Listed[] }, done: string[], id: string): boolean {
  return c.lessons.some((l) => l.id === id) && (!c.inOrder || done.includes(id) || c.lessons.find((l) => !done.includes(l.id))?.id === id);
}
const doneOf = (c: { lessons: Listed[] }, done: string[]) => c.lessons.filter((l) => done.includes(l.id)).length;
const words = (s: string) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');

export function memberHome(courses: { id: string; title: string; business: string; lessons: Listed[]; done: string[]; until: number | null; place: Place }[], signOut: string, orders = ''): string {
  const day = (ms: number, place: Place) => { const s = sayer(place); return s.date(s.day(ms)); };
  const list = courses.map((c) => `<section><h2><a href="/c/${c.id}">${esc(c.title)}</a></h2><p>From ${esc(c.business)}. ${doneOf(c, c.done)} of ${c.lessons.length} ${c.lessons.length === 1 ? 'lesson' : 'lessons'} done.${c.until === null ? '' : ` You can open it until ${day(c.until - 1, c.place)}.`}</p></section>`).join('');
  return `${list || (orders ? '' : '<p>There’s nothing for you to open at the moment. If you were expecting something, please contact the business.</p>')}${orders}<p>The business can see which lessons you’ve finished, but not when you read them or for how long.</p>${signOut}`;
}
export function courseHtml(id: string, c: { about: string; inOrder: boolean; lessons: Listed[]; certificate?: true }, done: string[]): string {
  const n = doneOf(c, done), items = c.lessons.map((l) => `<li>${lessonOpens(c, done, l.id) ? `<a href="/c/${id}/${l.id}">${esc(l.title)}</a>` : esc(l.title)}${done.includes(l.id) ? ' (done)' : ''}</li>`).join('');
  return `<p><a href="/">All your courses</a></p>${c.about ? words(c.about) : ''}<p>${n === c.lessons.length ? 'You’ve finished every lesson.' : `${n} of ${c.lessons.length} ${c.lessons.length === 1 ? 'lesson' : 'lessons'} done.${c.inOrder ? ' Each one opens when you’ve finished the one before.' : ''}`}</p><ol>${items}</ol>${c.certificate ? n === c.lessons.length ? `<p><a href="/certificate/${id}">Make your certificate</a></p>` : '<p>There’s a certificate when you’ve finished every lesson.</p>' : ''}`;
}
const sizeOf = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);
export interface LessonPage {
  /** Goes in its forms: one for finishing, one for asking. */
  token: string; ask: string;
  /** What they chose, if it was wrong. */
  wrong?: number;
  /** Where its pictures are. Biscuit's preview has them already. */
  src?: (file: string) => string;
}
/** `l.check.answer` stays out of the page until they've got it right. */
export function lessonHtml(id: string, c: { title: string; business: string; lessons: Listed[] }, l: CustomerLesson, done: string[], p: LessonPage): string {
  const at = c.lessons.findIndex((x) => x.id === l.id), next = c.lessons[at + 1], ok = done.includes(l.id), file = p.src ?? ((f: string) => `/c/${id}/${l.id}/f/${f}`), q = l.check;
  const link = l.link ? `<p><a href="${esc(l.link)}" target="_blank" rel="noopener noreferrer">Open ${esc(new URL(l.link).hostname.replace(/^www\./, ''))}</a> (in a new tab)</p>` : '';
  const pic = l.pic ? `<p><img class="pic" src="${esc(file(l.pic.id))}" alt="${esc(l.pic.alt)}"></p>` : '', files = l.files ? `<h2>Files</h2><ul>${l.files.map((f) => `<li><a href="${esc(file(f.id))}" download>${esc(f.name)}</a> (${sizeOf(f.size)})</li>`).join('')}</ul>` : '';
  const asked = !q ? '' : ok ? `<h2>${esc(q.q)}</h2><p>You got this right: <b>${esc(q.options[q.answer] ?? '')}</b>.${q.why ? ` ${esc(q.why)}` : ''}</p>`
    : `<fieldset><legend>${esc(q.q)}</legend>${q.options.map((o, i) => (o ? `<label class="tick"><input type="radio" name="answer" value="${i}" required${p.wrong === i ? ' checked' : ''}><span>${esc(o)}</span></label>` : '')).join('')}</fieldset>`;
  const finish = ok ? `${asked}<p>You’ve finished this one.${next ? ` <a href="/c/${id}/${next.id}">Next: ${esc(next.title)}</a>` : ` <a href="/c/${id}">Back to the course</a>`}</p>`
    : `${p.wrong === undefined ? '' : '<p class="late" role="alert">Not quite. Have another look, then try again.</p>'}<form method="post"><input type="hidden" name="token" value="${p.token}">${asked}<button>${q ? 'Check my answer' : 'I’ve finished this lesson'}</button></form>`;
  return `<p><a href="/c/${id}">${esc(c.title)}</a>, lesson ${at + 1} of ${c.lessons.length}</p>${pic}<div class="words">${renderBody(l.body)}</div>${link}${files}${finish}<details><summary>Ask ${esc(c.business)} about this lesson</summary><div><form method="post" action="/ask/${id}/${l.id}"><input type="hidden" name="token" value="${p.ask}"><label>Your question<textarea name="text" rows="4" maxlength="${MAX_QUESTION}" required></textarea></label><p>Only ${esc(c.business)} will see it. They’ll answer by email.</p><button>Send</button></form></div></details>`;
}
export const MAX_QUESTION = 2000;

/** It says what happened and nothing more, so nobody takes it for a qualification. The name is whatever was typed: the members' area doesn't know anyone's. */
export const certificateBody = (c: { name: string; title: string; business: string; on: string }) => `<div class="cert"><p>Certificate of completion</p><p>This is to record that</p><p class="who">${esc(c.name)}</p><p>finished every lesson of</p><p class="c">${esc(c.title)}</p><p>from ${esc(c.business)}. Printed on ${esc(c.on)}.</p><small>It isn’t a qualification or a licence. ${esc(c.business)} can say whether it’s genuine.</small></div>`;
export const certificateForm = (id: string, problem = '') => `<p><a href="/c/${id}">Back to the course</a></p>${problem ? `<p class="late" role="alert">${esc(problem)}</p>` : ''}<form method="post"><label>Your name, as you’d like it to read<input type="text" name="name" required maxlength="100" autocomplete="name"></label><button>Make my certificate</button></form><p>Your name isn’t kept. When it’s made, print it or save it as a PDF from your browser.</p>`;
