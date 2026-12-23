// packages/storage/src/bankMatchStore.ts
// Keeps imported bank lines and applies matches: invoice payments, supplier
// payments, or a plain posting with a VAT code when nothing matches.

import { db, BankStatementLine } from './db';
import { BankLine, MatchCandidate, Payable, planMatches } from './bankMatch';
import { postingsForPayment, recordPayment } from './invoicing';
import { postingsForBankLine, postingsForPurchaseInvoice, postingsForSettlement, VatBasis, VatCode } from './vat';

const now = () => new Date().toISOString();

export async function importBankLines(lines: BankLine[]): Promise<{ added: number; skipped: number }> {
  let added = 0, skipped = 0;
  for (const l of lines) {
    if (await db.bankLines.where('fingerprint').equals(l.fingerprint).count()) { skipped++; continue; }
    await db.bankLines.add({ date: l.date, description: l.description, amount: l.amount, type: l.type, status: 'PENDING', fingerprint: l.fingerprint, importedAt: now() });
    added++;
  }
  return { added, skipped };
}

export async function loadPayables(): Promise<Payable[]> {
  const rows: any[] = await db.table('financialTransactions').toArray();
  return rows.filter(r => r.type === 'outgoing' && r.status === 'Pending').map(r => ({ id: r.id, reference: r.reference || '', counterparty: r.counterparty || '', grossAmount: Number(r.grossAmount) || 0, status: r.status }));
}

async function markLine(id: number, matchedTo: BankStatementLine['matchedTo']) {
  await db.bankLines.update(id, { status: 'RECONCILED', matchedTo });
}

export async function applyMatch(lineId: number, m: MatchCandidate, basis: VatBasis) {
  const line = await db.bankLines.get(lineId);
  if (!line || line.status !== 'PENDING') throw new Error('This bank line is already dealt with.');
  if (m.kind === 'invoice') {
    const inv = await db.invoices.get(m.id);
    if (!inv) throw new Error('Invoice not found.');
    const after = recordPayment(inv, { date: line.date, amount: m.amount, amountGBP: line.amount, method: 'Bank transfer', reference: line.description.slice(0, 80) });
    await db.journalEntries.bulkAdd(postingsForPayment(after, after.payments[after.payments.length - 1], basis).map(e => ({ ...e, reconciled: true })) as any);
    await db.invoices.put(after);
    // Keep the deal's invoice status in step for older screens.
    if (after.contactId) await db.contacts.update(after.contactId, { invoiceStatus: after.status === 'paid' ? 'Paid' : 'Issued', updatedAt: now() } as any).catch(() => {});
    await markLine(lineId, { kind: 'invoice', id: inv.id, label: `${inv.number} · ${inv.customerName}${after.status === 'paid' ? '' : ' (part payment)'}` });
    return;
  }
  const tx: any = await db.table('financialTransactions').get(m.id);
  if (!tx || tx.status !== 'Pending') throw new Error('That supplier payment is no longer waiting.');
  const ref = String(tx.reference || 'PAYMENT').split(/[\s[]/)[0];
  const entries: any[] = [];
  if (basis === 'cash') {
    // Cash basis: the cost and its VAT count when the money goes out.
    const net = Number(tx.netAmount) || line.amount;
    const code: VatCode = (Number(tx.vatAmount) || 0) === 0 ? 'zero' : 'standard';
    entries.push(...postingsForPurchaseInvoice({ date: line.date, reference: ref, memo: `Paid ${tx.counterparty}`, net, code }));
  }
  entries.push(...postingsForSettlement({ date: line.date, description: `Paid ${tx.counterparty}`, amount: line.amount, type: 'DEBIT' }, ref));
  await db.journalEntries.bulkAdd(entries);
  await db.table('financialTransactions').put({ ...tx, status: 'Settled', paymentMethod: 'Bank transfer', settledAt: line.date, updatedAt: now() });
  await markLine(lineId, { kind: 'payable', id: tx.id, label: `${tx.reference} · ${tx.counterparty}` });
}

/** No document to match: post it straight to income or costs with a VAT code. */
export async function postUnmatched(lineId: number, code: VatCode, memo?: string) {
  const line = await db.bankLines.get(lineId);
  if (!line || line.status !== 'PENDING') throw new Error('This bank line is already dealt with.');
  const ref = `BANK-${lineId}`;
  await db.journalEntries.bulkAdd(postingsForBankLine({ ...line, description: memo || line.description }, code, ref) as any);
  await markLine(lineId, { kind: 'posted', label: memo ? `Posted: ${memo}` : 'Posted without a document' });
}

export async function ignoreLine(lineId: number) {
  await db.bankLines.update(lineId, { status: 'IGNORED', matchedTo: { kind: 'posted', label: 'Ignored (e.g. a transfer between your own accounts)' } });
}

/** Applies every confident match. Returns what it did. */
export async function autoMatch(basis: VatBasis): Promise<{ matched: number; suggested: number }> {
  const lines = (await db.bankLines.where('status').equals('PENDING').toArray()).filter(l => l.id != null) as any[];
  const plan = planMatches(lines.map(l => ({ ...l, fingerprint: l.fingerprint || '' })), await db.invoices.toArray(), await loadPayables());
  let matched = 0;
  for (const a of plan.auto) {
    try { await applyMatch(a.lineId, a.match, basis); matched++; } catch {}
  }
  return { matched, suggested: plan.suggestions.size };
}
