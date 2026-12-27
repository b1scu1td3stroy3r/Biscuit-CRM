// packages/storage/src/portalStore.ts
//
// One customer's part of the portal: their links, their devices and the locked
// copy for each. Every customer has a separate one, in its own Durable Object,
// so there's no shared table that a wrong ID could read from.
//
// Nothing is written until Biscuit has added a link. Looking up an ID that
// was never used must leave nothing behind, so tables are made on first write
// and not when the object starts.

import type { ObjectStorage } from './relayStore';
import type { LinkForPortal, Locked } from './portalKeys';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const LINK_LIFE = 7 * DAY;
/** A device is signed out this long after its last visit, */
export const DEVICE_IDLE = 30 * DAY;
/** and this long after it signed in, however often it's used. */
export const DEVICE_LIFE = 90 * DAY;
/** A copy Biscuit hasn't refreshed for this long is deleted. */
export const COPY_LIFE = 30 * DAY;
/** What a customer sends waits this long for Biscuit to collect it. */
export const SEND_LIFE = 30 * DAY;
/** From one customer, on all their devices together. */
export const SENDS_A_DAY = 20;
/** Unused links and signed-in devices together. */
export const MAX_ACCESS = 5;

export interface PortalStorage extends ObjectStorage { deleteAll(): Promise<void> }
/** What Biscuit is told about each link or device. */
export interface AccessInfo { id: string; made: number; entered: number | null; seen: number | null; copied: number | null }
/** Something a customer sent, locked so that only Biscuit can open it. */
export interface Send { id: string; access: string; body: Locked; at: number }
export interface Access { id: string; key: Locked; copy: Locked | null }

// Never NULL, so NOT works on it: "entered > ?" alone would be NULL for an unused link, and run-out ones would stay.
const LIVE = '((entered IS NULL AND made > ?) OR (entered IS NOT NULL AND entered > ? AND seen > ?))';

export class PortalStore {
  constructor(private storage: PortalStorage, private now: () => number = Date.now) {}

  private run(query: string, ...values: unknown[]) { return this.storage.sql.exec(query, ...values).toArray(); }
  private live() { const t = this.now(); return [t - LINK_LIFE, t - DEVICE_LIFE, t - DEVICE_IDLE]; }
  private has(table: string) { return this.run("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0; }
  private used() { return this.has('access'); }

  /** Adds a link. An ID or check that's already here is refused, so nothing can be written over. */
  async addLink(id: string, link: LinkForPortal): Promise<'added' | 'taken' | 'full'> {
    this.run('CREATE TABLE IF NOT EXISTS access (id TEXT PRIMARY KEY, secret TEXT NOT NULL UNIQUE, key TEXT NOT NULL, made INTEGER NOT NULL, entered INTEGER, seen INTEGER, copy TEXT, copied INTEGER)');
    this.run(`DELETE FROM access WHERE NOT ${LIVE}`, ...this.live());
    if (this.run('SELECT id FROM access WHERE id = ? OR secret = ?', id, link.check).length) return 'taken';
    if (this.run('SELECT id FROM access').length >= MAX_ACCESS) return 'full';
    this.run('INSERT INTO access (id, secret, key, made) VALUES (?, ?, ?, ?)', id, link.check, JSON.stringify(link.key), this.now());
    if ((await this.storage.getAlarm()) === null) await this.storage.setAlarm(this.now() + DAY);
    return 'added';
  }

  list(): AccessInfo[] {
    return this.used() ? (this.run(`SELECT id, made, entered, seen, copied FROM access WHERE ${LIVE} ORDER BY made, id`, ...this.live()) as unknown as AccessInfo[]) : [];
  }

  /** Whether there was a live link or device to put it with. */
  setCopy(id: string, copy: Locked): boolean {
    return this.used() && this.run(`UPDATE access SET copy = ?, copied = ? WHERE id = ? AND ${LIVE} RETURNING id`, JSON.stringify(copy), this.now(), id, ...this.live()).length > 0;
  }

  /** Takes what it sent with it, unless the customer signed out themselves: they still meant what they said. */
  async remove(id: string, keepSends = false): Promise<void> {
    if (!this.used()) return;
    this.run('DELETE FROM access WHERE id = ?', id);
    if (!keepSends) for (const t of ['sends', 'orders']) if (this.has(t)) this.run(`DELETE FROM ${t} WHERE access = ?`, id);
    await this.tidy();
  }
  private async tidy() { if (!this.run('SELECT id FROM access').length && !this.sends().length && !this.orders().length) await this.removeAll(); }

  async removeAll(): Promise<void> { if (this.used()) await this.storage.deleteAll(); }

  private find(check: string, device: boolean): Access | null {
    if (!this.used()) return null;
    const [row] = this.run(`SELECT id, key, copy, copied FROM access WHERE secret = ? AND entered IS ${device ? 'NOT ' : ''}NULL AND ${LIVE}`, check, ...this.live());
    return row ? { id: String(row.id), key: JSON.parse(String(row.key)), copy: row.copy && Number(row.copied) > this.now() - COPY_LIFE ? JSON.parse(String(row.copy)) : null } : null;
  }
  link(check: string) { return this.find(check, false); }

  /** A signed-in device. Its last visit is noted at most once an hour. */
  device(check: string): Access | null {
    const found = this.find(check, true);
    if (found) this.run('UPDATE access SET seen = ? WHERE id = ? AND seen < ?', this.now(), found.id, this.now() - HOUR);
    return found;
  }

  /** Uses a link up. One statement, so of two presses at the same moment only one can win. */
  enter(id: string, linkCheck: string, deviceCheck: string, key: Locked): boolean {
    return this.used() && this.run(`UPDATE access SET secret = ?, key = ?, entered = ?, seen = ? WHERE id = ? AND secret = ? AND entered IS NULL AND ${LIVE} RETURNING id`,
      deviceCheck, JSON.stringify(key), this.now(), this.now(), id, linkCheck, ...this.live()).length > 0;
  }

  private state(key: string): number | null {
    const [row] = this.has('state') ? this.run('SELECT n FROM state WHERE key = ? AND expires > ?', key, this.now()) : [];
    return row ? Number(row.n) : null;
  }
  private setState(key: string, n: number, life: number) { this.run('INSERT INTO state (key, n, expires) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET n = excluded.n, expires = excluded.expires', key, n, this.now() + life); }

  /** Goes up with each thing a device sends, so a form can be used once. */
  turn(access: string): number { return this.state(`turn|${access}`) ?? 0; }
  /** What the customer has already said, for their page. Only yes or no and the quote's random-looking name are kept. */
  said(ref: string): 'yes' | 'no' | null { const n = this.state(`quote|${ref}`); return n === 1 ? 'yes' : n === 2 ? 'no' : null; }
  messaged(access: string): number | undefined { return this.state(`message|${access}`) ?? undefined; }
  saidAt(ref: string): number | undefined { return this.state(`when|${ref}`) ?? undefined; }
  forgetAnswer(ref: string) { if (this.has('state')) this.run('DELETE FROM state WHERE key = ? OR key = ?', `quote|${ref}`, `when|${ref}`); }

  /** Takes something a customer sent. Nothing here waits, so two at the same moment can't both use one form. */
  send(s: { id: string; access: string; turn: number; body: Locked; answer?: { ref: string; yes: boolean }; /** An order, which waits in a list of its own. */ order?: boolean }): 'sent' | 'stale' | 'full' | 'answered' {
    if (!this.used() || !this.run(`SELECT id FROM access WHERE id = ? AND entered IS NOT NULL AND ${LIVE}`, s.access, ...this.live()).length || this.turn(s.access) !== s.turn) return 'stale';
    if (s.answer && this.said(s.answer.ref)) return 'answered';
    const day = `day|${new Date(this.now()).toISOString().slice(0, 10)}`, today = this.state(day) ?? 0;
    if (today >= SENDS_A_DAY) return 'full';
    const into = s.order ? 'orders' : 'sends';
    this.run(`CREATE TABLE IF NOT EXISTS ${into} (id TEXT PRIMARY KEY, access TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)`);
    this.run('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, n INTEGER NOT NULL, expires INTEGER NOT NULL)');
    this.run(`INSERT INTO ${into} (id, access, body, at) VALUES (?, ?, ?, ?)`, s.id, s.access, JSON.stringify(s.body), this.now());
    this.setState(day, today + 1, 2 * DAY);
    this.setState(`turn|${s.access}`, s.turn + 1, DEVICE_LIFE + 10 * DAY); // outlives the device, so it never starts again
    if (s.answer) { this.setState(`quote|${s.answer.ref}`, s.answer.yes ? 1 : 2, DEVICE_LIFE); this.setState(`when|${s.answer.ref}`, this.now(), DEVICE_LIFE); }
    else if (s.order) this.setState(`order|${s.id}`, this.now(), SEND_LIFE);
    else this.setState(`message|${s.access}`, this.now(), SEND_LIFE);
    return 'sent';
  }
  sends(): Send[] { return this.kept('sends'); }
  /** Older versions of Biscuit don't know to ask for these, so they can't collect one and throw it away. */
  orders(): Send[] { return this.kept('orders'); }
  /** For the customer's page, whichever of their devices sent it. */
  ordered(): { id: string; at: number }[] { return this.has('state') ? this.run("SELECT key, n FROM state WHERE key LIKE 'order|%' AND expires > ? ORDER BY n DESC, key LIMIT 20", this.now()).map((r) => ({ id: String(r.key).slice(6), at: Number(r.n) })) : []; }
  private kept(table: 'sends' | 'orders'): Send[] {
    return this.has(table) ? this.run(`SELECT id, access, body, at FROM ${table} WHERE at > ? ORDER BY at, id LIMIT 200`, this.now() - SEND_LIFE).map((r) => ({ id: String(r.id), access: String(r.access), body: JSON.parse(String(r.body)), at: Number(r.at) })) : [];
  }
  async doneSend(id: string, table: 'sends' | 'orders' = 'sends'): Promise<void> { if (this.has(table)) { this.run(`DELETE FROM ${table} WHERE id = ?`, id); await this.tidy(); } }

  /** Runs daily while anything is here, and leaves nothing once everything has run out. */
  async sweep(): Promise<void> {
    if (!this.used()) return;
    this.run(`DELETE FROM access WHERE NOT ${LIVE}`, ...this.live());
    this.run('UPDATE access SET copy = NULL, copied = NULL WHERE copied <= ?', this.now() - COPY_LIFE);
    for (const t of ['sends', 'orders']) if (this.has(t)) this.run(`DELETE FROM ${t} WHERE at <= ?`, this.now() - SEND_LIFE);
    if (this.has('state')) this.run('DELETE FROM state WHERE expires <= ?', this.now());
    await this.tidy();
    if (this.used()) await this.storage.setAlarm(this.now() + DAY);
  }
}

/** Not a customer's ID: those are 22 characters. */
export const INBOX = 'inbox';
/** People asking for a new link, waiting at once. */
export const MAX_ASKS = 100;
/** From one network address in 10 minutes. */
export const ASKS_EACH = 5;
const ASK_WINDOW = 10 * 60_000;
export interface InboxItem { id: string; kind: 'ring' | 'order' | 'ask'; body: string; at: number }

/**
 * One for the whole portal. Biscuit looks here every minute, instead of at every
 * customer: with 100 of them that would be more than the free plan allows. A
 * `ring` says which customer has sent something, and `order` which has ordered:
 * older versions of Biscuit leave that kind alone. An `ask` is someone wanting a
 * new link.
 */
export class InboxStore {
  constructor(private storage: PortalStorage, private now: () => number = Date.now) {}
  private run(query: string, ...values: unknown[]) { return this.storage.sql.exec(query, ...values).toArray(); }
  private used() { return this.run("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'items'").length > 0; }

  private async add(id: string, kind: InboxItem['kind'], body: string) {
    this.run('CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)');
    this.run('CREATE TABLE IF NOT EXISTS hits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, expires INTEGER NOT NULL)');
    this.run('INSERT INTO items (id, kind, body, at) VALUES (?, ?, ?, ?)', id, kind, body, this.now());
    if ((await this.storage.getAlarm()) === null) await this.storage.setAlarm(this.now() + DAY);
  }
  ring(id: string, customer: string, kind: 'ring' | 'order' = 'ring') { return this.add(id, kind, customer); }

  /** `who` is a keyed hash of a network address. Over a limit, nothing is written. */
  async ask(id: string, body: Locked, who: string): Promise<boolean> {
    const used = this.used(), [hit] = used ? this.run('SELECT n FROM hits WHERE key = ? AND expires > ?', who, this.now()) : [], n = Number(hit?.n) || 0;
    if (n >= ASKS_EACH) return false;
    // Full up looks the same to them, and stops a flood from many addresses filling the storage.
    if (used && Number(this.run("SELECT COUNT(*) AS n FROM items WHERE kind = 'ask'")[0].n) >= MAX_ASKS) return true;
    await this.add(id, 'ask', JSON.stringify(body));
    if (n) this.run('UPDATE hits SET n = ? WHERE key = ?', n + 1, who);
    else this.run('INSERT INTO hits (key, n, expires) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET n = 1, expires = excluded.expires', who, this.now() + ASK_WINDOW);
    return true;
  }
  items(): InboxItem[] { return this.used() ? (this.run('SELECT id, kind, body, at FROM items ORDER BY at, id LIMIT 200') as unknown as InboxItem[]) : []; }
  done(id: string) { if (this.used()) this.run('DELETE FROM items WHERE id = ?', id); }
  async sweep(): Promise<void> {
    if (!this.used()) return;
    this.run('DELETE FROM items WHERE at <= ?', this.now() - SEND_LIFE);
    this.run('DELETE FROM hits WHERE expires <= ?', this.now());
    if (this.run('SELECT id FROM items UNION ALL SELECT key FROM hits').length) await this.storage.setAlarm(this.now() + DAY);
    else await this.storage.deleteAll();
  }
}
