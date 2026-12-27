// packages/storage/src/approvals.ts
// Approval requests for quotes and purchase orders that break the business's
// rules (businessStructure.ts). Leave has its own approvals (leave.ts) and is
// shown alongside these in the management approvals inbox.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { ApprovalNeed, approversFor, normaliseStructure, BusinessStructure } from './businessStructure';
import { rank } from './progression';
import { inTheWay } from './teamForms';

export type ApprovalKind = 'quote' | 'purchase_order' | 'expense' | 'sales_steps' | 'form';
export const APPROVAL_LABEL: Record<ApprovalKind, string> = { quote: 'Quote', purchase_order: 'Purchase order', expense: 'Expense claim', sales_steps: 'Skip sales steps', form: 'Form' };

export interface ApprovalRequest {
  id: string;
  kind: ApprovalKind;
  /** The ID of the quote, purchase order or expense claim. */
  ref: string;
  title: string;
  /** For 'sales_steps': the customer, and the steps to skip. */
  contactId?: number;
  steps?: string[];
  amount: number;
  reasons: string[];
  needRank: number;
  requestedBy: string;
  requestedById?: number;
  approverIds: number[];
  status: 'pending' | 'approved' | 'declined' | 'withdrawn';
  decidedBy?: string;
  decidedAt?: string;
  note?: string;
  createdAt: string;
  /** For 'form': who has to agree, in turn, and which of them this is (teamFormStore.ts). */
  decidedById?: number;
  chain?: import('./teamForms').Step[];
  step?: number;
  /** What was sent, in words, and exactly, so a change afterwards shows. */
  said?: { q: string; a: string }[];
  asked?: string[];
  sum?: string;
  outcome?: { field: string; yes: string; no: string };
}

export const STRUCTURE_KEY = 'biscuit_business_structure';

export async function loadStructure(): Promise<BusinessStructure> {
  const s = await db.settings.get(STRUCTURE_KEY);
  return normaliseStructure(s?.value as any);
}

/** Later than anything saved here before, even if this computer's clock was put back: team sync keeps the newest. */
export async function saveStructure(s: BusinessStructure) {
  const was = Date.parse(((await db.settings.get(STRUCTURE_KEY)) as any)?.updatedAt || '') || 0;
  await db.settings.put({ key: STRUCTURE_KEY, value: s, updatedAt: new Date(Math.max(Date.now(), was + 1)).toISOString() } as any);
}

/** Can this person decide this request? Named approvers, or anyone at least as senior who outranks the requester. */
export function canDecideApproval(me: Pick<EmployeeProfile, 'id' | 'tier'>, r: ApprovalRequest): boolean {
  if (r.status !== 'pending' || me.id == null || me.id === r.requestedById) return false;
  if (r.approverIds.includes(me.id)) return true;
  return rank(me.tier) >= Math.max(r.needRank, 3);
}

/** Opens a request if one is needed. Returns null when the requester can approve it themselves. */
export async function requestApproval(kind: ApprovalKind, ref: string, title: string, amount: number, need: ApprovalNeed, requester: EmployeeProfile, extra: Pick<ApprovalRequest, 'contactId' | 'steps'> = {}): Promise<ApprovalRequest | null> {
  const people = await db.employees.toArray();
  const { selfApproves, approvers } = approversFor(need.rank, requester, people);
  if (selfApproves) return null;
  // One open request per item.
  const open = (await db.approvals.where('ref').equals(ref).toArray()).filter((r) => r.status === 'pending');
  for (const o of open) await db.approvals.update(o.id, { status: 'withdrawn' });
  const req: ApprovalRequest = {
    id: newRecordId(), kind, ref, title, ...extra, amount, reasons: need.reasons, needRank: need.rank,
    requestedBy: requester.name, requestedById: requester.id, approverIds: approvers.map((a) => a.id!).filter((x) => x != null),
    status: 'pending', createdAt: new Date().toISOString(),
  };
  await db.approvals.put(req);
  return req;
}

export async function decideApproval(id: string, me: EmployeeProfile, approve: boolean, note?: string): Promise<ApprovalRequest> {
  const r = await db.approvals.get(id);
  if (!r) throw new Error('That request no longer exists.');
  if (r.kind === 'form') return (await import('./teamFormStore')).decideForm(id, me, approve, note);
  if (!canDecideApproval(me, r)) throw new Error("You can't decide this one.");
  if (!approve && !note?.trim()) throw new Error('Say why, so they can fix it.');
  const decided: ApprovalRequest = { ...r, status: approve ? 'approved' : 'declined', decidedBy: me.name, decidedAt: new Date().toISOString(), note: note?.trim() || undefined };
  // Claims first: if one hasn't arrived on this computer, nothing is decided.
  if (r.kind === 'expense') {
    const { approveClaim, declineClaim } = await import('./expenseStore');
    if (approve) await approveClaim(r.ref, me.name, decided.note);
    else await declineClaim(r.ref, me.name, decided.note!);
  }
  await db.approvals.put(decided);
  if (r.kind === 'quote') {
    const q = await db.quotes.get(r.ref);
    if (q && q.status === 'awaiting_approval') {
      await db.quotes.put({ ...q, status: approve ? 'approved' : 'draft', updatedAt: decided.decidedAt!, approval: { ...(q.approval || { rank: r.needRank, reasons: r.reasons, requestedAt: r.createdAt }), decidedBy: me.name, decidedAt: decided.decidedAt, note: decided.note, approved: approve } });
    }
  } else if (r.kind === 'purchase_order') {
    const po: any = await db.table('purchaseOrders').get(r.ref);
    if (po && po.status === 'Draft') {
      await db.table('purchaseOrders').put({ ...po, status: approve ? 'Approved' : 'Draft', approvedBy: approve ? me.name : undefined, declinedBy: approve ? undefined : me.name, approvalNote: decided.note });
    }
  }
  return decided;
}

export async function pendingFor(me: EmployeeProfile): Promise<ApprovalRequest[]> {
  const all = await db.approvals.where('status').equals('pending').toArray();
  const mine = all.filter((r) => canDecideApproval(me, r)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!mine.some((r) => r.kind === 'form')) return mine;
  const forms = await db.approvals.where('kind').equals('form').toArray();
  return mine.filter((r) => r.kind !== 'form' || !inTheWay(r, forms, me));
}
