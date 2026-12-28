// packages/storage/src/quoting.ts
// Sales quotes: lines, discounts, VAT, margin, validity, versions, approval and
// what a quote becomes once accepted (an invoice or a sales order). Pure rules.

import type { InvoiceLine } from './invoicing';
import { rateFor, VatCode, splitNet } from './vat';
import { type BundleLine, saysParts } from './pricing';
import { ApprovalNeed, approvalNeeded, ApprovalRule, OrderType } from './businessStructure';

export interface QuoteLine {
  description: string;
  sku?: string;
  quantity: number;
  unitPrice: number; // before VAT and discount
  discountPct: number;
  vatCode: VatCode;
  /** Unit cost, for margin. Optional. */
  unitCost?: number;
  /** What's in it, if it's a bundle (pricing.ts). */
  bundle?: BundleLine;
  /** Biscuit set the price, and keeps it right as the quantity changes: the rule's name, or empty for the usual price. Gone once someone types a price. */
  priced?: string;
  /** The discount came from the quote's promo code, so it goes if the code does. */
  promo?: boolean;
}

export type QuoteStatus = 'draft' | 'awaiting_approval' | 'approved' | 'sent' | 'accepted' | 'declined' | 'superseded' | 'converted';

export interface Quote {
  id: string;
  /** Q-0001; revisions keep the number and bump the version. */
  number: string;
  version: number;
  contactId?: number;
  customerName: string;
  customerEmail: string;
  lines: QuoteLine[];
  validUntil: string;
  depositPct: number;
  orderType: OrderType;
  /** The promo code on it (promos.ts). */
  promo?: { id: string; code: string };
  notes?: string;
  terms?: string;
  status: QuoteStatus;
  createdBy: string;
  createdById?: number;
  approval?: { rank: number; reasons: string[]; requestedAt: string; decidedBy?: string; decidedAt?: string; note?: string; approved?: boolean };
  sentAt?: string;
  decidedOn?: string;
  /** Who you were up against when it was answered, why they said no, and who they chose (competitors.ts). */
  rivals?: string[];
  lostWhy?: import('./competitors').LostWhy;
  lostTo?: string;
  convertedTo?: { kind: 'invoice' | 'order' | 'job'; ref: string };
  createdAt: string;
  updatedAt: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function lineTotals(l: QuoteLine) {
  const gross = l.quantity * l.unitPrice;
  const net = r2(gross * (1 - (l.discountPct || 0) / 100));
  const vat = r2(net * rateFor(l.vatCode) / 100);
  const cost = l.unitCost != null ? r2(l.unitCost * l.quantity) : null;
  return { list: r2(gross), net, vat, cost };
}

/**
 * The price each once the discount is off. It keeps fractions of a penny: 10% off
 * 35p is 31.5p, and rounding that to 32p would overcharge by £1.25 on 250.
 */
export function chargedPrice(l: Pick<QuoteLine, 'quantity' | 'unitPrice' | 'discountPct' | 'vatCode' | 'unitCost'>): number {
  if (!l.discountPct) return l.unitPrice;
  const net = lineTotals(l as QuoteLine).net;
  const each = Math.round(l.unitPrice * (1 - l.discountPct / 100) * 1e8) / 1e8;
  return r2(l.quantity * each) === net || !l.quantity ? each : Math.round((net / l.quantity) * 1e8) / 1e8;
}

export interface QuoteTotals { list: number; discount: number; net: number; vat: number; total: number; discountPct: number; cost: number | null; marginPct: number | null; deposit: number }

export function quoteTotals(q: Pick<Quote, 'lines' | 'depositPct'>): QuoteTotals {
  let list = 0, net = 0, cost = 0, costKnown = q.lines.length > 0;
  const byCode = new Map<VatCode, number>();
  for (const l of q.lines) {
    const t = lineTotals(l);
    list += t.list; net += t.net;
    byCode.set(l.vatCode, (byCode.get(l.vatCode) || 0) + t.net);
    if (t.cost == null) costKnown = false; else cost += t.cost;
  }
  // VAT is worked out on each rate's total, as the invoice does, so the two can't differ by a penny.
  const vat = [...byCode].reduce((a, [code, n]) => a + splitNet(n, code).vat, 0);
  const total = r2(net + vat);
  const discount = r2(list - net);
  return {
    list: r2(list), discount, net: r2(net), vat: r2(vat), total,
    discountPct: list > 0 ? Math.round((discount / list) * 1000) / 10 : 0,
    cost: costKnown ? r2(cost) : null,
    marginPct: costKnown && net > 0 ? Math.round(((net - cost) / net) * 1000) / 10 : null,
    deposit: r2(total * (q.depositPct || 0) / 100),
  };
}

export function quoteProblems(q: Quote): string[] {
  const errs: string[] = [];
  if (!q.customerName.trim()) errs.push('Choose the customer.');
  if (!q.lines.length) errs.push('Add at least one line.');
  q.lines.forEach((l, i) => {
    if (!l.description.trim()) errs.push(`Line ${i + 1} needs a description.`);
    if (!(l.quantity > 0)) errs.push(`Line ${i + 1}: quantity must be more than 0.`);
    if (!(l.unitPrice >= 0)) errs.push(`Line ${i + 1}: price can't be negative.`);
    if (!(l.discountPct >= 0 && l.discountPct <= 100)) errs.push(`Line ${i + 1}: discount must be 0 to 100%.`);
  });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.validUntil)) errs.push('Set a valid-until date.');
  return errs;
}

/** `beyondRules` is how much is off what the price rules say (pricing.ts), so lowering a price counts the same as a discount. */
export function approvalFor(q: Quote, rules: ApprovalRule[], beyondRules?: number, marginHidden = false): ApprovalNeed {
  const t = quoteTotals(q);
  return approvalNeeded(rules, { discountPct: beyondRules ?? t.discountPct, value: t.net, marginPct: t.marginPct, marginHidden });
}

export function isExpired(q: Pick<Quote, 'validUntil' | 'status'>, today: string) {
  return ['draft', 'awaiting_approval', 'approved', 'sent'].includes(q.status) && q.validUntil < today;
}

/** What can happen next. Expired quotes can only be revised. */
export function allowedActions(q: Quote, today: string): ('edit' | 'submit' | 'send' | 'accept' | 'decline' | 'revise' | 'convert')[] {
  if (isExpired(q, today)) return ['revise'];
  switch (q.status) {
    case 'draft': return ['edit', 'submit'];
    case 'awaiting_approval': return [];
    case 'approved': return ['send', 'revise'];
    case 'sent': return ['accept', 'decline', 'revise'];
    case 'accepted': return ['convert'];
    case 'declined': return ['revise'];
    default: return [];
  }
}

export function nextQuoteNumber(existing: Pick<Quote, 'number'>[], prefix = 'Q'): string {
  const re = new RegExp(`^${prefix.replace(/[^A-Za-z0-9-]/g, '')}-(\\d+)$`);
  const max = existing.reduce((m, q) => { const x = re.exec(q.number); return x ? Math.max(m, Number(x[1])) : m; }, 0);
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

/** What a line says on paper: a bundle says what's in it. */
export const lineText = (l: Pick<QuoteLine, 'description' | 'bundle'>) => (l.bundle ? `${l.description} (${saysParts(l.bundle)})` : l.description);

/** Lines for an invoice: the discount is folded into the unit price so VAT is worked on what's charged. */
export function toInvoiceLines(q: Quote): InvoiceLine[] {
  return q.lines.map((l) => ({
    description: l.discountPct ? `${lineText(l)} (${l.discountPct}% discount)` : lineText(l),
    quantity: l.quantity,
    unitPrice: chargedPrice(l),
    vatCode: l.vatCode,
  }));
}
