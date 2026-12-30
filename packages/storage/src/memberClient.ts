// packages/storage/src/memberClient.ts
//
// Biscuit's side of courses for customers (docs/customer-courses.md): writing
// and publishing them, who can open which, and how far they've got. The members'
// area's address and publishing token stay in this browser. Courses, and who has
// them, are shared with the team.
//
// Biscuit's own records say who should be able to get in. Anything the members'
// area has that isn't in them is pointed out, never adopted.

import { moment } from './booking';
import { gaps } from './courses';
import { db } from './db';
import { loadInvoiceSettings } from './invoiceSettings';
import { isEmail } from './mailer';
import { cleanCourse, coursePrint, filesIn, MAX_QUESTION, type CustomerCourse, type CustomerLesson } from './memberCourse';
import type { MemberAccess } from './membersStore';
import { caughtUp, sameEmail, stamp, BEHIND } from './portalClient';
import { linkAddress, newPortalId, newPortalSecret, openAsk, PORTAL_ID, secretCheck } from './portalKeys';
import { placeHere } from './portalHtml';
import type { Ask } from './payLinks';
import { askCourses, closePay, collectSales, readyPay, retirePay, saleOf } from './courseMoney';
import { lengthWords, priceWords } from './courseSale';
import type { VatCode } from './vat';
import { addCoursePic, dropCourseFiles, missingFiles, sendCourseFiles, tidyCourseFiles } from './courseFiles';
import { openTicket } from './customerTickets';
import { long } from './webForms';
import type { TrainingModule } from './training';
import { isSample, usedByAnotherCompany, workspaceIsCurrent } from './workspace';

/** A course as it's written here. */
export interface OwnCourse {
  id: string;
  title: string;
  about: string;
  inOrder: boolean;
  lessons: CustomerLesson[];
  /** Blanks for a business's own details, in one copied from a ready-made staff course. Never published while one's still there. */
  blanks?: string[];
  /** Anybody can buy it, for this much. In pence or cents. */
  sale?: { price: number; days: number | null; vatCode: VatCode; privacyUrl: string };
  /** Stripe's page for it, and what it was made for. */
  pay?: { id: string; url: string; for: string };
  /** Which page this is, and older ones to switch off, once nobody could be part way through paying. */
  turn?: number;
  closing?: { id: string; after: string }[];
  /** They can make a certificate at the end. */
  certificate?: boolean;
  /** What's on the web, exactly as it was sent. Missing if it isn't there. */
  live?: { course: CustomerCourse; print: string; at: string; by?: string };
  createdAt: string;
  updatedAt: string;
}
/** One link, and then the device it was used on. */
export interface CourseAccess {
  id: string;
  /** Their random ID in the members' area. */
  memberId: string;
  contactId: number;
  /** Where the link was sent. If their email changes, it ends. */
  email: string;
  madeAt: string;
  by?: string;
  ended?: 'email' | 'gone' | 'over';
  updatedAt: string;
  // The rest is this computer's own. What a team shares is listed in SYNCED_TABLES.
  entered?: number;
  seen?: number;
  /** The members' area has been told that this one ended. */
  cleared?: boolean;
}
/** That somebody can open a course. */
export interface CourseGrant {
  /** `<member>.<course>`, so the same thing given twice is one. */
  id: string;
  memberId: string;
  contactId: number;
  courseId: string;
  /** Null for good. */
  until: number | null;
  givenAt: string;
  by?: string;
  updatedAt: string;
  /** The sale that gave it to them, and when it would have ended without that (left out if they didn't have it). */
  sale?: string;
  was?: number | null;
  /** This computer's own: lessons finished, when it last looked. */
  done?: string[];
}
/** Somebody who isn't signed in and wants a new link. Anyone can type any address. */
export interface CourseAsk { id: string; email: string; at: string; done?: boolean; updatedAt: string }

export interface MembersSettings { url: string; token: string }
const KEY = 'biscuit_members_settings', HOUR = 3_600_000;

export function loadMembers(): MembersSettings | null {
  try { const s = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'); return s?.url && s?.token ? { url: String(s.url), token: String(s.token) } : null; } catch { return null; }
}
const save = (s: MembersSettings | null) => { if (s) globalThis.localStorage?.setItem(KEY, JSON.stringify(s)); else globalThis.localStorage?.removeItem(KEY); };
export const settings = () => { const s = loadMembers(); if (!s) throw new Error('Connect your members’ area first.'); return s; };

/** `gone` when the members' area doesn't have what was asked about, or is too old to. */
export class MembersError extends Error { constructor(message: string, readonly gone = false) { super(message); } }
export async function ask(s: MembersSettings, method: string, path: string, body: unknown, fetchImpl: typeof fetch): Promise<any> {
  if (isSample()) throw new Error('This is the sample business, so nothing goes to the members’ area from here.');
  if (!workspaceIsCurrent()) throw new Error('This browser has switched account. Reload the page.');
  let res: Response;
  try {
    res = await fetchImpl(`${s.url}/api/${path}`, { method, redirect: 'error', credentials: 'omit', headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' }, body: body === undefined ? undefined : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) });
  } catch { throw new Error('Biscuit CRM couldn’t reach your members’ area. Check its address and that you’re online, then try again.'); }
  const told = await res.json().catch(() => null);
  if (res.ok && told) return told;
  if (res.status === 401) throw new Error('Your members’ area refused the token. If it was changed, connect again with the new one.');
  throw new MembersError(told?.error || `Your members’ area returned ${res.status}.`, res.status === 404);
}

/** Checks the address and token, then keeps them in this browser. */
export async function connectMembers(url: string, token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let at: URL;
  try { at = new URL(url.trim()); } catch { throw new Error('That address isn’t right. It looks like https://biscuit-members-area.yourname.workers.dev'); }
  if (at.protocol !== 'https:' && at.hostname !== 'localhost') throw new Error('The address must start with https://');
  const s = { url: at.origin, token: token.trim() }, other = usedByAnotherCompany(KEY, (v) => v.url === s.url);
  if (other) throw new Error(`${other} already uses that members’ area. Each company needs its own.`);
  if (!Array.isArray((await ask(s, 'GET', 'courses', undefined, fetchImpl))?.courses)) throw new Error('That address answered, but it isn’t a Biscuit CRM members’ area.');
  save(s);
}
/** Forgets the token on this computer only. People keep their courses. */
export const disconnectMembers = () => save(null);

// ---------------------------------------------------------------- writing

export const newCourse = (now = stamp()): OwnCourse => ({ id: newPortalId(), title: '', about: '', inOrder: true, lessons: [newLesson()], createdAt: now, updatedAt: now });
export const newLesson = (): CustomerLesson => ({ id: newPortalId(), title: '', body: '' });

/** Starts one from a course written for staff. A copy: changing one never changes the other. Pictures come across in `bringPics`, and a quiz at the end doesn't. */
export function fromStaffCourse(m: Pick<TrainingModule, 'title' | 'summary' | 'body' | 'link' | 'lessons' | 'origin'>, now = stamp()): OwnCourse {
  const parts = m.lessons?.length ? m.lessons : [{ title: m.title, body: m.body, link: m.link }];
  const blanks = m.origin ? gaps({ title: m.title, summary: m.summary, body: m.body, lessons: parts.map((l) => ({ id: '', title: l.title, body: l.body, ...('check' in l && l.check ? { check: l.check } : {}) })) }) : [];
  return { ...newCourse(now), ...(blanks.length ? { blanks } : {}), title: m.title, about: m.summary, lessons: parts.map((l) => ({ id: newPortalId(), title: l.title, body: l.body, ...(l.link?.trim() ? { link: l.link.trim() } : {}), ...('check' in l && l.check ? { check: { q: l.check.q, options: [...l.check.options], answer: l.check.answer, why: l.check.why ?? '' } } : {}) })) };
}
/** Copies its pictures too. How many weren't here to copy. */
export async function bringPics(c: OwnCourse, m: Pick<TrainingModule, 'lessons'>): Promise<{ course: OwnCourse; missing: number }> {
  let missing = 0;
  const lessons = await Promise.all(c.lessons.map(async (l, i) => {
    const from = m.lessons?.[i]?.picId, p = from ? await db.trainingPics.get(from) : undefined;
    if (!from) return l;
    try { return { ...l, pic: { id: await addCoursePic(p?.data ?? ''), alt: p!.alt } }; } catch { missing++; return l; }
  }));
  return { course: { ...c, lessons }, missing };
}

/** Exactly what would be published now. */
export async function readyCourse(c: OwnCourse): Promise<{ course: CustomerCourse; problems: string[] }> {
  const r = cleanCourse({ title: c.title, about: c.about, inOrder: c.inOrder, lessons: c.lessons, business: (await loadInvoiceSettings()).company.name, place: placeHere(), certificate: c.certificate === true, ...(c.sale ? { sale: await saleOf(c) } : {}) });
  const left = c.blanks?.length ? gaps({ title: c.title, summary: c.about, body: '', lessons: c.lessons }).filter((g) => c.blanks!.includes(g)) : [];
  return { ...r, problems: [...r.problems, ...left.map((g) => `There’s still a blank to fill in: [${g}].`)] };
}
/** What publishing would change for people, in words. Empty if nothing would. */
export function changesIn(next: CustomerCourse, live?: CustomerCourse): string[] {
  if (!live) return [`New course, with ${next.lessons.length} ${next.lessons.length === 1 ? 'lesson' : 'lessons'}`];
  const was = new Map(live.lessons.map((l) => [l.id, l])), out: string[] = [];
  if (next.title !== live.title) out.push(`Title: now “${next.title}”`);
  if (next.about !== live.about) out.push('What it’s about');
  if (next.business !== live.business) out.push(`Your business name: now ${next.business}`);
  if (next.inOrder !== live.inOrder) out.push(next.inOrder ? 'Lessons now have to be done in order' : 'Lessons can now be done in any order');
  for (const l of next.lessons) { const o = was.get(l.id); if (!o) out.push(`New lesson: “${l.title}”`); else if (JSON.stringify([o.title, o.body, o.link, o.pic, o.files, o.check]) !== JSON.stringify([l.title, l.body, l.link, l.pic, l.files, l.check])) out.push(`Changed: “${l.title}”`); }
  for (const o of live.lessons) if (!next.lessons.some((l) => l.id === o.id)) out.push(`Taken out: “${o.title}”`);
  if (!next.certificate !== !live.certificate) out.push(next.certificate ? 'They can now make a certificate at the end' : 'No more certificates');
  const a = next.sale, b = live.sale;
  if (a && !b) out.push(`On sale to anyone, for ${priceWords(next, a)}`); else if (!a && b) out.push('No longer for sale. People who’ve bought it keep it');
  else if (a && b) {
    if (a.price !== b.price || a.currency !== b.currency || a.vat !== b.vat) out.push(`Price: now ${priceWords(next, a)}`);
    if (a.days !== b.days) out.push(`New buyers have it ${lengthWords(a.days)}`);
    if (JSON.stringify([a.seller, a.privacyUrl]) !== JSON.stringify([b.seller, b.privacyUrl])) out.push('Your details, as buyers see them');
  }
  const both = (a: CustomerCourse, b: CustomerCourse) => a.lessons.filter((l) => b.lessons.some((x) => x.id === l.id)).map((l) => l.id).join();
  if (both(next, live) !== both(live, next)) out.push('The order of the lessons');
  if (!out.length && JSON.stringify(next.place) !== JSON.stringify(live.place)) out.push('How dates are written');
  return out;
}
/** What Biscuit keeps track of itself goes by the record, not by what an editor opened a while ago. */
async function kept(c: OwnCourse): Promise<OwnCourse> { const was = await db.customerCourses.get(c.id); return was ? { ...c, live: was.live, pay: was.pay, turn: was.turn, closing: was.closing } : c; }
export async function saveCourse(c: OwnCourse, now = stamp()): Promise<OwnCourse> {
  const saved = { ...(await kept(c)), title: c.title.trim() || 'Untitled course', updatedAt: now };
  await db.customerCourses.put(saved);
  await tidyCourseFiles().catch(() => {});
  return saved;
}
export async function publishCourse(c: OwnCourse, by?: string, fetchImpl: typeof fetch = fetch, now = stamp(), call: Ask = askCourses): Promise<OwnCourse> {
  const s = settings();
  c = await kept(c);
  let { course, problems } = await readyCourse(c);
  if (problems.length) throw new Error(problems.join(' '));
  if (!caughtUp()) throw new Error(BEHIND);
  if (course.sale) {
    // Asked first: an older one would put it up as something nobody can buy.
    const { ready } = await ask(s, 'GET', 'stripe', undefined, fetchImpl).catch((e) => { throw e instanceof MembersError && e.gone ? new Error('Your members’ area is an older version that can’t sell courses. Deploy it again, then publish.') : e; });
    if (!ready) throw new Error('Your members’ area can’t hear from Stripe yet, so nobody’s payment would be noticed. Follow “Selling a course” in the guide first.');
    c = await readyPay(c, course, s.url, call);
    ({ course } = await readyCourse(c));
  } else if (c.pay) c = retirePay(c, false);
  await sendCourseFiles(s, c.id, course, fetchImpl);
  const told = await ask(s, 'PUT', `courses/${c.id}`, course, fetchImpl), print = await coursePrint(course);
  if (told.print !== print) throw new Error('Your members’ area is a different version from this Biscuit CRM, so the course may not be right. Deploy it again, then publish.');
  const saved: OwnCourse = { ...c, title: course.title, live: { course, print, at: now, by }, updatedAt: now };
  await db.customerCourses.put(saved);
  await closePay(c.id, call).catch(() => {}); // tried again whenever sales are checked
  if (filesIn(course).length || (c.live && filesIn(c.live.course).length)) await dropCourseFiles(s, c.id, course, fetchImpl).catch(() => {}); // left over, and tried again next time it's published
  return saved;
}
/** Nobody can open it any more. It's kept here, and so is who had it. */
export async function takeDownCourse(id: string, fetchImpl: typeof fetch = fetch, call: Ask = askCourses): Promise<{ stillOpen: boolean }> {
  await ask(settings(), 'DELETE', `courses/${id}`, undefined, fetchImpl);
  const c = await db.customerCourses.get(id);
  if (!c) return { stillOpen: false };
  await db.customerCourses.put({ ...retirePay(c, true), live: undefined, updatedAt: stamp() });
  // Taking it down never waits for Stripe. Anything paid after this is listed to be refunded.
  return { stillOpen: await closePay(id, call).then((n) => n > 0, () => true) };
}
/** Only one that isn't on the web. */
export async function deleteCourse(id: string, fetchImpl: typeof fetch = fetch, call: Ask = askCourses): Promise<void> {
  const c = await db.customerCourses.get(id);
  if (c?.live) throw new Error('Take it off the web first.');
  if (c?.pay) await db.customerCourses.put(retirePay(c, true)); // made, but the course never went up
  if ((c?.pay || c?.closing?.length) && (await closePay(id, call).catch(() => 1))) throw new Error('Its payment page couldn’t be switched off yet. On a computer with Stripe connected, press Check for sales, then try again.');
  for (const g of await db.courseGrants.where('courseId').equals(id).toArray()) await endCourse(g.id, fetchImpl);
  await db.customerCourses.delete(id);
  await tidyCourseFiles().catch(() => {});
}

// ---------------------------------------------------------------- who can open it

export const live = (g: Pick<CourseGrant, 'until'>, now = Date.now()) => g.until === null || g.until > now;
/** The end of a day, on the business's own clock. */
export const endOfDay = (date: string) => moment(date, 24 * 60);
export interface CourseEmail { to: string; subject: string; text: string; undo: () => Promise<void> }

const personFor = async (contactId: number) => {
  const c = await db.contacts.get(contactId);
  if (!c || c.isDeleted) throw new Error('That customer isn’t here any more.');
  const email = String(c.email || '').trim();
  if (!isEmail(email)) throw new Error('Add their email address first.');
  return { email, first: (c.name || c.company || '').trim().split(/\s+/)[0] || 'there' };
};
const memberOf = async (contactId: number) => (await db.courseAccess.where('contactId').equals(contactId).first())?.memberId ?? (await db.courseGrants.where('contactId').equals(contactId).first())?.memberId ?? newPortalId();

export async function addLink(s: MembersSettings, contactId: number, memberId: string, email: string, by: string | undefined, fetchImpl: typeof fetch): Promise<{ address: string; undo: () => Promise<void> }> {
  const secret = newPortalSecret(), now = stamp(), row: CourseAccess = { id: newPortalId(), memberId, contactId, email, madeAt: now, by, updatedAt: now };
  // Kept first, so a link that reached the members' area is always listed here.
  await db.courseAccess.add(row);
  const undo = () => removeCourseAccess(row.id, fetchImpl);
  try { await ask(s, 'PUT', `members/${memberId}/access/${row.id}`, { check: await secretCheck(secret, 'link') }, fetchImpl); } catch (e) { await undo().catch(() => {}); throw e; }
  return { address: linkAddress(s.url, memberId, secret), undo };
}
const HOW = 'This link signs you in on the device you open it on';
const ONCE = 'It works once, within 7 days. Please don’t forward it: whoever uses it first gets your courses.';

/**
 * Lets a customer open a course and returns the email that tells them, to the
 * address on their record. `undo` takes it back if the email doesn't go.
 */
export async function giveCourse(contactId: number, courseId: string, until: number | null, by?: string, fetchImpl: typeof fetch = fetch): Promise<CourseEmail> {
  const s = settings(), course = await db.customerCourses.get(courseId);
  if (!course?.live) throw new Error('Publish the course first.');
  if (until !== null && until <= Date.now()) throw new Error('Choose a day that hasn’t passed.');
  if (!caughtUp()) throw new Error(BEHIND);
  const { email, first } = await personFor(contactId), { company } = await loadInvoiceSettings();
  await endChanged(contactId, email);
  await clearEnded(s, fetchImpl);
  const memberId = await memberOf(contactId), id = `${memberId}.${courseId}`, had = await db.courseGrants.get(id), now = stamp();
  // Somebody already signed in doesn't need another link, and a link they don't need is one more to go astray.
  const inside = (await db.courseAccess.where('contactId').equals(contactId).toArray()).some((a) => !a.ended && a.memberId === memberId && a.entered);
  await ask(s, 'PUT', `members/${memberId}/courses/${courseId}`, { until }, fetchImpl);
  await db.courseGrants.put({ ...had, id, memberId, contactId, courseId, until, givenAt: had?.givenAt ?? now, by: had?.by ?? by, updatedAt: now });
  const back = async () => { if (had) await setUntil(id, had.until, fetchImpl); else await endCourse(id, fetchImpl); };
  let link: Awaited<ReturnType<typeof addLink>> | null = null;
  try { if (!inside) link = await addLink(s, contactId, memberId, email, by, fetchImpl); } catch (e) { await back().catch(() => {}); throw e; }
  const how = link ? `${HOW}:\n\n${link.address}\n\n${ONCE}` : `Open it on the device you signed in on:\n\n${s.url}/\n\nIf it says you’re not signed in, you can ask for a new link there.`;
  return { to: email, subject: `${course.live.course.title}, from ${company.name}`, text: `Hello ${first},\n\nYou can now open “${course.live.course.title}” from ${company.name}. ${how}\n\nThank you,\n${company.name}`, undo: async () => { await link?.undo(); await back(); } };
}
/** Another link, for another device or because the last one's gone. */
export async function sendCourseLink(contactId: number, by?: string, fetchImpl: typeof fetch = fetch): Promise<CourseEmail> {
  const s = settings();
  if (!caughtUp()) throw new Error(BEHIND);
  const { email, first } = await personFor(contactId), { company } = await loadInvoiceSettings();
  if (!(await db.courseGrants.where('contactId').equals(contactId).toArray()).some((g) => live(g))) throw new Error('Give them a course first.');
  await endChanged(contactId, email);
  await clearEnded(s, fetchImpl);
  const link = await addLink(s, contactId, await memberOf(contactId), email, by, fetchImpl);
  return { to: email, subject: `Your courses with ${company.name}`, text: `Hello ${first},\n\nHere’s a new link to your courses with ${company.name}. ${HOW}:\n\n${link.address}\n\n${ONCE}\n\nThank you,\n${company.name}`, undo: link.undo };
}

/** Changes when it ends. The members' area hears first, so what's here is never more than what's true. */
export async function setUntil(id: string, until: number | null, fetchImpl: typeof fetch = fetch): Promise<void> {
  const g = await db.courseGrants.get(id);
  if (!g) throw new Error('They don’t have that course any more.');
  await ask(settings(), 'PUT', `members/${g.memberId}/courses/${g.courseId}`, { until }, fetchImpl);
  await db.courseGrants.update(id, { until, updatedAt: stamp() });
}
/** Takes a course away now. */
export async function endCourse(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const g = await db.courseGrants.get(id);
  if (!g) return;
  await ask(settings(), 'DELETE', `members/${g.memberId}/courses/${g.courseId}`, undefined, fetchImpl);
  await db.courseGrants.delete(id);
}
/** Removes one link or device. It's only forgotten here once the members' area has let go of it. */
export async function removeCourseAccess(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const a = await db.courseAccess.get(id);
  if (!a) return;
  if (!a.cleared) await ask(settings(), 'DELETE', `members/${a.memberId}/access/${a.id}`, undefined, fetchImpl);
  await db.courseAccess.delete(id);
}

const end = (a: CourseAccess, why: NonNullable<CourseAccess['ended']>) => db.courseAccess.update(a.id, { ended: why, cleared: why === 'over', updatedAt: stamp() });
/** A changed email ends every device: changing it is how somebody would try to get at another person's courses. */
async function endChanged(contactId: number, email: string) { for (const a of await db.courseAccess.where('contactId').equals(contactId).toArray()) if (!a.ended && !sameEmail(a.email, email)) await end(a, 'email'); }
async function clearEnded(s: MembersSettings, fetchImpl: typeof fetch): Promise<void> {
  for (const a of await db.courseAccess.filter((x) => !!x.ended && !x.cleared).toArray()) { await ask(s, 'DELETE', `members/${a.memberId}/access/${a.id}`, undefined, fetchImpl); await db.courseAccess.update(a.id, { cleared: true }); }
}

// ---------------------------------------------------------------- keeping up

/** Something in the members' area that Biscuit's records don't explain. Whoever put it there had the publishing token. */
export type Stranger = { kind: 'access'; memberId: string; id: string } | { kind: 'course'; memberId: string; id: string } | { kind: 'changed'; id: string };
export interface MembersRun { at: string; error: string | null; strangers: Stranger[] }
let last: MembersRun | null = null, busy = false, checked = 0;
export const membersRun = () => last;

/** Looks at one person: how far they've got, which devices are in, and anything that shouldn't be there. */
async function checkMember(s: MembersSettings, memberId: string, fetchImpl: typeof fetch): Promise<Stranger[]> {
  const asked = Date.now(), told = await ask(s, 'GET', `members/${memberId}`, undefined, fetchImpl);
  const access: MemberAccess[] = (Array.isArray(told?.access) ? told.access : []).filter((x: any) => PORTAL_ID.test(String(x?.id)));
  const courses: { course: string; until: number | null; done: string[] }[] = (Array.isArray(told?.courses) ? told.courses : []).filter((x: any) => PORTAL_ID.test(String(x?.course)));
  const known = new Set((await db.courseSales.toCollection().primaryKeys()) as string[]);
  const mine = await db.courseAccess.where('memberId').equals(memberId).toArray(), grants = await db.courseGrants.where('memberId').equals(memberId).toArray();
  for (const a of mine) {
    const x = access.find((t) => t.id === a.id);
    if (x) { const entered = Number(x.entered) || undefined, seen = Number(x.seen) || undefined; if (entered !== a.entered || seen !== a.seen) await db.courseAccess.update(a.id, { entered, seen }); }
    // One added this minute may still be on its way there.
    else if (!a.ended && asked - Date.parse(a.madeAt) > 60_000) await end(a, 'over');
  }
  for (const g of grants) {
    const done = (courses.find((c) => c.course === g.courseId)?.done ?? []).filter((d) => PORTAL_ID.test(String(d)));
    if (done.join() !== (g.done ?? []).join()) await db.courseGrants.update(g.id, { done });
  }
  return [
    ...access.filter((t) => !mine.some((a) => a.id === t.id)).map((t): Stranger => ({ kind: 'access', memberId, id: t.id })),
    // Open for longer than Biscuit says, or not in its records at all.
    // One that's just been bought is explained by its order, which Biscuit collects next time.
    ...courses.filter((c) => !(Array.isArray(told?.orders) && told.orders.some((o: any) => o?.course === c.course && !known.has(String(o?.paid?.id))))).filter((c) => { const g = grants.find((x) => x.courseId === c.course); return (c.until === null || c.until > asked) && (!g || (g.until !== null && (c.until === null || c.until > g.until))); }).map((c): Stranger => ({ kind: 'course', memberId, id: c.course })),
  ];
}

/** Ends access that should end, collects requests for links and, once an hour, looks at how everyone's getting on. */
export async function keepMembers(force = false, fetchImpl: typeof fetch = fetch): Promise<void> {
  const s = loadMembers();
  if (!s || busy || isSample() || !workspaceIsCurrent()) return;
  busy = true;
  let problem: string | null = null, strangers = last?.strangers ?? [];
  try {
    const fresh = caughtUp(), rows = await db.courseAccess.toArray(), people = new Map((await db.contacts.bulkGet([...new Set(rows.map((a) => a.contactId).filter((id) => id != null))])).flatMap((c) => (c ? [[c.id!, c] as const] : [])));
    for (const a of rows.filter((x) => !x.ended)) {
      const c = people.get(a.contactId);
      if (!c || c.isDeleted) { if (c || fresh) await end(a, 'gone'); } // one that isn't here may still be on its way through team sync
      else if (!sameEmail(c.email, a.email)) await end(a, 'email');
    }
    await clearEnded(s, fetchImpl);
    await collectAsks(s, fetchImpl);
    if (fresh) { await collectSales(s, fetchImpl); await collectQuestions(s, fetchImpl); }
    if (force || Date.now() - checked > HOUR) {
      const found: Stranger[] = [], ids = new Set([...(await db.courseAccess.filter((a) => !a.ended).toArray()), ...(await db.courseGrants.toArray())].map((x) => x.memberId));
      for (const id of ids) found.push(...(await checkMember(s, id, fetchImpl)));
      const there: { id: string; print: string }[] = (await ask(s, 'GET', 'courses', undefined, fetchImpl)).courses, courses = await db.customerCourses.toArray();
      for (const t of there) if (courses.find((c) => c.id === t.id)?.live?.print !== t.print) found.push({ kind: 'changed', id: String(t.id) });
      for (const c of courses) if (c.live && (!there.some((t) => t.id === c.id) || (!found.some((x) => x.id === c.id) && (await missingFiles(s, c.id, c.live.course, fetchImpl))))) found.push({ kind: 'changed', id: c.id });
      // A colleague may have done it a moment ago, and team sync not have said so yet.
      strangers = fresh ? found : strangers;
      checked = Date.now();
    }
    if (!fresh) throw new Error(BEHIND);
  } catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = false; }
  last = { at: stamp(), error: problem, strangers };
  globalThis.dispatchEvent?.(new Event('biscuit-members'));
  if (problem && force) throw new Error(problem);
}
/** Puts right what `keepMembers` found. A changed course is put back as it was published, or taken down if there's no record of it. */
export async function putRight(x: Stranger, fetchImpl: typeof fetch = fetch): Promise<void> {
  const s = settings();
  if (x.kind === 'access') await ask(s, 'DELETE', `members/${x.memberId}/access/${x.id}`, undefined, fetchImpl);
  else if (x.kind === 'course') {
    const g = await db.courseGrants.get(`${x.memberId}.${x.id}`);
    if (g) await ask(s, 'PUT', `members/${x.memberId}/courses/${x.id}`, { until: g.until }, fetchImpl); else await ask(s, 'DELETE', `members/${x.memberId}/courses/${x.id}`, undefined, fetchImpl);
  } else {
    const c = await db.customerCourses.get(x.id);
    if (c?.live) { await sendCourseFiles(s, x.id, c.live.course, fetchImpl); await ask(s, 'PUT', `courses/${x.id}`, c.live.course, fetchImpl); } else await ask(s, 'DELETE', `courses/${x.id}`, undefined, fetchImpl);
  }
  if (last) last = { ...last, strangers: last.strangers.filter((y) => y !== x) };
  globalThis.dispatchEvent?.(new Event('biscuit-members'));
}

async function collectAsks(s: MembersSettings, fetchImpl: typeof fetch): Promise<void> {
  const { items } = await ask(s, 'GET', 'inbox', undefined, fetchImpl);
  for (const i of Array.isArray(items) ? items : []) {
    if (!PORTAL_ID.test(String(i?.id))) continue;
    let a: any = null;
    try { a = await openAsk(s.token, i.id, JSON.parse(String(i.body))); } catch { /* locked with an older token, or not ours */ }
    const email = String(a?.email || '').trim();
    if (isEmail(email) && email.length <= 254 && !(await db.courseAsks.filter((x) => !x.done && sameEmail(x.email, email)).count())) await db.courseAsks.put({ id: i.id, email, at: new Date(Number(a.at) || Date.now()).toISOString(), updatedAt: stamp() });
    await ask(s, 'DELETE', `inbox/${i.id}`, undefined, fetchImpl);
  }
}
/** What people have asked about a lesson. Each becomes a support ticket, answered by email like any other. */
async function collectQuestions(s: MembersSettings, fetchImpl: typeof fetch): Promise<void> {
  let items: any[];
  try { ({ items } = await ask(s, 'GET', 'questions', undefined, fetchImpl)); } catch (e) { if (e instanceof MembersError && e.gone) return; throw e; } // one from before people could ask
  for (const i of Array.isArray(items) ? items : []) {
    if (!PORTAL_ID.test(String(i?.id))) continue;
    let x: any = null, q: any = null;
    try { x = JSON.parse(String(i.body)); q = await openAsk(s.token, i.id, x.text); } catch { /* locked with an older token, or not ours */ }
    const text = long(q?.text, MAX_QUESTION);
    if (text) {
      const member = String(x.member), id = (await db.courseAccess.where('memberId').equals(member).first())?.contactId ?? (await db.courseGrants.where('memberId').equals(member).first())?.contactId, c = id === undefined ? undefined : await db.contacts.get(id), course = await db.customerCourses.get(String(x.course)), lesson = course?.live?.course.lessons.find((l) => l.id === x.lesson) ?? course?.lessons.find((l) => l.id === x.lesson);
      await openTicket({ ...(c && !c.isDeleted ? { contactId: c.id, company: c.company, accountNumber: c.accountNumber } : {}), customerName: (c && !c.isDeleted && (c.company || c.name)) || 'Somebody taking a course', type: 'General', priority: 'Normal', description: `Question about ${lesson ? `“${lesson.title}”, in ` : ''}the course “${course?.title ?? 'one that’s gone'}”:\n\n${text}` }, 'Courses', `course-question-${i.id}`);
    }
    await ask(s, 'DELETE', `questions/${i.id}`, undefined, fetchImpl);
  }
}
export const doneAsk = (id: string) => db.courseAsks.update(id, { done: true, updatedAt: stamp() });

/** Every minute while Biscuit is open and a members' area is connected. Returns a function that stops it. */
export function startMembers(everyMs = 60_000): () => void {
  const go = () => { void keepMembers().catch(() => {}); }, first = setTimeout(go, 11_000), timer = setInterval(go, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
