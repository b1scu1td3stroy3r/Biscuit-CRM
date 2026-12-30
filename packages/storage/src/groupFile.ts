// packages/storage/src/groupFile.ts
//
// Seeing several companies' figures together. Each company saves one locked file
// of its account totals for some dates, and nothing about who it deals with. Head
// office opens them all with one code, and sees them side by side with a total.
//
// The total is only adding up. Group accounts also take out what the companies
// sold and owe each other, and an accountant has to say how. Until one has, this
// says so on the screen and in the download, and doesn't guess.

import { db } from './db';
import { needBooks } from './inMoney';
import { trialBalance } from './accountantPack';
import { validDate } from './leave';
import { loadInvoiceSettings } from './invoiceSettings';
import { newCode, openFile, sealFile, tidyCode } from './lockedFile';
import type { ReportRow } from './reports';
import { accountCode } from './vat';
import { home } from './homeCurrency';

export const HEAD_OFFICE_KEY = 'biscuit_head_office';
export const MAX_GROUP_FILE = 5 * 1024 * 1024;
export const MAX_COMPANIES = 200;
const KIND = { format: 'biscuit-group', version: 1, kind: 'totals' };
const MOST_ROWS = 5_000;

/** An account's total: more than nothing is a debit, less is a credit. Income and costs are for the dates; the rest is the balance on the last day. */
export interface GroupRow { account: string; amount: number }
export interface CompanyTotals {
  /** The same each time this company makes a file, so a newer one takes the place of an older. */
  id: string;
  company: string;
  currency: string;
  from: string;
  to: string;
  madeAt: string;
  rows: GroupRow[];
  /** Ledger entries that couldn't be counted. */
  problems: number;
}
interface Settings { id: string; code: string }

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').slice(0, max).trim();

// ---- each company ----

export async function headOfficeSettings(): Promise<Settings | null> {
  const v = (await db.settings.get(HEAD_OFFICE_KEY))?.value as Settings | undefined;
  return v?.id && tidyCode(v.code) ? v : null;
}

/** Keeps the code head office gave, or makes one for them to give to the others. */
export async function setGroupCode(typed?: string): Promise<Settings> {
  const code = typed === undefined ? newCode() : tidyCode(typed)?.match(/.{4}/g)?.join('-');
  if (!code) throw new Error('A code has 20 letters and numbers, such as ABCD-1234-… Check it was copied in full.');
  return db.transaction('rw', db.settings, async () => {
    const s = { id: (await headOfficeSettings())?.id ?? crypto.randomUUID(), code };
    await db.settings.put({ key: HEAD_OFFICE_KEY, value: s, updatedAt: new Date().toISOString() });
    return s;
  });
}

export async function buildTotals(from: string, to: string): Promise<CompanyTotals> {
  needBooks('This company’s totals come from its books');
  const s = await headOfficeSettings();
  if (!s) throw new Error('Add head office’s code first.');
  if (!validDate(from) || !validDate(to) || from > to) throw new Error('The start needs to be before the end.');
  const { company } = await loadInvoiceSettings();
  if (!company.name?.trim()) throw new Error('Add the company’s name first, in Finance → Invoices → Invoice settings.');
  const t = trialBalance(await db.journalEntries.toArray(), from, to);
  if (!t.rows.length) throw new Error('There’s nothing in the ledger up to that date.');
  return { id: s.id, company: company.name.trim(), currency: home(), from, to, madeAt: new Date().toISOString(), rows: t.rows.map((r) => ({ account: r.account, amount: (pence(r.debit) - pence(r.credit)) / 100 })), problems: t.problems };
}
export const sealTotals = (t: CompanyTotals, code: string) => sealFile(KIND, t, code);

// ---- head office ----

/** It's come from somebody else's computer, so nothing in it is taken as read. */
export async function openTotals(text: string, code: string): Promise<CompanyTotals> {
  const f = await openFile(KIND, text, code, { notOurs: 'That isn’t one of Biscuit CRM’s files for head office.', wrongKind: 'That’s a different kind of Biscuit CRM file.' });
  const bad = (why: string) => new Error(`That file can’t be used: ${why} Ask for a new one.`);
  const id = str(f?.id, 60), from = str(f?.from, 10), to = str(f?.to, 10), currency = str(f?.currency, 3);
  if (!/^[0-9a-f-]{36}$/.test(id)) throw bad('it doesn’t say which company it’s from.');
  if (!validDate(from) || !validDate(to) || from > to) throw bad('its dates aren’t right.');
  if (!/^[A-Z]{3}$/.test(currency)) throw bad('it doesn’t say which currency it’s in.');
  if (!Array.isArray(f.rows) || !f.rows.length || f.rows.length > MOST_ROWS) throw bad('its figures are missing.');
  const rows = f.rows.map((r: any): GroupRow => {
    const account = str(r?.account, 100);
    if (!account || typeof r.amount !== 'number' || !Number.isFinite(r.amount) || Math.abs(r.amount) > 1e12) throw bad('one of its figures isn’t a number.');
    return { account, amount: pence(r.amount) / 100 };
  });
  // Every ledger balances. If this doesn't, a figure is missing, and a total would hide it.
  if (rows.reduce((t: number, r: GroupRow) => t + pence(r.amount), 0) !== 0) throw bad('its figures don’t balance.');
  return { id, company: str(f.company, 200) || 'Unnamed company', currency, from, to, madeAt: str(f.madeAt, 30), rows, problems: Number.isInteger(f.problems) && f.problems > 0 ? f.problems : 0 };
}

/** Adds a company's file to the ones open, or says why it can't be added up with them. A newer one from the same company takes the old one's place. */
export function addTotals(open: CompanyTotals[], t: CompanyTotals): CompanyTotals[] {
  const others = open.filter((o) => o.id !== t.id), was = open.find((o) => o.id === t.id);
  if (was && was.madeAt > t.madeAt) throw new Error(`${t.company}: a newer file from them is already open.`);
  if (others.length >= MAX_COMPANIES) throw new Error(`Biscuit CRM can add up ${MAX_COMPANIES} companies at once.`);
  const first = others[0];
  if (first && (first.from !== t.from || first.to !== t.to)) throw new Error(`${t.company}: it’s for ${t.from} to ${t.to}, but the others are for ${first.from} to ${first.to}. Ask for one with the same dates.`);
  if (first && first.currency !== t.currency) throw new Error(`${t.company}: it’s in ${t.currency}, and the others are in ${first.currency}. Biscuit CRM can’t add those together yet.`);
  return [...others, t].sort((a, b) => a.company.localeCompare(b.company) || a.id.localeCompare(b.id));
}

const plain = (account: string) => account.replace(/^\s*\d+\s*/, '').trim();
/** Companies can give one number to different accounts, so the name has to match too. */
const keyOf = (account: string) => `${accountCode(account)}|${plain(account).toLowerCase().replace(/\s+/g, ' ')}`;

/** Profit and loss, then what's owned and owed: a figure for each company, in the order given, then the simple total. */
export function sideBySide(open: CompanyTotals[]): { profit: ReportRow[]; balance: ReportRow[] } {
  const n = open.length, by = new Map<string, { account: string; code: string; values: number[] }>();
  open.forEach((c, i) => { for (const r of c.rows) { const k = keyOf(r.account), row = by.get(k) ?? { account: r.account, code: accountCode(r.account), values: Array(n).fill(0) }; row.values[i] += pence(r.amount); by.set(k, row); } });
  const all = [...by.values()].sort((a, b) => a.code.localeCompare(b.code) || plain(a.account).localeCompare(plain(b.account)));
  const shown = (v: number[]) => [...v, v.reduce((t, x) => t + x, 0)].map((x) => x / 100 || 0);
  const part = (label: string, test: RegExp, sign: 1 | -1) => {
    const mine = all.filter((r) => test.test(r.code || '9')), total = Array.from({ length: n }, (_, i) => mine.reduce((t, r) => t + sign * r.values[i], 0));
    const rows: ReportRow[] = mine.length ? [{ kind: 'heading', label, values: [] }, ...mine.filter((r) => r.values.some((v) => v)).map((r): ReportRow => ({ kind: 'account', label: plain(r.account) || r.account, code: r.code, values: shown(r.values.map((v) => sign * v)) })), { kind: 'total', label: `Total ${label.toLowerCase()}`, values: shown(total) }] : [];
    return { rows, total };
  };
  const income = part('Income', /^4/, -1), direct = part('Direct costs', /^5/, 1), over = part('Overheads', /^[678]/, 1);
  const gross = income.total.map((x, i) => x - direct.total[i]), net = gross.map((x, i) => x - over.total[i]);
  const owns = part('What the businesses own', /^[01]/, 1), owes = part('What they owe', /^2/, -1), put = part('Put in, and profit from earlier years', /^[39]/, -1);
  if (!n) return { profit: [], balance: [] };
  return {
    profit: [...income.rows, ...direct.rows, { kind: 'total', label: 'Gross profit', values: shown(gross) }, ...over.rows, { kind: 'total', label: 'Net profit, before tax', values: shown(net) }],
    balance: [...owns.rows, ...owes.rows, { kind: 'total', label: 'Net assets', values: shown(owns.total.map((x, i) => x - owes.total[i])) }, ...put.rows,
      { kind: 'account', label: 'Profit for these dates', values: shown(net) }, { kind: 'total', label: 'Total, which matches net assets', values: shown(put.total.map((x, i) => x + net[i])) }],
  };
}

export const NOT_CONSOLIDATED = 'A simple total, not consolidated accounts. Anything the companies sold to each other, or owe each other, is counted in both.';
export function groupCsv(open: CompanyTotals[]): unknown[][] {
  const { profit, balance } = sideBySide(open), head = (t: string) => ['Code', t, ...open.map((c) => c.company), 'Simple total'];
  const lines = (rows: ReportRow[]) => rows.map((r) => [r.code ?? '', r.label, ...r.values.map((v) => v.toFixed(2))]);
  return [['Companies side by side', `${open[0]?.from} to ${open[0]?.to}`, open[0]?.currency], [NOT_CONSOLIDATED], [], head('Profit and loss'), ...lines(profit), [], head(`Balance sheet on ${open[0]?.to}`), ...lines(balance)];
}
