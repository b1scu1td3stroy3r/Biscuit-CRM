// packages/storage/src/members.ts
//
// The members' area: courses for customers. The design is in
// docs/customer-courses.md.
//
// `handleMembersRequest` runs in the Worker, and reads everything that's sent.
// The storage behind it takes only the commands in `Command`, from the Worker
// alone, so there's nothing there for a request to reach.
//
// Every page of a course goes through `opened`, which asks the member's own
// storage before the course is even looked for. Every address is in ROUTES, and
// the tests need an attack for each one, so a new one fails them until it has some.

import { agreement, buyHtml, ORDER_REF, ordersHtml, paidId, payHtml, payPage, readCoursePaid, saleRef, type CoursePaid, type CourseSale, type MyOrder } from './courseSale';
import { CORS, json, timingSafeEqualStr, verifySignature } from './edgeWorkerRelay';
import { certificateBody, certificateForm, cleanCourse, courseHtml, coursePrint, fileId, filesIn, isJpeg, lessonHtml, lessonOpens, MAX_COURSE_FILE, MAX_FILES, MAX_QUESTION, memberHome, type CustomerCourse, type CustomerLesson } from './memberCourse';
import { filesOf, FileStore, MemberStore, ORDER_MARKS, SHELF, ShelfStore, type CourseAbout, type Grant, type MemberAccess, type NewOrder, type OrderMark, type SoldOrder } from './membersStore';
import { formToken, lockAsk, newPortalId, newPortalSecret, PORTAL_ID, PORTAL_SECRET, secretCheck, type Locked } from './portalKeys';
import { DEVICE_LIFE, INBOX, InboxStore, type InboxItem } from './portalStore';
import { addressHash, download, oneLine, page, read, readBytes } from './privatePage';
import { sayer } from './portalHtml';
import { esc, long } from './webForms';

export const MEMBERS_COOKIE = '__Host-members';
const MAX_FORM = 4 * 1024, MAX_ASK = 24 * 1024, MAX_SMALL = 1024, MAX_COURSE = 2 * 1024 * 1024, MAX_STRIPE = 256 * 1024;
/** Orders from one address in 10 minutes. */
export const BUYS_EACH = 10;
/** Questions from one person in 10 minutes. */
export const QUESTIONS_EACH = 5;
const ID = '([^/]+)', EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;

/** `biscuit` needs the publishing token, `link` an unused link, `device` the cookie, `stripe` Stripe's signature, and `anyone` nothing. */
export const ROUTES = {
  home: { method: 'GET', path: /^\/$/, who: 'device' },
  course: { method: 'GET', path: new RegExp(`^/c/${ID}$`), who: 'device' },
  lesson: { method: 'GET', path: new RegExp(`^/c/${ID}/${ID}$`), who: 'device' },
  finish: { method: 'POST', path: new RegExp(`^/c/${ID}/${ID}$`), who: 'device' },
  file: { method: 'GET', path: new RegExp(`^/c/${ID}/${ID}/f/${ID}$`), who: 'device' },
  question: { method: 'POST', path: new RegExp(`^/ask/${ID}/${ID}$`), who: 'device' },
  certificate: { method: 'GET', path: new RegExp(`^/certificate/${ID}$`), who: 'device' },
  makeCertificate: { method: 'POST', path: new RegExp(`^/certificate/${ID}$`), who: 'device' },
  signOut: { method: 'POST', path: /^\/sign-out$/, who: 'device' },
  newLink: { method: 'GET', path: /^\/new-link$/, who: 'anyone' },
  askLink: { method: 'POST', path: /^\/new-link$/, who: 'anyone' },
  link: { method: 'GET', path: new RegExp(`^/in/${ID}$`), who: 'link' },
  useLink: { method: 'POST', path: new RegExp(`^/in/${ID}$`), who: 'link' },
  buy: { method: 'GET', path: new RegExp(`^/buy/${ID}$`), who: 'anyone' },
  order: { method: 'POST', path: new RegExp(`^/buy/${ID}$`), who: 'anyone' },
  bought: { method: 'GET', path: /^\/bought$/, who: 'anyone' },
  pay: { method: 'GET', path: new RegExp(`^/pay/${ID}$`), who: 'device' },
  askBack: { method: 'POST', path: new RegExp(`^/refund/${ID}$`), who: 'device' },
  stripe: { method: 'POST', path: /^\/stripe$/, who: 'stripe' },
  courses: { method: 'GET', path: /^\/api\/courses$/, who: 'biscuit' },
  putCourse: { method: 'PUT', path: new RegExp(`^/api/courses/${ID}$`), who: 'biscuit' },
  dropCourse: { method: 'DELETE', path: new RegExp(`^/api/courses/${ID}$`), who: 'biscuit' },
  files: { method: 'GET', path: new RegExp(`^/api/courses/${ID}/files$`), who: 'biscuit' },
  putFile: { method: 'PUT', path: new RegExp(`^/api/courses/${ID}/files/${ID}$`), who: 'biscuit' },
  dropFile: { method: 'DELETE', path: new RegExp(`^/api/courses/${ID}/files/${ID}$`), who: 'biscuit' },
  questions: { method: 'GET', path: /^\/api\/questions$/, who: 'biscuit' },
  doneQuestion: { method: 'DELETE', path: new RegExp(`^/api/questions/${ID}$`), who: 'biscuit' },
  member: { method: 'GET', path: new RegExp(`^/api/members/${ID}$`), who: 'biscuit' },
  removeMember: { method: 'DELETE', path: new RegExp(`^/api/members/${ID}$`), who: 'biscuit' },
  addLink: { method: 'PUT', path: new RegExp(`^/api/members/${ID}/access/${ID}$`), who: 'biscuit' },
  removeAccess: { method: 'DELETE', path: new RegExp(`^/api/members/${ID}/access/${ID}$`), who: 'biscuit' },
  grant: { method: 'PUT', path: new RegExp(`^/api/members/${ID}/courses/${ID}$`), who: 'biscuit' },
  endGrant: { method: 'DELETE', path: new RegExp(`^/api/members/${ID}/courses/${ID}$`), who: 'biscuit' },
  ready: { method: 'GET', path: /^\/api\/stripe$/, who: 'biscuit' },
  tellPaid: { method: 'PUT', path: /^\/api\/paid$/, who: 'biscuit' },
  markOrder: { method: 'PUT', path: new RegExp(`^/api/members/${ID}/orders/${ID}$`), who: 'biscuit' },
  sales: { method: 'GET', path: /^\/api\/sales$/, who: 'biscuit' },
  doneSale: { method: 'DELETE', path: new RegExp(`^/api/sales/${ID}$`), who: 'biscuit' },
  inbox: { method: 'GET', path: /^\/api\/inbox$/, who: 'biscuit' },
  doneInbox: { method: 'DELETE', path: new RegExp(`^/api/inbox/${ID}$`), who: 'biscuit' },
} as const satisfies Record<string, { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: RegExp; who: 'device' | 'link' | 'biscuit' | 'stripe' | 'anyone' }>;
export type RouteName = keyof typeof ROUTES;

export interface MembersEnv {
  /** Biscuit sends this to publish, and to say who can open what. */
  PUBLISH_TOKEN: string;
  /** Stripe signs what it sends with this. Without it, nothing can be sold. */
  STRIPE_WEBHOOK_SECRET?: string;
}

// ---------------------------------------------------------------- the storage's side

/** Everything the storage can be asked, and what it says back. `check` is a hash: a secret never leaves the Worker. */
interface Commands {
  mine: [{ check: string }, Grant[] | null];
  may: [{ check: string; course: string }, { done: string[] } | 'signed out' | null];
  finish: [{ check: string; course: string; lesson: string; lessons: string[] }, boolean];
  device: [{ check: string }, string | null];
  link: [{ check: string }, string | null];
  enter: [{ check: string; device: string }, boolean];
  about: [object, { access: MemberAccess[]; courses: Grant[]; orders: SoldOrder[] }];
  order: [{ check: string; device: string | null; order: NewOrder }, 'made' | 'have' | 'signed out' | 'full'];
  orders: [{ check: string }, MyOrder[] | null];
  askBack: [{ check: string; id: string }, boolean];
  settle: [{ id: string; course: string; paid: CoursePaid }, 'in' | 'had' | 'loose'];
  mark: [{ id: string; mark: OrderMark }, boolean];
  addLink: [{ id: string; check: string }, 'added' | 'taken' | 'full'];
  removeAccess: [{ id: string }, null];
  removeMember: [object, null];
  grant: [{ course: string; until: number | null }, boolean];
  end: [{ course: string }, null];
  shelfList: [object, { id: string; print: string }[]];
  shelfPut: [{ id: string; course: CustomerCourse; print: string }, boolean];
  shelfDrop: [{ id: string }, null];
  shelfAbout: [{ ids: string[] }, (CourseAbout | null)[]];
  shelfLesson: [{ course: string; id: string }, CustomerLesson | null];
  inbox: [object, InboxItem[]];
  inboxAsk: [{ id: string; body: Locked; who: string }, boolean];
  inboxDone: [{ id: string }, null];
  allow: [{ who: string; most: number }, boolean];
  money: [{ id: string; kind: 'sold' | 'loose' | 'question'; body: string }, null];
  sales: [object, InboxItem[]];
  questions: [object, InboxItem[]];
  filesList: [object, string[]];
  /** What's in it goes along beside the command, not inside it. */
  filePut: [{ id: string; most: number }, boolean];
  fileGet: [{ id: string }, Uint8Array<ArrayBuffer> | null];
  fileDrop: [{ id: string }, null];
  filesGone: [object, null];
}
type Name = keyof Commands;
export type Command = { [K in Name]: { do: K } & Commands[K][0] }[Name];
/** An object holds one member, the shelf, one course's files or the inbox, and never more than one. */
export interface MembersDesk { member: MemberStore; shelf: ShelfStore; inbox: InboxStore; files: FileStore }

export async function runCommand(c: Command, { member, shelf, inbox, files }: MembersDesk, bytes?: Uint8Array<ArrayBuffer>): Promise<unknown> {
  switch (c.do) {
    case 'mine': return member.mine(c.check);
    case 'may': return member.may(c.check, c.course);
    case 'finish': return member.markDone(c.check, c.course, c.lesson, c.lessons);
    case 'device': return member.device(c.check);
    case 'link': return member.link(c.check);
    case 'enter': return member.enter(c.check, c.device);
    case 'about': return { access: member.access(), courses: member.grants(), orders: member.sold() };
    case 'order': return member.order(c.check, c.device, c.order);
    case 'orders': return member.orders(c.check);
    case 'askBack': return member.askBack(c.check, c.id);
    case 'settle': return member.settle(c.id, c.course, c.paid);
    case 'mark': return member.mark(c.id, c.mark);
    case 'addLink': return member.addLink(c.id, c.check);
    case 'removeAccess': member.removeAccess(c.id); return null;
    case 'removeMember': await member.removeAll(); return null;
    case 'grant': return member.grant(c.course, c.until);
    case 'end': member.end(c.course); return null;
    case 'shelfList': return shelf.list();
    case 'shelfPut': return shelf.put(c.id, c.course, c.print);
    case 'shelfDrop': shelf.drop(c.id); return null;
    case 'shelfAbout': return c.ids.map((id) => shelf.about(id));
    case 'shelfLesson': return shelf.lesson(c.course, c.id);
    case 'inbox': return inbox.only('ask');
    case 'allow': return inbox.allow(c.who, c.most);
    case 'money': await inbox.money(c.id, c.kind, c.body); return null;
    case 'sales': return inbox.only('sold', 'loose');
    case 'questions': return inbox.only('question');
    case 'filesList': return files.list();
    case 'filePut': return !!bytes && files.put(c.id, bytes, c.most);
    case 'fileGet': return files.get(c.id);
    case 'fileDrop': files.drop(c.id); return null;
    case 'filesGone': await files.removeAll(); return null;
    case 'inboxAsk': return inbox.ask(c.id, c.body, c.who);
    case 'inboxDone': inbox.done(c.id); return null;
  }
}

// ---------------------------------------------------------------- the Worker's side

// Each of these is the same whatever the reason, so nobody learns whether a member, link or course exists.
const signedOut = () => page('You’re not signed in here', '<p>Use the link you were emailed. If it has stopped working, <a href="/new-link">ask for a new one</a>.</p>', 403);
/** Not bought, run out, taken away, or never there. */
const nothing = () => page('There’s nothing here for you to open', '<p>If you had access to this, it may have ended. <a href="/">See what you can open</a>, or contact the business.</p>', 404);
const deadLink = () => page('This link doesn’t work', '<p>Links work once, for 7 days. If you’ve used yours on this device, <a href="/">open your courses</a>.</p><p>If you haven’t used it, someone else may have. Tell the business, and <a href="/new-link">ask for a new one</a>.</p>', 404);
/** The same for a course that isn't for sale and one that was never there. */
const notSold = () => page('This isn’t for sale here', '<p>It may have been taken down. If someone sent you this link, ask them about it.</p>', 404);
const refused = () => page('That didn’t work', '<p>Please <a href="/">go back to your courses</a> and try again.</p>', 403);
const notFound = () => page('Page not found', '<p><a href="/">Go to your courses</a></p>', 404);
const askForm = (problem = '') => page('Ask for a new link', `${problem ? `<p>${problem}</p>` : ''}<p>Type the email address the business has for you. If it’s on their records, they can send a new link to it.</p><form method="post"><label>Email address<input type="email" name="email" required maxlength="254" autocomplete="email"></label><button>Ask</button></form>`, problem ? 400 : 200);
const goTo = (path: string, headers: Record<string, string> = {}) => new Response(null, { status: 303, headers: { Location: path, 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', ...headers } });
const cookie = (value: string, seconds: number) => ({ 'Set-Cookie': `${MEMBERS_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}` });

/** `<member>.<secret>`, from a link or a cookie. */
function pass(value: string): { member: string; secret: string } | null {
  const [member, secret, extra] = value.split('.');
  return PORTAL_ID.test(member) && PORTAL_SECRET.test(secret || '') && extra === undefined ? { member, secret } : null;
}
function cookiePass(request: Request) {
  const mine = (request.headers.get('cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${MEMBERS_COOKIE}=`));
  return mine ? pass(mine.slice(MEMBERS_COOKIE.length + 1)) : null;
}
function findRoute(request: Request): { name: RouteName; parts: string[] } | null {
  const { pathname } = new URL(request.url), method = request.method === 'HEAD' ? 'GET' : request.method;
  for (const name of Object.keys(ROUTES) as RouteName[]) {
    const m = ROUTES[name].method === method && ROUTES[name].path.exec(pathname);
    if (m) return { name, parts: m.slice(1) };
  }
  return null;
}

/** `send` passes one command to one object: a member's, the shelf, a course's files or the inbox. A file comes back as bytes. */
export async function handleMembersRequest(request: Request, env: MembersEnv, send: (object: string, command: Command, bytes?: Uint8Array<ArrayBuffer>) => Promise<unknown>): Promise<Response> {
  const url = new URL(request.url), api = url.pathname.startsWith('/api/');
  if ((env.PUBLISH_TOKEN || '').length < 32) return json({ error: 'The members’ area is not configured.' }, 503);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') return page('Use https', '<p>This page only works at an address starting with https.</p>', 400);
  // The browser's question before Biscuit sends the token. It never carries the token itself.
  if (api && request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (api && !timingSafeEqualStr(request.headers.get('authorization') || '', `Bearer ${env.PUBLISH_TOKEN}`)) return json({ error: 'Unauthorised.' }, 401);
  const route = findRoute(request);
  if (!route) return api ? json({ error: 'Not found.' }, 404) : notFound();
  // Forms must come from this exact address. A neighbour on workers.dev counts as the same site, so SameSite isn't enough.
  // Stripe isn't a browser: what it sends is signed instead.
  if (request.method === 'POST' && ROUTES[route.name].who !== 'stripe' && request.headers.get('origin') !== url.origin) return refused();
  const ask = <K extends Name>(object: string, name: K, about: Commands[K][0], bytes?: Uint8Array<ArrayBuffer>) => send(object, { do: name, ...about } as Command, bytes) as Promise<Commands[K][1]>;
  try {
    if (route.name === 'stripe') return await fromStripe(request, env, ask);
    return await (api ? forBiscuit(request, env, route, ask) : forPeople(request, env, route, ask));
  } catch {
    // The day's free allowance has run out, or Cloudflare has a problem. Nobody's let in on a maybe.
    return api ? json({ error: 'The members’ area can’t answer right now. Try again later.' }, 503) : page('Please try again later', '<p>We can’t open this right now. Nothing’s been lost.</p>', 503);
  }
}
type Ask = <K extends Name>(object: string, name: K, about: Commands[K][0], bytes?: Uint8Array<ArrayBuffer>) => Promise<Commands[K][1]>;
type Route = { name: RouteName; parts: string[] };

async function forPeople(request: Request, env: MembersEnv, { name, parts }: Route, ask: Ask): Promise<Response> {
  if (name === 'newLink') return askForm();
  if (name === 'askLink') {
    const email = oneLine(new URLSearchParams((await read(request, MAX_FORM)) || '').get('email'), 255);
    if (email.length > 254 || !EMAIL.test(email)) return askForm('That isn’t an email address.');
    const id = newPortalId();
    if (!(await ask(INBOX, 'inboxAsk', { id, body: await lockAsk(env.PUBLISH_TOKEN, id, { email, at: Date.now() }), who: await addressHash(request, env.PUBLISH_TOKEN) }))) return page('Please wait', '<p>That’s a lot of requests. Try again in 10 minutes, or contact the business.</p>', 429);
    // The same whoever it is. Only a person at the business finds out whether they have that address.
    return page('Thank you', '<p>If that address is on the business’s records, they can send a new link to it. Someone has to do that by hand, so it may take a while.</p>');
  }
  if (name === 'link' || name === 'useLink') {
    const p = pass(parts[0]);
    if (!p) return deadLink();
    const check = await secretCheck(p.secret, 'link');
    // Opening it uses nothing up, because email scanners open links too.
    if (name === 'link') return (await ask(p.member, 'link', { check })) ? page('Open your courses', '<p>This signs you in on this device. The link then stops working.</p><p>Only do this on a device that’s yours.</p><form method="post"><button>Sign in on this device</button></form>') : deadLink();
    const mine = newPortalSecret();
    if (!(await ask(p.member, 'enter', { check, device: await secretCheck(mine, 'device') }))) return deadLink();
    return goTo('/', cookie(`${p.member}.${mine}`, DEVICE_LIFE / 1000));
  }

  // From here on, who it is comes from the cookie and nothing else.
  const me = cookiePass(request);
  if (name === 'bought') {
    // Stripe sends people here. It proves nothing, because anyone can type it: only Stripe's own message lets anybody in.
    if (me && (await ask(me.member, 'device', { check: await secretCheck(me.secret, 'device') }))) return goTo('/');
    return page('Thank you', '<p>If you’ve just paid, the business will email you a link to your course. If you still have the browser you ordered in, <a href="/">open your courses there</a>.</p>');
  }
  if (name === 'buy' || name === 'order') return buying(request, env, name, parts[0], me, ask);
  if (!me) return signedOut();
  const check = await secretCheck(me.secret, 'device');
  const sent = async () => new URLSearchParams((await read(request, MAX_FORM)) || '').get('token') || '';

  if (name === 'home') {
    const grants = await ask(me.member, 'mine', { check });
    if (!grants) return signedOut();
    const mine = (await ask(me.member, 'orders', { check })) ?? [], orders = ordersHtml(await Promise.all(mine.map(async (o) => ({ ...o, token: await formToken(me.secret, `refund|${o.id}`) }))), Date.now());
    const about = grants.length ? await ask(SHELF, 'shelfAbout', { ids: grants.map((g) => g.course) }) : [];
    const out = `<form method="post" action="/sign-out"><input type="hidden" name="token" value="${await formToken(me.secret, 'sign-out')}"><button>Sign out on this device</button></form>`;
    return page('Your courses', memberHome(grants.flatMap((g, i) => { const c = about[i]; return c ? [{ ...g, ...c, id: g.course }] : []; }), out, orders));
  }
  if (name === 'signOut') {
    const device = await ask(me.member, 'device', { check });
    if (!device) return signedOut();
    if (!timingSafeEqualStr(await sent(), await formToken(me.secret, 'sign-out'))) return refused();
    await ask(me.member, 'removeAccess', { id: device });
    return page('You’re signed out', '<p>To come back, ask the business for a new link.</p>', 200, cookie('', 0));
  }

  if (name === 'pay' || name === 'askBack') {
    const mine = await ask(me.member, 'orders', { check });
    if (!mine) return signedOut();
    const o = mine.find((x) => x.id === parts[0]);
    if (!o) return nothing();
    if (name === 'pay') return o.paid ? goTo('/') : page('Check it, then pay', payHtml(o, `${me.member}${o.id}`));
    if (!timingSafeEqualStr(await sent(), await formToken(me.secret, `refund|${o.id}`))) return refused();
    if (!(await ask(me.member, 'askBack', { check, id: o.id }))) return page('That can’t be done here', `<p>You may have asked already, or it’s too late. <a href="/">See your order</a>, or contact ${esc(o.business)}.</p>`, 409);
    await ask(INBOX, 'money', { id: newPortalId(), kind: 'sold', body: me.member });
    return page('You’ve asked for your money back', `<p>${esc(o.business)} will refund it to the card you paid with, and the course closes when they do. They’ll email you to say they’ve seen this.</p><p><a href="/">Go back to your courses</a></p>`);
  }

  const [id, lessonId, wanted] = parts;
  /** The one way into a course. Its own storage says yes before the course is looked for. */
  const opened = async (): Promise<{ done: string[]; course: CourseAbout } | Response> => {
    // Asked even for nonsense, so somebody who isn't signed in gets one answer whatever they type.
    const yes = await ask(me.member, 'may', { check, course: id });
    if (yes === 'signed out') return signedOut();
    if (!yes) return nothing();
    const [course] = await ask(SHELF, 'shelfAbout', { ids: [id] });
    return course ? { done: yes.done, course } : nothing();
  };
  const got = await opened();
  if (got instanceof Response) return got;
  const { done, course } = got;
  if (name === 'course') return page(course.title, courseHtml(id, course, done));
  if (name === 'certificate' || name === 'makeCertificate') {
    if (!course.certificate) return nothing();
    if (!course.lessons.every((l) => done.includes(l.id))) return page('Not yet', `<p>There’s a certificate when you’ve finished every lesson. <a href="/c/${id}">Go back to the course</a>.</p>`, 403);
    if (name === 'certificate') return page('Your certificate', certificateForm(id));
    const who = oneLine(new URLSearchParams((await read(request, MAX_FORM)) || '').get('name'), 101), s = sayer(course.place);
    if (!who || who.length > 100) return page('Your certificate', certificateForm(id, 'Type your name.'), 400);
    return page('Your certificate', `<p class="noprint"><a href="/c/${id}">Back to the course</a>. To keep it, print it or save it as a PDF from your browser.</p>${certificateBody({ name: who, title: course.title, business: course.business, on: s.date(s.day(Date.now())) })}`);
  }
  if (!course.lessons.some((l) => l.id === lessonId)) return nothing();
  if (!lessonOpens(course, done, lessonId)) return page('Not yet', `<p>Finish the lessons before this one first. <a href="/c/${id}">Go back to the course</a>.</p>`, 403);
  const form = `finish|${id}|${lessonId}`, asking = `ask|${id}|${lessonId}`;
  if (name === 'question') {
    const f = new URLSearchParams((await read(request, MAX_ASK)) || ''), text = long(f.get('text'), MAX_QUESTION), back = `<p><a href="/c/${id}/${lessonId}">Go back to the lesson</a></p>`;
    if (!timingSafeEqualStr(f.get('token') || '', await formToken(me.secret, asking))) return refused();
    if (!text) return page('That was empty', `<p>Type your question first.</p>${back}`, 400);
    if (!(await ask(INBOX, 'allow', { who: `ask|${me.member}`, most: QUESTIONS_EACH }))) return page('Please wait', `<p>That’s a lot of questions. Try again in 10 minutes.</p>${back}`, 429);
    const q = newPortalId();
    await ask(INBOX, 'money', { id: q, kind: 'question', body: JSON.stringify({ member: me.member, course: id, lesson: lessonId, text: await lockAsk(env.PUBLISH_TOKEN, q, { text, at: Date.now() }) }) });
    return page('Your question’s been sent', `<p>${esc(course.business)} will answer by email.</p>${back}`);
  }
  // Marked here, because the page is never told the answer.
  let wrong: number | undefined;
  if (name === 'finish') {
    const f = new URLSearchParams((await read(request, MAX_FORM)) || '');
    if (!timingSafeEqualStr(f.get('token') || '', await formToken(me.secret, form))) return refused();
    const q = done.includes(lessonId) ? undefined : (await ask(SHELF, 'shelfLesson', { course: id, id: lessonId }))?.check, said = /^\d$/.test(f.get('answer') || '') ? Number(f.get('answer')) : -1;
    if (q && said !== q.answer) wrong = said;
    else {
      const lessons = course.lessons.map((l) => l.id);
      if (!(await ask(me.member, 'finish', { check, course: id, lesson: lessonId, lessons }))) return nothing();
      return goTo(q ? `/c/${id}/${lessonId}` : `/c/${id}`);
    }
  }
  const l = await ask(SHELF, 'shelfLesson', { course: id, id: lessonId });
  if (!l) return nothing();
  if (name === 'file') {
    // Only one that's in this lesson, which they've already been let into.
    const pic = l.pic?.id === wanted, f = l.files?.find((x) => x.id === wanted), bytes = pic || f ? await ask(filesOf(id), 'fileGet', { id: wanted }) : null;
    if (!bytes) return nothing();
    const show = pic && isJpeg(bytes);
    return new Response(bytes, { headers: { 'Content-Type': show ? 'image/jpeg' : 'application/octet-stream', 'Content-Disposition': show ? 'inline' : download(f?.name ?? 'picture.jpg'), 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow', 'Strict-Transport-Security': 'max-age=31536000' } });
  }
  return page(l.title, lessonHtml(id, course, l, done, { token: await formToken(me.secret, form), ask: await formToken(me.secret, asking), wrong }), wrong === undefined ? 200 : 400, {}, undefined, !!l.pic);
}

/** What's in a course, and an order for it. An order opens nothing: that takes Stripe's word (fromStripe). */
async function buying(request: Request, env: MembersEnv, name: 'buy' | 'order', id: string, me: { member: string; secret: string } | null, ask: Ask): Promise<Response> {
  const [c] = PORTAL_ID.test(id) ? await ask(SHELF, 'shelfAbout', { ids: [id] }) : [];
  if (!c?.sale || !env.STRIPE_WEBHOOK_SECRET) return notSold();
  const about = c as CourseAbout & { sale: CourseSale }, ref = await saleRef(about);
  if (name === 'buy') return page(c.title, buyHtml(about, ref));
  const f = new URLSearchParams((await read(request, MAX_FORM)) || ''), who = { name: oneLine(f.get('name'), 101), email: oneLine(f.get('email'), 255) };
  const again = (problem: string) => page(c.title, buyHtml(about, ref, problem, who), 400);
  if (!who.name || who.name.length > 100) return again('Type your name.');
  if (who.email.length > 254 || !EMAIL.test(who.email)) return again('Check your email address.');
  if (f.get('home') !== '1') return again('This is only for sale to people who are 18 or over and live in the same country as the business.');
  if (f.get('start') !== '1') return again('Tick the box to say you want to start straight away. Without that, the law makes us wait 14 days.');
  if (f.get('shown') !== ref) return again('Something about this has changed since you opened it. Check it again before you go on.');
  if (!(await ask(INBOX, 'allow', { who: `buy|${await addressHash(request, env.PUBLISH_TOKEN)}`, most: BUYS_EACH }))) return page('Please wait', '<p>That’s a lot of orders. Try again in 10 minutes, or contact the business.</p>', 429);
  const orderId = newPortalId(), { sale } = about;
  const order: NewOrder = { id: orderId, course: id, title: c.title, business: c.business, price: sale.price, currency: sale.currency, vat: sale.vat, days: sale.days, place: c.place, pay: sale.pay, test: payPage(sale.pay) === 'test', agreed: agreement(c.business), who: await lockAsk(env.PUBLISH_TOKEN, orderId, who) };
  if (me) {
    const r = await ask(me.member, 'order', { check: await secretCheck(me.secret, 'device'), device: null, order });
    if (r === 'have') return page('You already have this', '<p>You have this course for good, so there’s nothing to buy. <a href="/">Open your courses</a>.</p>', 409);
    if (r === 'full') return page('Please wait', '<p>You have a lot of orders that haven’t been paid for. Pay for one of those, or try again tomorrow. <a href="/">See your orders</a>.</p>', 409);
    if (r === 'made') return goTo(`/pay/${orderId}`);
  }
  // Somebody new. This browser is signed in as them, with nothing it can open.
  const member = newPortalId(), secret = newPortalSecret();
  if ((await ask(member, 'order', { check: await secretCheck(secret, 'device'), device: newPortalId(), order })) !== 'made') throw new Error('No order');
  return goTo(`/pay/${orderId}`, cookie(`${member}.${secret}`, DEVICE_LIFE / 1000));
}

/** Writes down a payment, once. The order it's for decides what it opens. Money that fits no order is listed for the business to send back. */
async function settle(ref: string, course: string, paid: CoursePaid, ask: Ask): Promise<'in' | 'had' | 'loose'> {
  const [, member, order] = ORDER_REF.exec(ref) ?? [], r = member ? await ask(member, 'settle', { id: order, course, paid }) : 'loose';
  // Said again if it's heard about again, in case the last time stopped half way.
  await ask(INBOX, 'money', { id: await paidId(paid.id), kind: r === 'loose' ? 'loose' : 'sold', body: r === 'loose' ? JSON.stringify({ ...paid, course }) : member });
  return r;
}
/** Stripe sends this again until it's told it arrived, so any fault here has to be an error. Payments for anything else are none of its business. */
async function fromStripe(request: Request, env: MembersEnv, ask: Ask): Promise<Response> {
  if (!env.STRIPE_WEBHOOK_SECRET) return json({ error: 'This members’ area has no Stripe signing secret.' }, 503);
  const text = await read(request, MAX_STRIPE);
  if (text === null) return json({ error: 'Too large.' }, 413);
  if (!(await verifySignature(env.STRIPE_WEBHOOK_SECRET, text, request.headers.get('stripe-signature'), Math.floor(Date.now() / 1000))).ok) return json({ error: 'Not signed by Stripe.' }, 401);
  let ev: any;
  try { ev = JSON.parse(text); } catch { return json({ error: 'That couldn’t be read.' }, 400); }
  const s = ev?.data?.object, course = String(s?.metadata?.course ?? '');
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(ev?.type) || s?.payment_status !== 'paid' || !PORTAL_ID.test(course)) return json({ ignored: true });
  const paid = readCoursePaid({ id: s.id, pi: s.payment_intent, amount: s.amount_total, currency: s.currency, at: (Number(ev.created) || 0) * 1000, country: s.customer_details?.address?.country });
  return paid ? json({ settled: await settle(String(s.client_reference_id ?? ''), course, paid, ask) }) : json({ ignored: true });
}

async function forBiscuit(request: Request, env: MembersEnv, { name, parts }: Route, ask: Ask): Promise<Response> {
  const [id, second] = parts, none = () => json({ error: 'Not found.' }, 404), bad = (error = 'Not valid.') => json({ error }, 400);
  if (!parts.every((p) => PORTAL_ID.test(p))) return none();
  const body = async (max: number): Promise<{ v: any } | Response> => {
    const text = await read(request, max);
    if (text === null) return json({ error: 'Too large.' }, 413);
    try { return { v: JSON.parse(text) }; } catch { return bad(); }
  };
  switch (name) {
    case 'courses': return json({ courses: await ask(SHELF, 'shelfList', {}) });
    case 'putCourse': {
      const b = await body(MAX_COURSE);
      if (b instanceof Response) return b;
      const { course, problems } = cleanCourse(b.v);
      if (problems.length) return bad(problems.join(' '));
      if (course.sale && !course.sale.pay) return bad('Its payment page is missing, or isn’t one this members’ area can use.');
      if (course.sale && !env.STRIPE_WEBHOOK_SECRET) return json({ error: 'Your members’ area can’t hear from Stripe yet, so nobody’s payment would be noticed.' }, 409);
      const need = filesIn(course), have = need.length ? await ask(filesOf(id), 'filesList', {}) : [];
      if (!need.every((f) => have.includes(f))) return json({ error: 'Some of its pictures or files haven’t arrived. Publish it again.' }, 409);
      const print = await coursePrint(course);
      return (await ask(SHELF, 'shelfPut', { id, course, print })) ? json({ published: true, print }) : json({ error: 'There’s no more room for courses. Take one down first.' }, 409);
    }
    // Nobody can open it before its files go.
    case 'dropCourse': await ask(SHELF, 'shelfDrop', { id }); await ask(filesOf(id), 'filesGone', {}); return json({ removed: true });
    case 'files': return json({ files: await ask(filesOf(id), 'filesList', {}) });
    case 'putFile': {
      const b = await readBytes(request, MAX_COURSE_FILE);
      if (!b) return json({ error: 'A file can be up to 5 MB.' }, 413);
      if (!b.length || (await fileId(b)) !== second) return bad('That file didn’t arrive whole. Try again.');
      // Room for the new version of a course beside the one that's up.
      return (await ask(filesOf(id), 'filePut', { id: second, most: MAX_FILES * 2 }, b)) ? json({ kept: true }) : json({ error: 'There’s no more room for files in that course.' }, 409);
    }
    case 'dropFile': await ask(filesOf(id), 'fileDrop', { id: second }); return json({ removed: true });
    case 'questions': return json({ items: await ask(INBOX, 'questions', {}) });
    case 'doneQuestion': await ask(INBOX, 'inboxDone', { id }); return json({ done: true });
    case 'member': return json(await ask(id, 'about', {}));
    case 'removeMember': await ask(id, 'removeMember', {}); return json({ removed: true });
    case 'addLink': {
      const b = await body(MAX_SMALL);
      if (b instanceof Response) return b;
      if (!PORTAL_SECRET.test(String(b.v?.check))) return bad();
      const r = await ask(id, 'addLink', { id: second, check: String(b.v.check) });
      return r === 'added' ? json({ added: true }) : json({ error: r === 'full' ? 'They have as many devices and unused links as they can. Remove one first.' : 'That link is already there.' }, 409);
    }
    case 'removeAccess': await ask(id, 'removeAccess', { id: second }); return json({ removed: true });
    case 'grant': {
      const b = await body(MAX_SMALL);
      if (b instanceof Response) return b;
      const until = b.v?.until;
      // Left out isn't the same as for good: a mistake mustn't give somebody a course for ever.
      if (until !== null && !(Number.isSafeInteger(until) && until > 0)) return bad('Say until when, or null for good.');
      return (await ask(id, 'grant', { course: second, until })) ? json({ granted: true }) : json({ error: 'They have as many courses as they can.' }, 409);
    }
    case 'endGrant': await ask(id, 'end', { course: second }); return json({ ended: true });
    case 'ready': return json({ ready: !!env.STRIPE_WEBHOOK_SECRET });
    case 'tellPaid': {
      // Stripe couldn't reach this, so Biscuit asked it. The same rules decide what it opens.
      const b = await body(MAX_SMALL);
      if (b instanceof Response) return b;
      const paid = readCoursePaid(b.v?.paid), course = String(b.v?.course ?? '');
      return paid && PORTAL_ID.test(course) ? json({ settled: await settle(String(b.v.ref ?? ''), course, paid, ask) }) : bad();
    }
    case 'markOrder': {
      const b = await body(MAX_SMALL);
      if (b instanceof Response) return b;
      return ORDER_MARKS.includes(b.v?.mark) ? json({ first: await ask(id, 'mark', { id: second, mark: b.v.mark }) }) : bad();
    }
    case 'sales': return json({ items: await ask(INBOX, 'sales', {}) });
    case 'doneSale': await ask(INBOX, 'inboxDone', { id }); return json({ done: true });
    case 'inbox': return json({ items: await ask(INBOX, 'inbox', {}) });
    case 'doneInbox': await ask(INBOX, 'inboxDone', { id }); return json({ done: true });
    default: return none();
  }
}
