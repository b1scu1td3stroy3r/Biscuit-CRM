import { createHash } from 'node:crypto';
// Both provider adapters, run through the same scenarios against fake HTTP
// servers that mimic Drive and Graph, including their sharing rules. This proves
// the adapters' logic; it is not a substitute for testing on live accounts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { GoogleDriveStore } from '../packages/storage/src/sync/googleDriveStore';
import { batchFileName } from '../packages/storage/src/sync/http';
import { SharePointStore } from '../packages/storage/src/sync/sharePointStore';
import { runLiveCheck, type LiveCheckStore } from '../packages/storage/src/sync/liveCheck';
import type { ChangeLogStore, SpaceFiles } from '../packages/storage/src/sync/types';
import { ok } from '../packages/storage/src/contract/types';
import { LATE_MS, listingOf, look, OFF_FOR_MS, WHOLE_EVERY_MS, type Asks, type News, type Seen } from '../packages/storage/src/sync/whatsNew';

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
  /** What each "what's new" token had seen. */
  private marks: Map<string, string>[] = [];
  private print() { return new Map([...this.files].map(([id, f]) => [id, JSON.stringify(f)])); }
  /** Set to make the delta feed leave files out, as it may for folders shared on their own. */
  blind = false;
  /** Like blind, but it catches up afterwards. */
  behind = false;
  /** A shared drive that won't let people delete for good. */
  binOnly = false;
  /** Files mentioned in answers about change files. */
  rows = 0;
  delta(token: string) {
    const was = token === 'latest' ? this.print() : this.marks[Number(token)], now = this.behind ? was : this.print();
    this.marks.push(now);
    const changed = this.blind ? [] : [...now].filter(([id, s]) => was.get(id) !== s).map(([id]) => this.files.get(id)!), gone = this.blind ? [] : [...was.keys()].filter((id) => !now.has(id));
    return { changed, gone, next: this.marks.length - 1 };
  }
  // Drive's modifiedTime: when a file last looked different.
  private times = new Map<string, { s: string; at: string }>();
  time(f: File) {
    const s = `${f.author}|${f.body}`, t = this.times.get(f.id);
    if (t?.s === s) return t.at;
    const at = new Date().toISOString();
    this.times.set(f.id, { s, at });
    return at;
  }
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
        .filter((f) => { const since = /modifiedTime > '([^']*)'/.exec(q)?.[1]; return !since || (cloud.time(f) > since && !cloud.blind && !cloud.behind); })
        .map((f) => ({ id: f.id, appProperties: f.appProperties, modifiedTime: cloud.time(f), sha256Checksum: createHash('sha256').update(f.body).digest('hex'), lastModifyingUser: { emailAddress: f.author } }));
      if (!dev) cloud.rows += files.length;
      return json({ files });
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (one && u.searchParams.get('fields')?.includes('trashed')) {
      const role = cloud.role(user, one[1]);
      if (!role) return json({ error: { message: `File not found: ${one[1]}.` } }, 404);
      return json({ id: one[1], name: cloud.folders.get(one[1])!.name, trashed: false, capabilities: { canAddChildren: role === 'write' } });
    }
    if (one && init.method === 'DELETE') { const f = cloud.files.get(one[1]); if (!f || cloud.role(user, f.parent) !== 'write') return json({}, 404); if (cloud.binOnly || f.author !== user) return json({ error: { message: 'no' } }, 403); cloud.files.delete(one[1]); return new Response(null, { status: 204 }); }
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
    if (path === '/root/delta') {
      const { changed, gone, next } = cloud.delta(new URL(url).searchParams.get('token')!);
      cloud.rows += changed.length + gone.length;
      return json({ value: [...changed.map((f) => ({ id: f.id, name: f.name, file: {}, parentReference: { id: f.parent }, lastModifiedBy: { user: { email: f.author } } })), ...gone.map((id) => ({ id, deleted: {} }))], '@odata.deltaLink': `https://graph.microsoft.com/v1.0/sites/site-1/drive/root/delta?token=${next}` });
    }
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
    if (item && init.method === 'DELETE') { const f = cloud.files.get(item[1]); if (!f) return json({}, 404); if (cloud.role(user, f.parent.split('/')[0]) !== 'write') return json({}, 403); cloud.files.delete(item[1]); return new Response(null, { status: 204 }); }
    if (item && !init.method) {
      if (!cloud.role(user, item[1])) return json({ error: { code: 'accessDenied', message: 'Access denied' } }, 403);
      return json({ id: item[1], name: cloud.folders.get(item[1])!.name });
    }
    const kids = /^\/items\/([^/]+)\/children$/.exec(path);
    if (kids) {
      if (!cloud.role(user, kids[1])) return json({ error: { code: 'accessDenied', message: 'Access denied' } }, 403);
      cloud.rows += [...cloud.files.values()].filter((f) => f.parent === kids[1]).length;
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

    it.each([false, true])('old files are written again without what belongs in another folder (only the bin: %s)', async (binOnly) => {
      const { cloud, sales, dev } = setup(), priya = dev('priya@acme.test', 'priya-1'), sam = dev('sam@acme.test', 'sam-1');
      cloud.binOnly = binOnly;
      for (let i = 1; i <= 105; i++) { priya.put(sales, i % 3 ? 'contact' : 'transaction', `r${i}`, { n: i, note: i % 3 ? 'fine' : 'SECRET' }); await priya.push(); }
      await priya.sync(sales); expect(await priya.summarise(sales)).toBe(true); // over a hundred, so there's a summary too
      await sam.sync(sales); sam.put(sales, 'transaction', 'r3', { note: 'SECRETer' }); await sam.sync(sales);
      const all = () => [...cloud.files.values()].map((f) => f.body).join('');
      const kept = (e: SyncEngine) => e.list('contact').map((r) => JSON.stringify([r.id, r.version, r.data])).sort(), was = kept(sam);
      for (const e of [priya, sam]) e.holds = (_, k) => k !== 'transaction';
      await priya.sync(sales); expect(await priya.cleanFiles(sales)).toEqual({ done: false, cleaned: 0 }); // nobody's moved them yet
      for (const r of sam.list('transaction')) sam.takeOut(r.id);
      await sam.sync(sales); await priya.sync(sales);
      let done = false, rounds = 0; while (!done && rounds++ < 10) ({ done } = await priya.cleanFiles(sales));
      expect([done, rounds]).toEqual([true, 5]);
      expect((await sam.cleanFiles(sales)).done).toBe(true);
      expect(all()).not.toMatch(/SECRET/);
      // The same to somebody new, whichever way they come in, and to people already here.
      for (const again of [false, true]) {
        if (again) { await priya.sync(sales); expect(await priya.summarise(sales)).toBe(true); expect(all()).not.toMatch(/SECRET/); }
        const mo = dev('mo@acme.test', `mo-${again}`), r = await mo.sync(sales);
        expect([r.errors, r.rejectedBatches, kept(mo), mo.list('transaction')]).toEqual([{}, [], was, []]);
      }
      const r = await sam.sync(sales); expect([r.errors, r.rejectedBatches, kept(sam)]).toEqual([{}, [], was]);
      priya.put(sales, 'contact', 'after', { n: 1 }); await priya.sync(sales); await sam.sync(sales); expect(sam.get('after')).toBeTruthy();
      expect(await priya.mend(sales)).toBe(0);
    });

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
      await store.listBatches(sales);
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + WHOLE_EVERY_MS }); // so the folder itself is listed first
      cloud.next.push({ status: 503 });
      const down = await store.listBatches(sales);
      expect(down.ok || down.error.kind).toBe('provider_outage');
      vi.useRealTimers();
    });

    // Asking only for what's new (whatsNew.ts).
    describe('what’s new', () => {
      const T0 = Date.parse('2027-01-04T09:00:00Z');
      const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
      beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: T0 }); });
      afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
      const put = (cloud: FakeCloud, space: string, d: string, seq: number, author = `${d}@acme.test`) => p.plantBatch(cloud, space, d, seq, { format: 'biscuit-changes', formatVersion: 1, deviceId: d, seq, createdAt: '', changes: [] }, author);
      const names = async (s: ChangeLogStore, space: string, o?: { whole?: boolean }) => { const r = await s.listBatches(space, o); if (!r.ok) throw new Error(r.error.message); return r.value.map((x) => `${x.deviceId}/${x.seq}/${x.author}`).sort(); };
      const at = (cloud: FakeCloud, d: string, seq: number) => [...cloud.files.values()].find((f) => f.name === batchFileName(d, seq))!;

      it('sends far fewer rows once it’s earned it, and still knows every file', async () => {
        const { cloud, sales } = setup(), store = p.store(cloud, 'sam@acme.test');
        for (let i = 1; i <= 500; i++) put(cloud, sales, 'pr', i);
        expect(await names(store, sales)).toHaveLength(500);
        later(WHOLE_EVERY_MS * 2);
        put(cloud, sales, 'pr', 501); expect(await names(store, sales)).toHaveLength(501);
        cloud.rows = 0;
        for (let i = 502; i <= 506; i++) { later(60_000); put(cloud, sales, 'pr', i); expect(await names(store, sales)).toHaveLength(i); }
        // One each time from Microsoft. Drive looks back a little, so it repeats recent ones.
        expect(cloud.rows).toBeLessThanOrEqual(p.name === 'SharePoint' ? 5 : 20);
      });

      it('always ends up with what reading the whole folder would say, whatever people do', async () => {
        for (let run = 0; run < 25; run++) {
          const { cloud, sales, finance } = setup(), store = p.store(cloud, 'sam@acme.test');
          let r = run * 7919 + 1; const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
          const seq: Record<string, number> = { a: 0, b: 0, c: 0 };
          for (let step = 0; step < 40; step++) {
            const d = 'abc'[rnd(3)], all = [...cloud.files.values()], any = all[rnd(all.length || 1)];
            const what = rnd(8);
            if (what < 4 || !any) put(cloud, sales, d, ++seq[d]);
            else if (what === 4) cloud.files.delete(any.id);
            else if (what === 5) { any.author = 'thief@acme.test'; any.body = `"${step}"`; }
            else if (what === 6) put(cloud, finance, d, step + 1);
            else cloud.files.set(any.id, { ...any, parent: any.parent === sales ? finance : sales });
            later(rnd(4) ? 60_000 : 5 * 60_000);
            const got = await names(store, sales), truth = await names(p.store(cloud, 'sam@acme.test'), sales);
            // Drive isn't told about a file that's deleted or moved until the whole folder's read.
            if (p.name === 'SharePoint') expect(got).toEqual(truth);
            if (step % 10 === 9) expect(await names(store, sales, { whole: true })).toEqual(truth);
          }
          later(WHOLE_EVERY_MS);
          expect(await names(store, sales)).toEqual(await names(p.store(cloud, 'sam@acme.test'), sales));
        }
      });

      it('is never late for someone the shortcut says nothing to', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { cloud, sales } = setup(), store = p.store(cloud, 'sam@acme.test');
        cloud.blind = true;
        for (let i = 1; i <= 20; i++) { put(cloud, sales, 'pr', i); expect(await names(store, sales)).toHaveLength(i); later(60_000); }
      });

      it('notices if it stops being told about files, and goes back to the whole list', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { cloud, sales } = setup(), store = p.store(cloud, 'sam@acme.test');
        put(cloud, sales, 'pr', 1); await names(store, sales); put(cloud, sales, 'pr', 2); await names(store, sales);
        cloud.blind = true; put(cloud, sales, 'pr', 3);
        later(60_000); expect(await names(store, sales)).toHaveLength(2);
        later(WHOLE_EVERY_MS); expect(await names(store, sales)).toHaveLength(3);
        later(LATE_MS); expect(await names(store, sales)).toHaveLength(3); expect(warn).toHaveBeenCalledTimes(1);
        for (let i = 4; i < 9; i++) { put(cloud, sales, 'pr', i); later(60_000); expect(await names(store, sales)).toHaveLength(i); } // straight away, the old way
        cloud.blind = false; later(OFF_FOR_MS); await names(store, sales); put(cloud, sales, 'pr', 9); await names(store, sales); cloud.rows = 0; later(60_000);
        expect(await names(store, sales)).toHaveLength(9);
        expect(cloud.rows).toBeLessThan(9); // and tries again later
      });

      it('doesn’t mind the shortcut being a few seconds behind', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { cloud, sales } = setup(), store = p.store(cloud, 'sam@acme.test');
        put(cloud, sales, 'pr', 1); await names(store, sales); put(cloud, sales, 'pr', 2); await names(store, sales);
        later(WHOLE_EVERY_MS); put(cloud, sales, 'pr', 3);
        cloud.behind = true; expect(await names(store, sales)).toHaveLength(3); cloud.behind = false;
        for (let i = 0; i < 4; i++) { later(60_000); expect(await names(store, sales)).toHaveLength(3); }
        expect(warn).not.toHaveBeenCalled();
      });

      it('never writes its own files again just because the shortcut left them out', async () => {
        const { cloud, sales } = setup(); let t = T0;
        const e = new SyncEngine(p.store(cloud, 'priya@acme.test'), newSyncState('pr', 'priya@acme.test'), () => (t += 1000));
        e.put(sales, 'job', 'j1', { n: 1 }); await e.sync(sales);
        e.put(sales, 'job', 'j2', { n: 2 }); await e.sync(sales); // trusted by now
        cloud.blind = true;
        e.put(sales, 'job', 'j3', { n: 3 });
        for (let i = 0; i < 4; i++) { await e.sync(sales); expect(await e.mend(sales)).toBe(0); t += 200_000; later(60_000); }
        expect(cloud.files.size).toBe(3);
      });

      it('looks properly after a file it remembers turns out to be gone', async () => {
        const { cloud, sales } = setup(), store = p.store(cloud, 'sam@acme.test');
        put(cloud, sales, 'pr', 1); await names(store, sales); put(cloud, sales, 'pr', 2); await names(store, sales);
        expect((store as any).shortcut(sales)).toBe(true);
        cloud.files.delete(at(cloud, 'pr', 2).id);
        expect((await store.readBatch(sales, { deviceId: 'pr', seq: 2, author: 'pr@acme.test' })).ok).toBe(false);
        cloud.blind = true; later(1000);
        expect(await names(store, sales)).toEqual(['pr/1/pr@acme.test']);
      });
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

describe('what’s new, one provider at a time', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const G = 'https://graph.microsoft.com/v1.0/sites/site-1/drive';
  const good = (seq: number) => ({ format: 'biscuit-changes', formatVersion: 1, deviceId: 'pr', seq, createdAt: '', changes: [] });
  const drive = () => {
    const cloud = new FakeCloud(), space = cloud.space('Sales', { sam: 'write' });
    cloud.plant(space, batchFileName('pr', 1), { biscuitBatch: '1', deviceId: 'pr', seq: '1' }, good(1), 'priya');
    return { cloud, space, store: new GoogleDriveStore(async () => 'sam', fakeDrive(cloud)) };
  };

  it('Drive: contents swapped after the list was read are never taken as the colleague’s', async () => {
    const { cloud, space, store } = drive(), l = await store.listBatches(space);
    [...cloud.files.values()][0].body = JSON.stringify({ ...good(1), changes: [{ evil: true }] }); // and the date put back
    const r = await store.readBatch(space, l.value![0]);
    expect(r.ok || r.error.kind).toBe('provider_outage');
  });
  it('Drive: a date in the future on one file doesn’t hide the ones after it', async () => {
    const { cloud, space, store } = drive(), time = cloud.time.bind(cloud);
    vi.spyOn(cloud, 'time').mockImplementation((f) => (f.appProperties.seq === '1' ? '2099-01-01T00:00:00.000Z' : time(f)));
    await store.listBatches(space);
    cloud.plant(space, batchFileName('pr', 2), { biscuitBatch: '1', deviceId: 'pr', seq: '2' }, good(2), 'priya');
    expect((await store.listBatches(space)).value).toHaveLength(2);
    expect(store.shortcut(space)).toBe(true);
    cloud.plant(space, batchFileName('pr', 3), { biscuitBatch: '1', deviceId: 'pr', seq: '3' }, good(3), 'priya');
    expect((await store.listBatches(space)).value).toHaveLength(3);
  });
  it('Drive: never asks for the feed of everything in someone’s Drive', async () => {
    const { cloud, space } = drive(), urls: string[] = [], f = fakeDrive(cloud);
    const store = new GoogleDriveStore(async () => 'sam', ((u: string, i: any) => { urls.push(u); return f(u, i); }) as any);
    for (let i = 0; i < 3; i++) await store.listBatches(space);
    expect(urls.every((u) => new URL(u).pathname === '/drive/v3/files' && u.includes(encodeURIComponent(`'${space}' in parents`)))).toBe(true);
  });

  /** A SharePoint that answers the delta request however the test says. */
  const graph = (delta: (n: number, url: string) => Response) => {
    const cloud = new FakeCloud(), space = cloud.space('Sales', { sam: 'write' }), f = fakeGraph(cloud), urls: string[] = []; let n = 0;
    cloud.plant(space, batchFileName('pr', 1), {}, good(1), 'priya');
    const store = new SharePointStore('site-1', async () => 'sam', ((u: string, i: any) => { urls.push(u); return u.includes('/children') || u.includes('/content') ? f(u, i) : Promise.resolve(delta(n++, u)); }) as any);
    return { cloud, space, store, urls, deltas: () => n };
  };
  const link = (value: unknown[] = []) => json({ value, '@odata.deltaLink': `${G}/root/delta?token=x` });

  it.each([['refused', 403], ['broken', 500], ['not there', 404], ['out of date', 410]])('SharePoint: the feed being %s never stops a sync, and isn’t asked for over and over', async (_, status) => {
    const { cloud, space, store, deltas } = graph(() => json({ error: { message: 'x' } }, status));
    for (let i = 2; i < 8; i++) {
      cloud.plant(space, batchFileName('pr', i), {}, good(i), 'priya');
      expect((await store.listBatches(space)).value).toHaveLength(i);
    }
    expect(deltas()).toBe(1);
  });
  /** The first two answers earn it: a place to start, then a file that's really there. After that, whatever the test says. */
  const trusted = async (then: (n: number, space: string, id: string) => Response) => {
    let space = '', id = '';
    const g = graph((n) => (n === 0 ? link() : n === 1 ? link([{ id, name: batchFileName('pr', 1), file: {}, parentReference: { id: space }, lastModifiedBy: { user: { email: 'priya' } } }]) : then(n - 2, space, id)));
    space = g.space; id = [...g.cloud.files.keys()][0];
    await g.store.listBatches(space); await g.store.listBatches(space);
    expect(g.store.shortcut(space)).toBe(true);
    g.urls.length = 0;
    return g;
  };
  it('SharePoint: an old place in the feed (410) means the whole folder is read, then the feed is used again', async () => {
    const { cloud, space, store, urls } = await trusted((n) => (n === 0 ? json({ error: { message: 'resync' } }, 410) : link()));
    cloud.plant(space, batchFileName('pr', 2), {}, good(2), 'priya');
    expect((await store.listBatches(space)).value).toHaveLength(2);
    urls.length = 0; await store.listBatches(space);
    expect(urls).toEqual([`${G}/root/delta?token=x`]);
  });
  it('SharePoint: being told to slow down is passed on', async () => {
    const { space, store, urls } = await trusted(() => json({}, 429));
    const r = await store.listBatches(space);
    expect(r.ok || r.error.kind).toBe('quota');
    expect(urls).toHaveLength(1);
  });
  it('SharePoint: only sends the sign-in to Microsoft', async () => {
    const { space, store, urls } = graph(() => json({ value: [], '@odata.deltaLink': 'https://evil.example/delta' }));
    for (let i = 0; i < 4; i++) expect((await store.listBatches(space)).value).toHaveLength(1);
    expect(urls.some((u) => u.includes('evil'))).toBe(false);
  });
  it('SharePoint: a change that doesn’t say who made it is looked up properly', async () => {
    const { cloud, space, store } = await trusted((n, parent, id) => (n ? link() : link([{ id, name: batchFileName('pr', 1), file: {}, parentReference: { id: parent } }])));
    [...cloud.files.values()][0].author = 'thief';
    expect((await store.listBatches(space)).value).toEqual([{ deviceId: 'pr', seq: 1, author: 'thief' }]);
  });
  it('SharePoint: files elsewhere in the library are passed over, and one moved away is dropped', async () => {
    const x = { name: batchFileName('zz', 1), file: {}, parentReference: { id: 'elsewhere' }, lastModifiedBy: { user: { email: 'x' } } };
    const { space, store, urls } = await trusted((n, _, id) => link([{ ...x, id: n ? id : 'other' }]));
    expect((await store.listBatches(space)).value).toHaveLength(1);
    expect((await store.listBatches(space)).value).toHaveLength(0);
    expect(urls).toHaveLength(2);
  });
  it('SharePoint: gives up on a feed that goes on and on', async () => {
    const { space, store, urls } = await trusted(() => json({ value: [], '@odata.nextLink': `${G}/root/delta?token=more` }));
    expect((await store.listBatches(space)).value).toHaveLength(1);
    expect(urls.length).toBeLessThan(15);
  });
});

describe('look', () => {
  const f = (seq: number, author = 'p') => ({ deviceId: 'pr', seq, author });
  const l = () => listingOf(new Map(), 's');
  it('keeps a file that arrives between reading the list and asking what’s new', async () => {
    const at = l(); let there = [1], news: number[] = [];
    const asks: Asks = { begin: async () => ok('m'), all: async () => ok({ files: new Map(there.map((n) => [`f${n}`, f(n)])) }), since: async () => ok({ changed: news.map((n) => [`f${n}`, f(n)] as [string, Seen]), mark: 'm' }) };
    await look(at, asks, {}, 1000);
    there = [1, 2]; news = [2, 3]; // 3 came after the list
    expect((await look(at, asks, {}, 2000)).value!.size).toBe(3);
    news = [];
    expect((await look(at, asks, {}, 3000)).value!.size).toBe(3);
  });
  it('isn’t won over by news of a deletion, or of a file that isn’t in the folder', async () => {
    const at = l(); let changed: News['changed'] = [];
    const asks: Asks = { begin: async () => ok('m'), all: async () => ok({ files: new Map([['f1', f(1)]]) }), since: async () => ok({ changed, mark: 'm' }) };
    await look(at, asks, {}, 1000);
    changed = [['f0', null]]; await look(at, asks, {}, 2000); expect(at.proven).toBe(false);
    changed = [['f9', f(9)]]; await look(at, asks, {}, 3000); expect(at.proven).toBe(false);
    changed = [['f1', f(1)]]; await look(at, asks, {}, 4000); expect(at.proven).toBe(true);
  });
  it('stops asking a shortcut that starts but never answers', async () => {
    const at = l(); let asked = 0;
    const asks: Asks = { begin: async () => (asked++, ok('m')), all: async () => ok({ files: new Map([['f1', f(1)]]) }), since: async () => (asked++, ok(null)) };
    for (let i = 1; i < 20; i++) expect((await look(at, asks, {}, i * 60_000)).value!.size).toBe(1);
    expect(asked).toBe(4);
  });
});

describe('the live check tries the shortcut', () => {
  const make = (cloud: FakeCloud, s: ChangeLogStore, blind: boolean) => Object.assign(s, {
    createSpace: async () => { const id = cloud.space('Check', { sam: 'write' }); cloud.blind = blind; return { ok: true, value: { id, name: 'Check', access: 'write' } }; },
    removeSpace: async () => ({ ok: true, value: undefined }),
  }) as unknown as LiveCheckStore;
  it.each([['Drive', false], ['Drive', true], ['SharePoint', false], ['SharePoint', true]])('%s, leaving files out: %s', async (name, blind) => {
    const cloud = new FakeCloud();
    const r = await runLiveCheck(make(cloud, name === 'Drive' ? new GoogleDriveStore(async () => 'sam', fakeDrive(cloud)) : new SharePointStore('site-1', async () => 'sam', fakeGraph(cloud)), blind as boolean), { batches: 3, waitMs: 1 });
    expect(r.ok).toBe(true);
    expect(r.steps.find((s) => s.name.startsWith('Ask only'))!.detail).toMatch(blind ? /^Not here/ : /^Works.*had the file/);
  });
});

describe('who can open a folder', () => {
  const says = (body: unknown, status = 200) => (async (url: string) => (/\/permissions/.test(url) ? json(body, status) : json({}, 500))) as unknown as typeof fetch;
  it('Google: people, groups and links, and nothing if it only gives part of the list', async () => {
    const at = (b: unknown, status?: number) => new GoogleDriveStore(async () => 't', says(b, status)).whoCanOpen('s');
    expect(await at({ permissions: [{ type: 'user', emailAddress: 'jo@acme.test' }, { type: 'user', emailAddress: 'gone@acme.test', deleted: true }, { type: 'domain', domain: 'acme.test', permissionDetails: [{ inherited: true }] }, { type: 'anyone' }] }))
      .toEqual([{ name: 'jo@acme.test', kind: 'person', inherited: false }, { name: 'acme.test', kind: 'group', inherited: true }, { name: 'Anyone with the link', kind: 'link', inherited: false }]);
    expect(await at({ permissions: [{ type: 'user' }], nextPageToken: 'x' })).toBeNull();
    expect(await at({}, 403)).toBeNull();
  });
  it('SharePoint: says who’s only there because of the site', async () => {
    const at = (b: unknown, status?: number) => new SharePointStore('site-1', async () => 't', says(b, status)).whoCanOpen('s');
    expect(await at({ value: [{ grantedToV2: { siteGroup: { displayName: 'Acme Members' } }, inheritedFrom: { driveId: 'd', id: 'root' } }, { grantedToV2: { user: { displayName: 'Jo' }, siteUser: { displayName: 'Jo' } } }, { link: { scope: 'organization' } }, { link: { scope: 'users' }, grantedToIdentitiesV2: [{ user: { email: 'fin@acme.test' } }] }] }))
      .toEqual([{ name: 'Acme Members', kind: 'group', inherited: true }, { name: 'Jo', kind: 'person', inherited: false }, { name: 'Anyone in the organisation with the link', kind: 'link', inherited: false }, { name: 'fin@acme.test', kind: 'person', inherited: false }]);
    // What a real site says about a folder nobody's shared: a link that only works for people already let in.
    expect(await at({ value: [{ grantedToV2: { siteGroup: { displayName: 'Acme Owners' } } }, { roles: ['read'], grantedToIdentitiesV2: [], link: { scope: 'existingAccess', type: 'unknown' } }] })).toEqual([{ name: 'Acme Owners', kind: 'group', inherited: false }]);
    // A kind of link nobody's heard of is still worth a warning.
    expect((await at({ value: [{ link: { scope: 'something-new' } }] }))?.[0].kind).toBe('link');
    expect(await at({}, 403)).toBeNull();
  });
});
