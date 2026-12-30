// packages/storage/src/adSpend.ts
//
// What adverts cost, from the files Google Ads and Meta let people download,
// next to the leads and sales that came from them (docs/marketing.md, Adverts).
// Nothing's fetched from either: somebody chooses a file. Amounts are in pence
// or cents. No database here: adSpendStore.ts does that.

import { BOTH_WAYS, isoDate, monthsFirst, norm, parseCsv } from './accountingImport';
import type { Contact } from './db';
import { belongsTo, type Invoice, invoiceTotals } from './invoicing';
import { moneyPaid } from './marketing';
import { tagOf } from './visits';
import type { Enquiry } from './webFormStore';
import { line } from './webForms';

export type AdSource = 'google' | 'meta' | 'other';
export const AD_SOURCE: Record<AdSource, string> = { google: 'Google Ads', meta: 'Facebook and Instagram', other: 'Somewhere else' };
export type Counts = [spend: number, clicks: number, shown: number];

/** One campaign's cost for a month, day by day, or for a whole period if that's all the file said. */
export interface AdSpend {
  id: string;
  source: AdSource;
  campaign: string;
  currency: string;
  /** The first and last day it covers. */
  from: string;
  to: string;
  days?: Record<string, Counts>;
  spend: number;
  clicks: number;
  shown: number;
  updatedAt: string;
}
/** Which leads are a campaign's: `link:` a tagged link's name, `lead:` a lead source, or empty for none. */
export interface AdLink { id: string; source: AdSource; campaign: string; to: string; updatedAt: string }

export interface AdFile {
  source: AdSource;
  /** Empty if the file doesn't say. */
  currency: string;
  daily: boolean;
  /** What the file covers. Empty if it doesn't say, so somebody has to. */
  from: string;
  to: string;
  campaigns: { name: string; days: Map<string, Counts>; total: Counts }[];
  spend: number;
  /** What the file says it all comes to, if it does. */
  said: number | null;
}
export const MAX_AD_FILE = 20 * 1024 * 1024, MAX_AD_CAMPAIGNS = 500;

/** Google's Excel files are in UTF-16, and everybody else's in UTF-8. */
export function adText(b: Uint8Array): string {
  const kind = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(kind).decode(b);
}

const REDO = 'Download it again as a CSV, and don’t open it in Excel first.';
/** "1,234.56", "£12" or "--" as pence. Null if it could be read two ways, such as "1.234,56". */
export function adMoney(raw: string): number | null {
  const t = raw.replace(/[\s\u00a0]/g, '').replace(/^(?:[A-Z]{3}|[£$€])/, '');
  if (!t || /^-+$/.test(t)) return 0;
  return /^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t) ? Math.round(Number(t.replace(/,/g, '')) * 100) : null;
}
const whole = (raw: string): number => { const n = adMoney(raw); return n === null ? 0 : Math.round(n / 100); };
const sum = (a: Counts, b: Counts): Counts => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const NONE: Counts = [0, 0, 0];

const SPEND = /^(cost|spend|totalspend|totalspent|amountspent([a-z]{3})?)$/;
const CAMPAIGN = ['campaign', 'campaignname'];
/** The dates Google puts above the table: "1 December 2026 - 29 December 2026", or "December 1, 2026 - December 29, 2026". */
function titleDates(rows: string[][]): [string, string] | null {
  for (const r of rows) {
    const t = r.filter(Boolean).join(', ').replace(/["“”]/g, ''), m = /^(\d{4}-\d\d-\d\d)\s*[-–—]\s*(\d{4}-\d\d-\d\d)$/.exec(t) ?? /^(.*\d{4})\s*[-–—]\s*(.*\d{4})$/.exec(t);
    if (!m) continue;
    const at = (s: string) => isoDate(s.trim().replace(/^(\p{L}+)\s+(\d{1,2}),?\s+(\d{4})$/u, '$2 $1 $3'));
    const [a, b] = [at(m[1]), at(m[2])];
    if (a && b && a <= b) return [a, b];
  }
  return null;
}

/** Reads a downloaded file. Throws, in plain words, rather than guess at an amount or a date. */
export function readAds(text: string): AdFile {
  const all = parseCsv(text), at = all.slice(0, 20).findIndex((r) => { const h = r.map(norm); return h.some((x) => CAMPAIGN.includes(x)) && h.some((x) => SPEND.test(x)); });
  if (at < 0) throw new Error('Biscuit CRM can’t find a campaign and what it cost in that file. It needs a column called Campaign, and one called Cost or Amount spent.');
  const heads = all[at].map(norm), col = (...names: string[]) => { for (const n of names) { const i = heads.indexOf(n); if (i >= 0) return i; } return -1; };
  const c = { name: col('campaignname', 'campaign'), spend: heads.findIndex((h) => SPEND.test(h)), clicks: col('linkclicks', 'clicks', 'clicksall'), shown: col('impr', 'impressions'), day: col('day', 'date'), start: col('reportingstarts'), end: col('reportingends'), currency: col('currencycode', 'currency', 'accountcurrency') };
  const body = all.slice(at + 1), cell = (r: string[], i: number) => (i < 0 ? '' : r[i] ?? '');
  const isTotal = (r: string[]) => /^totals?\b/i.test(r[0] ?? '') || /^(--)?$/.test(cell(r, c.name).trim());
  const totals = body.filter(isTotal).map((r) => adMoney(cell(r, c.spend))).filter((n): n is number => !!n), rows = body.filter((r) => !isTotal(r));
  if (!rows.length) throw new Error('There are no campaigns in that file.');

  const currencies = new Set([...rows.map((r) => cell(r, c.currency).toUpperCase()).filter((x) => /^[A-Z]{3}$/.test(x)), ...(/^amountspent([a-z]{3})$/.exec(heads[c.spend]) ?? []).slice(1).map((x) => x.toUpperCase())]);
  if (currencies.size > 1) throw new Error('That file has more than one currency in it. Download one account at a time.');

  // Meta gives a day as a period that starts and ends on it.
  const oneDay = c.day < 0 && c.start >= 0 && c.end >= 0 && rows.every((r) => cell(r, c.start) === cell(r, c.end)) && new Set(rows.map((r) => cell(r, c.start))).size > 1;
  const dayCol = c.day >= 0 ? c.day : oneDay ? c.start : -1, dated = [dayCol, c.start, c.end].filter((i) => i >= 0), written = rows.flatMap((r) => dated.map((i) => cell(r, i)));
  const us = monthsFirst(written);
  if (us === 'both') throw new Error(BOTH_WAYS);
  const slashed = written.filter((d) => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(d));
  // 03/04 could be March or April, and nothing else in the file settles it.
  if (slashed.length && slashed.every((d) => { const [a, b] = d.split(/[/.-]/).map(Number); return a <= 12 && b <= 12 && a !== b; })) throw new Error(`Biscuit CRM can’t tell whether the dates in that file are day first or month first. ${REDO}`);
  const date = (s: string) => { const d = isoDate(s, us); if (!d) throw new Error(`“${s.slice(0, 40)}” isn’t a date Biscuit CRM can read. ${REDO}`); return d; };

  const by = new Map<string, { name: string; days: Map<string, Counts>; total: Counts; loose: number }>();
  let first = '', last = '';
  const seen = (a: string, b: string) => { if (!first || a < first) first = a; if (!last || b > last) last = b; };
  for (const r of rows) {
    const name = line(cell(r, c.name), 200), raw = cell(r, c.spend), spend = adMoney(raw);
    if (spend === null) throw new Error(`“${raw.slice(0, 40)}” isn’t an amount Biscuit CRM can read, for ${name}. ${REDO}`);
    let x = by.get(name);
    if (!x) by.set(name, (x = { name, days: new Map(), total: NONE, loose: 0 }));
    const counts: Counts = [spend, whole(cell(r, c.clicks)), whole(cell(r, c.shown))];
    if (dayCol >= 0) {
      const d = cell(r, dayCol);
      if (!d.trim()) { x.loose += spend; continue; } // a campaign's own total, above its days
      const day = date(d);
      seen(day, day);
      x.days.set(day, sum(x.days.get(day) ?? NONE, counts));
    } else if (c.start >= 0 && c.end >= 0) seen(date(cell(r, c.start)), date(cell(r, c.end)));
    x.total = sum(x.total, counts);
  }
  if (by.size > MAX_AD_CAMPAIGNS) throw new Error(`That file has more than ${MAX_AD_CAMPAIGNS} campaigns. Download a shorter period, or fewer at a time.`);
  for (const x of by.values()) if (x.loose && Math.abs(x.loose - x.total[0]) > x.days.size + 1) throw new Error(`Some of the cost of ${x.name} has no day against it. ${REDO}`);

  const title = titleDates(all.slice(0, at)), campaigns = [...by.values()].map(({ loose: _, ...x }) => x), spend = campaigns.reduce((a, x) => a + x.total[0], 0);
  // The title's dates are what was asked for. The days in it can start later, if nothing was spent at first.
  if (title && (!first || (title[0] <= first && title[1] >= last))) [first, last] = title;
  const source: AdSource = c.start >= 0 || heads.some((h) => h.startsWith('amountspent')) ? 'meta' : heads[c.spend] === 'cost' && (heads.includes('impr') || heads.includes('currencycode') || heads.includes('campaignstatus') || !!title) ? 'google' : 'other';
  // The nearest of the file's own totals: Google gives several, for campaigns, the account and each kind of advert.
  const said = totals.length ? totals.reduce((a, t) => (Math.abs(t - spend) < Math.abs(a - spend) ? t : a)) : null;
  return { source, currency: [...currencies][0] ?? '', daily: dayCol >= 0, from: first, to: last, campaigns, spend, said };
}

// --------------------------------------------------------------- putting it in

const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
const added = (days: Record<string, Counts>) => Object.values(days).reduce(sum, NONE);
export interface Plan { put: Omit<AdSpend, 'id' | 'updatedAt'>[]; drop: string[]; /** Something here is being replaced. */ replaces: boolean }

/**
 * What to save, so no day is ever counted twice. A day in the file replaces the
 * same day here. A period's total replaces whatever it covers. A total here that
 * reaches outside the new file can't be split, so that's refused.
 */
export function planAds(f: AdFile, source: AdSource, currency: string, here: AdSpend[]): Plan {
  const put: Plan['put'] = [], drop = new Set<string>();
  let replaces = false;
  for (const c of f.campaigns) {
    const mine = here.filter((x) => x.source === source && x.campaign === c.name), months = new Map<string, Record<string, Counts>>();
    for (const x of mine) {
      if (x.days) { if (!f.daily && x.to >= f.from && x.from <= f.to) { // days here, and a total coming in over them
        const left = Object.fromEntries(Object.entries(x.days).filter(([d]) => d < f.from || d > f.to));
        if (Object.keys(left).length === Object.keys(x.days).length) continue;
        replaces = true; drop.add(x.id);
        if (Object.keys(left).length) months.set(x.from.slice(0, 7), left);
      } continue; }
      const touches = f.daily ? [...c.days.keys()].some((d) => d >= x.from && d <= x.to) : x.to >= f.from && x.from <= f.to;
      if (!touches) continue;
      if (x.from < f.from || x.to > f.to) throw new Error(`${c.name} already has one figure for ${x.from} to ${x.to}, which only partly overlaps this file. Biscuit CRM can’t tell how much to take off. Remove it first, or download the file again for the whole of that time.`);
      replaces = true; drop.add(x.id);
    }
    if (f.daily) {
      for (const [d, v] of c.days) { const m = d.slice(0, 7), was = mine.find((x) => x.days && x.from.slice(0, 7) === m); let days = months.get(m); if (!days) months.set(m, (days = { ...(was?.days ?? {}) })); if (Object.hasOwn(days, d)) replaces = true; days[d] = v; }
    } else put.push({ source, campaign: c.name, currency, from: f.from, to: f.to, spend: c.total[0], clicks: c.total[1], shown: c.total[2] });
    for (const [m, days] of months) { const [spend, clicks, shown] = added(days); put.push({ source, campaign: c.name, currency, from: `${m}-01`, to: monthEnd(m), days, spend, clicks, shown }); }
  }
  return { put, drop: [...drop], replaces };
}

// ----------------------------------------------------------------- the results

const PLACE = /^(link:[a-z0-9][a-z0-9._-]{0,39}|lead:.{1,120})$/;
export const goodPlace = (v: unknown): v is string => typeof v === 'string' && PLACE.test(v);
export const placeWords = (to: string) => (to.startsWith('link:') ? `Link: ${to.slice(5)}` : `Lead source: ${to.slice(5)}`);
const keyOf = (x: Pick<AdSpend, 'source' | 'campaign'>) => `${x.source}|${x.campaign}`;

export interface AdRow {
  key: string;
  /** More than one if they share a link or a lead source: their leads can't be told apart. */
  campaigns: { source: AdSource; name: string; /** Matched because the names are the same, not by somebody. */ auto: boolean }[];
  /** Null if nobody's said which leads are its. */
  to: string | null;
  spend: number; clicks: number;
  leads: number; bought: number;
  /** Paid by those leads, before VAT, in pence. */
  paid: number;
}
export interface AdFigures {
  rows: AdRow[];
  spend: number;
  /** Spent on campaigns with leads matched, which is all that `leads` and `paid` can be set against. */
  matched: number;
  leads: number; bought: number; paid: number;
  /** In files for a whole period that starts before this one, so it can't be shared out. */
  leftOut: number;
  /** Everything a campaign could be matched to. */
  places: string[];
}
export interface AdRecords { spend: AdSpend[]; links: AdLink[]; contacts: Contact[]; enquiries: Enquiry[]; invoices: Invoice[]; currency: string }

/** `days` null is all time. */
export function adFigures(r: AdRecords, days: number | null, today: string): AdFigures {
  const start = days === null ? '' : new Date(Date.parse(today) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const live = new Map(r.contacts.filter((c) => !c.isDeleted).map((c) => [c.id!, c])), arrivals = r.enquiries.filter((e) => e.status !== 'spam' && !e.via && e.added && e.contactId !== undefined && e.from?.startsWith('link:'));
  const places = [...new Set([...r.enquiries.flatMap((e) => (e.from?.startsWith('link:') ? [e.from] : [])), ...r.links.map((l) => l.to), ...[...live.values()].flatMap((c) => (c.leadSource?.trim() ? [`lead:${c.leadSource.trim().slice(0, 120)}`] : []))])].filter(goodPlace).sort((a, b) => a.localeCompare(b));
  const chosen = new Map(r.links.map((l) => [keyOf(l), l.to]));

  // Each campaign's cost in the period, and the first day of it.
  const cost = new Map<string, { source: AdSource; name: string; spend: number; clicks: number; first: string }>();
  let leftOut = 0;
  for (const x of r.spend) {
    if (x.currency !== r.currency) continue;
    let got: Counts = NONE, first = '';
    if (x.days) for (const [d, v] of Object.entries(x.days)) { if (d >= start && (days === null || d <= today)) { got = sum(got, v); if (v[0] && (!first || d < first)) first = d; } }
    else if (x.from >= start) { got = [x.spend, x.clicks, x.shown]; first = x.from; }
    else { if (x.to >= start) leftOut += x.spend; continue; }
    if (!first) continue;
    const k = keyOf(x), had = cost.get(k);
    if (had) { had.spend += got[0]; had.clicks += got[1]; if (first < had.first) had.first = first; } else cost.set(k, { source: x.source, name: x.campaign, spend: got[0], clicks: got[1], first });
  }

  const same = (name: string) => { const tag = `link:${tagOf(name)}`, source = `lead:${name}`.toLowerCase(); return places.find((p) => p === tag) ?? places.find((p) => p.toLowerCase() === source) ?? null; };
  const rows = new Map<string, AdRow & { first: string }>();
  for (const [k, c] of cost) {
    const said = chosen.get(k), auto = said === undefined, to = auto ? same(c.name) : goodPlace(said) ? said : null, key = to ?? k, had = rows.get(key), it = { source: c.source, name: c.name, auto: auto && !!to };
    if (had) { had.campaigns.push(it); had.spend += c.spend; had.clicks += c.clicks; if (c.first < had.first) had.first = c.first; }
    else rows.set(key, { key, campaigns: [it], to, spend: c.spend, clicks: c.clicks, leads: 0, bought: 0, paid: 0, first: c.first });
  }

  const invoices = r.invoices.filter((i) => i.status !== 'draft' && i.status !== 'void'), bySync = new Map<string, Invoice[]>(), byId = new Map<number, Invoice[]>();
  const put = <K,>(m: Map<K, Invoice[]>, k: K, i: Invoice) => { const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); };
  for (const i of invoices) { if (i.contactSyncId) put(bySync, i.contactSyncId, i); if (i.contactId !== undefined) put(byId, i.contactId, i); }
  const outcome = (ids: Iterable<number>) => {
    let leads = 0, bought = 0, paid = 0;
    for (const id of ids) {
      const c = live.get(id)!, mine = [...new Set([...(bySync.get((c as any).syncId) ?? []), ...(byId.get(id) ?? [])])].filter((i) => belongsTo(i, c));
      leads++;
      if (mine.length) bought++;
      // The advert's cost has no VAT in it, so neither does this.
      for (const i of mine) { const t = invoiceTotals(i); paid += moneyPaid(i) * 100 * (t.grossGBP ? t.netGBP / t.grossGBP : 1); }
    }
    return { leads, bought, paid: Math.round(paid) };
  };
  const everybody = new Set<number>();
  let matched = 0;
  const out = [...rows.values()].map(({ first, ...row }): AdRow => {
    if (!row.to) return row;
    matched += row.spend;
    // Leads from before the first day paid for would make it look cheaper than it was.
    const since = (d?: string) => !!d && d.slice(0, 10) >= first && (days === null || d.slice(0, 10) <= today), ids = new Set<number>();
    if (row.to.startsWith('link:')) { for (const e of arrivals) if (e.from === row.to && since(e.receivedAt) && live.has(e.contactId!)) ids.add(e.contactId!); }
    else for (const [id, c] of live) if (c.leadSource?.trim() === row.to.slice(5) && since(c.createdAt)) ids.add(id);
    for (const id of ids) everybody.add(id);
    return { ...row, ...outcome(ids) };
  }).sort((a, b) => b.spend - a.spend || a.key.localeCompare(b.key));
  return { rows: out, spend: out.reduce((a, x) => a + x.spend, 0), matched, ...outcome(everybody), leftOut, places };
}
/** Fewer leads than this, and one sale either way changes everything. */
export const FEW_LEADS = 10;
