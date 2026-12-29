import { afterEach, describe, expect, it, vi } from 'vitest';
import { answer, EXAMPLES, namesIn, Question, readPeriod, Records, understand } from '../packages/storage/src/ask';
import { forecast } from '../packages/storage/src/cashForecast';
import { aiState, understandWithAi } from '../packages/storage/src/askAi';
import type { JournalEntry } from '../packages/storage/src/db';

const T = '2026-12-27';
const inv = (customerName: string, number: string, issueDate: string, dueDate: string, price: number, paid = 0): any => ({ id: number, number, customerName, issueDate, dueDate, currency: 'GBP', fxRate: 1, status: paid >= price * 1.2 ? 'paid' : 'sent', lines: [{ description: '', quantity: 1, unitPrice: price, vatCode: 'standard' }], payments: paid ? [{ id: 'p', date: '2026-12-10', amount: paid, amountGBP: paid, method: 'Bank transfer' }] : [], reminders: [] });
const e = (entryDate: string, debitAccount: string, creditAccount: string, amount: number) => ({ entryDate, debitAccount, creditAccount, amount, reference: '', memo: '', reconciled: true, createdAt: '' }) as JournalEntry;
const r: Records = {
  today: T, startMonth: 4, flow: null,
  invoices: [inv('Harbour Café', 'INV-1', '2026-11-01', '2026-12-01', 1000), inv('Harbour Hotel Ltd', 'INV-2', '2026-12-20', '2027-01-20', 200), inv('May & Sons', 'INV-3', '2026-12-02', '2026-12-30', 500, 600)],
  bills: [{ counterparty: 'Timber Direct', category: 'Supplier Payable', type: 'outgoing', status: 'Pending', netAmount: 300, grossAmount: 360, invoiceDate: '2026-12-05' }, { counterparty: 'Jo', category: 'Expense Claim', type: 'outgoing', status: 'Pending', grossAmount: 40, timestamp: '2026-12-06' }],
  ledger: [e('2026-11-01', '1100 D', '4000 Sales Revenue', 1000), e('2026-12-20', '1100 D', '4000 Sales Revenue', 700), e('2025-12-20', '1100 D', '4000 Sales Revenue', 90), e('2026-11-05', '7300 Vehicles and Fuel', '1200 Bank Current Account', 80), e('2026-12-05', '7300 Vehicles and Fuel', '1200 Bank Current Account', 45.5), e('2026-12-05', '5000 Cost of Sales / Expense', '2100 C', 300)],
};
const topic = (q: string) => understand(q, r)?.topic ?? null;

describe('what someone means', () => {
  it.each<[string, Question['topic'] | null]>([
    ['Who owes me the most?', 'owed'], ['how much am I owed', 'owed'], ['any unpaid invoices?', 'owed'], ['whats outstanding', 'owed'],
    ['Who’s late paying?', 'late'], ['anything overdue', 'late'], ['who hasn’t paid me', 'late'], ['who should I chase?', 'late'],
    ['What bills do I need to pay?', 'bills'], ['what do I owe', 'bills'], ['how much do we owe suppliers', 'bills'], ['who do I owe money to', 'bills'], ['are any bills due', 'bills'],
    ['how much did I sell last month', 'sales'], ['turnover this year', 'sales'], ['What did I earn in October?', 'sales'], ['sales', 'sales'],
    ['What did I spend last month?', 'costs'], ['how much have I spent on fuel', 'costs'], ['petrol this quarter?', 'costs'], ['total expenses', 'costs'], ['what did insurance cost me', 'costs'], ['how much is rent', 'costs'],
    ['Am I making a profit?', 'profit'], ['did we make money last month', 'profit'], ['am I losing money', 'profit'], ['how am I doing?', 'profit'],
    ['Who’s my best customer?', 'customers'], ['biggest clients this year', 'customers'], ['who spends the most with us', 'customers'],
    ['what costs me the most?', 'biggest_costs'], ['biggest expense', 'biggest_costs'], ['where does my money go', 'biggest_costs'], ['what do I spend the most on', 'biggest_costs'],
    ['Will I run out of money?', 'cash'], ['cash flow', 'cash'], ['have I got enough money', 'cash'], ['can I cover my bills over the next few weeks', 'cash'], ['can we afford our costs', 'cash'], ['can I pay my suppliers this month', 'cash'], ['how much is in the bank', 'bank'], ['how much money do I have', 'bank'], ['How much VAT do I owe?', 'vat'], ['vat this quarter', 'vat'],
    ['how much does Harbour Café owe', 'customer'], ['what did harbour cafe pay', 'customer'], ['timber direct', null], ['how much have I spent with Timber Direct', 'supplier'], ['what do we owe timber', 'supplier'],
    ['do I owe HMRC anything', 'hmrc'], ['what do I owe the taxman', 'hmrc'], ['how much tax do I owe', 'hmrc'], ['is any PAYE due', 'hmrc'], ['when is my tax bill due', 'hmrc'], ['what did I pay HMRC', null], ['did I make a profit this tax year', 'profit'], ['who owes me this tax year', 'owed'], ['how much vat do I owe hmrc', 'vat'],
    ['how much did I invoice in November', 'sales'], ['what did we bill last month', 'sales'], ['who do I owe on a bill', 'bills'],
    ['hello', null], ['write me a poem', null], ['what is the weather', null], ['', null], ['???', null], ['should I hire someone', null],
  ])('%s', (q, t) => { if (q === 'timber direct') return expect(topic(q)).toBe('supplier'); expect(topic(q)).toBe(t); });
  it('knows its own examples', () => { for (const x of EXAMPLES) expect(topic(x), x).toBeTruthy(); });
});

describe('when', () => {
  it.each([
    ['today', T, T], ['yesterday', '2026-12-26', '2026-12-26'], ['this week', '2026-12-21', T], ['last week', '2026-12-14', '2026-12-20'], ['this month', '2026-12-01', T], ['last month', '2026-11-01', '2026-11-30'],
    ['this quarter', '2026-10-01', T], ['last quarter', '2026-07-01', '2026-09-30'], ['this year', '2026-04-01', T], ['last year', '2025-04-01', '2026-03-31'], ['this tax year', '2026-04-06', T], ['last tax year', '2025-04-06', '2026-04-05'],
    ['in October', '2026-10-01', '2026-10-31'], ['in feb', '2026-02-01', '2026-02-28'], ['October 2025', '2025-10-01', '2025-10-31'], ['since September', '2026-09-01', T], ['in 2025', '2025-01-01', '2025-12-31'], ['last 30 days', '2026-11-28', T], ['past 2 weeks', '2026-12-14', T], ['in May', '2026-05-01', '2026-05-31'],
  ])('%s', (q, from, to) => expect(readPeriod(q, T, 4)).toMatchObject({ from, to }));
  it('January, asked in January, for last month and last quarter', () => {
    expect(readPeriod('last month', '2027-01-10', 4)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(readPeriod('last quarter', '2027-01-10', 4)).toMatchObject({ from: '2026-10-01', to: '2026-12-31' });
    expect(readPeriod('last 3 months', '2027-01-31', 4)).toMatchObject({ to: '2027-01-31' });
  });
  it('doesn’t hear a date that isn’t there', () => { for (const q of ['may I spend more', 'who owes me', 'what did May & Sons pay', 'marching on']) expect(readPeriod(q, T, 4)).toBeNull(); });
});

const payday = [e('2026-11-30', '7050 Wages and Salaries', '2220 Wages Owed to Staff', 4000), e('2026-11-30', '7050 Wages and Salaries', '2221 PAYE and National Insurance Owed to HMRC', 800), e('2026-11-30', '7050 Wages and Salaries', '2230 Pension Contributions Owed', 350)];
describe('what’s owed and whether it can be paid, once there’s a payday', () => {
  const ledger = [e('2026-12-01', '1200 Bank Current Account', '1100 Trade Debtors', 1640), e('2026-12-01', '1100 D', '2200 VAT on Sales (Output)', 750.8), e('2026-12-02', '2201 VAT on Purchases (Input)', '2100 C', 100), e('2026-12-03', '2100 C', '2210 CIS Tax Owed to HMRC', 160), ...payday];
  const w: Records = { today: T, startMonth: 4, invoices: [], bills: [], ledger, flow: forecast({ today: T, invoices: [], ledger, bills: [], plan: { items: [] }, quarterly: false }) };
  const say = (q: string, x = w) => answer(understand(q, x)!, x);
  it('says money runs out when wages can’t be met, as the cash screen does, CIS tax included', () => { expect(say('will I run out of money').text).toBe('You could run short in the week of 27 December 2026. The lowest point is -£3,670.00, in the week of 27 December 2026.'); });
  it('counts wages, PAYE and pensions in what’s owed', () => {
    const a = say('what do I owe');
    expect(a).toMatchObject({ text: 'You owe £5,150.00. The most is to your staff, for take-home pay: £4,000.00.', open: 'payroll' });
    expect(a.rows).toHaveLength(3);
  });
  it('adds up what HMRC is owed', () => {
    const a = say('do I owe HMRC anything');
    expect(a.text).toBe('You owe HMRC £1,610.80, from what’s recorded.');
    expect(a.rows).toEqual([['PAYE and National Insurance', 800], ['CIS tax held back', 160], ['VAT so far', 650.8]]);
    expect(a.note).toContain('it was due by 22 December 2026');
    expect(say('do I owe HMRC anything', { ...w, quarterly: true, ledger: ledger.filter((x) => !x.creditAccount.startsWith('2210')) }).note).not.toContain('late');
  });
  it('drops it once it’s paid, and shows a VAT refund the right way round', () => {
    const paid = { ...w, ledger: [...payday, e('2026-12-22', '2221 PAYE and National Insurance Owed to HMRC', '1200 Bank Current Account', 800), e('2026-12-02', '2201 VAT on Purchases (Input)', '2100 C', 100)] };
    expect(say('do I owe HMRC anything', paid).text).toBe('Nothing is recorded as owed to HMRC. £100.00 is due back to you.');
    expect(say('do I owe HMRC anything', { ...w, ledger: [] }).text).toBe('Nothing is recorded as owed to HMRC.');
  });
});

describe('answers', () => {
  const say = (q: string) => answer(understand(q, r)!, r);
  it('says the right figures', () => {
    expect(say('who owes me').text).toBe('You’re owed £1,440.00. Harbour Café owes the most: £1,200.00. £1,200.00 is overdue.');
    expect(say('overdue').text).toContain('1 invoice is overdue, £1,200.00 in all. The oldest is Harbour Café’s, 26 days late.');
    expect(say('what do I owe').text).toBe('You owe £400.00. The most is to Timber Direct: £360.00.');
    expect(say('how much did I spend on fuel').text).toBe('Vehicles and fuel this year so far: £125.50.');
    expect(say('fuel last month').text).toContain('last month: £80.00');
    expect(say('what did I spend').text).toBe('You spent £425.50 this year so far.');
    expect(say('biggest cost').text).toBe('Your biggest cost this year so far is materials, stock and direct costs: £300.00 of £425.50.');
    expect(say('profit this year').text).toBe('A profit of £1,274.50 this year so far. The same dates a year before: £90.00.');
    expect(say('sales in december').text).toBe('Sales and other income December 2026: £700.00. The same dates a year before: £90.00.');
    expect(say('best customer').text).toBe('Harbour Café is your biggest customer this year so far: £1,000.00.');
    expect(say('how much is in the bank').text).toContain('-£125.50');
  });
  it('one customer, and asks when a name fits two', () => {
    expect(say('what does Harbour Café owe').text).toBe('Harbour Café owes you £1,200.00, and £1,200.00 of it is overdue.');
    expect(say('what did May & Sons pay').rows).toContainEqual(['Paid since you started', 600]);
    expect(say('what does harbour owe').text).toBe('Which one do you mean: Harbour Café and Harbour Hotel Ltd? Ask again with the whole name.');
    expect(namesIn('who is my best customer', ['Best Customer Services Ltd', 'Late Night Food'])).toEqual([]);
  });
  it('has something to say when there’s nothing there', () => {
    const none = { ...r, invoices: [], ledger: [], bills: [] };
    for (const x of [...EXAMPLES, 'vat', 'sales', 'bank balance', 'overdue', 'fuel']) { const a = answer(understand(x, none)!, none); expect(a.text, x).toBeTruthy(); expect(a.text).not.toMatch(/undefined|NaN|null/); }
  });
});

describe('the browser’s AI', () => {
  afterEach(() => vi.unstubAllGlobals());
  const asked: any[] = [];
  const ai = (reply: string, state = 'available') => vi.stubGlobal('LanguageModel', { availability: async () => state, create: async (o: any) => { asked.push(o); return { prompt: async (t: string, p: any) => { asked.push(t, p); return reply; }, destroy() {} }; } });
  it('is only used when it’s there', async () => {
    expect(await aiState()).toBe('none');
    ai('', 'downloadable'); expect(await aiState()).toBe('needs_download');
    ai('', 'unavailable'); expect(await aiState()).toBe('none');
    ai(''); expect(await aiState()).toBe('ready');
  });
  it('picks a question, sees no records, and Biscuit works out the answer', async () => {
    asked.length = 0; ai('{"topic":"costs","period":"last month","kind":"7300"}');
    const q = (await understandWithAi('how much has the motor drunk lately', r))!;
    expect(answer(q, r).text).toContain('Vehicles and fuel last month: £80.00');
    expect(JSON.stringify(asked)).not.toMatch(/Harbour|Timber|1000|INV/);
  });
  it('keeps the dates in the person’s own words', async () => { ai('{"topic":"sales","period":"last year","kind":"none"}'); expect((await understandWithAi('how did October go', r))!.period.from).toBe('2026-10-01'); });
  it.each(['{"topic":"none","period":"none","kind":"none"}', 'You made £9,999!', '{"topic":"constructor"}', '{"topic":"customer","names":["x"]}', 'null', ''])('ignores %s', async (reply) => { ai(reply); expect(await understandWithAi('eh', r)).toBeNull(); });
  it('ignores a kind that isn’t on the list', async () => { ai('{"topic":"costs","period":"none","kind":".*"}'); expect((await understandWithAi('eh', r))!.kind).toBeUndefined(); });
});
