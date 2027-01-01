// packages/storage/src/partners.ts
//
// Partners: people and businesses paid a share of what the customers they send
// go on to pay. Referrals (referrals.ts) are a one-off thank-you to a customer;
// this is an arrangement, a month at a time.
//
// Each partner has a link. A new lead who comes through it is theirs, by itself.
// It never moves an existing customer: anybody could open a link.
//
// A month is agreed once it's over, and never rewritten. Each one remembers how
// much of every invoice it counted, and the next counts only the difference, so
// a refund or a late payment puts itself right. It moves no money and puts
// nothing in the books: they send you an invoice, and that goes in as a bill.

import { taxWord } from './country';
import { newRecordId } from './contract/ids';
import type { CreditNote } from './creditNotes';
import { isDirector, monthEnd, nextMonth } from './commission';
import { Contact, db, EmployeeProfile } from './db';
import { belongsTo, CREDIT_METHOD, Invoice, invoiceTotals } from './invoicing';
import { isEmail } from './mailer';
import { isReferred } from './referrals';
import { tagOf } from './visits';

export interface Partner {
  id: string;
  name: string;
  email?: string;
  /** Goes in their link. Never changes, because it's out in the world. */
  code: string;
  /** Per cent of what customers pay, before VAT. */
  rate: number;
  /** How many months from when each customer came. Always, if it's empty. */
  months?: number;
  /** What was agreed, in words. */
  terms?: string;
  stopped?: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface PartnerLine { invoiceId: string; contactId?: number; number: string; customer: string; /** Paid before VAT since it was last counted. Below zero for a refund. */ value: number }
export interface PartnerPay { id: string; partnerId: string; partnerName: string; month: string; rate: number; lines: PartnerLine[]; sales: number; carriedIn: number; due: number; carriedOut: number; agreedBy: string; agreedAt: string; paidOn?: string; updatedAt: string }

export const LINK = 'p-';
const p = (n: unknown) => Math.round((Number(n) || 0) * 100), money = (n: number) => n / 100 || 0, now = () => new Date().toISOString();
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
export const partnerLink = (formUrl: string, x: Pick<Partner, 'code'>) => `${formUrl}?from=${LINK}${x.code}`;
/** Whose link somebody came through, going by what the relay noted. */
export const partnerFrom = (from: string, all: Partner[]) => (from.startsWith(`link:${LINK}`) ? all.find((x) => !x.stopped && `link:${LINK}${x.code}` === from) : undefined);

export function partnerProblem(x: Pick<Partner, 'name' | 'email' | 'rate' | 'months'>): string | null {
  if (!x.name.trim()) return 'Say who they are.';
  if (x.email?.trim() && !isEmail(x.email.trim())) return 'That email address isn’t complete.';
  if (!(Number.isFinite(x.rate) && x.rate > 0 && x.rate <= 100)) return 'Their share goes from more than 0 to 100%.';
  if (x.months !== undefined && !(Number.isInteger(x.months) && x.months >= 1 && x.months <= 120)) return 'Say how many months, from 1 to 120, or leave it empty for always.';
  return null;
}
export async function savePartner(x: Pick<Partner, 'name' | 'email' | 'rate' | 'months' | 'terms'>, id?: string): Promise<Partner> {
  const no = partnerProblem(x);
  if (no) throw new Error(no);
  return db.transaction('rw', db.partners, db.partnerPay, async () => {
    const all = await db.partners.toArray(), was = id ? all.find((o) => o.id === id) : undefined;
    if (id && !was) throw new Error('That partner isn’t here any more.');
    // Counting less than was agreed would take back money they've been promised.
    if (was && x.months && x.months < (was.months ?? Infinity) && (await db.partnerPay.toArray()).some((s) => s.partnerId === id)) throw new Error('You’ve agreed a month with them, so this can go up but not down. Agree new terms with them as a new partner.');
    let code = was?.code ?? '';
    if (!code) { const base = tagOf(x.name).slice(0, 30).replace(/[^a-z0-9]+$/, '') || 'partner'; code = base; for (let n = 2; all.some((o) => o.code === code); n++) code = `${base}-${n}`; }
    const row: Partner = { ...(was ?? { id: newRecordId(), createdAt: now() }), name: x.name.trim(), email: x.email?.trim() || undefined, code, rate: x.rate, months: x.months, terms: x.terms?.trim().slice(0, 1000) || undefined, updatedAt: now() };
    await db.partners.put(row);
    return row;
  });
}
export const setPartnerStopped = (id: string, stopped: boolean) => db.partners.update(id, { stopped: stopped || undefined, updatedAt: now() });

/** Puts a customer down to a partner by hand, or takes them off. */
export async function setPartner(contactId: number, partnerId: string | undefined, on: string): Promise<void> {
  await db.transaction('rw', db.contacts, db.partners, db.partnerPay, db.outbox, async () => {
    const c = await db.contacts.get(contactId);
    if (!c || (c.partnerId === partnerId && (!partnerId || c.partnerOn === on))) return;
    if (partnerId && !(await db.partners.get(partnerId))) throw new Error('That partner isn’t here any more.');
    if (partnerId && !isDay(on)) throw new Error('Say when they sent them.');
    if (partnerId && isReferred(c)) throw new Error('Somebody’s already down as having sent them. Take that off first, or you could pay twice.');
    const paid = (await db.partnerPay.toArray()).find((s) => s.partnerId === c.partnerId && s.lines.some((l) => l.contactId === contactId));
    if (paid) throw new Error(`${paid.partnerName} has been paid for this customer, so that can’t change now.`);
    const patch = { partnerId, partnerOn: partnerId ? on : undefined, ...(partnerId && !c.leadSource ? { leadSource: 'Partner' } : {}) };
    await db.contacts.update(contactId, { ...patch, synced: false, updatedAt: now() });
    await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, ...patch }, timestamp: Date.now() });
  });
}

// ---------------------------------------------------------------- the sums

export interface PartnerBooks { contacts: Contact[]; invoices: Invoice[]; credits: Pick<CreditNote, 'invoiceNumber' | 'refundDue' | 'amount' | 'grossAmount' | 'date' | 'issuedAt'>[]; pay: PartnerPay[] }
/** The last day a customer's payments count, if it isn't for ever. */
export function lastDayFor(on: string, months?: number): string | undefined {
  if (!months) return undefined;
  const m = nextMonth(on.slice(0, 7), months), day = Math.min(Number(on.slice(8, 10)), Number(monthEnd(m).slice(8)));
  return new Date(Date.parse(`${m}-${String(day).padStart(2, '0')}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
/** What's been paid on an invoice by the end of a day, before VAT, in pence. Refunds come off whenever they happen. */
export function paidOn(inv: Invoice, from: string, until: string | undefined, credits: PartnerBooks['credits'], to: string): number {
  if (inv.status === 'draft' || inv.importedFrom || (inv.status === 'void' && (inv.voidedAt || inv.updatedAt).slice(0, 10) <= to)) return 0;
  const t = invoiceTotals(inv), net = t.gross ? t.net / t.gross : 0, last = until && until < to ? until : to;
  const gross = inv.payments.reduce((a, x) => a + (x.method !== CREDIT_METHOD && x.date >= from && x.date <= last ? x.amount : 0), 0);
  if (!gross) return 0;
  let home = Math.round(gross * net * (Number(inv.fxRate) || 1) * 100);
  for (const n of credits) if (n.invoiceNumber && n.invoiceNumber === inv.number && Number(n.refundDue) > 0 && (n.date || n.issuedAt.slice(0, 10)) <= to) home -= p(n.refundDue! * (n.grossAmount ? n.amount / n.grossAmount : 1));
  return Math.max(0, home);
}
const theirs = (x: Partner, pay: PartnerPay[]) => pay.filter((s) => s.partnerId === x.id).sort((a, b) => b.month.localeCompare(a.month));
export function linesFor(x: Partner, month: string, b: PartnerBooks): PartnerLine[] {
  const to = monthEnd(month), had = new Map<string, { n: number; l: PartnerLine }>();
  for (const s of theirs(x, b.pay)) if (s.month < month) for (const l of s.lines) had.set(l.invoiceId, { n: (had.get(l.invoiceId)?.n ?? 0) + p(l.value), l });
  const out: PartnerLine[] = [];
  for (const c of b.contacts) {
    if (c.partnerId !== x.id || c.isDeleted) continue;
    const from = isDay(c.partnerOn) ? c.partnerOn : '0000', until = isDay(c.partnerOn) ? lastDayFor(c.partnerOn, x.months) : undefined;
    for (const inv of b.invoices) if (belongsTo(inv, c as { id?: number; syncId?: string })) {
      const n = paidOn(inv, from, until, b.credits, to) - (had.get(inv.id)?.n ?? 0);
      had.delete(inv.id);
      if (n) out.push({ invoiceId: inv.id, contactId: c.id, number: inv.number, customer: inv.customerName, value: money(n) });
    }
  }
  return out.sort((a, c) => a.number.localeCompare(c.number, undefined, { numeric: true }));
}
export interface PartnerMonth { partner: Partner; agreed?: PartnerPay; lines: PartnerLine[]; sales: number; carriedIn: number; due: number; carriedOut: number; /** An earlier month to agree first. */ first?: string; customers: number }
export function partnerMonth(x: Partner, month: string, b: PartnerBooks): PartnerMonth {
  const mine = theirs(x, b.pay), agreed = mine.find((s) => s.month === month), sent = b.contacts.filter((c) => c.partnerId === x.id && !c.isDeleted), customers = sent.length;
  if (agreed) return { partner: x, agreed, lines: agreed.lines, sales: agreed.sales, carriedIn: agreed.carriedIn, due: agreed.due, carriedOut: agreed.carriedOut, customers };
  const last = mine.find((s) => s.month < month), lines = linesFor(x, month, b), sales = lines.reduce((t, l) => t + p(l.value), 0), carriedIn = last?.carriedOut ?? 0, sum = Math.round((sales * x.rate) / 100) + p(carriedIn);
  let first: string | undefined;
  const start = last ? nextMonth(last.month) : sent.map((c) => (isDay(c.partnerOn) ? c.partnerOn.slice(0, 7) : month)).sort()[0];
  if (start) for (let m = start, n = 0; m < month && n < 120; m = nextMonth(m), n++) if (linesFor(x, m, b).length) { first = m; break; }
  return { partner: x, lines, sales: money(sales), carriedIn, due: money(Math.max(0, sum)), carriedOut: money(Math.min(0, sum)), first, customers };
}

/** What everybody sees is worked out again here, so nothing agreed is out of date. */
export async function agreePartner(me: Pick<EmployeeProfile, 'name' | 'tier' | 'department'>, partnerId: string, month: string, today: string): Promise<PartnerPay> {
  if (!isDirector(me)) throw new Error('Only a director can agree what partners are paid.');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || monthEnd(month) >= today) throw new Error('Wait until the month is over.');
  return db.transaction('rw', [db.partners, db.partnerPay, db.contacts, db.invoices, db.table('creditNotes')], async () => {
    const x = await db.partners.get(partnerId);
    if (!x) throw new Error('That partner isn’t here any more.');
    const [contacts, invoices, credits, pay] = await Promise.all([db.contacts.toArray(), db.invoices.toArray(), db.table('creditNotes').toArray(), db.partnerPay.toArray()]), m = partnerMonth(x, month, { contacts, invoices, credits, pay });
    if (m.agreed) throw new Error(`${m.agreed.agreedBy} has already agreed this month.`);
    if (theirs(x, pay).some((s) => s.month > month)) throw new Error('A later month has been agreed already. This one’s payments were counted there.');
    if (m.first) throw new Error('Agree the earlier month first.');
    if (!m.lines.length && !m.carriedIn) throw new Error('There’s nothing to agree.');
    // The same ID on every computer, so two people agreeing it at once make one.
    const row: PartnerPay = { id: `partner-${x.id}-${month}`, partnerId: x.id, partnerName: x.name, month, rate: x.rate, lines: m.lines, sales: m.sales, carriedIn: m.carriedIn, due: m.due, carriedOut: m.carriedOut, agreedBy: me.name, agreedAt: now(), updatedAt: now() };
    await db.partnerPay.add(row);
    return row;
  });
}
/** Only the last one, and only until they've been paid. */
export async function undoPartner(id: string): Promise<void> {
  await db.transaction('rw', db.partnerPay, async () => {
    const all = await db.partnerPay.toArray(), s = all.find((o) => o.id === id);
    if (!s) return;
    if (s.paidOn) throw new Error('They’ve been paid for this month.');
    if (all.some((o) => o.partnerId === s.partnerId && o.month > s.month)) throw new Error('Undo the later month first.');
    await db.partnerPay.delete(id);
  });
}
export async function markPaid(id: string, on: string): Promise<void> {
  if (!isDay(on)) throw new Error('Choose the day.');
  await db.partnerPay.update(id, { paidOn: on, updatedAt: now() });
}
/** For them. It says how much and for how many, never who: they're your customers' details. */
export function statementText(s: PartnerPay, business: string, gbp: (n: number) => string, month: string): string {
  const people = new Set(s.lines.map((l) => l.contactId ?? l.customer)).size;
  return [`${business}: what we owe ${s.partnerName} for ${month}`, '', `Paid by customers you sent, before ${taxWord()}: ${gbp(s.sales)} (${people} ${people === 1 ? 'customer' : 'customers'})`, `Your share: ${s.rate}%`, ...(s.carriedIn ? [`Carried from last time: ${gbp(s.carriedIn)}`] : []), `To pay: ${gbp(s.due)}`, ...(s.carriedOut ? [`Carried to next time, after refunds: ${gbp(s.carriedOut)}`] : []), '', 'Please send us an invoice for this amount, plus VAT if you’re registered.'].join('\n');
}
