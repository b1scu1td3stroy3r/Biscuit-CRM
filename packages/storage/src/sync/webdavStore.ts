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
// itself refuses a second file with the same name. WebDAV doesn't record who
// wrote each file, so every change file is signed by its device's own key
// (signedFileStore.ts); access is decided by the server's accounts.

import { fail, ok, Result } from '../contract/types';
import { FileBackend, SignedFileStore } from './signedFileStore';
import type { Signer } from './signing';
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
export function checkWebDavUrl(url: string, extra?: string, ownOrigin?: string): string {
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new Error('Enter the full address of the folder, starting https://'); }
  if (u.protocol !== 'https:') throw new Error('The server must use https.');
  // Served from Biscuit's own address (a reverse proxy, the recommended set-up): always allowed.
  const own = ownOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  if (u.origin !== own && !allowedServerOrigins(extra).includes(u.origin)) {
    throw new Error(`This copy of Biscuit isn't set up to reach ${u.origin}. Your own server works with a copy of Biscuit you run yourself, with ${u.origin} in NEXT_PUBLIC_CSP_CONNECT_EXTRA. See docs/own-storage.md.`);
  }
  return u.toString().replace(/\/?$/, '/');
}

const enc = (s: string) => s.split('/').map(encodeURIComponent).join('/');
const BACKUP = /^biscuit_backup_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.json$/;

/** Names in a PROPFIND (Depth: 1) reply, folders marked. Tolerates any namespace prefix. */
export function parsePropfind(xml: string, folderPath: string): { name: string; folder: boolean; version?: string }[] {
  const out: { name: string; folder: boolean; version?: string }[] = [];
  const base = decodeURIComponent(new URL(folderPath, 'https://x').pathname).replace(/\/+$/, '');
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/g)) {
    const href = /<(?:[\w-]+:)?href>\s*([^<]+?)\s*<\//.exec(m[0])?.[1];
    if (!href) continue;
    const path = decodeURIComponent(new URL(href.replace(/&amp;/g, '&'), 'https://x').pathname).replace(/\/+$/, '');
    if (path === base) continue; // the folder itself
    const name = path.slice(path.lastIndexOf('/') + 1);
    const tag = (t: string) => new RegExp(`<(?:[\\w-]+:)?${t}>\\s*([^<]+?)\\s*</`).exec(m[0])?.[1];
    const version = tag('getetag') || tag('getlastmodified');
    if (name) out.push({ name, folder: /<(?:[\w-]+:)?collection\s*\/?>/.test(m[0]), ...(version ? { version } : {}) });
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

  async list(path: string): Promise<{ name: string; folder: boolean; version?: string }[] | null> {
    const res = await this.req('PROPFIND', path.replace(/\/?$/, '/'), {
      headers: { Depth: '1', 'Content-Type': 'application/xml' },
      body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getetag/><d:getlastmodified/></d:prop></d:propfind>',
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

/** File operations on the WebDAV server, for the signed team-sync store. */
export function webDavBackend(dav: WebDavClient): FileBackend {
  return {
    list: (path) => dav.list(path),
    read: (path) => dav.get(path),
    writeNew: (path, body) => dav.putNew(path, body),
    move: (from, to) => dav.move(from, to),
    mkdirs: (path) => dav.ensureFolders(path),
    removeFolder: (path) => dav.remove(path.replace(/\/?$/, '/')),
    fail: (e) => asResult(e),
  };
}

/** Team sync over WebDAV: spaces are folders under Biscuit/Team, every change file signed by its device. */
export class WebDavStore extends SignedFileStore {
  constructor(cfg: WebDavConfig, f?: typeof fetch, opts: { signer?: Signer; actor?: string } = {}) {
    super(webDavBackend(new WebDavClient(cfg, f)), opts);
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
