import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { addFile, fetchFile } from '../packages/storage/src/chatFiles';
import { makeDoc } from '../packages/storage/src/chatDocs';
import { saveBot } from '../packages/storage/src/chatBots';
import { saveIdentity } from '../packages/storage/src/identity';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { cleanChannel, forMe, GENERAL, isOutsider, Seen } from '../packages/storage/src/messages';
import { closeChannel, deleteMessage, isMine, linkTo, loadChat, roomFor, sayAs, sayFromOutside, sendMessage } from '../packages/storage/src/messageStore';
import { openOutside, outsideTalks, partyOf } from '../packages/storage/src/outsideChat';
import { handleCustomerRequest, handlePortalRequest } from '../packages/storage/src/portal';
import { connectPortal, copyFor, giveAccess, keepPortal, nudgeFor, portalRun } from '../packages/storage/src/portalClient';
import { collectReplies } from '../packages/storage/src/portalReplies';
import { portalObjects, sqlite } from './portalObjects';

const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789';
let objects: ReturnType<typeof portalObjects>, asked: string[] = [];
const worker = (r: Request) => handlePortalRequest(r, { PUBLISH_TOKEN: TOKEN }, (c, x) => handleCustomerRequest(x, objects.of(c)));
const via = (async (u: string, i: any) => { asked.push(`${i.method} ${new URL(u).pathname.replace(/[\w-]{22}/g, '*')}`); const { redirect: _, credentials: __, ...rest } = i; return worker(new Request(u, rest)); }) as unknown as typeof fetch;
const store = new Map<string, string>();
const person = (id: number, name: string, x: Partial<EmployeeProfile> = {}): EmployeeProfile => ({ id, syncId: `p${id}`, name, email: `${name.split(' ')[0].toLowerCase()}@firm.test`, role: 'Staff', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...x }) as any;
const mia = person(1, 'Mia Boss', { tier: 'Director', department: 'MD' }), sam = person(2, 'Sam Smith');
const as = (p: EmployeeProfile) => saveIdentity({ provider: 'google', email: p.email!, name: p.name, personal: false, role: p.department, roleSource: 'chosen' });
const invoice = (o: any) => ({ issueDate: '2026-12-01', dueDate: '2026-12-15', termsDays: 14, currency: 'GBP', fxRate: 1, lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatCode: 'standard' }], payments: [], status: 'sent', ...o });

async function signIn(text: string) {
  const link = new URL(text.match(/https:\/\/\S+/)![0]).pathname;
  const r = await worker(new Request(HOST + link, { method: 'POST', headers: { origin: HOST } })), cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const get = (path: string) => worker(new Request(HOST + path, { headers: { cookie } }));
  const page = async () => (await get('/')).text();
  const say = async (words: string, file?: File) => {
    const form = new FormData(); form.append('token', (await page()).match(/action="\/talk"[^>]*><input type="hidden" name="token" value="([^"]+)"/)![1]); form.append('text', words); if (file) form.append('file', file);
    return (await worker(new Request(`${HOST}/talk`, { method: 'POST', headers: { cookie, origin: HOST }, body: form }))).status;
  };
  return { get, page, say };
}
const chat = async () => (await loadChat())!;

describe.skipIf(!sqlite)('channels shared with customers and suppliers', () => {
  beforeEach(async () => {
    store.clear(); asked = []; objects = portalObjects();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
    for (const t of db.tables) await t.clear();
    await db.employees.bulkAdd([mia, sam].map((p) => ({ ...p })));
    await db.contacts.bulkAdd([{ id: 1, syncId: 'c1', name: 'Pat Hughes', company: 'Hughes Ltd', email: 'pat@example.com', stage: 'Sales' }, { id: 2, syncId: 'c2', name: 'Other Person', email: 'other@example.com', stage: 'Sales' }] as any);
    await db.table('procurementVendors').bulkAdd([{ id: 'v1', name: 'Bricks & Co', contact: 'Ivy Stone', email: 'ivy@example.com' }, { id: 'v2', name: 'Rival Bricks', contact: 'Al', email: 'al@example.com' }]);
    await db.table('purchaseOrders').bulkAdd([
      { id: 'o1', poNumber: 'PO-1', vendorName: 'Bricks & Co', item: 'Bricks', description: 'Leave at the gate', quantity: 100, unitPrice: 2, amount: 200, status: 'Sent', createdAt: '2026-12-20' },
      { id: 'o2', poNumber: 'PO-2-DRAFT', vendorName: 'Bricks & Co', item: 'Secret plan', description: '', quantity: 1, unitPrice: 1, amount: 1, status: 'Draft', createdAt: '2026-12-21' },
      { id: 'o3', poNumber: 'PO-3-RIVAL', vendorName: 'Rival Bricks', item: 'Cheaper bricks', description: '', quantity: 1, unitPrice: 1, amount: 1, status: 'Sent', createdAt: '2026-12-21' }]);
    await db.invoices.bulkAdd([invoice({ id: 'i1', syncId: 'si1', number: 'INV-1', contactId: 1, customerName: 'Hughes Ltd' }), invoice({ id: 'i2', syncId: 'si2', number: 'INV-2-OTHER', contactId: 2, customerName: 'Other Person' })] as any);
    const s = await loadInvoiceSettings();
    await saveInvoiceSettings({ ...s, company: { ...s.company, name: 'Acme Plumbing', phone: '01925 000000', email: 'office@acme.test' } });
    as(mia); await connectPortal(HOST, TOKEN, via);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('talks both ways with a customer, with files', async () => {
    const room = await openOutside(mia, 1);
    expect(await openOutside(sam, 1)).toBe(room); // one each, whoever starts it
    const plan = await addFile({ name: 'Plan.pdf', type: 'application/pdf', bytes: new TextEncoder().encode('the plan').buffer as ArrayBuffer });
    await sendMessage(mia, room, 'Morning Pat <b>bold</b>', { files: [plan], links: [await linkTo('invoice', 'i1'), await linkTo('invoice', 'i2'), await linkTo('customer', 2)] });
    const m = await giveAccess(1, 'Mia', via), pat = await signIn(m.text), html = await pat.page();
    expect(m.text).toContain('and our messages');
    expect(html).toContain('Morning Pat &lt;b&gt;bold');
    expect(html).toContain('About INV-1<');
    expect(html).not.toMatch(/INV-2-OTHER|Other Person/); // linked by mistake, so it isn't named
    const href = html.match(/href="(\/file\/[^"]+)"/)![1];
    expect(await (await pat.get(href)).text()).toBe('the plan');
    // Back the other way.
    expect(await pat.say('It’s leaking', new File(['a photo'], 'leak.jpg', { type: 'image/jpeg' }))).toBe(303);
    await collectReplies(false, via); await collectReplies(true, via);
    const c = await chat(), theirs = c.messages.filter((x) => isOutsider(x.by));
    expect(theirs.map((x) => [x.text, x.by.name, x.room, x.files![0].name])).toEqual([['It’s leaking', 'Hughes Ltd', room, 'leak.jpg']]);
    expect(new TextDecoder().decode(await fetchFile(theirs[0].files![0]))).toBe('a photo');
    expect([await db.customerTickets.count(), await db.portalReplies.count()]).toEqual([0, 0]);
    // It's on their page after the next run, and nothing's left waiting.
    expect(await keepPortal(false, via)).toBe(1);
    expect(await pat.page()).toMatch(/<b>You<\/b>[\s\S]*It’s leaking/);
    asked = []; expect(await keepPortal(false, via)).toBe(0); expect(asked).toEqual([]);
    // Taking a message down takes it and its file off their page.
    await deleteMessage(mia, c.messages.find((x) => x.text.startsWith('Morning'))!.id);
    await keepPortal(false, via);
    expect([(await pat.page()).includes('Morning'), (await pat.get(href)).status]).toEqual([false, 404]);
    expect(asked).toContain('DELETE /api/customers/*/files/*');
  });

  it('shows a supplier their own orders and nothing else', async () => {
    const room = await openOutside(mia, 'v1');
    await sendMessage(mia, room, 'Can you do Friday?', { links: [await linkTo('purchase', 'o1'), await linkTo('purchase', 'o3')] });
    const m = await giveAccess('v1', 'Mia', via), ivy = await signIn(m.text), html = await ivy.page();
    expect([m.to, m.text.startsWith('Hello Ivy,')]).toEqual(['ivy@example.com', true]);
    for (const s of ['PO-1', 'Bricks', 'Leave at the gate', '£200.00', 'Can you do Friday?', 'About PO-1<']) expect(html, s).toContain(s);
    expect(html).not.toMatch(/DRAFT|Secret plan|RIVAL|Cheaper|Invoices|Visits|INV-/);
    expect(await ivy.say('Friday’s fine')).toBe(303);
    await collectReplies(false, via);
    expect((await chat()).messages.at(-1)).toMatchObject({ text: 'Friday’s fine', by: { name: 'Bricks & Co' }, room });
    expect((await partyOf(room))?.who).toBe('v1');
    // Two suppliers with one name can't be told apart on an order, so neither sees any.
    await db.table('procurementVendors').update('v2', { name: 'bricks & co ' });
    expect((await copyFor('v1')).purchases).toEqual([]);
    // A changed email ends it, as for a customer.
    await db.table('procurementVendors').update('v1', { email: 'new@example.com' }); await keepPortal(false, via);
    expect((await ivy.get('/')).status).toBe(403);
  });

  it('keeps everything automatic, and everything internal, out of it', async () => {
    const room = await openOutside(mia, 1), by = { id: 'p1', name: 'Mia Boss' };
    await expect(sayAs({ id: 'biscuit', name: 'Biscuit' }, room, 'You owe us £900', 'auto-1')).rejects.toThrow('can’t write to customers');
    await expect(saveBot(by, { name: 'Bot', room })).rejects.toThrow('customer or supplier');
    await expect(makeDoc(by, await roomFor(room), 'Notes')).rejects.toThrow('inside the team');
    for (const o of [{ call: 'x' }, { doc: 'x' }, { replyTo: 'x' }]) await expect(sendMessage(mia, room, 'x', o)).rejects.toThrow('share with a customer');
    // Nor can someone outside be made to speak anywhere else.
    await expect(sayFromOutside({ id: 'out:c1', name: 'Pat' }, GENERAL, 'x', 'z1', new Date().toISOString())).rejects.toThrow('isn’t shared');
    await expect(sayFromOutside(by, room, 'x', 'z2', new Date().toISOString())).rejects.toThrow('isn’t shared');
    // A colleague's older or altered record can't turn it into one that looks ordinary.
    expect(cleanChannel({ id: 'x', name: 'Hughes', createdAt: '', outside: { kind: 'nope', id: 'c1', name: 'x' } })).toBeNull();
    // What isn't about them isn't on their page: other channels, and reactions.
    await sendMessage(mia, GENERAL, 'Hughes always pays late');
    expect(JSON.stringify(await copyFor(1))).not.toContain('pays late');
  });

  it('when it’s closed, it leaves their page and what they send is a ticket', async () => {
    const room = await openOutside(mia, 1); await sendMessage(mia, room, 'Hello');
    const pat = await signIn((await giveAccess(1, 'Mia', via)).text);
    expect(await pat.say('Sent just before you closed it', new File(['x'], 'x.txt'))).toBe(303);
    await closeChannel(mia, room, true); await keepPortal(false, via); await collectReplies(false, via);
    expect([(await pat.page()).includes('Hello'), (await pat.page()).includes('action="/talk"')]).toEqual([false, false]);
    expect((await db.customerTickets.toArray()).map((t) => t.description)).toEqual(['Sent just before you closed it\n\n(They also sent a file, x.txt. The channel you share is closed, so it wasn’t kept.)']);
    expect(await openOutside(mia, 1)).toBe(room);
  });

  it('isn’t lost to a colleague whose Biscuit is older', async () => {
    const room = await openOutside(mia, 1), pat = await signIn((await giveAccess(1, 'Mia', via)).text), [{ portalId }] = await db.portalAccess.toArray();
    expect(await pat.say('Don’t lose this')).toBe(303);
    // What it did before channels: collect everything, and delete what it didn't recognise.
    const api = async (method: string, path: string) => (await worker(new Request(`${HOST}/api/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}` } }))).json() as Promise<any>;
    for (const x of (await api('GET', `customers/${portalId}/sends`)).sends) await api('DELETE', `customers/${portalId}/sends/${x.id}`);
    for (const i of (await api('GET', 'inbox')).items) if (i.kind === 'ring') await api('DELETE', `inbox/${i.id}`);
    await collectReplies(false, via);
    expect((await chat()).messages.map((m) => [m.room, m.text])).toEqual([[room, 'Don’t lose this']]);
    expect([(await api('GET', `customers/${portalId}/talks`)).sends, (await api('GET', 'inbox')).items]).toEqual([[], []]);
  });

  it('is for whoever’s been talking to them, and counts as waiting until it’s answered', async () => {
    const room = await openOutside(mia, 1), at = new Date(Date.now() + 5).toISOString(), seen: Seen = { since: '2026-01-01', rooms: {}, ids: [] };
    await sayFromOutside({ id: 'out:c1', name: 'Hughes Ltd' }, room, 'Anyone there?', 'q1', at);
    const c = await chat();
    expect([forMe(c.messages, c.rooms, seen, isMine(mia)).map((x) => x.why), forMe(c.messages, c.rooms.map((r) => ({ ...r, mine: false })), seen, isMine(sam))]).toEqual([['outside'], []]);
    expect(await outsideTalks()).toMatchObject([{ room, name: 'Hughes Ltd', contactId: 1, text: 'Anyone there?', answered: false }]);
    await new Promise((r) => setTimeout(r, 10)); await sendMessage(sam, room, 'Yes, hello');
    expect((await outsideTalks())[0].answered).toBe(true);
    // Staff can't put words in their mouth, or take them down unless they manage people.
    await expect(deleteMessage(sam, 'q1')).rejects.toThrow('Only whoever wrote');
    await deleteMessage(mia, 'q1');
  });

  it('waits for a colleague’s file, then sends the page again', async () => {
    const room = await openOutside(mia, 1), f = await addFile({ name: 'big.txt', type: 'text/plain', bytes: new TextEncoder().encode('here now').buffer as ArrayBuffer });
    await sendMessage(mia, room, '', { files: [f] });
    const kept = (await db.chatFiles.get(f.id))!; await db.chatFiles.delete(f.id);
    const pat = await signIn((await giveAccess(1, 'Mia', via)).text), href = (await pat.page()).match(/href="(\/file\/[^"]+)"/)![1];
    expect((await pat.get(href)).status).toBe(404);
    expect(await keepPortal(false, via)).toBe(0);
    await db.chatFiles.put(kept);
    expect(await keepPortal(false, via)).toBe(1);
    expect(await (await pat.get(href)).text()).toBe('here now');
  });

  it('says there’s something waiting without saying what', async () => {
    const room = await openOutside(mia, 1); await sendMessage(mia, room, 'PRIVATE WORDS');
    await expect(nudgeFor(1)).rejects.toThrow('Give them access');
    await giveAccess(1, 'Mia', via);
    const n = await nudgeFor(1);
    expect([n.to, n.text.includes('PRIVATE'), n.text.includes('/in/'), n.text.includes(`${HOST}/\n`)]).toEqual(['pat@example.com', false, false, true]);
  });

  it('says so when the portal is too old', async () => {
    await openOutside(mia, 1);
    const old = (async (u: string, i: any) => (/\/files$/.test(u) ? new Response('{"error":"Not found."}', { status: 404 }) : via(u, i))) as any;
    await expect(giveAccess(1, 'Mia', old)).rejects.toThrow('Deploy it again');
    expect([await db.portalAccess.count(), portalRun()?.error ?? null]).toEqual([0, portalRun()?.error ?? null]);
  });
});
