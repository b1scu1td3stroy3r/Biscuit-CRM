import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasRoom, isSaveTrouble, NEWER_TAB_EVENT, SAVE_TROUBLE_EVENT, watchSaves } from '../packages/storage/src/saveTrouble';
import { isNewer } from '../lib/build';

const named = (name: string, message = '') => Object.assign(new Error(message), { name });

describe('telling a full disk from a mistake', () => {
  it('knows how browsers say it', () => {
    for (const e of [
      named('DataError', 'Failed to write blobs (IOError)'), // Chrome, seen on a disk that really was full
      named('QuotaExceededError', 'The current transaction exceeded its quota limitations.'),
      named('QuotaExceededError'),
      named('AbortError', "QuotaExceededError: it didn't fit"),
      Object.assign(named('AbortError', 'Transaction aborted'), { inner: named('QuotaExceededError') }),
      new Error("Failed to execute 'setItem' on 'Storage': Setting the value of 'x' exceeded the quota."),
    ]) expect(isSaveTrouble(e), String(e)).toBe(true);
  });
  it('leaves everything else alone', () => {
    for (const e of [
      named('ConstraintError', 'Key already exists in the object store.'), named('DataError', 'The parameter is not a valid key.'),
      named('AbortError', 'The user aborted a request.'), named('AbortError', 'Transaction aborted'), named('TypeError', 'Failed to fetch'),
      new Error('That invoice has been paid already.'), 'text', null, undefined, {},
    ]) expect(isSaveTrouble(e), String(e)).toBe(false);
  });
});

describe('watching saves', () => {
  let heard: string[], db: Dexie;
  const open = (version = 1) => { const d = new Dexie('watched'); d.version(version).stores({ things: 'id' }); watchSaves(d); return d; };
  beforeEach(() => {
    heard = [];
    const w = new EventTarget();
    vi.stubGlobal('window', w);
    for (const n of [SAVE_TROUBLE_EVENT, NEWER_TAB_EVENT]) w.addEventListener(n, () => heard.push(n));
    db = open();
  });
  afterEach(async () => { vi.restoreAllMocks(); await Dexie.delete('watched'); vi.unstubAllGlobals(); });

  it('says nothing when saves work, or when Biscuit asks for something wrong', async () => {
    await db.table('things').add({ id: 1 });
    await expect(db.table('things').add({ id: 1 })).rejects.toThrow();
    await db.transaction('rw', 'things', async () => { await db.table('things').put({ id: 2 }); });
    expect(await db.table('things').count()).toBe(2);
    expect(heard).toEqual([]);
  });

  it('speaks up when one fails, and the save still fails for whoever asked', async () => {
    await db.open();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw named('QuotaExceededError', 'full'); });
    await expect(db.table('things').put({ id: 3 })).rejects.toThrow();
    expect(new Set(heard)).toEqual(new Set([SAVE_TROUBLE_EVENT]));
    vi.restoreAllMocks();
    expect(await db.table('things').get(3)).toBeUndefined();
  });

  it('speaks up when the room runs out as the transaction finishes, even if the caller ignores it', async () => {
    await db.open();
    await db.transaction('rw', 'things', async (tx) => {
      await db.table('things').put({ id: 4 });
      const raw = tx.idbtrans as any;
      Object.defineProperty(raw, 'error', { get: () => named('QuotaExceededError', 'full') });
      raw.abort();
    }).catch(() => {});
    expect(heard).toContain(SAVE_TROUBLE_EVENT);
  });

  it('notices another tab bringing in a newer database, but not one being deleted', async () => {
    await db.open();
    const newer = open(2);
    await newer.open();
    expect(heard).toEqual([NEWER_TAB_EVENT]);
    newer.close();
    heard.length = 0;
    const third = open(2);
    await third.open();
    await Dexie.delete('watched');
    expect(heard).toEqual([]);
  });

  it('checks for room and leaves nothing behind', async () => {
    expect(await hasRoom()).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain('biscuit_room_check');
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw named('QuotaExceededError', 'full'); });
    expect(await hasRoom()).toBe(false);
  });
});

it('only says there is a newer Biscuit when both builds are known and differ', () => {
  expect(isNewer('b', 'a')).toBe(true);
  for (const [live, mine] of [['a', 'a'], ['', 'a'], ['b', ''], [undefined, 'a'], [null, 'a'], [{}, 'a']] as const) expect(isNewer(live, mine)).toBe(false);
});
