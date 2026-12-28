// packages/storage/src/orderStore.ts
//
// Raising a sales order. There's one way in, whether it came from a quote or was
// typed by hand, so both check credit, charge the right VAT and reserve stock
// the same way. Reserving and saving happen together or not at all.

import { dayHere } from './country';
import { db } from './db';
import { newRecordId } from './contract/ids';
import { canTakeOrder } from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { addRecord } from './recordTables';
import { randomRef } from './refs';
import { reserveForOrder } from './stockStore';
import { orderTotals, VatCode } from './vat';

export { orderTotals };

/** What's billed. */
export interface OrderValue { name: string; quantity: number; unitPrice: number; vatCode: VatCode }
/** What's picked and sent. A bundle is one line billed and several of these. */
export interface OrderGoods { id: string; sku?: string; name: string; quantity: number; location?: string; paidEach?: number; vatCode?: VatCode; bundle?: string }
export interface NewOrder {
  contactId?: number;
  customer: string;
  /** 'Invoice Terms' is on account. */
  paymentRoute: string;
  orderType?: string;
  fromQuote?: string;
  lines: OrderValue[];
  goods: OrderGoods[];
  /** Sent by the customer in the portal. Its IDs come from theirs, so confirmed twice, even on two computers that were offline, it's still one order. */
  from?: { id: string; number: string; po?: string };
}
export interface Raised { id: string; orderNumber: string; shortfalls: { name: string; short: number }[] }

export function orderProblem(o: Pick<NewOrder, 'lines' | 'goods'>): string | null {
  if (!o.lines.length) return 'Add something to the order.';
  if ([...o.lines, ...o.goods].some((l) => !l.name.trim())) return 'Choose an item for every line.';
  if ([...o.lines, ...o.goods].some((l) => !(Number.isFinite(l.quantity) && l.quantity > 0))) return 'Each line needs a quantity of more than 0.';
  return o.lines.some((l) => !(Number.isFinite(l.unitPrice) && l.unitPrice >= 0)) ? 'Check the prices.' : null;
}

/**
 * `within` runs in the same transaction, before anything is reserved, for
 * marking whatever the order came from. If it throws, there's no order.
 */
export async function raiseOrder(o: NewOrder, by: string, within?: (orderNumber: string) => Promise<void>): Promise<Raised> {
  const problem = orderProblem(o);
  if (problem) throw new Error(problem);
  const settings = await loadInvoiceSettings();
  const orders = db.table('dispatchOrders');
  return db.transaction('rw', [orders, db.inventory, db.stockMovements, db.quotes, db.contacts, db.invoices, db.portalOrders], async () => {
    const contact = o.contactId != null ? await db.contacts.get(o.contactId) : undefined;
    if (o.paymentRoute === 'Invoice Terms' && contact) {
      const check = canTakeOrder(contact as any, await db.invoices.toArray(), settings.credit, dayHere(), orderTotals(o.lines).total);
      if (!check.ok) throw new Error(`${o.customer} is on credit hold, so this can't go on account: ${check.reasons.join('; ')}. Take payment up front, or ask Finance to release the hold.`);
    }
    const id = o.from ? `DSP-portal-${o.from.id}` : `DSP-${newRecordId()}`, orderNumber = o.from?.number ?? randomRef('ORD');
    if (o.from && (await orders.filter((x: any) => x.id === id || x.portalOrderId === o.from!.id).count())) throw new Error('A colleague has already confirmed this order.');
    await within?.(orderNumber);
    const plan = await reserveForOrder(orderNumber, o.goods, by, o.from && `portal-${o.from.id}`);
    const row = await addRecord('dispatchOrders', {
      // Not the time: two people raising orders at the same moment would have made the same one.
      id, orderNumber, customer: o.customer, contactId: o.contactId,
      destination: contact?.shippingAddress || contact?.billingAddress || '', carrier: '', trackingCode: '',
      status: 'Ready for Picking', paymentRoute: o.paymentRoute, ...(o.orderType ? { orderType: o.orderType } : {}), ...(o.fromQuote ? { fromQuote: o.fromQuote } : {}),
      ...(o.from ? { portalOrderId: o.from.id, ...(o.from.po ? { customerPo: o.from.po } : {}) } : {}),
      lineValues: o.lines, items: plan.lines.map((l) => ({ ...l, location: l.location || '' })),
    });
    return { id: String(row.id), orderNumber, shortfalls: plan.shortfalls };
  });
}
