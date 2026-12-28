import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = { current: null as any };
vi.mock('../packages/storage/src/microsoftSync', async (real) => ({ ...(await real<object>()), ensureMicrosoftSession: async () => session.current }));
vi.mock('../packages/storage/src/identity', async (real) => ({ ...(await real<object>()), loadIdentity: () => ({ provider: 'microsoft', email: 'me@firm.example', name: 'Sam' }) }));

import { db } from '../packages/storage/src/db';
import { inboxItems, pastWith, sendReply } from '../packages/storage/src/customerInbox';
import { conversation } from '../packages/storage/src/emailHelp';
import { DEVICE_SETTINGS, EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { finishMail, loadMailbox, MAILBOX, neverRead, readMail, readOlder, sameWords, setJoin, startReading, stopReading } from '../packages/storage/src/mailbox';
import { buildMime, sendMail } from '../packages/storage/src/mailer';

const ME = 'me@firm.example', ANN = 'ann@example.com';
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const who = (a: string) => ({ emailAddress: { address: a, name: 'x' } });
type M = { id: string; from?: string; to?: string[]; at?: string; folder?: string; text?: string; subject?: string; thread?: string; ref?: string; isDraft?: boolean; replyTo?: string };
let box: M[] = [], asked: string[] = [], fail: { status: number; after?: string } | null = null, clock = 0;
const graph = (async (u: string, o: any) => {
  const url = decodeURIComponent(String(u)); asked.push(url);
  expect(o.headers.Authorization).toBe('Bearer t'); expect(o.headers.Prefer).toContain('ImmutableId');
  const json = (v: unknown) => new Response(JSON.stringify(v));
  if (fail) return new Response('', { status: fail.status, headers: fail.after ? { 'retry-after': fail.after } : {} });
  const f = /mailFolders\/(\w+)/.exec(url); if (f) return json({ id: f[1] });
  const one = /messages\/([^?]+)\?/.exec(url); if (one) return json({ uniqueBody: { content: box.find((m) => m.id === one[1])!.text ?? 'hello' } });
  const since = /receivedDateTime ge (\S+?)&/.exec(url)?.[1] ?? '', skip = Number(/skip=(\d+)/.exec(url)?.[1] ?? 0);
  const l = box.filter((m) => (m.at ?? ago(5)) >= since);
  return json({ value: l.slice(skip, skip + 3).map((m) => ({ id: m.id, conversationId: m.thread ?? 'c1', internetMessageId: m.ref ?? `<${m.id}@x>`, receivedDateTime: m.at ?? ago(5), isDraft: !!m.isDraft, parentFolderId: m.folder ?? 'inbox', from: who(m.from ?? ANN), toRecipients: (m.to ?? [ME]).map(who), ccRecipients: [], subject: m.subject ?? 'Gates' })), ...(l.length > skip + 3 ? { '@odata.nextLink': `https://graph.microsoft.com/v1.0/me/messages?$filter=receivedDateTime ge ${since}&$skip=${skip + 3}` } : {}) });
}) as unknown as typeof fetch;
const read = () => readMail('Sam', graph, Date.now() + (clock += 1000));
const world = async () => ({ enquiries: await db.enquiries.toArray(), tickets: await db.customerTickets.toArray(), responses: [], invites: [], portal: [], calls: [], contacts: await db.contacts.toArray(), mails: await db.customerMail.toArray(), mailFrom: (await loadMailbox())?.startedAt });
const opened = () => asked.filter((u) => /messages\/[^?]+\?/.test(u)).map((u) => /messages\/([^?]+)/.exec(u)![1]);
const back = async (min: number) => db.settings.put({ key: MAILBOX, value: { ...(await loadMailbox())!, startedAt: ago(min) }, updatedAt: '' });

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear())); box = []; asked = []; fail = null;
  session.current = { accessToken: 't', expiresAt: Date.now() + 1e6, userEmail: ME, inbox: true, mail: true };
  await db.contacts.add({ id: 1, name: 'Ann Lee', company: 'Lee Ltd', email: ANN, phone: '', stage: 'Lead', createdAt: '', updatedAt: '' } as any);
  await startReading(true); await back(60);
});

describe('what gets opened', () => {
  it('opens only customers’ emails, and keeps nothing about the rest', async () => {
    box = [{ id: 'a' }, { id: 'bank', from: 'bank@bank.example' }, { id: 'j', folder: 'junkemail' }, { id: 'x', folder: 'deleteditems' }, { id: 'd', isDraft: true, from: ME, to: [ANN] }, { id: 'me', from: ME, to: ['mum@home.example'], folder: 'sentitems' }, { id: 'b', from: ME, to: [ANN], folder: 'sentitems', at: ago(9) }];
    expect(await read()).toBe(2);
    expect(opened().sort()).toEqual(['a', 'b']);
    expect((await db.customerMail.toArray()).map((m) => [m.id, m.from, m.contactId]).sort()).toEqual([['a', 'them', 1], ['b', 'us', 1]]);
    expect(await read()).toBe(0); expect(opened()).toHaveLength(2);
  });
  it('does nothing unless it’s on, and signed in as the same person with permission', async () => {
    box = [{ id: 'a' }];
    session.current = { ...session.current, userEmail: 'other@firm.example' }; expect(await read()).toBe(0); expect((await loadMailbox())!.error).toMatch(/signed in as other/);
    session.current = { ...session.current, userEmail: ME, inbox: false }; expect(await read()).toBe(0); expect((await loadMailbox())!.error).toMatch(/Allow it again/);
    session.current = null; expect(await read()).toBe(0); expect(asked).toEqual([]);
    session.current = { accessToken: 't', userEmail: ME, inbox: true }; await stopReading(); expect(await read()).toBe(0); expect(asked).toEqual([]);
  });
  it('forgets an address for good, and everything when stopped', async () => {
    box = [{ id: 'a' }]; await read(); await neverRead(ANN.toUpperCase()); expect(await db.customerMail.count()).toBe(0);
    box.push({ id: 'b' }); expect(await read()).toBe(0);
    await expect(readOlder({ id: 1, email: ANN }, 'Sam', graph)).rejects.toThrow();
  });
  it('takes them away when the customer’s deleted or the number is someone else’s now', async () => {
    box = [{ id: 'a' }]; await read(); await db.contacts.update(1, { email: 'bob@example.com' }); await read(); expect(await db.customerMail.count()).toBe(0);
  });
  it('stays out of backups and team sync', () => {
    expect(EXCLUDED_TABLES.has('customerMail')).toBe(true); expect(DEVICE_SETTINGS.has(MAILBOX)).toBe(true);
    expect(SYNCED_TABLES.some((e) => e.table === 'customerMail')).toBe(false);
  });
  it('waits when Outlook says to, says when it’s been refused, and never sends the token elsewhere', async () => {
    fail = { status: 403 }; await read(); expect((await loadMailbox())!.error).toMatch(/Allow it again/);
    fail = null; box = [{ id: 'a' }]; await read(); expect((await loadMailbox())!.error).toBeUndefined();
    const sent: string[] = [];
    await readMail('Sam', (async (u: string, o: any) => { sent.push(String(u)); return /messages\?/.test(String(u)) ? new Response(JSON.stringify({ value: [], '@odata.nextLink': 'https://evil.example/' })) : graph(u, o); }) as any, Date.now() + (clock += 1000));
    expect(sent.some((u) => u.includes('evil'))).toBe(false); expect((await loadMailbox())!.error).toMatch(/couldn’t read/);
    fail = { status: 429, after: '600' }; await read(); const n = asked.length; await read(); expect(asked).toHaveLength(n); clock += 700_000;
  });
});

describe('in the inbox', () => {
  it('shows an email waiting, then answered, then done', async () => {
    box = [{ id: 'a', text: 'Can you do Friday?\n\nOn Mon, Sam wrote:\n> old question?' }]; await read();
    let [i] = inboxItems(await world()); expect([i.kind, i.answered, i.to, i.about]).toEqual(['email', false, ANN, 'Gates']);
    expect(conversation(i, await world())).toMatchObject([{ from: 'them', text: 'Can you do Friday?' }]);
    const send = vi.fn(async () => ({ provider: 'microsoft' }));
    await sendReply(i, { subject: 'Re: Gates', text: 'Friday is fine, see you then.' }, 'Sam', 0, send as any);
    expect(send).toHaveBeenCalledWith({ to: [ANN], subject: 'Re: Gates', text: 'Friday is fine, see you then.', inReplyTo: '<a@x>' });
    [i] = inboxItems(await world()); expect(i.answered).toBe(true); expect((await db.customerMail.toArray()).find((m) => m.from === 'us')!.subject).toBe('Re: Gates');
    // Outlook's own copy takes the place of ours, even if it's started a new conversation.
    box.push({ id: 'b', from: ME, to: [ANN], folder: 'sentitems', at: new Date().toISOString(), text: 'Friday is fine, see you then.\n\nSam\nFirm Ltd', thread: 'c2' }); await read();
    expect((await db.customerMail.toArray()).map((m) => [m.id, m.thread]).sort()).toEqual([['a', 'c1'], ['b', 'c1']]);
    await finishMail(i.id); expect(inboxItems(await world())).toEqual([]);
  });
  it('doesn’t nag about emails from before it started', async () => {
    await back(1); box = [{ id: 'a' }]; await read(); expect(inboxItems(await world())).toEqual([]); expect(pastWith(1, await world())).toHaveLength(1);
  });
  const ask = () => db.enquiries.add({ id: 'e1', formId: 'f', formName: 'Contact us', receivedAt: ago(50), name: 'Ann', answers: [{ key: 'email', label: 'Email', value: ANN }, { key: 'message', label: 'Message', value: 'Do you do gates?' }], marketing: '', contactId: 1, added: false, status: 'new', updatedAt: ago(50), said: [{ id: 's', from: 'us', text: 'Yes we do. What size do you need?', at: ago(40), by: 'Sam' }] } as any);
  it('puts an answer with the enquiry we answered, once', async () => {
    await ask(); box = [{ id: 'a', text: 'About two metres please.' }]; await read();
    let w = await world(), l = inboxItems(w); expect(l.map((i) => [i.key, i.answered])).toEqual([['enquiry:e1', false]]);
    expect(conversation(l[0], w).map((s) => [s.from, s.text]).at(-1)).toEqual(['them', 'About two metres please.']);
    // A second computer, or adding it by hand first, doesn't double it.
    await db.customerMail.clear(); await db.settings.put({ key: MAILBOX, value: { ...(await loadMailbox())!, upTo: ago(60) }, updatedAt: '' }); await read();
    w = await world(); expect(conversation(inboxItems(w)[0], w).filter((s) => /two metres/.test(s.text))).toHaveLength(1);
  });
  it('leaves it on its own if joining is off, or we never answered', async () => {
    await ask(); await setJoin(false); box = [{ id: 'a' }]; await read(); expect(inboxItems(await world()).map((i) => i.kind).sort()).toEqual(['email', 'enquiry']);
    await db.customerMail.clear(); await setJoin(true); await db.enquiries.update('e1', { said: [] } as any); box = [{ id: 'z' }]; await read(); expect(inboxItems(await world()).map((i) => i.kind).sort()).toEqual(['email', 'enquiry']);
  });
});

describe('replying', () => {
  it('carries which email it answers, and can’t be used to add headers', async () => {
    expect(buildMime({ to: [ANN], subject: 'x', text: 'y', inReplyTo: '<a@x>' })).toMatch(/In-Reply-To: <a@x>\r\nReferences: <a@x>\r\n/);
    expect(() => buildMime({ to: [ANN], subject: 'x', text: 'y', inReplyTo: '<a@x>\r\nBcc: z@z.example' } as any)).toThrow();
    const calls: any[] = [], f = (status: number) => (async (u: string, o: any) => { calls.push([o.headers['Content-Type'], o.body]); return new Response('', { status: calls.length === 1 ? status : 202 }); }) as any;
    const m = { to: [ANN], subject: 'x', text: 'y', inReplyTo: '<a@x>' };
    await sendMail(m, f(202)); expect(calls).toHaveLength(1); expect(calls[0][0]).toBe('text/plain'); expect(atob(calls[0][1])).toContain('In-Reply-To: <a@x>');
    // Refused as it is: sent the ordinary way. Anything else might have gone, so it isn't sent again.
    calls.length = 0; await sendMail(m, f(400)); expect(calls.map((c) => c[0])).toEqual(['text/plain', 'application/json']);
    calls.length = 0; await expect(sendMail(m, f(504))).rejects.toThrow(/504/); expect(calls).toHaveLength(1);
    expect(sameWords('ok', 'ok thanks')).toBe(false);
  });
});
