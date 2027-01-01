// packages/storage/src/vatToSend.ts
//
// What a business needs to send its VAT return with other software, and pay it.
// Biscuit CRM doesn't send returns itself: see docs/hmrc-vat.md. The figures go
// across in a file, because HMRC doesn't count retyping or copying as a digital link.

import type { VatQuarter, VatReturn } from './vat';
import { toHmrcReturnBody } from './hmrcVat';
import type { Sheet } from './xlsx';

/** One calendar month and 7 days after the quarter ends, which is always a month's last day. */
export function vatDue(quarterEnd: string): string {
  const [year, month] = quarterEnd.split('-').map(Number);
  return new Date(Date.UTC(year, month + 1, 7)).toISOString().slice(0, 10);
}

/** The reference HMRC asks for when VAT is paid: nine digits and no spaces. Null if it isn't a UK VAT number. */
export function vatReference(vrn: string): string | null {
  const digits = String(vrn || '').replace(/\s+/g, '').replace(/^GB/i, '');
  return /^\d{9}$/.test(digits) ? digits : null;
}

/**
 * A workbook for bridging software. Box 1 to box 9 are always C2 to C10 of the
 * first sheet, so software that remembers its cells works again next quarter.
 * Don't move them.
 */
export function vatSheets(v: VatReturn, quarter: VatQuarter, about: { business: string; vrn: string; scheme: string }): Sheet[] {
  const b = toHmrcReturnBody(v, '0000', false); // the same rounding as a return sent to HMRC
  return [{
    name: 'VAT return', rows: [
      ['Box', 'What it is', 'Amount'],
      ['Box 1', 'VAT due on sales and other outputs', b.vatDueSales],
      ['Box 2', 'VAT due on goods bought from the EU into Northern Ireland (not worked out)', b.vatDueAcquisitions],
      ['Box 3', 'Total VAT due', b.totalVatDue],
      ['Box 4', 'VAT reclaimed on purchases', b.vatReclaimedCurrPeriod],
      ['Box 5', v.payable ? 'Net VAT to pay HMRC' : 'Net VAT to get back from HMRC', b.netVatDue],
      ['Box 6', 'Sales without VAT, in whole pounds', b.totalValueSalesExVAT],
      ['Box 7', 'Purchases without VAT, in whole pounds', b.totalValuePurchasesExVAT],
      ['Box 8', 'Goods sent from Northern Ireland to the EU (not worked out)', b.totalValueGoodsSuppliedExVAT],
      ['Box 9', 'Goods bought from the EU into Northern Ireland (not worked out)', b.totalAcquisitionsExVAT],
      [],
      ['Business', about.business || 'Not set'],
      ['VAT number', vatReference(about.vrn) ?? 'Not set'],
      ['From', quarter.from],
      ['To', quarter.to],
      ['Counted', about.scheme],
      ['Made by', 'Biscuit CRM. This hasn’t been sent to HMRC.'],
    ],
  }];
}
