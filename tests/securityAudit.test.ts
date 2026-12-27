// Regression tests from the security audit of 27 December 2026.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { config } from '../proxy';
import { db } from '../packages/storage/src/db';
import { buildSnapshot, parseSnapshot, restoreSnapshot } from '../packages/storage/src/driveBackup';
import { resolveUserWorkspace } from '../packages/storage/src/workspaceManager';
import { discoverGoogleVault } from '../packages/storage/src/vaultEngine';
import { deviceSigner, forgetDeviceKey } from '../packages/storage/src/sync/signing';
import { applyRemoteChanges, LocalTable, Row } from '../packages/storage/src/sync/tableBridge';
import { CONTACT_SPEC } from '../packages/storage/src/sync/contactBridge';
import { newSyncState, SyncEngine, validateBatch } from '../packages/storage/src/sync/engine';
import { handleRelayRequest, MAX_WAITING_UNSUBSCRIBES, newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { deleteCalendarEvent } from '../packages/storage/src/calendarSync';
import { approveEmail, automationDevice, draftEmail, runAutomations } from '../packages/storage/src/automationRunner';
import { newAutomation } from '../packages/storage/src/automation';
import { scoreLeads } from '../packages/storage/src/leadScore';
import { newCampaign, unsubscribeUrl, verifyUnsubscribe } from '../packages/storage/src/marketing';
import { quoteHtml } from '../packages/storage/src/quoteHtml';
import { signatureDigest } from '../packages/storage/src/signatureDigest';
import { webLink } from '../lib/webLink';
import { companySearchProblem } from '../lib/companySearch';

const mine = (id: string) => ({ id, ownedByMe: true });
const theirs = (id: string) => ({ id, ownedByMe: false });

/** Google Drive as far as finding a folder goes: honours `'me' in owners` the way Drive does. */
function drive(folders: { id: string; ownedByMe: boolean }[]) {
  const created: string[] = [];
  const f = vi.fn(async (input: any, init?: any) => {
    const url = new URL(String(input));
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url.pathname.endsWith('/userinfo')) return json({ sub: '1', email: 'jo@example.com', name: 'Jo' });
    if (init?.method === 'POST') { created.push('new-folder'); return json({ id: 'new-folder' }); }
    const one = /\/files\/([^/]+)$/.exec(url.pathname);
    if (one) { const x = folders.find((y) => y.id === one[1]); return x ? json({ ...x, trashed: false }) : new Response('{}', { status: 404 }); }
    const q = url.searchParams.get('q') || '';
    if (q.includes('in parents')) return json({ files: [] });
    return json({ files: q.includes("'me' in owners") ? folders.filter((x) => x.ownedByMe) : folders });
  });
  vi.stubGlobal('fetch', f);
  return created;
}

describe('backups only go to a folder the person owns', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
  });
  afterAll(() => { vi.unstubAllGlobals(); });

  it('ignores a folder with the right name that someone else shared', async () => {
    drive([theirs('attacker-folder'), mine('my-folder')]);
    expect((await resolveUserWorkspace('t')).driveFolderId).toBe('my-folder');
  });
  it('makes a new one rather than use a stranger’s', async () => {
    const created = drive([theirs('attacker-folder')]);
    expect((await resolveUserWorkspace('t')).driveFolderId).toBe('new-folder');
    expect(created).toHaveLength(1);
  });
  it('drops a remembered folder that turns out to be someone else’s', async () => {
    localStorage.setItem('biscuit_workspace_jo@example.com', 'attacker-folder');
    drive([theirs('attacker-folder'), mine('my-folder')]);
    expect((await resolveUserWorkspace('t')).driveFolderId).toBe('my-folder');
  });
  it('the customer vault follows the same rule', async () => {
    drive([theirs('attacker-folder'), mine('my-folder')]);
    expect((await discoverGoogleVault('t')).vaultId).toBe('my-folder');
  });
});

describe('the proxy can’t be skipped', () => {
  it('runs whatever headers the request carries', () => {
    for (const m of config.matcher as any[]) {
      expect(typeof m === 'string' ? undefined : m.missing).toBeUndefined();
      expect(typeof m === 'string' ? undefined : m.has).toBeUndefined();
    }
  });
});

describe('the device signing key', () => {
  beforeEach(async () => { await db.settings.clear(); forgetDeviceKey(); });

  it('is left out of backups', async () => {
    await deviceSigner();
    const snap = await buildSnapshot();
    expect(JSON.stringify(snap.tables.settings)).not.toContain('biscuit_device_signing_key');
  });
  it('still signs after restoring a backup that carries a dead copy of it', async () => {
    const real = await deviceSigner();
    const old = { format: 'biscuit-backup', formatVersion: 1, createdAt: '2026-12-26T00:00:00.000Z', local: {}, tables: { settings: [{ key: 'biscuit_device_signing_key', value: { privateKey: {}, jwk: real.jwk } }, { key: 'theme', value: 'dark' }] } };
    await restoreSnapshot(parseSnapshot(JSON.stringify(old)));
    forgetDeviceKey(); // as a reload does
    const after = await deviceSigner();
    expect((await after.sign(new Uint8Array([1]))).length).toBe(64);
    expect(after.fp).toBe(real.fp); // and it's still this device's own
    expect((await db.settings.get('theme'))?.value).toBe('dark');
  });
});

describe('records from colleagues', () => {
  const table = (rows: Row[]): LocalTable => ({
    all: async () => rows, add: async (r) => { rows.push({ ...r, id: rows.length + 1 }); },
    update: async (k, c) => { Object.assign(rows.find((r) => r.id === k)!, c); }, remove: async () => {},
  });
  it('a customer whose name isn’t text can’t take the screens down', async () => {
    const engine = new SyncEngine({} as any, newSyncState('dev'));
    engine.put('s', 'contact', 'c1', { name: { evil: 1 }, company: ['x'], phone: 7700900123, email: null, stage: 'Lead', customFields: { a: 1 } } as any);
    const rows: Row[] = [];
    await applyRemoteChanges(engine, table(rows), CONTACT_SPEC, 's', { known: {} });
    expect(rows[0]).toMatchObject({ name: '', company: '', phone: '7700900123', stage: 'Lead', customFields: { a: 1 } });
  });
  it('refuses IDs that name built-in object parts', () => {
    const v = '000001798000000-000000-d1';
    const batch = (c: object) => ({ format: 'biscuit-changes', formatVersion: 1, deviceId: 'd1', seq: 1, createdAt: '', changes: [{ mutationId: 'm', id: 'r', entityType: 'contact', op: 'put', version: v, baseVersion: null, data: {}, ...c }] });
    const ref = { deviceId: 'd1', seq: 1, author: 'a' };
    expect(validateBatch(batch({}), ref)).not.toBeNull();
    for (const bad of [{ id: '__proto__' }, { id: 'constructor' }, { mutationId: '__proto__' }, { entityType: 'prototype' }, { baseVersion: '__proto__' }, { resolves: ['constructor'] }]) expect(validateBatch(batch(bad), ref)).toBeNull();
  });
});

describe('printed quotes', () => {
  it('escape every value, including numbers that arrived as text', () => {
    const x = '<img src=https://evil.example/x>';
    const html = quoteHtml({ number: x, version: x, customerName: x, validUntil: x, notes: x, terms: x, depositPct: x, lines: [{ description: x, quantity: x, unitPrice: x, discountPct: x }] } as any, { net: x, vat: x, total: x, deposit: x } as any);
    expect(html).not.toContain('<img');
  });
});

describe('signatures on contracts', () => {
  it('the seal changes when the drawing changes', async () => {
    const base = { documentTitle: 'd', signerName: 'n', signerEmail: 'e', timestamp: 't' };
    const head = `data:image/png;base64,${'A'.repeat(100)}`;
    expect(await signatureDigest({ ...base, signature: `${head}one` })).not.toBe(await signatureDigest({ ...base, signature: `${head}two` }));
  });
  it('moving text from one field to the next changes it too', async () => {
    const s = { timestamp: 't', signature: 'x' };
    expect(await signatureDigest({ ...s, documentTitle: 'a|b', signerName: 'c', signerEmail: 'd' })).not.toBe(await signatureDigest({ ...s, documentTitle: 'a', signerName: 'b|c', signerEmail: 'd' }));
  });
});

describe('links people type', () => {
  it('only web addresses become links', () => {
    expect(webLink('https://linkedin.com/in/jo')).toBe('https://linkedin.com/in/jo');
    for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,x', 'http://plain.example', 'https://user:pw@evil.example', '//evil.example', '', undefined, {} as any]) expect(webLink(bad)).toBeUndefined();
  });
});

describe('the webhook relay', () => {
  it('forged unsubscribe links can’t fill the queue and block real events', async () => {
    const store = new Map<string, string>();
    const kv = { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => { store.set(k, v); }, delete: async (k: string) => { store.delete(k); },
      list: async ({ prefix, limit = 1000 }: any) => { const all = [...store.keys()].filter((k) => k.startsWith(prefix)); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; } };
    const env = { RELAY_KV: kv, SIGNING_SECRET: 's', PULL_TOKEN: 'p', STORAGE_KEY: newStorageKey() };
    let last = 200;
    for (let i = 0; i < MAX_WAITING_UNSUBSCRIBES + 20; i++) {
      const u = `https://relay.test/u?c=${crypto.randomUUID()}&e=a${i}@x.co&t=${i.toString(16).padStart(32, '0')}`;
      last = (await handleRelayRequest(new Request(u, { method: 'POST' }), env)).status;
    }
    expect(last).toBe(503);
    expect([...store.keys()].filter((k) => k.startsWith('ev:')).length).toBeLessThanOrEqual(MAX_WAITING_UNSUBSCRIBES);
  });
});

describe('signed unsubscribe links', () => {
  it('still work when the limit on unsigned ones is used up, and can’t be edited', async () => {
    const store = new Map<string, string>([['unsub-unsigned', String(MAX_WAITING_UNSUBSCRIBES)]]);
    const env: any = { RELAY_KV: { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => { store.set(k, v); } }, SIGNING_SECRET: 's', PULL_TOKEN: 'p', STORAGE_KEY: newStorageKey() };
    const campaign = newCampaign();
    const link = await unsubscribeUrl('https://relay.test', campaign, 'Jo@Example.com', env.STORAGE_KEY);
    const post = async (u: string) => (await handleRelayRequest(new Request(u, { method: 'POST' }), env)).status;
    expect(await post(link.replace('jo%40', 'al%40'))).toBe(503);
    expect(await post(link)).toBe(200);
    expect([...store.keys()].filter((k) => k.startsWith('ev:'))).toHaveLength(1);
    const q = new URL(link).searchParams;
    expect(await verifyUnsubscribe(new URLSearchParams({ c: q.get('c')!, e: q.get('e')!, t: q.get('t')! }).toString(), [campaign])).toMatchObject({ email: 'jo@example.com' });
  });
});

describe('Companies House lookups', () => {
  const ask = (q: string, h: Record<string, string> = {}) => companySearchProblem(new NextRequest(`https://b.example/api/companies-house?q=${encodeURIComponent(q)}`, { headers: h }));
  it('are for Biscuit’s own pages, and short', () => {
    expect(ask('Acme', { 'sec-fetch-site': 'same-origin' })).toBeNull();
    expect(ask('Acme', { 'sec-fetch-site': 'cross-site' })?.status).toBe(403);
    expect(ask('x'.repeat(200), { 'sec-fetch-site': 'same-origin' })?.status).toBe(400);
  });
  it('one address can’t use up everyone’s allowance', () => {
    const h = { 'sec-fetch-site': 'same-origin', 'x-forwarded-for': '203.0.113.9' };
    const got = Array.from({ length: 80 }, () => ask('Acme', h)?.status ?? 200);
    expect(got[0]).toBe(200);
    expect(got.at(-1)).toBe(429);
    expect(ask('Acme', { ...h, 'x-forwarded-for': '203.0.113.10' })).toBeNull();
  });
});

describe('calendar calls', () => {
  it('stay in the calendar whatever the event ID says', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: any) => { urls.push(new URL(String(u)).pathname); return new Response(null, { status: 204 }); });
    await deleteCalendarEvent('t', '../../../../../drive/v3/files/abc');
    expect(await deleteCalendarEvent('t', '..')).toBe(false);
    vi.unstubAllGlobals();
    expect(urls).toHaveLength(1);
    expect(urls[0].startsWith('/calendar/v3/calendars/primary/events/')).toBe(true);
  });
});

describe('automation emails', () => {
  beforeEach(async () => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
    await Promise.all([db.contacts.clear(), db.automations.clear(), db.automationRuns.clear()]);
  });
  afterAll(() => { vi.unstubAllGlobals(); });
  const step = { id: 's', kind: 'email' as const, subject: 'Hello', body: 'A message long enough to send.', service: true };

  it('need another look if the address changed after they were approved', async () => {
    const at = new Date('2026-12-27T10:00:00Z');
    const contactId = (await db.contacts.add({ name: 'Jo', email: 'jo@example.com', accountNumber: 'A', stage: 'Lead', updatedAt: '' } as any)) as number;
    const a = { ...newAutomation(at.toISOString(), { name: 'x', steps: [step] }), enabled: true, deviceId: automationDevice(), seen: [] };
    await db.automations.add(a);
    await db.automationRuns.add({ id: 'r', automationId: a.id, automationName: 'x', contactId, contactName: 'Jo', steps: [step], at: 0, status: 'review', dueAt: at.toISOString(), log: [], startedAt: '', updatedAt: '' });
    await approveEmail('r', at, 'jo@example.com');
    await db.contacts.update(contactId, { email: 'someone.else@example.com' });
    await runAutomations(at);
    const r = (await db.automationRuns.get('r'))!;
    expect(r.status).toBe('review');
    expect(r.approved).toBeUndefined();
    // Approved again for the new address, it gets as far as the mailbox.
    await approveEmail('r', at, 'someone.else@example.com');
    await runAutomations(at);
    expect((await db.automationRuns.get('r'))!.log.at(-1)!.text).toContain('allow Biscuit to send email');
  });
  it('carry signed unsubscribe links', async () => {
    localStorage.setItem('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'p', storageKey: newStorageKey() }));
    const mail = await draftEmail(newAutomation(), { ...step, service: false }, { name: 'Jo', email: 'jo@example.com' } as any, 'me@example.com');
    expect(mail.headers['List-Unsubscribe']).toMatch(/&s=[0-9a-f]{64}>/);
  });
});

describe('lead scores', () => {
  it('survive quotes from a colleague with no dates', () => {
    const quotes = [{ id: 'a', contactId: 1, status: 'sent' }, { id: 'b', contactId: 1, status: 'sent', updatedAt: 5 }] as any;
    expect(scoreLeads([{ id: 1, name: 'Jo', stage: 'Lead' } as any], { calls: [], quotes, invoices: [] }).get(1)?.score).toBeGreaterThan(0);
  });
});
