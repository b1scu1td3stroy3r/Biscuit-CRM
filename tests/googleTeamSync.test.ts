import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as start } from '../app/api/auth/google/start/route';
import { extraCookie, grantedExtras, wantedExtras } from '../lib/extraScopes';
import { GOOGLE_TEAM_SYNC_OFF } from '../packages/storage/src/googleTeamSync';
import { initialTeamSyncProvider, runTeamSyncNow, storeFor, teamSyncStatus } from '../packages/storage/src/sync/teamSync';

const DRIVE = 'https://www.googleapis.com/auth/drive';

describe('team sync through Google Drive, switched off (the default)', () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_TEAM_SYNC', '');
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('never asks Google for the whole Drive, even if the address or an old cookie does', async () => {
    const req = new NextRequest('https://b.example/api/auth/google/start?team=1&mail=1', { headers: { cookie: `${extraCookie('team', 'google')}=1` } });
    const scopes = new URL((await start(req)).headers.get('location')!).searchParams.get('scope')!.split(' ');
    expect(scopes).not.toContain(DRIVE);
    expect(scopes).toContain(`${DRIVE}.file`);
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.send');
  });
  it('does not ask Google to add back what was agreed to before', async () => {
    const res = await start(new NextRequest('https://b.example/api/auth/google/start'));
    expect(new URL(res.headers.get('location')!).searchParams.get('include_granted_scopes')).toBe('false');
  });
  it('still asks for email sending when somebody who allowed it signs in again', async () => {
    const res = await start(new NextRequest('https://b.example/api/auth/google/start', { headers: { cookie: `${extraCookie('mail', 'google')}=1` } }));
    expect(new URL(res.headers.get('location')!).searchParams.get('scope')).toContain('gmail.send');
  });
  it('ignores an earlier grant, and leaves Microsoft alone', () => {
    expect(grantedExtras('google', DRIVE).team).toBe(false);
    expect(grantedExtras('microsoft', 'Sites.Selected').team).toBe(true);
    expect(wantedExtras('microsoft', new URLSearchParams('team=1'), () => undefined)).toEqual(['team']);
  });
  it('stops a device that was syncing, says why, keeps its setting and calls nobody', async () => {
    const saved = JSON.stringify({ enabled: true, provider: 'google', spaceId: 's1', spaceName: 'Sales' });
    kept.set('biscuit_team_sync', saved);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await runTeamSyncNow()).toBeNull();
    expect(teamSyncStatus()).toMatchObject({ running: false, stopped: GOOGLE_TEAM_SYNC_OFF });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(kept.get('biscuit_team_sync')).toBe(saved);
    expect(() => storeFor({ provider: 'google' })).toThrow(GOOGLE_TEAM_SYNC_OFF);
  });
  it('opens on storage that works', () => {
    expect(initialTeamSyncProvider(null, {}, 'google')).toBe('folder');
    expect(initialTeamSyncProvider(null, { provider: 'google' }, 'microsoft')).toBe('microsoft');
  });
});
