// packages/storage/src/purchaseOrderEmail.ts
//
// The email that goes to a supplier with a purchase order. Everything about the
// buyer comes from the business's own invoice settings; what isn't filled in is
// left out, never made up.

import { locale, taxWord } from './country';
import type { CompanyDetails } from './invoicing';
import { homeSign, ukTax } from './homeCurrency';

export interface PurchaseOrderDocument {
  poNumber: string;
  /** The supplier's quote it accepts, if there was one. */
  quoteRef?: string;
  vendorName: string;
  vendorContact?: string;
  /** Only a supplier with a VAT number can charge VAT. */
  vendorVatNumber?: string;
  paymentTerms?: string;
  item: string;
  quantity: number;
  unitPrice: number;
  lines?: { sku?: string; name: string; quantity: number; unitCost: number }[];
  net: number;
  leadTimeDays?: number;
  notes?: string;
  date: string;
  sentBy?: string;
}

const money = (n: number) => `${homeSign()}${n.toFixed(2)}`;
/** A price each can be a fraction of a penny. */
const each = (n: number) => `${homeSign()}${n.toLocaleString(locale(), { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

export const purchaseOrderLines = (po: Pick<PurchaseOrderDocument, 'lines' | 'item' | 'quantity' | 'unitPrice'>) =>
  po.lines?.length ? po.lines : [{ sku: undefined, name: po.item, quantity: po.quantity, unitCost: po.unitPrice }];

/** VAT to expect from the supplier at the standard rate, or null if they have no VAT number saved. */
export function purchaseOrderVat(po: Pick<PurchaseOrderDocument, 'net' | 'vendorVatNumber'>): { vat: number | null; gross: number } {
  const vat = ukTax() && po.vendorVatNumber?.trim() ? Math.round(po.net * 20) / 100 : null;
  return { vat, gross: Math.round((po.net + (vat ?? 0)) * 100) / 100 };
}

export function purchaseOrderEmail(po: PurchaseOrderDocument, company: CompanyDetails): { subject: string; text: string } {
  const us = company.name.trim();
  const { vat, gross } = purchaseOrderVat(po);
  const address = company.address?.trim();
  const email = company.email?.trim();
  const lines = [
    `Dear ${po.vendorContact?.trim() || po.vendorName},`,
    '',
    po.quoteRef ? `Please accept this purchase order, based on your quote ${po.quoteRef}.` : 'Please accept this purchase order.',
    '',
    `PO number:       ${po.poNumber}`,
    ...(po.quoteRef ? [`Your quote:      ${po.quoteRef}`] : []),
    `Supplier:        ${po.vendorName}`,
    `Date:            ${po.date}`,
    '',
    ...purchaseOrderLines(po).flatMap((l) => [`Item:            ${l.name}`, `Quantity:        ${l.quantity}`, `Unit price:      ${each(l.unitCost)}`]),
    ...(vat === null
      ? [`Total:           ${money(po.net)} before ${taxWord()}. ${ukTax() ? "If you're registered for VAT, add it on your invoice." : `Add any ${taxWord()} on your invoice.`}`]
      : [`Net:             ${money(po.net)}`, `VAT at 20%:      ${money(vat)}`, `Total:           ${money(gross)}`]),
    ...(po.leadTimeDays ? [`Lead time:       ${po.leadTimeDays} working days`] : []),
    `Payment terms:   ${po.paymentTerms || 'as agreed'}`,
    ...(po.notes ? ['', po.notes] : []),
    '',
    ...(address ? ['Deliver to:', ...(us ? [us] : []), address, ''] : []),
    `Please put ${po.poNumber} on your delivery note and invoice.${email ? ` Send the invoice to ${email}.` : ''}`,
    '',
    'Please confirm you have this order and when you expect to deliver.',
    '',
    'Kind regards,',
    ...(po.sentBy?.trim() ? [po.sentBy.trim()] : []),
    ...(us ? [us] : []),
  ];
  return { subject: `Purchase order ${po.poNumber}${us ? ` from ${us}` : ''}${po.quoteRef ? ` (your quote ${po.quoteRef})` : ''}`, text: lines.join('\n') };
}

/** What the business still needs to fill in for the email to be complete. */
export function missingForPurchaseOrder(company: CompanyDetails, vendorEmail?: string): string[] {
  return [
    ...(company.name.trim() ? [] : ['your business name']),
    ...(company.address?.trim() ? [] : ['your delivery address']),
    ...(company.email?.trim() ? [] : ['the email address for invoices']),
    ...(vendorEmail?.trim() ? [] : ["the supplier's email address"]),
  ];
}
