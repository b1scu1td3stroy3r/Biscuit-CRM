import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveStructure, loadStructure } from '../packages/storage/src/approvals';
import { inboxItems } from '../packages/storage/src/customerInbox';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { invoiceOrder } from '../packages/storage/src/quoteStore';
import { handleCustomerRequest, handlePortalRequest } from '../packages/storage/src/portal';
import { connectPortal, copyFor, giveAccess, keepPortal, STOCK_MS, withActs } from '../packages/storage/src/portalClient';
import { confirmOrder, Confirming, declineOrder, lookAt, LookedAt, orderEmail, readRequest, setOffered, setOrdering } from '../packages/storage/src/portalOrderStore';
import { newPortalId } from '../packages/storage/src/portalKeys';
import { orderReference } from '../packages/storage/src/portalOrder';
import { offerProblem, ordersFor, pricesFor, shopFor, stockWord } from '../packages/storage/src/portalShop';
import { collectReplies } from '../packages/storage/src/portalReplies';
import { cancelOrder } from '../packages/storage/src/stockStore';
import { mergeCustomer } from '../packages/storage/src/sync/customerMerge';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { portalObjects, sqlite } from './portalObjects';

const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789', NOW = Date.parse('2026-12-28T10:00:00Z'), DAY = 86_400_000, at = new Date(NOW).toISOString();
let objects: ReturnType<typeof portalObjects>, old = false;
const worker = (r: Request) => handlePortalRequest(r, { PUBLISH_TOKEN: TOKEN }, (c, x) => handleCustomerRequest(x, objects.of(c)));
const via = (async (u: string, i: any) => {
  const { redirect: _, credentials: __, ...rest } = i;
  if (old && /\/orders/.test(u)) return new Response('{"error":"Not found."}', { status: 404 });
  const r = await worker(new Request(u, rest)); if (!old || i.method !== 'GET') return r;
  const told = await r.json(); return new Response(JSON.stringify({ ...told, ...(told.can ? { can: ['sign'] } : {}) }), { status: r.status });
}) as unknown as typeof fetch;
const store = new Map<string, string>();
const item = (id: number, sku: string, name: string, over = {}) => ({ id, sku, name, category: 'Shelves', binLocation: 'A1', onHand: 20, reserved: 0, availableToSell: 20, status: 'Healthy', unitPrice: 45, unitCost: 11.11, vatCode: 'standard', updatedAt: at, ...over });
const rule = (over = {}) => ({ id: 'r1', name: 'Difficult customer', what: { kind: 'item', sku: 'OAK-SKU-1' }, contactIds: [1], breaks: [{ from: 1, kind: 'price', amount: 40 }, { from: 10, kind: 'price', amount: 35 }], createdAt: at, updatedAt: at, ...over });
const BOSS = { id: 1, name: 'Jo', tier: 'Director', department: 'MD', status: 'Active' } as any, REP = { id: 2, name: 'Al', tier: 'Staff', department: 'Sales', status: 'Active' } as any;

async function shopper(id = 1) {
  const m = await giveAccess(id, 'Jo', via), link = new URL(m.text.match(/https:\/\/\S+/)![0]).pathname;
  const cookie = ((await worker(new Request(HOST + link, { method: 'POST', headers: { origin: HOST } }))).headers.get('set-cookie') || '').split(';')[0];
  const home = async () => (await worker(new Request(`${HOST}/`, { headers: { cookie } }))).text();
  const press = async (html: string, action: string, typed: Record<string, string> = {}) => {
    const form = html.split('<form ').find((f) => f.includes(`action="${action}"`))?.split('</form>')[0]; if (!form) throw new Error(`no ${action}`);
    const body = new URLSearchParams([...form.matchAll(/<input[^>]* name="([^"]+)"[^>]*? value="([^"]*)"/g)].map((x) => [x[1], x[2]] as [string, string]).filter(([k]) => !(k in typed))); for (const [k, v] of Object.entries(typed)) body.append(k, v);
    const r = await worker(new Request(HOST + action, { method: 'POST', headers: { cookie, origin: HOST }, body })); return { status: r.status, html: await r.text() };
  };
  const box = (html: string, name: string) => html.match(new RegExp(`name="(n\\.[\\w-]{22})"[^>]*aria-label="How many: ${name}"`))?.[1] ?? '';
  const order = async (what: Record<string, number>, typed = {}) => { const h = await home(), c = await press(h, '/order/check', Object.fromEntries(Object.entries(what).map(([n, q]) => [box(h, n), String(q)]))); expect(c.status).toBe(200); expect((await press(c.html, '/order', typed)).status).toBe(303); };
  return { home, press, box, order };
}
const publish = () => keepPortal(true, via), collect = () => collectReplies(true, via), waiting = () => db.portalOrders.where('state').equals('new').toArray(), orders = () => db.table('dispatchOrders').toArray() as Promise<any[]>;
const look = async (id: string) => { const l = await lookAt((await db.portalOrders.get(id))!); if ('problem' in l) throw new Error(l.problem); return l as LookedAt; };
const yes = async (id: string, over: Partial<Confirming> = {}, me: any = BOSS) => { const price = over.price ?? 'today'; return confirmOrder(id, { price, route: 'Invoice Terms', total: (await look(id))[price].total, ...over }, me, me?.name ?? 'Jo'); };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW }); store.clear(); objects = portalObjects(); old = false;
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  for (const t of db.tables) await t.clear();
  await db.contacts.bulkAdd([{ id: 1, syncId: 's1', accountNumber: 'A1', name: 'Pat Marker', company: 'Harbour Café', email: 'pat@example.com', stage: 'Sales', shippingAddress: '1 Quay Street', billingAddress: '9 Bill Road' }, { id: 2, syncId: 's2', accountNumber: 'A2', name: 'Sam Other', email: 'sam@example.com', stage: 'Sales', shippingAddress: '2 Other Road' }] as any);
  await db.employees.bulkAdd([BOSS, REP]);
  await db.inventory.bulkAdd([item(1, 'OAK-SKU-1', 'Oak shelf'), item(2, 'BRK', 'Bracket', { unitPrice: 6.5, vatCode: 'zero', onHand: 3 }), item(3, 'SECRET-SKU', 'Not for sale')] as any);
  await db.priceRules.add(rule() as any);
  const s = await loadInvoiceSettings(); await saveInvoiceSettings({ ...s, company: { name: 'Acme Joinery', phone: '01632 960000', email: 'office@acme.test', vatNumber: 'GB123' } });
  await saveStructure({ ...(await loadStructure()), rules: [{ kind: 'quote_discount', threshold: 15, rank: 3 }], deliveryNote: 'Fridays only' });
  if (sqlite) await connectPortal(HOST, TOKEN, via);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
/** Pat can order the shelf and the bracket. */
const ready = async () => { const p = await shopper(); await setOffered(1, true); await setOffered(2, true); await setOrdering(1, true, 'Jo', true, via); await publish(); return p; };

describe.skipIf(!sqlite)('orders from the customer portal', () => {
  it('goes from the list to a sales order, reserved stock, an invoice and their page', async () => {
    const p = await ready(), html = await p.home();
    for (const s of ['Oak shelf', '£40.00 each', '£35.00 each for 10 or more', 'Only a few left', 'Fridays only']) expect(html, s).toContain(s);
    for (const s of ['Not for sale', 'SECRET', 'OAK-SKU-1', 'Difficult', '£45', '11.11', 'Bill Road']) expect(html, s).not.toContain(s);
    await p.order({ 'Oak shelf': 10, Bracket: 5 }, { po: 'PO7', note: 'Ring <b>first</b>' }); await collect();
    const [r] = await waiting(); expect(r).toMatchObject({ contactId: 1, po: 'PO7', note: 'Ring <b>first</b>', email: 'pat@example.com', shown: { net: 382.5, vat: 70, total: 452.5 } });
    expect(inboxItems({ enquiries: [], tickets: [], responses: [], invites: [], portal: [], orders: [r], contacts: await db.contacts.toArray() })).toMatchObject([{ key: `order:${r.id}`, name: 'Harbour Café', about: 'Wants to order 2 things' }]);
    const l = await look(r.id); expect(l).toMatchObject({ differs: false, hold: null, warn: [], today: { net: 382.5, total: 452.5 } }); expect(l.lines.map((x) => [x.name, x.short])).toEqual([['Oak shelf', 0], ['Bracket', 2]]);
    expect((await orders()).length).toBe(0); // nothing until a person agrees
    const done = await yes(r.id); expect(done.shortfalls).toMatchObject([{ name: 'Bracket', short: 2 }]);
    const [o] = await orders(), ref = orderReference(r.id);
    expect(o).toMatchObject({ orderNumber: `ORD-${ref.replace('-', '')}`, portalOrderId: r.id, customerPo: 'PO7', contactId: 1, destination: '1 Quay Street', paymentRoute: 'Invoice Terms', lineValues: [{ name: 'Oak shelf', quantity: 10, unitPrice: 35, vatCode: 'standard' }, { name: 'Bracket', quantity: 5, unitPrice: 6.5, vatCode: 'zero' }] });
    expect(JSON.stringify(o)).not.toContain('first'); // pickers don't see the note
    expect((await db.inventory.toArray()).map((i) => i.reserved)).toEqual([10, 3, 0]);
    const m = (await orderEmail(r.id))!; expect(m.to).toBe('pat@example.com'); for (const s of [ref, 'PO7', '10 × Oak shelf, £35.00 each', '£452.50 with VAT', 'If you didn’t order this']) expect(m.text, s).toContain(s);
    await publish(); let now = await p.home(); expect([now.includes('It isn’t agreed until'), now.includes('Being prepared'), now.includes(`Your reference ${ref}`), now.includes('Order again')]).toEqual([false, true, true, true]);
    await db.table('dispatchOrders').update(o.id, { status: 'Dispatched', carrier: 'DPD', trackingCode: 'T1', dispatchedAt: at }); await publish(); now = await p.home(); expect(now).toContain('Sent with DPD. Tracking number T1');
    expect(await invoiceOrder(o.id)).toMatchObject({ notes: `Order ${o.orderNumber}. Your order number: PO7.`, contactId: 1 });
    await expect(yes(r.id)).rejects.toThrow('already dealt with');
  });
  it('one order, however many people press Confirm', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting(), total = (await look(r.id)).today.total, go = () => confirmOrder(r.id, { price: 'today', route: 'Invoice Terms', total }, BOSS, 'Jo');
    const all = await Promise.allSettled([go(), go(), go()]); expect(all.filter((x) => x.status === 'fulfilled').length).toBe(1); expect([(await orders()).length, (await db.inventory.get(1))!.reserved]).toEqual([1, 2]);
    // Even if the note that it's done was lost, the order itself stops a second.
    await db.portalOrders.update(r.id, { state: 'new' }); await expect(go()).rejects.toThrow('already confirmed'); expect((await db.inventory.get(1))!.reserved).toBe(2);
  });
  it('won’t confirm one a colleague turns down at the last moment', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting(), total = (await look(r.id)).today.total;
    // After every check on the way in, just before the order is saved.
    let reads = 0; const spy = vi.spyOn(db.employees, 'toArray').mockImplementation((async () => { reads++; await db.portalOrders.update(r.id, { state: 'declined', why: 'no' }); return [BOSS, REP]; }) as any);
    await db.priceRules.clear(); await db.inventory.update(1, { unitPrice: 60 }); await expect(confirmOrder(r.id, { price: 'shown', route: 'Invoice Terms', total }, BOSS, 'Jo')).rejects.toThrow('already dealt with');
    spy.mockRestore(); expect([reads > 0, (await orders()).length, (await db.inventory.get(1))!.reserved]).toEqual([true, 0, 0]);
  });
  it('drops an order from access that ended because their email changed, even if the portal hasn’t heard', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 1 }); await db.portalAccess.toCollection().modify({ ended: 'email', cleared: false }); await collect(); expect(await db.portalOrders.count()).toBe(0);
  });
  it('asks if one person lets them order while another changes where it goes', () => {
    const was = { name: 'Pat', shippingAddress: 'A' }, v = (o: object) => ({ deleted: false, data: { ...was, ...o } });
    expect(mergeCustomer(was, [v({ ordering: { by: 'Jo', at } }), v({ shippingAddress: 'B', addressChangedOn: '2026-12-28' })])).toBeNull(); expect(mergeCustomer(was, [v({ phone: '1' }), v({ shippingAddress: 'B', addressChangedOn: '2026-12-28' })])).toMatchObject({ phone: '1', shippingAddress: 'B', addressChangedOn: '2026-12-28' });
  });
  it('shows both prices when one has changed, and charges the one a person chooses', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting();
    await db.priceRules.update('r1', { breaks: [{ from: 1, kind: 'price', amount: 44 }] }); const l = await look(r.id); expect([l.differs, l.shown.total, l.today.total]).toEqual([true, 96, 105.6]);
    // Someone was looking at the old figure.
    await expect(yes(r.id, { price: 'today', total: 96 })).rejects.toThrow('price has just changed'); expect((await orders()).length).toBe(0);
    await yes(r.id, { price: 'shown' }); expect((await orders())[0].lineValues[0].unitPrice).toBe(40); expect((await orderEmail(r.id))!.text).not.toContain('different');
    await p.order({ 'Oak shelf': 2 }); await collect(); const [r2] = await waiting(); await yes(r2.id); expect((await orderEmail(r2.id))!.text).toContain('£105.60 with VAT. That’s different from the £96.00 you were shown.');
  });
  it('always charges today’s VAT rate', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 1 }); await collect(); const [r] = await waiting(); await db.inventory.update(1, { vatCode: 'reduced' });
    const l = await look(r.id); expect([l.differs, l.shown.total, l.today.total]).toEqual([true, 42, 42]); await yes(r.id, { price: 'shown' }); expect((await orders())[0].lineValues[0].vatCode).toBe('reduced');
  });
  it('holds a rep to their limits, and won’t let a shown price round them', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting();
    await db.priceRules.clear(); await db.inventory.update(1, { unitPrice: 60 }); // shown £40, now £60
    await expect(yes(r.id, { price: 'shown' }, REP)).rejects.toThrow('someone senior'); await expect(yes(r.id, { price: 'shown' }, null)).rejects.toThrow('someone senior'); expect([(await orders()).length, (await waiting()).length]).toEqual([0, 1]);
    await yes(r.id, { price: 'today' }, REP); expect((await orders())[0].lineValues[0].unitPrice).toBe(60);
  });
  it('won’t put it on account for someone on hold, and doesn’t tell them', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting(); await db.contacts.update(1, { creditLimit: 50 } as any); await publish();
    expect((await look(r.id)).hold).toContain('limit'); await expect(yes(r.id)).rejects.toThrow('credit hold'); expect([(await waiting()).length, (await db.inventory.get(1))!.reserved, /credit hold|limit/i.test(await p.home())]).toEqual([1, 0, false]);
    await yes(r.id, { route: 'Immediate Card' }); expect((await orders())[0].paymentRoute).toBe('Immediate Card');
  });
  it('says no with a reason, which they see', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting();
    await expect(declineOrder(r.id, '  ', 'Jo')).rejects.toThrow('Say why'); await declineOrder(r.id, 'We’ve <stopped> making it', 'Jo'); await expect(yes(r.id)).rejects.toThrow('already'); await publish();
    const h = await p.home(); expect([h.includes('Not accepted'), h.includes('We’ve &lt;stopped&gt; making it'), h.includes('isn’t agreed until')]).toEqual([true, true, false]);
    expect((await orderEmail(r.id))!.text).toContain('We’ve <stopped> making it');
  });
  it('warns about what a fraud would look like', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting(), warns = async () => (await look(r.id)).warn.join(' | '); expect(await warns()).toBe('');
    await db.contacts.update(1, { shippingAddress: '1  Quay Street,' }); expect(await warns()).toBe(''); // the same place
    await db.contacts.update(1, { shippingAddress: 'Unit 9, Elsewhere' }); expect(await warns()).toContain('address was changed in the last 14 days');
    vi.setSystemTime(NOW + 14 * DAY); expect(await warns()).toContain('address was changed'); vi.setSystemTime(NOW + 15 * DAY); expect(await warns()).toBe(''); vi.setSystemTime(NOW);
    await db.contacts.update(1, { email: 'new@example.com' }); expect(await warns()).toContain('email address has changed'); await db.contacts.update(1, { email: 'pat@example.com' });
    await p.order({ 'Oak shelf': 2 }); await collect(); expect(await warns()).toContain('exactly the same order');
    await setOffered(1, false); await setOrdering(1, false, 'Jo'); const w = await warns(); expect(w).toContain('isn’t on the list'); expect(w).toContain('switched off');
    await db.contacts.update(1, { shippingAddress: '' }); expect(await lookAt(r)).toEqual({ problem: expect.stringContaining('no delivery address') });
    await db.contacts.update(1, { shippingAddress: 'x' }); await db.inventory.delete(1); expect(await lookAt(r)).toEqual({ problem: expect.stringContaining('isn’t in your stock') });
  });
  it('switched off, or their email changed, while an order waits', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 1 }); await setOrdering(1, false, 'Jo'); await publish(); expect(await p.home()).not.toContain('action="/order/check"'); await collect(); expect((await waiting()).length).toBe(1);
    await db.portalOrders.clear(); await setOrdering(1, true, 'Jo', true, via); await publish(); await p.order({ 'Oak shelf': 1 }); await db.contacts.update(1, { email: 'new@example.com' }); await publish(); await collect(); expect((await waiting()).length).toBe(0);
  });
  it('two orders for the last one: the first confirmed gets it', async () => {
    await db.inventory.update(1, { onHand: 1 }); const p = await ready(), q = await shopper(2); await setOrdering(2, true, 'Jo', true, via); await publish(); await p.order({ 'Oak shelf': 1 }); await q.order({ 'Oak shelf': 1 }); await collect();
    const [a, b] = await waiting(); expect((await yes(b.id)).shortfalls).toEqual([]); expect((await look(a.id)).lines[0].short).toBe(1); expect((await yes(a.id)).shortfalls).toMatchObject([{ short: 1 }]);
  });
  it('can only be switched on for a business, with somewhere to send it, on a portal that knows how', async () => {
    await expect(setOrdering(1, true, 'Jo', true, via)).rejects.toThrow('access to the portal first'); await shopper(); await expect(setOrdering(1, true, 'Jo', false, via)).rejects.toThrow('buy as a business');
    await db.contacts.update(1, { shippingAddress: ' ' }); await expect(setOrdering(1, true, 'Jo', true, via)).rejects.toThrow('delivery address'); await db.contacts.update(1, { shippingAddress: 'x' });
    old = true; await expect(setOrdering(1, true, 'Jo', true, via)).rejects.toThrow('older version'); await collect(); // and looking for orders there doesn't stop messages
    old = false; await setOrdering(1, true, 'Jo', true, via); expect((await db.contacts.get(1))!.ordering).toMatchObject({ by: 'Jo' });
  });
  it('names items differently for each customer, and keeps those names when prices change', async () => {
    await ready(); await shopper(2); await setOrdering(2, true, 'Jo', true, via); const ids = async (c: number, portal: string) => (await withActs(await copyFor(c), portal, 'k')).shop!.items.map((i) => i.id), a = await ids(1, 'p'), b = await ids(2, 'q');
    expect(a.some((x) => b.includes(x))).toBe(false); const keys = (await db.inventory.toArray()).map((i) => i.orderKey); for (const id of [...a, ...b]) expect(keys).not.toContain(id);
    await db.inventory.update(1, { unitPrice: 99, sku: 'OAK-SKU-2' }); expect((await ids(1, 'p')).sort()).toEqual([...a].sort()); await setOffered(1, false); await setOffered(1, true); expect((await ids(1, 'p')).sort()).toEqual([...a].sort());
  });
  it('sends stock words at most every 15 minutes, and a price straight away', async () => {
    await ready(); const go = () => keepPortal(false, via); expect(await go()).toBe(0);
    await db.inventory.update(1, { onHand: 0 }); vi.setSystemTime(NOW + STOCK_MS - 1000); expect(await go()).toBe(0); vi.setSystemTime(NOW + STOCK_MS); expect(await go()).toBe(1);
    await db.priceRules.update('r1', { breaks: [{ from: 1, kind: 'price', amount: 39 }] }); expect(await go()).toBe(1); expect(await go()).toBe(0);
    await db.inventory.update(3, { onHand: 0 }); vi.setSystemTime(NOW + 3 * STOCK_MS); expect(await go()).toBe(0); // not on the list
  });
  it('works nothing out for a customer who’s never been able to order', async () => { await shopper(); await db.table('dispatchOrders').add({ id: 'd', orderNumber: 'ORD-X', contactId: 1, status: 'Dispatched', recordedAt: at, items: [] }); const c = await copyFor(1); expect([c.shop, c.orders]).toEqual([null, []]); });
});

describe('what goes in the portal about ordering', () => {
  const base = async () => ({ contact: (await db.contacts.get(1))!, company: (await loadInvoiceSettings()).company, book: { items: await db.inventory.toArray(), rules: await db.priceRules.toArray(), bundles: [] } });
  it('has nothing in it that nobody named', async () => {
    const mark = (o: any, p: string): any => Array.isArray(o) ? o.map((x) => mark(x, p)) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, mark(v, `${p}.${k}`)])) : typeof o === 'string' ? `<${p}>` : o;
    const contact = { ...mark({ name: '', notes: '', internalNotes: '', billingAddress: '', shippingAddress: '', creditHold: '', ordering: { by: '', at: '' }, addressChangedOn: '' }, 'contact'), id: 1 };
    const i = { ...mark({ sku: '', name: '', category: '', binLocation: '', preferredVendor: '', barcode: '', customFields: { a: '' } }, 'item'), offered: true, orderKey: newPortalId(), unitPrice: 5, unitCost: 7.77, onHand: 4321, reserved: 1, reorderPoint: 6543, vatCode: 'zero' }, r = { ...rule({ what: { kind: 'all' }, breaks: [{ from: 1, kind: 'off', amount: 10 }] }), name: '<rule.name>' };
    const o = { ...mark({ id: '', orderNumber: '', customer: '', destination: '', carrier: '', trackingCode: '', paymentRoute: '', fromQuote: '', invoiceId: '', customerPo: '', items: [{ sku: '', name: '', location: '', picks: [{ place: '', batch: '' }], status: '' }] }, 'order'), contactId: 1, status: 'Dispatched', recordedAt: at }, q = { ...mark({ id: '', portalId: '', access: '', email: '', po: '', note: '', why: '', by: '', assignedTo: '', lines: [{ id: '', ref: '', name: '' }] }, 'request'), contactId: 1, state: 'declined', at };
    const sent = JSON.stringify([shopFor(contact as any, { items: [i], rules: [r], bundles: [] } as any, { name: 'x' } as any, 'D', NOW), ordersFor(contact as any, [o] as any, [q] as any, [i] as any, NOW)]);
    expect([...new Set(sent.match(/<[\w.]+>/g))].sort()).toEqual(['<contact.shippingAddress>', '<item.name>', '<order.carrier>', '<order.items.name>', '<order.orderNumber>', '<order.trackingCode>', '<request.id>', '<request.lines.name>', '<request.why>']);
    for (const s of ['7.77', '4321', '6543']) expect(sent).not.toContain(s);
  });
  it('leaves off what can’t be sold yet, and says why', async () => {
    const b = await base(), P = (o: object) => offerProblem({ ...b.book.items[0], ...o } as any, b.company); expect([P({}), P({ unitPrice: 0 }), P({ vatCode: undefined }), P({ name: 'a\u202eb' })].map((x) => x?.slice(0, 12) ?? null)).toEqual([null, 'It has no se', 'Nobody has s', 'Its name is ']); expect(offerProblem({ ...b.book.items[0], vatCode: undefined } as any, { name: 'x' } as any)).toBeNull();
    await expect(setOffered(99, true)).rejects.toThrow(); await db.inventory.update(1, { vatCode: undefined }); await expect(setOffered(1, true)).rejects.toThrow('VAT');
    await db.inventory.update(1, { offered: true, orderKey: newPortalId() }); const c = { ...b.contact, ordering: { by: 'x', at } }, n = await base(); expect(shopFor(c, n.book as any, n.company, '', NOW)!.items).toEqual([]);
    expect([shopFor(b.contact, n.book as any, n.company, '', NOW), shopFor({ ...c, shippingAddress: '' }, n.book as any, n.company, '', NOW)]).toEqual([null, null]);
  });
  it('works out each price where it changes', async () => { const { book } = await base(); expect(pricesFor('OAK-SKU-1', book as any, 1, '2026-12-28')).toEqual([[1, 40], [10, 35]]); expect(pricesFor('OAK-SKU-1', book as any, 2, '2026-12-28')).toEqual([[1, 45]]); expect(pricesFor('NOPE', book as any, 1, '2026-12-28')).toBeNull(); expect(pricesFor('OAK-SKU-1', { ...book, rules: [rule({ breaks: [{ from: 1, kind: 'price', amount: 0 }] })] } as any, 1, '2026-12-28')).toBeNull(); });
  it('puts stock in words', () => { const w = (onHand: number, reserved: number, reorderPoint?: number) => stockWord({ sku: 'x', name: 'x', onHand, reserved, reorderPoint }); expect([w(0, 0), w(5, 6), w(5, 0), w(6, 0), w(20, 0, 20), w(21, 0, 20)]).toEqual(['none', 'none', 'few', 'in', 'few', 'in']); });
  it('shows a bundle as they bought it, a cancelled order, and a year of them', async () => {
    const c = { ...(await base()).contact, ordering: { by: 'x', at } }, o = (over: object) => ({ id: 'x', orderNumber: 'O', contactId: 1, status: 'Picked', recordedAt: at, items: [{ sku: 'OAK-SKU-1', name: 'Oak', quantity: 1 }], carrier: 'SECRET', ...over }), f = (...l: object[]) => ordersFor(c, l as any, [], [], NOW);
    expect(f(o({ items: [{ name: 'part', bundle: 'Kit', quantity: 2 }], lineValues: [{ name: 'Kit', quantity: 1 }] }))[0]).toMatchObject({ state: 'preparing', carrier: '', lines: [{ what: 'Kit', qty: 1 }] }); expect(f(o({ status: 'Cancelled' }))[0].state).toBe('cancelled');
    expect([f(o({ recordedAt: '2025-12-27T10:00:00Z' })).length, f(o({ contactId: 2 })).length, f(o({ recordedAt: undefined })).length]).toEqual([0, 0, 0]);
    // One said no while another, offline, said yes.
    const q = { id: 'r', contactId: 1, state: 'declined', at, why: 'no', lines: [] }; expect(ordersFor(c, [o({ portalOrderId: 'r' })] as any, [q] as any, [], NOW).map((x) => x.state)).toEqual(['preparing']);
  });
  it('refuses an order that isn’t the right shape', () => {
    const l = () => ({ id: newPortalId(), ref: newPortalId(), name: 'x', qty: 1, each: 1, vat: 'zero' }), one = l(); expect(readRequest({ lines: [one] })).toMatchObject({ lines: [one], po: '', note: '' });
    for (const bad of [{}, { lines: [] }, { lines: 'x' }, { lines: [null] }, { lines: [{ ...l(), qty: 0 }] }, { lines: [{ ...l(), qty: 1.5 }] }, { lines: [{ ...l(), qty: '1' }] }, { lines: [{ ...l(), qty: 10_000 }] }, { lines: [{ ...l(), id: 'x' }] }, { lines: [{ ...l(), vat: 'x' }] }, { lines: [one, one] }, { lines: Array.from({ length: 51 }, l) }]) expect(readRequest(bad as any), JSON.stringify(bad).slice(0, 80)).toBeNull();
    expect(readRequest({ lines: [{ ...l(), each: -5 }], shown: { total: 'x' }, note: 'x'.repeat(5000) })).toMatchObject({ lines: [{ each: 0 }], shown: { total: 0 } });
  });
  it('notes the day an address changes, however the record is saved', async () => {
    const on = async () => (await db.contacts.get(1))!.addressChangedOn, c = (await db.contacts.get(1))!; expect(await on()).toBeUndefined(); await db.contacts.update(1, { name: 'x' }); expect(await on()).toBeUndefined();
    await db.contacts.put({ ...c, shippingAddress: 'New' }); expect(await on()).toBe('2026-12-28'); vi.setSystemTime(NOW + 3 * DAY);
    await db.contacts.put({ ...c, shippingAddress: 'New', name: 'y' }); expect(await on()).toBe('2026-12-28'); // a form that was open before keeps the note
    await db.contacts.update(1, { shippingAddress: 'Newer', updatedAt: '2026-12-30T09:00:00Z' } as any); expect(await on()).toBe('2026-12-30'); // from a colleague's older version
    await db.contacts.where('id').equals(1).modify({ shippingAddress: 'Third' }); expect(await on()).toBe('2026-12-31');
  });
});

describe('two computers', () => {
  class Rows implements LocalTable { rows = new Map<string, Row>(); async all() { return [...this.rows.values()].map((r) => ({ ...r })); } async add(r: Row) { if (this.rows.has(r.id)) throw new Error('ID in use'); this.rows.set(r.id, { ...r }); } async update(k: unknown, c: Row) { const m: Row = { ...this.rows.get(String(k)), ...c }; for (const [f, v] of Object.entries(c)) if (v === undefined) delete m[f]; this.rows.set(String(k), m); } async remove(k: unknown) { this.rows.delete(String(k)); } }
  const pair = () => { const cloud = new MemoryCloud(), clock = { t: 1_700_000_000_000 }; cloud.createSpace('co', 'Company', { ann: 'write', bob: 'write' }); return ['ann', 'bob'].map((n) => ({ engine: new SyncEngine(new MemoryLogStore(cloud, n), newSyncState(`${n}-pc`, n), () => (clock.t += 1000)), local: new Rows(), meta: { known: {} } as BridgeMeta })); };
  const runner = (table: string) => { const spec = SYNCED_TABLES.find((t) => t.table === table)!; return async (d: ReturnType<typeof pair>[number]) => { const n = await recordLocalChanges(d.engine, d.local, spec, 'co', d.meta); await d.engine.sync('co'); await applyRemoteChanges(d.engine, d.local, spec, 'co', d.meta); return n; }; };
  const settle = async (run: any, ...d: any[]) => { for (let i = 0; i < 4; i++) for (const x of d) await run(x); expect(await Promise.all(d.map(run))).toEqual(d.map(() => 0)); };
  it('confirm the same order while offline: one sales order, which then moves on for both', async () => {
    const [a, b] = pair(), run = runner('dispatchOrders'), o = (by: string) => ({ id: 'DSP-portal-X', orderNumber: 'ORD-X', portalOrderId: 'X', customer: 'Pat', status: 'Ready for Picking', recordedAt: `2026-12-28T10:0${by.length}:00Z`, items: [] });
    await a.local.add(o('ann')); await b.local.add(o('bobby')); await settle(run, a, b); expect([a.local.rows.size, b.local.rows.size]).toEqual([1, 1]);
    await b.local.update('DSP-portal-X', { status: 'Dispatched' }); await settle(run, b, a); expect([a, b].map((d) => [...d.local.rows.values()].map((r) => r.status))).toEqual([['Dispatched'], ['Dispatched']]);
    await a.local.update('DSP-portal-X', { invoiceId: 'i1' }); await settle(run, a, b); expect([a, b].map((d) => [...d.local.rows.values()][0].invoiceId)).toEqual(['i1', 'i1']);
  });
  it('orders that didn’t come from the portal are never joined, even with the same ID', async () => { const [a, b] = pair(), run = runner('dispatchOrders'); await a.local.add({ id: 'DSP-1', orderNumber: 'ORD-1' }); await b.local.add({ id: 'DSP-1', orderNumber: 'ORD-2' }); const n = []; for (let i = 0; i < 12; i++) for (const d of [a, b]) n.push(await run(d)); expect(n.slice(-12)).toEqual(Array(12).fill(0)); /* they used to swap IDs every minute, for ever */ expect([a, b].map((d) => [...d.local.rows.values()].map((r) => r.orderNumber).sort())).toEqual([['ORD-1', 'ORD-2'], ['ORD-1', 'ORD-2']]); await a.local.update('DSP-1', { status: 'Picked' }); for (let i = 0; i < 4; i++) for (const d of [a, b]) await run(d); expect([...b.local.rows.values()].find((r) => r.orderNumber === 'ORD-1')!.status).toBe('Picked'); expect(await run(a) + await run(b)).toBe(0); expect([a.local.rows.size, b.local.rows.size]).toEqual([2, 2]); });
  it('collect the same order or answer at the same moment: it’s there once', async () => {
    for (const table of ['portalOrders', 'portalReplies']) { const [a, b] = pair(), run = runner(table), r = (t: string) => ({ id: 'send-1', state: 'new', at, updatedAt: t }); await a.local.add(r('2026-12-28T10:00:00Z')); await b.local.add(r('2026-12-28T10:00:01Z')); await settle(run, a, b); expect([a.local.rows.size, b.local.rows.size], table).toEqual([1, 1]);
      await a.local.update('send-1', { state: 'done', updatedAt: '2026-12-28T11:00:00Z' }); await settle(run, a, b); expect([...b.local.rows.values()][0].state, table).toBe('done'); }
  });
  it.skipIf(!sqlite)('reserve it once', async () => {
    const p = await ready(); await p.order({ 'Oak shelf': 2 }); await collect(); const [r] = await waiting(); await yes(r.id); const moves = await db.stockMovements.toArray(); expect(moves.map((m) => m.id)).toEqual([`portal-${r.id}-0-OAK-SKU-1`]);
    await cancelOrder(`DSP-portal-${r.id}`, 'Jo'); expect((await db.inventory.get(1))!.reserved).toBe(0);
  });
});
