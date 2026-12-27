import { createRequire } from 'node:module';
import { InboxStore, PortalStore, type PortalStorage } from '../packages/storage/src/portalStore';

// Real SQLite, which Node has built in from version 22.
export const sqlite = (() => { try { return createRequire(import.meta.url)('node:sqlite'); } catch { return null; } })();

interface Held { store: PortalStore; inbox: InboxStore; token: string; everything: () => string; dump: () => any[]; alarm: number | null; tables: () => number }
/** Stands in for Durable Objects: one database for each customer, made the first time it's asked for. */
export function portalObjects(now: () => number = Date.now, token = 'publishing-token-for-tests-0123456789') {
  const all = new Map<string, Held>();
  return {
    all,
    of(customer: string): Held {
      let o = all.get(customer);
      if (!o) {
        let db = new sqlite.DatabaseSync(':memory:');
        const storage: PortalStorage = {
          sql: { exec: (q, ...v) => { const out = db.prepare(q).all(...v); return { toArray: () => out }; } },
          getAlarm: async () => o!.alarm, setAlarm: async (at) => { o!.alarm = at; },
          deleteAll: async () => { db = new sqlite.DatabaseSync(':memory:'); o!.alarm = null; },
        };
        const tables = () => db.prepare('SELECT COUNT(*) n FROM sqlite_master').get().n;
        const rows = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t: any) => db.prepare(`SELECT * FROM ${t.name}`).all());
        o = { store: new PortalStore(storage, now), inbox: new InboxStore(storage, now), token, everything: () => JSON.stringify(rows()), alarm: null, tables, dump: () => (tables() ? db.prepare('SELECT * FROM access').all() : []) };
        all.set(customer, o);
      }
      return o;
    },
  };
}
