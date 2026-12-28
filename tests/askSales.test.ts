import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerSales, dueAgain, isAboutSelling, SALES_EXAMPLES, SalesRecords, SalesTopic, understandSales } from '../packages/storage/src/askSales';
import { salesTopicWithAi } from '../packages/storage/src/askAi';
import { EXAMPLES } from '../packages/storage/src/ask';

const T = '2026-12-28';
let n = 0;
const line = (description = 'Gate', price = 100, quantity = 1) => ({ description, quantity, unitPrice: price, discountPct: 0, vatCode: 'standard' });
const quote = (o: any = {}): any => ({ id: `q${++n}`, number: `Q-${n}`, version: 1, customerName: 'Cafe', contactId: 1, lines: [line()], validUntil: '2027-02-01', depositPct: 0, status: 'accepted', createdBy: 'Ann', createdAt: '2026-11-01T09:00:00Z', sentAt: '2026-11-02T09:00:00Z', decidedOn: '2026-11-10', updatedAt: '2026-11-10T09:00:00Z', ...o });
const many = (c: number, o: any) => Array.from({ length: c }, () => quote(o));
const inv = (contactId: number, customerName: string, issueDate: string, o: any = {}): any => ({ id: `i${++n}`, number: `I-${n}`, contactId, customerName, issueDate, status: 'paid', fxRate: 1, currency: 'GBP', lines: [line()], payments: [], ...o });
const rec = (o: Partial<SalesRecords> = {}): SalesRecords => ({ today: T, startMonth: 4, quotes: [], invoices: [], contacts: [], orders: [], jobs: [], repeats: [], calls: [], deals: [], competitors: [], money: true, me: 'Ann', everyone: true, ...o });
const ask = (q: string, o: Partial<SalesRecords> = {}) => { const r = rec(o); return answerSales(understandSales(q, r)!, r); };
afterEach(() => { vi.unstubAllGlobals(); });

describe('what someone means', () => {
  const topic = (q: string) => understandSales(q, rec({ quotes: [quote({ createdBy: 'Bob Marsh' }), quote({ createdBy: 'Will Hope' })] }))?.topic ?? null;
  it.each<[string, SalesTopic | null]>([
    ['Which salesperson is converting the most leads?', 'people'], ['who’s winning the most quotes', 'people'], ['best rep last month', 'people'], ['how is my team doing at selling', 'people'], ['how is Bob doing?', 'people'], ['What’s Bob’s win rate', 'people'], ['will we win more quotes', 'forecast'],
    ['Why are we losing quotes?', 'why'], ['why do people say no', 'why'], ['what are the reasons we lost work', 'why'], ['why don’t they buy', 'why'],
    ['who do we lose to', 'rivals'], ['which competitors beat us', 'rivals'], ['who are we up against', 'rivals'],
    ['Which products have the best conversion rate?', 'products'], ['what sells best', 'products'], ['top selling items', 'products'],
    ['Where do our best customers come from?', 'sources'], ['which lead source works', 'sources'],
    ['Which customers are likely to buy again?', 'again'], ['who’s due another order', 'again'],
    ['What is holding up our pipeline?', 'stuck'], ['where are we stuck', 'stuck'], ['what’s slowing us down', 'stuck'],
    ['What should the sales team concentrate on this week?', 'focus'], ['who should I ring today', 'focus'], ['what should I do first', 'focus'],
    ['what are we going to sell next month', 'forecast'], ['sales forecast', 'forecast'], ['which are our best leads', 'leads'], ['any hot leads?', 'leads'],
    ['how many quotes are waiting', 'open'], ['how much is the pipeline worth', 'open'], ['what quotes are still out', 'open'],
    ['how many quotes do we win', 'rate'], ['conversion rate this year', 'rate'], ['how long does a quote take to get a yes', 'rate'],
    ['who have we not heard back from', 'open'], ['is anyone about to go cold', 'stuck'], ['what’s our hit rate', 'rate'], ['what do people buy most', 'bought'], ['which customers haven’t ordered in ages', 'lapsed'], ['who’s stopped buying from us', 'lapsed'],
    ['what’s the weather', null], ['', null], ['how much is in the bank', null],
  ])('%s', (q, t) => { expect(topic(q)).toBe(t); });
  it('answers its own examples, and reads when', () => {
    for (const q of SALES_EXAMPLES) expect(topic(q), q).not.toBeNull();
    expect(understandSales('quotes won last month', rec())!.period).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(understandSales('quotes won', rec())!.period).toMatchObject({ from: '2025-12-29', to: T });
  });
  it('is only passed on from the money box when it’s plainly about selling', () => {
    expect(['Why are we losing quotes?', 'Which salesperson wins the most?', 'who has the best win rate'].every(isAboutSelling)).toBe(true);
    expect([...EXAMPLES, 'am I losing money', 'sales last month', 'who’s my top customer', 'how much did I sell', 'what do I spend the most on'].some(isAboutSelling)).toBe(false);
  });
});

describe('won and lost', () => {
  it('counts one that ran out as lost, and leaves out drafts, old versions and other dates', () => {
    const quotes = [quote(), quote({ status: 'converted' }), quote({ status: 'declined', lostWhy: 'price' }), quote({ status: 'sent', validUntil: '2026-12-01' }), quote({ status: 'sent' }), quote({ status: 'draft', validUntil: '2026-12-01' }), quote({ status: 'superseded' }), quote({ decidedOn: '2025-01-01' })];
    const a = ask('how many quotes do we win', { quotes });
    expect(a.text).toBe('You won 2 of 4 answered quotes over the last year.');
    expect(a.rows.map((r) => r.says)).toEqual(['2, worth £200', '2, worth £200']);
    expect(ask('how many quotes did we win in March', { quotes }).text).toMatch(/No quotes were answered March 2026|nothing to go on/);
  });
  it('says why, and owns up when nobody wrote it down', () => {
    const no = (o: any) => quote({ status: 'declined', ...o });
    expect(ask('why are we losing quotes', { quotes: [no({ lostWhy: 'price' }), no({ lostWhy: 'price', lines: [line('x', 400)] }), no({ lostWhy: 'timing' }), no({})] }).text).toMatch(/: 2 of the 4 lost, worth £500\. 1 other has no reason written down\.$/);
    expect(ask('why are we losing quotes', { quotes: [no({}), no({})] }).text).toMatch(/nobody wrote down why/);
    expect(ask('why are we losing quotes', { quotes: [quote()] }).text).toMatch(/haven’t lost any/);
  });
  it('compares people only with enough to go on, and says when it could be luck', () => {
    const lose = { status: 'declined' };
    expect(ask('who wins the most quotes', { quotes: [...many(3, {}), ...many(1, { createdBy: 'Bob' })] }).text).toMatch(/isn’t enough to compare yet.*Ann has won 3 of 3/);
    const close = ask('who wins the most quotes', { quotes: [...many(7, {}), ...many(5, lose), ...many(6, { createdBy: 'Bob' }), ...many(6, { ...lose, createdBy: 'bob ' }), ...many(2, { createdBy: 'Cy' })] });
    expect(close.text).toBe('Ann has won 7 of 12 (58%) answered quotes. Next is Bob, at 6 of 12 (50%). With this many answers, the difference could be luck.');
    expect(close.rows.map((r) => [r.name, r.says])).toEqual([['Ann', '7 of 12 (58%)'], ['Bob', '6 of 12 (50%)'], ['Cy', '2 of 2']]);
    expect(ask('who wins the most quotes', { quotes: [...many(29, {}), ...many(1, lose), ...many(3, { createdBy: 'Bob' }), ...many(27, { ...lose, createdBy: 'Bob' })] }).text).not.toMatch(/luck/);
  });
  it('only shows staff their own', () => {
    const o = { everyone: false, me: 'bob', quotes: [...many(3, {}), quote({ createdBy: 'Bob' })] };
    for (const q of ['who wins the most quotes', 'how is Ann doing']) { const a = ask(q, o); expect(JSON.stringify(a), q).not.toMatch(/Ann/); }
    expect(ask('who wins the most quotes', o).rows).toHaveLength(1);
  });
  it('counts a product once a quote, and by where customers came from', () => {
    const quotes = [...many(10, { lines: [line('Gate'), line('gate')] }), ...many(4, { lines: [line('Fence')], contactId: 2 })];
    expect(ask('which products convert best', { quotes }).rows.map((r) => [r.name.toLowerCase(), r.says])).toEqual([['gate', '10 of 10 (100%)'], ['fence', '4 of 4']]);
    expect(ask('which lead source works best', { quotes, contacts: [{ id: 1, leadSource: 'Website' }, { id: 2 }] as any }).rows.map((r) => r.name)).toEqual(['Website', 'Not written down']);
  });
  it('names who you lose to only when it’s written down', () => {
    expect(ask('who do we lose to', { quotes: [quote({ status: 'declined', lostWhy: 'price', lostTo: 'Acme' }), quote({ rivals: ['Acme'] })] })).toMatchObject({ text: 'You’ve lost the most to Acme: 1 quote, worth £100.', rows: [{ says: 'Won 1 of 2 against them, lost 1 to them' }] });
    expect(ask('who do we lose to', { quotes: [quote({ status: 'declined' })] }).text).toMatch(/No competitor is written down/);
  });
});

describe('who’s about due again', () => {
  const due = (dates: string[], o: any = {}) => dueAgain(rec({ invoices: dates.map((d) => inv(1, 'Cafe', d, o)) }));
  it('needs three separate purchases at a steady pace', () => {
    expect(due(['2026-09-20', '2026-10-20', '2026-11-20'])).toMatchObject([{ every: 31, due: '2026-12-21' }]);
    expect(due(['2026-10-20', '2026-11-20'])).toEqual([]);
    expect(due(['2026-11-20', '2026-11-22', '2026-11-24'])).toEqual([]);
  });
  it('leaves out people who’ve stopped, aren’t due, or are billed by themselves', () => {
    expect(due(['2026-01-01', '2026-02-01', '2026-03-01'])).toEqual([]);
    expect(due(['2024-12-20', '2025-12-20', '2026-12-20'])).toEqual([]);
    expect(due(['2026-09-20', '2026-10-20', '2026-11-20'], { status: 'void' })).toEqual([]);
    expect(dueAgain(rec({ invoices: ['2026-09-20', '2026-10-20', '2026-11-20'].map((d) => ({ ...inv(1, 'Cafe', d), id: `rec-a-${d}` })) }))).toEqual([]);
    expect(dueAgain(rec({ contacts: [{ id: 1, isDeleted: true }] as any, invoices: ['2026-09-20', '2026-10-20', '2026-11-20'].map((d) => inv(1, 'Cafe', d)) }))).toEqual([]);
  });
  it('doesn’t use invoices for someone who can’t see them', () => {
    const invoices = ['2026-09-20', '2026-10-20', '2026-11-20'].map((d) => inv(1, 'Cafe', d));
    expect(dueAgain(rec({ money: false, invoices }))).toEqual([]);
    expect(dueAgain(rec({ money: false, quotes: ['2026-09-20', '2026-10-20', '2026-11-20'].map((decidedOn) => quote({ decidedOn })) }))).toHaveLength(1);
  });
});

describe('what to do', () => {
  const lead = (id: number, o: any = {}) => ({ id, name: `L${id}`, stage: 'Lead', createdAt: '2026-12-01T09:00:00Z', ...o });
  it('finds what’s stuck, by what it’s worth', () => {
    const a = ask('what’s holding up our pipeline', { quotes: [quote({ status: 'sent', sentAt: '2026-12-01T09:00:00Z' }), quote({ status: 'sent', sentAt: '2026-12-27T09:00:00Z' }), quote({ status: 'awaiting_approval', lines: [line('x', 900)], contactId: 3 })], contacts: [lead(1), lead(2), lead(4, { createdAt: '2026-12-27T09:00:00Z' })] as any });
    expect(a.text).toBe('Quotes waiting to be approved hold the most money: 1, worth £900.');
    expect(a.rows.map((r) => [r.name, r.says])).toEqual([['Quotes waiting to be approved', '1, worth £900'], ['Quotes with no answer for 14 days', '1, worth £100'], ['Leads with no quote after 14 days', '1']]);
    expect(ask('where are we stuck').text).toMatch(/Nothing’s stuck/);
  });
  it('puts agreed work first, and lists each customer once', () => {
    const a = ask('what should we concentrate on this week', {
      quotes: [quote({ contactId: 1, customerName: 'A', number: 'Q-A' }), quote({ contactId: 1, customerName: 'A', status: 'sent', validUntil: '2026-12-30' }), quote({ contactId: 2, customerName: 'B', status: 'sent', number: 'Q-B', validUntil: '2026-12-30' }), quote({ contactId: 5, customerName: 'E', convertedTo: { kind: 'job', ref: 'x' } })],
      contacts: [lead(1), lead(2), lead(3, { saidYesAt: '2026-12-27T09:00:00Z', dealValue: 50 })] as any,
      deals: [{ id: 'd', contactId: 2, state: 'open', expected: '2026-12-01', title: 'T', value: 9 }] as any,
    });
    expect(a.rows.map((r) => r.name)).toEqual(['A: said yes to Q-A. Get it booked', 'L3: has said they’ll order. Close it', 'B: Q-B runs out on 30 December 2026. Ring them']);
    expect(a.text).toBe('3 things are worth doing, starting with A: said yes to Q-A.');
  });
  it('keeps the business’s money out of the forecast for someone who can’t see it', () => {
    const o = { invoices: [inv(1, 'Cafe', '2026-12-05', { lines: [line('x', 7777)] })], quotes: [quote({ convertedTo: undefined })] };
    expect(JSON.stringify(ask('sales forecast', o))).toMatch(/7,777/);
    expect(JSON.stringify(ask('sales forecast', { ...o, money: false }))).not.toMatch(/7,777/);
    expect(ask('what will we sell next month', o).text).toMatch(/^Nothing’s recorded for January yet/);
  });
  it('copes with an empty business', () => { for (const q of [...SALES_EXAMPLES, 'best leads', 'open quotes', 'sales forecast', 'who do we lose to', 'which source of leads works', 'win rate']) expect(ask(q).text, q).toBeTruthy(); });
});

describe('the browser’s AI', () => {
  const ai = (reply: string) => { const seen: string[] = []; vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async (o: any) => { seen.push(o.initialPrompts[0].content); return { prompt: async (t: string) => { seen.push(t); return reply; }, destroy() {} }; } }); return seen; };
  it('only picks from the list, and only sees the question', async () => {
    const seen = ai('{"topic":"stuck"}');
    expect(await salesTopicWithAi('it’s all gone a bit gummy')).toBe('stuck');
    expect(seen[1]).toBe('it’s all gone a bit gummy');
    for (const bad of ['{"topic":"none"}', '{"topic":"toString"}', 'You should cut prices', 'null']) { ai(bad); expect(await salesTopicWithAi('x')).toBeNull(); }
  });
});

describe('faults found testing it on 28 December', () => {
  it('tells staff that a colleague’s figures are for a manager, whether there are any or not', () => {
    const o = { everyone: false, me: 'Bob', quotes: [...many(6, {}), ...many(5, { createdBy: 'Bob' })] };
    for (const quotes of [o.quotes, many(6, {})]) { const a = ask('how is Ann doing', { ...o, quotes }); expect(a.text).toMatch(/^Only a manager/); expect(a.rows).toEqual([]); expect(JSON.stringify(a)).not.toMatch(/\d/); }
    const both = ask('how are Ann and Bob doing', o); expect(both.text).toMatch(/^You won .*Only a manager/); expect(both.rows.map((r) => r.name)).toEqual(['Bob']);
    expect(ask('how is Ann doing', { quotes: o.quotes }).text).toMatch(/^Ann won/);
  });
  it('says what people buy most, from quotes they accepted', () => {
    const a = ask('what do people buy most', { quotes: [...many(3, { lines: [line('Fence', 50, 2)] }), quote({ lines: [line('Gate', 900)] }), ...many(5, { status: 'declined', lines: [line('Shed')] })] });
    expect(a.text).toBe('Fence is on 3 of the 4 quotes people accepted over the last year, worth £300.'); expect(a.rows.map((r) => r.name)).toEqual(['Fence', 'Gate']);
  });
  it('doesn’t make much of one quote, or none', () => { expect(ask('what do people buy most', { quotes: [quote()] }).text).toMatch(/too soon to say. It was for Gate/); expect(ask('which customers haven’t ordered in ages').text).toBe('Nobody has bought anything yet.'); });
  it('lists who’s stopped buying, only among customers this person can see', () => {
    const contacts = [{ id: 1, name: 'Old' }, { id: 2, name: 'New' }, { id: 3, name: 'Never' }, { id: 4, name: 'Gone', isDeleted: true }] as any, invoices = [inv(1, 'Old', '2026-02-01'), inv(2, 'New', '2026-02-01'), inv(2, 'New', '2026-12-01'), inv(4, 'Gone', '2026-01-01'), inv(9, 'Hidden', '2026-01-01')];
    const a = ask('which customers haven’t ordered in ages', { contacts, invoices }); expect(a.rows).toEqual([{ name: 'Old', says: expect.stringContaining('2026'), contactId: 1 }]);
    expect(ask('which customers haven’t ordered in ages', { contacts, invoices, money: false }).rows).toEqual([]);
  });
});
