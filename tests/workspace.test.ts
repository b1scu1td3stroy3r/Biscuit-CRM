import { beforeEach, describe, expect, it, vi } from 'vitest';

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const ann = { provider: 'google' as const, id: 'g-ann', label: 'ann@one.co.uk' };
const bob = { provider: 'microsoft' as const, id: 'm-bob', label: 'bob@two.co.uk' };
let ws: typeof import('../packages/storage/src/workspace');
/** What reloading the page does: the module reads storage afresh. */
const reload = async () => { vi.resetModules(); ws = await import('../packages/storage/src/workspace'); };

beforeEach(async () => {
  vi.stubGlobal('localStorage', new Store());
  vi.stubGlobal('sessionStorage', new Store());
  await reload();
});

describe('whose data is in this browser', () => {
  it('the first person claims an empty browser, and keeps the original database', () => {
    expect(ws.accessFor(ann, 0).kind).toBe('claim');
    ws.addOwner(ann);
    expect(ws.accessFor(ann, 9).kind).toBe('open');
    expect(ws.loadedDatabaseName()).toBe('biscuit_crm_db');
  });

  it('a second person is never let in, and gets their own database and settings', async () => {
    ws.addOwner(ann);
    localStorage.setItem('biscuit_webdav', 'ann-password');
    localStorage.setItem('biscuit_relay_settings', 'ann-relay');
    localStorage.setItem('biscuit_google_connected', '1');
    expect(ws.accessFor(bob, 5)).toEqual({ kind: 'other', owners: [ann], empty: false });
    ws.startSeparateWorkspace(bob);
    expect(ws.workspaceIsCurrent()).toBe(false); // this page still holds Ann's data, so nothing may leave it
    await reload();
    expect(ws.loadedDatabaseName()).toMatch(/^biscuit_crm_db_[0-9a-f]{12}$/);
    expect(localStorage.getItem('biscuit_webdav')).toBeNull();
    expect(localStorage.getItem('biscuit_relay_settings')).toBeNull();
    expect(ws.accessFor(bob, 0).kind).toBe('open');

    localStorage.setItem('biscuit_webdav', 'bob-password');
    const back = ws.accessFor(ann, 0);
    expect(back).toEqual({ kind: 'switch', to: 'main' });
    ws.switchWorkspace('main');
    await reload();
    expect(ws.loadedDatabaseName()).toBe('biscuit_crm_db');
    expect(localStorage.getItem('biscuit_webdav')).toBe('ann-password');
    expect(ws.accessFor(bob, 5).kind).toBe('switch');
  });

  it('matches the account ID, so a borrowed email address gets nowhere', () => {
    ws.addOwner({ provider: 'microsoft', id: 'real', label: 'boss@acme.co.uk' });
    expect(ws.accessFor({ provider: 'microsoft', id: 'fake', label: 'boss@acme.co.uk' }, 5).kind).toBe('other');
    expect(ws.accessFor({ provider: 'google', id: 'real', label: 'boss@acme.co.uk' }, 5).kind).toBe('other');
    expect(ws.accessFor({ provider: 'microsoft', id: 'real', label: 'new-name@acme.co.uk' }, 5).kind).toBe('open');
  });

  it('an owner known only by email gets their ID filled in, then only the ID counts', () => {
    ws.addOwner({ provider: 'google', label: 'Ann@one.co.uk' });
    ws.addOwner(ann);
    expect(ws.currentWorkspace().owners).toEqual([{ provider: 'google', label: 'Ann@one.co.uk', id: 'g-ann' }]);
    expect(ws.accessFor({ ...ann, id: 'other' }, 5).kind).toBe('other');
  });

  it('records from before owners were kept are asked about', () => {
    expect(ws.accessFor(ann, 5).kind).toBe('unknown');
  });

  it('closing the browser halfway through a switch never mixes settings', () => {
    ws.addOwner(ann);
    localStorage.setItem('biscuit_webdav', 'ann-password');
    // Settings saved and removed, but the browser closed before the workspace changed.
    localStorage.setItem('biscuit_ws_stash_main', JSON.stringify({ biscuit_webdav: 'ann-password' }));
    localStorage.removeItem('biscuit_webdav');
    ws.repairWorkspace();
    expect(localStorage.getItem('biscuit_webdav')).toBe('ann-password');
  });

  it('a damaged list of workspaces falls back without opening anything to anyone', () => {
    localStorage.setItem('biscuit_workspaces', '{"current":"x","list":[{"id":"y"}]}');
    expect(ws.accessFor(bob, 5).kind).toBe('unknown');
  });

  it('removing one person’s data leaves everyone else’s', async () => {
    ws.addOwner(ann);
    localStorage.setItem('biscuit_webdav', 'ann-password');
    ws.startSeparateWorkspace(bob);
    await reload();
    localStorage.setItem('biscuit_webdav', 'bob-password');
    ws.forgetWorkspace();
    await reload();
    expect(ws.accessFor(bob, 5).kind).toBe('other');
    expect(ws.accessFor(ann, 5).kind).toBe('open');
    expect(localStorage.getItem('biscuit_webdav')).toBe('ann-password');
    ws.forgetWorkspace();
    await reload();
    expect(ws.accessFor(bob, 0).kind).toBe('claim');
    expect(localStorage.getItem('biscuit_webdav')).toBeNull();
  });
});

describe('leaving the sample business with Biscuit open in two tabs', () => {
  it('leaves the real business alone, whichever tab clears up last', async () => {
    ws.addOwner(ann);
    localStorage.setItem('biscuit_relay_settings', 'ann-relay');
    ws.startSampleWorkspace({ provider: 'local', label: 'Sample' });
    await reload();
    const one = ws;
    await reload();
    const two = ws;
    expect([one.isSample(), two.isSample()]).toEqual([true, true]);
    for (const tab of [one, two]) {
      tab.forgetWorkspace();
      expect(JSON.parse(localStorage.getItem('biscuit_workspaces')!)).toMatchObject({ current: 'main', list: [{ id: 'main', owners: [ann] }] });
      expect(localStorage.getItem('biscuit_relay_settings')).toBe('ann-relay');
    }
    await reload();
    expect(ws.accessFor(ann, 5).kind).toBe('open');
  });

  it('forgets only its own when somebody else has signed in from another tab', async () => {
    ws.addOwner(ann);
    localStorage.setItem('biscuit_webdav', 'ann-password');
    const old = ws;
    ws.startSeparateWorkspace(bob);
    await reload();
    localStorage.setItem('biscuit_webdav', 'bob-password');
    old.forgetWorkspace(); // Ann's tab finishes removing her data
    await reload();
    expect(ws.accessFor(bob, 5).kind).toBe('open');
    expect(localStorage.getItem('biscuit_webdav')).toBe('bob-password');
    expect([...(localStorage as any).m.values()].join()).not.toContain('ann');
  });
});

describe('one person, two accounts', () => {
  it('a request works once, for this workspace, for ten minutes', () => {
    ws.addOwner(ann);
    ws.requestLink(bob);
    expect(ws.takeLinkRequest()).toEqual(bob);
    expect(ws.takeLinkRequest()).toBeNull();
    ws.requestLink(bob);
    expect(ws.takeLinkRequest(Date.now() + 11 * 60_000)).toBeNull();
    ws.requestLink(bob);
    ws.startSeparateWorkspace(bob);
    expect(ws.takeLinkRequest()).toBeNull();
  });
  it('shows enough of an address to recognise your own, no more', () => {
    expect(ws.maskLabel(ann)).toBe('a…@one.co.uk');
    expect(ws.maskLabel({ provider: 'local', label: 'Ann Smith' })).toBe('A…');
  });
});

describe('another tab', () => {
  it('reloads when a different person signs in, but not when the same one is saved again', () => {
    let on: (e: any) => void = () => {};
    vi.stubGlobal('window', { addEventListener: (_: string, f: any) => { on = f; }, removeEventListener: () => {} });
    const go = vi.fn();
    ws.reloadOnAccountChange(go);
    const id = (email: string, role = 'MD') => JSON.stringify({ provider: 'google', email, role });
    on({ key: 'biscuit_identity', oldValue: id('a@x.uk'), newValue: id('a@x.uk', 'Sales') });
    expect(go).not.toHaveBeenCalled();
    on({ key: 'biscuit_identity', oldValue: id('a@x.uk'), newValue: null });
    expect(go).toHaveBeenCalledTimes(1);
  });
});

describe('signing out of one thing', () => {
  const cleared = async (q: string) => {
    const { POST } = await import('../app/api/auth/logout/route');
    const res = await POST(new Request(`https://biscuit.test/api/auth/logout${q}`, { method: 'POST' }));
    return res.headers.getSetCookie().map((c) => c.split('=')[0]);
  };
  it('disconnecting HMRC keeps the Google and Microsoft sign-ins', async () => {
    const c = await cleared('?provider=hmrc');
    expect(c).toContain('biscuit_rt_hmrc');
    expect(c).not.toContain('biscuit_rt_google');
    expect(c).not.toContain('biscuit_rt_ms');
  });
  it('a full sign-out clears everything', async () => {
    expect(await cleared('')).toEqual(expect.arrayContaining(['biscuit_rt_google', 'biscuit_rt_ms', 'biscuit_rt_hmrc', 'biscuit_stripe']));
  });
});
