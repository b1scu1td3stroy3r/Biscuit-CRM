// packages/storage/src/relayStore.ts
//
// Where the webhook relay keeps events until Biscuit collects them: a small
// SQLite database inside a Cloudflare Durable Object, one per relay. Workers KV
// was the first choice, but Biscuit checks for calls every few seconds and
// KV's free plan allows far fewer listings a day than that. This also sees
// every change at once, where KV can take a minute to catch up.

import type { HappeningStorage, Row } from './happeningRelay';

/** The parts of a Durable Object's storage used here. */
export interface ObjectStorage {
  sql: { exec(query: string, ...values: unknown[]): { toArray(): Record<string, unknown>[] } };
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
}

const SWEEP_MS = 24 * 60 * 60 * 1000;
const NEVER = Number.MAX_SAFE_INTEGER;

export class RelayStore implements HappeningStorage {
  constructor(private storage: ObjectStorage, private now: () => number = Date.now) {
    storage.sql.exec('CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL)');
    storage.sql.exec('CREATE INDEX IF NOT EXISTS items_expires ON items (expires)');
  }

  async get(key: string): Promise<string | null> {
    const [row] = this.storage.sql.exec('SELECT value FROM items WHERE key = ? AND expires > ?', key, this.now()).toArray();
    return row ? String(row.value) : null;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const expires = options?.expirationTtl ? this.now() + options.expirationTtl * 1000 : NEVER;
    this.storage.sql.exec('INSERT INTO items (key, value, expires) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires = excluded.expires', key, value, expires);
    if (expires !== NEVER && (await this.storage.getAlarm()) === null) await this.storage.setAlarm(this.now() + SWEEP_MS);
  }

  /** Reads and writes without a pause, so two requests can't both be the first. The time runs from the first. */
  async bump(key: string, ttlSeconds: number): Promise<number> {
    const [row] = this.storage.sql.exec('SELECT value FROM items WHERE key = ? AND expires > ?', key, this.now()).toArray();
    const n = (Number(row?.value) || 0) + 1;
    if (row) this.storage.sql.exec('UPDATE items SET value = ? WHERE key = ?', String(n), key);
    else await this.put(key, String(n), { expirationTtl: ttlSeconds });
    return n;
  }

  /** Everything down to the last write happens without a pause, so two requests can't both take the last place. */
  async together<T>(prefix: string, work: (rows: Row[], also: string | null) => { set?: [string, string, number][]; drop?: string[]; out: T }, also?: string): Promise<T> {
    const rows = this.storage.sql.exec('SELECT key, value FROM items WHERE key > ? AND key < ? AND expires > ? ORDER BY key', prefix, `${prefix}~`, this.now()).toArray().map((r) => ({ key: String(r.key), value: String(r.value) }));
    const [one] = also ? this.storage.sql.exec('SELECT value FROM items WHERE key = ? AND expires > ?', also, this.now()).toArray() : [];
    const { set = [], drop = [], out } = work(rows, one ? String(one.value) : null);
    for (const k of drop) this.storage.sql.exec('DELETE FROM items WHERE key = ?', k);
    for (const [k, v, ttl] of set) this.storage.sql.exec('INSERT INTO items (key, value, expires) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires = excluded.expires', k, v, this.now() + ttl * 1000);
    if (set.length && (await this.storage.getAlarm()) === null) await this.storage.setAlarm(this.now() + SWEEP_MS);
    return out;
  }

  async delete(key: string): Promise<void> {
    this.storage.sql.exec('DELETE FROM items WHERE key = ?', key);
  }

  async list({ prefix, limit = 1000, cursor }: { prefix: string; limit?: number; cursor?: string }) {
    // Every key is plain ASCII, so "~" sorts after anything that can follow the prefix.
    const rows = this.storage.sql.exec('SELECT key FROM items WHERE key > ? AND key < ? AND expires > ? ORDER BY key LIMIT ?', cursor || prefix, `${prefix}~`, this.now(), limit + 1).toArray();
    const keys = rows.slice(0, limit).map((r) => ({ name: String(r.key) }));
    const done = rows.length <= limit;
    return { keys, list_complete: done, cursor: done ? undefined : keys[keys.length - 1].name };
  }

  /** Deletes what has expired, even if nothing else ever arrives. Runs once a day while anything is due to. */
  async sweep(): Promise<void> {
    this.storage.sql.exec('DELETE FROM items WHERE expires <= ?', this.now());
    const [left] = this.storage.sql.exec('SELECT COUNT(*) AS n FROM items WHERE expires < ?', NEVER).toArray();
    if (Number(left?.n)) await this.storage.setAlarm(this.now() + SWEEP_MS);
  }
}
