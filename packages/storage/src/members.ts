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

import { CORS, json, timingSafeEqualStr } from './edgeWorkerRelay';
import { cleanCourse, courseHtml, coursePrint, lessonHtml, lessonOpens, memberHome, type CustomerCourse, type CustomerLesson } from './memberCourse';
import { MemberStore, SHELF, ShelfStore, type CourseAbout, type Grant, type MemberAccess } from './membersStore';
import { formToken, lockAsk, newPortalId, newPortalSecret, PORTAL_ID, PORTAL_SECRET, secretCheck, type Locked } from './portalKeys';
import { DEVICE_LIFE, INBOX, InboxStore, type InboxItem } from './portalStore';
import { addressHash, oneLine, page, read } from './privatePage';

export const MEMBERS_COOKIE = '__Host-members';
const MAX_FORM = 4 * 1024, MAX_SMALL = 1024, MAX_COURSE = 2 * 1024 * 1024;
const ID = '([^/]+)';

/** `biscuit` needs the publishing token, `link` an unused link, `device` the cookie, and `anyone` nothing. */
export const ROUTES = {
  home: { method: 'GET', path: /^\/$/, who: 'device' },
  course: { method: 'GET', path: new RegExp(`^/c/${ID}$`), who: 'device' },
  lesson: { method: 'GET', path: new RegExp(`^/c/${ID}/${ID}$`), who: 'device' },
  finish: { method: 'POST', path: new RegExp(`^/c/${ID}/${ID}$`), who: 'device' },
  signOut: { method: 'POST', path: /^\/sign-out$/, who: 'device' },
  newLink: { method: 'GET', path: /^\/new-link$/, who: 'anyone' },
  askLink: { method: 'POST', path: /^\/new-link$/, who: 'anyone' },
  link: { method: 'GET', path: new RegExp(`^/in/${ID}$`), who: 'link' },
  useLink: { method: 'POST', path: new RegExp(`^/in/${ID}$`), who: 'link' },
  courses: { method: 'GET', path: /^\/api\/courses$/, who: 'biscuit' },
  putCourse: { method: 'PUT', path: new RegExp(`^/api/courses/${ID}$`), who: 'biscuit' },
  dropCourse: { method: 'DELETE', path: new RegExp(`^/api/courses/${ID}$`), who: 'biscuit' },
  member: { method: 'GET', path: new RegExp(`^/api/members/${ID}$`), who: 'biscuit' },
  removeMember: { method: 'DELETE', path: new RegExp(`^/api/members/${ID}$`), who: 'biscuit' },
  addLink: { method: 'PUT', path: new RegExp(`^/api/members/${ID}/access/${ID}$`), who: 'biscuit' },
  removeAccess: { method: 'DELETE', path: new RegExp(`^/api/members/${ID}/access/${ID}$`), who: 'biscuit' },
  grant: { method: 'PUT', path: new RegExp(`^/api/members/${ID}/courses/${ID}$`), who: 'biscuit' },
  endGrant: { method: 'DELETE', path: new RegExp(`^/api/members/${ID}/courses/${ID}$`), who: 'biscuit' },
  inbox: { method: 'GET', path: /^\/api\/inbox$/, who: 'biscuit' },
  doneInbox: { method: 'DELETE', path: new RegExp(`^/api/inbox/${ID}$`), who: 'biscuit' },
} as const satisfies Record<string, { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: RegExp; who: 'device' | 'link' | 'biscuit' | 'anyone' }>;
export type RouteName = keyof typeof ROUTES;

export interface MembersEnv {
  /** Biscuit sends this to publish, and to say who can open what. */
  PUBLISH_TOKEN: string;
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
  about: [object, { access: MemberAccess[]; courses: Grant[] }];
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
}
type Name = keyof Commands;
export type Command = { [K in Name]: { do: K } & Commands[K][0] }[Name];
/** An object holds one member, the shelf or the inbox, and never more than one. */
export interface MembersDesk { member: MemberStore; shelf: ShelfStore; inbox: InboxStore }

export async function runCommand(c: Command, { member, shelf, inbox }: MembersDesk): Promise<unknown> {
  switch (c.do) {
    case 'mine': return member.mine(c.check);
    case 'may': return member.may(c.check, c.course);
    case 'finish': return member.markDone(c.check, c.course, c.lesson, c.lessons);
    case 'device': return member.device(c.check);
    case 'link': return member.link(c.check);
    case 'enter': return member.enter(c.check, c.device);
    case 'about': return { access: member.access(), courses: member.grants() };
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
    case 'inbox': return inbox.items();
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

/** `send` passes one command to one object: a member's, the shelf or the inbox. */
export async function handleMembersRequest(request: Request, env: MembersEnv, send: (object: string, command: Command) => Promise<unknown>): Promise<Response> {
  const url = new URL(request.url), api = url.pathname.startsWith('/api/');
  if ((env.PUBLISH_TOKEN || '').length < 32) return json({ error: 'The members’ area is not configured.' }, 503);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') return page('Use https', '<p>This page only works at an address starting with https.</p>', 400);
  // The browser's question before Biscuit sends the token. It never carries the token itself.
  if (api && request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (api && !timingSafeEqualStr(request.headers.get('authorization') || '', `Bearer ${env.PUBLISH_TOKEN}`)) return json({ error: 'Unauthorised.' }, 401);
  const route = findRoute(request);
  if (!route) return api ? json({ error: 'Not found.' }, 404) : notFound();
  // Forms must come from this exact address. A neighbour on workers.dev counts as the same site, so SameSite isn't enough.
  if (request.method === 'POST' && request.headers.get('origin') !== url.origin) return refused();
  const ask = <K extends Name>(object: string, name: K, about: Commands[K][0]) => send(object, { do: name, ...about } as Command) as Promise<Commands[K][1]>;
  try {
    return await (api ? forBiscuit(request, route, ask) : forPeople(request, env, route, ask));
  } catch {
    // The day's free allowance has run out, or Cloudflare has a problem. Nobody's let in on a maybe.
    return api ? json({ error: 'The members’ area can’t answer right now. Try again later.' }, 503) : page('Please try again later', '<p>We can’t open this right now. Nothing’s been lost.</p>', 503);
  }
}
type Ask = <K extends Name>(object: string, name: K, about: Commands[K][0]) => Promise<Commands[K][1]>;
type Route = { name: RouteName; parts: string[] };

async function forPeople(request: Request, env: MembersEnv, { name, parts }: Route, ask: Ask): Promise<Response> {
  if (name === 'newLink') return askForm();
  if (name === 'askLink') {
    const email = oneLine(new URLSearchParams((await read(request, MAX_FORM)) || '').get('email'), 255);
    if (email.length > 254 || !/^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/.test(email)) return askForm('That isn’t an email address.');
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
  if (!me) return signedOut();
  const check = await secretCheck(me.secret, 'device');
  const sent = async () => new URLSearchParams((await read(request, MAX_FORM)) || '').get('token') || '';

  if (name === 'home') {
    const grants = await ask(me.member, 'mine', { check });
    if (!grants) return signedOut();
    const about = grants.length ? await ask(SHELF, 'shelfAbout', { ids: grants.map((g) => g.course) }) : [];
    const out = `<form method="post" action="/sign-out"><input type="hidden" name="token" value="${await formToken(me.secret, 'sign-out')}"><button>Sign out on this device</button></form>`;
    return page('Your courses', memberHome(grants.flatMap((g, i) => { const c = about[i]; return c ? [{ ...g, ...c, id: g.course }] : []; }), out));
  }
  if (name === 'signOut') {
    const device = await ask(me.member, 'device', { check });
    if (!device) return signedOut();
    if (!timingSafeEqualStr(await sent(), await formToken(me.secret, 'sign-out'))) return refused();
    await ask(me.member, 'removeAccess', { id: device });
    return page('You’re signed out', '<p>To come back, ask the business for a new link.</p>', 200, cookie('', 0));
  }

  const [id, lessonId] = parts;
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
  if (!course.lessons.some((l) => l.id === lessonId)) return nothing();
  if (!lessonOpens(course, done, lessonId)) return page('Not yet', `<p>Finish the lessons before this one first. <a href="/c/${id}">Go back to the course</a>.</p>`, 403);
  const form = `finish|${id}|${lessonId}`;
  if (name === 'finish') {
    if (!timingSafeEqualStr(await sent(), await formToken(me.secret, form))) return refused();
    const lessons = course.lessons.map((l) => l.id);
    if (!(await ask(me.member, 'finish', { check, course: id, lesson: lessonId, lessons }))) return nothing();
    return goTo(`/c/${id}`);
  }
  const l = await ask(SHELF, 'shelfLesson', { course: id, id: lessonId });
  return l ? page(l.title, lessonHtml(id, course, l, done, await formToken(me.secret, form))) : nothing();
}

async function forBiscuit(request: Request, { name, parts }: Route, ask: Ask): Promise<Response> {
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
      const print = await coursePrint(course);
      return (await ask(SHELF, 'shelfPut', { id, course, print })) ? json({ published: true, print }) : json({ error: 'There’s no more room for courses. Take one down first.' }, 409);
    }
    case 'dropCourse': await ask(SHELF, 'shelfDrop', { id }); return json({ removed: true });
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
    case 'inbox': return json({ items: await ask(INBOX, 'inbox', {}) });
    case 'doneInbox': await ask(INBOX, 'inboxDone', { id }); return json({ done: true });
    default: return none();
  }
}
