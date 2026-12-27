import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadIdentity, saveIdentity, serverAccountId, serverAccountLabel, serverFromAccountId, serverIdentity } from '../packages/storage/src/identity';
import { hashPin, loadLock, MAX_ATTEMPTS, notePasscode, passcodeWait } from '../lib/appLock';

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
const cfg = { url: 'https://biscuit.example.co.uk/dav/', username: 'alex', password: 's3cret-app-pw' };
const alex = { provider: 'server' as const, id: serverAccountId(cfg), label: serverAccountLabel(cfg) };
const everything = () => JSON.stringify([[...(localStorage as any).m], [...(sessionStorage as any).m]]);
let ws: typeof import('../packages/storage/src/workspace');
let dav: typeof import('../packages/storage/src/sync/webdavStore');
/** Reloading the page: memory is lost, storage isn't. */
const reload = async () => {
  vi.resetModules();
  ws = await import('../packages/storage/src/workspace');
  dav = await import('../packages/storage/src/sync/webdavStore');
};
beforeEach(async () => {
  vi.stubGlobal('localStorage', new Store());
  vi.stubGlobal('sessionStorage', new Store());
  await reload();
});

describe('proving a login against the server', () => {
  /** Answers with one status for the right password and another for no password. */
  const server = (withPassword: number, without: number | 'blocked') => vi.fn(async (_u: any, o: any) => {
    if (o.headers.Authorization) return new Response(null, { status: withPassword });
    if (without === 'blocked') throw new TypeError('Failed to fetch');
    return new Response(null, { status: without });
  });
  it('accepts a folder that opens with the password and not without it, and never sends cookies', async () => {
    const f = server(207, 401);
    await expect(dav.proveServerLogin(cfg, f as any)).resolves.toBeUndefined();
    expect(f.mock.calls.every(([, o]) => o.credentials === 'omit')).toBe(true);
  });
  it.each([
    [401, 401, /refused/], [403, 401, /isn’t allowed/], [404, 401, /no folder/], [200, 401, /doesn’t look like/],
    [207, 207, /opens without a password/], [207, 200, /opens without a password/], [207, 'blocked', /couldn’t confirm/],
  ])('refuses when the server answers %s with the password and %s without', async (a, b, why) => {
    await expect(dav.proveServerLogin(cfg, server(a as number, b as any) as any)).rejects.toThrow(why as RegExp);
  });
  it('doesn’t follow a redirect to another server', async () => {
    const f = server(302, 401);
    await expect(dav.proveServerLogin(cfg, f as any)).rejects.toThrow('different address');
    expect(f.mock.calls.every(([, o]) => o.redirect === 'manual')).toBe(true);
  });
  it('refuses a blank password, and a username that could pass for another', async () => {
    await expect(dav.proveServerLogin({ ...cfg, password: '' }, server(207, 401) as any)).rejects.toThrow('Enter');
    await expect(dav.proveServerLogin({ ...cfg, username: 'alex:x' }, server(207, 401) as any)).rejects.toThrow('colon');
  });
});

describe('the server password', () => {
  it('is never written to storage, and is gone after a reload', async () => {
    dav.saveWebDavConfig(cfg);
    expect(dav.loadWebDavConfig()).toEqual(cfg);
    expect(everything()).not.toContain(cfg.password);
    await reload();
    expect(dav.savedServer()).toEqual({ url: cfg.url, username: 'alex' });
    expect(dav.loadWebDavConfig()).toBeNull();
    expect(dav.serverNeedsPassword()).toBe(true);
  });
  it('saved by an earlier version is taken out of storage, and works until the page closes', async () => {
    localStorage.setItem('biscuit_webdav', JSON.stringify(cfg));
    expect(dav.loadWebDavConfig()).toEqual(cfg);
    expect(everything()).not.toContain(cfg.password);
  });
  it('saved by an earlier version is taken out of other people’s workspaces too', () => {
    localStorage.setItem('biscuit_ws_stash_abc', JSON.stringify({ biscuit_webdav: JSON.stringify(cfg), biscuit_x: '1' }));
    ws.repairWorkspace();
    expect(everything()).not.toContain(cfg.password);
    expect(JSON.parse(localStorage.getItem('biscuit_ws_stash_abc')!)).toEqual({ biscuit_webdav: JSON.stringify({ url: cfg.url, username: 'alex' }), biscuit_x: '1' });
  });
  it('inside a saved address is taken out of storage', () => {
    localStorage.setItem('biscuit_webdav', JSON.stringify({ url: 'https://alex:s3cret-app-pw@nas.example.co.uk/dav/', username: 'alex' }));
    expect(dav.savedServer()).toEqual({ url: 'https://nas.example.co.uk/dav/', username: 'alex' });
    expect(everything()).not.toContain(cfg.password);
  });
  it('isn’t used for a different server or username', () => {
    dav.saveWebDavConfig(cfg);
    localStorage.setItem('biscuit_webdav', JSON.stringify({ url: cfg.url, username: 'sam' }));
    expect(dav.loadWebDavConfig()).toBeNull();
  });
});

describe('server accounts and workspaces', () => {
  it('match on folder and username exactly, never on what they’re called', () => {
    ws.addOwner(alex);
    expect(ws.accessFor(alex, 5).kind).toBe('open');
    expect(ws.accessFor({ provider: 'local', label: alex.label }, 5).kind).toBe('other');
    expect(ws.accessFor({ provider: 'server', label: alex.label }, 5).kind).toBe('other');
    for (const other of [{ ...cfg, username: 'Alex' }, { ...cfg, url: 'https://biscuit.example.co.uk/other/' }]) expect(ws.accessFor({ ...alex, id: serverAccountId(other) }, 5).kind).toBe('other');
  });
  it('taking over data made with a typed name stops the name opening it', () => {
    ws.addOwner({ provider: 'local', label: 'Alex' });
    ws.dropNameOnlyOwners(); // nobody proven yet: must not be left with no owner
    expect(ws.accessFor({ provider: 'local', label: 'alex' }, 5).kind).toBe('open');
    ws.addOwner(alex);
    ws.dropNameOnlyOwners();
    expect(ws.accessFor({ provider: 'local', label: 'Alex' }, 5).kind).toBe('other');
    expect(ws.accessFor(alex, 5).kind).toBe('open');
  });
  it('the ID survives awkward usernames, and the label hides most of it', () => {
    const odd = { url: cfg.url, username: 'a#b@c.uk é' };
    expect(serverFromAccountId(serverAccountId(odd))).toEqual(odd);
    expect(ws.maskLabel({ provider: 'server', label: serverAccountLabel(odd) })).toBe('a… (biscuit.example.co.uk)');
  });
  it('identity is kept without an email, but not without an ID', () => {
    saveIdentity(serverIdentity(cfg, '', 'Finance', false));
    expect(loadIdentity()).toMatchObject({ provider: 'server', name: 'alex', role: 'Finance', accountId: alex.id });
    localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'server', name: 'Alex' }));
    expect(loadIdentity()).toBeNull();
  });
});

describe('passcodes for typed names', () => {
  it('a workspace that’s put away still shows it has one', async () => {
    ws.addOwner({ provider: 'local', label: 'Ann' });
    localStorage.setItem('biscuit_app_lock', JSON.stringify({ idleMinutes: 0, action: 'lock', ...(await hashPin('4821')) }));
    expect(loadLock(ws.workspaceSettings()).pinHash).toBeTruthy();
    ws.startSeparateWorkspace({ provider: 'local', label: 'Bob' });
    expect(loadLock(ws.workspaceSettings()).pinHash).toBeUndefined();
    expect(loadLock(ws.workspaceSettings('main')).pinHash).toBeTruthy();
  });
  it('five wrong ones means a wait that switching workspace doesn’t clear; a right one resets the count', () => {
    const t = 1_000_000;
    for (let i = 1; i < MAX_ATTEMPTS; i++) expect(notePasscode(false, t)).toBe(MAX_ATTEMPTS - i);
    notePasscode(true, t);
    for (let i = 0; i < MAX_ATTEMPTS; i++) notePasscode(false, t);
    ws.startSeparateWorkspace({ provider: 'local', label: 'Bob' });
    expect(passcodeWait(t + 1000)).toBe(299_000);
    expect(passcodeWait(t + 300_000)).toBe(0);
  });
});
