// The customer portal for a business that isn't in the UK, or doesn't keep its books in pounds.
// The set-up is the same as in portalOrderStore.test.ts, except that the portal here forgets whose
// it is before every request: the real one is a separate program with no company of its own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { country, setCountry, setZone, zone, type Where } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { home, setHome } from '../packages/storage/src/homeCurrency';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { handleCustomerRequest, handlePortalRequest } from '../packages/storage/src/portal';
import { connectPortal, copyFor, giveAccess, keepPortal, portalRun } from '../packages/storage/src/portalClient';
import { cleanPlace, placeHere, sayer } from '../packages/storage/src/portalHtml';
import { confirmOrder, lookAt, LookedAt, orderEmail, setOffered, setOrdering } from '../packages/storage/src/portalOrderStore';
import { cleanShop } from '../packages/storage/src/portalOrder';
import { cleanCopy, copyHtml } from '../packages/storage/src/portalPage';
import { lockContract, saveContract } from '../packages/storage/src/contractStore';
import { askToSign, confirmSigned, contractFor, previewSigning } from '../packages/storage/src/portalSigning';
import { collectReplies, quoteFor } from '../packages/storage/src/portalReplies';
import { newPortalId } from '../packages/storage/src/portalKeys';
import { makeCode, setRates, taxRates } from '../packages/storage/src/taxRates';
import { portalObjects, sqlite } from './portalObjects';

const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789', DAY = 86_400_000;
const GST_PST = makeCode('BC', [{ name: 'GST', pct: 5, back: true }, { name: 'PST', pct: 7, back: false }]), GST = makeCode('GST', [{ name: 'GST', pct: 5, back: true }]);
let objects: ReturnType<typeof portalObjects>, old = false, asked: string[] = [];
const store = new Map<string, string>();
const be = (currency: string, where: Where | null, z: string | null) => { setHome(currency); setCountry(where); setZone(z); };
/** The portal, on its own computer: as far as it knows it's in the UK. */
async function worker(r: Request) {
  const was = [home(), country(), zone()] as const, rates = taxRates();
  be('GBP', null, null); setRates({ list: [], usual: null });
  try { return await handlePortalRequest(r, { PUBLISH_TOKEN: TOKEN }, (c, x) => handleCustomerRequest(x, objects.of(c))); } finally { be(...was); setRates(rates); }
}
const via = (async (u: string, i: any) => {
  const { redirect: _, credentials: __, ...rest } = i; asked.push(`${i.method} ${new URL(u).pathname}`);
  const r = await worker(new Request(u, rest));
  if (!old || i.method !== 'GET' || !r.headers.get('content-type')?.includes('json')) return r;
  const told = await r.json(); return Response.json(told.can ? { ...told, can: ['sign', 'order', 'talk'] } : told, { status: r.status });
}) as unknown as typeof fetch;

async function visitor(id = 1) {
  const m = await giveAccess(id, 'Jo', via), link = new URL(m.text.match(/https:\/\/\S+/)![0]).pathname;
  const cookie = ((await worker(new Request(HOST + link, { method: 'POST', headers: { origin: HOST } }))).headers.get('set-cookie') || '').split(';')[0];
  const page = async () => (await (await worker(new Request(`${HOST}/`, { headers: { cookie } }))).text()).replace(/[\u202f\u00a0]/g, ' ');
  const press = async (html: string, action: string, typed: Record<string, string> = {}) => {
    const form = html.split('<form ').find((f) => f.includes(`action="${action}"`))?.split('</form>')[0]; if (!form) throw new Error(`no ${action}`);
    const body = new URLSearchParams([...form.matchAll(/<input[^>]* name="([^"]+)"[^>]*? value="([^"]*)"/g)].map((x) => [x[1], x[2]] as [string, string]).filter(([k]) => !(k in typed))); for (const [k, v] of Object.entries(typed)) body.append(k, v);
    const r = await worker(new Request(HOST + action, { method: 'POST', headers: { cookie, origin: HOST }, body })); return { status: r.status, html: (await r.text()).replace(/[\u202f\u00a0]/g, ' ') };
  };
  return { page, press };
}
const at = (iso: string) => vi.setSystemTime(Date.parse(iso));
const stamp = () => new Date().toISOString();
const line = (over = {}) => ({ description: 'Boiler service', quantity: 2, unitPrice: 50, vatCode: 'exempt', ...over });
const invoice = (over: any = {}) => ({ id: 'i1', number: 'INV-0001', contactId: 1, customerName: 'Pat', customerEmail: 'pat@example.com', issueDate: '2026-12-01', dueDate: '2026-12-27', termsDays: 14, currency: home(), fxRate: 1, lines: [line()], status: 'sent', payments: [], reminders: [], createdAt: stamp(), updatedAt: stamp(), ...over });
const quote = (over: any = {}) => ({ id: 'q1', number: 'Q-0001', version: 1, contactId: 1, customerName: 'Pat', customerEmail: 'pat@example.com', lines: [{ ...line(), discountPct: 0 }], validUntil: '2026-12-27', depositPct: 25, orderType: 'on_account', status: 'sent', sentAt: '2026-12-20T10:00:00Z', createdBy: 'Jo', createdAt: stamp(), updatedAt: stamp(), ...over });
const item = (id: number, sku: string, name: string, over = {}) => ({ id, sku, name, category: 'Shelves', binLocation: 'A1', onHand: 20, reserved: 0, availableToSell: 20, status: 'Healthy', unitPrice: 45, updatedAt: stamp(), ...over });
const connect = () => connectPortal(HOST, TOKEN, via), publish = () => keepPortal(true, via), collect = () => collectReplies(true, via);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T03:00:00Z') }); store.clear(); objects = portalObjects(); old = false; asked = [];
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  for (const t of db.tables) await t.clear();
  await db.contacts.bulkAdd([{ id: 1, syncId: 's1', accountNumber: 'A1', name: 'Pat Marker', company: 'Harbour Café', email: 'pat@example.com', stage: 'Sales', shippingAddress: '1 Quay Street' }] as any);
  const s = await loadInvoiceSettings(); await saveInvoiceSettings({ ...s, company: { name: 'Acme', phone: '(212) 555-0123', email: 'office@acme.test' } });
});
afterEach(() => { setRates({ list: [], usual: null }); be('GBP', null, null); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe.skipIf(!sqlite)('the customer portal outside the UK', () => {
  it('shows an American business’s own money, dates, clock and tax', async () => {
    be('USD', 'US', 'America/New_York'); await connect(); // 10pm on the 27th there, 3am on the 28th in London
    await db.invoices.add(invoice({ payLink: { id: 'plink_1', url: 'https://buy.stripe.com/abcdef12', amount: 100, turn: 0 } }) as any);
    await db.quotes.add(quote() as any);
    await db.jobs.add({ id: 'j1', number: 'J1', contactId: 1, customerName: 'Pat', title: 'Fit a tap', address: 'x', date: '2027-01-05', startTime: '09:30', plannedMinutes: 60, status: 'booked', minutes: 0, pricing: 'fixed', materials: [], createdAt: stamp(), updatedAt: stamp() } as any);
    const html = await (await visitor()).page();
    for (const s of ['<html lang="en-US">', 'Prices are in US Dollars, unless', 'Pay $100.00 by card', 'Valid until December 27, 2026', 'by December 27, 2026', 'January 5, 2027, 9:30 AM', 'Sales tax', 'December 27, 2026 at 10:00 PM Eastern time', 'Yes, go ahead']) expect(html, s).toContain(s);
    // Not in the page's random codes, where three letters turn up by chance about once in 1,700 runs.
    const read = html.replace(/(nonce|value)="[\w-]{20,}"/g, '$1=""');
    for (const s of ['£', 'VAT', '27 December', 'Ran out', 'class="late"']) expect(read, s).not.toContain(s);
  });

  it('takes a yes on the last day where the business is, and not the day after', async () => {
    be('NZD', 'NZ', 'Pacific/Auckland'); at('2026-12-27T10:59:00Z'); await connect(); // 11:59pm on the 27th in Auckland
    await db.quotes.add(quote() as any);
    const p = await visitor(), html = await p.page();
    expect(html).toContain('New Zealand time');
    at('2026-12-27T11:01:00Z'); // the 28th there, still the 27th in London
    expect((await p.press(html, '/answer', { name: 'Pat', say: 'yes' })).status).toBe(409);
    expect(await p.page()).toContain('Ran out on 27 December 2026');
    at('2026-12-27T10:59:30Z'); expect((await p.press(html, '/answer', { name: 'Pat', say: 'yes' })).status).toBe(303);
    await collect(); const [r] = await db.portalReplies.toArray(); expect(r).toMatchObject({ kind: 'yes', quote: { total: 100 } });
    expect(await quoteFor(r)).toMatchObject({ quote: { number: 'Q-0001' } });
  });

  it('takes an order in Canadian dollars, at the business’s own tax, from the list to the email', async () => {
    be('CAD', 'CA', 'America/Vancouver'); setRates({ list: [{ code: GST_PST }, { code: GST }], usual: GST_PST }); await connect();
    await db.inventory.bulkAdd([item(1, 'OAK', 'Oak shelf'), item(2, 'BRK', 'Bracket', { unitPrice: 10.005, vatCode: GST }), item(3, 'BK', 'Book', { unitPrice: 5, vatCode: 'exempt' })] as any);
    const p = await visitor(); for (const n of [1, 2, 3]) await setOffered(n, true);
    await setOrdering(1, true, 'Jo', true, via); await publish();
    const html = await p.page();
    for (const s of ['Prices are in Canadian Dollars (CAD)', '$45.00 each', '$10.005 each', 'plus BC 12%', 'plus GST 5%', 'no tax to add']) expect(html, s).toContain(s);
    const box = (n: string) => html.match(new RegExp(`name="(n\\.[\\w-]{22})"[^>]*aria-label="How many: ${n}"`))![1];
    const check = await p.press(html, '/order/check', { [box('Oak shelf')]: '2', [box('Bracket')]: '1' });
    expect(check.status).toBe(200);
    for (const s of ['Prices are in Canadian Dollars', '<html lang="en-CA">', '$111.31']) expect(check.html, s).toContain(s); // 90 + 10.80, and 10.01 + 0.50
    for (const s of ['£', 'VAT']) expect(html + check.html, s).not.toContain(s);
    // A rate that's changed since is still what they were shown, so the order isn't thrown away.
    setRates({ list: [{ code: GST }], usual: GST });
    expect((await p.press(check.html, '/order')).status).toBe(303); await collect();
    const [r] = await db.portalOrders.toArray(); expect(r).toMatchObject({ state: 'new', shown: { total: 111.31 } });
    expect(await lookAt(r)).toMatchObject({ differs: true });
    setRates({ list: [{ code: GST_PST }, { code: GST }], usual: GST_PST });
    const seen = (await lookAt(r)) as LookedAt; expect([seen.differs, seen.today.total]).toEqual([false, 111.31]);
    await confirmOrder(r.id, { price: 'today', route: 'Invoice Terms', total: seen.today.total }, { id: 1, name: 'Jo', tier: 'Director', department: 'MD', status: 'Active' } as any, 'Jo');
    expect((await orderEmail(r.id))!.text).toContain('$100.01 before tax, $111.31 with tax.');
  });

  it('charges a customer who’s always on another rate that one, when they order too', async () => {
    be('CAD', 'CA', 'America/Toronto'); setRates({ list: [{ code: GST_PST }, { code: GST }], usual: GST_PST }); await connect();
    await db.contacts.update(1, { taxCode: GST } as any); await db.inventory.add(item(1, 'OAK', 'Oak shelf') as any);
    const p = await visitor(); await setOffered(1, true); await setOrdering(1, true, 'Jo', true, via); await publish();
    const html = await p.page(); expect([html.includes('plus GST 5%'), html.includes('BC 12%')]).toEqual([true, false]);
  });

  it('a contract can be signed until the end of its last day where the business is', async () => {
    be('USD', 'US', 'America/Los_Angeles'); at('2026-12-27T20:00:00Z'); await connect();
    const c = await lockContract((await saveContract({ title: 'Boiler care', side: 'customer', contactId: 1, partyName: 'Pat Marker', text: '# Work\nWe look after it for {{value}}.', value: 120, per: 'month', start: '2027-01-02' } as any, 'Jo')).id, 'Acme', 'Jo');
    const p = await visitor(), ask = { who: 'Pat Marker', by: '2026-12-27', code: false, witness: false };
    expect(await previewSigning(c, ask)).toContain('Please sign by December 27, 2026');
    await askToSign(c.id, ask, 'Jo', via); await publish();
    at('2026-12-28T07:59:00Z'); // 11:59pm on the 27th there
    const html = await p.page(); for (const s of ['$120.00 a month', 'January 2, 2027', 'Please sign by December 27, 2026']) expect(html, s).toContain(s);
    expect((await p.press(html, '/sign', { agree: 'on', name: 'Pat Marker', say: 'yes' })).status).toBe(303);
    expect(await p.page()).toContain('You signed this on December 27, 2026 at 11:59 PM Pacific time');
    at('2026-12-28T18:00:00Z'); await collect();
    const [r] = await db.portalReplies.toArray(); expect(await contractFor(r)).toHaveProperty('contract');
    expect((await confirmSigned(r.id, 'Jo')).theirs?.name).toBe('Pat Marker');
  });

  it('sends nothing to a portal that would show pounds', async () => {
    be('EUR', 'IE', 'Europe/Dublin'); old = true;
    await expect(connect()).rejects.toThrow(/older version that only knows pounds/);
    old = false; await connect(); await db.invoices.add(invoice() as any);
    old = true; asked = [];
    await expect(giveAccess(1, 'Jo', via)).rejects.toThrow(/Deploy it again/);
    expect([asked.some((a) => a.startsWith('PUT')), await db.portalAccess.count()]).toEqual([false, 0]);
    old = false; const p = await visitor(); expect(await p.page()).toContain('€100.00');
    old = true; asked = []; await expect(publish()).rejects.toThrow(/older version/);
    expect([asked.some((a) => a.startsWith('PUT')), portalRun()!.error]).toEqual([false, expect.stringMatching(/older version/)]);
    // A UK business in pounds loses nothing by not updating.
    be('GBP', null, null); expect(await publish()).toBe(1);
  });

  it('puts what a supplier was sent on the day it was where the business is', async () => {
    be('AUD', 'AU', 'Australia/Sydney');
    await db.table('procurementVendors').add({ id: 'v1', name: 'Mill', email: 'mill@example.com' });
    await db.table('purchaseOrders').add({ id: 'p1', poNumber: 'PO-1', vendorName: 'Mill', item: 'Oak', quantity: 2, unitPrice: 10, amount: 20, status: 'Sent', createdAt: '2026-12-27T20:00:00Z' });
    const html = copyHtml(cleanCopy(await copyFor('v1')), Date.now());
    for (const s of ['28 December 2026', '$20.00', 'Prices are in Australian Dollars (AUD)', 'Sydney time']) expect(html, s).toContain(s);
  });
});

describe('whose money and clock a page is in', () => {
  it('says nothing for the UK, so nothing about its pages changes', () => {
    expect([placeHere(), cleanCopy({}).place]).toEqual([{}, {}]);
    const s = sayer({}); expect([s.money(1234.5), s.each(0.315), s.date('2026-12-05'), s.clock(Date.parse('2026-07-01T12:00:00Z')), s.time('09:30'), s.Tax, s.whose]).toEqual(['£1,234.50', '£0.315', '5 December 2026', '1 July 2026 at 13:00', '09:30', 'VAT', '']);
  });
  it('takes only what it knows from a copy', () => {
    expect(cleanPlace({ zone: 'Nowhere/<b>', country: '__proto__', currency: '<b>' })).toEqual({});
    expect(cleanPlace({ zone: 'America/Denver', country: 'US', currency: 'USD', more: 1 })).toEqual({ zone: 'America/Denver', country: 'US', currency: 'USD' });
  });
  it('an invoice in another currency keeps its own, and says which dollar', () => {
    const html = copyHtml(cleanCopy({ place: { country: 'US', zone: 'America/New_York', currency: 'USD' }, invoices: [{ number: 'I1', currency: 'CAD', total: 5, owed: 5 }, { number: 'I2', currency: 'bad', total: 7, owed: 7 }] }), Date.now());
    expect([html.includes('CA$5.00'), html.includes('$7.00'), html.includes('£')]).toEqual([true, true, false]);
  });
  it('never offers something at a UK rate from outside the UK, or the other way round', () => {
    const with_ = (vat: string) => ({ items: [{ id: newPortalId(), name: 'Shelf', prices: [[1, 45]], vat, stock: 'in' }] });
    const n = (vat: string, uk: boolean) => cleanShop(with_(vat), uk)!.items.length;
    expect([n('standard', true), n('standard', false), n(GST, false), n(GST, true), n('exempt', false), n('own:<b>|x', false)]).toEqual([1, 0, 1, 0, 1, 0]);
  });
});
