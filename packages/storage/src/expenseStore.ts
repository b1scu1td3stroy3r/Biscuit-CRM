// packages/storage/src/expenseStore.ts
//
// Saves expense claims and moves them along: draft → sent for approval →
// approved → repaid. An approved claim joins the bills waiting to be paid, so
// repaying it, and matching it to the bank, works like any other bill.

import { dayHere } from './country';
import { db, EmployeeProfile } from './db';
import { inMoney } from './inMoney';
import { newRecordId } from './contract/ids';
import { randomRef } from './refs';
import { rank } from './progression';
import { ApprovalRequest, requestApproval } from './approvals';
import type { ApproverRank } from './businessStructure';
import { approvedFor, claimProblems, claimTotal, EXPENSE_CATEGORY, ExpenseClaim, ExpenseLine, postedLines, priceClaim, receiptKind } from './expenses';

const now = () => new Date().toISOString();
const today = () => dayHere();

export interface Receipt {
  id: string;
  claimId: string;
  name: string;
  /** The picture or PDF itself, as a data address. */
  data: string;
  /** Set once the claim is sent. Until then it stays on this computer (teamSync.ts). */
  sent?: boolean;
  addedAt: string;
}

export function newClaim(me: Pick<EmployeeProfile, 'id' | 'name'>, title = ''): ExpenseClaim {
  const at = now();
  return { id: newRecordId(), number: randomRef('EXP', 6), employeeId: me.id, employeeName: me.name, title, lines: [], status: 'draft', createdAt: at, updatedAt: at };
}

const editable = (c: ExpenseClaim | undefined) => !c || c.status === 'draft' || c.status === 'declined';

/** Saves changes to a claim that hasn't been sent, or was sent back. */
export async function saveClaim(c: ExpenseClaim): Promise<ExpenseClaim> {
  return db.transaction('rw', db.expenseClaims, db.expenseReceipts, async () => {
    const saved = await db.expenseClaims.get(c.id);
    if (!editable(saved)) throw new Error('This claim has been sent, so it can’t be changed. Take it back first.');
    const priced = priceClaim({ ...c, status: saved?.status ?? 'draft', updatedAt: now() }, approvedFor(c, await db.expenseClaims.toArray()));
    // Keep what team sync knows about the row.
    await db.expenseClaims.put({ ...saved, ...priced });
    // Only receipts taken off: one just added may not be on its line yet.
    const kept = new Set(priced.lines.map((l) => l.receiptId));
    await db.expenseReceipts.bulkDelete((saved?.lines ?? []).flatMap((l) => (l.receiptId && !kept.has(l.receiptId) ? [l.receiptId] : [])));
    return priced;
  });
}

export async function deleteClaim(id: string): Promise<void> {
  await db.transaction('rw', db.expenseClaims, db.expenseReceipts, async () => {
    if (!editable(await db.expenseClaims.get(id))) throw new Error('A claim that’s been sent can’t be deleted. Take it back first.');
    await db.expenseReceipts.where('claimId').equals(id).delete();
    await db.expenseClaims.delete(id);
  });
}

export async function addReceipt(claimId: string, name: string, data: string): Promise<Receipt> {
  if (!receiptKind(data)) throw new Error('That file can’t be used. Choose a photo or a PDF under 1.5 MB.');
  const r: Receipt = { id: newRecordId(), claimId, name: name.slice(0, 120), data, addedAt: now() };
  await db.expenseReceipts.put(r);
  return r;
}

/** One step above the person claiming, up to a manager. A manager's own claim goes to a director. */
const rankFor = (me: EmployeeProfile) => Math.min(3, Math.max(2, rank(me.tier) + 1)) as ApproverRank;

/** Sends a claim for approval. If nobody is senior to the person claiming, it's approved straight away. */
export async function submitClaim(id: string, me: EmployeeProfile): Promise<{ claim: ExpenseClaim; request: ApprovalRequest | null }> {
  const saved = await db.expenseClaims.get(id);
  if (!saved || !editable(saved)) throw new Error('This claim has already been sent.');
  const claim = priceClaim(saved, approvedFor(saved, await db.expenseClaims.toArray()));
  const problems = claimProblems(claim, today());
  if (problems.length) throw new Error(problems.join(' '));
  const sent: ExpenseClaim = { ...claim, status: 'submitted', submittedAt: now(), updatedAt: now(), decidedBy: undefined, decidedAt: undefined, decisionNote: undefined };
  await db.transaction('rw', db.expenseClaims, db.expenseReceipts, async () => {
    await db.expenseClaims.put(sent);
    const used = new Set(claim.lines.map((l) => l.receiptId));
    await db.expenseReceipts.where('claimId').equals(id).filter((r) => !used.has(r.id)).delete();
    await db.expenseReceipts.where('claimId').equals(id).modify({ sent: true });
  });
  const missing = claim.lines.filter((l) => l.kind === 'receipt' && !l.receiptId).length;
  const reasons = [`${claim.lines.length} ${claim.lines.length === 1 ? 'item' : 'items'}`, ...(missing ? [`${missing} with no receipt`] : [])];
  const request = await requestApproval('expense', id, `${claim.number}${claim.title ? `, ${claim.title}` : ''}`, claimTotal(sent), { rank: rankFor(me), reasons }, me);
  if (request) return { claim: sent, request };
  return { claim: await approveClaim(id, me.name), request: null };
}

/** Takes back a claim nobody has decided yet, so it can be changed. */
export async function withdrawClaim(id: string): Promise<void> {
  await db.transaction('rw', db.expenseClaims, db.approvals, async () => {
    const c = await db.expenseClaims.get(id);
    if (c?.status !== 'submitted') throw new Error('This claim has already been decided.');
    for (const r of await db.approvals.where('ref').equals(id).toArray()) if (r.status === 'pending') await db.approvals.update(r.id, { status: 'withdrawn' });
    // It may already be on colleagues' computers, so it goes back to "sent back", not to a private draft.
    await db.expenseClaims.update(id, { status: 'declined', decisionNote: 'Taken back to change.', decidedBy: undefined, updatedAt: now() });
  });
}

/** The payment has the claim's own ID, so two people approving it apart still make one. */
export const paymentIdFor = (claimId: string) => `exp-${claimId}`;

/** What an approved claim leaves to pay. */
export function paymentForClaim(done: ExpenseClaim) {
  const lines = postedLines(done), gross = claimTotal(done), id = paymentIdFor(done.id);
  const vat = lines.reduce((t, l) => t + (l.noVatBack ? 0 : Math.round(l.vat * 100)), 0) / 100;
  return {
    id, syncId: id, type: 'outgoing', category: EXPENSE_CATEGORY, reference: done.number, counterparty: done.employeeName,
    grossAmount: gross, vatAmount: vat, netAmount: Math.round((gross - vat) * 100) / 100, status: 'Pending', paymentMethod: 'Bank Transfer',
    timestamp: done.decidedAt, recordedAt: done.decidedAt, claimId: done.id, expenseLines: lines,
  };
}

/** Approves a claim and puts it with the bills to pay. Mileage is worked out again, in case earlier miles have been approved since. */
export async function approveClaim(id: string, by: string, note?: string): Promise<ExpenseClaim> {
  const payments = db.table('financialTransactions');
  return db.transaction('rw', db.expenseClaims, payments, async () => {
    const c = await db.expenseClaims.get(id);
    if (!c) throw new Error('This claim hasn’t reached this computer yet. Try again after the next sync.');
    if (c.status !== 'submitted') throw new Error('This claim isn’t waiting for approval any more.');
    const done: ExpenseClaim = { ...priceClaim(c, approvedFor(c, await db.expenseClaims.toArray())), status: 'approved', decidedBy: by, decidedAt: now(), decisionNote: note, updatedAt: now() };
    await db.expenseClaims.put(done);
    if (!inMoney()) await payments.put(paymentForClaim(done)); // or somebody with the books adds it (booksWaiting.ts)
    return done;
  });
}

export async function declineClaim(id: string, by: string, note: string): Promise<void> {
  const c = await db.expenseClaims.get(id);
  if (!c) throw new Error('This claim hasn’t reached this computer yet. Try again after the next sync.');
  if (c.status !== 'submitted') throw new Error('This claim isn’t waiting for approval any more.');
  await db.expenseClaims.update(id, { status: 'declined', decidedBy: by, decidedAt: now(), decisionNote: note, updatedAt: now() });
}

export const newLine = (kind: ExpenseLine['kind']): ExpenseLine =>
  kind === 'mileage'
    ? { id: newRecordId(), kind, date: today(), description: '', gross: 0, vehicle: 'car', miles: undefined }
    : { id: newRecordId(), kind, date: today(), description: '', gross: 0, type: 'travel', vat: undefined };
