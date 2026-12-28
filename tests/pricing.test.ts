import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveStructure } from '../packages/storage/src/approvals';
import { preset } from '../packages/storage/src/businessStructure';
import { db } from '../packages/storage/src/db';
import { creditForReturns, returnable } from '../packages/storage/src/creditNotes';
import { invoiceTotals } from '../packages/storage/src/invoicing';
import { Bundle, bundleFigures, bundleLine, bundleProblem, cleanBundle, cleanRule, discountBeyondRules, linePrice, priceFor, PriceRule, ruleProblem, sharePrice } from '../packages/storage/src/pricing';
import { loadPriceBook, retireBundle, saveBundle, saveRule } from '../packages/storage/src/pricingStore';
import { Quote, QuoteLine, quoteTotals, toInvoiceLines } from '../packages/storage/src/quoting';
import { quoteHtml } from '../packages/storage/src/quoteHtml';
import { convertToInvoice, convertToOrder, submitQuote } from '../packages/storage/src/quoteStore';
import { bookQuote } from '../packages/storage/src/jobStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { dispatchOrder } from '../packages/storage/src/stockStore';

const rule = (p: Partial<PriceRule> = {}): PriceRule => ({ id: 'r', name: 'Trade', what: { kind: 'all' }, contactIds: null, breaks: [{ from: 1, kind: 'off', amount: 10 }], createdAt: '', updatedAt: '', ...p });
const buy = { sku: 'SAW', category: 'Tools', usual: 20, quantity: 1, contactId: 5, day: '2026-06-01' };
const each = (rules: PriceRule[], p: object = {}) => priceFor({ ...buy, ...p }, rules).each;
const item = (sku: string, unitPrice?: number, unitCost?: number, onHand = 100) => ({ sku, name: sku.toLowerCase(), category: 'Tools', binLocation: '', onHand, reserved: 0, availableToSell: onHand, status: 'Healthy' as const, unitPrice, unitCost, updatedAt: '' });
const kit = (p: Partial<Bundle> = {}): Bundle => ({ id: 'b', name: 'Shelf kit', parts: [{ sku: 'SHELF', quantity: 1 }, { sku: 'BRACKET', quantity: 2 }], price: { kind: 'off', amount: 10 }, createdAt: '', updatedAt: '', ...p });
const line = (p: Partial<QuoteLine> = {}): QuoteLine => ({ description: 'Saw', sku: 'SAW', quantity: 1, unitPrice: 20, discountPct: 0, vatCode: 'standard', ...p });
const quote = (lines: QuoteLine[], p: Partial<Quote> = {}): Quote => ({ id: 'q1', number: 'Q-0001', version: 1, contactId: 5, customerName: 'Cafe', customerEmail: '', validUntil: '2999-01-01', depositPct: 0, orderType: 'upfront' as any, status: 'accepted', createdBy: 'Jo', createdAt: '', updatedAt: '', lines, ...p });

beforeEach(async () => {
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  for (const t of db.tables) await t.clear();
  await db.contacts.add({ id: 5, name: 'Cafe', email: 'c@example.com', stage: 'Lead' } as any);
  await db.inventory.bulkAdd([item('SAW', 20, 8), item('SHELF', 30, 10), item('BRACKET', 5, 1)]);
});
afterEach(() => vi.unstubAllGlobals());

describe('what a customer pays', () => {
  it('is the lowest any one rule gives, never added together, and never more than usual', () => {
    expect(each([])).toBe(20);
    expect(each([rule(), rule({ breaks: [{ from: 1, kind: 'off', amount: 25 }] })])).toBe(15);
    expect(each([rule({ what: { kind: 'item', sku: 'saw' }, breaks: [{ from: 1, kind: 'price', amount: 25 }] })])).toBe(20);
    expect(priceFor(buy, [rule()]).rule!.name).toBe('Trade'); expect(priceFor(buy, []).rule).toBeUndefined();
  });
  it('goes by who, what, how many and when', () => {
    expect([each([rule({ contactIds: [5] })]), each([rule({ contactIds: [6] })]), each([rule({ contactIds: [] })]), each([rule({ contactIds: [5] })], { contactId: undefined })]).toEqual([18, 20, 20, 20]);
    expect([each([rule({ what: { kind: 'category', category: ' tools ' } })]), each([rule({ what: { kind: 'category', category: 'Wood' } })]), each([rule({ what: { kind: 'item', sku: 'X' } })]), each([rule({ off: true })])]).toEqual([18, 20, 20, 20]);
    const dated = rule({ starts: '2026-06-01', ends: '2026-06-30' });
    expect(['2026-05-31', '2026-06-01', '2026-06-30', '2026-07-01'].map((day) => each([dated], { day }))).toEqual([20, 18, 18, 20]);
    const many = rule({ what: { kind: 'item', sku: 'SAW' }, breaks: [{ from: 10, kind: 'price', amount: 16 }, { from: 50, kind: 'off', amount: 30 }] });
    expect([1, 9, 10, 49, 50].map((quantity) => each([many], { quantity }))).toEqual([20, 20, 16, 16, 14]);
    expect(priceFor({ ...buy, quantity: 8 }, [many]).next).toEqual({ more: 2, each: 16 }); expect(priceFor({ ...buy, quantity: 50 }, [many]).next).toBeUndefined();
  });
  it('keeps fractions of a penny on cheap things only', () => expect([each([rule()], { usual: 0.35 }), each([rule({ breaks: [{ from: 1, kind: 'off', amount: 12.5 }] })], { usual: 9.99 })]).toEqual([0.315, 8.74]));
  it('says what’s wrong with a rule', () => {
    expect(ruleProblem(rule())).toBeNull();
    for (const [p, why] of [[{ name: ' ' }, /name/], [{ contactIds: [] }, /customer/], [{ breaks: [] }, /price/], [{ breaks: [{ from: 1, kind: 'price', amount: 5 }] }, /mistake/], [{ breaks: [{ from: 1, kind: 'off', amount: 101 }] }, /percentage/], [{ breaks: [{ from: 1, kind: 'off', amount: 1 }, { from: 1, kind: 'off', amount: 2 }] }, /same number/], [{ starts: '2026-02-01', ends: '2026-01-01' }, /before/], [{ what: { kind: 'item', sku: '' } }, /what/]] as [any, RegExp][]) expect(ruleProblem(rule(p)), JSON.stringify(p)).toMatch(why);
  });
  it('a broken rule from a colleague’s computer never makes anything cheaper', () => {
    for (const bad of [null, {}, { ...rule(), contactIds: undefined }, { ...rule(), contactIds: 'all' }, { ...rule(), breaks: [{ from: 1, kind: 'off', amount: '90' }] }, { ...rule(), breaks: [{ from: 1, kind: 'free', amount: 1 }] }, { ...rule(), what: { kind: 'item' } }, { ...rule(), ends: 'soon' }, { ...rule(), breaks: [{ from: 1, kind: 'off', amount: 500 }] }]) expect(cleanRule(bad), JSON.stringify(bad)).toBeNull();
    // Their customer hasn't arrived here yet: nobody gets it, rather than everybody.
    expect(each([cleanRule({ ...rule(), contactIds: [] })!])).toBe(20);
    expect(cleanBundle({ ...kit(), parts: [{ sku: 'A', quantity: -1 }] })).toBeNull();
    const spec = SYNCED_TABLES.find((s) => s.table === 'priceRules')!; expect(spec.refs!.contactIds.many).toBe(true);
  });
});

describe('bundles', () => {
  it('price, cost and how many could go out come from what’s in them', async () => {
    const items = await db.inventory.toArray();
    expect(bundleFigures(kit(), items)).toEqual({ price: 36, apart: 40, cost: 12, canMake: 50 });
    expect(bundleFigures(kit({ price: { kind: 'fixed', amount: 33 } }), items).price).toBe(33);
    expect(bundleProblem(kit({ parts: [{ sku: 'NOPE', quantity: 1 }] }), items)).toMatch(/NOPE/);
    expect(bundleProblem(kit({ parts: [{ sku: 'SHELF', quantity: 1 }, { sku: 'shelf', quantity: 1 }] }), items)).toMatch(/twice/);
    await db.inventory.where('sku').equals('BRACKET').modify({ unitPrice: undefined });
    await expect(saveBundle(kit())).rejects.toThrow(/no selling price/);
    await saveBundle(kit({ price: { kind: 'fixed', amount: 33 } })); await expect(saveBundle(kit({ id: 'c', name: 'shelf KIT', price: { kind: 'fixed', amount: 1 } }))).rejects.toThrow(/already/);
    await retireBundle('b', true); expect((await loadPriceBook()).bundles[0].retired).toBe(true);
  });
  it('a price splits between the parts to the penny', () => {
    const l = { id: 'b', name: 'x', parts: [{ sku: 'a', name: 'a', quantity: 1, share: 1 / 3 }, { sku: 'b', name: 'b', quantity: 1, share: 1 / 3 }, { sku: 'c', name: 'c', quantity: 1, share: 1 / 3 }] };
    expect(sharePrice(l, 1, 10)).toEqual([3.34, 3.33, 3.33]);
    for (const [q, net] of [[3, 107.99], [7, 0.05], [1, 0]]) { const s = sharePrice(l, q, net); expect(Math.round(s.reduce((t, x) => t + Math.round(x * q * 100), 0))).toBe(Math.round(net * 100)); }
  });
  it('go on an order as parts, bill as one line, and refund each part’s own share', async () => {
    const items = await db.inventory.toArray(), b = bundleLine(kit(), items);
    const q = quote([line({ quantity: 1 }), line({ description: 'Shelf kit', sku: undefined, bundle: b, quantity: 3, unitPrice: 36, discountPct: 5 })]);
    await db.quotes.put(q); await convertToOrder('q1', 'Jo');
    const [o] = await db.table('dispatchOrders').toArray();
    expect(o.items.map((i: any) => [i.sku, i.quantity, i.reservedQty])).toEqual([['SAW', 1, 1], ['SHELF', 3, 3], ['BRACKET', 6, 6]]);
    expect(o.lineValues).toHaveLength(2); expect(o.lineValues[1].name).toBe('Shelf kit (1 × shelf, 2 × bracket)');
    await dispatchOrder(o.id);
    const back = returnable(5, await db.table('dispatchOrders').toArray());
    expect(back.map((r) => r.name)).toEqual(['Saw', 'shelf, from Shelf kit', 'bracket, from Shelf kit']);
    expect(back[2].unitPrice).toBeLessThan(5); // not the kit's £36
    const all = creditForReturns(back.map((r) => ({ qty: r.max, unitPrice: r.unitPrice, code: r.code })));
    expect(all[0].net).toBe(quoteTotals(q).net);
  });
  it('a one-part bundle doesn’t refund the bundle’s price for each part', async () => {
    const b = bundleLine(kit({ parts: [{ sku: 'BRACKET', quantity: 4 }] }), await db.inventory.toArray());
    await db.quotes.put(quote([line({ description: 'Four', sku: undefined, bundle: b, unitPrice: 18 })])); await convertToOrder('q1', 'Jo');
    const [o] = await db.table('dispatchOrders').toArray(); await dispatchOrder(o.id);
    expect(returnable(5, await db.table('dispatchOrders').toArray())[0]).toMatchObject({ max: 4, unitPrice: 4.5 });
  });
  it('become job materials and invoice lines, and the invoice matches the quote', async () => {
    const b = bundleLine(kit(), await db.inventory.toArray()), q = quote([line({ description: 'Shelf kit', sku: undefined, bundle: b, quantity: 2, unitPrice: 36 })]);
    await db.quotes.put(q);
    const j = await bookQuote('q1', { contactId: 5, customerName: 'Cafe', title: 'Fit', address: '1 Road', date: '2026-12-01', startTime: '09:00', plannedMinutes: 60, employeeId: 1, employeeName: 'Jo', pricing: 'fixed' as const } as any);
    expect(j.materials.map((m) => [m.sku, m.quantity, m.unitCost])).toEqual([['SHELF', 2, 10], ['BRACKET', 4, 1]]);
    expect(invoiceTotals({ lines: toInvoiceLines(q), payments: [], currency: 'GBP', fxRate: 1 } as any).gross).toBe(quoteTotals(q).total);
    await db.quotes.put(quote(q.lines, { id: 'q2' })); await convertToInvoice('q2'); expect((await db.invoices.toArray()).at(-1)!.lines[0].description).toContain('2 × bracket');
    expect(quoteHtml(quote([line({ bundle: { ...b, parts: [{ ...b.parts[0], name: '<script>' }] } })]), quoteTotals(q))).not.toContain('<script>');
    // A price rule or a discount line can take a figure below zero.
    expect(quoteHtml(q, { ...quoteTotals(q), net: -1069.55 })).toContain('Net -£1,069.55<br>');
  });
});

describe('approval', () => {
  const rules = [rule({ contactIds: [5] })];
  const beyond = async (lines: QuoteLine[], contactId = 5) => discountBeyondRules(lines, { ...(await loadPriceBook()), rules }, contactId, '2026-06-01');
  it('a rule’s own price is agreed, but typing a lower one counts as a discount', async () => {
    expect(await beyond([line({ unitPrice: 18, priced: 'Trade' })])).toBe(0);
    expect(await beyond([line({ unitPrice: 18, priced: 'Trade' })], 6)).toBe(10); // somebody else's price
    expect(await beyond([line({ unitPrice: 9 })])).toBe(50);
    expect(await beyond([line({ unitPrice: 18, discountPct: 10 })])).toBe(10);
    expect(await beyond([line({ unitPrice: 9 }), line({ unitPrice: 27 })])).toBe(20); // charging more elsewhere doesn't hide it
    expect(await beyond([line({ sku: undefined, unitPrice: 50, discountPct: 20 })])).toBe(20); // no usual price: only the typed discount
  });
  it('works out a bundle from today’s book, and a bundle that’s gone from its typed discount', async () => {
    await saveBundle(kit()); const book = await loadPriceBook(), l = line({ sku: undefined, bundle: bundleLine(kit(), book.items), unitPrice: 18 });
    expect(linePrice(l, book, 5, '2026-06-01')).toMatchObject({ usual: 36, each: 36 }); expect(discountBeyondRules([l], book, 5, '2026-06-01')).toBe(50);
    // Trade prices don't come off a bundle too: it's the bundle's price, or the parts at theirs, whichever is less.
    const at = (amount: number, what: any = { kind: 'all' }) => linePrice(l, { ...book, rules: [rule({ what, breaks: [{ from: 1, kind: 'off', amount }] })] }, 5, '2026-06-01')!;
    expect([at(5).each, at(5).rule, at(25).each, at(25).rule!.name, at(5, { kind: 'bundle', id: 'b' }).each]).toEqual([36, undefined, 30, 'Trade', 34.2]);
    expect(discountBeyondRules([l], { ...book, bundles: [] }, 5, '2026-06-01')).toBe(0);
  });
  it('a lowered price goes to an approver when it’s sent in', async () => {
    await saveStructure({ ...preset('departments' as any), rules: [{ id: 'd', kind: 'quote_discount', threshold: 10, rank: 3 }] as any });
    await db.employees.bulkAdd([{ id: 1, name: 'Jo', tier: 'Staff', department: 'Sales', status: 'Active' }, { id: 2, name: 'Mia', tier: 'Director', department: 'MD', status: 'Active' }] as any);
    const jo = (await db.employees.get(1))!, draft = (unitPrice: number) => quote([line({ unitPrice })], { status: 'draft', id: `q${unitPrice}`, number: '' });
    expect((await submitQuote(draft(20), jo)).quote.status).toBe('approved');
    expect((await submitQuote(draft(10), jo)).quote.status).toBe('awaiting_approval');
    await saveRule(rule({ contactIds: [5], breaks: [{ from: 1, kind: 'off', amount: 50 }] }));
    expect((await submitQuote({ ...draft(10), id: 'again' }, jo)).quote.status).toBe('approved');
  });
});
