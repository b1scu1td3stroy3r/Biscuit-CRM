// packages/storage/src/sync/invoiceMerge.ts
//
// Two people recording different payments on one invoice aren't disagreeing:
// both payments happened. They are combined, unless they could be the same
// payment entered twice, which only a person can tell. Pure functions, and the
// result is the same on every device whatever order the versions come in.

import { Invoice, InvoicePayment, invoiceTotals } from '../invoicing';

export interface InvoiceVersion {
  deleted: boolean;
  data: Record<string, unknown>;
}

/** Changed by taking a payment, sending or chasing, so a difference here alone isn't a disagreement. */
const ACTIVITY = new Set(['payments', 'reminders', 'status', 'updatedAt', 'sentAt', 'sentTo', 'contactId', 'payLink', 'paypalLink']);
const LIVE = new Set(['issued', 'sent', 'part_paid', 'paid']);
const asInvoice = (v: InvoiceVersion) => v.data as unknown as Invoice;
const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);

function union<T>(lists: (T[] | undefined)[], key: (x: T) => string, order: (x: T) => string): T[] {
  const m = new Map<string, T>();
  for (const l of lists) for (const x of l || []) if (!m.has(key(x))) m.set(key(x), x);
  return [...m.values()].sort((a, b) => order(a).localeCompare(order(b)));
}
const allPayments = (vs: InvoiceVersion[]) => union(vs.map((v) => asInvoice(v).payments), (p) => p.id, (p) => `${p.date} ${p.id}`);

export type PaymentClash =
  | 'none' /** the versions hold the same payments, or can't be combined at all */
  | 'add' /** different payments: keep them all */
  | 'ask' /** could be one payment entered twice */
  | 'too_much'; /** together they come to more than the invoice */

export function paymentClash(versions: InvoiceVersion[]): PaymentClash {
  if (versions.some((v) => v.deleted || !LIVE.has(asInvoice(v).status))) return 'none';
  const ids = versions.map((v) => new Set((asInvoice(v).payments || []).map((p) => p.id)));
  const all = allPayments(versions);
  const extra = all.filter((p) => !ids.every((s) => s.has(p.id)));
  if (!extra.length) return 'none';
  if (versions.some((v) => pence(all.reduce((a, p) => a + (Number(p.amount) || 0), 0)) > pence(invoiceTotals(asInvoice(v)).gross))) return 'too_much';
  const together = (a: InvoicePayment, b: InvoicePayment) => ids.some((s) => s.has(a.id) && s.has(b.id));
  // The same amount from two people is suspicious even a few days apart: one may use the bank's date.
  const near = (a: InvoicePayment, b: InvoicePayment) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 7 * 86_400_000;
  const twice = extra.some((a) => all.some((b) => a.id !== b.id && !together(a, b) && pence(a.amount) === pence(b.amount) && near(a, b)));
  return twice ? 'ask' : 'add';
}

/** One version with every version's payments, reminders and sending record. */
export function withAllPayments(keep: InvoiceVersion, versions: InvoiceVersion[]): Record<string, unknown> {
  const all = versions.map(asInvoice);
  const { contactId: _local, ...base } = asInvoice(keep);
  const payments = allPayments(versions);
  const lastSent = all.filter((i) => i.sentAt).sort((a, b) => `${b.sentAt} ${b.sentTo}`.localeCompare(`${a.sentAt} ${a.sentTo}`))[0];
  const merged = {
    ...base,
    payments,
    reminders: union(all.map((i) => i.reminders), (r) => `${r.stage} ${r.sentAt}`, (r) => `${r.sentAt} ${r.stage}`),
    ...(lastSent ? { sentAt: lastSent.sentAt, sentTo: lastSent.sentTo } : {}),
    updatedAt: all.map((i) => i.updatedAt || '').sort().reverse()[0],
  } as Invoice;
  // The newest link of each kind, and if anyone has seen it closed, it's closed.
  const newest = <T extends { id: string; turn: number; closed?: true }>(links: (T | undefined)[]) => links.filter((l): l is T => !!l).sort((a, b) => b.turn - a.turn || Number(!!b.closed) - Number(!!a.closed) || a.id.localeCompare(b.id))[0];
  const link = newest(all.map((i) => i.payLink)), paypal = newest(all.map((i) => i.paypalLink));
  if (link) merged.payLink = link;
  if (paypal) merged.paypalLink = paypal;
  const t = invoiceTotals(merged);
  merged.status = payments.length && t.balance <= 0 ? 'paid' : t.paid > 0 ? 'part_paid' : lastSent ? 'sent' : 'issued';
  return merged as unknown as Record<string, unknown>;
}

/** Whether anything a person would have to choose between is different (customer, lines, dates...). */
export function onlyActivityDiffers(versions: InvoiceVersion[]): boolean {
  if (versions.some((v) => v.deleted || !LIVE.has(asInvoice(v).status))) return false;
  const keys = new Set(versions.flatMap((v) => Object.keys(v.data)));
  return [...keys].every((k) => ACTIVITY.has(k) || new Set(versions.map((v) => JSON.stringify(v.data[k] ?? null))).size === 1);
}

/** The combined invoice, or null if a person needs to decide. */
export function autoMerge(versions: InvoiceVersion[]): Record<string, unknown> | null {
  if (!onlyActivityDiffers(versions)) return null;
  const clash = paymentClash(versions);
  return clash === 'none' || clash === 'add' ? withAllPayments(versions[0], versions) : null;
}
