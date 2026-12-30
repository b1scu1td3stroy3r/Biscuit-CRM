// packages/storage/src/memberCourse.ts
//
// A course as customers see it: what can be published, and its pages. Used by
// the members' area (members.ts) and, later, by Biscuit's preview, so it's kept
// free of the database. The design is in docs/customer-courses.md.

import { MAX_LESSON, MAX_LESSONS } from './courses';
import { cleanSale, type CourseSale } from './courseSale';
import { safeLink } from './funnels';
import { renderBody } from './helpArticles';
import { cleanPlace, sayer, type Place } from './portalHtml';
import { PORTAL_ID } from './portalKeys';
import { esc, line, long } from './webForms';

export interface CustomerLesson { id: string; title: string; body: string; /** A video or page elsewhere. */ link?: string }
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
}

/** A course fit to publish, or why it isn't. It keeps the fields named here and nothing else, so a note or an answer can't go out by accident. */
export function cleanCourse(raw: unknown): { course: CustomerCourse; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, problems: string[] = [];
  const all = Array.isArray(r.lessons) ? r.lessons : [];
  const lessons = all.slice(0, MAX_LESSONS).map((x: any, i): CustomerLesson => {
    const link = safeLink(x?.link), l = { id: String(x?.id ?? ''), title: line(x?.title, 140), body: long(x?.body, MAX_LESSON), ...(link ? { link } : {}) };
    const name = l.title ? `“${l.title}”` : `Lesson ${i + 1}`;
    if (!PORTAL_ID.test(l.id)) problems.push(`${name} has no proper ID.`);
    if (!l.title) problems.push(`${name} needs a title.`);
    if (!l.body && !link) problems.push(`${name} has nothing in it yet.`);
    if (typeof x?.body === 'string' && x.body.trim().length > MAX_LESSON) problems.push(`${name} is too long. Split it into two lessons.`);
    if (x?.link && !link) problems.push(`The link in ${name} must start with https://.`);
    return l;
  });
  const sold = r.sale ? cleanSale(r.sale, undefined, cleanPlace(r.place)) : null;
  problems.push(...(sold?.problems ?? []));
  const course: CustomerCourse = { business: line(r.business, 120), title: line(r.title, 140), about: long(r.about, 1500), inOrder: r.inOrder === true, place: cleanPlace(r.place), lessons, ...(sold ? { sale: sold.sale } : {}) };
  if (!course.business) problems.push('Add your business name in Finance → Invoices → Settings, so people know whose course it is.');
  if (!course.title) problems.push('Give the course a title.');
  if (!lessons.length) problems.push('Add a lesson.');
  if (all.length > MAX_LESSONS) problems.push(`A course can have ${MAX_LESSONS} lessons. Split it into two.`);
  if (new Set(lessons.map((l) => l.id)).size !== lessons.length) problems.push('Two lessons are mixed up. Take one out and add it again.');
  return { course, problems };
}

/** Says exactly what was published, so Biscuit can tell if it's been changed since. */
export async function coursePrint(c: CustomerCourse): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([c.business, c.title, c.about, c.inOrder, c.place, c.lessons.map((l) => [l.id, l.title, l.body, l.link ?? '']), ...(c.sale ? [c.sale] : [])])));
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
  const list = courses.map((c) => `<section><h2><a href="/c/${c.id}">${esc(c.title)}</a></h2><p>From ${esc(c.business)}. ${doneOf(c, c.done)} of ${c.lessons.length} ${c.lessons.length === 1 ? 'lesson' : 'lessons'} done.${c.until === null ? '' : ` You can open it until ${day(c.until, c.place)}.`}</p></section>`).join('');
  return `${list || (orders ? '' : '<p>There’s nothing for you to open at the moment. If you were expecting something, please contact the business.</p>')}${orders}<p>The business can see which lessons you’ve finished, but not when you read them or for how long.</p>${signOut}`;
}
export function courseHtml(id: string, c: { about: string; inOrder: boolean; lessons: Listed[] }, done: string[]): string {
  const n = doneOf(c, done), items = c.lessons.map((l) => `<li>${lessonOpens(c, done, l.id) ? `<a href="/c/${id}/${l.id}">${esc(l.title)}</a>` : esc(l.title)}${done.includes(l.id) ? ' (done)' : ''}</li>`).join('');
  return `<p><a href="/">All your courses</a></p>${c.about ? words(c.about) : ''}<p>${n === c.lessons.length ? 'You’ve finished every lesson.' : `${n} of ${c.lessons.length} ${c.lessons.length === 1 ? 'lesson' : 'lessons'} done.${c.inOrder ? ' Each one opens when you’ve finished the one before.' : ''}`}</p><ol>${items}</ol>`;
}
export function lessonHtml(id: string, c: { title: string; lessons: Listed[] }, l: CustomerLesson, done: string[], token: string): string {
  const at = c.lessons.findIndex((x) => x.id === l.id), next = c.lessons[at + 1], ok = done.includes(l.id);
  const link = l.link ? `<p><a href="${esc(l.link)}" target="_blank" rel="noopener noreferrer">Open ${esc(new URL(l.link).hostname.replace(/^www\./, ''))}</a> (in a new tab)</p>` : '';
  return `<p><a href="/c/${id}">${esc(c.title)}</a>, lesson ${at + 1} of ${c.lessons.length}</p><div class="words">${renderBody(l.body)}</div>${link}${ok ? `<p>You’ve finished this one.${next ? ` <a href="/c/${id}/${next.id}">Next: ${esc(next.title)}</a>` : ''}</p>` : `<form method="post"><input type="hidden" name="token" value="${token}"><button>I’ve finished this lesson</button></form>`}`;
}
