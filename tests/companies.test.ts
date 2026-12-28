// Two companies, one person, one browser. Everything here tries to get something
// of one company's into the other.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPin } from '../lib/appLock';

class Storage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const original = { getItem: Storage.prototype.getItem, setItem: Storage.prototype.setItem, removeItem: Storage.prototype.removeItem };
const ann = { provider: 'google' as const, id: 'g-ann', label: 'ann@one.co.uk' };
const bob = { provider: 'microsoft' as const, id: 'm-bob', label: 'bob@two.co.uk' };
const NAME = 'biscuit_crm_company_name';

let ws: typeof import('../packages/storage/src/workspace');
/** Reloading the page: every module starts again and reads storage afresh. */
const reload = async () => {
  Object.assign(Storage.prototype, original);
  delete (globalThis as any).__biscuitStorage;
  vi.resetModules();
  ws = await import('../packages/storage/src/workspace');
};
const get = (k: string) => localStorage.getItem(k);

beforeEach(async () => {
  vi.stubGlobal('Storage', Storage);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('sessionStorage', new Storage());
  await reload();
  ws.addOwner(ann);
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: ann.label, accountId: ann.id, name: 'Ann', role: 'MD', personal: false }));
  localStorage.setItem(NAME, 'Alpha Ltd');
});
const second = async (name = 'Beta & Sons') => { const id = ws.addCompany(ann, name); ws.openCompany(ann, id); await reload(); return id; };

describe('adding and switching', () => {
  it('starts empty, with its own database and none of the first one’s settings', async () => {
    for (const k of ['biscuit_relay_settings', 'biscuit_portal_settings', 'biscuit_team_sync', 'biscuit_invoice_series', 'biscuit_crm_drive_folder_id']) localStorage.setItem(k, 'alpha');
    const id = await second();
    expect(ws.loadedDatabaseName()).toBe(`biscuit_crm_db_${id}`);
    expect(get(NAME)).toBe('Beta & Sons');
    for (const k of ['biscuit_relay_settings', 'biscuit_portal_settings', 'biscuit_team_sync', 'biscuit_invoice_series', 'biscuit_crm_drive_folder_id']) expect(get(k)).toBeNull();
    expect(ws.companiesOf(ann)).toEqual([{ id: 'main', name: 'Alpha Ltd', current: false, currency: 'GBP', country: 'GB' }, { id, name: 'Beta & Sons', current: true, currency: 'GBP', country: 'GB', company: id }]);
    ws.openCompany(ann, 'main'); await reload();
    expect([get(NAME), get('biscuit_team_sync'), ws.loadedDatabaseName()]).toEqual(['Alpha Ltd', 'alpha', 'biscuit_crm_db']);
  });

  it('signing in again opens the one that was open last, never asks, and never opens someone else’s', async () => {
    const id = await second();
    expect(ws.accessFor(ann, 5)).toEqual({ kind: 'open' });
    expect(ws.accessFor(bob, 5).kind).toBe('other');
    expect(ws.companiesOf(bob)).toEqual([]);
    expect(() => ws.openCompany(bob, 'main')).toThrow(/isn’t yours/);
    expect(() => ws.openCompany(ann, 'nope')).toThrow(/isn’t yours/);
    expect(ws.currentWorkspace().id).toBe(id);
  });

  it('refuses names that couldn’t be told apart', () => {
    expect(() => ws.addCompany(ann, '  ')).toThrow(/name/);
    expect(() => ws.addCompany(ann, 'alpha ltd ')).toThrow(/already|here/);
    localStorage.removeItem(NAME);
    expect(() => ws.addCompany(ann, 'Gamma')).toThrow(/Name the company you have open/);
    expect(ws.companiesOf(ann)).toHaveLength(1);
  });

  it('the new one has the same passcode, and a different one has to be typed', async () => {
    const lock = async (pin: string) => JSON.stringify({ idleMinutes: 5, action: 'lock', ...(await hashPin(pin)) });
    localStorage.setItem('biscuit_app_lock', await lock('4821'));
    const same = get('biscuit_app_lock');
    const id = await second();
    expect(get('biscuit_app_lock')).toBe(same);
    expect(get('biscuit_app_locked')).toBeNull(); // they typed it to get this far
    ws.openCompany(ann, 'main'); await reload();
    localStorage.setItem('biscuit_app_lock', await lock('9035'));
    ws.openCompany(ann, id); await reload();
    expect(get('biscuit_app_locked')).toBe('1');
  });

  it('removing one leaves the other, whichever goes first', async () => {
    const id = await second();
    ws.forgetWorkspace(); await reload();
    expect(ws.companiesOf(ann).map((c) => c.name)).toEqual(['Alpha Ltd']);
    const again = await second();
    expect(again).not.toBe(id);
    ws.openCompany(ann, 'main'); await reload();
    ws.forgetWorkspace(); await reload();
    expect(ws.accessFor(ann, 0)).toEqual({ kind: 'switch', to: again }); // what the sign-in page does next
  });
});

describe('a page left behind by a switch', () => {
  it('still sees its own settings, and can’t write over the next company’s', async () => {
    localStorage.setItem('biscuit_invoice_last', '{"INV":41}');
    const id = ws.addCompany(ann, 'Beta');
    ws.openCompany(ann, id);
    // Not reloaded yet: something Alpha was doing finishes now.
    expect(get('biscuit_invoice_last')).toBe('{"INV":41}');
    localStorage.setItem('biscuit_invoice_last', '{"INV":42}');
    localStorage.setItem('biscuit_last_verified_backup', 'alpha');
    localStorage.removeItem(NAME);
    await reload();
    expect([get('biscuit_invoice_last'), get('biscuit_last_verified_backup'), get(NAME)]).toEqual([null, null, 'Beta']);
    ws.openCompany(ann, 'main'); await reload();
    expect([get('biscuit_invoice_last'), get(NAME)]).toEqual(['{"INV":41}', 'Alpha Ltd']);
  });

  it('a second tab is stopped too, and who’s signed in is still shared', async () => {
    const id = ws.addCompany(ann, 'Beta');
    ws.openCompany(ann, id);
    localStorage.setItem('biscuit_google_connected', '1'); // the browser's, not a company's
    expect(get('biscuit_google_connected')).toBe('1');
    await reload();
    expect(get('biscuit_google_connected')).toBe('1');
  });
});

describe('connections that belong to the browser', () => {
  const sw = () => import('../packages/storage/src/companySwitch');
  const server = (fail?: string) => { const asked: string[] = []; return { asked, f: vi.fn(async (u: string) => { const p = new URL(u, 'https://x').searchParams.get('provider')!; asked.push(p); return { ok: p !== fail } as Response; }) as unknown as typeof fetch }; };

  it('HMRC and Stripe are dropped before another company opens, and if they can’t be, it doesn’t', async () => {
    const id = ws.addCompany(ann, 'Beta');
    const down = server('company');
    await expect((await sw()).goToCompany(id, down.f)).rejects.toThrow(/HMRC and card payments/);
    expect(ws.currentWorkspace().id).toBe('main');
    const up = server();
    await (await sw()).goToCompany(id, up.f);
    expect(up.asked).toEqual(['company', 'microsoft']); // Microsoft isn't who Ann signed in with, and Beta doesn't know it
    expect(ws.currentWorkspace().id).toBe(id);
  });

  it('a second cloud account stays only if both companies know that same one', async () => {
    const id = ws.addCompany(ann, 'Beta');
    ws.addOwner(bob, 'main');
    expect(ws.cloudStays('microsoft', id)).toBe(false);
    ws.addOwner({ ...bob, id: 'm-other' }, id);
    expect(ws.cloudStays('microsoft', id)).toBe(false);
    localStorage.setItem('biscuit_ms_connected', '1');
    await (await sw()).goToCompany(id, server().f);
    expect(get('biscuit_ms_connected')).toBeNull();
    await reload();
    ws.addOwner(bob, id);
    expect(ws.cloudStays('microsoft', 'main')).toBe(false); // Beta knows two, so which one is connected isn't certain
  });
  it('not even when the first of two matches', () => {
    const id = ws.addCompany(ann, 'Beta');
    ws.addOwner(bob, 'main'); ws.addOwner(bob, id); ws.addOwner({ ...bob, id: 'm-other' }, id);
    expect(ws.cloudStays('microsoft', id)).toBe(false);
  });
  it('and stays if they do', async () => {
    const id = ws.addCompany(ann, 'Beta');
    ws.addOwner(bob, 'main'); ws.addOwner(bob, id);
    localStorage.setItem('biscuit_ms_connected', '1');
    const s = server();
    await (await sw()).goToCompany(id, s.f);
    expect(s.asked).toEqual(['company']);
    expect(get('biscuit_ms_connected')).toBe('1');
  });

  it('the server clears HMRC, its application and Stripe together, and leaves the sign-ins', async () => {
    const { POST } = await import('../app/api/auth/logout/route');
    const cleared = async (q: string) => (await POST(new Request(`https://biscuit.test/api/auth/logout${q}`, { method: 'POST' }))).headers.getSetCookie().map((c) => c.split('=')[0]);
    const { HMRC_APP_COOKIE } = await import('../lib/hmrcApp');
    const c = await cleared('?provider=company');
    expect(c).toEqual(expect.arrayContaining(['biscuit_rt_hmrc', 'biscuit_at_hmrc', 'biscuit_stripe', HMRC_APP_COOKIE]));
    expect(c.some((n) => /google|_ms|microsoft/.test(n))).toBe(false);
  });
});

describe('two companies can’t share what would mix them', () => {
  it('a team space, a relay or a portal', async () => {
    localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'microsoft', spaceId: 'S1', spaceName: 'Team' }));
    localStorage.setItem('biscuit_relay_settings', JSON.stringify({ url: 'https://r.example/', pullToken: 'a', storageKey: 'b' }));
    localStorage.setItem('biscuit_portal_settings', JSON.stringify({ url: 'https://p.example', token: 't' }));
    await second('Beta');
    const { saveTeamSyncSettings, loadTeamSyncSettings } = await import('../packages/storage/src/sync/teamSync');
    const { saveRelaySettings, loadRelaySettings } = await import('../packages/storage/src/relayClient');
    const { connectPortal, loadPortal } = await import('../packages/storage/src/portalClient');
    const s = (spaceId: string) => ({ enabled: false, provider: 'microsoft' as const, spaceId, spaceName: 'Team' });
    expect(() => saveTeamSyncSettings(s('S1'))).toThrow(/Alpha Ltd already uses/);
    expect(loadTeamSyncSettings()).toBeNull();
    saveTeamSyncSettings(s('S2'));
    expect(loadTeamSyncSettings()?.spaceId).toBe('S2');
    expect(() => saveRelaySettings({ url: 'https://r.example', pullToken: 'z', storageKey: 'z' })).toThrow(/Alpha Ltd already uses that relay/);
    expect(loadRelaySettings()).toBeNull();
    saveRelaySettings({ url: 'https://r2.example', pullToken: 'z', storageKey: 'z' });
    await expect(connectPortal('https://p.example/', 't', vi.fn() as any)).rejects.toThrow(/Alpha Ltd already uses that portal/);
    expect(loadPortal()).toBeNull();
    saveTeamSyncSettings(null);
  });

  it('but a colleague on the same computer may use the same team space', async () => {
    localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'microsoft', spaceId: 'S1', spaceName: 'Team' }));
    ws.startSeparateWorkspace(bob); await reload();
    const { saveTeamSyncSettings, loadTeamSyncSettings } = await import('../packages/storage/src/sync/teamSync');
    saveTeamSyncSettings({ enabled: false, provider: 'microsoft', spaceId: 'S1', spaceName: 'Team' });
    expect(loadTeamSyncSettings()?.spaceId).toBe('S1');
    saveTeamSyncSettings(null);
  });
});

// ---- backups ----

interface F { id: string; name: string; body: string; at: string; props: Record<string, string>; gone: boolean }
/** One Google Drive folder that answers the questions Biscuit asks, including the one old versions ask. */
function drive() {
  const files: F[] = [];
  const list = (q: string) => files.filter((f) => !f.gone && [...q.matchAll(/key='(\w+)' and value='([^']*)'/g)].every(([, k, v]) => f.props[k] === v) && (!/name contains '([^']+)'/.test(q) || f.name.includes(/name contains '([^']+)'/.exec(q)![1])));
  const f = vi.fn(async (url: string, init: any = {}) => {
    const u = new URL(url), json = (b: unknown) => new Response(JSON.stringify(b));
    if (u.pathname.startsWith('/upload/')) {
      const [meta, body] = init.body.split(/--biscuit-[0-9a-f]+(?:--)?/).filter((x: string) => x.trim()).map((p: string) => p.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, ''));
      const m = JSON.parse(meta); files.push({ id: `f${files.length}`, name: m.name, body, at: new Date(Date.UTC(2026, 0, 1, 0, files.length)).toISOString(), props: m.appProperties, gone: false });
      return json({ id: `f${files.length - 1}` });
    }
    const id = /files\/(f\d+)/.exec(u.pathname)?.[1];
    if (id && u.searchParams.get('alt')) return new Response(files.find((x) => x.id === id)!.body);
    if (id && init.method === 'PATCH') { files.find((x) => x.id === id)!.gone = true; return json({}); }
    return json({ files: list(u.searchParams.get('q')!).sort((a, b) => b.at.localeCompare(a.at)).map((x) => ({ id: x.id, name: x.name, createdTime: x.at, appProperties: x.props })) });
  });
  return { files, list, f: f as unknown as typeof fetch };
}
function oneDrive() {
  const files: F[] = [];
  const f = vi.fn(async (url: string, init: any = {}) => {
    const json = (b: unknown) => new Response(JSON.stringify(b));
    const put = /approot:\/(.+):\/content/.exec(url);
    if (put) { files.push({ id: `o${files.length}`, name: decodeURIComponent(put[1]), body: init.body, at: new Date(Date.UTC(2026, 0, 1, 0, files.length)).toISOString(), props: {}, gone: false }); return json({ id: `o${files.length - 1}` }); }
    const id = /items\/(o\d+)/.exec(url)?.[1];
    if (id && init.method === 'DELETE') { files.find((x) => x.id === id)!.gone = true; return new Response(null, { status: 204 }); }
    if (id) return new Response(files.find((x) => x.id === id)!.body);
    return json({ value: files.filter((x) => !x.gone).map((x) => ({ id: x.id, name: x.name, createdDateTime: x.at, file: {} })) });
  });
  return { files, f: f as unknown as typeof fetch };
}
/** A folder on disk, as the File System Access API shows it. */
function folder(name = 'Backups') {
  const make = (n: string): any => {
    const kids = new Map<string, any>();
    const missing = () => Object.assign(new Error('missing'), { name: 'NotFoundError' });
    return { kind: 'directory', name: n, kids,
      async getDirectoryHandle(k: string, o: any = {}) { if (!kids.has(k)) { if (!o.create) throw missing(); kids.set(k, make(k)); } return kids.get(k); },
      async getFileHandle(k: string, o: any = {}) { if (!kids.has(k)) { if (!o.create) throw missing(); let text = ''; kids.set(k, { kind: 'file', name: k, async getFile() { return { text: async () => text, size: text.length }; }, async createWritable() { let b = ''; return { write: async (x: any) => { b += typeof x === 'string' ? x : new TextDecoder().decode(x); }, close: async () => { text = b; }, abort: async () => {} }; } }); } return kids.get(k); },
      async removeEntry(k: string) { if (!kids.delete(k)) throw missing(); },
      async *values() { yield* [...kids.values()]; } };
  };
  const root = make(name);
  return { root, names: () => [...(root.kids.get('Biscuit')?.kids.get('Backups')?.kids.keys() ?? [])].filter((n: string) => n.endsWith('.json')) as string[] };
}

/** A business's own server, as far as backups use it. */
function server() {
  const files = new Map<string, string>();
  const f = vi.fn(async (url: string, init: any) => {
    const path = decodeURIComponent(new URL(url).pathname);
    if (init.method === 'PUT') { files.set(path, init.body); return new Response('', { status: 201 }); }
    if (init.method === 'GET') return files.has(path) ? new Response(files.get(path)!) : new Response('', { status: 404 });
    if (init.method === 'MOVE') { files.set(decodeURIComponent(new URL(init.headers.Destination).pathname), files.get(path)!); files.delete(path); return new Response('', { status: 201 }); }
    if (init.method === 'PROPFIND') return new Response(`<d:multistatus xmlns:d="DAV:">${[...files.keys()].filter((k) => k.startsWith(path) && !k.slice(path.length).includes('/')).map((k) => `<d:response><d:href>${k}</d:href><d:propstat><d:prop><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('')}</d:multistatus>`, { status: 207 });
    return new Response('', { status: 201 });
  });
  return { f: f as unknown as typeof fetch, names: () => [...files.keys()].filter((k) => !k.includes('/Bin/') && k.endsWith('.json')).map((k) => k.split('/').pop()!) };
}

describe('backups in the same place', () => {
  const places = {
    'your own server': () => { const d = server(); return { target: async () => (await import('../packages/storage/src/sync/webdavStore')).webDavBackupTarget({ url: 'https://cloud.example/dav/', username: 'ann', password: 'x' }, d.f), names: d.names, old: () => d.names().filter((n) => n.startsWith('biscuit_backup_')) }; },
    'Google Drive': () => { const d = drive(); return { target: (b: any) => b.googleDriveTarget('t', 'folder', d.f), names: () => d.files.filter((x) => !x.gone).map((x) => x.name), old: () => d.list("appProperties has { key='biscuitBackup' and value='1' }").map((x) => x.name) }; },
    OneDrive: () => { const d = oneDrive(); const names = () => d.files.filter((x) => !x.gone).map((x) => x.name); return { target: (b: any) => b.oneDriveTarget('t', d.f), names, old: () => names().filter((n) => /^biscuit_backup_.+_([0-9a-f]{64})\.json$/.test(n)) }; },
    'a folder': () => { const d = folder(); return { target: async () => (await import('../packages/storage/src/sync/folderStore')).folderBackupTarget(d.root), names: d.names, old: () => d.names().filter((n) => /^biscuit_backup_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-encrypted)?\.json$/.test(n)) }; },
  };
  it.each(Object.entries(places))('%s: neither is offered, counted or cleared away by the other', async (_n, make) => {
    const p = make();
    const wait = () => new Promise((r) => setTimeout(r, 3));
    const work = async (who: string, times: number) => {
      const { db } = await import('../packages/storage/src/db');
      const b = await import('../packages/storage/src/driveBackup');
      if (!(await db.contacts.count())) await db.contacts.add({ name: who, email: `${who}@example.com`, stage: 'Lead', synced: false, updatedAt: 'x' } as any);
      const t = await p.target(b);
      for (let i = 0; i < times; i++) { await b.backupTo(t, { keep: 1 }); await wait(); }
      return { b, t, db };
    };
    await work('alpha', 2);
    const alphas = p.names();
    const id = await second('Béta & Sons');
    { // A new company is not offered the first one's data, which would fill it with their customers.
      const b = await import('../packages/storage/src/driveBackup');
      const t = await p.target(b);
      expect(await t.list()).toEqual([]);
      expect(await b.findCloudBackup(t)).toBeNull();
      await expect(b.fetchLatestFrom(t)).rejects.toMatchObject({ kind: 'not_found' });
    }
    const beta = await work('beta', 5);
    expect(p.names()).toEqual(expect.arrayContaining(alphas)); // five of Beta's, tidied down to two, and Alpha's untouched
    const betas = p.names().filter((n) => !alphas.includes(n));
    expect(betas).toHaveLength(2);
    expect(betas[0]).toContain(`biscuit_company_${id}_beta-and-sons_backup_`);
    expect(JSON.stringify((await beta.b.fetchLatestFrom(beta.t)).snapshot)).not.toContain('alpha');
    expect(p.old().sort()).toEqual([...alphas].sort()); // a copy of Biscuit from before this sees only the first company's
    ws.openCompany(ann, 'main'); await reload();
    const alpha = await work('alpha', 1);
    expect(p.names()).toEqual(expect.arrayContaining(betas));
    expect(JSON.stringify((await alpha.b.fetchLatestFrom(alpha.t)).snapshot)).not.toContain('beta');
    await alpha.db.delete();
    // A new computer: the first is offered as always, and Beta can be found, added, and is then the one offered.
    vi.stubGlobal('localStorage', new Storage()); vi.stubGlobal('indexedDB', new (await import('fake-indexeddb')).IDBFactory());
    await reload(); ws.addOwner(ann);
    localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: ann.label, accountId: ann.id, name: 'Ann', role: 'MD' }));
    localStorage.setItem(NAME, 'Alpha Ltd');
    const { findBackedUpCompanies } = await import('../packages/storage/src/companySwitch');
    const at = await p.target(await import('../packages/storage/src/driveBackup'));
    const { found } = await findBackedUpCompanies([at]);
    expect(found).toMatchObject([{ company: id, name: 'Beta and sons' }]);
    ws.openCompany(ann, ws.addCompany(ann, found[0].name, found[0].company)); await reload();
    expect(ws.loadedCompany()).toBe(id);
    const b = await import('../packages/storage/src/driveBackup');
    expect((await b.findCloudBackup(await p.target(b)))?.file.name).toBe([...betas].sort().at(-1));
    expect(() => ws.addCompany(ann, 'Beta again', id)).toThrow(/in this browser already/);
    expect((await (await import('../packages/storage/src/companySwitch')).findBackedUpCompanies([await p.target(b)])).found).toEqual([]);
  });

  it('refuses a backup folder another company’s staff can open, and the other way round', async () => {
    const real = structuredClone;
    // The browser can store a folder's handle; the pretend one can't be copied, so it's kept as it is.
    vi.stubGlobal('structuredClone', (v: any) => (v?.value?.isSameEntry ? { ...v } : v?.isSameEntry ? v : real(v)));
    const dir = (n: string): any => { const d: any = { kind: 'directory', name: n, isSameEntry: async (o: any) => o === d }; return d; };
    const team = dir('Team drive'), backups = dir('My backups'), spare = dir('Beta only');
    let picked: any;
    vi.stubGlobal('window', { showDirectoryPicker: async () => picked, addEventListener() {}, removeEventListener() {} });
    const pick = async (use: 'team' | 'backup', d: any) => { picked = d; return (await import('../packages/storage/src/ownStorage')).chooseFolder(use); };
    await pick('team', team); await pick('backup', backups);
    (await import('../packages/storage/src/db')).db.close();
    await second('Beta');
    await expect(pick('backup', team)).rejects.toThrow(/Alpha Ltd’s team sync folder/);
    await expect(pick('team', backups)).rejects.toThrow(/Alpha Ltd’s backups are kept/);
    expect((await pick('backup', backups)).name).toBe('My backups'); // the same place for both companies' backups is fine
    expect((await pick('team', spare)).name).toBe('Beta only');
    vi.stubGlobal('structuredClone', real);
    vi.unstubAllGlobals();
  });

  it('says where it couldn’t look, rather than that there’s nothing', async () => {
    const { findBackedUpCompanies } = await import('../packages/storage/src/companySwitch');
    const r = await findBackedUpCompanies([{ label: 'OneDrive', companyFiles: async () => { throw new Error('offline'); } } as any]);
    expect(r).toEqual({ found: [], looked: [], missed: ['OneDrive'] });
  });
});

describe('what a backup’s name says', () => {
  it('only Biscuit’s own names count, whatever the company’s called', async () => {
    const { readBackupName, backupPrefix, companiesIn } = await import('../packages/storage/src/backupNames');
    const T = '2026-12-28T09-00-00-000Z';
    for (const n of ['', '株式会社', '../../x', '_backup_', 'A'.repeat(200), 'O’Neill & Söhne_backup_']) {
      localStorage.setItem(NAME, n);
      expect(readBackupName(`${backupPrefix('0a1b2c3d4e5f')}${T}.json`)?.company).toBe('0a1b2c3d4e5f');
    }
    for (const bad of ['biscuit_company_zz_x_backup_', 'biscuit_company_0a1b2c3d4e5f_X/../_backup_', 'x_biscuit_backup_']) expect(readBackupName(`${bad}${T}.json`)).toBeNull();
    const at = (c: string, t: string) => `biscuit_company_${c}_two-words_backup_${t}.json`;
    expect(companiesIn([at('0a1b2c3d4e5f', '2026-12-27T09-00-00-000Z'), at('0a1b2c3d4e5f', T), `biscuit_backup_${T}.json`])).toEqual([{ company: '0a1b2c3d4e5f', name: 'Two words', createdAt: '2026-12-28T09:00:00.000Z' }]);
    expect(companiesIn([at('0a1b2c3d4e5f', T).replace('two-words', '')])[0].name).toBe('Unnamed company');
  });
});
