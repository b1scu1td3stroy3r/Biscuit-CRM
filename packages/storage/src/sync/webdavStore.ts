// packages/storage/src/sync/webdavStore.ts
//
// Storage on the business's own server over WebDAV: Nextcloud, ownCloud,
// Synology or QNAP NAS, Apache or nginx with WebDAV, and most file servers.
// The same layout as the folder option:
//   <base>/Biscuit/Backups/…   and   <base>/Biscuit/Team/<space>/<device>.<seq>.json
//
// Only for a business running its own copy of Biscuit: the shared site's
// Content-Security-Policy only lets the browser talk to servers listed in
// NEXT_PUBLIC_CSP_CONNECT_EXTRA when that copy was built, and the server must
// allow the copy's address (CORS). See docs/own-storage.md.
//
// Files are never overwritten: uploads send If-None-Match: *, so the server
// itself refuses a second file with the same name. Like a shared folder,
// WebDAV doesn't record who wrote each file, so authorship is what each
// device says about itself; access is decided by the server's accounts.

import { fail, ok, Result } from '../contract/types';
import type { BatchRef, ChangeBatch, ChangeLogStore, SpaceInfo } from './types';
import type { BackupTarget, DriveBackupFile } from '../driveBackup';

export interface WebDavConfig {
  /** The folder Biscuit may use, e.g. https://cloud.example.co.uk/remote.php/dav/files/terry/ */
  url: string;
  username: string;
  /** Use an app password with access to files only, not your main password. */
  password: string;
}

const SETTINGS_KEY = 'biscuit_webdav';

export function loadWebDavConfig(): WebDavConfig | null {
  try { const c = JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || 'null'); return c?.url ? c : null; } catch { return null; }
}
export function saveWebDavConfig(c: WebDavConfig | null) {
  if (c) globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(c)); else globalThis.localStorage?.removeItem(SETTINGS_KEY);
}

/** Origins this copy of Biscuit was built to allow (NEXT_PUBLIC_CSP_CONNECT_EXTRA). */
export function allowedServerOrigins(extra = process.env.NEXT_PUBLIC_CSP_CONNECT_EXTRA || ''): string[] {
  return extra.split(/\s+/).filter(s => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s));
}

/** Checks the address before anything is sent, with an explanation if this copy can't reach it. */
export function checkWebDavUrl(url: string, extra?: string): string {
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new Error('Enter the full address of the folder, starting https://'); }
  if (u.protocol !== 'https:') throw new Error('The server must use https.');
  if (!allowedServerOrigins(extra).includes(u.origin)) {
    throw new Error(`This copy of Biscuit isn't set up to reach ${u.origin}. Your own server works with a copy of Biscuit you run yourself, with ${u.origin} in NEXT_PUBLIC_CSP_CONNECT_EXTRA. See docs/own-storage.md.`);
  }
  return u.toString().replace(/\/?$/, '/');
}

const enc = (s: string) => s.split('/').map(encodeURIComponent).join('/');
const BATCH = /^([A-Za-z0-9_-]{1,64})\.(\d{1,9})\.json$/;
const BACKUP = /^biscuit_backup_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.json$/;
const safeName = (s: string) => /^[A-Za-z0-9 _.,()'&-]{1,80}$/.test(s) && !s.startsWith('.');

/** Names in a PROPFIND (Depth: 1) reply, folders marked. Tolerates any namespace prefix. */
export function parsePropfind(xml: string, folderPath: string): { name: string; folder: boolean }[] {
  const out: { name: string; folder: boolean }[] = [];
  const base = decodeURIComponent(new URL(folderPath, 'https://x').pathname).replace(/\/+$/, '');
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/g)) {
    const href = /<(?:[\w-]+:)?href>\s*([^<]+?)\s*<\//.exec(m[0])?.[1];
    if (!href) continue;
    const path = decodeURIComponent(new URL(href.replace(/&amp;/g, '&'), 'https://x').pathname).replace(/\/+$/, '');
    if (path === base) continue; // the folder itself
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (name) out.push({ name, folder: /<(?:[\w-]+:)?collection\s*\/?>/.test(m[0]) });
  }
  return out;
}

export class WebDavClient {
  constructor(private readonly cfg: WebDavConfig, private readonly f: typeof fetch = ((input: any, init?: any) => fetch(input, init)) as typeof fetch) {}

  url(path: string) { return this.cfg.url.replace(/\/?$/, '/') + enc(path); }

  async req(method: string, path: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
    const auth = 'Basic ' + btoa(unescape(encodeURIComponent(`${this.cfg.username}:${this.cfg.password}`)));
    return this.f(this.url(path), { method, body: init.body, headers: { Authorization: auth, ...init.headers } });
  }

  /** Creates each folder along the path; existing ones are fine. */
  async ensureFolders(path: string) {
    const parts = path.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const res = await this.req('MKCOL', parts.slice(0, i).join('/') + '/');
      if (!res.ok && res.status !== 405 && res.status !== 301) throw status(res, `Creating ${parts.slice(0, i).join('/')}`);
    }
  }

  async list(path: string): Promise<{ name: string; folder: boolean }[] | null> {
    const res = await this.req('PROPFIND', path.replace(/\/?$/, '/'), {
      headers: { Depth: '1', 'Content-Type': 'application/xml' },
      body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
    });
    if (res.status === 404) return null;
    if (!res.ok && res.status !== 207) throw status(res, `Listing ${path}`);
    return parsePropfind(await res.text(), this.url(path.replace(/\/?$/, '/')));
  }

  /** Writes a new file; refuses (returns false) if one with that name exists. */
  async putNew(path: string, body: string): Promise<boolean> {
    const res = await this.req('PUT', path, { body, headers: { 'If-None-Match': '*', 'Content-Type': 'application/json' } });
    if (res.status === 412) return false;
    if (!res.ok) throw status(res, `Writing ${path}`);
    return true;
  }

  async get(path: string): Promise<string> {
    const res = await this.req('GET', path);
    if (!res.ok) throw status(res, `Reading ${path}`);
    return res.text();
  }

  async remove(path: string) {
    const res = await this.req('DELETE', path);
    if (!res.ok && res.status !== 404) throw status(res, `Removing ${path}`);
  }

  async move(from: string, to: string) {
    const res = await this.req('MOVE', from, { headers: { Destination: this.url(to), Overwrite: 'F' } });
    if (!res.ok && res.status !== 404) throw status(res, `Moving ${from}`);
  }
}

class DavError extends Error { constructor(msg: string, readonly httpStatus: number) { super(msg); } }
function status(res: Response, what: string) {
  const why = res.status === 401 ? 'the username or app password was refused'
    : res.status === 403 ? 'this account may not do that'
    : res.status === 507 ? 'the server is full'
    : `the server answered ${res.status}`;
  return new DavError(`${what}: ${why}.`, res.status);
}
function asResult(e: any): Result<never> {
  const s = e?.httpStatus;
  if (s === 401 || s === 403) return fail('permission_denied', e.message);
  if (s === 404) return fail('not_found', e.message);
  if (s === 429 || s >= 500 || !s) return fail('provider_outage', e?.message || 'The server could not be reached. Check the address and that it allows this copy of Biscuit (CORS).', { retryAfterMs: 10_000 });
  return fail('invalid', e.message);
}

/** Team sync over WebDAV. Spaces are folders under Biscuit/Team. */
export class WebDavStore implements ChangeLogStore {
  private readonly dav: WebDavClient;
  constructor(cfg: WebDavConfig, f?: typeof fetch) { this.dav = new WebDavClient(cfg, f); }

  async listSpaces(): Promise<Result<SpaceInfo[]>> {
    try {
      const items = (await this.dav.list('Biscuit/Team')) || [];
      return ok(items.filter(i => i.folder).map(i => ({ id: i.name, name: i.name, access: 'write' as const })));
    } catch (e) { return asResult(e); }
  }

  async createSpace(name: string): Promise<Result<SpaceInfo>> {
    const clean = name.trim();
    if (!safeName(clean)) return fail('invalid', 'Use letters, numbers and spaces for the space name.');
    try { await this.dav.ensureFolders(`Biscuit/Team/${clean}`); return ok({ id: clean, name: clean, access: 'write' }); }
    catch (e) { return asResult(e); }
  }

  async removeSpace(spaceId: string): Promise<Result<void>> {
    if (!safeName(spaceId)) return fail('invalid', 'Unknown space.');
    try { await this.dav.remove(`Biscuit/Team/${spaceId}/`); return ok(undefined); } catch (e) { return asResult(e); }
  }

  async appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>> {
    if (!safeName(spaceId) || !/^[A-Za-z0-9_-]{1,64}$/.test(batch.deviceId) || !Number.isInteger(batch.seq) || batch.seq < 1) return fail('invalid', 'Unsafe space, device ID or number.');
    try {
      const fresh = await this.dav.putNew(`Biscuit/Team/${spaceId}/${batch.deviceId}.${batch.seq}.json`, JSON.stringify(batch));
      if (!fresh) return fail('conflict', 'A batch with this number already exists.');
      return ok({ deviceId: batch.deviceId, seq: batch.seq, author: `device:${batch.deviceId}` });
    } catch (e) { return asResult(e); }
  }

  async listBatches(spaceId: string): Promise<Result<BatchRef[]>> {
    if (!safeName(spaceId)) return fail('not_found', 'Unknown space.');
    try {
      const items = await this.dav.list(`Biscuit/Team/${spaceId}`);
      if (!items) return fail('not_found', 'That space no longer exists.');
      const refs: BatchRef[] = [];
      for (const i of items) {
        const m = !i.folder ? BATCH.exec(i.name) : null;
        if (m && Number(m[2]) >= 1) refs.push({ deviceId: m[1], seq: Number(m[2]), author: `device:${m[1]}` });
      }
      return ok(refs);
    } catch (e) { return asResult(e); }
  }

  async readBatch(spaceId: string, ref: BatchRef): Promise<Result<unknown>> {
    try { return ok(JSON.parse(await this.dav.get(`Biscuit/Team/${spaceId}/${ref.deviceId}.${ref.seq}.json`))); }
    catch (e) { return e instanceof SyntaxError ? fail('invalid', 'A change file is damaged.') : asResult(e); }
  }
}

/** Backups in Biscuit/Backups on the server, each with a .sha256 file; older ones move to Backups/Bin. */
export function webDavBackupTarget(cfg: WebDavConfig, f?: typeof fetch): BackupTarget {
  const dav = new WebDavClient(cfg, f);
  const host = (() => { try { return new URL(cfg.url).host; } catch { return 'your server'; } })();
  return {
    provider: 'webdav',
    label: host,
    async upload(fileName, body, sha256) {
      await dav.ensureFolders('Biscuit/Backups');
      if (!(await dav.putNew(`Biscuit/Backups/${fileName}`, body))) throw new Error('A backup with this name already exists.');
      await dav.putNew(`Biscuit/Backups/${fileName}.sha256`, sha256);
      return { id: fileName };
    },
    download: (id) => dav.get(`Biscuit/Backups/${id}`),
    async list() {
      const items = (await dav.list('Biscuit/Backups')) || [];
      const files: DriveBackupFile[] = [];
      for (const i of items) {
        const m = !i.folder ? BACKUP.exec(i.name) : null;
        if (!m) continue;
        let sha256: string | undefined;
        try { sha256 = (await dav.get(`Biscuit/Backups/${i.name}.sha256`)).trim(); } catch {}
        files.push({ id: i.name, name: i.name, createdTime: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, sha256 });
      }
      return files.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
    },
    async bin(id) {
      await dav.ensureFolders('Biscuit/Backups/Bin');
      await dav.move(`Biscuit/Backups/${id}`, `Biscuit/Backups/Bin/${id}`);
      await dav.move(`Biscuit/Backups/${id}.sha256`, `Biscuit/Backups/Bin/${id}.sha256`);
    },
  };
}
