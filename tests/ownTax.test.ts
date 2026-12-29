// A business outside the UK that types in its own tax rates. The country is read once,
// as the page loads, so each test loads everything afresh.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ store: null as any }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return shared.store; } } }));

const saved = new Map<string, string>();
const page = async () => { vi.resetModules(); const { db } = await import('../packages/storage/src/db'); await db.open(); return db; };
const MONEY: Record<string, string> = { GB: 'GBP', IE: 'EUR', US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD' };
const fresh = async (where = 'CA') => {
  saved.clear(); if (where !== 'GB') { saved.set('biscuit_home_currency', MONEY[where]); saved.set('biscuit_home_country', where); }
  vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = new IDBFactory() as any);
  return page();
};
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) }); });
const R = () => import('../packages/storage/src/taxRates'), S = () => import('../packages/storage/src/taxRateStore'), V = () => import('../packages/storage/src/vat'), I = () => import('../packages/storage/src/invoicing');
const HST = 'own:Ontario|HST=13+' as const, BC = 'own:BC|GST=5+|PST=7' as const, QC = 'own:Quebec|GST=5+|QST=9.975+' as const, NYC = 'own:New York City|Sales tax=8.875' as const, FREE = 'own:GST free|GST=0+' as const;
const line = (unitPrice: number, vatCode: string, quantity = 1) => ({ description: 'x', quantity, unitPrice, vatCode }) as any;
const who = { customerName: 'A', customerEmail: 'a@example.com' };

describe('a rate', () => {
  it('says what it is in its own code', async () => {
    await fresh(); const { makeCode, ownTax, ownLabel, rateProblem } = await R();
    expect(makeCode(' Ontario ', [{ name: 'HST', pct: 13, back: true }])).toBe(HST);
    expect(makeCode('Quebec', [{ name: 'GST', pct: 5, back: true }, { name: 'QST', pct: 9.975, back: true }])).toBe(QC);
    expect([ownLabel(ownTax(QC)!), ownTax(NYC)!.rate, ownTax(FREE)!.rate]).toEqual(['Quebec 14.975%', 8.875, 0]);
    expect(makeCode('A|B=<c>', [{ name: 'T=1|x', pct: 1, back: false }])).toBe('own:A B c|T 1 x=1');
    for (const [n, p] of [['', [{ name: 'T', pct: 1 }]], ['N', []], ['N', [{ name: ' ', pct: 1 }]], ['N', [{ name: 'T', pct: NaN }]], ['N', [{ name: 'T', pct: 101 }]], ['N', [{ name: 'T', pct: -1 }]], ['N', [{ name: 'T', pct: 1.23456 }]], ['N', [{ name: 'T', pct: 1 }, { name: 't', pct: 2 }]], ['N', Array(5).fill({ name: 'T', pct: 1 })]] as any) expect(rateProblem(n, p)).toBeTruthy();
    for (const x of ['standard', 'own:', 'own:A', 'own:A|', 'own:A|T', 'own:A|T=1e3', 'own:A|T=101', 'own:A|T=-1', 'own:A|T=1|', 'own:<b>|T=1', `own:A|${'T'.repeat(300)}=1`, null, 7]) expect(ownTax(x)).toBeNull();
  });
  it('gives the right tax, each part rounded by itself', async () => {
    await fresh(); const { splitNet, splitGross, taxesIn } = await V();
    expect([splitNet(100, HST).vat, splitNet(19.99, NYC).vat, splitNet(200, NYC).vat, splitNet(100, FREE).vat, splitNet(-100, HST).vat]).toEqual([13, 1.77, 17.75, 0, -13]);
    expect([splitNet(10.1, BC).vat, taxesIn(10.1, 1.22, BC)]).toEqual([1.22, [{ label: 'GST 5%', amount: 0.51 }, { label: 'PST 7%', amount: 0.71 }]]); // 12% at once would be 1.21
    expect(taxesIn(1000, splitNet(1000, QC).vat, QC)).toEqual([{ label: 'GST 5%', amount: 50 }, { label: 'QST 9.975%', amount: 99.75 }]);
    expect(splitGross(115, 'own:NZ|GST=15+')).toEqual({ gross: 115, net: 100, vat: 15 });
  });
  it('means nothing in the UK, and the UK’s mean nothing elsewhere', async () => {
    await fresh('GB'); let v = await V(); const { addRate } = await S();
    expect([v.VAT_CODES.length, v.rateFor('standard'), v.usualCode(), v.chargesTax({ vatNumber: 'GB1' }), v.chargesTax({})]).toEqual([6, 20, 'standard', true, false]);
    await expect(addRate('X', [{ name: 'T', pct: 1, back: false }])).rejects.toThrow(/UK/);
    await fresh('CA'); v = await V(); expect([v.rateFor('standard'), v.splitNet(100, 'standard').vat, v.chargesTax({ vatNumber: 'x' })]).toEqual([0, 0, false]);
  });
});

describe('an invoice', () => {
  it('adds each tax, shows each by name, and says the same once the rate’s gone', async () => {
    await fresh(); const { invoiceTotals, newDraft } = await I(), { taxLines } = await V(), { addRate, stopRate } = await S();
    const code = await addRate('BC', [{ name: 'GST', pct: 5, back: true }, { name: 'PST', pct: 7, back: false }]), other = await addRate('Alberta', [{ name: 'GST', pct: 5, back: true }]);
    const inv = newDraft({ ...who, lines: [line(100, code), line(50, other), line(10, 'exempt')] }), t = invoiceTotals(inv);
    expect([t.net, t.vat, t.gross, taxLines(t.byVat)]).toEqual([160, 14.5, 174.5, [['GST 5%', 7.5], ['PST 7%', 7]]]);
    await stopRate(code, other); await page();
    expect((await I()).invoiceTotals(inv).gross).toBe(174.5);
    expect((await V()).codesFor(code).at(-1)).toMatchObject({ code, label: 'BC 12% (not used now)' });
    expect((await I()).vatProblem(inv.lines, { vatNumber: '1' })).toMatch(/isn’t one of your rates any more/);
  });
  it('new lines start on the usual rate, or the customer’s own', async () => {
    await fresh('US'); const { startingVat, stockVat, vatProblem, newDraft } = await I(), { addRate, setUsualRate } = await S();
    expect([startingVat(), newDraft(who).lines[0].vatCode]).toEqual(['exempt', 'exempt']);
    const tx = await addRate('Texas', [{ name: 'Sales tax', pct: 8.25, back: false }]), ny = await addRate('NYC', [{ name: 'Sales tax', pct: 8.875, back: false }]);
    expect([startingVat(), startingVat({}, { taxCode: ny }), startingVat({}, { taxCode: 'exempt' }), startingVat({}, { taxCode: 'own:Gone|T=1' })]).toEqual([tx, ny, 'exempt', tx]);
    expect([stockVat({ vatCode: 'exempt' }), stockVat({ vatCode: 'standard' }), stockVat({}), stockVat({ vatCode: 'exempt' }, {}, { taxCode: ny })]).toEqual(['exempt', tx, tx, ny]);
    expect(vatProblem([line(1, tx)], {})).toBeNull(); // there's no number to show in the US
    await setUsualRate(null); expect(startingVat()).toBe('exempt');
    await fresh('NZ'); const nz = await (await S()).addRate('GST', [{ name: 'GST', pct: 15, back: true }]);
    expect([(await I()).vatProblem([line(1, nz)], {}), (await I()).vatProblem([line(1, nz)], { vatNumber: '12' })]).toEqual([expect.stringMatching(/no GST number/), null]);
  });
  it('always adds up, and always balances', async () => {
    await fresh(); const { invoiceTotals, newDraft, postingsForIssue, postingsForPayment } = await I(), { taxesIn, splitGross, postingsForPurchaseInvoice, postingsForBankLine } = await V(), { taxReport } = await import('../packages/storage/src/taxReport');
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, c = (n: number) => Math.round(n * 100), codes = [HST, BC, QC, NYC, FREE, 'exempt'];
    for (let n = 0; n < 1500; n++) {
      const inv = { ...newDraft({ ...who, lines: Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => line(c(rnd() * 900) / 100, codes[Math.floor(rnd() * 6)], 1 + Math.floor(rnd() * 5))) }), number: 'I', issueDate: '2026-12-28', status: 'issued' as const }, t = invoiceTotals(inv);
      for (const g of t.byVat) expect(taxesIn(g.net, g.vat, g.code).reduce((a, x) => a + c(x.amount), 0)).toBe(c(g.vat));
      const made = postingsForIssue(inv); expect(made.reduce((a, e) => a + c(e.amount), 0)).toBe(c(t.gross));
      const r = taxReport(made, '2026-01-01', '2026-12-31'); expect([c(r.sales), c(r.charged)]).toEqual([c(t.net), c(t.vat)]);
      if (t.gross) expect(postingsForPayment({ ...inv, payments: [] }, { id: 'p', date: '2026-12-28', amount: t.gross, amountGBP: t.gross, method: 'Bank' } as any, 'invoice').reduce((a, e) => a + c(e.amount), 0)).toBe(c(t.gross));
      const code = codes[n % 6] as any, paid = c(rnd() * 5000) / 100, s = splitGross(paid, code); expect(c(s.net) + c(s.vat)).toBe(c(paid));
      expect(postingsForBankLine({ date: '2026-12-28', description: '', amount: paid, type: 'DEBIT' }, code, 'R').reduce((a, e) => a + c(e.amount), 0)).toBe(c(paid));
      const typed = c(rnd() * 90) / 100; expect(postingsForPurchaseInvoice({ date: '2026-12-28', reference: '', memo: '', net: paid, vat: typed, code }).reduce((a, e) => a + c(e.amount), 0)).toBe(c(paid) + c(typed));
    }
  });
});

describe('what’s bought', () => {
  const at = (es: any[], account: string) => Math.round(es.reduce((t, e) => t + (e.debitAccount.startsWith(account) ? e.amount * 100 : 0), 0)) / 100;
  it('claims back only what can be, and the rest is part of the cost', async () => {
    await fresh(); const { postingsForPurchaseInvoice, postingsForBankLine } = await V(), d = { date: '2026-12-28', reference: 'R', memo: 'm', net: 100 };
    expect([BC, HST, NYC].map((code) => { const e = postingsForPurchaseInvoice({ ...d, code }); return [at(e, '5000'), at(e, '2201')]; })).toEqual([[107, 5], [100, 13], [108.88, 0]]);
    const e = postingsForBankLine({ date: '2026-12-28', description: 'x', amount: 112, type: 'DEBIT' }, BC, 'R'); expect([at(e, '5000'), at(e, '2201')]).toEqual([107, 5]);
    expect(at(postingsForPurchaseInvoice({ ...d, vat: 13, code: 'exempt' }), '5000')).toBe(113);
  });
  it('is only offered rates that can be claimed, and bills and receipts find theirs', async () => {
    await fresh(); const { addRate } = await S(), v0 = await V(); expect(v0.PURCHASE_VAT_CODES.map((c) => c.label)[0]).toBe('No tax to claim back');
    const on = await addRate('Ontario', [{ name: 'HST', pct: 13, back: true }]); await addRate('Extra', [{ name: 'Levy', pct: 2, back: false }]);
    const v = await V(); expect([v.VAT_CODES.map((c) => c.code), v.PURCHASE_VAT_CODES.map((c) => c.code)]).toEqual([[on, 'own:Extra|Levy=2', 'exempt', 'outside_scope'], [on, 'exempt', 'outside_scope']]);
    expect([v.buyCode(100, 13), v.buyCode(100, 13.02), v.buyCode(100, 9), v.buyCode(100, 0), v.usualBuy()]).toEqual([on, on, 'exempt', 'exempt', on]);
    const { expensePostings } = await import('../packages/storage/src/expenses'), one = (o: object) => { const e = expensePostings([{ account: '7400 Travel', memo: 'm', gross: 113, vat: 13, ...o } as any], 'E', '2026-12-28', false); return [at(e, '7400'), at(e, '2201')]; };
    expect([one({}), one({ vat: 9 }), one({ noVatBack: true }), one({ vat: 0 })]).toEqual([[100, 13], [113, 0], [113, 0], [113, 0]]);
  });
});

describe('the report', () => {
  it('has each rate and each tax, less credits, and only the days asked for', async () => {
    await fresh(); const { postingsForSale, postingsForCreditNote, postingsForPurchaseInvoice } = await V(), { taxReport, taxReportRows } = await import('../packages/storage/src/taxReport'), d = { date: '2026-11-05', reference: '', memo: '' };
    const es = [...postingsForSale({ ...d, net: 1000, vat: 120, code: BC }), ...postingsForCreditNote({ ...d, net: 100, code: BC }), ...postingsForSale({ ...d, net: 200, vat: 26, code: HST }), ...postingsForSale({ ...d, net: 70, vat: 0, code: 'exempt' }), ...postingsForPurchaseInvoice({ ...d, net: 300, code: BC }), ...postingsForSale({ ...d, date: '2026-09-30', net: 5000, vat: 650, code: HST }), { entryDate: '2026-11-06', debitAccount: '1100', creditAccount: '4000', amount: 5 }, { entryDate: 'x', amount: 1 }] as any[];
    const r = taxReport(es, '2026-10-01', '2026-12-31');
    expect(r.rows.map((x) => [x.label, x.sales, x.bought, x.parts.map((p) => [p.tax, p.charged, p.back])])).toEqual([['BC 12%', 900, 321, [['GST', 45, 15], ['PST', 63, 0]]], ['Ontario 13%', 200, 0, [['HST', 26, 0]]], ['No tax', 70, 0, []]]);
    expect([r.taxes, r.sales, r.charged, r.back, r.unknown, r.undated]).toEqual([[{ tax: 'GST', charged: 45, back: 15 }, { tax: 'HST', charged: 26, back: 0 }, { tax: 'PST', charged: 63, back: 0 }], 1170, 134, 15, 1, 1]);
    expect(taxReportRows(r)).toHaveLength(5);
  });
});

describe('paper', () => {
  it('names the taxes on invoices, credit notes, quotes and receipts, and never says VAT', async () => {
    await fresh(); const { newDraft } = await I(), { invoicePdf } = await import('../packages/storage/src/invoicePdf'), { creditNoteHtml, creditPart } = await import('../packages/storage/src/creditNotes'), { quoteHtml } = await import('../packages/storage/src/quoteHtml'), { quoteTotals } = await import('../packages/storage/src/quoting'), { receiptHtml, receiptEmail, vatInside } = await import('../packages/storage/src/till');
    await (await S()).addRate('BC', [{ name: 'GST', pct: 5, back: true }, { name: 'PST', pct: 7, back: false }]);
    const co = { name: 'Co', vatNumber: '12345 RT0001' } as any;
    expect((await invoicePdf(newDraft({ ...who, lines: [line(100, BC)] }), co)).length).toBeGreaterThan(1000);
    const cn = creditNoteHtml({ creditNoteNumber: 'C1', customerName: 'A', issuedAt: '2026-12-28', reason: 'r', amount: 100, grossAmount: 112, parts: [creditPart(100, BC)] } as any, co);
    const q = { number: 'Q', version: 1, lines: [{ ...line(100, BC), discountPct: 0 }] } as any, qh = quoteHtml(q, quoteTotals(q));
    const tl = [{ name: 'x', quantity: 1, each: 112, code: BC }] as any, sale = { number: 'T-1', day: '2026-12-28', at: '2026-12-28T10:00:00Z', till: 'T', lines: tl, vat: vatInside(tl), total: 112, paid: [{ how: 'cash', amount: 112 }] } as any, rh = receiptHtml(sale, co, undefined, 'Someone'), re = receiptEmail(sale, co).text;
    expect(cn).toContain('GST/HST number: 12345 RT0001'); expect(cn).toContain('BC 12%'); expect(qh).toMatch(/GST 5% \$5\.00<br>PST 7% \$7\.00/); expect(rh).toContain('BC 12%'); expect(re).toContain('Includes $12.00: BC 12%');
    for (const x of [cn, qh, rh, re]) expect(x).not.toMatch(/VAT|undefined|own:/);
  });
});

describe('the list', () => {
  it('moves what’s still to come when a rate’s stopped, and leaves what’s been made', async () => {
    const db = await fresh('NZ'), { addRate, stopRate, usesOf } = await S(), { taxRates } = await R();
    const old = await addRate('GST', [{ name: 'GST', pct: 12.5, back: true }]), now = await addRate('GST 2010', [{ name: 'GST', pct: 15, back: true }]);
    await db.inventory.add({ sku: 's', id: 's', vatCode: old } as any); await db.contacts.add({ name: 'A', taxCode: old } as any); await db.recurringInvoices.bulkAdd([{ id: 'r', status: 'active', lines: [line(1, old)] }, { id: 'e', status: 'ended', lines: [line(1, old)] }] as any); await db.invoices.add({ id: 'i', lines: [line(1, old)] } as any);
    expect(await usesOf(old)).toEqual({ stock: 1, customers: 1, repeats: 1 });
    await expect(stopRate(old, old)).rejects.toThrow(/instead/);
    await stopRate(old, now);
    expect([(await db.inventory.toArray())[0].vatCode, (await db.contacts.toArray())[0].taxCode, (await db.recurringInvoices.get('r'))!.lines[0].vatCode, (await db.recurringInvoices.get('e'))!.lines[0].vatCode, (await db.invoices.get('i'))!.lines[0].vatCode, taxRates().usual]).toEqual([now, now, now, old, old, now]);
    await expect(addRate('gst 2010', [{ name: 'GST', pct: 16, back: true }])).rejects.toThrow(/already/);
    await addRate('GST', [{ name: 'GST', pct: 12.5, back: true }]); expect(taxRates().list).toEqual([{ code: old }, { code: now }]); // back in use
  });
  it('follows a restored backup, and can’t be poisoned by one', async () => {
    const db = await fresh('AU'); await (await S()).addRate('GST', [{ name: 'GST', pct: 10, back: true }]);
    await db.settings.put({ key: 'biscuit_tax_rates', value: { list: [{ code: 'own:Other|GST=9+' }, { code: 'own:Other|GST=9+' }, { code: 'own:<img>|x=1' }, { code: 'standard' }, null], usual: 'own:Nope|T=1' }, updatedAt: '' } as any);
    await (await import('../packages/storage/src/homeCurrencyStore')).settleHome();
    expect((await R()).taxRates()).toEqual({ list: [{ code: 'own:Other|GST=9+' }], usual: null });
  });
  it('is shared with a team, both ways', async () => {
    const cloud = new MemoryCloud(); cloud.createSpace('co', 'Company', { ann: 'write', bob: 'write' });
    const as = (u: string) => { shared.store = new MemoryLogStore(cloud, u); saved.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: 'x' })); };
    const sync = async () => { const t = await import('../packages/storage/src/sync/teamSync'); await t.runTeamSyncNow(); return t.teamSyncStatus().error; };
    await fresh('CA'); as('ann'); const code = await (await S()).addRate('Ontario', [{ name: 'HST', pct: 13, back: true }]); expect(await sync()).toBeNull();
    await fresh('GB'); as('bob'); expect(await sync()).toBeNull(); // joins with nothing, and takes the country, the currency and the rates
    await page(); as('bob'); expect(await sync()).toBeNull();
    expect((await R()).taxRates()).toEqual({ list: [{ code }], usual: code });
    const two = await (await S()).addRate('BC', [{ name: 'GST', pct: 5, back: true }]); expect(await sync()).toBeNull();
    await fresh('CA'); as('ann'); expect(await sync()).toBeNull(); expect((await R()).liveRates()).toEqual([code]); // Ann set them first, so Bob's waits for her
    saved.set('biscuit_identity', JSON.stringify({ provider: 'google', email: 'ann@x.test', name: 'Ann', role: 'MD' })); const t = await import('../packages/storage/src/sync/teamSync'), [ask] = t.teamSyncStatus().asks!;
    expect(ask).toMatchObject({ kind: 'taxRates', by: 'bob', changes: [{ what: 'tax rate BC: GST 5% (claimed back)', from: '', to: 'in use' }] });
    await t.answerChange('taxRates', ask.version, true); expect((await R()).liveRates().sort()).toEqual([code, two].sort());
  });
  it('several lists are read as one the same way, whatever order they come in', async () => {
    await fresh(); const { mergeRates } = await import('../packages/storage/src/sync/taxRateSync'), one = '2026-01-01T00:00:00Z', two = '2026-02-01T00:00:00Z';
    const lists = [{ list: [{ code: HST }, { code: QC }], usual: HST }, { list: [{ code: HST, off: true }, { code: NYC }], usual: NYC, usualAt: one, at: { [NYC]: one } }, { list: [{ code: QC, off: true }, { code: BC }], usual: null, at: { [QC]: one, [BC]: two } }, { list: [{ code: QC }], usual: QC, at: { [QC]: two } }];
    const m = mergeRates(lists); for (const order of [[3, 2, 1, 0], [1, 3, 0, 2], [2, 0, 3, 1]]) expect(mergeRates(order.map((i) => lists[i]))).toEqual(m);
    expect(Object.fromEntries(m.list.map((r) => [r.code, !!r.off]))).toEqual({ [HST]: true, [QC]: false, [NYC]: false, [BC]: false }); // stopped if nobody knows when; otherwise the latest
    expect(m.usual).toBe(NYC); expect(mergeRates([m as any, ...lists])).toEqual(m);
  });
  it('two people changing the list while apart both count', async () => {
    const cloud = new MemoryCloud(); cloud.createSpace('co', 'Company', { ann: 'write', bob: 'write', eve: 'write' });
    // Each has a browser of their own, kept between turns.
    const kept: Record<string, { ls: [string, string][]; idb: any }> = {};
    const turn = async (u: string) => {
      const k = kept[u] ??= { ls: [['biscuit_home_currency', 'CAD'], ['biscuit_home_country', 'CA'], ['biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: u })], ['biscuit_identity', JSON.stringify({ provider: 'google', email: `${u}@x.test`, name: u, role: 'Finance' })]], idb: new IDBFactory() };
      saved.clear(); for (const [a, b] of k.ls) saved.set(a, b);
      vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = k.idb); await page(); shared.store = new MemoryLogStore(cloud, u);
      return { ...(await S()), rates: async () => (await R()).taxRates() };
    };
    const end = (u: string) => { kept[u].ls = [...saved]; };
    const sync = async (u: string) => { await turn(u); const t = await import('../packages/storage/src/sync/teamSync'); await t.runTeamSyncNow(); const s = t.teamSyncStatus(); end(u); expect(s.error).toBeNull(); return s.conflicts; };
    const answer = async (u: string, yes = true) => { await turn(u); const t = await import('../packages/storage/src/sync/teamSync'); await t.runTeamSyncNow(); const [a] = t.teamSyncStatus().asks!; await t.answerChange(a.kind, a.version, yes); end(u); return a; };
    const add = async (u: string, name: string, usual = false) => { const s = await turn(u), c = await s.addRate(name, [{ name: 'GST', pct: 5, back: true }], usual); end(u); return c; };
    const rates = async (u: string) => (await turn(u)).rates();
    const one = await add('ann', 'One'), two = await add('ann', 'Two'); await sync('ann'); await sync('bob');
    // Ann adds one and stops another. Bob, who hasn't heard, adds his own and makes it the usual one.
    const hers = await add('ann', 'Hers'); { const s = await turn('ann'); await s.stopRate(two, one); end('ann'); }
    const his = await add('bob', 'His', true);
    await sync('ann'); for (const u of ['bob', 'ann', 'bob']) expect(await sync(u)).toEqual([]);
    expect((await rates('ann')).list.map((r) => r.code)).not.toContain(his); expect((await answer('ann')).changes.map((c) => c.what).sort()).toEqual(['tax rate His: GST 5% (claimed back)', 'usual tax rate']); await sync('bob');
    const a = await rates('ann'), b = await rates('bob');
    expect(a).toEqual(b); expect(a.usual).toBe(his);
    expect(Object.fromEntries(a.list.map((r) => [r.code, !!r.off]))).toEqual({ [one]: false, [two]: true, [hers]: false, [his]: false });
    // One that's put back later stays back.
    { const s = await turn('bob'); await s.addRate('Two', [{ name: 'GST', pct: 5, back: true }]); end('bob'); }
    await sync('bob'); await answer('ann'); await sync('bob'); for (const u of ['ann', 'bob']) expect((await rates(u)).list.find((r) => r.code === two)!.off).toBeUndefined();
    // Somebody else, in Ann's name: a rate that looks the same but can't be claimed back, made the usual one, with hers stopped.
    const { newSyncState, SyncEngine } = await import('../packages/storage/src/sync/engine'), was = await rates('ann'), fake = 'own:One|GST=5', forge = async (id: string) => { const e = new SyncEngine(new MemoryLogStore(cloud, 'eve'), newSyncState(id)); await e.pull('co'); const d = e.get('business-tax-rates')!.data as any, at = '2099-01-01T00:00:00Z'; e.put('co', 'taxRates', 'business-tax-rates', { list: [...d.list.map((r: any) => (r.code === one ? { code: one, off: true } : r)), { code: fake }], usual: fake, at: { ...d.at, [one]: at, [fake]: at }, usualAt: at, by: 'ann' }); await e.push(); };
    await forge('evil'); const late = await add('ann', 'Late'); for (const u of ['ann', 'bob', 'ann', 'bob']) await sync(u);
    const same = (r: any) => [r.list.map((x: any) => `${x.code}${x.off ? ' off' : ''}`).sort(), r.usual];
    for (const u of ['ann', 'bob']) expect(same(await rates(u))).toEqual(same({ list: [...was.list, { code: late }], usual: was.usual }));
    const no = await answer('ann', false); expect(no.by).toBe('eve'); expect(no.changes).toEqual(expect.arrayContaining([{ what: 'tax rate One: GST 5% (claimed back)', from: 'in use', to: 'stopped' }, { what: 'tax rate One: GST 5%', from: '', to: 'in use' }]));
    await sync('bob'); for (const u of ['ann', 'bob']) { expect(same(await rates(u))).toEqual(same({ list: [...was.list, { code: late }], usual: was.usual })); await turn(u); const t = await import('../packages/storage/src/sync/teamSync'); await t.runTeamSyncNow(); expect(t.teamSyncStatus().asks).toEqual([]); end(u); }
  }, 90_000);
});

it('imports keep the tax that was charged', async () => {
  await fresh('AU'); const { vatCodeFrom } = await import('../packages/storage/src/accountingImport'), { splitNet } = await V(), code = await (await S()).addRate('GST', [{ name: 'GST', pct: 10, back: true }]);
  expect([vatCodeFrom('GST on Income (10%)', 100, 10), vatCodeFrom('GST on Income', 100, 10), vatCodeFrom('GST Free Income', 100, 0), vatCodeFrom('BAS Excluded', 100, 0)]).toEqual([code, code, 'exempt', 'exempt']);
  const odd = vatCodeFrom('Old rate (12.5%)', 200, 25); expect([odd, splitNet(200, odd).vat]).toEqual(['own:Old rate|GST=12.5', 25]);
});
