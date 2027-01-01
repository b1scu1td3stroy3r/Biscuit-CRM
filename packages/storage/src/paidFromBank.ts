// packages/storage/src/paidFromBank.ts
//
// Invoices still shown as owed that somebody may have paid: the same amount came
// into the bank, and was recorded as a sale of its own. Left like that, the sale
// counts twice and the customer's chased for money they've sent.
//
// It's a guess, so nothing changes until somebody says it's the same money. What
// the bank line says has to name the invoice or the customer, or else the amount
// has to fit one invoice and one payment only. booksWaiting.ts does the other
// case, where the invoice was marked as paid as well.

import { db, JournalEntry } from './db';
import { leaveOut, leftOut, seesAllTheBooks } from './booksWaiting';
import { isHome } from './homeCurrency';
import { Invoice, invoiceTotals, isOpen } from './invoicing';
import { mirrorToContact, payInvoice } from './invoiceStore';
import { bankLineKey, liveEntries, SOURCE, timesUndone, undoPosting } from './postings';
import { loadTeamSyncSettings, teamSyncStatus } from './sync/teamSync';
import { accountCode } from './vat';

export interface MaybePaid { key: string; invoiceId: string; number: string; customer: string; issued: string; amount: number; date: string; says: string; source: string }

const pence = (n: number) => Math.round(n * 100);
const plain = (s: string) => ` ${s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `;
/** Words that are in too many names to tell anybody apart. */
const COMMON = new Set(['LIMITED', 'COMPANY', 'SERVICES', 'SERVICE', 'GROUP', 'HOLDINGS', 'SOLUTIONS', 'PARTNERS', 'TRADING', 'BUILDING', 'BUILDERS', 'PAYMENT', 'FASTER', 'TRANSFER', 'BANK', 'FROM', 'WITH', 'INVOICE', 'THE', 'AND']);
function names(says: string, inv: Invoice): boolean {
  const s = plain(says), digits = says.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (digits.includes(inv.number.toUpperCase().replace(/[^A-Z0-9]/g, ''))) return true;
  return plain(inv.customerName).trim().split(' ').some((w) => w.length >= 4 && !COMMON.has(w) && s.includes(` ${w} `));
}

async function look(): Promise<MaybePaid[]> {
  const [invoices, all, lines] = await Promise.all([db.invoices.toArray(), db.journalEntries.toArray(), db.bankLines.toArray()]);
  const unsettled = new Set(loadTeamSyncSettings()?.enabled ? teamSyncStatus().conflicts.map((c) => c.id) : []);
  const owed = invoices.filter((i) => i.issueDate && isOpen(i) && isHome(i.currency) && !unsettled.has((i as { syncId?: string }).syncId ?? ''));
  if (!owed.length) return [];
  const here = new Set(lines.filter((l) => l.matchedTo?.kind === 'posted').map((l) => SOURCE.bankLine(bankLineKey(l))));
  const by = new Map<string, JournalEntry[]>();
  for (const e of liveEntries(all)) if (e.posting && e.source && here.has(e.source) && /^12/.test(accountCode(e.debitAccount))) by.set(e.source, [...(by.get(e.source) ?? []), e]);
  const money = [...by].filter(([, es]) => es.every((e) => /^(4|220)/.test(accountCode(e.creditAccount))) && es.some((e) => /^4/.test(accountCode(e.creditAccount))))
    .map(([source, es]) => ({ source, amount: es.reduce((t, e) => t + pence(e.amount), 0), date: es[0].entryDate, says: es[0].memo || es[0].reference || '' }));
  const fits = owed.flatMap((inv) => money.filter((m) => m.amount === pence(invoiceTotals(inv).balance) && m.date >= inv.issueDate!).map((m) => ({ inv, m, named: names(m.says, inv) })));
  // Each payment is offered to one invoice, and each invoice one payment: the named one first, then the oldest.
  const taken = new Set<string>(), out: MaybePaid[] = [];
  for (const f of fits.sort((a, b) => Number(b.named) - Number(a.named) || a.inv.issueDate!.localeCompare(b.inv.issueDate!) || a.m.date.localeCompare(b.m.date))) {
    if (!f.named && fits.some((x) => x !== f && (x.inv === f.inv || x.m === f.m))) continue;
    if (taken.has(f.inv.id) || taken.has(f.m.source)) continue;
    taken.add(f.inv.id).add(f.m.source);
    out.push({ key: `paid:${f.inv.id}:${f.m.source}`, invoiceId: f.inv.id, number: f.inv.number, customer: f.inv.customerName, issued: f.inv.issueDate!, amount: f.m.amount / 100, date: f.m.date, says: f.m.says, source: f.m.source });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export async function maybePaid(): Promise<MaybePaid[]> {
  if (!seesAllTheBooks()) return [];
  const [found, left] = await Promise.all([look(), leftOut()]);
  return found.filter((f) => !left.includes(f.key));
}
export const notThat = (key: string) => leaveOut([key]);

/** It's the same money: takes out the sale that was recorded from the bank, and marks the invoice as paid that day. All or nothing. */
export async function markPaidFromBank(key: string): Promise<void> {
  if (!seesAllTheBooks()) throw new Error('This computer doesn’t have all of the books, so it can’t tell.');
  const after = await db.transaction('rw', [db.invoices, db.journalEntries, db.bankLines, db.settings], async () => {
    const f = (await look()).find((x) => x.key === key);
    if (!f) throw new Error('That has changed since this was shown. Look again.');
    const ledger = await db.journalEntries.toArray(), line = (await db.bankLines.toArray()).find((l) => SOURCE.bankLine(bankLineKey(l)) === f.source)!;
    const posted = liveEntries(ledger).find((e) => e.source === f.source)!.posting!, whole = ledger.filter((e) => e.posting === posted).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    await db.journalEntries.bulkAdd(undoPosting(whole, timesUndone(ledger).get(posted) ?? 0) as JournalEntry[]);
    const inv = await payInvoice(f.invoiceId, { id: `bank-${bankLineKey(line)}`, date: f.date, amount: f.amount, amountGBP: f.amount, method: 'Bank transfer', reference: f.says.slice(0, 80) }, { reconciled: true });
    // The bank line pays the invoice now. Otherwise team sync would put the old entries back.
    await db.bankLines.update(line.id!, { matchedTo: { kind: 'invoice', id: inv.id, label: `${inv.number} · ${inv.customerName}` } });
    return inv;
  });
  await mirrorToContact(after);
}
