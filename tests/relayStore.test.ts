import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleRelayRequest, newStorageKey, pullRelayEvents, signPayload } from '../packages/storage/src/edgeWorkerRelay';
import { ObjectStorage, RelayStore } from '../packages/storage/src/relayStore';

// Real SQLite, which Node has built in from version 22.
const sqlite = (() => { try { return createRequire(import.meta.url)('node:sqlite'); } catch { return null; } })();

describe.skipIf(!sqlite)('the relay’s storage', () => {
  let time = 0, alarm: number | null, rows: () => number, store: RelayStore;
  beforeEach(() => {
    const db = new sqlite.DatabaseSync(':memory:');
    time = 1_800_000_000_000; alarm = null;
    const storage: ObjectStorage = {
      sql: { exec: (q, ...v) => { const s = db.prepare(q); const out = /^SELECT/.test(q) ? s.all(...v) : (s.run(...v), []); return { toArray: () => out }; } },
      getAlarm: async () => alarm, setAlarm: async (at) => { alarm = at; },
    };
    store = new RelayStore(storage, () => time);
    rows = () => db.prepare('SELECT COUNT(*) n FROM items').get().n;
  });

  it('lists a prefix in order, a page at a time, without its neighbours', async () => {
    for (const k of ['ev:3', 'ev:1', 'ev:2', 'ew:9', 'eu:9', 'seen:1']) await store.put(k, k);
    const one = await store.list({ prefix: 'ev:', limit: 2 });
    expect(one).toMatchObject({ keys: [{ name: 'ev:1' }, { name: 'ev:2' }], list_complete: false });
    expect(await store.list({ prefix: 'ev:', limit: 2, cursor: one.cursor })).toEqual({ keys: [{ name: 'ev:3' }], list_complete: true, cursor: undefined });
  });

  it('forgets what has expired, and really deletes it the same day', async () => {
    await store.put('a', '1', { expirationTtl: 60 });
    await store.put('keep', '1');
    expect(alarm).toBe(time + 86_400_000);
    time += 61_000;
    expect([await store.get('a'), (await store.list({ prefix: 'a' })).keys]).toEqual([null, []]);
    time = alarm!; alarm = null;
    await store.sweep();
    expect([rows(), alarm, await store.get('keep')]).toEqual([1, null, '1']);
  });

  it('counts without losing any, from the first one', async () => {
    expect(await Promise.all([1, 2, 3].map(() => store.bump('n', 60)))).toEqual([1, 2, 3]);
    time += 59_000;
    expect(await store.bump('n', 60)).toBe(4);
    time += 2_000;
    expect(await store.bump('n', 60)).toBe(1);
  });

  it('runs the whole relay: in, refused twice, collected, gone', async () => {
    const env = { RELAY_KV: store, SIGNING_SECRET: 's', PULL_TOKEN: 'p', STORAGE_KEY: newStorageKey() };
    const now = time / 1000, header = await signPayload('s', '{"n":1}', now);
    const send = () => handleRelayRequest(new Request('https://relay.test/in/stripe', { method: 'POST', body: '{"n":1}', headers: { 'Biscuit-Signature': header } }), env, now);
    expect([(await send()).status, (await send()).status]).toEqual([202, 409]);
    const got: string[] = [];
    await pullRelayEvents({ url: 'https://relay.test', pullToken: 'p', storageKey: env.STORAGE_KEY }, (e) => { got.push(e.body); }, ((u: string, i: any) => handleRelayRequest(new Request(u, i), env, now)) as any);
    expect([got, (await store.list({ prefix: 'ev:' })).keys]).toEqual([['{"n":1}'], []]);
  });
});
