// packages/storage/src/saveTrouble.ts
//
// Notices when the browser couldn't keep something, whichever part of Biscuit was
// saving. On a full disk Chrome says "DataError: Failed to write blobs (IOError)",
// Firefox and Safari say something else, and many places in Biscuit carry on
// after a failed save. So it's caught once, underneath all of them, and
// components/SaveTrouble.tsx says it in plain words.
//
// It never changes what happened: the save still fails for whoever asked.

import type Dexie from 'dexie';

export const SAVE_TROUBLE_EVENT = 'biscuit:save-trouble';
export const NEWER_TAB_EVENT = 'biscuit:newer-tab';

/** Whether an error means the browser couldn't write, rather than that Biscuit asked for something wrong. */
export function isSaveTrouble(e: unknown): boolean {
  for (let x = e as any, deep = 0; x && deep < 4; x = x.inner ?? x.cause, deep++) {
    const name = String(x.name || ''), said = `${name} ${x.message || x}`;
    if (name === 'QuotaExceededError' || /quota ?exceeded|exceeded the quota/i.test(said)) return true;
    if (/failed to write|IOError|disk (is )?full|no space|error (committing|writing)/i.test(said)) return true;
  }
  return false;
}

const tell = (e: unknown) => {
  if (isSaveTrouble(e) && typeof window !== 'undefined') window.dispatchEvent(new Event(SAVE_TROUBLE_EVENT));
};

/** Watches every save to a database, and for another tab bringing in a newer Biscuit. */
export function watchSaves(db: Dexie) {
  db.use({
    stack: 'dbcore',
    name: 'saveTrouble',
    create: (core) => ({
      ...core,
      transaction: (...args: Parameters<typeof core.transaction>) => {
        const tx = core.transaction(...args) as any;
        // Running out of room can show only as the whole transaction is finished, after each save in it looked fine.
        if (args[1] === 'readwrite') tx.addEventListener?.('abort', () => tell(tx.error));
        return tx;
      },
      table: (name: string) => {
        const table = core.table(name);
        return {
          ...table,
          mutate: (req) => table.mutate(req).then(
            (res) => { if (res.numFailures) Object.values(res.failures).forEach(tell); return res; },
            (e) => { tell(e); throw e; },
          ),
        };
      },
    }),
  });
  // Dexie steps aside for the newer version by itself. No new version means the database is being deleted.
  db.on('versionchange', (e: IDBVersionChangeEvent) => {
    if ((e.newVersion ?? 0) > 0 && typeof window !== 'undefined') window.dispatchEvent(new Event(NEWER_TAB_EVENT));
  });
}

const TRIAL = 'biscuit_room_check';

/** Tries to keep a quarter of a megabyte, in a database of its own, then deletes it. */
export async function hasRoom(): Promise<boolean> {
  const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  let open: IDBDatabase | undefined;
  try {
    const r = indexedDB.open(TRIAL, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('t');
    open = await wait(r);
    // Random, because browsers squash anything that repeats down to almost nothing.
    const bytes = new Uint8Array(256 * 1024);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
    const tx = open.transaction('t', 'readwrite', { durability: 'strict' });
    tx.objectStore('t').put(bytes, 1);
    await new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => no(tx.error); });
    return true;
  } catch {
    return false;
  } finally {
    open?.close();
    try { indexedDB.deleteDatabase(TRIAL); } catch {}
  }
}
