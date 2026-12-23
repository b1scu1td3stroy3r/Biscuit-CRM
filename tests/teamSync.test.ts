import { describe, expect, it, vi } from 'vitest';
import { GoogleDriveStore } from '../packages/storage/src/sync/googleDriveStore';
import { SharePointStore } from '../packages/storage/src/sync/sharePointStore';
import { resolveSharePointSite, syncErrorText } from '../packages/storage/src/sync/teamSync';
import { EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';

describe('creating spaces', () => {
  it('Google: a folder Biscuit recognises, which listSpaces then finds', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/drive/v3/files');
      const body = JSON.parse(String(init!.body));
      expect(body).toEqual({ name: 'Sales', mimeType: 'application/vnd.google-apps.folder', appProperties: { biscuitSpace: '1' } });
      return Response.json({ id: 'fold1', name: 'Sales' });
    });
    const r = await new GoogleDriveStore(async () => 'tok', f as unknown as typeof fetch).createSpace('Sales');
    expect(r).toEqual({ ok: true, value: { id: 'fold1', name: 'Sales', access: 'write' } });
  });

  it('SharePoint: makes the Biscuit folder if needed, then the space inside it', async () => {
    const urls: string[] = [];
    const f = vi.fn(async (url: string) => {
      urls.push(url);
      if (url.endsWith('/root/children')) return Response.json({ error: 'exists' }, { status: 409 });
      return Response.json({ id: 'item1', name: 'Sales' }, { status: 201 });
    });
    const r = await new SharePointStore('site-1', async () => 'tok', f as unknown as typeof fetch).createSpace('Sales');
    expect(r.ok && r.value.id).toBe('item1');
    expect(urls[1]).toContain('/root:/Biscuit:/children');
  });
});

describe('SharePoint site lookup', () => {
  it('refuses anything that is not a SharePoint https address, before calling Graph', async () => {
    await expect(resolveSharePointSite('not a url')).rejects.toThrow('full site address');
    await expect(resolveSharePointSite('https://evil.test/sites/x')).rejects.toThrow('not a SharePoint');
    await expect(resolveSharePointSite('http://contoso.sharepoint.com/sites/x')).rejects.toThrow('not a SharePoint');
  });
});

describe('backups', () => {
  it('never copy a device’s sync identity', () => {
    expect(EXCLUDED_TABLES.has('syncState')).toBe(true);
  });
});

describe('sync errors in plain English', () => {
  const s = { provider: 'google' as const, spaceName: 'Sales' };
  it('view only and removed say what happened and what to do', () => {
    expect(syncErrorText({ kind: 'permission_denied', message: 'Writing a batch: Insufficient permissions for the specified parent. (403)' }, s)).toMatch(/view “Sales” but not change it/);
    expect(syncErrorText({ kind: 'not_found', message: 'File not found: abc (404)' }, s)).toMatch(/no longer open “Sales”/);
  });
  it('own storage never tells people to ask in SharePoint', () => {
    const own = { provider: 'webdav' as const, spaceName: 'Sales' };
    expect(syncErrorText({ kind: 'not_found', message: 'x' }, own)).toMatch(/folder or server is connected/);
    expect(syncErrorText({ kind: 'permission_denied', message: 'the username or app password was refused.' }, own)).toMatch(/app password was refused/);
  });
  it('an expired sign-in is not described as view only', () => {
    expect(syncErrorText({ kind: 'permission_denied', message: 'Listing batches: Invalid Credentials (401)' }, s)).toMatch(/Invalid Credentials/);
  });
});
