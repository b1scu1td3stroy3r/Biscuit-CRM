// packages/storage/src/bankMatchStore.ts
// Keeps imported bank lines and applies matches: invoice payments, supplier
// payments, or a plain posting with a VAT code when nothing matches.

import { db, BankStatementLine, JournalEntry } from './db';
import { BankLine, MatchCandidate, Payable, planMatches } from './bankMatch';
import { mirrorToContact, payInvoice } from './invoiceStore';
import { findRecordedBankEntries, mentions } from './ledger';
import { ACCOUNTS, postingsForBankLine, postingsForSettlement, VatBasis, VatCode } from './vat';
import { cisPosting } from './cis';
import { onAccount } from './costKinds';
import { OWED, owedTo } from './payroll';
import { bankLineKey, posting, SOURCE } from './postings';
import { REFUND_CATEGORY, Refund, refundPostings } from './creditNotes';
import { EXPENSE_CATEGORY, expensePostings, PostedLine } from './expenses';
import { loadInvoiceSettings } from './invoiceSettings';
import { billReference, foreignPayment, isForeign, SupplierBill, supplierBillPostings } from './supplierBills';

const now = () => new Date().toISOString();

export async function importBankLines(lines: BankLine[]): Promise<{ added: number; skipped: number }> {
  return db.transaction('rw', db.bankLines, async () => {
    let added = 0, skipped = 0;
    for (const l of lines) {
      if (await db.bankLines.where('fingerprint').equals(l.fingerprint).count()) { skipped++; continue; }
      await db.bankLines.add({ date: l.date, description: l.description, amount: l.amount, type: l.type, status: 'PENDING', fingerprint: l.fingerprint, importedAt: now() });
      added++;
    }
    return { added, skipped };
  });
}

export async function loadPayables(): Promise<Payable[]> {
  const rows: any[] = await db.table('financialTransactions').toArray();
  return rows.filter(r => r.type === 'outgoing' && r.status === 'Pending').map(r => ({ id: r.id, reference: r.reference || '', counterparty: r.counterparty || '', grossAmount: Number(r.grossAmount) || 0, status: r.status, refund: r.category === REFUND_CATEGORY || undefined, ...(isForeign(r) ? { currency: r.currency } : {}) }));
}

async function markLine(id: number, matchedTo: BankStatementLine['matchedTo']) {
  await db.bankLines.update(id, { status: 'RECONCILED', matchedTo });
}

async function pendingLine(id: number): Promise<BankStatementLine> {
  const line = await db.bankLines.get(id);
  if (!line || line.status !== 'PENDING') throw new Error('This bank line is already dealt with.');
  return line;
}

/** Entries for paying a supplier bill, whether from the Payables tab or a bank line. */
export async function supplierPaymentPostings(tx: SupplierBill, date: string, basis: VatBasis, reconciled: boolean, paidGBP?: number): Promise<JournalEntry[]> {
  if ((tx as any).category === REFUND_CATEGORY) return posting(await refundPostings(tx as unknown as Refund, date, reconciled), SOURCE.billPayment(tx.id!));
  const ref = billReference(tx);
  const entries: JournalEntry[] = [];
  // An expense claim's costs count when it's repaid, on either VAT scheme.
  if ((tx as any).category === EXPENSE_CATEGORY) {
    const registered = !!(await loadInvoiceSettings()).company.vatNumber;
    entries.push(...expensePostings(((tx as any).expenseLines ?? []) as PostedLine[], ref, date, registered));
  } else
  // Cash basis: the cost and its VAT count when the money goes out, unless they
  // were already counted when the bill arrived (the VAT scheme has changed since).
  // Both belong to the payment: if it's undone, so is the cost it brought in.
  if (basis === 'cash') entries.push(...await supplierBillPostings(tx, date, `Paid ${tx.counterparty}`));
  if (isForeign(tx)) entries.push(...foreignPayment(tx, date, Number(paidGBP), reconciled));
  else entries.push(...postingsForSettlement({ date, description: `Paid ${tx.counterparty}`, amount: Number(tx.grossAmount) || 0, type: 'DEBIT' }, ref).map((e) => ({ ...e, reconciled })));
  entries.push(...cisPosting(tx.cis, date, ref, tx.counterparty || 'a subcontractor'));
  return tx.id ? posting(entries, SOURCE.billPayment(tx.id)) : entries;
}

/** Pays a waiting supplier bill from the Payables tab: the bill and the ledger change together, once. */
export async function settleSupplierBill(id: string, date: string, basis: VatBasis, changes: Record<string, unknown> = {}) {
  const bills = db.table('financialTransactions');
  await db.transaction('rw', bills, db.journalEntries, db.settings, async () => {
    const tx: any = await bills.get(id);
    if (!tx || tx.status !== 'Pending') throw new Error(tx?.category === REFUND_CATEGORY ? 'That refund is already paid.' : tx?.category === EXPENSE_CATEGORY ? 'That claim is already repaid.' : 'That bill is already paid.');
    await db.journalEntries.bulkAdd(await supplierPaymentPostings(tx, date, basis, false, changes.paidGBP as number | undefined));
    await bills.put({ ...tx, ...changes, status: 'Settled', settledAt: date, updatedAt: now() });
  });
}

export async function applyMatch(lineId: number, m: MatchCandidate, basis: VatBasis) {
  if (m.kind === 'invoice') {
    const after = await db.transaction('rw', db.bankLines, db.invoices, db.journalEntries, async () => {
      const line = await pendingLine(lineId);
      const inv = await payInvoice(m.id, { id: `bank-${bankLineKey(line)}`, date: line.date, amount: m.amount, amountGBP: line.amount, method: 'Bank transfer', reference: line.description.slice(0, 80) }, { reconciled: true });
      await markLine(lineId, { kind: 'invoice', id: inv.id, label: `${inv.number} · ${inv.customerName}${inv.status === 'paid' ? '' : ' (part payment)'}` });
      return inv;
    });
    await mirrorToContact(after);
    return;
  }
  const bills = db.table('financialTransactions');
  await db.transaction('rw', db.bankLines, bills, db.journalEntries, db.settings, async () => {
    const line = await pendingLine(lineId);
    const tx: any = await bills.get(m.id);
    if (!tx || tx.status !== 'Pending') throw new Error('That supplier payment is no longer waiting.');
    await db.journalEntries.bulkAdd(await supplierPaymentPostings(tx, line.date, basis, true, line.amount));
    await bills.put({ ...tx, ...(isForeign(tx) ? { paidGBP: line.amount } : {}), status: 'Settled', paymentMethod: 'Bank transfer', settledAt: line.date, bankLine: bankLineKey(line), updatedAt: now() });
    await markLine(lineId, { kind: 'payable', id: tx.id, label: `${tx.reference} · ${tx.counterparty}` });
  });
}

/** The payment is already in the ledger (say, recorded on the Invoices tab): tick it off rather than post it twice. */
export async function tickOffRecorded(lineId: number) {
  await db.transaction('rw', db.bankLines, db.journalEntries, async () => {
    const recorded = findRecordedBankEntries(await pendingLine(lineId), await db.journalEntries.toArray());
    if (!recorded) throw new Error('That payment has already been ticked off against another bank line.');
    for (const e of recorded) await db.journalEntries.update(e.id!, { reconciled: true });
    await markLine(lineId, { kind: 'posted', label: `Already recorded: ${recorded[0].memo || recorded[0].reference}` });
  });
}

/** No document to match: post it straight to income or costs with a VAT code. */
export async function postUnmatched(lineId: number, code: VatCode, memo?: string, account?: string) {
  await db.transaction('rw', db.bankLines, db.journalEntries, async () => {
    const line = await pendingLine(lineId);
    const owed = line.type === 'DEBIT' ? owedTo(account) : undefined;
    // Recorded in Payroll already: this pays what's owed, and isn't a new cost.
    if (owed) {
      await db.journalEntries.bulkAdd(posting([{ entryDate: line.date, reference: `BANK-${bankLineKey(line).slice(0, 8).toUpperCase()}`, memo: memo || line.description, debitAccount: OWED[owed].account, creditAccount: ACCOUNTS.bank, amount: Math.round(Math.abs(line.amount) * 100) / 100, reconciled: true, createdAt: now() } as JournalEntry], SOURCE.bankLine(bankLineKey(line))));
      await markLine(lineId, { kind: 'posted', label: `Paid: ${OWED[owed].label}` });
      return;
    }
    await db.journalEntries.bulkAdd(posting(onAccount(postingsForBankLine({ ...line, description: memo || line.description }, code, `BANK-${bankLineKey(line).slice(0, 8).toUpperCase()}`), line.type === 'DEBIT' ? account : undefined), SOURCE.bankLine(bankLineKey(line))));
    await markLine(lineId, { kind: 'posted', label: memo ? `Posted: ${memo}` : 'Posted without a document' });
  });
}

export async function ignoreLine(lineId: number) {
  await pendingLine(lineId);
  await db.bankLines.update(lineId, { status: 'IGNORED', matchedTo: { kind: 'posted', label: 'Ignored (e.g. a transfer between your own accounts)' } });
}

/** Applies every confident match. Returns what it did. */
export async function autoMatch(basis: VatBasis): Promise<{ matched: number; suggested: number }> {
  const pending = (await db.bankLines.where('status').equals('PENDING').toArray()).filter(l => l.id != null) as any[];
  const lines: any[] = [];
  let matched = 0, recordedOnly = 0;
  for (const l of pending) {
    // Money already in the ledger never settles anything else. Tick it off if the line quotes its reference; otherwise ask.
    const recorded = findRecordedBankEntries(l, await db.journalEntries.toArray());
    if (!recorded) lines.push(l);
    else if (mentions(l.description, recorded[0].reference)) { await tickOffRecorded(l.id); matched++; }
    else recordedOnly++;
  }
  const plan = planMatches(lines.map(l => ({ ...l, fingerprint: l.fingerprint || '' })), await db.invoices.toArray(), await loadPayables());
  for (const a of plan.auto) {
    try { await applyMatch(a.lineId, a.match, basis); matched++; } catch {}
  }
  return { matched, suggested: plan.suggestions.size + recordedOnly };
}
