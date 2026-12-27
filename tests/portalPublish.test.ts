import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { saveInvoiceSettings, loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { handleCustomerRequest, handlePortalRequest } from '../packages/storage/src/portal';
import { checkCustomer, connectPortal, copyFor, giveAccess, keepPortal, loadPortal, portalRun, removeAccess, removeCustomer, REFRESH_MS, switchOffPortal } from '../packages/storage/src/portalClient';
import { buildCopy, MAX_COPY_BYTES } from '../packages/storage/src/portalCopy';
import { linkAddress, newAccessLink } from '../packages/storage/src/portalKeys';
import { cleanCopy, copyHtml } from '../packages/storage/src/portalPage';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { portalObjects, sqlite } from './portalObjects';

const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789', NOW = Date.parse('2026-12-27T15:00:00Z'), DAY = 86_400_000;
const at = new Date(NOW).toISOString();
let objects: ReturnType<typeof portalObjects>, down = false, asked: string[] = [];
const worker = (r: Request) => handlePortalRequest(r, { PUBLISH_TOKEN: TOKEN }, (c, x) => handleCustomerRequest(x, objects.of(c).store));
const via = (async (u: string, i: any) => { asked.push(`${i.method} ${new URL(u).pathname}`); if (down) throw new TypeError('offline'); const { redirect: _, credentials: __, ...rest } = i; return worker(new Request(u, rest)); }) as unknown as typeof fetch;
const store = new Map<string, string>();
const line = (over = {}) => ({ description: 'Boiler service', quantity: 2, unitPrice: 50, vatCode: 'standard', ...over });
const invoice = (over: any = {}) => ({ id: 'i1', number: 'INV-0001', contactId: 1, customerName: 'Pat', customerEmail: 'pat@example.com', issueDate: '2026-12-01', dueDate: '2026-12-15', termsDays: 14, currency: 'GBP', fxRate: 1, lines: [line()], status: 'sent', payments: [], reminders: [], createdAt: at, updatedAt: at, ...over });
const quote = (over: any = {}) => ({ id: 'q1', number: 'Q-0001', version: 1, contactId: 1, customerName: 'Pat', customerEmail: 'pat@example.com', lines: [{ ...line(), discountPct: 10, unitCost: 1.23 }], validUntil: '2027-01-31', depositPct: 25, orderType: 'on_account', status: 'sent', sentAt: at, createdBy: 'Jo', createdAt: at, updatedAt: at, ...over });
const job = (over: any = {}) => ({ id: 'j1', number: 'JOB-1', contactId: 1, customerName: 'Pat', title: 'Fit a tap', address: '1 High Street', date: '2027-01-05', startTime: '09:30', plannedMinutes: 60, status: 'booked', minutes: 0, pricing: 'fixed', materials: [], createdAt: at, updatedAt: at, ...over });
const linkIn = (text: string) => new URL(text.match(/https:\/\/\S+/)![0]).pathname;
/** Uses the link in an email, and gives back a function that opens the page. */
async function signIn(text: string) {
  const r = await worker(new Request(HOST + linkIn(text), { method: 'POST', headers: { origin: HOST } }));
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return async () => { const p = await worker(new Request(`${HOST}/`, { headers: { cookie } })); return { status: p.status, html: await p.text() }; };
}

describe.skipIf(!sqlite)('Biscuit’s side of the customer portal', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    store.clear(); down = false; asked = []; objects = portalObjects();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
    for (const t of db.tables) await t.clear();
    await db.contacts.bulkAdd([{ id: 1, syncId: 's1', accountNumber: 'A1', name: 'Pat Marker', email: 'pat@example.com', stage: 'Sales' }, { id: 2, syncId: 's2', accountNumber: 'A2', name: 'Sam Other', company: 'Other Ltd', email: 'sam@example.com', stage: 'Sales' }] as any);
    const s = await loadInvoiceSettings();
    await saveInvoiceSettings({ ...s, company: { name: 'Acme Plumbing', phone: '01925 000000', email: 'office@acme.test', sortCode: '00-11-22', accountNumber: '12345678' } });
    await db.invoices.bulkAdd([invoice(), invoice({ id: 'i2', number: 'INV-0002', contactId: 2, lines: [line({ description: 'Sam’s secret job' })] })] as any);
    await db.quotes.add(quote() as any);
    await db.jobs.add(job() as any);
    await connectPortal(`${HOST}/`, ` ${TOKEN} `, via);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('gives a customer a page with their own things, and nobody else’s', async () => {
    const m = await giveAccess(1, 'Jo', via);
    expect([m.to, m.text.startsWith('Hello Pat,'), loadPortal()]).toEqual(['pat@example.com', true, { url: HOST, token: TOKEN }]);
    const open = await signIn(m.text), { html } = await open();
    for (const s of ['Acme Plumbing', 'Pat Marker', 'INV-0001', '£120.00', 'due 15 December 2026', 'Q-0001', '(10% off)', '£108.00', 'Valid until 31 January 2027', '5 January 2027, 09:30', 'Fit a tap']) expect(html, s).toContain(s);
    for (const s of ['Sam', 'INV-0002', 'Other Ltd', '12345678', '00-11-22', '1.23', 'High Street']) expect(html, s).not.toContain(s);
    // The secret is only in the email.
    const secret = linkIn(m.text).split('.')[1];
    expect(JSON.stringify([await db.portalAccess.toArray(), [...store]])).not.toContain(secret);
  });

  it('sends only the fields on the list', () => {
    // Every text field is a marker with its own name, so anything that gets out says what it was.
    const mark = (o: any, at: string): any => Array.isArray(o) ? o.map((x) => mark(x, at)) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, mark(v, `${at}.${k}`)])) : typeof o === 'string' ? `<${at}>` : o;
    const contact = { ...mark({ accountNumber: '', name: '', company: '', crn: '', email: '', phone: '', accountManager: '', billingAddress: '', shippingAddress: '', internalNotes: '', notes: '', leadSource: '', paymentMethod: '', customFields: { a: '' } }, 'contact'), id: 1, syncId: 's1' };
    const company = mark({ name: '', address: '', email: '', phone: '', vatNumber: '', companyNumber: '', bankName: '', sortCode: '', accountNumber: '', iban: '', bic: '', footer: '' }, 'company');
    const inv = { ...mark({ id: '', number: '', contactSyncId: '', customerName: '', customerEmail: '', billingAddress: '', notes: '', source: '', importedFrom: '', sentTo: '', lines: [{ description: '' }], payments: [{ id: '', method: '', reference: '' }], reminders: [{ to: '' }], payLink: { id: '', url: '' } }, 'invoice'), contactSyncId: 's1', status: 'sent', issueDate: '2026-12-01', currency: 'GBP', fxRate: 1 };
    const q = { ...mark({ id: '', number: '', customerName: '', customerEmail: '', orderType: '', notes: '', terms: '', createdBy: '', approval: { reasons: [''], note: '', decidedBy: '' }, convertedTo: { ref: '' }, lines: [{ description: '', sku: '', unitCost: 7.77 }] }, 'quote'), contactId: 1, status: 'accepted', sentAt: at, validUntil: '2027-01-31' };
    const j = { ...mark({ id: '', number: '', customerName: '', phone: '', title: '', address: '', details: '', employeeName: '', workDone: '', signature: { name: '', data: '' }, materials: [{ sku: '', description: '' }], quote: { label: '' }, invoiceId: '', equipmentId: '' }, 'job'), contactId: 1, date: '2027-01-05', startTime: '09:30', status: 'done' };
    const sent = JSON.stringify(buildCopy({ contact, company, invoices: [inv], quotes: [q], jobs: [j] } as any, NOW));
    expect([...new Set(sent.match(/<[\w.]+>/g))].sort()).toEqual(['<company.email>', '<company.name>', '<company.phone>', '<contact.company>', '<invoice.lines.description>', '<invoice.number>', '<job.title>', '<quote.lines.description>', '<quote.notes>', '<quote.number>', '<quote.terms>']);
    expect(sent).not.toContain('7.77');
  });

  it('leaves out drafts, void invoices, quotes not sent yet, old settled ones and other customers', async () => {
    const [contact, other] = await db.contacts.toArray(), company = (await loadInvoiceSettings()).company;
    const paid = [{ id: 'p', date: '2024-01-01', amount: 120, amountGBP: 120, method: 'x' }];
    const c = buildCopy({ contact, company, invoices: [
      invoice(), invoice({ number: 'DRAFT', status: 'draft' }), invoice({ number: 'VOID', status: 'void' }), invoice({ number: 'SAM', contactId: 2 }), invoice({ number: 'SAM2', contactId: 1, contactSyncId: other.syncId }),
      invoice({ number: 'OLD-PAID', issueDate: '2024-01-01', status: 'paid', payments: paid }), invoice({ number: 'OLD-OWED', issueDate: '2023-01-01' }), invoice({ number: 'NEW-PAID', status: 'paid', payments: paid }),
    ], quotes: [quote(), ...['draft', 'awaiting_approval', 'approved', 'superseded', 'declined'].map((status) => quote({ number: status, status })), quote({ number: 'SAM', contactId: 2 }), quote({ number: 'UNSENT', sentAt: undefined })],
    jobs: [job(), job({ title: 'Sam', contactId: 2 }), job({ title: 'Ancient', date: '2025-01-01' }), job({ title: 'Called off', date: '2026-12-01', status: 'cancelled' })] } as any, NOW);
    expect([c.invoices.map((i) => i.number), c.quotes.map((q) => q.number), c.visits.map((v) => v.title)]).toEqual([['INV-0001', 'OLD-OWED', 'NEW-PAID'], ['Q-0001'], ['Fit a tap']]);
  });

  it('fits, by leaving out what’s settled and never what’s owed', () => {
    const lines = Array.from({ length: 100 }, () => line({ description: 'é'.repeat(200) }));
    const invoices = Array.from({ length: 60 }, (_, n) => invoice({ id: `i${n}`, number: `N${n}`, lines, ...(n > 2 ? { status: 'paid', payments: [{ id: 'p', date: at, amount: 1e6, amountGBP: 1e6, method: 'x' }] } : {}) }));
    const c = buildCopy({ contact: { id: 1, name: 'Pat' }, company: { name: 'A' }, invoices, quotes: [], jobs: [] } as any, NOW);
    expect(new TextEncoder().encode(JSON.stringify(c)).length).toBeLessThanOrEqual(MAX_COPY_BYTES);
    expect([c.trimmed, c.invoices.slice(0, 3).map((i) => i.number), copyHtml(c, NOW).includes('Some older ones')]).toEqual([true, ['N0', 'N1', 'N2'], true]);
    const long = buildCopy({ contact: { id: 1, name: 'Pat' }, company: { name: 'A' }, invoices: [invoice({ lines: Array(201).fill(line()) })], quotes: [], jobs: [] } as any, NOW);
    expect([long.invoices[0].lines.length, long.invoices[0].net]).toEqual([0, 20100]);
  });

  it('shows hostile text as text, whatever the copy holds', () => {
    const bad = '"><img src=x onerror=alert(1)>';
    const html = copyHtml(cleanCopy({ business: { name: bad, phone: bad, email: bad }, customer: bad, updated: 'x', quotes: [{ number: bad, version: bad, validUntil: bad, lines: [{ what: bad, qty: bad, each: bad, off: bad }], notes: bad, terms: bad }], invoices: [{ number: bad, issued: bad, currency: bad, lines: [{ what: bad }], owed: bad }], visits: [{ date: bad, time: bad, title: bad, status: bad }, null, 5] }), NOW);
    expect(html).not.toContain('<img');
    for (const x of [null, 5, [], { quotes: 'x', invoices: {} }]) expect(() => copyHtml(cleanCopy(x), NOW)).not.toThrow();
  });

  it('sends a fresh copy when something changes, or after 6 hours, and otherwise nothing', async () => {
    const open = await signIn((await giveAccess(1, 'Jo', via)).text);
    expect(await keepPortal(false, via)).toBe(0);
    await db.invoices.update('i1', { payments: [{ id: 'p', date: '2026-12-27', amount: 120, amountGBP: 120, method: 'Bank' }], status: 'paid' });
    expect(await keepPortal(false, via)).toBe(1);
    expect((await open()).html).toContain('Nothing to pay');
    vi.setSystemTime(NOW + REFRESH_MS - 1000); expect(await keepPortal(false, via)).toBe(0);
    vi.setSystemTime(NOW + REFRESH_MS + 1000); expect(await keepPortal(false, via)).toBe(1);
  });

  it('ends access when the customer’s email changes, even if the portal can’t be reached at first', async () => {
    const open = await signIn((await giveAccess(1, 'Jo', via)).text), waiting = await giveAccess(1, 'Jo', via), sam = await signIn((await giveAccess(2, 'Jo', via)).text);
    await db.contacts.update(1, { email: 'thief@evil.test' });
    down = true; await keepPortal(false, via);
    expect([(await db.portalAccess.where('contactId').equals(1).toArray()).map((a) => [a.ended, a.cleared]), portalRun()?.error]).toEqual([[['email', false], ['email', false]], expect.stringContaining('couldn’t reach')]);
    down = false; await keepPortal(false, via);
    expect([(await open()).status, (await worker(new Request(HOST + linkIn(waiting.text)))).status, (await sam()).status]).toEqual([403, 404, 200]);
    // Only a person can let the new address in, and that clears the message.
    const again = await giveAccess(1, 'Jo', via);
    expect([again.to, (await db.portalAccess.where('contactId').equals(1).toArray()).map((a) => a.ended)]).toEqual(['thief@evil.test', [undefined]]);
  });

  it('changing only the capitals in an email is no change', async () => {
    await giveAccess(1, 'Jo', via); await db.contacts.update(1, { email: ' Pat@Example.com ' }); await keepPortal(false, via);
    expect((await db.portalAccess.toArray())[0].ended).toBeUndefined();
  });

  it('ends access when the customer is deleted, but not while a shared record waits for its customer', async () => {
    const open = await signIn((await giveAccess(1, 'Jo', via)).text);
    const [a] = await db.portalAccess.toArray();
    await db.portalAccess.put({ ...a, contactId: undefined }); await keepPortal(true, via);
    expect((await open()).status).toBe(200);
    await db.portalAccess.put(a); await db.contacts.delete(1); await keepPortal(false, via);
    expect([(await open()).status, (await db.portalAccess.get(a.id))!.ended]).toEqual([403, 'gone']);
  });

  it('removes one device, everyone’s for a customer, or the lot', async () => {
    const one = await signIn((await giveAccess(1, 'Jo', via)).text), [first] = await db.portalAccess.toArray(), two = await signIn((await giveAccess(1, 'Jo', via)).text), sam = await signIn((await giveAccess(2, 'Jo', via)).text);
    await removeAccess(first.id, via);
    expect([(await one()).status, (await two()).status]).toEqual([403, 200]);
    down = true; await expect(removeCustomer(1, via)).rejects.toThrow('couldn’t reach');
    expect(await db.portalAccess.where('contactId').equals(1).count()).toBe(1); // still listed, because it still works
    down = false; await removeCustomer(1, via);
    expect([(await two()).status, (await sam()).status]).toEqual([403, 200]);
    await switchOffPortal(via);
    expect([(await sam()).status, await db.portalAccess.count(), loadPortal(), [...objects.all.values()].every((o) => o.tables() === 0)]).toEqual([403, 0, null, true]);
  });

  it('takes the link back if the email doesn’t go, and if the portal fails half-way', async () => {
    const m = await giveAccess(1, 'Jo', via); await m.undo();
    expect([await db.portalAccess.count(), (await worker(new Request(HOST + linkIn(m.text)))).status]).toEqual([0, 404]);
    const half = (async (u: string, i: any) => (u.endsWith('/copy') ? new Response('{"error":"no"}', { status: 500 }) : via(u, i))) as unknown as typeof fetch;
    await expect(giveAccess(1, 'Jo', half)).rejects.toThrow('no');
    expect([await db.portalAccess.count(), [...objects.all.values()].reduce((n, o) => n + o.dump().length, 0)]).toEqual([0, 0]);
  });

  it('points out a device it didn’t make, and never sends it a copy', async () => {
    await giveAccess(1, 'Jo', via);
    const [{ portalId, id }] = await db.portalAccess.toArray(), thief = await newAccessLink(portalId);
    await via(`${HOST}/api/customers/${portalId}/access/${thief.id}`, { method: 'PUT', headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(thief.forPortal) } as any);
    const open = await signIn(linkAddress(HOST, portalId, thief.secret));
    expect((await checkCustomer(portalId, via)).map((x) => x.id)).toEqual([thief.id]);
    asked = []; await keepPortal(true, via);
    expect(asked.filter((a) => a.endsWith('/copy'))).toEqual([`PUT /api/customers/${portalId}/access/${id}/copy`]);
    expect((await open()).html).not.toMatch(/Marker|INV-/);
  });

  it('notices when a device signs out or runs out', async () => {
    await signIn((await giveAccess(1, 'Jo', via)).text);
    const [a] = await db.portalAccess.toArray();
    await checkCustomer(a.portalId, via);
    expect(await db.portalAccess.get(a.id)).toMatchObject({ entered: NOW, seen: NOW });
    vi.setSystemTime(NOW + 31 * DAY); await checkCustomer(a.portalId, via);
    expect((await db.portalAccess.get(a.id))!.ended).toBe('over');
    // Between checks, sending a copy finds out too.
    vi.setSystemTime(NOW); await giveAccess(2, 'Jo', via); await keepPortal(true, via);
    const [b] = await db.portalAccess.where('contactId').equals(2).toArray();
    await objects.of(b.portalId).store.removeAll(); await db.invoices.update('i2', { number: 'INV-0003' }); await keepPortal(false, via);
    expect((await db.portalAccess.get(b.id))!.ended).toBe('over');
  });

  it('holds back while team sync hasn’t caught up, but still removes people', async () => {
    const open = await signIn((await giveAccess(1, 'Jo', via)).text);
    store.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'folder', spaceId: 's', spaceName: 'Team' }));
    await expect(giveAccess(2, 'Jo', via)).rejects.toThrow('hasn’t caught up');
    asked = []; await db.invoices.update('i1', { number: 'INV-STALE' });
    expect([await keepPortal(false, via), asked.some((a) => a.endsWith('/copy'))]).toEqual([0, false]);
    await db.contacts.update(1, { email: 'new@example.com' }); await keepPortal(false, via);
    expect((await open()).status).toBe(403);
  });

  it('won’t connect to something else, and says what’s wrong', async () => {
    await expect(connectPortal('http://portal.test', TOKEN, via)).rejects.toThrow('https');
    await expect(connectPortal('portal', TOKEN, via)).rejects.toThrow('isn’t right');
    await expect(connectPortal(HOST, 'wrong', via)).rejects.toThrow('refused the token');
    await expect(connectPortal(HOST, TOKEN, (async () => new Response('{}')) as any)).rejects.toThrow('isn’t a Biscuit portal');
    await db.contacts.update(1, { email: 'nope' });
    await expect(giveAccess(1, 'Jo', via)).rejects.toThrow('email address');
  });

  it('shares who has access with the team, but not this computer’s notes', () => {
    const spec = SYNCED_TABLES.find((s) => s.table === 'portalAccess')!;
    expect(spec.only!.sort()).toEqual(['by', 'contactId', 'email', 'ended', 'madeAt', 'portalId', 'publicKey', 'updatedAt']);
  });

  it('previews exactly what the customer gets', async () => {
    const open = await signIn((await giveAccess(1, 'Jo', via)).text), mine = copyHtml(await copyFor(1), Date.now());
    expect((await open()).html).toContain(mine.slice(0, mine.indexOf('<footer>')));
  });
});
