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
/** Unused links and signed-in devices together. */
export const MAX_ACCESS = 5;

export interface PortalStorage extends ObjectStorage { deleteAll(): Promise<void> }
/** What Biscuit is told about each link or device. */
export interface AccessInfo { id: string; made: number; entered: number | null; seen: number | null; copied: number | null }
export interface Access { id: string; key: Locked; copy: Locked | null }

// Never NULL, so NOT works on it: "entered > ?" alone would be NULL for an unused link, and run-out ones would stay.
const LIVE = '((entered IS NULL AND made > ?) OR (entered IS NOT NULL AND entered > ? AND seen > ?))';

export class PortalStore {
  constructor(private storage: PortalStorage, private now: () => number = Date.now) {}

  private run(query: string, ...values: unknown[]) { return this.storage.sql.exec(query, ...values).toArray(); }
  private live() { const t = this.now(); return [t - LINK_LIFE, t - DEVICE_LIFE, t - DEVICE_IDLE]; }
  private used() { return this.run("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'access'").length > 0; }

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

  async remove(id: string): Promise<void> {
    if (!this.used()) return;
    this.run('DELETE FROM access WHERE id = ?', id);
    if (!this.run('SELECT id FROM access').length) await this.removeAll();
  }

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

  /** Runs daily while anything is here, and leaves nothing once everything has run out. */
  async sweep(): Promise<void> {
    if (!this.used()) return;
    this.run(`DELETE FROM access WHERE NOT ${LIVE}`, ...this.live());
    this.run('UPDATE access SET copy = NULL, copied = NULL WHERE copied <= ?', this.now() - COPY_LIFE);
    if (this.run('SELECT id FROM access').length) await this.storage.setAlarm(this.now() + DAY);
    else await this.removeAll();
  }
}
