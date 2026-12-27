import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { buildSnapshot, restoreSnapshot } from '../packages/storage/src/driveBackup';
import { verifySignature } from '../packages/storage/src/edgeWorkerRelay';
import { addressProblem, handleOutRequest } from '../packages/storage/src/outRelay';
import { EVENTS, example, happened, verdict, WEBHOOK_KEYS } from '../packages/storage/src/webhooks';
import { deleteWebhook, runWebhooks, saveWebhook, sendTest, settleHeldSends, switchHookOff, switchHookOn, tryAgain, webhookKey } from '../packages/storage/src/webhookSender';

const TOKEN = 'pull-token-0123456789', ALL = EVENTS.map((e) => e.id), HOOK = 'https://hooks.example.com/catch/1';
const kept = new Map<string, string>();
/** The relay for real, with the other app behind it. */
let got: { url: string; body: any; raw: string; headers: Headers; redirect: any }[] = [], reply: () => Response = () => new Response('secret answer');
const other = (async (u: any, o: any) => { got.push({ url: String(u), raw: o.body, body: JSON.parse(o.body), headers: new Headers(o.headers), redirect: o.redirect }); return reply(); }) as typeof fetch;
const relay = (async (u: any, o: any) => (await handleOutRequest(new Request(u, o), { PULL_TOKEN: TOKEN }, other)) ?? new Response('', { status: 404 })) as typeof fetch;

beforeEach(async () => {
  kept.clear(); got = []; reply = () => new Response('secret answer');
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  kept.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.me.workers.dev/', pullToken: TOKEN, storageKey: 'x' }));
  await Promise.all([db.webhooks, db.webhookSends, db.settings, db.contacts, db.invoices, db.quotes, db.customerTickets].map((t: any) => t.clear()));
});
afterEach(() => vi.unstubAllGlobals());

const customer = (name: string, more: object = {}) => db.contacts.add({ name, company: '', email: 'PRIVATE@x.test', phone: 'PRIVATE', stage: 'Lead', createdAt: '2026-12-01', ...more } as any);
const invoice = (id: string, status = 'sent', more: object = {}) => db.invoices.put({ id, number: `INV-${id}`, customerName: 'Bo', customerEmail: 'PRIVATE@x.test', notes: 'PRIVATE', billingAddress: 'PRIVATE', currency: 'GBP', fxRate: 1, issueDate: '2026-12-01', dueDate: '2099-01-01', lines: [{ description: 'PRIVATE', quantity: 1, unitPrice: 100, vatCode: 'standard' }], payments: status === 'paid' ? [{ id: 'p', date: '2026-12-02', amount: 120, amountGBP: 120, method: 'Cash' }] : [], reminders: [], status, ...more } as any);
const hook = async (events = ALL as any, contactDetails = false) => { const id = await saveWebhook({ name: 'Zap', url: HOOK, events, contactDetails }); await switchHookOn(id); return id; };
const at = (min: number) => new Date(Date.now() + min * 60_000);
const sends = () => db.webhookSends.toArray();

describe('addresses', () => {
  it.each(['http://a.com/x', 'ftp://a.com', 'javascript:alert(1)', 'https://localhost/x', 'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://[::1]/', 'https://10.0.0.1/', 'https://nas.local/', 'https://x.internal', 'https://router', 'https://u:p@a.com/', 'https://a.com:8443/', 'https://relay.me.workers.dev/in/x', 'https://relay.me.workers.dev./out', '', 'x'])('refuses %s', (u) => expect(addressProblem(u, 'relay.me.workers.dev')).toBeTruthy());
  it.each([HOOK, 'https://hook.eu1.make.com/abc', 'https://example.co.uk/hook?x=1'])('takes %s', (u) => expect(addressProblem(u, 'relay.me.workers.dev')).toBeNull());
});

describe('the relay', () => {
  const ask = (body: any, token = TOKEN, method = 'POST') => handleOutRequest(new Request('https://relay.me.workers.dev/out', { method, headers: { Authorization: `Bearer ${token}` }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }), { PULL_TOKEN: TOKEN }, other);
  const ok = { url: HOOK, event: 'invoice.paid', id: crypto.randomUUID(), signature: `t=1,v1=${'a'.repeat(64)}`, body: '{}' };
  it('passes a message on, and tells nobody what the other app said', async () => {
    const r = (await ask(ok))!;
    expect(await r.text()).toBe('{"status":200}');
    expect(got[0]).toMatchObject({ url: HOOK, raw: '{}', redirect: 'manual' });
    expect([...got[0].headers.keys()].sort()).toEqual(['biscuit-delivery', 'biscuit-event', 'biscuit-signature', 'content-type', 'user-agent']);
  });
  it('needs the token, and only sends what looks like a message to somewhere public', async () => {
    expect((await ask(ok, 'wrong'))!.status).toBe(401);
    expect((await ask(ok, TOKEN, 'GET'))!.status).toBe(405);
    for (const bad of ['', 'null', '[]', { ...ok, event: 'x\r\nEvil: 1' }, { ...ok, signature: 'x' }, { ...ok, id: '1' }, { ...ok, body: 5 }, { ...ok, url: 'https://10.0.0.1/' }, { ...ok, url: 'https://relay.me.workers.dev/in/stripe' }]) expect((await ask(bad))!.status, JSON.stringify(bad)).toBe(400);
    expect((await ask({ ...ok, body: 'x'.repeat(70_000) }))!.status).toBe(413);
    expect(got).toHaveLength(0);
  });
  it('leaves other requests alone', async () => expect(await handleOutRequest(new Request('https://r.dev/outside'), { PULL_TOKEN: TOKEN })).toBeNull());
  it('says when nobody answered', async () => { const r = await handleOutRequest(new Request('https://r.dev/out', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(ok) }), { PULL_TOKEN: TOKEN }, (async () => { throw new DOMException('', 'TimeoutError'); }) as any); expect(await r!.json()).toEqual({ status: 0, reason: 'timeout' }); });
});

describe('what’s sent', () => {
  it('only what’s new since it was switched on, once, signed', async () => {
    await customer('Old'); await invoice('1');
    const id = await hook();
    expect(await runWebhooks(at(0), relay)).toBe(0);
    await customer('New'); await invoice('1', 'paid'); await invoice('2');
    expect(await runWebhooks(at(1), relay)).toBe(3);
    expect(await runWebhooks(at(2), relay)).toBe(0);
    expect(got.map((g) => g.body.event).sort()).toEqual(['customer.added', 'invoice.issued', 'invoice.paid']);
    const paid = got.find((g) => g.body.event === 'invoice.paid')!;
    expect(paid.body.data).toMatchObject({ number: 'INV-1', customer_name: 'Bo', total: 120, vat: 20, owed: 0, paid_date: '2026-12-02' });
    expect(paid.headers.get('Biscuit-Delivery')).toBe(paid.body.id);
    expect((await verifySignature((await webhookKey(id))!.secret, paid.raw, paid.headers.get('Biscuit-Signature'))).ok).toBe(true);
  });
  it('keeps private things out, and contact details out unless asked for', async () => {
    const add = async () => { await customer('C'); await invoice(crypto.randomUUID()); await db.customerTickets.add({ id: crypto.randomUUID(), ticketNumber: 'T1', customerName: 'Bo', type: 'General', priority: 'Normal', status: 'Open', description: 'PRIVATE', history: [{ text: 'PRIVATE' }], openedAt: '2026-12-01', updatedAt: '' } as any); };
    const id = await hook(); await add(); await runWebhooks(at(0), relay);
    expect(got).toHaveLength(3); expect(JSON.stringify(got)).not.toContain('PRIVATE');
    await switchHookOff(id); got = [];
    await hook(ALL, true); await add(); await runWebhooks(at(0), relay);
    expect(got.find((g) => g.body.event === 'customer.added')!.body.data).toMatchObject({ email: 'PRIVATE@x.test', phone: 'PRIVATE' });
    expect(JSON.stringify(got.find((g) => g.body.event === 'ticket.opened'))).not.toContain('PRIVATE');
  });
  it('leaves out drafts, voids and invoices moved in from elsewhere', () => {
    const i = (o: object) => ({ id: 'x', number: 'N', currency: 'GBP', fxRate: 1, lines: [], payments: [], ...o }) as any;
    expect(happened(ALL, { contacts: [], quotes: [], tickets: [], invoices: [i({ status: 'draft' }), i({ status: 'void' }), i({ status: 'paid', importedFrom: 'Xero' })] }, '2026-12-27', false)).toEqual([]);
  });
  it('gives quotes their total', () => expect(example('quote.sent', false)).toMatchObject({ number: 'Q-0001', total: 120, vat: 20 }));
  it('has an example of every event with the same fields', () => { for (const e of ALL) { expect(Object.keys(example(e, false)).length, e).toBeGreaterThan(3); expect(JSON.stringify(example(e, false)), e).not.toMatch(/example\.test|01632/); } });
  it('holds back a big batch for a person to decide', async () => {
    const id = await hook(['customer.added']);
    for (let n = 0; n < 26; n++) await customer(`C${n}`);
    expect(await runWebhooks(at(0), relay)).toBe(0); expect(got).toHaveLength(0);
    await settleHeldSends(id, true); expect(await runWebhooks(at(1), relay)).toBe(26);
  });
});

describe('when it goes wrong', () => {
  it('tries again later with the same ID and a fresh signature, then gives up and says why', async () => {
    await hook(['invoice.issued']); await invoice('1'); reply = () => new Response('', { status: 503 });
    let min = 0; for (const wait of [0, 1, 5, 30, 120, 720]) { min += wait + 1; await runWebhooks(at(min), relay); }
    expect(got).toHaveLength(6); expect(new Set(got.map((g) => g.body.id)).size).toBe(1);
    expect((await sends())[0]).toMatchObject({ status: 'failed', result: 'The other app answered 503' });
    await runWebhooks(at(9999), relay); expect(got).toHaveLength(6);
    reply = () => new Response(); await tryAgain((await sends())[0].id); expect(await runWebhooks(at(9999), relay)).toBe(1);
  });
  it('doesn’t keep asking when it’s refused or moved, and switches off when it’s gone', async () => {
    const id = await hook(['invoice.issued']);
    await invoice('1'); reply = () => new Response('', { status: 404 }); await runWebhooks(at(0), relay);
    await invoice('2'); reply = () => new Response(null, { status: 302, headers: { Location: 'https://evil.example' } }); await runWebhooks(at(1), relay);
    expect((await sends()).map((s) => s.status)).toEqual(['failed', 'failed']); expect(got).toHaveLength(2);
    await invoice('3'); reply = () => new Response('', { status: 410 }); await runWebhooks(at(2), relay);
    expect(await db.webhooks.get(id)).toMatchObject({ enabled: false, stopped: expect.stringContaining('closed') });
    expect([verdict(200), verdict(429), verdict(0), verdict(401)]).toEqual(['sent', 'retry', 'retry', 'refused']);
  });
  it('waits, not loses, when the relay is old or missing', async () => {
    await hook(['invoice.issued']); await invoice('1');
    await runWebhooks(at(0), (async () => new Response('{"error":"Not found."}', { status: 404 })) as any);
    expect((await sends())[0]).toMatchObject({ status: 'waiting', result: expect.stringContaining('Deploy it again') });
    await runWebhooks(at(5), (async () => { throw new TypeError('x'); }) as any);
    expect((await sends())[0].status).toBe('waiting');
    expect(await runWebhooks(at(60), relay)).toBe(1);
  });
  it('picks up a message left half sent, and only runs on its own computer', async () => {
    const id = await hook(['invoice.issued']); await invoice('1'); await runWebhooks(at(0), relay);
    await db.webhookSends.toCollection().modify({ status: 'sending', claimedAt: at(0).toISOString() });
    expect(await runWebhooks(at(1), relay)).toBe(0); expect(await runWebhooks(at(5), relay)).toBe(1);
    await db.webhooks.update(id, { deviceId: 'another' }); await invoice('2'); expect(await runWebhooks(at(6), relay)).toBe(0);
  });
  it('a test says what happened', async () => {
    const id = await hook(['invoice.paid']);
    expect(await sendTest(id, undefined, relay)).toBe('The test message arrived.'); expect(got[0].body).toMatchObject({ test: true, event: 'invoice.paid', data: { number: 'INV-0001' } });
    reply = () => new Response('', { status: 500 }); await expect(sendTest(id, undefined, relay)).rejects.toThrow('answered 500');
  });
});

describe('its address and secret', () => {
  it('stay out of backups, and a restore switches it off', async () => {
    const id = await hook(['invoice.issued']); await invoice('1');
    await runWebhooks(at(0), (async () => { throw new TypeError(); }) as any);
    const snap = await buildSnapshot();
    expect(JSON.stringify(snap)).not.toMatch(/hooks\.example\.com|whsec_/);
    await restoreSnapshot(snap);
    expect(await db.webhooks.get(id)).toMatchObject({ enabled: false }); expect((await sends())[0].status).toBe('failed');
    expect((await webhookKey(id))!.url).toBe(HOOK);
    expect(await runWebhooks(at(60), relay)).toBe(0);
  });
  it('a new address gets a new secret; deleting removes both', async () => {
    const id = await saveWebhook({ name: 'a', url: HOOK, events: ['invoice.paid'], contactDetails: false }), a = (await webhookKey(id))!.secret;
    await saveWebhook({ id, name: 'b', url: HOOK, events: ['invoice.paid'], contactDetails: false }); expect((await webhookKey(id))!.secret).toBe(a);
    await saveWebhook({ id, name: 'b', url: `${HOOK}2`, events: ['invoice.paid'], contactDetails: false }); expect((await webhookKey(id))!.secret).not.toBe(a);
    await deleteWebhook(id); expect((await db.settings.get(WEBHOOK_KEYS))!.value).toEqual({});
  });
  it('can’t be changed while it’s on, or saved with nothing to send', async () => {
    const id = await hook(['invoice.paid']);
    await expect(saveWebhook({ id, name: 'x', url: 'https://evil.example/', events: ['invoice.paid'], contactDetails: true })).rejects.toThrow('Switch it off');
    await expect(saveWebhook({ name: 'x', url: HOOK, events: [], contactDetails: false })).rejects.toThrow('at least one');
  });
});
