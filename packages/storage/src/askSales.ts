// packages/storage/src/askSales.ts
//
// Plain questions about sales, answered from the records. As with ask.ts, every
// figure and sentence is worked out here, so an answer can't be made up. It
// says what it counted, and when there's too little to go on. Nothing is saved.

import { locale, taxWord } from './country';
import { readPeriod, Period } from './ask';
import { Competitor, LOST_WHY } from './competitors';
import type { CallLog } from './db';
import type { Deal } from './deals';
import { addDays, daysBetween, invoiceTotals, ukDate } from './invoicing';
import { isOpenLead, scoreLeads } from './leadScore';
import { isExpired, Quote, quoteTotals } from './quoting';
import { ForecastRecords, range, salesForecast, withoutMoney } from './salesForecast';
import { ENOUGH_ANSWERS, outOf, wonAndLost } from './winLoss';
import { home } from './homeCurrency';

export const SALES_TOPICS = ['focus', 'why', 'rivals', 'people', 'products', 'sources', 'again', 'stuck', 'forecast', 'leads', 'open', 'rate', 'bought', 'lapsed'] as const;
export type SalesTopic = (typeof SALES_TOPICS)[number];
export interface SalesQuestion { topic: SalesTopic; period: Period; /** Colleagues who are named. */ names?: string[]; /** Months from now, for the forecast. */ ahead?: 0 | 1 | 2 }
export interface SalesRecords extends ForecastRecords {
  today: string;
  startMonth: number;
  /** The business's own way of scoring leads. */
  scoring?: import('./leadScoring').ScoreBook;
  calls: CallLog[];
  deals: Deal[];
  competitors: Competitor[];
  /** They can see the business's money, not only its quotes. */
  money: boolean;
  me: string;
  /** They can see how other people are doing. */
  everyone: boolean;
}
export interface SalesRow { name: string; says: string; /** For the bar, if the rows can be compared. */ size?: number; contactId?: number }
export interface SalesAnswer { text: string; rows: SalesRow[]; note?: string }

export const SALES_EXAMPLES = ['Why are we losing quotes?', 'What should we concentrate on this week?', 'Who’s winning the most quotes?', 'What’s holding up our pipeline?', 'Who’s likely to buy again?', 'Which products sell best from a quote?'];
/** The days after which a quote, or a lead without one, counts as stuck. */
export const QUIET_DAYS = 14;
/** No order for this long, and they've probably gone elsewhere. */
export const LAPSED_DAYS = 180;
const SOON = 7;

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (s: unknown) => { const d = String(s ?? '').slice(0, 10); return /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : ''; };
const middle = (n: number[]) => { const s = [...n].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

// ---- what they mean ----

const RULES: [SalesTopic, RegExp][] = [
  ['why', /\bwhy\b.*\b(los\w+|lost|declin\w+|turn(ed|ing)? (us|me|it|them) down|say(ing)? no|said no|not (win\w*|buy\w*)|dont .*(buy|win))\b|\b(reasons?|whats?) .*\b(los(e|t|ing|es)|declined)\b/],
  ['rivals', /\b(competitors?|competition|rivals?|(lose|losing|lost|up) (\w+ )?(to|against) (who|whom)|who (do|are|did) (we|i) (lose|losing|up|lost)\b.*\b(to|against)?)\b|\bwho .*\b(beat\w*|undercut\w*)\b/],
  ['lapsed', /\b(havent|hasnt|have not|has not|not|stopped|no longer|used to) (\w+ ){0,3}(order\w*|bought|buy\w*|purchas\w+)\b|\b(lapsed|lost|old|dormant|inactive) customers?\b|\b(customers?|who) .*\b(gone|drifted) (away|elsewhere)\b/],
  ['open', /\b(havent|hasnt|have not|has not|not|yet to) (\w+ )?(heard|hear|replied|reply|responded|answered|come back)\b|\bwaiting to hear\b/],
  ['bought', /\b(buy|bought|order|ordered|purchase[ds]?) (the )?most( often)?\b|\bmost (popular|bought|ordered)\b/],
  ['products', /\b(products?|items?|services?|things?|what) .*\b(conver\w+|win\w*|won|sells? (best|most|well)|best sell\w*|accepted|popular)\b|\b(best|top) (sell\w*|products?|items?)\b/],
  ['sources', /\b(where|which source|sources?|channels?|marketing) .*\b(leads?|customers?|enquir\w+|come from|coming from|work\w*|best)\b|\blead sources?\b/],
  ['again', /\b(buy|order|purchase|come back|back|due) (again|soon|next)\b|\b(again|repeat|reorder\w*|due (another|an) order)\b|\blikely to (buy|order|return)\b/],
  ['stuck', /\b(hold(ing)? (\w+ ){0,3}up|holdup|stuck|stall\w*|block\w*|bottleneck\w*|slow\w*|delay\w*|go(ing|ne|es)? (quiet|cold)|clog\w*|waiting on)\b/],
  ['focus', /\b(concentrate|focus|prioriti\w+|work on|do (first|next|this week|today)|should (we|i|the team|the sales team|sales) (\w+ )?(do|ring|call|chase|contact|concentrate|focus)|who (should|do|to) .*(ring|call|chase|contact))\b/],
  ['people', /\b(sales ?(person|people|man|men|woman|team|rep|reps|staff)|(my|our|the) team|reps?|staff|team ?mates?|colleagues?|who|whos)\b.*\b(conver\w+|win\w*|won|clos\w+|best|top|most|perform\w*|sell\w*|sold|doing|quot\w+)\b|\bbest (rep|seller|salesperson|closer)\b/],
  ['forecast', /\b(forecast|predict\w*|expect\w*|going to (sell|make|bring|win)|will (we|i) (sell|make|bring|win|hit)|coming (in|up)|next month)\b/],
  ['leads', /\b(best|hot|hottest|warm|top|good|strongest|ready) (\w+ )?(leads?|prospects?|enquir\w+)\b|\bleads? .*\b(best|hot|ready|likely|close)\b/],
  ['open', /\b(open|waiting|outstanding|live|current|unanswered|pending|sent) (\w+ )?(quotes?|quotations?|deals?)\b|\bquotes? .*\b(open|waiting|out|outstanding|unanswered)\b|\bpipeline .*\b(worth|value|big|total|much)\b|\b(worth|value|size|much|big) .*\bpipeline\b/],
  ['rate', /\b((win|hit|success|strike|closing) ?rate|conver\w+|(quotes?|deals?|leads?) .*\b(win|won|accept\w*|get|lost|lose)|(win|won|lose|lost|accept\w*) .*\b(quotes?|deals?|leads?)|how .*\bsales\b.*\b(going|doing)|how long .*(yes|answer|decide|accept))\b/],
];
/** Words that only mean this kind of question, so the money box knows to pass it on. */
const SELLING = /\b(quotes?|quotations?|leads?|pipeline|sales ?(person|people|team|reps?)|competitors?|rivals?|conver\w+|(win|hit|strike) ?rate)\b/;
export const isAboutSelling = (question: string) => SELLING.test(plain(question)) && RULES.some(([, re]) => re.test(plain(question)));

/** First names that are ordinary words too, so they only count with a surname. */
const WORDS = new Set('will may bill mark sue art rob hope joy grant chase june april august summer drew pat'.split(' '));
/** Colleagues a question mentions, by whole name or first name. */
function peopleIn(question: string, names: string[]): string[] {
  const q = ` ${plain(question)} `, all = [...new Set(names.map((n) => n.trim()).filter(Boolean))], whole = all.filter((n) => q.includes(` ${plain(n)} `) || q.includes(` ${plain(n)}s `));
  return whole.length ? whole : all.filter((n) => { const first = plain(n).split(' ')[0]; return first.length > 1 && !WORDS.has(first) && (q.includes(` ${first} `) || q.includes(` ${first}s `)); });
}

/** Which question this is. Null when it isn't one of these, so nothing is guessed. */
export function understandSales(question: string, r: Pick<SalesRecords, 'today' | 'startMonth' | 'quotes'>, said?: SalesTopic): SalesQuestion | null {
  const q = plain(question), names = peopleIn(question, r.quotes.map((x) => x.createdBy || ''));
  const topic = said ?? RULES.find(([, re]) => re.test(q))?.[0] ?? (names.length ? 'people' : undefined);
  if (!topic || !q) return null;
  const period = readPeriod(question, r.today, r.startMonth) ?? { from: addDays(r.today, -364), to: r.today, label: 'over the last year' };
  return { topic, period, ...(names.length && (topic === 'people' || topic === 'rate') ? { topic: 'people' as const, names } : {}), ...(topic === 'forecast' ? { ahead: / next month /.test(` ${q} `) ? 1 as const : 0 as const } : {}) };
}

// ---- the answers ----

interface Settled { q: Quote; won: boolean; on: string }
/** Quotes with an answer, on the same terms as won and lost: one that ran out unanswered is a no. */
export function settled(quotes: Quote[], today: string, p: Period): Settled[] {
  return quotes.flatMap((q) => {
    const won = q.status === 'accepted' || q.status === 'converted', ranOut = q.status === 'sent' && isExpired(q, today);
    if (!won && !ranOut && q.status !== 'declined') return [];
    const on = ranOut ? q.validUntil : day(q.decidedOn) || day(q.updatedAt);
    return on >= p.from && on <= p.to ? [{ q, won, on }] : [];
  });
}

interface Group { name: string; won: number; of: number }
const rateOf = (g: Group) => g.won / g.of;
/** Most often won first. Groups too small for a percentage come after, by how many they've won. */
function groups(list: Settled[], by: (q: Quote) => string[]): Group[] {
  const m = new Map<string, Group>();
  for (const { q, won } of list) for (const name of new Map(by(q).map((n) => [plain(n) || n, n])).values()) {
    const k = plain(name) || name, g = m.get(k) ?? { name, won: 0, of: 0 };
    g.of++; if (won) g.won++;
    m.set(k, g);
  }
  const big = (g: Group) => Number(g.of >= ENOUGH_ANSWERS);
  return [...m.values()].sort((a, b) => big(b) - big(a) || (big(a) ? rateOf(b) - rateOf(a) : 0) || b.won - a.won || a.of - b.of || a.name.localeCompare(b.name));
}
/** The best of some groups in words, and whether the lead could just be luck. */
function best(all: Group[], says: (g: Group) => string): string {
  const enough = all.filter((g) => g.of >= ENOUGH_ANSWERS);
  if (!enough.length) return `There isn’t enough to compare yet: that takes ${ENOUGH_ANSWERS} answered quotes each. So far, ${says(all[0])}.`;
  const [a, b] = enough;
  if (!b) return `${says(a).replace(/^./, (c) => c.toUpperCase())}.${all.length > 1 ? ` None of the others has ${ENOUGH_ANSWERS} answers yet.` : ''}`;
  const clear = range(a.won, a.of).low > range(b.won, b.of).high;
  return `${says(a).replace(/^./, (c) => c.toUpperCase())}. Next is ${b.name}, at ${outOf(b.won, b.of - b.won)}.${clear ? '' : ' With this many answers, the difference could be luck.'}`;
}
const asRows = (all: Group[]): SalesRow[] => all.map((g) => ({ name: g.name, says: outOf(g.won, g.of - g.won), ...(g.of >= ENOUGH_ANSWERS ? { size: rateOf(g) } : {}) }));
const COUNTED = 'A quote that ran out with no answer counts as lost.';

export interface DueAgain { name: string; contactId?: number; last: string; every: number; due: string }
/**
 * Customers who buy at a steady pace and are about due. It takes three separate
 * purchases to have a pace, and anyone more than one whole gap late has
 * probably stopped, so they aren't listed.
 */
export function dueAgain(r: Pick<SalesRecords, 'invoices' | 'quotes' | 'contacts' | 'money' | 'today'>): DueAgain[] {
  const by = new Map<string, { name: string; contactId?: number; days: string[] }>(), gone = new Set(r.contacts.filter((c) => c.isDeleted).map((c) => c.id));
  const add = (id: number | undefined, name: string, on: string) => { if (!on || on > r.today || (id != null && gone.has(id))) return; const k = id != null ? `#${id}` : plain(name), had = by.get(k); if (had) had.days.push(on); else by.set(k, { name, contactId: id, days: [on] }); };
  // Repeat invoices (recurring.ts gives them these IDs) go out by themselves, so they don't show anyone choosing to buy.
  if (r.money) { for (const i of r.invoices) if (i.status !== 'draft' && i.status !== 'void' && !i.id.startsWith('rec-') && invoiceTotals(i).net > 0) add(i.contactId, i.customerName, day(i.issueDate)); }
  else for (const q of r.quotes) if (q.status === 'accepted' || q.status === 'converted') add(q.contactId, q.customerName, day(q.decidedOn) || day(q.updatedAt));
  return [...by.values()].flatMap((c) => {
    // Within a week of each other is one job billed in parts.
    const days = [...new Set(c.days)].sort().reduce<string[]>((l, d) => (l.length && daysBetween(l.at(-1)!, d) < 7 ? l : [...l, d]), []);
    if (days.length < 3) return [];
    const every = Math.round(middle(days.slice(1).map((d, i) => daysBetween(days[i], d)))), last = days.at(-1)!, due = addDays(last, every), late = daysBetween(due, r.today);
    return late > every || late < -30 ? [] : [{ name: c.name, contactId: c.contactId, last, every, due }];
  }).sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
}

interface Stuck { what: string; count: number; value: number }
function stuck(r: SalesRecords): Stuck[] {
  const { today } = r, net = (l: Quote[]) => l.reduce((t, q) => t + quoteTotals(q).net, 0), live = r.quotes.filter((q) => !isExpired(q, today));
  const old = (at: unknown, n: number) => { const d = day(at); return !!d && daysBetween(d, today) >= n; };
  const quoted = new Set(r.quotes.filter((q) => q.status !== 'superseded').map((q) => q.contactId));
  const bare = r.contacts.filter((c) => isOpenLead(c) && !quoted.has(c.id) && old(c.createdAt, QUIET_DAYS)), late = r.deals.filter((d) => d.state === 'open' && d.expected && d.expected < today);
  const q = (what: string, l: Quote[]): Stuck => ({ what, count: l.length, value: net(l) });
  return [
    q('Quotes waiting to be approved', live.filter((x) => x.status === 'awaiting_approval')),
    q('Quotes approved, but not sent', live.filter((x) => x.status === 'approved')),
    q(`Quotes with no answer for ${QUIET_DAYS} days`, live.filter((x) => x.status === 'sent' && old(x.sentAt, QUIET_DAYS))),
    q('Quotes they’ve said yes to, with nothing done', r.quotes.filter((x) => x.status === 'accepted' && !x.convertedTo && old(x.decidedOn, 3))),
    { what: 'Deals past the day you expected', count: late.length, value: late.reduce((t, d) => t + d.value, 0) },
    { what: `Leads with no quote after ${QUIET_DAYS} days`, count: bare.length, value: bare.reduce((t, c) => t + (Number(c.dealValue) || 0), 0) },
  ].filter((s) => s.count).sort((a, b) => b.value - a.value || b.count - a.count);
}

/** What's worth somebody's time first: agreed work, then what will be lost by waiting, then what might come back. */
function focus(r: SalesRecords): SalesRow[] {
  const { today } = r, out: SalesRow[] = [], seen = new Set<string>();
  const add = (id: number | undefined, who: string, what: string, says = '') => { const k = id != null ? `#${id}` : plain(who); if (!seen.has(k)) { seen.add(k); out.push({ name: `${who}: ${what}`, says, contactId: id }); } };
  const big = (l: Quote[]) => l.map((q) => ({ q, net: quoteTotals(q).net })).sort((a, b) => b.net - a.net), sent = r.quotes.filter((q) => q.status === 'sent' && !isExpired(q, today));
  for (const { q, net } of big(r.quotes.filter((x) => x.status === 'accepted' && !x.convertedTo))) add(q.contactId, q.customerName, `said yes to ${q.number}. Get it booked`, gbp(net));
  const scores = scoreLeads(r.contacts, r, Date.parse(`${today}T12:00:00Z`));
  for (const c of r.contacts.filter((x) => isOpenLead(x) && scores.get(x.id!)?.band === 'hot')) add(c.id, c.company || c.name, 'has said they’ll order. Close it', c.dealValue ? gbp(Number(c.dealValue)) : '');
  for (const { q, net } of big(sent.filter((x) => daysBetween(today, x.validUntil) <= SOON))) add(q.contactId, q.customerName, `${q.number} runs out ${q.validUntil === today ? 'today' : `on ${ukDate(q.validUntil)}`}. Ring them`, gbp(net));
  for (const d of r.deals.filter((x) => x.state === 'open' && x.expected && x.expected < today).sort((a, b) => b.value - a.value)) { const c = r.contacts.find((x) => x.id === d.contactId); add(d.contactId, c?.company || c?.name || d.title, `${d.title} should have been settled by ${ukDate(d.expected!)}`, d.value ? gbp(d.value) : ''); }
  for (const { q, net } of big(sent.filter((x) => day(x.sentAt) && daysBetween(day(x.sentAt), today) >= QUIET_DAYS))) add(q.contactId, q.customerName, `no answer to ${q.number}. Ask what’s holding them up`, gbp(net));
  for (const c of dueAgain(r)) add(c.contactId, c.name, 'about due to buy again', `every ${c.every} days or so`);
  return out;
}

export function answerSales(q: SalesQuestion, r: SalesRecords): SalesAnswer {
  const { period: p } = q, done = settled(r.quotes, r.today, p), dates = p.from === '2000-01-01' ? `up to ${ukDate(p.to)}` : p.from === p.to ? ukDate(p.from) : `${ukDate(p.from)} to ${ukDate(p.to)}`;
  const none = { text: `No quotes were answered ${p.label}, so there’s nothing to go on.`, rows: [], note: `Quotes answered ${dates}. ${COUNTED}` };
  const basis = `Quotes answered ${dates}. ${COUNTED}`;
  switch (q.topic) {
    case 'why': {
      const w = wonAndLost(done.map((d) => d.q), r.contacts, r.competitors, r.today), known = w.why.filter((x) => x.why !== null), blank = w.why.find((x) => x.why === null)?.count ?? 0;
      if (!done.length) return none;
      if (!w.lost) return { text: `You haven’t lost any ${p.label}. ${some(w.won, 'quote was', 'quotes were')} accepted.`, rows: [], note: basis };
      return { text: known.length ? `The most common reason ${p.label} is “${LOST_WHY[known[0].why!].toLowerCase()}”: ${known[0].count} of the ${w.lost} lost, worth ${gbp(known[0].value)}.${blank ? ` ${some(blank, 'other has', 'others have')} no reason written down.` : ''}` : `${some(w.lost, 'quote was', 'quotes were')} lost ${p.label}, but nobody wrote down why. Choose a reason when a quote’s turned down, and this can answer.`, rows: w.why.map((x) => ({ name: x.why ? LOST_WHY[x.why] : 'No reason given', says: `${x.count}, worth ${gbp(x.value)}`, size: x.count })), note: basis };
    }
    case 'rivals': {
      const w = wonAndLost(done.map((d) => d.q), [], [], r.today), rows = w.rivals.filter((x) => x.won + x.lost).sort((a, b) => b.toThem - a.toThem || b.lost - a.lost);
      if (!rows.length) return { text: `No competitor is written down on a quote answered ${p.label}. Add who you’re up against to a customer, and this can answer.`, rows: [], note: basis };
      return { text: rows[0].toThem ? `You’ve lost the most to ${rows[0].name}: ${some(rows[0].toThem, 'quote')}, worth ${gbp(rows[0].toThemValue)}.` : `You’ve come up against ${rows[0].name} the most, but nobody’s written down losing one to them.`, rows: rows.map((x) => ({ name: x.name, says: `Won ${x.won} of ${x.won + x.lost} against them, lost ${x.toThem} to them`, size: x.lost })), note: `${basis} A quote only counts here if a competitor was written down.` };
    }
    case 'people': {
      const own = (n: string) => plain(n) === plain(r.me), mine = r.everyone ? done : done.filter((d) => own(d.q.createdBy));
      // Someone who can't see a colleague's figures is told so, not that the colleague has none.
      const others = r.everyone ? [] : (q.names ?? []).filter((n) => !own(n));
      if (others.length && !q.names!.some(own)) return { text: 'Only a manager can see how other people are doing. You can ask how you’re doing.', rows: [] };
      let all = groups(mine, (x) => [x.createdBy?.trim() || 'Nobody named']);
      if (q.names) all = all.filter((g) => q.names!.some((n) => plain(n) === plain(g.name)));
      const note = `By who wrote the quote. ${basis}${r.everyone ? ' It doesn’t show who had the harder ones.' : ' Your manager can see everybody’s.'}`;
      if (!all.length) return { text: r.everyone ? none.text : `None of your own quotes was answered ${p.label}.`, rows: [], note };
      if (others.length) return { text: `You won ${outOf(all[0].won, all[0].of - all[0].won)} ${p.label}. Only a manager can see how other people are doing.`, rows: asRows(all), note };
      return { text: q.names || !r.everyone ? `${q.names ? all[0].name : 'You'} won ${outOf(all[0].won, all[0].of - all[0].won)} ${p.label}.` : best(all, (g) => `${g.name} has won ${outOf(g.won, g.of - g.won)} answered quotes`), rows: asRows(all), note };
    }
    case 'products': {
      const all = groups(done, (x) => x.lines.filter((l) => l.quantity > 0 && l.description.trim()).map((l) => l.description.trim().slice(0, 80)));
      if (!all.length) return none;
      return { text: best(all, (g) => `quotes with ${g.name} on have won ${outOf(g.won, g.of - g.won)}`), rows: asRows(all), note: `${basis} A quote with several things on it counts for each, so this shows what’s on the quotes people accept, not why they accept them.` };
    }
    case 'bought': {
      const by = new Map<string, { name: string; quotes: number; worth: number }>(), won = done.filter((d) => d.won);
      for (const { q: x } of won) {
        const here = new Set<string>();
        for (const l of x.lines) { const name = l.description.trim().slice(0, 80), k = plain(name) || name; if (!(l.quantity > 0) || !name) continue; const g = by.get(k) ?? { name, quotes: 0, worth: 0 }; if (!here.has(k)) { here.add(k); g.quotes++; } g.worth += quoteTotals({ ...x, lines: [l] }).net; by.set(k, g); }
      }
      const all = [...by.values()].sort((a, b) => b.quotes - a.quotes || b.worth - a.worth || a.name.localeCompare(b.name));
      if (!all.length) return { text: `No quotes were accepted ${p.label}, so there’s nothing to go on.`, rows: [], note: `Quotes accepted ${dates}.` };
      if (won.length === 1) return { text: `Only one quote was accepted ${p.label}, so it’s too soon to say. It was for ${all.length === 1 ? all[0].name : some(all.length, 'thing')}.`, rows: all.map((g) => ({ name: g.name, says: `worth ${gbp(g.worth)}` })), note: `Quotes accepted ${dates}, before ${taxWord()}.` };
      const tie = all[1]?.quotes === all[0].quotes;
      return { text: `${tie ? 'It’s close. ' : ''}${all[0].name} is on ${all[0].quotes} of the ${some(won.length, 'quote')} people accepted ${p.label}, worth ${gbp(all[0].worth)}.`, rows: all.map((g) => ({ name: g.name, says: `${some(g.quotes, 'quote')}, worth ${gbp(g.worth)}`, size: g.quotes })), note: `Quotes accepted ${dates}, before ${taxWord()}. Sales that never had a quote aren’t in this.` };
    }
    case 'lapsed': {
      const last = new Map<number, string>(), add = (id: number | undefined, on: string) => { if (id != null && on && on <= r.today && on > (last.get(id) ?? '')) last.set(id, on); };
      if (r.money) for (const i of r.invoices) if (i.status !== 'draft' && i.status !== 'void' && invoiceTotals(i).net > 0) add(i.contactId, day(i.issueDate));
      for (const x of r.quotes) if (x.status === 'accepted' || x.status === 'converted') add(x.contactId, day(x.decidedOn) || day(x.updatedAt));
      if (!last.size) return { text: 'Nobody has bought anything yet.', rows: [], note: `From ${r.money ? 'invoices and accepted quotes' : 'accepted quotes'}.` };
      const all = r.contacts.filter((c) => !c.isDeleted && last.has(c.id!) && daysBetween(last.get(c.id!)!, r.today) >= LAPSED_DAYS).map((c) => ({ c, on: last.get(c.id!)! })).sort((a, b) => b.on.localeCompare(a.on));
      return { text: all.length ? `${some(all.length, 'customer has', 'customers have')} bought before, but not in the last six months. The most recent is ${all[0].c.company || all[0].c.name}, on ${ukDate(all[0].on)}.` : 'Every customer who’s bought from you has done so in the last six months.', rows: all.map(({ c, on }) => ({ name: c.company || c.name, says: `last on ${ukDate(on)}`, contactId: c.id })), note: `From ${r.money ? 'invoices and accepted quotes' : 'accepted quotes'}. The ones who left most recently are first, because they’re the likeliest to come back.` };
    }
    case 'sources': {
      const from = new Map(r.contacts.map((c) => [c.id, c.leadSource?.trim() || 'Not written down'])), all = groups(done, (x) => [from.get(x.contactId) ?? 'Not written down']), known = all.filter((g) => g.name !== 'Not written down');
      if (!all.length) return none;
      return { text: known.length ? best(known, (g) => `customers from ${g.name} have accepted ${outOf(g.won, g.of - g.won)}`) : 'Nobody has written down where these customers came from.', rows: asRows([...known, ...all.filter((g) => g.name === 'Not written down')]), note: `${basis} By the source on the customer’s record.` };
    }
    case 'rate': {
      if (!done.length) return none;
      const won = done.filter((d) => d.won), took = won.flatMap(({ q: x, on }) => (day(x.sentAt) && x.sentAt !== x.createdAt ? [Math.max(0, daysBetween(day(x.sentAt), on))] : []));
      const g = done.length >= ENOUGH_ANSWERS ? range(won.length, done.length) : null, sum = (l: Settled[]) => gbp(l.reduce((t, d) => t + quoteTotals(d.q).net, 0));
      return { text: `You won ${outOf(won.length, done.length - won.length)} answered quotes ${p.label}.${took.length >= ENOUGH_ANSWERS ? ` A yes usually takes ${some(Math.round(middle(took)), 'day')}.` : ''}`, rows: [{ name: 'Won', says: `${won.length}, worth ${sum(won)}`, size: won.length }, { name: 'Lost', says: `${done.length - won.length}, worth ${sum(done.filter((d) => !d.won))}`, size: done.length - won.length }], note: `${basis}${g ? ` With this many answers, your usual rate could be anywhere from ${Math.round(g.low * 100)}% to ${Math.round(g.high * 100)}%.` : ''}` };
    }
    case 'again': {
      const all = dueAgain(r);
      return { text: all.length ? `${some(all.length, 'customer is', 'customers are')} about due to buy again, going by how often they have before.` : 'Nobody’s about due. It takes three separate purchases to see how often someone buys.', rows: all.map((c) => ({ name: c.name, says: `every ${c.every} days or so, last on ${ukDate(c.last)}`, contactId: c.contactId })), note: `From the dates of their ${r.money ? 'invoices, not counting repeat ones' : 'accepted quotes'}. It’s a pattern, not a promise.` };
    }
    case 'stuck': {
      const all = stuck(r);
      return { text: all.length ? `${all[0].what} ${all[0].value ? 'hold the most money' : 'are the most common'}: ${all[0].count}${all[0].value ? `, worth ${gbp(all[0].value)}` : ''}.` : 'Nothing’s stuck. Every quote is moving, and no lead has been waiting long.', rows: all.map((s) => ({ name: s.what, says: `${s.count}${s.value ? `, worth ${gbp(s.value)}` : ''}`, size: s.value })), note: `As things are today, before ${taxWord()}. Something can be in more than one of these.` };
    }
    case 'focus': {
      const all = focus(r);
      return { text: all.length ? `${some(all.length, 'thing is', 'things are')} worth doing, starting with ${all[0].name.replace(/\. .*$/, '')}.` : 'Nothing’s pressing. It’s a good time to find new customers.', rows: all, note: 'Work they’ve agreed to comes first, then what you’d lose by waiting, then who might buy again. Each customer is listed once.' };
    }
    case 'leads': {
      const scores = scoreLeads(r.contacts, r, Date.parse(`${r.today}T12:00:00Z`)), all = r.contacts.flatMap((c) => { const s = isOpenLead(c) ? scores.get(c.id!) : undefined; return s && s.band !== 'cold' ? [{ c, s }] : []; }).sort((a, b) => b.s.score - a.s.score);
      return { text: all.length ? `${all[0].c.company || all[0].c.name} looks the strongest. ${some(all.filter((x) => x.s.band === 'hot').length, 'lead has', 'leads have')} said they’ll order, and ${all.filter((x) => x.s.band === 'warm').length} more look promising.` : 'No lead stands out yet. Calls, quotes and what they’ve said all count towards it.', rows: all.map(({ c, s }) => ({ name: c.company || c.name, says: [...s.reasons].sort((a, b) => b.points - a.points)[0]?.text ?? '', contactId: c.id })), note: 'By Biscuit CRM’s lead score, as shown on their record.' };
    }
    case 'open': {
      const all = r.quotes.filter((x) => x.status === 'sent' && !isExpired(x, r.today)).map((x) => ({ x, net: quoteTotals(x).net })).sort((a, b) => b.net - a.net);
      return { text: all.length ? `${some(all.length, 'quote is', 'quotes are')} waiting for an answer, worth ${gbp(all.reduce((t, x) => t + x.net, 0))}. The biggest is ${all[0].x.customerName}’s, at ${gbp(all[0].net)}.` : 'No quotes are waiting for an answer.', rows: all.map(({ x, net }) => ({ name: `${x.customerName}, ${x.number}`, says: gbp(net), size: net, contactId: x.contactId })), note: `Sent and still in date, before ${taxWord()}.` };
    }
    case 'forecast': {
      const m = (r.money ? salesForecast : withoutMoney)(r, r.today).months[q.ahead ?? 0], name = new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'long', timeZone: 'UTC' });
      if (!m.most && !m.invoiced) return { text: `Nothing’s recorded for ${name} yet: no agreed work, and no open quotes expected then.`, rows: [], note: 'On the same terms as the Sales forecast.' };
      return { text: m.likely === null ? `${gbp(m.agreed)} is agreed for ${name}, and at most ${gbp(m.most)} if every open quote is accepted. Fewer than ${ENOUGH_ANSWERS} quotes have been answered in the last year, so there’s no likely figure yet.` : `About ${gbp(m.likely)} is likely still to come in ${name}. ${gbp(m.agreed)} of it is agreed.`, rows: [...(m.invoiced ? [{ name: 'Already invoiced', says: gbp(m.invoiced), size: m.invoiced }] : []), { name: 'Agreed', says: gbp(m.agreed), size: m.agreed }, ...(m.likely === null ? [] : [{ name: 'Likely', says: gbp(m.likely), size: m.likely }]), { name: 'At most', says: gbp(m.most), size: m.most }], note: `Before ${taxWord()}, on the same terms as the Sales forecast.${r.money ? '' : ' It only counts quotes and people who’ve said they’ll order.'}` };
    }
  }
}
