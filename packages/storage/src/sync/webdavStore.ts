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

import { isOurBackup, readBackupName } from '../backupNames';
import { loadedCompany } from '../workspace';
import { fail, ok, Result } from '../contract/types';
import { CheckedFiles, eachAtOnce, FileBackend, SignedFileStore } from './signedFileStore';
import type { Signer } from './signing';
import { sha256Hex, type BackupTarget, type DriveBackupFile } from '../driveBackup';

export interface WebDavConfig {
  /** The folder Biscuit may use, e.g. https://cloud.example.co.uk/remote.php/dav/files/alex/ */
  url: string;
  username: string;
  /** Use an app password with access to files only, not your main password. */
  password: string;
}

const SETTINGS_KEY = 'biscuit_webdav';
export type SavedServer = Pick<WebDavConfig, 'url' | 'username'>;

// The password is only ever in this page's memory: never written to the
// browser's storage, and gone when the page closes, reloads or signs out.
let held: WebDavConfig | null = null;
const sameServer = (a: SavedServer | null, b: SavedServer | null) => !!a && !!b && a.url === b.url && a.username === b.username;

export function holdServerPassword(c: WebDavConfig | null) {
  held = c ? { url: c.url, username: c.username, password: c.password } : null;
}

/** Earlier versions accepted https://name:password@server/, which browsers refuse to open, and saved it. Take the login out. */
function withoutLogin(url: string): string {
  try {
    const u = new URL(url);
    if (!u.username && !u.password) return url;
    u.username = ''; u.password = '';
    return u.toString();
  } catch { return url; }
}

/** The server set up here, whether or not its password has been entered since the page opened. */
export function savedServer(): SavedServer | null {
  try {
    const c = JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || 'null');
    if (!c?.url) return null;
    const server = { url: withoutLogin(String(c.url)), username: String(c.username || '') };
    if (server.url !== c.url && !('password' in c)) globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(server));
    if ('password' in c) {
      // Saved by a version that kept the password: use it until this page closes, and take it out of storage.
      if (!held && c.password) holdServerPassword({ ...server, password: String(c.password) });
      globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(server));
    }
    return server;
  } catch { return null; }
}

/** The server, ready to use. Null if there isn't one, or its password is needed again. */
export function loadWebDavConfig(): WebDavConfig | null {
  const s = savedServer();
  return sameServer(s, held) ? { ...held! } : null;
}
export const serverNeedsPassword = () => !!savedServer() && !loadWebDavConfig();

export function saveWebDavConfig(c: WebDavConfig | null) {
  holdServerPassword(c);
  if (c) globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify({ url: c.url, username: c.username })); else globalThis.localStorage?.removeItem(SETTINGS_KEY);
}

/** Sent on the window once a missing password has been entered. */
export const SERVER_READY_EVENT = 'biscuit:server-ready';

/**
 * Checks a username and password against the server itself, for signing in. The
 * folder must open with them and must not open without them: a folder anyone
 * can read says nothing about who is asking. Throws with the reason if not.
 */
export async function proveServerLogin(c: WebDavConfig, f: typeof fetch = ((i: any, o: any) => fetch(i, o)) as typeof fetch): Promise<void> {
  if (!c.username || !c.password) throw new Error('Enter your username and app password.');
  if (c.username.includes(':')) throw new Error('A username can’t contain a colon.');
  const ask = (headers: Record<string, string>) => f(c.url, { method: 'PROPFIND', headers: { Depth: '0', ...headers }, credentials: 'omit', cache: 'no-store', redirect: 'manual' });
  let mine: Response, anyone: Response;
  try { mine = await ask({ Authorization: basicAuth(c) }); } catch { throw new Error('Your server couldn’t be reached. Check the address, and that the server is on.'); }
  if (isRedirect(mine)) throw new Error(REDIRECTED);
  if (mine.status === 401) throw new Error('Your server refused that username or app password.');
  if (mine.status === 403) throw new Error('Your server knows that account, but it isn’t allowed to open this folder.');
  if (mine.status === 404) throw new Error('Your server has no folder at that address.');
  if (mine.status !== 207) throw new Error(`That address doesn’t look like a WebDAV folder (the server answered ${mine.status}).`);
  try { anyone = await ask({}); } catch { throw new Error('Biscuit CRM couldn’t confirm that the folder needs a password. If your server has its own address, its CORS settings must cover refused requests (401) too.'); }
  if (anyone.status !== 401) throw new Error('That folder opens without a password, so it can’t show who you are. Make the server ask for one, then sign in.');
}

// Never followed: a redirect could carry a whole backup to a different server.
// Browsers hide the details of one they were told not to follow (opaqueredirect, status 0).
const isRedirect = (r: Response) => r.type === 'opaqueredirect' || [301, 302, 303, 307, 308].includes(r.status);
const REDIRECTED = 'Your server tried to send Biscuit CRM to a different address, so nothing was sent on. Enter the folder’s final address.';

const basicAuth = (c: WebDavConfig) => 'Basic ' + btoa(unescape(encodeURIComponent(`${c.username}:${c.password}`)));

/** Origins this copy of Biscuit was built to allow (NEXT_PUBLIC_CSP_CONNECT_EXTRA). */
export function allowedServerOrigins(extra = process.env.NEXT_PUBLIC_CSP_CONNECT_EXTRA || ''): string[] {
  return extra.split(/\s+/).filter(s => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s));
}

/** Checks the address before anything is sent, with an explanation if this copy can't reach it. */
export function checkWebDavUrl(url: string, extra?: string, ownOrigin?: string): string {
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new Error('Enter the full address of the folder, starting https://'); }
  if (u.protocol !== 'https:') throw new Error('The server must use https.');
  // The address is saved in the browser; the password never is.
  if (u.username || u.password) throw new Error('Leave the username and password out of the address. Enter them in their own boxes.');
  if (u.search || u.hash) throw new Error('Enter just the folder’s address, without anything after a ? or #.');
  // Served from Biscuit's own address (a reverse proxy, the recommended set-up): always allowed.
  const own = ownOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  if (u.origin !== own && !allowedServerOrigins(extra).includes(u.origin)) {
    throw new Error(`This copy of Biscuit CRM isn't set up to reach ${u.origin}. Your own server works with a copy of Biscuit CRM you run yourself, with ${u.origin} in NEXT_PUBLIC_CSP_CONNECT_EXTRA. See docs/own-storage.md.`);
  }
  return u.toString().replace(/\/?$/, '/');
}

const enc = (s: string) => s.split('/').map(encodeURIComponent).join('/');

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()];
  const n = dec ? Number(dec) : parseInt(hex, 16);
  return n <= 0x10ffff ? String.fromCodePoint(n) : all;
});

/**
 * Names in a PROPFIND (Depth: 1) reply, folders marked. Tolerates any namespace
 * prefix. A name that isn't valid UTF-8 (an old Latin-1 file, or one planted to
 * cause trouble) is left out: Biscuit never writes one, and it mustn't stop the rest.
 */
export function parsePropfind(xml: string, folderPath: string): { name: string; folder: boolean; version?: string }[] {
  const found: { path: string; name: string; folder: boolean; version?: string }[] = [];
  const base = decodeURIComponent(new URL(folderPath, 'https://x').pathname).replace(/\/+$/, '');
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/g)) {
    const href = /<(?:[\w-]+:)?href>\s*([^<]+?)\s*<\//.exec(m[0])?.[1];
    if (!href) continue;
    let path: string, name: string;
    try {
      const raw = new URL(unescapeXml(href), 'https://x').pathname.replace(/\/+$/, '');
      path = decodeURIComponent(raw);
      name = decodeURIComponent(raw.slice(raw.lastIndexOf('/') + 1));
    } catch { continue; }
    if (name.includes('/')) continue; // an escaped slash: not a name inside this folder
    const tag = (t: string) => new RegExp(`<(?:[\\w-]+:)?${t}>\\s*([^<]+?)\\s*</`).exec(m[0])?.[1];
    const version = tag('getetag') || tag('getlastmodified');
    found.push({ path, name, folder: /<(?:[\w-]+:)?collection\s*\/?>/.test(m[0]), ...(version ? { version } : {}) });
  }
  // The reply includes the folder itself. Behind a proxy that changes the path it goes by
  // the server's own path, so then it's the folder of the same name that holds all the others.
  const self = found.find((x) => x.path === base)
    ?? found.find((x) => x.folder && x.name === base.slice(base.lastIndexOf('/') + 1) && found.every((y) => y === x || y.path.startsWith(`${x.path}/`)));
  return found.filter((x) => x !== self && x.path !== base && x.name).map(({ path: _, ...x }) => x);
}

export class WebDavClient {
  constructor(private readonly cfg: WebDavConfig, private readonly f: typeof fetch = ((input: any, init?: any) => fetch(input, init)) as typeof fetch) {}

  url(path: string) { return this.cfg.url.replace(/\/?$/, '/') + enc(path); }

  async req(method: string, path: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
    // No cookies: a session the server set for someone else must never decide who is writing.
    const res = await this.f(this.url(path), { method, body: init.body, credentials: 'omit', redirect: 'manual', headers: { Authorization: basicAuth(this.cfg), ...init.headers } })
      // The browser says no more than "Failed to fetch", whatever went wrong.
      .catch(() => { throw new DavError('Your server can’t be reached. Check you’re online and the server’s on. Biscuit CRM will keep trying.', 0); });
    if (isRedirect(res)) throw new DavError(REDIRECTED, 400);
    return res;
  }

  /** Creates each folder along the path; existing ones are fine. */
  async ensureFolders(path: string) {
    const parts = path.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const res = await this.req('MKCOL', parts.slice(0, i).join('/') + '/');
      if (!res.ok && res.status !== 405) throw status(res, `Creating ${parts.slice(0, i).join('/')}`);
    }
  }

  async list(path: string): Promise<{ name: string; folder: boolean; version?: string }[] | null> {
    const res = await this.req('PROPFIND', path.replace(/\/?$/, '/'), {
      headers: { Depth: '1', 'Content-Type': 'application/xml' },
      body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getetag/><d:getlastmodified/></d:prop></d:propfind>',
    });
    if (res.status === 404) return null;
    if (res.status === 403) throw new DavError(`Your login can’t open “${path}” on the server. Ask whoever runs it to let you in.`, 403);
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
    // The new name travels in a header that a proxy which changes the path or host leaves wrong.
    if (res.status === 409 || res.status === 500 || res.status === 502) throw new DavError(`Moving ${from}: the server answered ${res.status}. If it’s behind a proxy, the proxy must keep the same path and host: see docs/own-storage.md.`, res.status);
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
  if (s === 429 || s >= 500 || !s) return fail('provider_outage', e?.message || 'The server could not be reached. Check the address and that it allows this copy of Biscuit CRM (CORS).', { retryAfterMs: 10_000 });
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
    removeFile: (path) => dav.remove(path),
    fail: (e) => asResult(e),
  };
}

/** Team sync over WebDAV: spaces are folders under Biscuit/Team, every change file signed by its device. */
export class WebDavStore extends SignedFileStore {
  constructor(cfg: WebDavConfig, f?: typeof fetch, opts: { signer?: Signer; actor?: string; checked?: CheckedFiles } = {}) {
    super(webDavBackend(new WebDavClient(cfg, f)), opts);
  }
}

/**
 * Where this account's backups go. People often share one server folder (it's
 * how they share a team space), and a backup holds everything on its owner's
 * device, so each username has its own: nobody is offered, restores or tidies
 * away a colleague's. The hash keeps "Alex" and "alex" apart on servers that
 * ignore capitals, and makes any username safe as a folder name.
 */
export async function serverBackupFolder(username: string): Promise<string> {
  const readable = username.toLowerCase().replace(/[^a-z0-9-]+/g, '_').slice(0, 40);
  return `Biscuit/Backups/${readable}-${(await sha256Hex(username)).slice(0, 10)}`;
}

/** Backups on the server, each with a .sha256 file; older ones move to Bin inside the same folder. */
export function webDavBackupTarget(cfg: WebDavConfig, f?: typeof fetch): BackupTarget {
  const dav = new WebDavClient(cfg, f);
  const host = (() => { try { return new URL(cfg.url).host; } catch { return 'your server'; } })();
  const home = serverBackupFolder(cfg.username);
  const company = loadedCompany();
  return {
    provider: 'webdav',
    label: host,
    async upload(fileName, body, sha256) {
      const dir = await home;
      await dav.ensureFolders(dir);
      if (!(await dav.putNew(`${dir}/${fileName}`, body))) throw new Error('A backup with this name already exists.');
      await dav.putNew(`${dir}/${fileName}.sha256`, sha256);
      return { id: fileName };
    },
    download: async (id) => dav.get(`${await home}/${id}`),
    async list() {
      const dir = await home;
      const items = (await dav.list(dir)) || [];
      const files: DriveBackupFile[] = [];
      await eachAtOnce(items, async (i) => {
        if (i.folder || !isOurBackup(i.name, company)) return;
        let sha256: string | undefined;
        try { sha256 = (await dav.get(`${dir}/${i.name}.sha256`)).trim(); } catch {}
        files.push({ id: i.name, name: i.name, createdTime: readBackupName(i.name)!.createdAt, sha256 });
      });
      return files.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
    },
    companyFiles: async () => ((await dav.list(await home)) || []).filter((i) => !i.folder && !!readBackupName(i.name)?.company).map((i) => i.name),
    async bin(id) {
      const dir = await home;
      await dav.ensureFolders(`${dir}/Bin`);
      await dav.move(`${dir}/${id}`, `${dir}/Bin/${id}`);
      await dav.move(`${dir}/${id}.sha256`, `${dir}/Bin/${id}.sha256`);
    },
  };
}
