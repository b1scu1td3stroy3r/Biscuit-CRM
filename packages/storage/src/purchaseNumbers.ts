// packages/storage/src/purchaseNumbers.ts

import { invoiceSeries } from './invoiceStore';

/** The next order number for this year. With team sync on, each device has its own run, so two people can't pick the same one. */
export function nextPONumber(existing: { poNumber?: string }[], year = new Date().getFullYear()): string {
  const start = `${invoiceSeries('PO')}-${year}-`;
  const max = existing.reduce((m, p) => {
    const n = p.poNumber?.startsWith(start) ? p.poNumber.slice(start.length) : '';
    return /^\d+$/.test(n) ? Math.max(m, Number(n)) : m;
  }, 0);
  return `${start}${String(max + 1).padStart(4, '0')}`;
}
