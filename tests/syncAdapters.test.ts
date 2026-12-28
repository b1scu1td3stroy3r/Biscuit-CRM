// Both provider adapters, run through the same scenarios against fake HTTP
// servers that mimic Drive and Graph, including their sharing rules. This proves
// the adapters' logic; it is not a substitute for testing on live accounts.

import { describe, expect, it, vi } from 'vitest';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { GoogleDriveStore } from '../packages/storage/src/sync/googleDriveStore';
import { batchFileName } from '../packages/storage/src/sync/http';
import { SharePointStore } from '../packages/storage/src/sync/sharePointStore';
import type { ChangeLogStore, SpaceFiles } from '../packages/storage/src/sync/types';

type Role = 'write' | 'read';
interface Folder { id: string; name: string; members: Map<string, Role> }
interface File { id: string; parent: string; name: string; appProperties: Record<string, string>; body: string; author: string }

/** One fake cloud: folders with sharing, files, users identified by token. */
class FakeCloud {
  folders = new Map<string, Folder>();
  files = new Map<string, File>();
  next: { status: number; headers?: Record<string, string>; body?: unknown }[] = [];
  /** Uploads begun but not finished. */
  waiting = new Map<string, File>();
  private n = 0;
  id() { return `id${++this.n}`; }
  space(name: string, members: Record<string, Role>) {
    const f = { id: this.id(), name, members: new Map(Object.entries(members)) };
    this.folders.set(f.id, f);
    return f.id;
  }
  role(user: string, folderId: string) { return this.folders.get(folderId)?.members.get(user); }
  plant(parent: string, name: string, appProperties: Record<string, string>, body: unknown, author: string) {
    const id = this.id();
    this.files.set(id, { id, parent, name, appProperties, body: JSON.stringify(body), author });
  }
  /** If a failure is queued, return it. */
  injected(): Response | null {
    const x = this.next.shift();
    return x ? new Response(JSON.stringify(x.body ?? { error: { message: 'injected' } }), { status: x.status, headers: x.headers }) : null;
  }
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const userOf = (init: any) => String(init?.headers?.Authorization ?? '').replace('Bearer ', '');

/** Mimics the Drive v3 calls the Google adapter makes. */
function fakeDrive(cloud: FakeCloud): typeof fetch {
  return (async (url: string, init: any = {}) => {
    const fail = cloud.injected();
    if (fail) return fail;
    const user = userOf(init);
    const u = new URL(url);
    if (u.pathname === '/upload/drive/v3/files' && u.searchParams.get('uploadType') === 'resumable') {
      const at = u.searchParams.get('upload_id');
      if (!at) {
        const meta = JSON.parse(init.body);
        if (cloud.role(user, meta.parents[0]) !== 'write') return json({ error: { message: 'no' } }, 403);
        const id = cloud.id();
        cloud.waiting.set(id, { id, parent: meta.parents[0], name: meta.name, appProperties: meta.appProperties, body: '', author: user });
        return new Response('', { status: 200, headers: { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` } });
      }
      cloud.files.set(at, { ...cloud.waiting.get(at)!, body: init.body });
      return json({ id: at });
    }
    if (u.pathname === '/upload/drive/v3/files' && init.method === 'POST') {
      const boundary = /boundary=(.+)$/.exec(init.headers['Content-Type'])![1];
      const parts = (init.body as string).split(`--${boundary}`);
      const meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
      const body = parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      const parent = meta.parents[0];
      if (cloud.role(user, parent) !== 'write') return json({ error: { message: 'The user does not have sufficient permissions for this file.' } }, 403);
      const id = cloud.id();
      cloud.files.set(id, { id, parent, name: meta.name, appProperties: meta.appProperties, body, author: user });
      return json({ id, lastModifyingUser: { emailAddress: user } });
    }
    if (u.pathname === '/drive/v3/files') {
      const q = u.searchParams.get('q')!;
      if (q.includes("application/vnd.google-apps.folder")) {
        const files = [...cloud.folders.values()].filter((f) => cloud.role(user, f.id)).map((f) => ({ id: f.id, name: f.name, capabilities: { canAddChildren: cloud.role(user, f.id) === 'write' } }));
        return json({ files });
      }
      const parent = /'((?:[^'\\]|\\.)*)' in parents/.exec(q)![1];
      if (!cloud.role(user, parent)) return json({ files: [] }); // Drive just shows nothing
      const file = /key='biscuitFile' and value='([^']*)'/.exec(q)?.[1];
      if (file) return json({ files: [...cloud.files.values()].filter((f) => f.parent === parent && f.appProperties?.biscuitFile === file).map((f) => ({ id: f.id })) });
      if (q.includes("key='biscuitSummary'")) return json({ files: [...cloud.files.values()].filter((f) => f.parent === parent && f.appProperties?.biscuitSummary === '1').map((f) => ({ id: f.id, name: f.name, lastModifyingUser: { emailAddress: f.author } })) });
      const dev = /key='deviceId' and value='([^']*)'/.exec(q)?.[1];
      const seq = /key='seq' and value='([^']*)'/.exec(q)?.[1];
      const files = [...cloud.files.values()]
        .filter((f) => f.parent === parent && f.appProperties?.biscuitBatch === '1' && (!dev || f.appProperties.deviceId === dev) && (!seq || f.appProperties.seq === seq))
        .map((f) => ({ id: f.id, appProperties: f.appProperties, lastModifyingUser: { emailAddress: f.author } }));
      return json({ files });
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (one && u.searchParams.get('fields')?.includes('trashed')) {
      const role = cloud.role(user, one[1]);
      if (!role) return json({ error: { message: `File not found: ${one[1]}.` } }, 404);
      return json({ id: one[1], name: cloud.folders.get(one[1])!.name, trashed: false, capabilities: { canAddChildren: role === 'write' } });
    }
    if (one && init.method === 'PATCH') { const f = cloud.files.get(one[1]); if (!f || cloud.role(user, f.parent) !== 'write') return json({}, 404); if (JSON.parse(init.body).trashed) cloud.files.delete(one[1]); return json({}); }
    const media = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (media && u.searchParams.get('alt') === 'media') {
      const f = cloud.files.get(decodeURIComponent(media[1]));
      if (!f || !cloud.role(user, f.parent)) return json({ error: { message: 'File not found' } }, 404);
      return new Response(f.body);
    }
    return json({ error: { message: `unhandled ${url}` } }, 500);
  }) as unknown as typeof fetch;
}

/** Mimics the Graph calls the SharePoint adapter makes. */
function fakeGraph(cloud: FakeCloud): typeof fetch {
  return (async (url: string, init: any = {}) => {
    const fail = cloud.injected();
    if (fail) return fail;
    const user = userOf(init);
    const path = decodeURIComponent(new URL(url).pathname).replace('/v1.0/sites/site-1/drive', '');
    if (path === '/root:/Biscuit:/children') {
      return json({ value: [...cloud.folders.values()].filter((f) => cloud.role(user, f.id)).map((f) => ({ id: f.id, name: f.name, folder: {} })) });
    }
    const file = /^\/items\/([^/:]+):\/files\/([^/:]+)(:\/content)?$/.exec(path);
    if (file) {
      const [, parent, name] = file, role = cloud.role(user, parent), f = [...cloud.files.values()].find((x) => x.parent === `${parent}/files` && x.name === name);
      if (!role || (init.method && role !== 'write')) return json({ error: { code: 'accessDenied', message: 'Access denied' } }, 403);
      if (init.method === 'PUT') { if (f) return json({ error: { code: 'nameAlreadyExists', message: 'exists' } }, 409); const id = cloud.id(); cloud.files.set(id, { id, parent: `${parent}/files`, name, appProperties: {}, body: init.body, author: user }); return json({ id }); }
      if (!f) return json({ error: { message: 'not found' } }, 404);
      if (init.method === 'DELETE') { cloud.files.delete(f.id); return new Response(null, { status: 204 }); }
      return new Response(f.body);
    }
    const sums = /^\/items\/([^/:]+):\/summaries(?::\/children|\/([^/:]+):\/content)$/.exec(path);
    if (sums) {
      const parent = `${sums[1]}/summaries`, role = cloud.role(user, sums[1]), here = [...cloud.files.values()].filter((f) => f.parent === parent);
      if (!role || (init.method && role !== 'write')) return json({ error: { code: 'accessDenied', message: 'Access denied' } }, 403);
      if (!init.method) return here.length ? json({ value: here.map((f) => ({ id: f.id, name: f.name, file: {}, lastModifiedBy: { user: { email: f.author } } })) }) : json({ error: { message: 'not found' } }, 404);
      if (here.some((f) => f.name === sums[2])) return json({ error: { code: 'nameAlreadyExists', message: 'exists' } }, 409);
      const id = cloud.id();
      cloud.files.set(id, { id, parent, name: sums[2], appProperties: {}, body: init.body, author: user });
      return json({ id });
    }
    const put = /^\/items\/([^/:]+):\/(.+):\/content$/.exec(path);
    if (put && init.method === 'PUT') {
      const [, parent, name] = put;
      if (cloud.role(user, parent) !== 'write') return json({ error: { code: 'accessDenied', message: 'Access denied' } }, 403);
      if ([...cloud.files.values()].some((f) => f.parent === parent && f.name === name)) return json({ error: { code: 'nameAlreadyExists', message: 'exists' } }, 409);
      const id = cloud.id();
      cloud.files.set(id, { id, parent, name, appProperties: {}, body: init.body, author: user });
      return json({ id, name, lastModifiedBy: { user: { email: user } } });
    }
    const item = /^\/items\/([^/:]+)$/.exec(path);
    if (item && !init.method) {
      if (!cloud.role(user, item[1])) return json({ error: { code: 'accessDenied', message: 'Access denied' } }, 403);
      return json({ id: item[1], name: cloud.folders.get(item[1])!.name });
    }
    const kids = /^\/items\/([^/]+)\/children$/.exec(path);
    if (kids) {
      if (!cloud.role(user, kids[1])) return json({ error: { code: 'accessDenied', message: 'Access denied' } }, 403);
      return json({ value: [...cloud.files.values()].filter((f) => f.parent === kids[1]).map((f) => ({ id: f.id, name: f.name, file: {}, lastModifiedBy: { user: { email: f.author } } })) });
    }
    const content = /^\/items\/([^/]+)\/content$/.exec(path);
    if (content) {
      const f = cloud.files.get(content[1]);
      if (!f || !cloud.role(user, f.parent.split('/')[0])) return json({ error: { message: 'not found' } }, 404);
      return new Response(f.body);
    }
    return json({ error: { message: `unhandled ${url}` } }, 500);
  }) as unknown as typeof fetch;
}

const providers: { name: string; store: (cloud: FakeCloud, user: string) => ChangeLogStore; plantBatch: (cloud: FakeCloud, space: string, deviceId: string, seq: number, batch: unknown, author: string) => void }[] = [
  {
    name: 'Google Drive',
    store: (cloud, user) => new GoogleDriveStore(async () => user, fakeDrive(cloud)),
    plantBatch: (cloud, space, deviceId, seq, batch, author) => cloud.plant(space, batchFileName(deviceId, seq), { biscuitBatch: '1', deviceId, seq: String(seq) }, batch, author),
  },
  {
    name: 'SharePoint',
    store: (cloud, user) => new SharePointStore('site-1', async () => user, fakeGraph(cloud)),
    plantBatch: (cloud, space, deviceId, seq, batch, author) => cloud.plant(space, batchFileName(deviceId, seq), {}, batch, author),
  },
];

for (const p of providers) {
  describe(`${p.name} adapter`, () => {
    const setup = () => {
      const cloud = new FakeCloud();
      const sales = cloud.space('Sales', { 'priya@acme.test': 'write', 'sam@acme.test': 'write', 'mo@acme.test': 'read' });
      const finance = cloud.space('Finance', { 'fay@acme.test': 'write' });
      let t = 1_800_000_000_000;
      const dev = (user: string, id: string) => new SyncEngine(p.store(cloud, user), newSyncState(id, user), () => (t += 1000));
      return { cloud, sales, finance, dev };
    };

    it('files go in once, come back whole, stay out of the changes, and follow the space’s sharing', async () => {
      const { cloud, sales, dev } = setup(), priya = p.store(cloud, 'priya@acme.test') as ChangeLogStore & SpaceFiles, sam = p.store(cloud, 'sam@acme.test') as typeof priya, id = crypto.randomUUID();
      expect(await sam.getFile(sales, id)).toMatchObject({ ok: false, error: { kind: 'not_found' } });
      expect([(await priya.putFile(sales, id, 'sealed')).ok, (await priya.putFile(sales, id, 'again')).ok]).toEqual([true, true]);
      expect(await sam.getFile(sales, id)).toMatchObject({ ok: true, value: 'sealed' });
      expect(await sam.listBatches(sales)).toMatchObject({ ok: true, value: [] });
      expect((await dev('sam@acme.test', 'sam-1').sync(sales)).errors).toEqual({});
      expect((await (p.store(cloud, 'mo@acme.test') as typeof priya).putFile(sales, crypto.randomUUID(), 'x')).ok).toBe(false);
      expect((await (p.store(cloud, 'fay@acme.test') as typeof priya).getFile(sales, id)).ok).toBe(false);
      for (const bad of ['../x', "a' or '1'='1", '']) expect((await priya.putFile(sales, bad, 'x')).ok).toBe(false);
      expect([(await priya.dropFile(sales, id)).ok, (await priya.dropFile(sales, id)).ok, (await priya.getFile(sales, id)).ok]).toEqual([true, true, false]);
    });

    it('a newcomer starts from a colleague’s summary, which older versions never see as a change file', async () => {
      const { cloud, sales, dev } = setup(), priya = dev('priya@acme.test', 'priya-1');
      for (let i = 0; i < 110; i++) { priya.put(sales, 'invoice', `r${i % 5}`, { i }); await priya.push(); }
      expect([await priya.summarise(sales), await priya.summarise(sales)]).toEqual([true, false]);
      const store = p.store(cloud, 'sam@acme.test'), read = vi.spyOn(store, 'readBatch'), sam = new SyncEngine(store, newSyncState('sam-1', 'sam'));
      expect((await store.listBatches(sales)).value).toHaveLength(110);
      expect((await sam.sync(sales)).errors).toEqual({});
      expect([read.mock.calls.length, sam.list().length, sam.get('r4')?.data, sam.authorOf(sam.get('r4')!)]).toEqual([0, 5, { i: 109 }, 'priya@acme.test']);
      expect((await p.store(cloud, 'fay@acme.test').listSummaries!(sales)).value ?? []).toEqual([]);
      expect((await p.store(cloud, 'mo@acme.test').writeSummary!(sales, { format: 'biscuit-summary', formatVersion: 1, deviceId: 'mo', upTo: 1, part: 1, parts: 1, changes: [] })).ok).toBe(false);
    });

    it('says so when a person has been removed, instead of reporting a clean sync', async () => {
      const { cloud, sales, dev } = setup();
      const sam = dev('sam@acme.test', 'sam-1');
      expect((await sam.sync(sales)).errors).toEqual({});
      cloud.folders.get(sales)!.members.delete('sam@acme.test');
      const r = await sam.sync(sales);
      expect(r.errors[sales]?.kind).toBe('not_found');
      expect(r.pulled).toEqual({});
    });

    it('reads a chosen space straight away, without waiting for it to appear in the list', async () => {
      const { cloud, sales, dev } = setup();
      const priya = dev('priya@acme.test', 'priya-1');
      priya.put(sales, 'contact', newRecordId(), { name: 'Ada' });
      await priya.sync(sales);
      const store = p.store(cloud, 'sam@acme.test');
      store.listSpaces = async () => ({ ok: true, value: [] });
      const sam = new SyncEngine(store, newSyncState('sam-1', 'sam'));
      expect((await sam.sync(sales)).pulled[sales]).toBe(1);
    });

    it('lists only the spaces the provider shares with the user, with the right access', async () => {
      const { cloud, sales } = setup();
      const spaces = await p.store(cloud, 'mo@acme.test').listSpaces();
      expect(spaces.ok && spaces.value.map((s) => s.id)).toEqual([sales]);
      if (p.name === 'Google Drive') expect(spaces.ok && spaces.value[0].access).toBe('read');
    });

    it('syncs two colleagues’ offline edits, with authors from the provider', async () => {
      const { sales, dev } = setup();
      const priya = dev('priya@acme.test', 'dev-priya');
      const sam = dev('sam@acme.test', 'dev-sam');
      const a = newRecordId(), b = newRecordId();
      priya.put(sales, 'contact', a, { name: 'Acme' });
      sam.put(sales, 'contact', b, { name: 'Bolt' });
      await priya.sync();
      await sam.sync();
      await priya.sync();
      expect(priya.list()).toHaveLength(2);
      expect(priya.get(b)?.updatedBy).toBe('sam@acme.test');
      expect(sam.get(a)?.updatedBy).toBe('priya@acme.test');
    });

    it('keeps both versions of a concurrent edit', async () => {
      const { sales, dev } = setup();
      const priya = dev('priya@acme.test', 'dev-priya');
      const sam = dev('sam@acme.test', 'dev-sam');
      const id = newRecordId();
      priya.put(sales, 'contact', id, { phone: '1' });
      await priya.sync();
      await sam.sync();
      priya.put(sales, 'contact', id, { phone: '2' });
      sam.put(sales, 'contact', id, { phone: '3' });
      await priya.sync();
      await sam.sync();
      await priya.sync();
      expect(priya.get(id)?.version).toBe(sam.get(id)?.version);
      expect(priya.status(id)).toBe('conflict');
    });

    it('refuses to overwrite an existing batch', async () => {
      const { cloud, sales } = setup();
      const store = p.store(cloud, 'priya@acme.test');
      const batch = { format: 'biscuit-changes' as const, formatVersion: 1 as const, deviceId: 'dev-priya', seq: 1, createdAt: '', changes: [] };
      expect((await store.appendBatch(sales, batch)).ok).toBe(true);
      const again = await store.appendBatch(sales, batch);
      expect(again.ok || again.error.kind).toBe('conflict');
    });

    it('reports permission_denied for a read-only member and for a space never shared', async () => {
      const { finance, sales, dev } = setup();
      const mo = dev('mo@acme.test', 'dev-mo');
      const id = newRecordId();
      mo.put(sales, 'contact', id, { name: 'x' });
      expect((await mo.sync()).errors[sales]?.kind).toBe('permission_denied');
      expect(mo.status(id)).toBe('permission_denied');
      mo.put(finance, 'journalEntry', newRecordId(), { amount: 1 });
      expect((await mo.sync()).errors[finance]?.kind).toBe('permission_denied');
    });

    it('never delivers Finance records to someone outside Finance', async () => {
      const { finance, dev } = setup();
      const fay = dev('fay@acme.test', 'dev-fay');
      const priya = dev('priya@acme.test', 'dev-priya');
      fay.put(finance, 'journalEntry', newRecordId(), { amount: 100 });
      await fay.sync();
      await priya.sync();
      expect(priya.list()).toEqual([]);
    });

    it('ignores a forged file planted under another person’s device', async () => {
      const { cloud, sales, dev } = setup();
      const priya = dev('priya@acme.test', 'dev-priya');
      const mo = dev('mo@acme.test', 'dev-mo');
      const id = newRecordId();
      priya.put(sales, 'contact', id, { name: 'Acme' });
      await priya.sync();
      await mo.sync();
      p.plantBatch(cloud, sales, 'dev-priya', 2, { format: 'biscuit-changes', formatVersion: 1, deviceId: 'dev-priya', seq: 2, createdAt: '', changes: [
        { mutationId: 'forged', entityType: 'contact', id, op: 'put', baseVersion: priya.get(id)!.version, version: '009999999999999-000000-dev-priya', data: { name: 'Hacked' } },
      ] }, 'sam@acme.test');
      const report = await mo.sync();
      expect(report.rejectedBatches).toHaveLength(1);
      expect(mo.get(id)?.data.name).toBe('Acme');
    });

    it('turns throttling and outages into typed, retryable errors', async () => {
      const { cloud, sales } = setup();
      const store = p.store(cloud, 'priya@acme.test');
      cloud.next.push({ status: 429, headers: { 'Retry-After': '7' } });
      const throttled = await store.listBatches(sales);
      expect(throttled.ok || throttled.error).toMatchObject({ kind: 'quota', retryAfterMs: 7000 });
      cloud.next.push({ status: 503 });
      const down = await store.listBatches(sales);
      expect(down.ok || down.error.kind).toBe('provider_outage');
    });

    it('puts back its own files if they’re deleted or written over, for someone behind and someone new', async () => {
      const cloud = new FakeCloud(), sales = cloud.space('Sales', { 'priya@acme.test': 'write', 'sam@acme.test': 'write' }); let t = 1_800_000_000_000;
      const dev = (user: string, id: string) => new SyncEngine(p.store(cloud, user), newSyncState(id, user), () => (t += 1000));
      const priya = dev('priya@acme.test', 'pr'), sam = dev('sam@acme.test', 'sa');
      for (const n of [1, 2, 3, 4, 5]) { priya.put(sales, 'job', `j${n}`, { n }); await priya.sync(sales); if (n === 1) await sam.sync(sales); }
      const file = (seq: number) => [...cloud.files.values()].find((f) => f.name === batchFileName('pr', seq))!;
      cloud.files.delete(file(3).id); Object.assign(file(4), { author: 'sam@acme.test', body: '{}' });
      await sam.sync(sales); expect(sam.list('job')).toHaveLength(2);
      let n = 0; for (let i = 0; i < 4; i++) { await priya.sync(sales); n += await priya.mend(sales); t += 200_000; }
      expect(n).toBe(2);
      const fresh = dev('sam@acme.test', 'new'); for (const d of [sam, fresh]) { await d.sync(sales); expect(d.list('job').map((r) => (r.data as any).n).sort()).toEqual([1, 2, 3, 4, 5]); }
    });
  });
}

describe('in a browser', () => {
  // window.fetch refuses to be called as a method of anything but window.
  it.each(['google', 'microsoft'])('the %s store calls fetch the way browsers allow', async (provider) => {
    const calls: unknown[] = [];
    vi.stubGlobal('fetch', function (this: unknown, url: string) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      calls.push(url);
      return Promise.resolve(json({ files: [], value: [] }));
    });
    try {
      const store = provider === 'google' ? new GoogleDriveStore(async () => 't') : new SharePointStore('site', async () => 't');
      await store.listSpaces();
      expect(calls.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
