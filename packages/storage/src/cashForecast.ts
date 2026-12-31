// packages/storage/src/cashForecast.ts
//
// The cash-flow forecast from the records as they stand. Every screen that
// mentions it asks here, so two of them can't disagree.

import { CARD_MACHINE } from './till';
import { PAYPAL_BALANCE, waitingPayouts } from './cardPayouts';
import { bankBalance, billDue, cashFlow, CashFlow, CashPlan, WaitingBill } from './cashFlow';
import { cisOwed, monthDates, taxMonth } from './cis';
import type { JournalEntry } from './db';
import type { Invoice } from './invoicing';
import { OWED, stillOwed } from './payroll';

/** Tax that will be owed once these bills are paid. */
const cisToCome = (bills: WaitingBill[], today: string) => bills.filter((b) => b.type === 'outgoing' && b.status === 'Pending' && Number(b.cis?.deducted) > 0).map((b) => {
  const paid = billDue(b, today);
  return { label: `CIS tax to hold back · ${b.counterparty || 'Unnamed'}`, due: monthDates(taxMonth(paid < today ? today : paid)).payBy, amount: Number(b.cis!.deducted) };
});

export function forecast(r: { today: string; invoices: Invoice[]; ledger: JournalEntry[]; bills: WaitingBill[]; plan: CashPlan; quarterly: boolean }): CashFlow {
  return cashFlow({
    today: r.today, start: r.plan.balance?.amount ?? bankBalance(r.ledger, r.today), invoices: r.invoices, bills: r.bills, plan: r.plan.items,
    withStripe: [...waitingPayouts(r.ledger), ...waitingPayouts(r.ledger, CARD_MACHINE), ...waitingPayouts(r.ledger, PAYPAL_BALANCE)].reduce((t, w) => t + w.amount, 0),
    pay: [
      ...stillOwed(r.ledger, r.quarterly).map((o) => ({ label: OWED[o.to].label, due: o.due, amount: o.amount })),
      ...cisOwed(r.ledger).map((o) => ({ label: 'CIS tax held back, to HMRC', ...o })),
      ...cisToCome(r.bills, r.today),
    ],
  });
}
