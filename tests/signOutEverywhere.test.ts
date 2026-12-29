import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openSession, sealSession } from '../lib/signedOut';
import { openToken, sealToken } from '../lib/tokenSeal';

const APP = 'https://biscuit.test', MS = 'biscuit_rt_ms', GO = 'biscuit_rt_google';
type Jar = Map<string, string>;
let clock = Date.UTC(2026, 11, 28, 12), using: Jar;
/** Pretend Google and Microsoft, with one person's account on each. */
let cloud: { google: Set<string>; notes: Map<string, string>; drive: 'ok' | 'none' | 'down'; google_up: boolean; n: number; calls: string[] };

beforeEach(() => {
  cloud = { google: new Set(), notes: new Map(), drive: 'ok', google_up: true, n: 0, calls: [] };
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const p of ['GOOGLE', 'MICROSOFT']) { vi.stubEnv(`NEXT_PUBLIC_${p}_CLIENT_ID`, 'client'); vi.stubEnv(`${p}_CLIENT_SECRET`, 'secret'); }
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP);
  vi.doMock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (using.has(n) ? { value: using.get(n) } : undefined) }) }));
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(async (to: string | URL, init: RequestInit = {}) => {
    const url = String(to), body = new URLSearchParams(typeof init.body === 'string' ? init.body : ''), say = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status });
    cloud.calls.push(`${init.method || 'GET'} ${url}`);
    if (url === 'https://oauth2.googleapis.com/revoke') { if (!cloud.google_up) return say({}, 503); if (!cloud.google.has(body.get('token')!)) return say({ error: 'invalid_token' }, 400); cloud.google.clear(); return say({}); }
    if (url === 'https://oauth2.googleapis.com/token') {
      if (body.get('code')) { const t = `g${++cloud.n}`; cloud.google.add(t); return say({ access_token: 'at', refresh_token: t, scope: '' }); }
      return cloud.google.has(body.get('refresh_token')!) ? say({ access_token: 'at', expires_in: 3600, scope: '' }) : say({ error: 'invalid_grant' }, 400);
    }
    if (new URL(url).hostname === 'login.microsoftonline.com') {
      const who = body.get('code') || body.get('refresh_token')!.split('-')[0];
      return say({ access_token: `at-${who}`, expires_in: 3600, refresh_token: `${who}-${++cloud.n}`, scope: '' });
    }
    if (url.includes('/special/approot:/signed-out.json:/content')) {
      const who = String((init.headers as any).Authorization).replace('Bearer at-', '');
      if (cloud.drive === 'down') return say({}, 503); if (cloud.drive === 'none') return say({ error: { code: 'resourceNotFound' } }, 404);
      if (init.method === 'PUT') { cloud.notes.set(who, String(init.body)); return say({}, 201); }
      return cloud.notes.has(who) ? new Response(cloud.notes.get(who)) : say({}, 404);
    }
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.doUnmock('next/headers'); vi.restoreAllMocks(); });

const keep = (jar: Jar, res: any) => { for (const c of res.cookies.getAll()) if (c.maxAge === 0 || !c.value) jar.delete(c.name); else jar.set(c.name, c.value); return res; };
const later = (min: number) => { clock += min * 60_000; };
const signIn = async (p: 'google' | 'microsoft', jar: Jar = new Map(), who = 'ann') => {
  const { GET } = await import(`../app/api/auth/${p}/callback/route.ts`), req = new NextRequest(`${APP}/api/auth/${p}/callback?code=${who}&state=s`);
  req.cookies.set(p === 'google' ? 'biscuit_google_oauth' : 'biscuit_ms_oauth', JSON.stringify({ state: 's', verifier: 'v' }));
  keep(jar, await GET(req)); return jar;
};
const refresh = async (p: 'google' | 'microsoft', jar: Jar) => { using = jar; return keep(jar, await (await import(`../app/api/auth/${p}/refresh/route.ts`)).POST()); };
const everywhere = async (jar: Jar) => { const req = new NextRequest(`${APP}/api/auth/everywhere`, { method: 'POST' }); for (const [k, v] of jar) req.cookies.set(k, v); const res = keep(jar, await (await import('../app/api/auth/everywhere/route')).POST(req)); return { status: res.status, body: await res.json() }; };

describe('signing out everywhere with Microsoft', () => {
  it('ends every computer’s sign-in, and signing in again works', async () => {
    const lost = await signIn('microsoft'), here = await signIn('microsoft'); later(30);
    expect((await refresh('microsoft', lost)).status).toBe(200); later(5);
    expect(await everywhere(here)).toEqual({ status: 200, body: { microsoft: 'done' } }); expect(here.size).toBe(0);
    later(1);
    const res = await refresh('microsoft', lost), said = await res.json();
    expect([res.status, said.everywhere, said.access_token]).toEqual([401, true, undefined]); expect(lost.size).toBe(0);
    later(1); await signIn('microsoft', here); later(500);
    expect((await refresh('microsoft', here)).status).toBe(200); expect((await refresh('microsoft', here)).status).toBe(200);
  });
  it('keeps the time of the sign-in when Microsoft changes the token, so using it doesn’t make it newer', async () => {
    const lost = await signIn('microsoft'), since = openSession('microsoft', lost.get(MS))!.since; const copied = new Map(lost);
    later(600); await refresh('microsoft', lost); expect(openSession('microsoft', lost.get(MS))!).toMatchObject({ since, token: expect.not.stringMatching(/^ann-1$/) });
    await everywhere(await signIn('microsoft')); later(1);
    for (const jar of [lost, copied]) expect((await refresh('microsoft', jar)).status).toBe(401);
  });
  it('ends sign-ins from before Biscuit kept the time', async () => {
    const old: Jar = new Map([[MS, sealToken('microsoft', 'ann-0')]]);
    expect((await refresh('microsoft', old)).status).toBe(200); expect(openSession('microsoft', old.get(MS))!.since).toBe(0);
    await everywhere(await signIn('microsoft')); expect((await refresh('microsoft', old)).status).toBe(401);
  });
  it('a stolen token can’t borrow the time from somebody else’s newer sign-in', async () => {
    const lost = await signIn('microsoft'); await everywhere(await signIn('microsoft')); later(1);
    const thief = await signIn('microsoft', new Map(), 'mallory'); expect((await refresh('microsoft', thief)).status).toBe(200);
    // Everything of the thief's own, with the stolen cookie swapped in; then the two sealed halves spliced together.
    expect((await refresh('microsoft', new Map([...thief, [MS, lost.get(MS)!]]))).status).toBe(401);
    const [a, b] = [lost.get(MS)!.split('.'), thief.get(MS)!.split('.')];
    for (const forged of [[a[0], a[1], b[2]], [a[0], b[1], a[2]]]) expect((await refresh('microsoft', new Map([[MS, forged.join('.')]]))).status).toBe(401);
    expect(cloud.notes.has('mallory')).toBe(false);
  });
  it('one person’s doesn’t touch anyone else’s', async () => {
    const ben = await signIn('microsoft', new Map(), 'ben'); later(1); await everywhere(await signIn('microsoft')); later(1);
    expect((await refresh('microsoft', ben)).status).toBe(200);
  });
  it('if OneDrive can’t say, carries on but asks again within five minutes', async () => {
    const lost = await signIn('microsoft'); await everywhere(await signIn('microsoft')); later(1); cloud.drive = 'down';
    const res = await refresh('microsoft', lost); expect([res.status, (await res.json()).expires_in]).toEqual([200, 300]);
    cloud.drive = 'ok'; expect((await refresh('microsoft', lost)).status).toBe(401);
  });
  it('a note that makes no sense, or is from the future, shuts nobody out', async () => {
    const here = await signIn('microsoft');
    for (const n of ['', 'x', '{}', '{"before":"soon"}', '{"before":-5}', JSON.stringify({ before: clock + 86_400_000 }), '[]', 'null']) { cloud.notes.set('ann', n); expect((await refresh('microsoft', here)).status, n).toBe(200); }
  });
  it('says when it couldn’t, and keeps the sign-in to try again with', async () => {
    const here = await signIn('microsoft');
    cloud.drive = 'none'; expect((await everywhere(here)).body).toEqual({ microsoft: 'no_drive' });
    expect((await refresh('microsoft', here)).status).toBe(200); // no OneDrive doesn't stop anyone signing in
    cloud.drive = 'down'; expect((await everywhere(here)).body).toEqual({ microsoft: 'failed' });
    cloud.drive = 'ok'; expect((await everywhere(here)).body).toEqual({ microsoft: 'done' });
  });
});

describe('signing out everywhere with Google', () => {
  it('ends every computer’s, with one request, and never puts the token in an address', async () => {
    const lost = await signIn('google'), here = await signIn('google');
    expect(await everywhere(here)).toEqual({ status: 200, body: { google: 'done' } }); expect(here.size).toBe(0);
    expect((await refresh('google', lost)).status).toBe(401); expect(lost.size).toBe(0);
    expect(cloud.calls.filter((c) => /revoke/.test(c))).toEqual(['POST https://oauth2.googleapis.com/revoke']);
    expect((await refresh('google', await signIn('google'))).status).toBe(200);
  });
  it('counts one that has ended already as done', async () => { const here = await signIn('google'); cloud.google.clear(); expect((await everywhere(here)).body).toEqual({ google: 'done' }); });
  it('ends both if both are connected, and keeps whichever it couldn’t', async () => {
    const both = await signIn('microsoft', await signIn('google')); cloud.google_up = false;
    expect((await everywhere(both)).body).toEqual({ google: 'failed', microsoft: 'done' }); expect([...both.keys()]).toEqual([GO]);
    cloud.google_up = true; expect((await everywhere(both)).body).toEqual({ google: 'done' });
  });
});

it('nothing connected is refused, and the answer never holds a token', async () => {
  expect((await everywhere(new Map())).status).toBe(401);
  expect(JSON.stringify(await everywhere(await signIn('microsoft')))).not.toMatch(/ann|at-/);
});
it('reads back what it seals', () => {
  expect(openSession('google', sealSession('google', 'rt', 5))).toEqual({ token: 'rt', since: 5, legacy: false });
  expect(openSession('google', 'plain')).toEqual({ token: 'plain', since: 0, legacy: true });
  expect(openToken('microsoft', sealSession('google', 'rt', 5))).toBeNull(); expect(openSession('google', undefined)).toBeNull();
});
