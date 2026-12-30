// packages/storage/src/approvals.ts
// Approval requests for quotes and purchase orders that break the business's
// rules (businessStructure.ts). Leave has its own approvals (leave.ts) and is
// shown alongside these in the management approvals inbox.

import { inGroup } from './privateApps';
import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { ApprovalNeed, approversFor, normaliseStructure, BusinessStructure } from './businessStructure';
import { rank } from './progression';
import { inTheWay } from './teamForms';
import { costKeeper, costsHidden, costsLocked } from './costs';
import { RULE_LABEL } from './businessStructure';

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
  /** It's about a margin that whoever asked couldn't see, so whoever decides has to be able to. */
  needsCosts?: boolean;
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
  /** About something in a private app: who it's locked for (privateApps.ts). */
  locked?: string;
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

/** Can this person decide this request? Somebody in the group, if it's in a private app. Named approvers, or anyone at least as senior who outranks the requester. */
export function canDecideApproval(me: Pick<EmployeeProfile, 'id' | 'tier'>, r: ApprovalRequest): boolean {
  if (r.status !== 'pending' || me.id == null || me.id === r.requestedById) return false;
  // Being a director doesn't count for something in a private app.
  if (r.locked && !inGroup(r.locked, me)) return false;
  if (r.approverIds.includes(me.id)) return true;
  return rank(me.tier) >= Math.max(r.needRank, 3);
}

/** While costs are kept to a group, a reason mustn't say what a margin or an order came to: everyone can read it. */
export async function quietly(need: ApprovalNeed): Promise<ApprovalNeed> {
  if (!(await costsLocked())) return need;
  const word = (kind: 'quote_margin' | 'po_value') => RULE_LABEL[kind](0).split('0')[0];
  return { ...need, reasons: need.reasons.map((r) => (r.startsWith(word('quote_margin')) ? 'Its margin needs approving' : r.startsWith(word('po_value')) ? 'Its value needs approving' : r)) };
}

/** Opens a request if one is needed. Returns null when the requester can approve it themselves. */
export async function requestApproval(kind: ApprovalKind, ref: string, title: string, amount: number, need: ApprovalNeed, requester: EmployeeProfile, extra: Pick<ApprovalRequest, 'contactId' | 'steps'> = {}): Promise<ApprovalRequest | null> {
  const people = await db.employees.toArray();
  need = await quietly(need);
  const { selfApproves, approvers } = approversFor(need.rank, requester, people);
  // However senior they are, someone who can't see the margin can't approve it.
  if (selfApproves && !need.needsCosts) return null;
  const keeper = need.needsCosts ? (await costKeeper())?.id : undefined;
  // One open request per item.
  const open = (await db.approvals.where('ref').equals(ref).toArray()).filter((r) => r.status === 'pending');
  for (const o of open) await db.approvals.update(o.id, { status: 'withdrawn' });
  const req: ApprovalRequest = {
    id: newRecordId(), kind, ref, title, ...extra, amount, reasons: need.reasons, needRank: need.rank, ...(need.needsCosts ? { needsCosts: true } : {}),
    requestedBy: requester.name, requestedById: requester.id, approverIds: [...new Set([...(keeper != null ? [keeper] : []), ...approvers.map((a) => a.id!).filter((x) => x != null)])],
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
  if (approve && (r.needsCosts || r.kind === 'purchase_order') && (await costsHidden())) throw new Error(`This needs someone who can see what things cost. Ask ${(await costKeeper())?.name ?? 'whoever keeps the costs'}.`);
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
  const blind = all.some((r) => r.needsCosts || r.kind === 'purchase_order') && (await costsHidden());
  const mine = all.filter((r) => canDecideApproval(me, r) && !(blind && (r.needsCosts || r.kind === 'purchase_order'))).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!mine.some((r) => r.kind === 'form')) return mine;
  const forms = await db.approvals.where('kind').equals('form').toArray();
  return mine.filter((r) => r.kind !== 'form' || !inTheWay(r, forms, me));
}
