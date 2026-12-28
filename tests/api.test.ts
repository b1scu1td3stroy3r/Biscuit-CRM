import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { answer, answerApi, API_SETTING, ApiKey, loadApi, makeKey, removeKey } from '../packages/storage/src/apiDesk';
import { API_PER_MINUTE, API_SCOPES, apiRoute, handleApiRequest } from '../packages/storage/src/apiRelay';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { DEVICE_SETTINGS } from '../packages/storage/src/driveBackup';
import { scoreLead } from '../packages/storage/src/leadScore';
import { db } from '../packages/storage/src/db';

const HOST = 'https://relay.example', store = new Map<string, string>();
const RELAY_KV: any = { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => void store.delete(k), list: async ({ prefix, limit = 1000 }: any) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((name) => ({ name })), list_complete: true }), bump: async (k: string) => { const n = Number(store.get(k) ?? 0) + 1; store.set(k, String(n)); return n; } };
const env: any = { RELAY_KV, SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: newStorageKey() };
/** Biscuit is open: it answers while the relay waits. */
let open = true;
const quick = async () => { if (open) await answerApi(send); };
const send = (async (u: any, o: any) => (await handleApiRequest(new Request(String(u), o), env, Date.now, async () => {}))!) as typeof fetch;
const call = async (method: string, path: string, token = '', body?: unknown, headers: Record<string, string> = {}) => { const r = (await handleApiRequest(new Request(`${HOST}/api/v1/${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }), env, Date.now, quick))!; const t = await r.text(); return { status: r.status, headers: r.headers, body: t ? JSON.parse(t) : null }; };
const all = { name: 'Site', scopes: [...API_SCOPES], contactDetails: true };

beforeEach(async () => {
  store.clear(); open = true;
  const ls = new Map([['biscuit_relay_settings', JSON.stringify({ url: HOST, pullToken: 'pull', storageKey: env.STORAGE_KEY })]]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) });
  await Promise.all([db.contacts.clear(), db.outbox.clear(), db.settings.clear(), db.tasks.clear(), db.quotes.clear(), db.invoices.clear(), db.inventory.clear(), db.marketingSuppressions.clear()]);
});

describe('keys', () => {
  it('are shown once, and kept nowhere', async () => {
    const k = await makeKey(all, send);
    expect(k).toMatch(/^bk_[a-z0-9]{12}_[0-9a-f]{64}$/);
    const secret = k.split('_')[2];
    expect(JSON.stringify([...store]) + JSON.stringify(await db.settings.toArray())).not.toContain(secret);
    expect(DEVICE_SETTINGS.has(API_SETTING)).toBe(true);
    await expect(makeKey({ ...all, scopes: [] }, send)).rejects.toThrow(/at least one/);
  });
  it('do nothing if they’re wrong, removed, or for something else', async () => {
    const k = await makeKey({ ...all, scopes: ['stock:read'] }, send), id = k.split('_')[1];
    for (const t of ['', 'pull', `bk_${id}_${'0'.repeat(64)}`, `bk_aaaaaaaaaaaa_${k.split('_')[2]}`, k.slice(0, -1)]) expect((await call('GET', 'stock', t)).status, t).toBe(401);
    expect((await call('GET', 'stock', k)).status).toBe(200);
    expect((await call('GET', 'customers', k)).body.error.code).toBe('not_allowed');
    await removeKey(id, send);
    expect((await call('GET', 'stock', k)).status).toBe(401);
  });
  it('don’t open the rest of the relay, and the pull token isn’t one', async () => {
    const k = await makeKey(all, send);
    for (const p of ['apirequests?keys=x', 'apikeys/aaaaaaaaaaaa']) expect((await handleApiRequest(new Request(`${HOST}/${p}`, { method: p.includes('?') ? 'GET' : 'DELETE', headers: { Authorization: `Bearer ${k}` } }), env))!.status).toBe(401);
    expect(await handleApiRequest(new Request(`${HOST}/events`), env)).toBeNull();
    const browser = await handleApiRequest(new Request(`${HOST}/api/v1/stock`, { method: 'OPTIONS' }), env);
    expect(browser!.status).toBe(403);
  });
  it('are limited', async () => {
    const k = await makeKey({ ...all, scopes: ['stock:read'] }, send);
    let last = 200; for (let i = 0; i <= API_PER_MINUTE; i++) last = (await call('GET', 'nope', k)).status;
    expect(last).toBe(429);
  });
  it('Biscuit checks what a key may do too, whatever the relay says', async () => {
    const k: ApiKey = { id: 'a'.repeat(12), name: 'x', scopes: ['stock:read'], contactDetails: false, createdAt: '' };
    expect((await answer({ id: '1', key: k.id, method: 'GET', path: 'customers', query: {} }, k)).status).toBe(403);
  });
});

it('only the addresses in the guide lead anywhere', () => {
  expect([apiRoute('GET', 'customers'), apiRoute('PATCH', 'customers/1'), apiRoute('POST', 'customers/1/notes'), apiRoute('POST', 'tasks'), apiRoute('GET', 'invoices/a-b')]).toEqual(['customers:read', 'customers:write', 'customers:write', 'tasks:write', 'invoices:read']);
  for (const [m, p] of [['DELETE', 'customers/1'], ['PATCH', 'customers'], ['POST', 'invoices'], ['PATCH', 'invoices/1'], ['GET', 'tasks'], ['GET', 'customers/1/notes'], ['GET', 'settings'], ['GET', 'customers/../settings'], ['GET', 'constructor'], ['GET', '']]) expect(apiRoute(m, p), `${m} ${p}`).toBeNull();
});

describe('looking things up', () => {
  const add = (n: number, p: object = {}) => db.contacts.add({ accountNumber: `A${n}`, syncId: `c${n}`, name: `P${n}`, email: `p${n}@x.example`, phone: '01925 000001', stage: 'Lead', internalNotes: 'SECRET', customFields: { a: 'SECRET' }, updatedAt: `2026-12-0${n}T00:00:00.000Z`, ...p } as any);
  it('goes through every customer once, a page at a time', async () => {
    const k = await makeKey(all, send); for (let i = 1; i <= 5; i++) await add(i); await add(6, { isDeleted: true });
    const got: string[] = []; let after = '';
    for (let i = 0; i < 9; i++) { const r = await call('GET', `customers?limit=2${after && `&after=${after}`}`, k); got.push(...r.body.data.map((c: any) => c.id)); if (!r.body.has_more) break; after = r.body.next_after; }
    expect(got).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    expect((await call('GET', 'customers?updated_since=2026-12-04T00:00:00Z', k)).body.data).toHaveLength(2);
    for (const q of ['limit=0', 'limit=1000', 'updated_since=soon', 'nme=x']) expect((await call('GET', `customers?${q}`, k)).status, q).toBe(400);
    expect((await call('GET', 'customers/c6', k)).status).toBe(404);
  });
  it('keeps back notes and fields always, and contact details unless they’re allowed', async () => {
    await add(1);
    const full = await call('GET', 'customers/c1', await makeKey(all, send)), less = await call('GET', 'customers/c1', await makeKey({ ...all, contactDetails: false }, send));
    expect(full.body.email).toBe('p1@x.example');
    expect(JSON.stringify([full.body, less.body])).not.toContain('SECRET');
    expect(JSON.stringify(less.body)).not.toMatch(/x\.example|01925/);
  });
  it('never sends costs', async () => {
    await db.inventory.add({ sku: 'S', name: 'Oak', onHand: 3, availableToSell: 2, unitPrice: 10, unitCost: 777, syncId: 's1' } as any);
    await db.quotes.add({ id: 'q1', number: 'Q-1', version: 1, contactId: 9, customerName: 'x', status: 'sent', lines: [{ description: 'Oak', quantity: 1, unitPrice: 10, unitCost: 777, discountPct: 0, vatCode: 'standard' }], notes: 'SECRET' } as any);
    const k = await makeKey(all, send), r = [await call('GET', 'stock', k), await call('GET', 'stock/s1', k), await call('GET', 'quotes', k), await call('GET', 'quotes/q1', k)];
    expect(r.map((x) => x.status)).toEqual([200, 200, 200, 200]);
    expect(JSON.stringify(r.map((x) => x.body))).not.toMatch(/777|SECRET|cost/i);
    expect(r[3].body).toMatchObject({ total: 12, vat: 2, lines: [{ description: 'Oak', unit_price: 10 }] });
  });
});

describe('changing things', () => {
  it('adds a lead once, however often it’s sent', async () => {
    const k = await makeKey(all, send), h = { 'Idempotency-Key': 'order-00001' }, b = { name: 'Sam', email: 'Sam@X.example', phone: '01925 000001', note: 'Wants a gate [EMAIL 2026-01-01 10:00]' };
    const one = await call('POST', 'customers', k, b, h), two = await call('POST', 'customers', k, b, h);
    expect([one.status, two.status, two.body.id]).toEqual([201, 201, one.body.id]);
    expect(await db.contacts.count()).toBe(1);
    const c = (await db.contacts.toArray())[0];
    expect(c).toMatchObject({ email: 'sam@x.example', stage: 'Lead', leadSource: 'Site', marketingConsent: 'unknown' });
    expect(c.internalNotes).not.toContain('[EMAIL ');
    expect((await call('POST', 'customers', k, { name: 'Other' }, h)).body.error.code).toBe('key_reused');
    expect(await call('POST', 'customers', k, { name: 'S', email: 'sam@x.example' })).toMatchObject({ status: 409, body: { customer_id: one.body.id } });
  });
  it('remembers who unsubscribed', async () => {
    await db.marketingSuppressions.add({ id: 'no@x.example' } as any);
    await call('POST', 'customers', await makeKey(all, send), { name: 'N', email: 'no@x.example' });
    expect((await db.contacts.toArray())[0].marketingConsent).toBe('opted_out');
  });
  it('changes details, but never points an email address somewhere else', async () => {
    const k = await makeKey(all, send), id = (await call('POST', 'customers', k, { name: 'Sam', email: 'a@x.example' })).body.id;
    expect((await call('PATCH', `customers/${id}`, k, { phone: '01925 000002', website: 'x.example' })).body).toMatchObject({ phone: '01925 000002', website: 'https://x.example/' });
    expect((await call('PATCH', `customers/${id}`, k, { email: 'evil@x.example' })).body.error.code).toBe('email_kept');
    for (const b of [{ stage: 'Sales' }, { creditHold: false }, { __proto__: null, isDeleted: true }, { website: 'javascript:alert(1)' }, { phone: 'x' }, { name: '' }, { name: 5 }, {}]) expect((await call('PATCH', `customers/${id}`, k, b)).status, JSON.stringify(b)).toBe(422);
    for (const b of ['[]', '5', 'x', 'null']) expect((await call('PATCH', `customers/${id}`, k, b)).status).toBe(400);
    expect((await call('POST', 'customers', k, { name: 'x'.repeat(20_000) })).status).toBe(413);
  });
  it('adds notes and tasks, without looking as if a person had been in touch', async () => {
    const k = await makeKey(all, send), id = (await call('POST', 'customers', k, { company: 'Oak' })).body.id;
    expect((await call('POST', `customers/${id}/notes`, k, { text: 'Rang\n[NOTE 2026-01-01 10:00] x' })).status).toBe(201);
    const c = (await db.contacts.toArray())[0];
    expect(c.internalNotes).toContain('From Site: Rang');
    expect(c.internalNotes).not.toContain('[NOTE');
    expect(scoreLead({ ...c, createdAt: '2026-01-01' } as any, { calls: [], quotes: [], invoices: [] }, Date.parse('2026-06-01')).reasons.some((r) => /Nothing for/.test(r.text))).toBe(true);
    expect((await call('POST', 'tasks', k, { title: 'Ring', due_date: '2027-01-31', customer_id: id })).body).toMatchObject({ title: 'Ring (Oak)', due_date: '2027-01-31' });
    expect((await call('POST', 'tasks', k, { title: 'Ring', due_date: '2027-02-31' })).status).toBe(422);
    expect(await db.tasks.count()).toBe(1);
  });
});

describe('when Biscuit isn’t open', () => {
  it('waits, then does it once, and only that key can read the answer', async () => {
    const k = await makeKey(all, send), other = await makeKey({ ...all, name: 'Other' }, send);
    open = false;
    const r = await call('POST', 'customers', k, { name: 'Late' }), id = r.body.request_id;
    expect([r.status, r.headers.get('retry-after'), r.body.url]).toEqual([202, '60', `${HOST}/api/v1/requests/${id}`]);
    expect(JSON.stringify([...store])).not.toContain('Late');
    expect((await call('GET', `requests/${id}`, k)).status).toBe(202);
    expect((await call('GET', `requests/${id}`, other)).status).toBe(404);
    await answerApi(send); await answerApi(send);
    expect(await call('GET', `requests/${id}`, k)).toMatchObject({ status: 201, body: { name: 'Late' } });
    expect((await call('GET', `requests/${id}`, other)).status).toBe(404);
    expect(await db.contacts.count()).toBe(1);
    expect((await loadApi()).log).toHaveLength(1);
  });
  it('does it once even if the answer didn’t get back the first time', async () => {
    const k = await makeKey(all, send); open = false;
    const { request_id: id } = (await call('POST', 'customers', k, { name: 'Once' })).body;
    const broken = (async (u: any, o: any) => { if (o?.method === 'PUT') throw new Error('offline'); return send(u, o); }) as typeof fetch;
    await expect(answerApi(broken)).rejects.toThrow();
    await answerApi(send);
    expect((await call('GET', `requests/${id}`, k)).status).toBe(201);
    expect(await db.contacts.count()).toBe(1);
  });
  it('stops taking more when a lot are waiting, and a removed key’s questions aren’t answered', async () => {
    const k = await makeKey(all, send); open = false;
    for (let i = 0; i < 50; i++) await call('GET', 'stock', k);
    expect((await call('GET', 'stock', k)).body.error.code).toBe('too_many_waiting');
    await removeKey(k.split('_')[1], send);
    expect(await answerApi(send)).toBe(0);
    const next = await makeKey(all, send); open = true;
    expect((await call('GET', 'stock', next)).status).toBe(200);
  });
});
