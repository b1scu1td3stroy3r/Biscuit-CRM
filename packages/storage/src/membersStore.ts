// packages/storage/src/membersStore.ts
//
// What the members' area keeps (docs/customer-courses.md), in Durable Objects.
//
// Each member has one of their own: how they get in, which courses they can open
// and until when, and which lessons they've done. No name or email is kept with it.
// The courses are in another, the shelf, which knows nothing about members.
//
// `may` is the only thing that says whether somebody can open a course.
//
// Looking up an ID that was never used must leave nothing behind, so tables are
// made on first write and not when the object starts.

import { DEVICE_IDLE, DEVICE_LIFE, LINK_LIFE, MAX_ACCESS, type PortalStorage } from './portalStore';
import { ORDER_LIFE, canAskBack, type CoursePaid, type MyOrder } from './courseSale';
import type { CustomerCourse, CustomerLesson } from './memberCourse';
import type { Locked } from './portalKeys';

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Kept this long after they can't open anything any more, in case they come back. */
export const MEMBER_KEEP = 90 * DAY;
/** Courses one member can have. */
export const MAX_GRANTS = 50;
export const MAX_COURSES = 50;

/** Unpaid orders are kept this long, in case the money turns up late. */
const ORDER_KEEP = 3 * DAY, MAX_ORDERS = 20;

export interface MemberAccess { id: string; made: number; entered: number | null; seen: number | null }
/** `until` is null for good. */
export interface Grant { course: string; until: number | null; done: string[] }

/** An order as it's made. `who` is the buyer's name and email, locked for Biscuit. */
export type NewOrder = Pick<MyOrder, 'id' | 'course' | 'title' | 'business' | 'price' | 'currency' | 'vat' | 'days' | 'place' | 'pay'> & { test: boolean; agreed: string; who: Locked };
/** What Biscuit is told about one that's been paid for. */
export interface SoldOrder { id: string; course: string; title: string; price: number; currency: string; vat: boolean; days: number | null; agreed: string; who: Locked | null; made: number; paid: CoursePaid; sent: number | null; refund: number | null; refunded: boolean; twice: boolean }
/** Things Biscuit has done about an order. `taken`: it has the buyer's name, which goes from here. `seen`: it knows they want their money back. */
export type OrderMark = 'taken' | 'sent' | 'seen' | 'refunded';
export const ORDER_MARKS: readonly OrderMark[] = ['taken', 'sent', 'seen', 'refunded'];

const LIVE = '((entered IS NULL AND made > ?) OR (entered IS NOT NULL AND entered > ? AND seen > ?))';

export class MemberStore {
  constructor(private storage: PortalStorage, private now: () => number = Date.now) {}

  private run(query: string, ...values: unknown[]) { return this.storage.sql.exec(query, ...values).toArray(); }
  private live() { const t = this.now(); return [t - LINK_LIFE, t - DEVICE_LIFE, t - DEVICE_IDLE]; }
  private used() { return this.run("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'access'").length > 0; }
  private async begin() {
    this.run('CREATE TABLE IF NOT EXISTS access (id TEXT PRIMARY KEY, secret TEXT NOT NULL UNIQUE, made INTEGER NOT NULL, entered INTEGER, seen INTEGER)');
    this.run('CREATE TABLE IF NOT EXISTS grants (course TEXT PRIMARY KEY, until INTEGER)');
    this.run('CREATE TABLE IF NOT EXISTS done (course TEXT NOT NULL, lesson TEXT NOT NULL, PRIMARY KEY (course, lesson))');
    if ((await this.storage.getAlarm()) === null) await this.storage.setAlarm(this.now() + DAY);
  }

  // ---- getting in ----

  /** Adds a link. An ID or check that's already here is refused, so nothing can be written over. */
  async addLink(id: string, check: string): Promise<'added' | 'taken' | 'full'> {
    await this.begin();
    this.run(`DELETE FROM access WHERE NOT ${LIVE}`, ...this.live());
    if (this.run('SELECT id FROM access WHERE id = ? OR secret = ?', id, check).length) return 'taken';
    if (this.run('SELECT id FROM access').length >= MAX_ACCESS) return 'full';
    this.run('INSERT INTO access (id, secret, made) VALUES (?, ?, ?)', id, check, this.now());
    return 'added';
  }
  access(): MemberAccess[] { return this.used() ? (this.run(`SELECT id, made, entered, seen FROM access WHERE ${LIVE} ORDER BY made, id`, ...this.live()) as unknown as MemberAccess[]) : []; }
  removeAccess(id: string) { if (this.used()) this.run('DELETE FROM access WHERE id = ?', id); }
  link(check: string): string | null {
    const [row] = this.used() ? this.run(`SELECT id FROM access WHERE secret = ? AND entered IS NULL AND ${LIVE}`, check, ...this.live()) : [];
    return row ? String(row.id) : null;
  }
  /** A signed-in device. Its last visit is noted at most once an hour. */
  device(check: string): string | null {
    const [row] = this.used() ? this.run(`SELECT id FROM access WHERE secret = ? AND entered IS NOT NULL AND ${LIVE}`, check, ...this.live()) : [];
    if (!row) return null;
    this.run('UPDATE access SET seen = ? WHERE id = ? AND seen < ?', this.now(), row.id, this.now() - HOUR);
    return String(row.id);
  }
  /** Uses a link up. One statement, so of two presses at the same moment only one can win. */
  enter(linkCheck: string, deviceCheck: string): boolean {
    return this.used() && this.run(`UPDATE access SET secret = ?, entered = ?, seen = ? WHERE secret = ? AND entered IS NULL AND ${LIVE} RETURNING id`, deviceCheck, this.now(), this.now(), linkCheck, ...this.live()).length > 0;
  }

  // ---- what they can open ----

  /** Lets them open a course, until a time or for good. Lessons they'd done before are still done. */
  async grant(course: string, until: number | null): Promise<boolean> {
    await this.begin();
    if (!this.run('SELECT course FROM grants WHERE course = ?', course).length && this.run('SELECT course FROM grants').length >= MAX_GRANTS) return false;
    this.run('INSERT INTO grants (course, until) VALUES (?, ?) ON CONFLICT (course) DO UPDATE SET until = excluded.until', course, until);
    return true;
  }
  /** Ends it now. One that ran out earlier keeps its own date. */
  end(course: string) { if (this.used()) this.run('UPDATE grants SET until = ? WHERE course = ? AND (until IS NULL OR until > ?)', this.now(), course, this.now()); }

  /** Whether this device's owner can open this course now. Every page of every course asks here first. */
  may(check: string, course: string): { done: string[] } | 'signed out' | null {
    if (!this.device(check)) return 'signed out';
    if (!this.run('SELECT course FROM grants WHERE course = ? AND (until IS NULL OR until > ?)', course, this.now()).length) return null;
    return { done: this.doneIn(course) };
  }
  /** Everything they can open now, for their front page. */
  mine(check: string): Grant[] | null { return this.device(check) ? this.grants().filter((g) => g.until === null || g.until > this.now()) : null; }
  /** Asks again first: it may have ended since the page was opened. `lessons` is what's in the course now, so ones taken out don't pile up. */
  markDone(check: string, course: string, lesson: string, lessons: string[]): boolean {
    const yes = this.may(check, course);
    if (!yes || yes === 'signed out' || !lessons.includes(lesson)) return false;
    for (const l of this.doneIn(course)) if (!lessons.includes(l)) this.run('DELETE FROM done WHERE course = ? AND lesson = ?', course, l);
    this.run('INSERT OR IGNORE INTO done (course, lesson) VALUES (?, ?)', course, lesson);
    return true;
  }
  private doneIn(course: string) { return this.run('SELECT lesson FROM done WHERE course = ?', course).map((r) => String(r.lesson)); }
  /** For the business, with ones that have ended. */
  grants(): Grant[] { return this.used() ? this.run('SELECT course, until FROM grants ORDER BY course').map((r) => ({ course: String(r.course), until: r.until === null ? null : Number(r.until), done: this.doneIn(String(r.course)) })) : []; }

  // ---- buying ----

  private hasOrders() { return this.run("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'orders'").length > 0; }
  /** Puts an order down. It opens nothing. `device` is for somebody new, who's signed in on the browser they're buying with. */
  async order(check: string, device: string | null, o: NewOrder): Promise<'made' | 'have' | 'signed out' | 'full'> {
    if (device === null) {
      if (!this.device(check)) return 'signed out';
      if (this.run('SELECT course FROM grants WHERE course = ? AND until IS NULL', o.course).length) return 'have';
    } else if (this.used()) return 'signed out'; // a new person's storage is always empty
    await this.begin();
    this.run('CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, course TEXT NOT NULL, about TEXT NOT NULL, who TEXT, made INTEGER NOT NULL, session TEXT UNIQUE, paid TEXT, taken INTEGER, sent INTEGER, seen INTEGER, refund INTEGER, refunded INTEGER, twice INTEGER)');
    this.run('DELETE FROM orders WHERE session IS NULL AND made <= ?', this.now() - ORDER_KEEP);
    if (Number(this.run('SELECT COUNT(*) AS n FROM orders WHERE session IS NULL')[0].n) >= MAX_ORDERS) return 'full';
    if (device !== null) this.run('INSERT INTO access (id, secret, made, entered, seen) VALUES (?, ?, ?, ?, ?)', device, check, this.now(), this.now(), this.now());
    const { id, course, who, ...about } = o;
    this.run('INSERT INTO orders (id, course, about, who, made) VALUES (?, ?, ?, ?, ?)', id, course, JSON.stringify(about), JSON.stringify(who), this.now());
    return 'made';
  }
  /** Stripe says it's been paid. The order says what for, and nothing in the message can change that. Nothing here waits between looking and writing. */
  settle(id: string, course: string, paid: CoursePaid): 'in' | 'had' | 'loose' {
    if (!this.used() || !this.hasOrders()) return 'loose';
    const [r] = this.run('SELECT course, about, session FROM orders WHERE id = ?', id);
    if (r?.session === paid.id) return 'had';
    const about = r ? (JSON.parse(String(r.about)) as NewOrder) : null;
    if (!about || r.session || r.course !== course || about.price !== paid.amount || about.currency !== paid.currency || about.test !== paid.test) return 'loose';
    const [had] = this.run('SELECT until FROM grants WHERE course = ?', course), now = this.now(), forGood = !!had && had.until === null;
    if (!had && this.run('SELECT course FROM grants').length >= MAX_GRANTS) return 'loose';
    this.run('UPDATE orders SET session = ?, paid = ?, twice = ? WHERE id = ?', paid.id, JSON.stringify(paid), forGood ? 1 : null, id);
    // More time goes on the end of what they have.
    if (!forGood) this.run('INSERT INTO grants (course, until) VALUES (?, ?) ON CONFLICT (course) DO UPDATE SET until = excluded.until', course, about.days === null ? null : Math.max(now, Number(had?.until) || 0) + about.days * DAY);
    return 'in';
  }
  private allOrders() { return this.used() && this.hasOrders() ? this.run('SELECT * FROM orders ORDER BY made, id') : []; }
  orders(check: string): MyOrder[] | null {
    if (!this.device(check)) return null;
    return this.allOrders().filter((r) => r.session || Number(r.made) > this.now() - ORDER_LIFE).map((r) => { const { agreed: _, test: __, ...about } = JSON.parse(String(r.about)); return { ...about, id: String(r.id), course: String(r.course), made: Number(r.made), paid: r.paid ? JSON.parse(String(r.paid)).at : null, sent: r.sent === null ? null : Number(r.sent), refund: r.refund === null ? null : Number(r.refund), refunded: !!r.refunded, twice: !!r.twice }; });
  }
  /** They want their money back. False if it's too late, or was never paid. */
  askBack(check: string, id: string): boolean {
    const o = this.orders(check)?.find((x) => x.id === id);
    if (!o || !canAskBack(o, this.now())) return false;
    this.run('UPDATE orders SET refund = ? WHERE id = ? AND refund IS NULL', this.now(), id);
    return true;
  }
  sold(): SoldOrder[] {
    return this.allOrders().filter((r) => r.session).map((r) => { const a = JSON.parse(String(r.about)); return { id: String(r.id), course: String(r.course), title: a.title, price: a.price, currency: a.currency, vat: a.vat, days: a.days, agreed: a.agreed, who: r.who ? JSON.parse(String(r.who)) : null, made: Number(r.made), paid: JSON.parse(String(r.paid)), sent: r.sent === null ? null : Number(r.sent), refund: r.refund === null ? null : Number(r.refund), refunded: !!r.refunded, twice: !!r.twice }; });
  }
  /** True for whoever does it first. That's how one computer, and only one, sends the email. */
  mark(id: string, mark: OrderMark): boolean {
    if (!this.used() || !this.hasOrders()) return false;
    return this.run(`UPDATE orders SET ${mark} = ?${mark === 'taken' ? ', who = NULL' : ''} WHERE id = ? AND session IS NOT NULL AND ${mark} IS NULL RETURNING id`, this.now(), id).length > 0;
  }

  async removeAll(): Promise<void> { if (this.used()) await this.storage.deleteAll(); }
  /** Runs daily while anything is here. */
  async sweep(): Promise<void> {
    if (!this.used()) return;
    this.run(`DELETE FROM access WHERE NOT ${LIVE}`, ...this.live());
    if (this.hasOrders()) this.run('DELETE FROM orders WHERE session IS NULL AND made <= ?', this.now() - ORDER_KEEP);
    // Somebody who never paid isn't kept. A sale Biscuit hasn't heard about always is.
    const orders = this.allOrders(), owed = orders.some((r) => r.session && (!r.taken || (r.refund && !r.refunded))), looked = this.hasOrders() && !orders.length;
    const grants = this.grants(), keep = owed || (grants.length ? grants.some((g) => g.until === null || g.until > this.now() - MEMBER_KEEP) : !looked && this.run('SELECT id FROM access').length > 0);
    if (keep) await this.storage.setAlarm(this.now() + DAY);
    else await this.storage.deleteAll();
  }
}

/** The one object that holds the courses. Not a member's ID: those are 22 characters. */
export const SHELF = 'shelf';

export class ShelfStore {
  constructor(private storage: PortalStorage) {}
  private run(query: string, ...values: unknown[]) { return this.storage.sql.exec(query, ...values).toArray(); }
  private used() { return this.run("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'courses'").length > 0; }

  /** Replaces a course. Nothing here waits, so nobody sees half of one. `print` says exactly what was published. */
  put(id: string, c: CustomerCourse, print: string): boolean {
    this.run('CREATE TABLE IF NOT EXISTS courses (id TEXT PRIMARY KEY, course TEXT NOT NULL, print TEXT NOT NULL)');
    this.run('CREATE TABLE IF NOT EXISTS lessons (course TEXT NOT NULL, id TEXT NOT NULL, lesson TEXT NOT NULL, PRIMARY KEY (course, id))');
    if (!this.run('SELECT id FROM courses WHERE id = ?', id).length && this.run('SELECT id FROM courses').length >= MAX_COURSES) return false;
    const { lessons, ...about } = c;
    this.drop(id);
    this.run('INSERT INTO courses (id, course, print) VALUES (?, ?, ?)', id, JSON.stringify({ ...about, lessons: lessons.map((l) => ({ id: l.id, title: l.title })) }), print);
    for (const l of lessons) this.run('INSERT INTO lessons (course, id, lesson) VALUES (?, ?, ?)', id, l.id, JSON.stringify(l));
    return true;
  }
  drop(id: string) { if (this.used()) { this.run('DELETE FROM courses WHERE id = ?', id); this.run('DELETE FROM lessons WHERE course = ?', id); } }
  list(): { id: string; print: string }[] { return this.used() ? (this.run('SELECT id, print FROM courses ORDER BY id') as unknown as { id: string; print: string }[]) : []; }
  /** What's in it, without what the lessons say. */
  about(id: string): CourseAbout | null { const [r] = this.used() ? this.run('SELECT course FROM courses WHERE id = ?', id) : []; return r ? JSON.parse(String(r.course)) : null; }
  lesson(course: string, id: string): CustomerLesson | null { const [r] = this.used() ? this.run('SELECT lesson FROM lessons WHERE course = ? AND id = ?', course, id) : []; return r ? JSON.parse(String(r.lesson)) : null; }
}
/** The object that holds one course's pictures and files. Nor is this a member's ID. */
export const filesOf = (course: string) => `files.${course}`;
const PART = 1_000_000; // a row can hold 2 MB

/** Files by the fingerprint of what's in them. It knows nothing about who can open them: that's asked before it is. */
export class FileStore {
  constructor(private storage: PortalStorage) {}
  private run(query: string, ...values: unknown[]) { return this.storage.sql.exec(query, ...values).toArray(); }
  private used() { return this.run("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'parts'").length > 0; }
  list(): string[] { return this.used() ? this.run('SELECT DISTINCT id FROM parts ORDER BY id').map((r) => String(r.id)) : []; }
  /** Nothing here waits, so there's never half of one. */
  put(id: string, data: Uint8Array<ArrayBuffer>, most: number): boolean {
    this.run('CREATE TABLE IF NOT EXISTS parts (id TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (id, part))');
    const have = this.list();
    if (have.includes(id)) return true;
    if (have.length >= most) return false;
    for (let i = 0; i * PART < data.length; i++) this.run('INSERT INTO parts (id, part, data) VALUES (?, ?, ?)', id, i, data.slice(i * PART, (i + 1) * PART));
    return true;
  }
  get(id: string): Uint8Array<ArrayBuffer> | null {
    const parts = this.used() ? this.run('SELECT data FROM parts WHERE id = ? ORDER BY part', id).map((r) => new Uint8Array(r.data as ArrayBuffer)) : [];
    if (!parts.length) return null;
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  drop(id: string) { if (this.used()) this.run('DELETE FROM parts WHERE id = ?', id); }
  async removeAll(): Promise<void> { if (this.used()) await this.storage.deleteAll(); }
}
export type CourseAbout = Omit<CustomerCourse, 'lessons'> & { lessons: { id: string; title: string }[] };
