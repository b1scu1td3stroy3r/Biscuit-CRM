// packages/storage/src/ask.ts
//
// Plain questions about the money, answered from the records. Every figure and
// every sentence is worked out here, so an answer can't be made up. If the
// words aren't recognised, the browser's own AI may be asked which question it
// is (askAi.ts), but it never sees a figure or writes an answer.

import { locale, taxWord, taxYearEnd, taxYearHere } from './country';
import type { JournalEntry } from './db';
import { toIsoDate } from './dates';
import { bankBalance, CashFlow } from './cashFlow';
import { CIS_ACCOUNTS, cisOwed } from './cis';
import { COST_KINDS } from './costKinds';
import { addDays, CREDIT_METHOD, daysOverdue, Invoice, invoiceTotals, isOpen, ukDate } from './invoicing';
import { yearStart } from './budgets';
import { OWED, OwedTo, stillOwed } from './payroll';
import { liveEntries } from './postings';
import { accountCode, ACCOUNTS, computeVatReturn } from './vat';
import { home, ukTax } from './homeCurrency';

export const TOPICS = ['owed', 'late', 'bills', 'sales', 'costs', 'profit', 'customers', 'biggest_costs', 'customer', 'supplier', 'bank', 'cash', 'vat', 'hmrc'] as const;
export type Topic = (typeof TOPICS)[number];
export interface Period { from: string; to: string; label: string }
export interface Question { topic: Topic; period: Period; /** An account code. */ kind?: string; /** Customers or suppliers whose name fits. More than one means we have to ask. */ names?: string[] }
export interface AskBill { counterparty?: string; category?: string; type?: string; status?: string; grossAmount?: number; netAmount?: number; invoiceDate?: string; timestamp?: string; reference?: string }
export interface Records { today: string; startMonth: number; invoices: Invoice[]; ledger: JournalEntry[]; bills: AskBill[]; flow: CashFlow | null; /** Pays HMRC every three months. */ quarterly?: boolean; /** Who to ask, if the books are in a folder this person can't open. */ booksWith?: string }
/** What can be answered from invoices alone. */
const WITHOUT_BOOKS = new Set<Question['topic']>(['owed', 'late', 'customers', 'customer']);
export interface Answer { text: string; rows: [string, number][]; note?: string; open?: 'invoices' | 'payables' | 'reports' | 'cash_flow' | 'tax_hmrc' | 'reconciliation' | 'payroll' }

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, '').replace(/[^a-z0-9£%]+/g, ' ').trim();

// ---- when ----

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/** Biscuit only knows what's owed on a return in the UK. */
const NOT_HERE = (): Answer => ({ text: 'Biscuit CRM doesn’t know your country’s tax returns, so it can’t say what you owe. What you’ve charged and paid is under Money, then Tax rates.', rows: [] });

/** The dates a question is about. Null if it doesn't say. Nothing runs past today. */
export function readPeriod(question: string, today: string, startMonth: number): Period | null {
  const q = plain(question), [y, m, d] = today.split('-').map(Number);
  const make = (from: string, to: string, label: string): Period => ({ from, to: to > today ? today : to, label });
  const last = /\b(last|previous|past)\b/.test(q), week = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  let hit: RegExpExecArray | null;
  if (/\btoday\b/.test(q)) return make(today, today, 'today');
  if (/\byesterday\b/.test(q)) return make(addDays(today, -1), addDays(today, -1), 'yesterday');
  if ((hit = /\b(?:last|past) (\d{1,3}) (day|week|month)s?\b/.exec(q))) { const n = Number(hit[1]); return n ? make(hit[2] === 'month' ? addDays(iso(y, m - 1 - n, Math.min(d, 28)), 1) : addDays(today, 1 - n * (hit[2] === 'week' ? 7 : 1)), today, `the last ${n} ${hit[2]}${n === 1 ? '' : 's'}`) : null; }
  if (/\btax year\b/.test(q)) { const s = taxYearHere(last ? addDays(taxYearHere(today), -1) : today); return make(s, taxYearEnd(s), last ? 'last tax year' : 'this tax year'); }
  if (/\bquarter\b/.test(q)) { const n = Math.floor((m - 1) / 3) * 3 - (last ? 3 : 0); return make(iso(y, n, 1), iso(y, n + 3, 0), last ? 'last quarter' : 'this quarter'); }
  if (/\bweek\b/.test(q)) { const s = addDays(today, -week - (last ? 7 : 0)); return make(s, addDays(s, 6), last ? 'last week' : 'this week'); }
  // "May" is a month only when something says so: "may I" isn't one.
  const named = MONTHS.map((n, i) => ({ i, at: new RegExp(i === 4 ? '\\b(?:in|since|during|for|from|last|this) may\\b|\\bmay \\d{4}\\b' : `\\b(?:${n}|${n.slice(0, 3)}${i === 8 ? '|sept' : ''})\\b`).exec(q) })).filter((x) => x.at);
  if (named.length) {
    const { i } = named[0], year = /\b(20\d\d)\b/.exec(q), yy = year ? Number(year[1]) : i + 1 > m ? y - 1 : y;
    const name = `${MONTHS[i][0].toUpperCase()}${MONTHS[i].slice(1)} ${yy}`;
    return /\bsince\b/.test(q) ? make(iso(yy, i, 1), today, `since ${name}`) : iso(yy, i, 1) > today ? null : make(iso(yy, i, 1), iso(yy, i + 1, 0), name);
  }
  if (/\bmonth\b/.test(q)) { const n = m - 1 - (last ? 1 : 0); return make(iso(y, n, 1), iso(y, n + 1, 0), last ? 'last month' : 'this month'); }
  if ((hit = /\b(20\d\d)\b/.exec(q)) && Number(hit[1]) <= y) return make(`${hit[1]}-01-01`, `${hit[1]}-12-31`, hit[1]);
  if (/\byear\b/.test(q)) { const s = yearStart(today, startMonth), from = last ? `${Number(s.slice(0, 4)) - 1}${s.slice(4)}` : s; return make(from, last ? addDays(s, -1) : today, last ? 'last year' : 'this year so far'); }
  if (/\b(ever|all time|in total|altogether)\b/.test(q)) return make('2000-01-01', today, 'since you started');
  return null;
}

// ---- what ----

const KINDS: [string, RegExp][] = [
  ['7300', /\b(fuel|petrol|diesel|vans?|vehicles?|cars?)\b/], ['7100', /\b(rent|rates)\b/], ['7200', /\b(electric\w*|gas|heating|power|energy|utilities)\b/], ['7850', /\binsurance\b/],
  ['7401', /\b(mileage|miles)\b/], ['7400', /\b(travel|trains?|taxis?|flights?|parking)\b/], ['7402', /\bhotels?\b/], ['7406', /\b(food|meals?|lunch\w*|subsistence)\b/], ['7403', /\bentertain\w*\b/],
  ['7506', /\b(software|subscriptions?|apps?)\b/], ['7502', /\b(phones?|internet|broadband|post|postage)\b/], ['7504', /\b(stationery|office supplies)\b/], ['7510', /\b(training|courses?)\b/],
  ['7650', /\b(advert\w*|marketing|ads)\b/], ['7600', /\b(accountant|accountancy|legal|solicitors?)\b/], ['7050', /\b(wages?|salar\w+|payroll|staff)\b/], ['5100', /\bsubcontract\w*|subbies\b/],
  ['7800', /\b(repairs?|maintenance)\b/], ['7901', /\b((bank|card|stripe) (fees?|charges?))\b/], ['5000', /\b(materials?|stock|supplies)\b/],
];
export const KIND_CODES = KINDS.map(([code]) => code);
export const KIND_WORDS = KINDS.map(([code]) => `${code} ${COST_KINDS.find((k) => accountCode(k.account) === code)?.label ?? 'Mileage'}`).join(', ');
const COMMON = new Set('the and ltd limited llp plc inc company services service group holdings solutions trading partners customer customers client clients supplier suppliers sample best top most year month week quarter money bank cash cost costs sale sales bill bills invoice invoices paid spend spent sold owed owes profit late much what which who how did does have has this last since from with fuel rent insurance travel software phone office training marketing legal repairs materials stock food home house work shop store'.split(' '));

/** Names from a list that a question mentions. A whole name wins over part of one. */
export function namesIn(question: string, names: string[]): string[] {
  const q = ` ${plain(question)} `, all = [...new Set(names.filter(Boolean))];
  const whole = all.filter((n) => plain(n).length > 2 && q.includes(` ${plain(n)} `));
  if (whole.length) { const most = Math.max(...whole.map((n) => plain(n).length)); return whole.filter((n) => plain(n).length === most); }
  return all.filter((n) => plain(n).split(' ').some((w) => w.length > 3 && !COMMON.has(w) && !MONTHS.includes(w) && q.includes(` ${w} `)));
}

const RULES: [Topic, RegExp][] = [
  ['vat', /\bvat\b/],
  // What's owed to HMRC now. "What did I pay HMRC" is about the past, and "this tax year" is only a date.
  ['hmrc', /^(?!.*\b(paid|spen[dt]\w*|did)\b).*(\b(hmrc|taxman|paye)\b|\btax (bill|due)\b|\bowe\b.*\btax\b(?! year)|\btax\b(?! year).*\bowe\b)/],
  ['cash', /\b(run(ning)? (out|short)|cash ?flow|forecast|enough (money|cash)|short of (money|cash)|afford|cover (my |our |the )?(bills?|costs?|outgoings?|wages?|payments?)|can (i|we) (cover|afford|keep up)|can (i|we) pay (my |our |the )?(bills?|suppliers?|staff|wages?|costs?|everyone|everything))\b/],
  ['bank', /\b(bank balance|balance|in the bank|(money|cash) (do|have) (i|we))\b/],
  ['late', /\b(overdue|late|chas(e|ing)|havent paid|hasnt paid|not paid)\b/],
  ['customers', /\b(best|top|biggest|largest|main|good) (\w+ )?(customers?|clients?)\b|\b(who|which (customers?|clients?)) (spen\w+|buys?|bought|pays?|paid|gives?|brings?)\b.*\bmost\b/],
  ['biggest_costs', /\b(biggest|largest|top|main|highest) (\w+ )?(costs?|expenses?|outgoings?|spend\w*|bills?)\b|\b(spen[dt]\w*|costs?|costing|money go\w*)\b.*\bmost\b|\bmost\b.*\b(spen[dt]\w*|costs?|costing)\b|\bwhere (does|is|did) .*money go/],
  ['bills', /\b(do|must|should|have|what|much|who) (i|we|do i|do we) (\w+ )?owe\b|\b(i|we) (still )?owe\b|\bbills? (are |is |do |i |we |have |to )*(due|pay|waiting|unpaid|coming)\b|\b(need|have|got) to pay\b|\bowe (to )?(my |our )?suppliers\b/],
  ['owed', /\b(owe[sd]?|owing|outstanding|unpaid|debtors?)\b/],
  ['profit', /\b(profit\w*|loss|losing|margins?|make (any )?money|made (any )?money|doing)\b/],
  ['costs', /\b(spen[dt]\w*|costs?|costing|expenses?|outgoings?|paid (out|for)|pay for)\b/],
  ['sales', /\b(sales|sell|sold|turnover|revenue|income|invoiced|billed|earn\w*|takings?|made|make|take|taken|bring|brought|coming in|came in)\b|\b(i|we) (invoice|bill)\b/],
];

/** Which question this is. Null when it isn't one of these, so nothing is guessed. */
export function understand(question: string, r: Pick<Records, 'today' | 'startMonth' | 'invoices' | 'bills'>): Question | null {
  const q = plain(question);
  if (!q) return null;
  const kind = KINDS.find(([, re]) => re.test(q))?.[0];
  const customers = namesIn(question, r.invoices.map((i) => i.customerName));
  const suppliers = customers.length ? [] : namesIn(question, r.bills.filter(isBill).map((b) => b.counterparty || ''));
  let topic = RULES.find(([, re]) => re.test(q))?.[0];
  const asked = readPeriod(question, r.today, r.startMonth);
  const period = asked ?? { from: yearStart(r.today, r.startMonth), to: r.today, label: 'this year so far' };
  if (customers.length && topic !== 'vat' && topic !== 'hmrc' && topic !== 'bank' && topic !== 'cash') return { topic: 'customer', period: asked ?? { from: '2000-01-01', to: r.today, label: 'since you started' }, names: customers };
  if (suppliers.length && (!topic || ['bills', 'owed', 'costs', 'biggest_costs', 'late'].includes(topic))) return { topic: 'supplier', period, names: suppliers };
  if (kind && (!topic || topic === 'sales' || topic === 'biggest_costs')) topic = 'costs';
  if (!topic) return null;
  return { topic, period, ...(topic === 'costs' && kind ? { kind } : {}) };
}

const isBill = (b: AskBill) => b.category === 'Supplier Payable';

// ---- the answers ----

const PAY_TO: Record<OwedTo, string> = { staff: 'Your staff, for take-home pay', hmrc: 'HMRC, for PAYE and National Insurance', pension: 'The pension provider', other: 'Other pay deductions' };
/** What's left on accounts that hold money owed, as a plus. */
const owedOn = (ledger: JournalEntry[], today: string, codes: string[]) => liveEntries(ledger).reduce((t, e) => t + (toIsoDate(e.entryDate) <= today ? pence(e.amount) * (Number(codes.includes(accountCode(e.creditAccount))) - Number(codes.includes(accountCode(e.debitAccount)))) : 0), 0) / 100;

const dates = (p: Period) => (p.from === '2000-01-01' ? `up to ${ukDate(p.to)}` : p.from === p.to ? ukDate(p.from) : `${ukDate(p.from)} to ${ukDate(p.to)}`);
const and = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const top = (by: Map<string, number>) => [...by].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]).map(([k, v]): [string, number] => [k, v / 100]);
const sum = (rows: [string, number][]) => rows.reduce((t, [, v]) => t + pence(v), 0) / 100;
const WAGES = 'Wages count once they’re in Payroll or posted from the bank, and courier costs once their bank lines are posted.';

/** Totals by account for income (4) or costs (5 to 8), income as a plus. */
function accounts(ledger: JournalEntry[], p: Period, which: RegExp, sign: 1 | -1): Map<string, { name: string; total: number }> {
  const by = new Map<string, { name: string; total: number }>();
  for (const e of ledger) {
    const date = toIsoDate(e.entryDate);
    if (!date || date < p.from || date > p.to) continue;
    for (const [a, s] of [[e.debitAccount, 1], [e.creditAccount, -1]] as const) {
      const code = accountCode(a);
      if (!which.test(code)) continue;
      const row = by.get(code) ?? { name: COST_KINDS.find((k) => accountCode(k.account) === code)?.label ?? a.replace(/^\s*\d+\s*/, ''), total: 0 };
      row.total += s * sign * pence(e.amount);
      by.set(code, row);
    }
  }
  return by;
}
const total = (m: Map<string, { total: number }>) => [...m.values()].reduce((t, r) => t + r.total, 0) / 100;
const yearBefore = (p: Period): Period => { const back = (d: string) => { const [y, m, x] = d.split('-').map(Number); return iso(y - 1, m - 1, Math.min(x, new Date(Date.UTC(y - 1, m, 0)).getUTCDate())); }; return { from: back(p.from), to: back(p.to), label: '' }; };
const before = (ledger: JournalEntry[], p: Period, f: (p: Period) => number) => { if (p.from < '2001') return ''; const was = f(yearBefore(p)); return was ? ` The same dates a year before: ${gbp(was)}.` : ''; };

export function answer(q: Question, r: Records): Answer {
  const { period: p } = q, open = r.invoices.filter(isOpen), inPeriod = (d?: string) => !!d && d.slice(0, 10) >= p.from && d.slice(0, 10) <= p.to;
  const balance = (i: Invoice) => pence(invoiceTotals(i).balance * i.fxRate), net = (i: Invoice) => pence(invoiceTotals(i).net * i.fxRate);
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  if (q.names && q.names.length > 1) return { text: `Which one do you mean: ${and(q.names.slice(0, 6))}? Ask again with the whole name.`, rows: [] };
  if (r.booksWith && !WITHOUT_BOOKS.has(q.topic)) return { text: `That’s in Money. Ask ${r.booksWith}.`, rows: [], note: 'You can still ask who owes you, what’s overdue, and about your customers.' };
  switch (q.topic) {
    case 'owed': {
      const by = new Map<string, number>(); for (const i of open) add(by, i.customerName, balance(i));
      const rows = top(by), late = open.filter((i) => daysOverdue(i, r.today) > 0).reduce((t, i) => t + balance(i), 0) / 100;
      return rows.length ? { text: `You’re owed ${gbp(sum(rows))}. ${rows.length === 1 ? `All of it by ${rows[0][0]}.` : `${rows[0][0]} owes the most: ${gbp(rows[0][1])}.`} ${late ? `${gbp(late)} is overdue.` : 'None of it is overdue.'}`, rows, note: `Unpaid invoices today, with any ${taxWord()}.`, open: 'invoices' } : { text: 'Nobody owes you anything on an issued invoice.', rows: [], open: 'invoices' };
    }
    case 'late': {
      const late = open.map((i) => ({ i, d: daysOverdue(i, r.today) })).filter((x) => x.d > 0).sort((a, b) => b.d - a.d);
      const rows = late.map(({ i, d }): [string, number] => [`${i.customerName} · ${i.number} · ${d} ${d === 1 ? 'day' : 'days'} late`, balance(i) / 100]);
      return rows.length ? { text: `${rows.length} ${rows.length === 1 ? 'invoice is' : 'invoices are'} overdue, ${gbp(sum(rows))} in all. The oldest is ${late[0].i.customerName}’s, ${late[0].d} ${late[0].d === 1 ? 'day' : 'days'} late.`, rows, open: 'invoices' } : { text: 'Nothing is overdue.', rows: [], open: 'invoices' };
    }
    case 'bills': {
      const by = new Map<string, number>(); for (const b of r.bills) if (b.type === 'outgoing' && b.status === 'Pending') add(by, b.counterparty || 'Unnamed', pence(b.grossAmount));
      const pay = stillOwed(r.ledger); for (const o of pay) add(by, PAY_TO[o.to], pence(o.amount));
      const rows = top(by);
      return rows.length ? { text: `You owe ${gbp(sum(rows))}. The most is to ${rows[0][0].replace(/^(Your|The|Other)/, (w) => w.toLowerCase())}: ${gbp(rows[0][1])}.`, rows, note: `Bills, refunds and expense claims waiting to be paid, and anything unpaid in Payroll. ${ukTax() ? 'VAT, CIS and other tax aren’t included: ask what you owe HMRC.' : 'Tax isn’t included.'}`, open: pay.length && Object.values(PAY_TO).includes(rows[0][0]) ? 'payroll' : 'payables' } : { text: 'You have no bills waiting to be paid.', rows: [], open: 'payables' };
    }
    case 'sales': { const f = (x: Period) => total(accounts(r.ledger, x, /^4/, -1)); return { text: `Sales and other income ${p.label}: ${gbp(f(p))}.${before(r.ledger, p, f)}`, rows: [], note: `Before ${taxWord()}, ${dates(p)}.`, open: 'reports' }; }
    case 'profit': {
      const inc = (x: Period) => total(accounts(r.ledger, x, /^4/, -1)), cost = (x: Period) => total(accounts(r.ledger, x, /^[5-8]/, 1)), f = (x: Period) => (pence(inc(x)) - pence(cost(x))) / 100, n = f(p);
      return { text: `${n < 0 ? `A loss of ${gbp(-n)}` : `A profit of ${gbp(n)}`} ${p.label}.${before(r.ledger, p, f)}`, rows: [['Sales and other income', inc(p)], ['Costs', cost(p)]], note: `${ukTax() ? 'Before tax and VAT' : 'Before tax'}, ${dates(p)}. ${WAGES}`, open: 'reports' };
    }
    case 'costs': case 'biggest_costs': {
      const all = accounts(r.ledger, p, /^[5-8]/, 1);
      if (q.kind) {
        const f = (x: Period) => [...accounts(r.ledger, x, new RegExp(q.kind === '7050' ? '^705[012]$' : `^${q.kind}$`), 1).values()].reduce((t, a) => t + a.total, 0) / 100; // wages come with what the employer pays on top

        const name = COST_KINDS.find((k) => accountCode(k.account) === q.kind)?.label ?? all.get(q.kind)?.name ?? (q.kind === '7401' ? 'Mileage' : 'That');
        return { text: `${name} ${p.label}: ${gbp(f(p))}.${before(r.ledger, p, f)}`, rows: [], note: `Before ${taxWord()} you can reclaim, ${dates(p)}. It only counts costs marked as this kind.${q.kind === '7050' ? ` ${WAGES}` : ''}`, open: 'reports' };
      }
      const rows = top(new Map([...all.values()].map((x) => [x.name, x.total]))), sumAll = total(all);
      if (!rows.length) return { text: `No costs are recorded ${p.label}.`, rows, note: `${dates(p)}. ${WAGES}`, open: 'reports' };
      return { text: q.topic === 'costs' ? `You spent ${gbp(sumAll)} ${p.label}.${before(r.ledger, p, (x) => total(accounts(r.ledger, x, /^[5-8]/, 1)))}` : `Your biggest cost ${p.label} is ${rows[0][0].toLowerCase()}: ${gbp(rows[0][1])} of ${gbp(sumAll)}.`, rows, note: `Before ${taxWord()} you can reclaim, ${dates(p)}. ${WAGES}`, open: 'reports' };
    }
    case 'customers': {
      const by = new Map<string, number>(); for (const i of r.invoices) if (i.status !== 'draft' && i.status !== 'void' && inPeriod(i.issueDate)) add(by, i.customerName, net(i));
      const rows = top(by);
      return rows.length ? { text: `${rows[0][0]} is your biggest customer ${p.label}: ${gbp(rows[0][1])}.`, rows, note: `Invoices issued ${dates(p)}, before ${taxWord()} and any credit notes.`, open: 'invoices' } : { text: `No invoices were issued ${p.label}.`, rows: [], open: 'invoices' };
    }
    case 'customer': {
      const name = q.names![0], mine = r.invoices.filter((i) => i.customerName === name && i.status !== 'draft' && i.status !== 'void');
      const owed = mine.filter(isOpen).reduce((t, i) => t + balance(i), 0) / 100, late = mine.filter((i) => isOpen(i) && daysOverdue(i, r.today) > 0).reduce((t, i) => t + balance(i), 0) / 100;
      const invoiced = mine.filter((i) => inPeriod(i.issueDate)).reduce((t, i) => t + pence(invoiceTotals(i).gross * i.fxRate), 0) / 100;
      const paid = mine.flatMap((i) => i.payments).filter((x) => x.method !== CREDIT_METHOD && inPeriod(x.date)).reduce((t, x) => t + pence(x.amountGBP), 0) / 100;
      return { text: `${name} ${owed ? `owes you ${gbp(owed)}${late ? `, and ${gbp(late)} of it is overdue` : ', none of it overdue'}` : 'doesn’t owe you anything'}.`, rows: [[`Invoiced ${p.label}`, invoiced], [`Paid ${p.label}`, paid], ['Owed today', owed]], note: `With any ${taxWord()}.`, open: 'invoices' };
    }
    case 'supplier': {
      const name = q.names![0], mine = r.bills.filter((b) => isBill(b) && b.counterparty === name);
      const spent = mine.filter((b) => inPeriod(toIsoDate(b.invoiceDate || b.timestamp))).reduce((t, b) => t + pence(b.netAmount), 0) / 100, owed = mine.filter((b) => b.status === 'Pending').reduce((t, b) => t + pence(b.grossAmount), 0) / 100;
      return { text: `${name} billed you ${gbp(spent)} ${p.label}. ${owed ? `You owe them ${gbp(owed)}.` : 'You don’t owe them anything.'}`, rows: [], note: `Bills dated ${dates(p)}, before ${taxWord()}. What’s owed includes it.`, open: 'payables' };
    }
    case 'bank': return { text: `Your bank account should have ${gbp(bankBalance(r.ledger, r.today))} in it.`, rows: [], note: 'From what’s recorded in Biscuit CRM. Your bank’s own figure is the right one.', open: 'reconciliation' };
    case 'cash': {
      if (!r.flow) return { text: 'There isn’t enough here to look ahead yet.', rows: [], open: 'cash_flow' };
      const { lowest, shortFrom } = r.flow;
      return { text: shortFrom ? `You could run short in the week of ${ukDate(shortFrom)}. The lowest point is ${gbp(lowest.amount)}, in the week of ${ukDate(lowest.week)}.` : `Your balance should stay above zero for the next 13 weeks. The lowest point is ${gbp(lowest.amount)}, in the week of ${ukDate(lowest.week)}.`, rows: [], note: `A forecast from unpaid invoices, bills${ukTax() ? ', what’s unpaid in Payroll, CIS tax' : ''} and the regular payments you’ve added. It won’t know about anything else, such as ${ukTax() ? 'VAT, other tax' : 'tax'} and future wages.`, open: 'cash_flow' };
    }
    case 'hmrc': {
      if (!ukTax()) return NOT_HERE();
      const rows = ([['PAYE and National Insurance', owedOn(r.ledger, r.today, [accountCode(OWED.hmrc.account)])], ['CIS tax held back', owedOn(r.ledger, r.today, [accountCode(CIS_ACCOUNTS.owed)])], ['VAT so far', owedOn(r.ledger, r.today, [accountCode(ACCOUNTS.outputVat), accountCode(ACCOUNTS.inputVat)])]] as [string, number][]).filter(([, n]) => n !== 0);
      const owe = sum(rows.filter(([, n]) => n > 0)), back = -sum(rows.filter(([, n]) => n < 0));
      const late = [...stillOwed(r.ledger, r.quarterly).filter((o) => o.to === 'hmrc'), ...cisOwed(r.ledger)].map((o) => o.due ?? '').filter((d) => d && d < r.today).sort();
      return { text: `${owe ? `You owe HMRC ${gbp(owe)}, from what’s recorded.` : 'Nothing is recorded as owed to HMRC.'}${back ? ` ${gbp(back)} is due back to you.` : ''}`, rows, note: `${late.length ? `Some of this may be late: it was due by ${ukDate(late[0])}. ` : ''}VAT builds up until your return is due, so it may not all need paying yet. Income Tax and Corporation Tax aren’t included.`, open: rows[0]?.[0].startsWith('PAYE') ? 'payroll' : 'tax_hmrc' };
    }
    case 'vat': {
      if (!ukTax()) return NOT_HERE();
      const v = computeVatReturn(r.ledger, p);
      return { text: v.box5 ? `VAT ${p.label}: ${gbp(v.box5)} ${v.payable ? 'to pay HMRC' : 'to get back from HMRC'}.` : `No VAT is due either way ${p.label}.`, rows: [['VAT on sales', v.box3], ['VAT to reclaim', v.box4]], note: `${dates(p)}. If your VAT period has different dates, use VAT and HMRC.${v.warnings.length ? ` ${v.warnings.join(' ')}` : ''}`, open: 'tax_hmrc' };
    }
  }
}

/** Ones that can be answered without the books. */
export const EXAMPLES_WITHOUT_BOOKS = ['Who owes me the most?', 'What’s overdue?', 'Who’s my best customer?'];
export const EXAMPLES = ['Who owes me the most?', 'What did I spend last month?', 'Am I making a profit?', 'What bills do I need to pay?', 'Who’s my best customer?', 'Will I run out of money?'];
