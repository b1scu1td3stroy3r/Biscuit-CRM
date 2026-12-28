import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { handleRelayRequest, newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest, PER_ADDRESS, PER_FORM_DAY } from '../packages/storage/src/formRelay';
import { checkAnswers, cleanForm, renderForm, STANDARD_FIELDS, textOn } from '../packages/storage/src/webForms';
import { collectEnquiries, embedCode, markSpam, newField, newWebForm, publishForm, receive, takeDown } from '../packages/storage/src/webFormStore';

const NOW = 1_800_000_000;
const KEY = newStorageKey();
function relay() {
  const m = new Map<string, { v: string; until: number }>();
  let time = NOW;
  const live = (k: string) => { const x = m.get(k); return x && x.until > time ? x : undefined; };
  const env: FormEnv = {
    SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY,
    RELAY_KV: {
      get: async (k) => live(k)?.v ?? null, delete: async (k) => void m.delete(k),
      put: async (k, v, o) => void m.set(k, { v, until: time + (o?.expirationTtl ?? 1e12) }),
      bump: async (k, ttl) => { const x = live(k); const n = Number(x?.v || 0) + 1; m.set(k, { v: String(n), until: x?.until ?? time + ttl }); return n; },
      list: async ({ prefix, limit = 1000, cursor }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix) && live(k) && k > (cursor || '')).sort(); const page = all.slice(0, limit); return { keys: page.map((name) => ({ name })), list_complete: all.length <= limit, cursor: all.length > limit ? page.at(-1) : undefined }; },
    },
  };
  const call = async (path: string, init: RequestInit = {}) => { const r = new Request(`https://relay.test${path}`, init); return (await handleFormRequest(r, env, time)) || handleRelayRequest(r, env, time); };
  const stored = () => [...m.keys()].filter((k) => k.startsWith('fm:') && live(k)).length;
  const open = async (id: string, q = '') => (await (await call(`/f/${id}${q}`)).text()).match(/name="token" value="([^"]+)"/)![1];
  const send = async (id: string, o: { token?: string; ip?: string; extra?: object; wait?: number } = {}) => {
    const token = o.token ?? (await open(id));
    time += o.wait ?? 5;
    return call(`/f/${id}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': o.ip || '192.0.2.1' }, body: new URLSearchParams({ q_name: 'Pat Jones', q_email: 'pat@example.com', q_message: 'Two shelves please', token, ...o.extra } as any) });
  };
  return { env, m, call, stored, open, send, pass: (s: number) => { time += s; } };
}
const store = new Map<string, string>();
let r: ReturnType<typeof relay>;
const viaRelay = ((u: string, i: any) => r.call(new URL(u).pathname, i)) as unknown as typeof fetch;
const make = (over: object = {}) => publishForm({ ...newWebForm('Oak & Ember'), ...over }, viaRelay);
const people = () => db.contacts.toArray();

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  await Promise.all(db.tables.map((t) => t.clear()));
  r = relay();
});
afterEach(() => vi.unstubAllGlobals());

describe('from the website to a lead', () => {
  it('publishes, takes an enquiry, keeps it unreadable, and makes one lead', async () => {
    const f = await make({ marketing: 'Send me offers by email' });
    expect((await r.send(f.id, { extra: { marketing: 'yes' } })).status).toBe(200);
    expect(JSON.stringify([...r.m.values()])).not.toMatch(/pat@example|shelves/);
    expect(await collectEnquiries(viaRelay)).toBe(1);
    expect(r.stored()).toBe(0);
    expect(await people()).toEqual([expect.objectContaining({ name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', leadSource: 'Website', marketingConsent: 'opted_in', consentSource: 'Website form: “Send me offers by email”' })]);
    expect((await db.enquiries.toArray())[0]).toMatchObject({ formName: 'Contact us', added: true, status: 'new', name: 'Pat Jones' });
  });

  it('gives each enquiry to one computer, and offers it again if that one never finishes', async () => {
    const f = await make();
    await r.send(f.id);
    const get = async () => (await (await r.call('/submissions', { headers: { authorization: 'Bearer pull' } })).json()).events.length;
    expect([await get(), await get()]).toEqual([1, 0]);
    r.pass(121);
    expect(await get()).toBe(1);
  });

  it('the same one collected twice is still one', async () => {
    const f = await make();
    const e = { id: 'e1', receivedAt: new Date().toISOString(), body: JSON.stringify({ form: f.id, answers: [{ key: 'name', label: 'Name', value: 'A' }, { key: 'email', label: 'Email', value: 'a@example.com' }] }) };
    await receive(e); await receive(e);
    expect([await db.contacts.count(), await db.enquiries.count()]).toEqual([1, 1]);
  });

  it('taking a form down stops it', async () => {
    const f = await make();
    await takeDown(f.id, viaRelay);
    expect((await r.call(`/f/${f.id}`)).status).toBe(404);
    expect((await db.webForms.get(f.id))!.url).toBeUndefined();
  });
});

describe('what a stranger can’t do', () => {
  it('change a customer, sign them up, or undo an unsubscribe', async () => {
    const f = await make({ marketing: 'Offers' });
    await db.contacts.add({ name: 'Pat Real', email: 'PAT@example.com', phone: '01632 960001', stage: 'Sales', marketingConsent: 'opted_out', accountNumber: 'A1' } as any);
    const before = await people();
    await r.send(f.id, { extra: { q_phone: '01632 960999', marketing: 'yes' } });
    await collectEnquiries(viaRelay);
    expect(await people()).toEqual(before);
    expect((await db.enquiries.toArray())[0]).toMatchObject({ added: false, contactId: before[0].id });
    await db.contacts.clear();
    await db.marketingSuppressions.put({ id: 'pat@example.com', reason: 'manual', at: '' });
    await r.send(f.id, { extra: { marketing: 'yes' } });
    await collectEnquiries(viaRelay);
    expect((await people())[0].marketingConsent).toBe('opted_out');
  });

  it('put code in the page, or break out of an answer', async () => {
    const x = '"><script>alert(1)</script>';
    const f = await make({ title: x, intro: x, points: [x], fields: [...STANDARD_FIELDS, { ...newField('choice'), label: x, options: [x, 'b'] }] });
    const page = await r.call(`/f/${f.id}`), again = await r.send(f.id, { extra: { q_name: x, q_email: 'no', q_message: `</textarea>${x}` } });
    for (const res of [page, again]) {
      const text = await res.text();
      expect(text).not.toMatch(/<script/);
      expect(text.match(/<\/textarea>/g)).toHaveLength(1);
      expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
    }
    expect((await r.call(`/f/${f.id}?embed=1`)).headers.get('content-security-policy')).toMatch(/frame-ancestors \*/);
    expect(embedCode({ ...f, title: x })).not.toMatch(/"><script/);
  });

  it('publish, take down or read without the token', async () => {
    const f = await make();
    for (const [path, method] of [[`/forms/${f.id}`, 'PUT'], [`/forms/${f.id}`, 'DELETE'], ['/submissions', 'GET']]) {
      expect((await r.call(path, { method, headers: { authorization: 'Bearer nope' }, ...(method === 'PUT' ? { body: '{}' } : {}) })).status, path).toBe(401);
      expect((await r.call(path, { method: 'OPTIONS' })).headers.get('access-control-allow-origin')).toBe('*');
    }
    expect((await r.call(`/f/${f.id}`)).status).toBe(200);
  });

  it('send without opening the page, with an old page, a forged token, or twice', async () => {
    const f = await make(), other = await make();
    expect((await r.send(f.id, { token: '' })).status).toBe(400);
    expect((await r.send(f.id, { wait: 1 })).status).toBe(400);
    expect((await r.send(f.id, { wait: 7 * 3600 })).status).toBe(400);
    expect((await r.send(f.id, { token: await r.open(other.id) })).status).toBe(400);
    expect(r.stored()).toBe(0);
    const token = await r.open(f.id);
    expect([(await r.send(f.id, { token })).status, (await r.send(f.id, { token })).status, r.stored()]).toEqual([200, 200, 1]);
  });

  it('flood it: bots in the hidden box, one address, or the whole form', async () => {
    const f = await make();
    expect([(await r.send(f.id, { extra: { website: 'x' } })).status, r.stored()]).toEqual([200, 0]);
    for (let i = 0; i < PER_ADDRESS; i++) expect((await r.send(f.id, { ip: `2001:db8:1:2::${i}` })).status).toBe(200);
    expect((await r.send(f.id, { ip: '2001:db8:1:2:ffff::9' })).status).toBe(429);
    expect((await r.send(f.id, { ip: '2001:db8:1:3::1' })).status).toBe(200);
    // With the colon: the random IDs and hashes in these keys often hold "db8" by chance.
    expect([...r.m.keys()].join()).not.toMatch(/2001:db8/);
    for (let i = r.stored(); i < PER_FORM_DAY; i++) await r.send(f.id, { ip: `10.0.${i >> 8}.${i & 255}` });
    expect([(await r.send(f.id, { ip: '192.0.2.77' })).status, r.stored()]).toEqual([503, PER_FORM_DAY]);
    expect((await r.send(f.id, { extra: { q_message: 'x'.repeat(40_000) } })).status).toBe(413);
  });

  it('get nonsense saved from a relay that’s been tampered with', async () => {
    for (const body of ['', 'null', '[]', '{"form":"x"}', JSON.stringify({ form: newWebForm('x').id, answers: [{ key: '__proto__', value: 'x' }, null, 7] }), JSON.stringify({ form: newWebForm('x').id, answers: [{ key: 'name', value: 'Only a name' }] })]) expect(await receive({ id: 'e', receivedAt: 'x', body })).toBeNull();
    expect([await db.contacts.count(), await db.enquiries.count()]).toEqual([0, 0]);
  });
});

describe('spam', () => {
  it('takes away the lead it made, unless someone has dealt with them', async () => {
    const f = await make();
    await r.send(f.id); await collectEnquiries(viaRelay);
    const [e] = await db.enquiries.toArray();
    await db.callLogs.add({ contactId: e.contactId } as any);
    expect(await markSpam(e.id)).toEqual({ removed: false });
    await db.callLogs.clear();
    expect(await markSpam(e.id)).toEqual({ removed: true });
    expect(await db.contacts.count()).toBe(0);
  });
});

describe('the form itself', () => {
  it('says what’s missing before it can go live', async () => {
    const p = (o: object) => cleanForm({ ...newWebForm('Oak'), ...o }).problems.join(' ');
    expect(p({})).toBe('');
    expect(p({ business: '' })).toMatch(/business name/);
    expect(p({ fields: STANDARD_FIELDS.filter((f) => f.type !== 'email' && f.type !== 'phone') })).toMatch(/so you can reply/);
    expect(p({ privacyUrl: 'javascript:alert(1)' })).toMatch(/https/);
    expect(p({ fields: [...STANDARD_FIELDS, { ...newField('choice'), label: 'Size' }] })).toMatch(/two choices/);
    await expect(make({ title: '' })).rejects.toThrow(/heading/);
    store.delete('biscuit_relay_settings');
    await expect(make()).rejects.toThrow(/relay/);
  });

  it('keeps what was typed when something needs fixing, and asks for a way to reply', () => {
    const fields = STANDARD_FIELDS.map((f) => ({ ...f, required: f.key === 'name' }));
    const check = (v: Record<string, string>) => checkAnswers({ fields }, (k) => v[k] ?? null).errors;
    expect(check({ name: 'A' })).toEqual({ email: expect.stringMatching(/so we can reply/) });
    expect(check({ name: 'A', phone: '01632 960001' })).toEqual({});
    expect(check({ name: 'A', phone: 'ring me', email: 'a@b' })).toMatchObject({ phone: expect.any(String), email: expect.any(String) });
    expect(checkAnswers({ fields }, (k) => (k === 'name' ? 'Mo\u202E\u0000ses\n' : k === 'email' ? 'm@example.com' : null)).answers[0].value).toBe('Moses');
    const html = renderForm(cleanForm({ ...newWebForm('Oak'), fields }).form, { values: { name: 'Ann "A"' }, errors: { email: 'Bad' } });
    // A long email address has to stay inside its box on a phone, on every page a relay shows.
    expect(html).toMatch(/body\{[^}]*overflow-wrap:anywhere/);
    expect(html).toContain('value="Ann &quot;A&quot;"');
    expect(html).toContain('aria-describedby="q_email_e"');
    expect([textOn('#ffffff'), textOn('#1f2937'), textOn('#f59e0b')]).toEqual(['#000000', '#ffffff', '#000000']);
  });
});
