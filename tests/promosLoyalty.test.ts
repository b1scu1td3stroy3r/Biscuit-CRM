import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { loadStructure, saveStructure } from '../packages/storage/src/approvals';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { newDraft } from '../packages/storage/src/invoicing';
import { cleanRule, discountBeyondRules, linePrice, PriceBook, PriceRule, reprice, ruleProblem } from '../packages/storage/src/pricing';
import { loadPriceBook, newCode, saveRule } from '../packages/storage/src/pricingStore';
import { checkCode, codeResult, codeSaves, tidyCode } from '../packages/storage/src/promos';
import { quoteTotals, toInvoiceLines } from '../packages/storage/src/quoting';
import { quoteHtml } from '../packages/storage/src/quoteHtml';
import { revise, submitQuote } from '../packages/storage/src/quoteStore';
import { cleanLoyalty, loyaltyProblem, standing } from '../packages/storage/src/loyalty';
import { giveLoyaltyReward } from '../packages/storage/src/loyaltyStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const DAY = new Date().toISOString().slice(0, 10);
const code = (p: Partial<PriceRule> = {}): PriceRule => ({ id: 'c', name: 'Leaflet', what: { kind: 'all' }, contactIds: [], breaks: [{ from: 1, kind: 'off', amount: 10 }], code: 'SPRING10', createdAt: '', updatedAt: '', ...p });
const trade = (p: Partial<PriceRule> = {}): PriceRule => ({ id: 't', name: 'Trade', what: { kind: 'all' }, contactIds: null, breaks: [{ from: 1, kind: 'off', amount: 25 }], createdAt: '', updatedAt: '', ...p });
const items = [{ sku: 'SAW', name: 'Saw', category: 'Tools', onHand: 50, reserved: 0, unitPrice: 20, unitCost: 8 }] as any[];
const book = (...rules: PriceRule[]): PriceBook => ({ items, rules, bundles: [] });
const saw = (p = {}) => ({ description: 'Saw', sku: 'SAW', quantity: 5, unitPrice: 20, discountPct: 0, vatCode: 'standard', priced: '', ...p }) as any;
const labour = (p = {}) => ({ description: 'Fitting', quantity: 2, unitPrice: 100, discountPct: 0, vatCode: 'standard', ...p }) as any;
const quote = (lines: any[], p = {}) => ({ id: 'q', number: 'Q-1', version: 1, contactId: 5, customerName: 'Cafe', customerEmail: '', lines, validUntil: '2999-01-01', depositPct: 0, orderType: 'on_account', status: 'draft', createdBy: 'R', createdAt: '', updatedAt: '', ...p }) as any;
const check = (b: PriceBook, q = quote([saw()]), quotes: any[] = [], text = 'spring10 ') => { const r = checkCode(text, q, b, quotes, DAY); return 'problem' in r ? r.problem : r.rule.id; };

beforeEach(async () => {
  const kv = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  for (const t of db.tables) await t.clear();
  await db.inventory.bulkAdd(items.map((i) => ({ ...i, binLocation: '', availableToSell: 50, status: 'Healthy' })));
});

describe('what a code does to prices', () => {
  it('counts only on a quote with it on', () => {
    const b = book(code());
    expect(linePrice(saw(), b, 5, DAY)!.each).toBe(20);
    expect(linePrice(saw(), b, 5, DAY, 'c')!.each).toBe(18);
    expect(linePrice(saw(), b, 5, DAY, 'other')!.each).toBe(20);
  });
  it('never adds to another price, or makes one dearer', () => {
    expect(linePrice(saw(), book(code(), trade()), 5, DAY, 'c')).toMatchObject({ each: 15, rule: { id: 't' } });
    expect(codeSaves(quote([saw()]), book(code(), trade()), DAY, 'c')).toBe(0);
  });
  it('comes off lines typed by hand, and goes when the code does', () => {
    const b = book(code()), on = reprice(labour(), b, 5, DAY, 'c');
    expect(on).toMatchObject({ discountPct: 10, promo: true });
    expect(reprice(on, b, 5, DAY)).toEqual(labour());
    expect(reprice(labour({ discountPct: 5 }), b, 5, DAY, 'c').discountPct).toBe(5);
    expect(codeSaves(quote([on, reprice(saw(), b, 5, DAY, 'c')]), b, DAY, 'c')).toBe(30);
    expect(quoteTotals({ lines: [on, reprice(saw(), b, 5, DAY, 'c')], depositPct: 0 }).net).toBe(270);
  });
  it('leaves a price someone typed, and typed lines when it’s for one thing', () => {
    expect(reprice(saw({ priced: undefined, unitPrice: 19 }), book(code()), 5, DAY, 'c').unitPrice).toBe(19);
    expect(reprice(labour(), book(code({ what: { kind: 'item', sku: 'SAW' } })), 5, DAY, 'c')).toEqual(labour());
  });
  it('doesn’t need approving, but anything more off does', () => {
    const b = book(code()), lines = [saw(), labour()].map((l) => reprice(l, b, 5, DAY, 'c'));
    expect(discountBeyondRules(lines, b, 5, DAY, 'c')).toBe(0);
    expect(discountBeyondRules(lines, b, 5, DAY)).toBe(10);
    expect(discountBeyondRules([labour({ discountPct: 55 })], b, 5, DAY, 'c')).toBe(50);
  });
});

describe('whether a code works', () => {
  it('explains itself', () => {
    expect(check(book(code()))).toBe('c');
    expect(check(book(code()), undefined, [], 'nope')).toMatch('isn’t one of your codes');
    expect(check(book(trade()), undefined, [], '')).toMatch('Type a code');
    expect(check(book(code({ off: true })))).toMatch('switched off');
    expect(check(book(code({ ends: '2020-01-01' })))).toMatch('ended');
    expect(check(book(code({ starts: '2999-01-01' })))).toMatch('hasn’t started');
    expect(check(book(code({ codeFor: 9 })))).toMatch('another customer');
    expect(check(book(code({ codeFor: 5 })))).toBe('c');
  });
  it('measures the least spend at usual prices, so using the code can’t stop it working', () => {
    const b = book(code({ minSpend: 100 }));
    expect(check(b)).toBe('c');
    expect(check(b, quote([reprice(saw(), b, 5, DAY, 'c')]))).toBe('c');
    expect(check(b, quote([saw({ quantity: 4 })]))).toBe('SPRING10 needs £20.00 more on the quote.');
  });
  it('counts quotes accepted or still out, not this one, old versions, drafts, refusals or ones that ran out', () => {
    const b = book(code({ limit: 1 })), on = (number: string, status: string, p = {}) => quote([saw()], { id: number, number, status, contactId: 8, promo: { id: 'c', code: 'SPRING10' }, ...p });
    expect(check(b, undefined, [on('Q-1', 'sent'), on('Q-2', 'superseded'), on('Q-3', 'draft'), on('Q-4', 'declined'), on('Q-5', 'sent', { validUntil: '2020-01-01' })])).toBe('c');
    expect(check(b, undefined, [on('Q-6', 'converted')])).toBe('SPRING10 is on quote Q-6 already.');
    expect(check(b, undefined, [on('Q-6', 'sent')])).toMatch('Q-6');
    const each = book(code({ onceEach: true }));
    expect(check(each, undefined, [on('Q-6', 'accepted')])).toBe('c');
    expect(check(each, undefined, [on('Q-6', 'accepted', { contactId: 5 })])).toMatch('already has');
    expect(codeResult(code(), [on('Q-6', 'accepted'), on('Q-7', 'sent')], DAY)).toEqual({ won: 1, out: 1, sales: 100 });
  });
});

describe('saving codes', () => {
  it('tidies them, refuses a repeat, and keeps them from everyone else', async () => {
    expect(tidyCode(' spring 10 ')).toBe('SPRING10');
    await saveRule({ ...newCode(), name: 'A', code: 'spring10', contactIds: null });
    expect((await db.priceRules.toArray())[0]).toMatchObject({ code: 'SPRING10', contactIds: [] });
    await expect(saveRule({ ...newCode(), name: 'B', code: 'SPRING10' })).rejects.toThrow('already a code');
    expect(ruleProblem(code({ code: 'A!' }))).toMatch('3 to 20');
    expect(ruleProblem(code({ limit: 0 }))).toMatch('whole number');
  });
  it('gives a damaged code, or one for a customer who hasn’t arrived, to nobody', () => {
    expect(cleanRule({ ...code(), code: 4 })).toBeNull();
    expect(cleanRule({ ...code(), limit: -1 })).toBeNull();
    expect(cleanRule({ ...code(), contactIds: null })!.contactIds).toEqual([]);
    expect(cleanRule({ ...code(), codeFor: null })!.codeFor).toBe(-1);
    expect(SYNCED_TABLES.find((s) => s.table === 'priceRules')!.refs).toMatchObject({ codeFor: { entityType: 'contact' } });
  });
  it('is checked again when the quote is submitted', async () => {
    await saveStructure(preset('hierarchical'));
    const me = { id: 1, name: 'Rita', tier: 'junior', department: 'Sales' } as any;
    await db.employees.bulkPut([me, { id: 2, name: 'Mo', tier: 'manager', department: 'Sales', status: 'Active' } as any]);
    await db.priceRules.put(code({ breaks: [{ from: 1, kind: 'off', amount: 30 }] }));
    const b = await loadPriceBook(), q = quote([reprice(saw(), b, 5, DAY, 'c')], { promo: { id: 'c', code: 'SPRING10' } });
    const done = await submitQuote(q, me);
    expect(done.quote.status).toBe('approved');
    expect(quoteTotals(done.quote).net).toBe(70);
    expect((await revise((await db.quotes.get('q'))!.id, me)).promo).toEqual({ id: 'c', code: 'SPRING10' });
    // Without the code, the same prices need someone senior.
    expect((await submitQuote({ ...q, id: 'q2', number: 'Q-2', promo: undefined }, me)).quote.status).toBe('awaiting_approval');
    await db.priceRules.update('c', { off: true });
    await expect(submitQuote({ ...q, id: 'q3', number: 'Q-3' }, me)).rejects.toThrow('switched off');
  });
  it('says the code on the printed quote, escaped, and bills what was agreed', () => {
    const q = quote([reprice(labour(), book(code()), 5, DAY, 'c')], { promo: { id: 'c', code: '<b>' } });
    expect(quoteHtml(q, quoteTotals(q))).toContain('Code &lt;b&gt; used');
    expect(toInvoiceLines(q)[0]).toMatchObject({ unitPrice: 90, description: 'Fitting (10% discount)' });
  });
});

describe('loyalty', () => {
  const l = { spend: 500, off: 10, days: 90, since: '2026-01-01' }, who = { id: 5, name: 'Cafe', accountNumber: 'A5' } as any;
  const paid = (id: string, net: number, p = {}) => ({ ...newDraft({ customerName: 'x', customerEmail: '', contactId: 5, lines: [{ description: 'x', quantity: 1, unitPrice: net, vatCode: 'standard' }] }), id, number: id, status: 'paid', issueDate: '2026-06-01', payments: [{ id: 'p', date: '2026-06-02', amount: net * 1.2, amountGBP: net * 1.2, method: 'Bank transfer' }], ...p }) as any;
  const at = (inv: any[], credits: any[] = [], rules: PriceRule[] = []) => { const { spent, towards, due } = standing(who, inv, credits, rules, l); return { spent, towards, due }; };
  it('counts what’s been paid since it began, less credits', () => {
    expect(at([paid('a', 1200), paid('b', 900, { status: 'sent', payments: [] }), paid('c', 900, { issueDate: '2025-12-31' }), paid('d', 900, { importedFrom: 'Xero' }), paid('e', 900, { contactId: 6 })])).toEqual({ spent: 1200, towards: 200, due: 2 });
    expect(at([paid('a', 1200)], [{ invoiceNumber: 'a', amount: 800 }])).toEqual({ spent: 400, towards: 400, due: 0 });
    expect(at([paid('a', 0.1), paid('b', 0.2), paid('c', 499.7)]).due).toBe(1);
  });
  it('gives each reward once, as a code only they can use', async () => {
    await db.contacts.add({ ...who, email: '', stage: 'Sales' });
    await db.invoices.put(paid('a', 700));
    await expect(giveLoyaltyReward(5, 'Rita', DAY)).rejects.toThrow('no loyalty scheme');
    await saveStructure({ ...(await loadStructure()), loyalty: l });
    const r = await giveLoyaltyReward(5, 'Rita', DAY);
    expect(r).toMatchObject({ id: 'reward-A5-5-2026-01-01-1', codeFor: 5, limit: 1, contactIds: [], reward: true });
    expect(r.code).toMatch(/^THANKS-[A-Z0-9]{6}$/);
    await expect(giveLoyaltyReward(5, 'Rita', DAY)).rejects.toThrow('haven’t earned');
    const b = await loadPriceBook();
    expect(check(b, undefined, [], r.code!)).toBe(r.id);
    expect(check(b, quote([saw()], { contactId: 6 }), [], r.code!)).toMatch('another customer');
    // Refunded afterwards: nothing's due until they've really spent enough for the next.
    expect(at([paid('a', 700), paid('b', 400)], [{ invoiceNumber: 'a', amount: 300 }], b.rules)).toEqual({ spent: 800, towards: 300, due: 0 });
  });
  it('saves with the set-up', () => {
    expect(normaliseStructure({ loyalty: l } as any).loyalty).toEqual(l);
    expect([cleanLoyalty({ ...l, since: 'x' }), cleanLoyalty(null), cleanLoyalty({ ...l, spend: '5' })]).toEqual([undefined, undefined, undefined]);
    expect([loyaltyProblem(l), loyaltyProblem({ ...l, spend: 0 }), loyaltyProblem({ ...l, off: 101 }), loyaltyProblem({ ...l, days: 1.5 })].map(Boolean)).toEqual([false, true, true, true]);
    expect(validateStructure({ ...preset('flat'), loyalty: { ...l, spend: 0 } })).toHaveLength(1);
  });
});
