// packages/storage/src/tillStore.ts
//
// Saves what happens at the till (till.ts). A sale, the stock it takes and its
// ledger entries are saved together or not at all. Each has an ID made when the
// screen opened, so pressing twice, or a slow computer, can't record it twice.

import { bankLineKey, liveEntries, posting, SOURCE } from './postings';
import { newRecordId } from './contract/ids';
import { costAccount, onAccount } from './costKinds';
import { toIsoDate } from './dates';
import { db, JournalEntry } from './db';
import { invoiceSeries } from './invoiceStore';
import { fillBackorders, findItem, moveStock } from './stockStore';
import {
  canReturn, CARD_FEES, cardDays, CardDay, cardFee, cardLeft, cashWaiting, coverOf, dayFigures, differencePosting, feeFits, fixPostings, leftIn, lineProblem, lineTotal, p, Payment, paidBy, paymentProblem, refundFor, Sale, sameTill, SoldLine,
  Ticket, ticketPostings, tidyQty, TILL_ACCOUNTS, TillCash, TillLine, TillRefund, TillSession, vatParts,
} from './till';
import { ACCOUNTS, postingsForBankLine, VatCode } from './vat';
import { batchKey, holdings, movesOf, StockPart } from './warehouse';

const now = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString('sv-SE');
const pounds = (n: number) => Math.round(n * 100) / 100;
const post = (entries: Omit<JournalEntry, 'id'>[], source: string) => (entries.length ? db.journalEntries.bulkAdd(posting(entries, source) as JournalEntry[]) : undefined);
const TABLES = () => [db.tillSessions, db.tillTickets, db.tillCash, db.journalEntries, db.inventory, db.stockMovements, db.table('dispatchOrders')];

const DEVICE = 'biscuit_till_device';
/** This browser. A till belongs to the one it was opened on. */
export function tillDevice(): string {
  let id = globalThis.localStorage?.getItem(DEVICE) || '';
  if (!id) { id = newRecordId(); globalThis.localStorage?.setItem(DEVICE, id); }
  return id;
}

/** Receipt numbers. With team sync on, each device has its own run. */
export async function nextTicketNumber(year = new Date().getFullYear()): Promise<string> {
  const start = `${invoiceSeries('R')}-${year}-`;
  const used = (await db.tillTickets.where('number').startsWith(start).keys()) as unknown as string[];
  const max = used.reduce((m, n) => (/^\d+$/.test(n.slice(start.length)) ? Math.max(m, Number(n.slice(start.length))) : m), 0);
  return `${start}${String(max + 1).padStart(5, '0')}`;
}

async function openHere(sessionId: string): Promise<TillSession> {
  const s = await db.tillSessions.get(sessionId);
  if (!s) throw new Error('That till no longer exists. Reload the page.');
  if (s.closed) throw new Error('This till has been cashed up. Open it again to sell.');
  if (s.device !== tillDevice()) throw new Error('This till was opened on another device, so sell from there.');
  return s;
}
const amountOf = (n: number, what: string) => { if (!Number.isFinite(n) || !(n >= 0) || pounds(n) !== n) throw new Error(`Check ${what}.`); return n; };

export async function openTill(d: { id: string; till: string; float: number; from?: 'bank' | 'own'; by?: string }): Promise<TillSession> {
  return db.transaction('rw', db.tillSessions, db.journalEntries, async () => {
    const was = await db.tillSessions.get(d.id);
    if (was) return was;
    const till = d.till.trim(), all = await db.tillSessions.toArray(), open = all.filter((s) => !s.closed);
    if (!till) throw new Error('Give the till a name.');
    amountOf(d.float, 'how much cash is in it');
    if (open.some((s) => s.device === tillDevice())) throw new Error('A till is already open on this device. Cash it up first.');
    if (open.some((s) => sameTill(s.till, till))) throw new Error(`${till} is already open on another device. Give this one another name.`);
    const left = leftIn(till, all), at = now();
    const s: TillSession = { id: d.id, till, device: tillDevice(), day: today(), openedAt: at, openedBy: d.by, float: d.float, ...(left === undefined ? {} : { floatExpected: left }), updatedAt: at };
    await db.tillSessions.add(s);
    if (left !== undefined) await post(differencePosting({ day: s.day, reference: `TILL-${s.day}`, memo: `${till}, cash at the start`, difference: pounds(d.float - left), at }), `tillopen:${s.id}`);
    else if (d.float) {
      if (!d.from) throw new Error('Say where the cash to start with came from.');
      await post([{ entryDate: s.day, reference: `FLOAT-${s.id.slice(0, 6).toUpperCase()}`, memo: `Cash to start ${till}`, debitAccount: TILL_ACCOUNTS.cash, creditAccount: d.from === 'bank' ? ACCOUNTS.bank : TILL_ACCOUNTS.own, amount: d.float, reconciled: false, createdAt: at }], `tillopen:${s.id}`);
    }
    return s;
  });
}

/** Which shelves a batch comes off. */
async function partsFor(sku: string, qty: number, batch?: string): Promise<StockPart[] | undefined> {
  const item = await findItem(sku);
  if (!item || !batch) return undefined;
  const held = holdings(movesOf(item, await db.stockMovements.toArray())).filter((h) => h.batch === batchKey(batch) && h.qty > 0), parts: StockPart[] = [];
  let need = qty;
  for (const h of held) { const take = tidyQty(Math.min(need, h.qty)); if (take > 0) { parts.push({ place: h.place, batch: h.batch, expires: h.expires, qty: -take }); need = tidyQty(need - take); } }
  if (need > 0) throw new Error(`There ${qty - need === 1 ? 'is' : 'are'} only ${tidyQty(qty - need)} of ${item.name} ${batch} in stock. Choose another, or “Not sure”.`);
  return parts;
}

export async function takeSale(d: { id: string; sessionId: string; lines: TillLine[]; payments: Payment[]; contactId?: number; customerName?: string; by?: string }): Promise<Sale> {
  return db.transaction('rw', TABLES(), async () => {
    const was = await db.tillTickets.get(d.id);
    if (was) return was as Sale;
    const s = await openHere(d.sessionId);
    if (!d.lines.length) throw new Error('Nothing has been added yet.');
    const problem = d.lines.map(lineProblem).find(Boolean);
    if (problem) throw new Error(problem);
    const lines: SoldLine[] = d.lines.map((l) => ({ ...l, name: l.name.trim(), off: l.off || undefined, total: lineTotal(l) })), total = pounds(lines.reduce((t, l) => t + l.total, 0));
    const wrong = paymentProblem(d.payments, total);
    if (wrong) throw new Error(wrong);
    const at = now(), number = await nextTicketNumber();
    // The day it was sold, even if the till was opened the day before.
    const sale: Sale = { id: d.id, kind: 'sale', number, sessionId: s.id, at, day: today(), by: d.by, lines, total, vat: vatParts(lines), payments: d.payments, contactId: d.contactId, customerName: d.customerName, updatedAt: at };
    for (const l of lines) {
      if (!l.sku) continue;
      const item = await findItem(l.sku);
      if (!item) throw new Error(`${l.name} isn’t in your stock any more. Take it off, or add it by hand.`);
      if (item.tracks === 'serial' && l.batch && l.qty !== 1) throw new Error('Each serial number is for one item.');
      const parts = await partsFor(l.sku, l.qty, l.batch), short = tidyQty(l.qty - (Number(item.onHand) || 0));
      // It's in the customer's hand, so the count was wrong. Put it right and say so, rather than refuse the sale.
      if (short > 0) await moveStock({ id: `till:${d.id}:${l.id}:found`, sku: l.sku, type: 'adjust', onHandDelta: short, reservedDelta: 0, ref: number, note: 'Sold at the till when the count said there weren’t enough', by: d.by });
      await moveStock({ id: `till:${d.id}:${l.id}`, sku: l.sku, type: 'sold', onHandDelta: -l.qty, reservedDelta: 0, parts, ref: number, by: d.by });
    }
    await db.tillTickets.add(sale);
    await post(ticketPostings(sale), `till:${s.id}:${sale.id}`);
    return sale;
  });
}

const saleAnd = async (id: string) => {
  const sale = await db.tillTickets.get(id);
  if (!sale || sale.kind !== 'sale') throw new Error('That receipt isn’t here.');
  return { sale, refunds: (await db.tillTickets.where('refundOf').equals(id).toArray()) as Ticket[] };
};

export async function refundSale(d: { id: string; sessionId: string; saleId: string; want: { lineId: string; qty: number; restock: boolean }[]; payments: Payment[]; reason: string; by?: string }): Promise<TillRefund> {
  return db.transaction('rw', TABLES(), async () => {
    const was = await db.tillTickets.get(d.id);
    if (was) return was as TillRefund;
    const s = await openHere(d.sessionId), { sale, refunds } = await saleAnd(d.saleId);
    if (!d.reason.trim()) throw new Error('Say why it’s coming back.');
    const r = refundFor(sale, refunds, d.want);
    if (!r.lines.length) throw new Error('Choose what’s coming back.');
    const wrong = paymentProblem(d.payments, r.total);
    if (wrong) throw new Error(wrong.replace('still to pay', 'still to give back'));
    const most = cardLeft(sale, refunds);
    if (p(paidBy(d.payments, 'card')) > p(most)) throw new Error(most ? `Only £${most.toFixed(2)} of this was paid by card. Give the rest back in cash.` : 'None of this was paid by card, so give it back in cash.');
    if (p(paidBy(d.payments, 'cash')) > p(dayFigures(s, await db.tillTickets.where('sessionId').equals(s.id).toArray(), await db.tillCash.where('sessionId').equals(s.id).toArray()).expected)) throw new Error('There isn’t that much cash in the till.');
    const at = now(), number = await nextTicketNumber();
    const ticket: TillRefund = { id: d.id, kind: 'refund', number, sessionId: s.id, at, day: today(), by: d.by, refundOf: sale.id, saleNumber: sale.number, reason: d.reason.trim(), lines: r.lines, total: r.total, vat: r.vat, payments: d.payments.map(({ method, amount }) => ({ method, amount })), contactId: sale.contactId, customerName: sale.customerName, updatedAt: at };
    for (const l of r.lines) {
      if (!l.restock || !l.sku || !(await findItem(l.sku))) continue;
      const sold = sale.lines.find((x) => x.id === l.lineId)!;
      await moveStock({ id: `till:${d.id}:${l.lineId}`, sku: l.sku, type: 'return', onHandDelta: l.qty, reservedDelta: 0, parts: sold.batch ? [{ batch: sold.batch, expires: sold.expires, qty: l.qty }] : undefined, ref: number, note: ticket.reason, by: d.by });
      await fillBackorders(l.sku, d.by);
    }
    await db.tillTickets.add(ticket);
    await post(ticketPostings(ticket), `till:${s.id}:${ticket.id}`);
    return ticket;
  });
}

/** Rung up as cash when it was card, or the other way round. Only before the till is cashed up. */
export async function fixPayment(id: string, to: Payment[], after: number): Promise<Ticket> {
  return db.transaction('rw', db.tillSessions, db.tillTickets, db.journalEntries, async () => {
    const t = await db.tillTickets.get(id);
    if (!t) throw new Error('That receipt isn’t here.');
    await openHere(t.sessionId);
    if ((t.fixes ?? 0) !== after) throw new Error('Someone has just changed this. Look again.');
    const wrong = paymentProblem(to, t.total), at = now();
    if (wrong) throw new Error(wrong);
    if (t.kind === 'refund') {
      const { sale, refunds } = await saleAnd(t.refundOf);
      if (p(paidBy(to, 'card')) > p(cardLeft(sale, refunds.filter((r) => r.id !== t.id)))) throw new Error('That’s more than was paid by card.');
    } else if (p(paidBy(to, 'card')) < p(paidBy(t.payments, 'card')) - p(cardLeft(t, (await saleAnd(t.id)).refunds))) throw new Error('Some of this has already been refunded to the card.');
    const next = { ...t, payments: to.map(({ method, amount }) => ({ method, amount })), fixes: after + 1, updatedAt: at } as Ticket;
    await post(fixPostings(t, next.payments, at), `tillfix:${t.id}:${after + 1}`);
    await db.tillTickets.put(next);
    return next;
  });
}

/** Cash put in or taken out during the day, or something bought with it. */
export async function moveCash(d: { id: string; sessionId: string; kind: 'in' | 'out' | 'cost'; amount: number; what?: string; from?: 'bank' | 'own'; account?: string; code?: VatCode; by?: string }): Promise<void> {
  await db.transaction('rw', db.tillSessions, db.tillTickets, db.tillCash, db.journalEntries, async () => {
    if (await db.tillCash.get(d.id)) return;
    const s = await openHere(d.sessionId);
    if (!(amountOf(d.amount, 'the amount') > 0)) throw new Error('Say how much.');
    if (d.kind !== 'in' && p(d.amount) > p(dayFigures(s, await db.tillTickets.where('sessionId').equals(s.id).toArray(), await db.tillCash.where('sessionId').equals(s.id).toArray()).expected)) throw new Error('There isn’t that much cash in the till.');
    if (d.kind === 'cost' && !d.what?.trim()) throw new Error('Say what was bought.');
    if (d.kind === 'cost' && !costAccount(d.account)) throw new Error('Choose what kind of cost it was.');
    const at = now(), day = today(), reference = `TILL-${d.id.slice(0, 6).toUpperCase()}`, what = d.what?.trim() || (d.kind === 'in' ? 'Cash put in' : 'Taken out to bank');
    await db.tillCash.add({ id: d.id, kind: d.kind, sessionId: s.id, amount: d.amount, what, from: d.kind === 'in' ? d.from ?? 'bank' : undefined, day, at, by: d.by });
    const base = { entryDate: day, reference, memo: `${s.till}: ${what}`, amount: d.amount, reconciled: false, createdAt: at };
    await post(d.kind === 'cost'
      ? onAccount(postingsForBankLine({ date: day, description: what, amount: d.amount, type: 'DEBIT' }, d.code ?? 'outside_scope', reference, at), d.account).map((e) => ({ ...e, creditAccount: TILL_ACCOUNTS.cash, reconciled: false }))
      : [d.kind === 'in' ? { ...base, debitAccount: TILL_ACCOUNTS.cash, creditAccount: d.from === 'own' ? TILL_ACCOUNTS.own : ACCOUNTS.bank } : { ...base, debitAccount: TILL_ACCOUNTS.toBank, creditAccount: TILL_ACCOUNTS.cash }], `tillcash:${d.id}`);
  });
}

export async function closeTill(d: { id: string; counted: number; left: number; machine?: number; note?: string; by?: string; /** How many sales and refunds there were when the money was counted. */ after: number; /** The device it was opened on is lost or broken. */ elsewhere?: boolean }): Promise<TillSession> {
  return db.transaction('rw', db.tillSessions, db.tillTickets, db.tillCash, db.journalEntries, async () => {
    const s = await db.tillSessions.get(d.id);
    if (!s) throw new Error('That till no longer exists.');
    if (s.closed) throw new Error('This till has already been cashed up.');
    if (s.device !== tillDevice() && !d.elsewhere) throw new Error('This till was opened on another device, so cash it up there.');
    amountOf(d.counted, 'the cash you counted'); amountOf(d.left, 'how much you’re leaving in');
    if (d.machine !== undefined && (!Number.isFinite(d.machine) || pounds(d.machine) !== d.machine)) throw new Error('Check the card machine’s total.');
    if (p(d.left) > p(d.counted)) throw new Error('You can’t leave more in the till than you counted.');
    const tickets = await db.tillTickets.where('sessionId').equals(s.id).toArray();
    if (tickets.length !== d.after) throw new Error('There’s been another sale since you started counting. Check the cash again.');
    const f = dayFigures(s, tickets, await db.tillCash.where('sessionId').equals(s.id).toArray()), at = now(), day = today(), reference = `TILL-${s.day}`;
    const next: TillSession = { ...s, closed: { at, by: d.by, counted: d.counted, expected: f.expected, left: d.left, machine: d.machine, card: f.card, note: d.note?.trim() || undefined, elsewhere: s.device !== tillDevice() || undefined, tickets: tickets.length }, updatedAt: at };
    await db.tillSessions.put(next);
    const away = pounds(d.counted - d.left);
    await post([...differencePosting({ day, reference, memo: `${s.till}, cashing up`, difference: pounds(d.counted - f.expected), at }),
      ...(away > 0 ? [{ entryDate: day, reference, memo: `${s.till}: taken out to bank`, debitAccount: TILL_ACCOUNTS.toBank, creditAccount: TILL_ACCOUNTS.cash, amount: away, reconciled: false, createdAt: at }] : [])], `tillclose:${s.id}`);
    return next;
  });
}

const banking = async (d: { id: string; amount: number; day: string; by?: string; reconciled: boolean; source: string; reference: string }) => {
  if (!(amountOf(d.amount, 'the amount') > 0)) throw new Error('Say how much.');
  const waiting = cashWaiting(await db.tillSessions.toArray(), await db.tillCash.toArray()), at = now();
  if (p(d.amount) > p(waiting)) throw new Error(`Only £${waiting.toFixed(2)} from your tills is waiting to be banked.`);
  await db.tillCash.add({ id: d.id, kind: 'banked', amount: d.amount, what: 'Paid into the bank', day: d.day, at, by: d.by });
  await post([{ entryDate: d.day, reference: d.reference, memo: 'Till cash paid into the bank', debitAccount: ACCOUNTS.bank, creditAccount: TILL_ACCOUNTS.toBank, amount: d.amount, reconciled: d.reconciled, createdAt: at }], d.source);
};
/** Cash paid in at the bank. The line on the statement is ticked off against it later. */
export const bankCash = (d: { id: string; amount: number; day: string; by?: string }) => db.transaction('rw', db.tillSessions, db.tillCash, db.journalEntries, async () => {
  if (!(await db.tillCash.get(d.id))) await banking({ ...d, reconciled: false, source: `tillcash:${d.id}`, reference: `CASH-${d.id.slice(0, 6).toUpperCase()}` });
});

const pendingCredit = async (lineId: number) => {
  const line = await db.bankLines.get(lineId);
  if (!line || line.status !== 'PENDING') throw new Error('This bank line is already dealt with.');
  if (line.type !== 'CREDIT') throw new Error('This is money going out.');
  return line;
};
/** A line on the bank statement that's till cash nobody had said was banked. */
export const lineIsCash = (lineId: number, by?: string) => db.transaction('rw', db.bankLines, db.tillSessions, db.tillCash, db.journalEntries, async () => {
  const line = await pendingCredit(lineId), key = bankLineKey(line);
  await banking({ id: `line-${key}`, amount: pounds(Number(line.amount)), day: toIsoDate(line.date) || line.date, by, reconciled: true, source: SOURCE.bankLine(key), reference: `CASH-${key.slice(0, 6).toUpperCase()}` });
  await db.bankLines.update(lineId, { status: 'RECONCILED', matchedTo: { kind: 'posted', label: 'Cash from the till' } });
});

const coveredBy = (ledger: JournalEntry[]) => new Set((liveEntries(ledger) as (JournalEntry & { covers?: string[] })[]).flatMap((e) => e.covers ?? []));
/** What's waiting to reach the bank from tills. */
export async function tillWaiting(): Promise<{ cash: number; days: CardDay[] }> {
  const [sessions, tickets, cash] = await Promise.all([db.tillSessions.toArray(), db.tillTickets.toArray(), db.tillCash.toArray()]);
  return sessions.length ? { cash: cashWaiting(sessions, cash), days: cardDays(sessions, tickets, coveredBy(await db.journalEntries.toArray())) } : { cash: 0, days: [] };
}
/** The card company's payout, for the days ticked, less its fee. */
export async function lineIsCards(lineId: number, sessionIds: string[]): Promise<number> {
  return db.transaction('rw', db.bankLines, db.tillSessions, db.tillTickets, db.tillCash, db.journalEntries, async () => {
    const line = await pendingCredit(lineId), picked = (await tillWaiting()).days.filter((d) => sessionIds.includes(d.id)), paid = pounds(Number(line.amount));
    if (!picked.length || picked.length !== new Set(sessionIds).size) throw new Error('One of those days has already been paid out. Look again.');
    const fee = cardFee(picked, paid);
    if (fee < 0) throw new Error('Those days come to less than reached your bank. Tick the others it covers.');
    if (!feeFits(picked, paid)) throw new Error(`That would make the card company’s fee £${fee.toFixed(2)}, which is too much. Untick any days this doesn’t cover.`);
    const key = bankLineKey(line), base = { entryDate: toIsoDate(line.date) || line.date, reference: `CARDS-${key.slice(0, 8).toUpperCase()}`, creditAccount: TILL_ACCOUNTS.card, reconciled: true, createdAt: now() };
    const entries: (Omit<JournalEntry, 'id'> & { covers?: string[] })[] = [{ ...base, memo: `Card machine payout for ${picked.length} day${picked.length === 1 ? '' : 's'}`, debitAccount: ACCOUNTS.bank, amount: paid, covers: picked.map((d) => coverOf(d.id)) }];
    // Taking card payments is exempt from VAT, so there's none to reclaim.
    if (fee > 0) entries.push({ ...base, memo: 'Card machine fees', debitAccount: CARD_FEES, amount: fee, vatCode: 'exempt', vatRate: 0 });
    await post(entries, SOURCE.bankLine(key));
    await db.bankLines.update(lineId, { status: 'RECONCILED', matchedTo: { kind: 'posted', label: `Card machine payout, £${fee.toFixed(2)} fee` } });
    return fee;
  });
}

/** By the number on the receipt, typed or scanned. */
export async function findReceipt(text: string): Promise<Ticket | undefined> {
  const t = text.trim().toUpperCase();
  if (!t) return undefined;
  const exact = await db.tillTickets.where('number').equals(t).first();
  // Just the last digits, if only one sale ends with them.
  const ends = exact || !/^\d{1,5}$/.test(t) ? [] : await db.tillTickets.filter((x) => x.kind === 'sale' && x.number.endsWith(`-${t.padStart(5, '0')}`)).toArray();
  const found = exact ?? (ends.length === 1 ? ends[0] : undefined);
  return found?.kind === 'refund' ? (await db.tillTickets.get(found.refundOf)) ?? found : found;
}
export { canReturn };
