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
import type { CustomerCourse, CustomerLesson } from './memberCourse';

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Kept this long after they can't open anything any more, in case they come back. */
export const MEMBER_KEEP = 90 * DAY;
/** Courses one member can have. */
export const MAX_GRANTS = 50;
export const MAX_COURSES = 50;

export interface MemberAccess { id: string; made: number; entered: number | null; seen: number | null }
/** `until` is null for good. */
export interface Grant { course: string; until: number | null; done: string[] }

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

  async removeAll(): Promise<void> { if (this.used()) await this.storage.deleteAll(); }
  /** Runs daily while anything is here. */
  async sweep(): Promise<void> {
    if (!this.used()) return;
    this.run(`DELETE FROM access WHERE NOT ${LIVE}`, ...this.live());
    const grants = this.grants(), keep = grants.length ? grants.some((g) => g.until === null || g.until > this.now() - MEMBER_KEEP) : this.run('SELECT id FROM access').length > 0;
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
export type CourseAbout = Omit<CustomerCourse, 'lessons'> & { lessons: { id: string; title: string }[] };
