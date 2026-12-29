// packages/storage/src/contracts.ts
//
// Contracts with customers, suppliers and staff. Rules only; saving is in
// contractStore.ts.
//
// A contract is written as a draft, then locked. Locking fills in names and
// dates and gives it a version number, and only a locked version can be signed.
// Each signature is sealed over the exact words and terms, so a change made
// afterwards shows. When it ends, and the last day to give notice, are worked
// out from its terms, so nobody has to keep them up to date.

import { locale } from './country';
import { blocks, HIDDEN } from './contractWords';
import { addDays, ukDate } from './invoicing';
import { safe } from './invoicePdf';
import { occurrence } from './recurring';
import { signatureDigest } from './signatureDigest';
import { receiptKind } from './expenses';
import { home } from './homeCurrency';

export type Side = 'customer' | 'supplier' | 'staff' | 'other';
export const SIDES: Record<Side, string> = { customer: 'Customer', supplier: 'Supplier', staff: 'Someone on your team', other: 'Someone else' };
export type Per = 'once' | 'month' | 'year';
export const PER: Record<Per, string> = { once: 'in total', month: 'a month', year: 'a year' };

export interface Signature {
  name: string; at: string;
  /** The drawing. Empty for one made in the customer portal. */
  data: string;
  seal: string;
  portal?: PortalProof;
}
/** What's known about a signature typed in the customer portal, sealed along with it. */
export interface PortalProof {
  /** What the portal said was signed (contractRef). */
  ref: string;
  /** The access link it was signed with, and the address that was sent to. */
  access: string; sentTo: string;
  /** Whether they were given a code another way. It's only ever confirmed if it matched. */
  code: 'matched' | 'none';
  confirmedBy: string; confirmedAt: string;
}
/** Someone's asked the customer to sign it in their portal (portalSigning.ts). */
export interface SignAsk { who: string; by: string; /** Given by phone or in person, never by email. */ code?: string; at: string; askedBy: string }

export interface Terms {
  title: string;
  side: Side;
  contactId?: number;
  vendorId?: string;
  partyName: string;
  partyEmail?: string;
  /** What's written, with {{gaps}}. Lines starting with # are headings. */
  text: string;
  value?: number;
  per?: Per;
  start?: string;
  /** Its last day, or the last day of the first term if it renews. */
  end?: string;
  /** Renews by itself for this many months at a time. */
  renewMonths?: number;
  noticeDays?: number;
  /** Stays on this computer and in its backups; never shared by team sync. */
  onlyHere?: boolean;
}
export interface Contract extends Terms {
  id: string;
  status: 'draft' | 'locked' | 'signed';
  /** How many times it has been locked. */
  version: number;
  /** The locked words, with every gap filled in. */
  final?: string;
  /** Your business's name when it was locked. */
  ourName?: string;
  ours?: Signature;
  theirs?: Signature;
  signedOn?: string;
  ask?: SignAsk;
  /** Set once someone has given notice, or it was ended another way. */
  ending?: { on: string; by: 'us' | 'them'; lastDay: string };
  createdAt: string;
  updatedAt: string;
}
export interface ContractLog {
  id: string; contractId: string; at: string; by: string; what: string;
  /** The words of a locked version. */
  version?: number; text?: string;
  /** A signed copy: a picture or PDF as a data address. */
  name?: string; data?: string;
  onlyHere?: boolean;
}
export interface Clause { id: string; title: string; text: string; updatedAt: string }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown) => (typeof v === 'string' && DATE.test(v) && Number.isFinite(Date.parse(v)) ? v : undefined);
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const whole = (v: unknown, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : undefined);
const MOST_TEXT = 200_000;

// --------------------------------------------------------------- key dates

/** The last day of term n, counting from 0. Terms follow on from the day after, so one ending on 28 February is followed by one ending on 31 March. */
export const termEnd = (c: Pick<Terms, 'end' | 'renewMonths'>, n: number) => (n && c.renewMonths ? addDays(occurrence({ start: addDays(c.end!, 1), every: c.renewMonths, unit: 'month' }, n), -1) : c.end!);

/** The first term's end that `ok` accepts, or undefined. */
function findTerm(c: Pick<Terms, 'end' | 'renewMonths'>, ok: (end: string) => boolean): string | undefined {
  if (!c.end) return undefined;
  for (let n = 0; n < 1200; n++) {
    const e = termEnd(c, n);
    if (ok(e)) return e;
    if (!c.renewMonths) return undefined;
  }
}

/** If notice were given on this day, the last day it would run to. */
export function earliestEnd(c: Pick<Terms, 'end' | 'renewMonths' | 'noticeDays'>, on: string): string {
  const after = addDays(on, c.noticeDays ?? 0);
  if (!c.end) return after;
  return findTerm(c, (e) => e >= after) ?? c.end;
}

export const WARN_DAYS = 60;
export type State = 'draft' | 'locked' | 'decide' | 'ending' | 'renewing' | 'ended' | 'running';
export interface KeyDates { state: State; /** The current term's last day. */ endsOn?: string; /** The last day notice stops it renewing. */ noticeBy?: string }

/** Where a contract stands today. */
export function keyDates(c: Contract, today: string): KeyDates {
  if (c.status !== 'signed') return { state: c.status };
  if (c.ending) return { state: c.ending.lastDay < today ? 'ended' : 'ending', endsOn: c.ending.lastDay };
  if (!c.end) return { state: 'running' };
  if (!c.renewMonths) return { state: c.end < today ? 'ended' : c.end <= addDays(today, WARN_DAYS) ? 'ending' : 'running', endsOn: c.end };
  const endsOn = findTerm(c, (e) => e >= today) ?? c.end, noticeBy = addDays(endsOn, -(c.noticeDays ?? 0));
  return { state: today > noticeBy ? 'renewing' : noticeBy <= addDays(today, WARN_DAYS) ? 'decide' : 'running', endsOn, noticeBy };
}

const ORDER: State[] = ['decide', 'ending', 'locked', 'draft', 'renewing', 'running', 'ended'];
/** Whatever needs somebody first. */
export const inOrder = (cs: Contract[], today: string) => cs.map((c) => ({ c, k: keyDates(c, today) }))
  .sort((a, b) => ORDER.indexOf(a.k.state) - ORDER.indexOf(b.k.state) || (a.k.noticeBy || a.k.endsOn || '9').localeCompare(b.k.noticeBy || b.k.endsOn || '9') || a.c.title.localeCompare(b.c.title));

export function describe(c: Contract, k: KeyDates): string {
  switch (k.state) {
    case 'draft': return c.version ? `Being changed (version ${c.version} was locked)` : 'Draft';
    case 'locked': return c.ask && !c.theirs ? `Waiting for ${c.ask.who} to sign in their portal, by ${ukDate(c.ask.by)}` : c.ours ? 'Waiting for them to sign' : c.theirs ? 'Waiting for you to sign' : 'Ready to sign';
    case 'decide': return `Renews after ${ukDate(k.endsOn!)}. To stop it, give notice by ${ukDate(k.noticeBy!)}`;
    case 'renewing': return `Too late to stop it renewing after ${ukDate(k.endsOn!)}`;
    case 'ending': return `Ends on ${ukDate(k.endsOn!)}`;
    case 'ended': return `Ended on ${ukDate(k.endsOn!)}`;
    default: return k.noticeBy ? `Renews after ${ukDate(k.endsOn!)}. Notice by ${ukDate(k.noticeBy)}` : k.endsOn ? `Runs to ${ukDate(k.endsOn)}` : 'No end date';
  }
}

/** What the ones running today bring in and cost in an average month. One-off sums aren't counted. */
export function monthly(cs: Contract[], today: string): { in: number; out: number } {
  const sum = (side: Side) => Math.round(cs.filter((c) => c.side === side && c.status === 'signed' && c.value && (!c.start || c.start <= today) && keyDates(c, today).state !== 'ended')
    .reduce((t, c) => t + (c.per === 'month' ? c.value! : c.per === 'year' ? c.value! / 12 : 0), 0) * 100) / 100;
  return { in: sum('customer'), out: sum('supplier') };
}

// ---------------------------------------------------------------- the words

export const money = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
export const GAPS: Record<string, string> = { us: 'Your business', them: 'Who it’s with', start: 'Start date', end: 'End date', value: 'What it’s worth', notice: 'Days’ notice' };

/** Fills in the gaps. Any it can't fill are left, and stop it being locked. */
export function fill(text: string, c: Terms, us: string): string {
  const v: Record<string, string | undefined> = { us: us.trim(), them: c.partyName.trim(), start: c.start && ukDate(c.start), end: c.end && ukDate(c.end), value: c.value ? `${money(c.value)} ${PER[c.per ?? 'once']}` : undefined, notice: c.noticeDays != null ? String(c.noticeDays) : undefined };
  // A function, so a name with $& in it goes in as it's written.
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k) => (Object.hasOwn(v, k.toLowerCase()) && v[k.toLowerCase()]) || all);
}

export { blocks };

/** The PDF's built-in lettering only has western European letters, so anything it would lose is caught before locking. */
export const pdfText = (s: string) => s.replace(/[•●▪]/g, '-').replace(/…/g, '...').replace(/[\u2010-\u2012\u2212]/g, '-').replace(/[\u2000-\u200A\u202F]/g, ' ').replace(/[\u200B-\u200D\uFEFF]/g, '');
export const lostLetters = (s: string) => [...new Set([...pdfText(s)].filter((ch) => ch !== '?' && safe(ch).includes('?')))];

export function termsProblem(c: Terms): string | null {
  if (!c.title.trim()) return 'Give it a title.';
  if (!c.partyName.trim()) return 'Say who it’s with.';
  if (c.text.length > MOST_TEXT) return 'That’s too long to keep in Biscuit CRM. Attach the signed copy instead.';
  if (c.value != null && !(Number.isFinite(c.value) && c.value >= 0)) return 'Check what it’s worth.';
  if ((c.start && !day(c.start)) || (c.end && !day(c.end))) return 'Check the dates.';
  if (c.start && c.end && c.end < c.start) return 'It ends before it starts.';
  if (c.renewMonths != null && whole(c.renewMonths, 1, 120) == null) return 'Say how many months it renews for, from 1 to 120.';
  if (c.renewMonths && !c.end) return 'Add the last day of the first term, so Biscuit CRM knows when it renews.';
  if (c.noticeDays != null && whole(c.noticeDays, 0, 1000) == null) return 'Say how many days’ notice, as a whole number.';
  return null;
}

/** Why it can't be locked yet. */
export function lockProblem(c: Terms, us: string): string | null {
  const wrong = termsProblem(c);
  if (wrong) return wrong;
  if (!us.trim()) return 'Add your business’s name first, in Invoice settings.';
  if (!c.text.trim()) return 'Write the contract first.';
  const final = fill(c.text, c, us), left = [...new Set(final.match(/\{\{[^}]*\}\}/g) || [])];
  if (left.length) return `Fill these in first: ${left.join(', ')}.`;
  const lost = lostLetters([c.title, c.partyName, us, final].join('\n'));
  if (lost.length) return lost.some((c) => HIDDEN.test(c)) ? 'There are hidden characters in this, which can come from copying out of another program or change how the words read. Type that part again, so nobody signs something they can’t see.' : `The PDF can’t show ${lost.slice(0, 8).join(' ')}. Replace ${lost.length === 1 ? 'it' : 'them'} first, so nobody signs something with letters missing.`;
  return null;
}

// ------------------------------------------------------------------ sealing

/** Everything someone agrees to by signing. A list, so words can't slide from one part into the next. */
const agreed = (c: Contract) => JSON.stringify([c.id, c.version, c.title, c.ourName ?? '', c.partyName, c.final ?? '', c.value ?? null, c.per ?? null, c.start ?? null, c.end ?? null, c.renewMonths ?? null, c.noticeDays ?? null]);
export const sealFor = (c: Contract, who: 'ours' | 'theirs', s: Omit<Signature, 'seal'>) => signatureDigest({ documentTitle: agreed(c), signerName: s.name, signerEmail: who, timestamp: s.at, signature: s.portal ? JSON.stringify(['portal', s.portal.ref, s.portal.access, s.portal.sentTo, s.portal.code, s.portal.confirmedBy, s.portal.confirmedAt]) : s.data });
/** Names exactly what's agreed to. The customer sees the start of it, and it's on the PDF. */
export const contractPrint = async (c: Contract) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(agreed(c)))), (b) => b.toString(16).padStart(2, '0')).join('');
export { shortPrint } from './portalPage';

/** The terms Biscuit keeps track of, as they're shown on screen, in the PDF and in the portal. */
export function facts(c: Contract): [string, string][] {
  return [
    ...(c.value != null ? [['Worth', `${money(c.value)} ${PER[c.per ?? 'once']}`] as [string, string]] : []),
    ...(c.start ? [['Starts', ukDate(c.start)] as [string, string]] : []),
    ...(c.end ? [[c.renewMonths ? 'First term ends' : 'Ends', ukDate(c.end)] as [string, string]] : []),
    ...(c.renewMonths ? [['Then renews for', `${c.renewMonths} ${c.renewMonths === 1 ? 'month' : 'months'} at a time`] as [string, string]] : []),
    ...(c.noticeDays != null ? [['Notice', `${c.noticeDays} ${c.noticeDays === 1 ? 'day' : 'days'}`] as [string, string]] : []),
  ];
}
/** Whose signatures no longer match what's written. */
export async function broken(c: Contract): Promise<('ours' | 'theirs')[]> {
  const out: ('ours' | 'theirs')[] = [];
  for (const w of ['ours', 'theirs'] as const) if (c[w] && (await sealFor(c, w, c[w]!)) !== c[w]!.seal) out.push(w);
  return out;
}

// ----------------------------------------------------------------- changes

/** What changed between two versions, line by line. */
export function changes(a: string, b: string): { kind: 'same' | 'out' | 'in'; text: string }[] {
  let x = a.split(/\r?\n/).filter((l) => l.trim()), y = b.split(/\r?\n/).filter((l) => l.trim());
  let s = 0, e = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const same = (l: string[]) => l.map((text) => ({ kind: 'same' as const, text }));
  const head = same(x.slice(0, s)), tail = same(e ? x.slice(-e) : []);
  x = x.slice(s, x.length - e); y = y.slice(s, y.length - e);
  const mid: ReturnType<typeof changes> = [];
  if (x.length * y.length > 1_000_000) mid.push(...x.map((text) => ({ kind: 'out' as const, text })), ...y.map((text) => ({ kind: 'in' as const, text })));
  else {
    const t = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    for (let i = 0, j = 0; i < x.length || j < y.length;) {
      if (i < x.length && j < y.length && x[i] === y[j]) { mid.push({ kind: 'same', text: x[i++] }); j++; }
      else if (i < x.length && (j >= y.length || t[i + 1][j] >= t[i][j + 1])) mid.push({ kind: 'out', text: x[i++] });
      else mid.push({ kind: 'in', text: y[j++] });
    }
  }
  return [...head, ...mid, ...tail];
}

// -------------------------------------------- records from other computers

function cleanSignature(s: any): Signature | undefined {
  const p = s?.portal;
  if (p) return typeof p === 'object' && str(s.name) && typeof s.at === 'string' && Number.isFinite(Date.parse(s.at)) && str(s.seal) && [p.ref, p.access, p.sentTo, p.confirmedBy].every(str) && ['matched', 'none'].includes(p.code) && Number.isFinite(Date.parse(p.confirmedAt))
    ? { name: s.name, at: s.at, data: '', seal: s.seal, portal: { ref: p.ref, access: p.access, sentTo: p.sentTo, code: p.code, confirmedBy: p.confirmedBy, confirmedAt: p.confirmedAt } } : undefined;
  return s && typeof s === 'object' && str(s.name) && typeof s.at === 'string' && Number.isFinite(Date.parse(s.at)) && str(s.seal) && receiptKind(s.data) === 'image' ? { name: s.name, at: s.at, data: s.data, seal: s.seal } : undefined;
}
/** Null if it can't be shown safely. Anything odd is left out, never guessed. */
export function cleanContract(r: any): Contract | null {
  if (!r || typeof r !== 'object' || !str(r.id) || typeof r.title !== 'string' || typeof r.partyName !== 'string' || !['draft', 'locked', 'signed'].includes(r.status)) return null;
  const e = r.ending, end = day(r.end);
  return {
    id: r.id, title: r.title, partyName: r.partyName, status: r.status, side: Object.hasOwn(SIDES, r.side) ? r.side : 'other', text: typeof r.text === 'string' ? r.text : '',
    contactId: Number.isInteger(r.contactId) ? r.contactId : undefined, vendorId: str(r.vendorId), partyEmail: str(r.partyEmail),
    value: Number.isFinite(r.value) && r.value >= 0 ? r.value : undefined, per: Object.hasOwn(PER, r.per) ? r.per : undefined,
    start: day(r.start), end, renewMonths: end ? whole(r.renewMonths, 1, 120) : undefined, noticeDays: whole(r.noticeDays, 0, 1000), onlyHere: r.onlyHere === true || undefined,
    version: whole(r.version, 0, 1e6) ?? 0, final: str(r.final), ourName: str(r.ourName), ours: cleanSignature(r.ours), theirs: cleanSignature(r.theirs), signedOn: day(r.signedOn),
    ask: r.ask && typeof r.ask === 'object' && str(r.ask.who) && day(r.ask.by) && str(r.ask.at) ? { who: r.ask.who, by: r.ask.by, at: r.ask.at, askedBy: str(r.ask.askedBy) ?? 'Someone', code: /^\d{7}$/.test(r.ask.code) ? r.ask.code : undefined } : undefined,
    ending: e && typeof e === 'object' && day(e.on) && day(e.lastDay) ? { on: e.on, lastDay: e.lastDay, by: e.by === 'them' ? 'them' : 'us' } : undefined,
    createdAt: str(r.createdAt) ?? '', updatedAt: str(r.updatedAt) ?? '',
  };
}
export function cleanLog(r: any): ContractLog | null {
  if (!r || typeof r !== 'object' || !str(r.id) || !str(r.contractId) || typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at))) return null;
  return { id: r.id, contractId: r.contractId, at: r.at, by: str(r.by) ?? 'Someone', what: str(r.what) ?? '', version: whole(r.version, 1, 1e6), text: str(r.text), name: str(r.name), data: receiptKind(r.data) ? r.data : undefined, onlyHere: r.onlyHere === true || undefined };
}
