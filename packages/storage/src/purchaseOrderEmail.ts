// packages/storage/src/purchaseOrderEmail.ts
//
// The email that goes to a supplier with a purchase order. Everything about the
// buyer comes from the business's own invoice settings; what isn't filled in is
// left out, never made up.

import type { CompanyDetails } from './invoicing';

export interface PurchaseOrderEmailInput {
  poNumber: string;
  quoteRef: string;
  vendorName: string;
  vendorContact?: string;
  paymentTerms?: string;
  item: string;
  quantity: number;
  unitPrice: number;
  net: number;
  leadTimeDays: number;
  date: string;
  sentBy?: string;
}

const money = (n: number) => `£${n.toFixed(2)}`;

export function purchaseOrderEmail(po: PurchaseOrderEmailInput, company: CompanyDetails): { subject: string; text: string } {
  const us = company.name.trim();
  const vat = Math.round(po.net * 20) / 100;
  const gross = po.net + vat;
  const address = company.address?.trim();
  const email = company.email?.trim();
  const lines = [
    `Dear ${po.vendorContact?.trim() || po.vendorName},`,
    '',
    `Please accept this purchase order, based on your quote ${po.quoteRef}.`,
    '',
    `PO number:       ${po.poNumber}`,
    `Your quote:      ${po.quoteRef}`,
    `Supplier:        ${po.vendorName}`,
    `Date:            ${po.date}`,
    '',
    `Item:            ${po.item}`,
    `Quantity:        ${po.quantity}`,
    `Unit price:      ${money(po.unitPrice)}`,
    `Net:             ${money(po.net)}`,
    `VAT at 20%:      ${money(vat)}`,
    `Total:           ${money(gross)}`,
    `Lead time:       ${po.leadTimeDays} working days`,
    `Payment terms:   ${po.paymentTerms || 'as agreed'}`,
    '',
    ...(address ? ['Deliver to:', ...(us ? [us] : []), address, ''] : []),
    `Please put ${po.poNumber} on your delivery note and VAT invoice.${email ? ` Send the invoice to ${email}.` : ''}`,
    '',
    'Please confirm you have this order and when you expect to deliver.',
    '',
    'Kind regards,',
    ...(po.sentBy?.trim() ? [po.sentBy.trim()] : []),
    ...(us ? [us] : []),
  ];
  return { subject: `Purchase order ${po.poNumber}${us ? ` from ${us}` : ''} (your quote ${po.quoteRef})`, text: lines.join('\n') };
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
