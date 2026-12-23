import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';

const store = new Map<string, string>();

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  await db.localDocs.clear();
  vi.resetModules();
});

const load = () => import('../packages/storage/src/localDocs');

describe('localDocs', () => {
  it('moves business data out of localStorage into IndexedDB, only after it verifies', async () => {
    store.set('biscuit_crm_procurement_pos', '[{"id":"PO-1"}]');
    store.set('biscuit_crm_mailchimp_key', 'secret');
    store.set('biscuit_crm_user_email', 'a@b.c');
    const { hydrateLocalDocs, localDocs } = await load();
    expect((await hydrateLocalDocs()).migrated).toBe(1);
    expect(localDocs.getItem('biscuit_crm_procurement_pos')).toBe('[{"id":"PO-1"}]');
    expect((await db.localDocs.get('biscuit_crm_procurement_pos'))?.value).toBe('[{"id":"PO-1"}]');
    expect(store.has('biscuit_crm_procurement_pos')).toBe(false);
    // Not business data, so left alone (the secret is handled by its own screen).
    expect(store.get('biscuit_crm_user_email')).toBe('a@b.c');
    expect(store.get('biscuit_crm_mailchimp_key')).toBe('secret');
  });

  it('does not overwrite newer IndexedDB data with a stale localStorage copy', async () => {
    await db.localDocs.put({ key: 'biscuit_crm_credit_notes', value: 'new', updatedAt: 't' });
    store.set('biscuit_crm_credit_notes', 'old');
    const { hydrateLocalDocs, localDocs } = await load();
    await hydrateLocalDocs();
    expect(localDocs.getItem('biscuit_crm_credit_notes')).toBe('new');
    expect(store.has('biscuit_crm_credit_notes')).toBe(false);
  });

  it('writes through to IndexedDB, so data survives a reload', async () => {
    const { hydrateLocalDocs, localDocs } = await load();
    await hydrateLocalDocs();
    localDocs.setItem('biscuit_crm_dispatch_orders', '[1]');
    await new Promise((r) => setTimeout(r, 20));
    vi.resetModules();
    const fresh = await load();
    await fresh.hydrateLocalDocs();
    expect(fresh.localDocs.getItem('biscuit_crm_dispatch_orders')).toBe('[1]');
    expect(store.has('biscuit_crm_dispatch_orders')).toBe(false);
  });

  it('refuses keys that are not business data, such as secrets', async () => {
    const { localDocs } = await load();
    expect(() => localDocs.setItem('biscuit_crm_mailchimp_key' as any, 'x')).toThrow(/Unknown/);
  });
});
