import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCustomerRequest, handlePortalRequest, PORTAL_COOKIE } from '../packages/storage/src/portal';
import { formToken, itemRef, linkAddress, lockCopy, newAccessLink, newPortalId, newReplyKeys, openReply } from '../packages/storage/src/portalKeys';
import { chosenTotals, cleanOrders, cleanShop, eachFor, MAX_ITEMS, ORDER_FRESH, orderReference, PortalItem, readList } from '../packages/storage/src/portalOrder';
import { cleanCopy, copyHtml } from '../packages/storage/src/portalPage';
import { INBOX, SENDS_A_DAY } from '../packages/storage/src/portalStore';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { portalObjects, sqlite } from './portalObjects';

const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789', NOW = Date.parse('2026-12-28T10:00:00Z'), DAY = 86_400_000;
type Item = Omit<PortalItem, 'ref'>;
const item = (over: Partial<Item> = {}): Item => ({ id: newPortalId(), name: 'Oak shelf', prices: [[1, 45], [10, 40]], vat: 'standard', stock: 'in', ...over });

describe.skipIf(!sqlite)('ordering in the customer portal', () => {
  let objects: ReturnType<typeof portalObjects>;
  const call = (path: string, init: { method?: string; cookie?: string; token?: string; body?: string } = {}) => handlePortalRequest(new Request(HOST + path, { method: init.method, body: init.body, headers: { ...(init.method === 'POST' ? { origin: HOST } : {}), ...(init.cookie ? { cookie: `${PORTAL_COOKIE}=${init.cookie}` } : {}), ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) } }), { PUBLISH_TOKEN: TOKEN }, (c, r) => handleCustomerRequest(r, objects.of(c)));
  const api = async (method: string, path: string, body?: unknown) => (await call(`/api/${path}`, { method, token: TOKEN, body: body === undefined ? undefined : JSON.stringify(body) })).json();
  async function person(items: Item[], more: object = {}, customer = newPortalId()) {
    const made = await newAccessLink(customer), keys = await newReplyKeys();
    await api('PUT', `customers/${customer}/access/${made.id}`, made.forPortal);
    const publish = async (list: Item[], over: object = {}, shop: object = {}) => api('PUT', `customers/${customer}/access/${made.id}/copy`, await lockCopy(customer, made.id, made.publicKey, { business: { name: 'Acme', phone: '01925 000000' }, customer: 'Pat', updated: Date.now(), reply: keys.publicKey, shop: { to: '1 High Street\nWarrington', delivery: 'Vans on Fridays', items: await Promise.all(list.map(async (i) => ({ ...i, ref: await itemRef(customer, i) }))), ...shop }, ...more, ...over }));
    await publish(items);
    const cookie = /^__Host-portal=([^;]+)/.exec((await call(linkAddress('', customer, made.secret), { method: 'POST' })).headers.get('set-cookie')!)![1];
    const home = async () => (await call('/', { cookie })).text();
    /** Presses a button on a page: the first form to `action`, with what's in it and what's typed. */
    const press = async (html: string, action: string, typed: Record<string, string> = {}) => {
      const form = html.split('<form ').find((f) => f.includes(`action="${action}"`))?.split('</form>')[0];
      if (!form) throw new Error(`no ${action} form`);
      const body = new URLSearchParams([...form.matchAll(/<input[^>]* name="([^"]+)"[^>]*? value="([^"]*)"/g)].map((m) => [m[1], m[2]] as [string, string]).filter(([k]) => !(k in typed)));
      for (const [k, v] of Object.entries(typed)) body.append(k, v);
      const r = await call(action, { method: 'POST', cookie, body: body.toString() });
      return { status: r.status, html: await r.text(), rang: r.headers.get('x-biscuit-rang') };
    };
    const orders = async () => Promise.all((await api('GET', `customers/${customer}/orders`)).orders.map(async (o: any) => ({ id: o.id, body: (await openReply(customer, made.id, o.id, keys.privateKey, o.body)) as any, raw: JSON.stringify(o) })));
    return { customer, id: made.id, cookie, publish, home, press, orders };
  }
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); objects = portalObjects(); });
  afterEach(() => vi.useRealTimers());

  it('goes from the list to a locked order, by way of a page to check', async () => {
    const shelf = item(), book = item({ name: 'Book', prices: [[1, 6.5]], vat: 'zero', stock: 'few' }), gone = item({ name: 'Table', stock: 'none' }), p = await person([shelf, book, gone]);
    const list = await p.home();
    for (const s of ['Oak shelf', 'Only a few left', '£45.00 each', '£40.00 each for 10 or more', 'plus 20% VAT', 'Not in stock, ask us', 'Vans on Fridays']) expect(list, s).toContain(s);
    expect([list.includes(`n.${shelf.id}`), list.includes(`n.${gone.id}`)]).toEqual([true, false]);
    const check = await p.press(list, '/order/check', { [`n.${shelf.id}`]: '10', [`n.${book.id}`]: '2' });
    for (const s of ['Check your order', 'Nothing has been sent yet', '£400.00', '£13.00', '£413.00', '£80.00', '£493.00', '1 High Street', 'isn’t agreed until']) expect(check.html, s).toContain(s);
    expect([check.status, await p.orders()]).toEqual([200, []]);
    expect((await p.press(check.html, '/order', { po: ' PO\u202e 7 ', note: 'Ring\r\nfirst' }))).toMatchObject({ status: 303, rang: null });
    const [o, ...rest] = await p.orders();
    // Whole phrases with a space or a line break: locked text is only letters, digits, - and _, so "PO" alone turns up in it by chance.
    const readable = /Oak shelf|PO 7|Ring\\nfirst/;
    expect(JSON.stringify(o.body)).toMatch(readable);
    expect(rest).toEqual([]); expect(o.raw).not.toMatch(readable);
    expect(o.body).toEqual({
      kind: 'order', at: NOW, po: 'PO 7', note: 'Ring\nfirst', shown: { net: 413, vat: 80, total: 493 },
      lines: [{ id: shelf.id, ref: await itemRef(p.customer, shelf), name: 'Oak shelf', qty: 10, each: 40, vat: 'standard' }, { id: book.id, ref: await itemRef(p.customer, book), name: 'Book', qty: 2, each: 6.5, vat: 'zero' }],
    });
    const after = await p.home(); expect(after).toContain(`Your order was sent on 28 December 2026`); expect(after).toContain(orderReference(o.id));
    // Biscuit lets go of it there once it has it, and the page still says it was sent.
    await api('DELETE', `customers/${p.customer}/orders/${o.id}`); expect([await p.orders(), (await p.home()).includes(orderReference(o.id))]).toEqual([[], true]);
  });

  it('keeps orders where an older Biscuit can’t find or delete them', async () => {
    const i = item(), p = await person([i]);
    await p.press((await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '1' })).html, '/order');
    const [o] = await p.orders(), inbox = async () => (await api('GET', 'inbox')).items.map((x: any) => [x.kind, x.body]);
    // What an older one does: looks in the list it knows, at rings it knows, and deletes by that address.
    expect((await api('GET', `customers/${p.customer}/sends`)).sends).toEqual([]);
    expect(await inbox()).toEqual([['order', p.customer]]);
    await api('DELETE', `customers/${p.customer}/sends/${o.id}`);
    expect((await p.orders()).map((x) => x.id)).toEqual([o.id]);
    // A message still goes the old way.
    await p.press(await p.home(), '/message', { text: 'hi' });
    expect([(await api('GET', `customers/${p.customer}/sends`)).sends.length, (await inbox()).map((x: string[]) => x[0]).sort(), (await p.orders()).length]).toEqual([1, ['order', 'ring'], 1]);
  });

  it('works once, however many times Send is pressed', async () => {
    const i = item(), p = await person([i]), check = await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '1' });
    expect((await Promise.all([1, 2, 3].map(() => p.press(check.html, '/order')))).map((r) => r.status).sort()).toEqual([303, 409, 409]);
    expect([(await p.press(check.html, '/order')).status, (await p.orders()).length]).toEqual([409, 1]);
  });

  it('never sends anything but what they checked', async () => {
    const i = item(), other = item({ name: 'Bench' }), p = await person([i, other]), typed = { [`n.${i.id}`]: '3', [`n.${other.id}`]: '1' };
    for (const [what, now, says] of [
      ['price up', { ...i, prices: [[1, 50]] }, '£150.00'], ['price down', { ...i, prices: [[1, 1]] }, '£3.00'], ['a quantity price', { ...i, prices: [[1, 45], [3, 30]] }, '£90.00'], ['name', { ...i, name: 'Pine shelf' }, 'Pine shelf'], ['VAT', { ...i, vat: 'zero' }, 'no VAT to add'],
    ] as [string, Item, string][]) {
      await p.publish([i, other]); const check = await p.press(await p.home(), '/order/check', typed);
      await p.publish([now, other]); const r = await p.press(check.html, '/order', { po: 'PO7', note: 'Marker "note"' });
      expect([r.status, r.html.includes('has changed since you checked'), r.html.includes(says), r.html.includes('value="PO7"'), r.html.includes('Marker &quot;note&quot;'), (await p.orders()).length], what).toEqual([409, true, true, true, true, 0]);
    }
    for (const [what, now] of [['taken off the list', [other]], ['sold out', [{ ...i, stock: 'none' as const }, other]]] as [string, Item[]][]) {
      await p.publish([i, other]); const check = await p.press(await p.home(), '/order/check', typed);
      await p.publish(now); const r = await p.press(check.html, '/order');
      expect([r.status, r.html.includes('left out'), r.html.includes('Oak shelf</td>'), r.html.includes(`value="${i.id}.`), (await p.orders()).length], what).toEqual([409, true, false, false, 0]);
    }
    // A stock word alone isn't a different thing to buy.
    await p.publish([i, other]); const check = await p.press(await p.home(), '/order/check', typed); await p.publish([{ ...i, stock: 'few' }, other]);
    expect([(await p.press(check.html, '/order')).status, (await p.orders()).length]).toEqual([303, 1]);
  });

  it('checks again if they change how many and press Send, and keeps what they typed', async () => {
    const i = item(), two = item({ name: 'Bench' }), p = await person([i, two]), check = await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '10' }), typed = { po: 'PO7', note: 'Hello' };
    for (const [over, total] of [[{ [`n.${i.id}`]: '1' }, '£54.00'], [{ [`n.${i.id}`]: '', [`n.${two.id}`]: '1' }, '£54.00'], [{ [`n.${two.id}`]: '1' }, '£534.00']] as [Record<string, string>, string][]) for (const action of ['/order', '/order/check']) {
      const r = await p.press(check.html, action, { ...typed, ...over });
      expect([r.status, r.html.includes(total), r.html.includes('You changed how many'), r.html.includes('value="PO7"'), r.html.includes('>Hello</textarea>'), (await p.orders()).length], `${action} ${total}`).toEqual([action === '/order' ? 409 : 200, true, action === '/order', true, true, 0]);
    }
    expect([(await p.press(check.html, '/order', { [`n.${i.id}`]: '-1' })).status, (await p.press(check.html, '/order', { [`n.${i.id}`]: '' })).status, (await p.orders()).length]).toEqual([400, 400, 0]);
    // Pressing Enter in a box presses the first button, which mustn't be the one that sends.
    expect(check.html.split('action="/order">')[1].match(/<button[^>]*>/)![0]).toContain('formaction="/order/check"');
    expect((await p.press(check.html, '/order', typed)).status).toBe(303);
  });
  it('ignores a price sent with the form', async () => {
    const i = item(), p = await person([i]), check = await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '1', each: '0.01', [`p.${i.id}`]: '0.01', total: '0.01' });
    expect(new Set([...check.html.matchAll(/ name="([^"]+)"/g)].map((m) => m[1]).filter((n) => n !== 'viewport'))).toEqual(new Set(['token', 'i', 'po', 'note', `n.${i.id}`]));
    await p.press(check.html, '/order', { each: '0.01', total: '0.01', shown: '0.01' }); expect((await p.orders())[0].body.shown.total).toBe(54);
  });

  it('stops when switched off, 3 days old, or dated in the future', async () => {
    const i = item(), p = await person([i]), check = await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '1' });
    for (const [what, publish] of [['old', () => p.publish([i], { updated: NOW - ORDER_FRESH })], ['future', () => p.publish([i], { updated: NOW + ORDER_FRESH })], ['off', () => p.publish([i], { shop: null })], ['nothing listed', () => p.publish([])]] as [string, () => Promise<unknown>][]) {
      await publish();
      expect([(await p.home()).includes('action="/order/check"'), (await p.press(check.html, '/order')).status, (await p.press(check.html, '/order/check')).status, (await p.orders()).length], what).toEqual([false, 409, 409, 0]);
    }
    await p.publish([i], { updated: NOW - ORDER_FRESH }); const old = await p.home(); expect([old.includes('Contact 01925 000000'), old.includes('Oak shelf')]).toEqual([true, true]);
    await p.publish([i], { updated: NOW - ORDER_FRESH + 1000 }); expect((await p.press(check.html, '/order')).status).toBe(303);
    await p.publish([i], { reply: '' }); expect(await p.home()).not.toContain('action="/order');
  });

  it('counts towards the 20 a day, and goes when the business removes them', async () => {
    const i = item(), p = await person([i]);
    for (let n = 0; n < SENDS_A_DAY; n++) await p.press(await p.home(), '/message', { text: 'x' });
    const check = await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '1' }); expect([check.status, (await p.press(check.html, '/order')).status]).toEqual([200, 429]);
    vi.setSystemTime(NOW + DAY); await p.publish([i]); expect((await p.press((await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '1' })).html, '/order')).status).toBe(303);
    await api('DELETE', `customers/${p.customer}/access/${p.id}`); expect(objects.of(p.customer).tables()).toBe(0);
  });
  it('keeps an order if they sign out, and lets go of it after 30 days', async () => {
    const i = item(), p = await person([i]);
    await p.press((await p.press(await p.home(), '/order/check', { [`n.${i.id}`]: '1' })).html, '/order'); await p.press(await p.home(), '/sign-out');
    expect((await p.orders()).length).toBe(1);
    vi.setSystemTime(NOW + 31 * DAY); await objects.of(p.customer).store.sweep(); await objects.of(INBOX).inbox.sweep(); expect([objects.of(p.customer).tables(), objects.of(INBOX).tables()]).toEqual([0, 0]);
  });

  it('shows past orders, and orders again at today’s price', async () => {
    const i = item(), sold = item({ stock: 'none' }), order = (over = {}) => ({ asked: '', number: 'ORD-1', placed: '2026-12-01', state: 'sent', lines: [{ id: i.id, what: 'Oak shelf', qty: 2 }, { id: sold.id, what: 'Old thing', qty: 1 }], carrier: 'DPD', tracking: 'T<1>', ...over });
    const p = await person([i, sold], { orders: [order(), order({ number: 'ORD-2', state: 'declined', why: 'None <left>', carrier: '', tracking: '' })] }), html = await p.home();
    for (const s of ['ORD-1', '1 December 2026 · Sent', '2 × Oak shelf', 'Sent with DPD. Tracking number T&lt;1&gt;', 'Not accepted', 'None &lt;left&gt;', 'left out']) expect(html, s).toContain(s);
    const again = html.split('<form ').find((f) => f.includes('Order again'))!, r = await p.press(`<form ${again}`, '/order/check'); expect([r.status, r.html.includes('£90.00'), r.html.includes('Old thing')]).toEqual([200, true, false]);
    // An order that began here stops being "sent" once Biscuit's copy has it.
    await p.press(r.html, '/order'); const [o] = await p.orders(), ref = orderReference(o.id); expect(await p.home()).toContain('It isn’t agreed until');
    await p.publish([i], { orders: [order({ asked: o.id })] }); const now = await p.home(); expect([now.includes('It isn’t agreed until'), now.includes(`Your reference ${ref}`)]).toEqual([false, true]);
    // Still there to read with ordering switched off, but not to repeat.
    await p.publish([], { shop: null, orders: [order()] }); const off = await p.home(); expect([off.includes('ORD-1'), off.includes('Order again')]).toEqual([true, false]);
  });

  it('shows hostile text as text', async () => {
    const x = (n: string) => `<img src=x onerror=${n}>"'&`, i = item({ name: x('name') }), p = await person([i], { orders: [{ number: x('number'), lines: [{ what: x('what'), qty: 1 }], carrier: x('carrier'), tracking: x('track'), why: x('why') }] });
    await p.publish([i], {}, { to: x('to'), delivery: x('delivery') });
    const home = await p.home(), check = await p.press(home, '/order/check', { [`n.${i.id}`]: '1', po: x('po'), note: `</textarea>${x('note')}` });
    for (const [html, names] of [[home, ['name', 'what', 'carrier', 'track', 'why', 'delivery']], [check.html, ['name', 'to', 'delivery', 'po', 'note']]] as [string, string[]][]) { expect(html).not.toContain('<img'); for (const n of names) expect(html, n).toContain(`&lt;img src=x onerror=${n}`); }
  });
});

describe('what can be ordered', () => {
  const shown = (over: object) => cleanShop({ items: [{ ...item(), ...over }] })!.items.length;
  it('offers an item exactly as it was sent, or not at all', () => {
    expect(shown({})).toBe(1);
    for (const bad of [{ id: 'x' }, { name: '' }, { name: ' ' }, { name: 5 }, { name: 'a\u202eb' }, { name: 'x'.repeat(201) }, { vat: 'x' }, { stock: 12 }, { prices: [] }, { prices: 'x' }, { prices: [[2, 5]] }, { prices: [[1, 0]] }, { prices: [[1, -1]] }, { prices: [[1, NaN]] }, { prices: [[1, '5']] }, { prices: [[1, 5], [1, 4]] }, { prices: [[1, 5], [5, 4], [3, 2]] }, { prices: [[1, 5], [1.5, 4]] }, { prices: [[1, 5, 6]] }]) expect(shown(bad), JSON.stringify(bad)).toBe(0);
    const twice = item(); expect(cleanShop({ items: [twice, { ...twice, prices: [[1, 1]] }] })!.items).toMatchObject([{ prices: [[1, 45], [10, 40]] }]);
    expect(cleanShop({ items: Array.from({ length: 250 }, () => item()) })!.items.length).toBe(MAX_ITEMS);
    expect([cleanShop(null), cleanShop('x'), cleanCopy({}).shop, cleanCopy({}).orders]).toEqual([null, null, null, []]);
  });
  it('drops anything nobody named', () => {
    const all = JSON.stringify([cleanShop({ secret: 'LEAK', items: [{ ...item(), cost: 'LEAK', sku: 'LEAK', onHand: 'LEAK', rule: 'LEAK', margin: 'LEAK' }] }), cleanOrders([{ number: '1', pickedBy: 'LEAK', state: 'LEAK', lines: [{ what: 'x', qty: 1, location: 'LEAK' }] }])]);
    expect(all).not.toContain('LEAK');
  });
  it('names an item by who it’s for and everything it costs, but not by stock', async () => {
    const i = item(), base = await itemRef('p', i);
    for (const o of [{ id: 'x' }, { name: 'x' }, { prices: [[1, 45]] }, { prices: [[1, 45], [10, 40.01]] }, { vat: 'zero' }]) expect(await itemRef('p', { ...i, ...o } as any), JSON.stringify(o)).not.toBe(base);
    expect([await itemRef('q', i) === base, await itemRef('p', { ...i, stock: 'none' } as any) === base]).toEqual([false, true]);
  });
  it('comes to what the invoice will, over thousands of baskets', () => {
    let seed = 7; const r = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; }, codes = ['standard', 'reduced', 'zero', 'exempt', 'outside_scope'] as const;
    for (let n = 0; n < 5000; n++) {
      const chosen = Array.from({ length: 1 + r(8) }, () => ({ qty: 1 + r(r(9) ? 40 : 9999), item: { ...item({ vat: codes[r(5)], prices: [[1, (1 + r(20000)) / 100], [10, (1 + r(200000)) / 1000]] }), ref: 'x' } }));
      const t = invoiceTotals({ lines: chosen.map((c) => ({ description: '', quantity: c.qty, unitPrice: eachFor(c.item, c.qty), vatCode: c.item.vat })), payments: [] } as any);
      expect(chosenTotals(chosen), JSON.stringify(chosen)).toEqual({ net: t.net, vat: t.vat, total: t.gross });
    }
  });
  it('gives the price for how many they want', () => { const i = item({ prices: [[1, 5], [10, 4], [100, 3]] }); expect([1, 9, 10, 99, 100, 9999].map((q) => eachFor(i, q))).toEqual([5, 5, 4, 4, 3, 3]); });
  it('takes 50 items and refuses 51', () => { const items = Array.from({ length: 51 }, () => ({ ...item(), ref: newPortalId() })), form = (n: number) => new URLSearchParams(items.slice(0, n).map((i) => [`n.${i.id}`, '1'])); const shop = { to: '', delivery: '', items }; expect([(readList(form(50), shop) as any).chosen.length, readList(form(51), shop)]).toEqual([50, { problem: expect.stringContaining('50') }]); });
  it('has short references that don’t clash', () => { const all = Array.from({ length: 2000 }, () => orderReference(newPortalId())); expect([new Set(all).size, all.every((x) => /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(x))]).toEqual([2000, true]); });
  it('has no boxes in the preview', () => { const html = copyHtml(cleanCopy({ updated: NOW, shop: { items: [{ ...item(), ref: newPortalId() }] } }), NOW); expect([html.includes('Oak shelf'), html.includes('<form')]).toEqual([true, false]); });
});
